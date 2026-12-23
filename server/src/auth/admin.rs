//! Admin accounts: the setup code, sign-in and sessions.
//!
//! Nothing is shared with user accounts. Admins have their own tables, their
//! own cookie and their own request types, so neither kind of session can
//! stand in for the other. An admin signs in with a password and an
//! authenticator code, or with a passkey.

use argon2::{Algorithm, Argon2, Params, Version};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Request, State},
    http::{HeaderMap, StatusCode, header, request::Parts},
    middleware::Next,
    response::{AppendHeaders, IntoResponse, Response},
    routing::{get, post},
};
use hmac::Mac;
use inn_protocol::{
    AdminAccount, AdminConfirm, AdminNotice, AdminNoticeKind, AdminNoticesRead, AdminSetup,
    AdminSetupCode, AdminSetupStart, AdminSignIn, ErrorCode, Private,
};
use sha2::{Digest, Sha256};
use sqlx::{Sqlite, SqliteConnection, SqlitePool, Transaction};
use uuid::Uuid;

use super::{
    Auth, Side, admin_care, admin_passkeys,
    caller::Caller,
    conflict_if_taken, email, limits, now,
    sessions::{build_cookie, cookie, in_background},
    terms::{self, By},
    token, totp,
};
use crate::{AppState, error::ApiError, input::Input, seal::Seal, secret::ServerSecret};

const HOUR: i64 = 60 * 60;

/// Admin sessions are short. They end after this long without use.
const IDLE: i64 = HOUR / 2;
/// They end after this long in any case.
const LONGEST: i64 = 12 * HOUR;
/// How long proving who you are covers risky changes.
const CONFIRMED_FOR: i64 = 10 * 60;
const SEEN_STEP: i64 = 60;
const SETUP_VALID_FOR: i64 = 24 * HOUR;

const MIN_PASSWORD: usize = 14;
const MAX_PASSWORD: usize = 1024;

/// The signed-in admin. Has no access to anything that takes a `CurrentUser`.
#[derive(Debug, Clone, Copy)]
pub struct CurrentAdmin {
    pub id: Uuid,
    pub(super) session: Uuid,
    confirmed_at: i64,
}

impl<S: Sync> FromRequestParts<S> for CurrentAdmin {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        parts
            .extensions
            .get::<Self>()
            .copied()
            .ok_or(ApiError(ErrorCode::Unauthorized))
    }
}

impl CurrentAdmin {
    /// Opens a transaction for a change, after looking again whether the session
    /// is still there: it may have ended while the request waited.
    pub(crate) async fn write(
        &self,
        db: &SqlitePool,
    ) -> Result<Transaction<'static, Sqlite>, ApiError> {
        Ok(write(db, self.session).await?.0)
    }
}

/// Returns when the session was last confirmed, too.
async fn write(
    db: &SqlitePool,
    session: Uuid,
) -> Result<(Transaction<'static, Sqlite>, i64), ApiError> {
    let mut db = db.begin_with("BEGIN IMMEDIATE").await?;
    let confirmed_at: Option<i64> =
        sqlx::query_scalar("SELECT confirmed_at FROM admin_sessions WHERE id = ?")
            .bind(session)
            .fetch_optional(&mut *db)
            .await?;
    let confirmed_at = confirmed_at.ok_or(ApiError(ErrorCode::Unauthorized))?;
    Ok((db, confirmed_at))
}

const fn recent(confirmed_at: i64, now: i64) -> Result<(), ApiError> {
    if now - confirmed_at < CONFIRMED_FOR {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::ConfirmNeeded))
    }
}

/// An admin who proved who they are within the last few minutes. Risky actions
/// take this, and make their change in a transaction from
/// [`ConfirmedAdmin::write`].
#[derive(Debug, Clone, Copy)]
pub struct ConfirmedAdmin {
    pub id: Uuid,
    pub(super) session: Uuid,
}

impl<S: Sync> FromRequestParts<S> for ConfirmedAdmin {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let admin = CurrentAdmin::from_request_parts(parts, state).await?;
        recent(admin.confirmed_at, now())?;
        Ok(Self {
            id: admin.id,
            session: admin.session,
        })
    }
}

impl ConfirmedAdmin {
    /// Like [`CurrentAdmin::write`], and the proof must still be recent.
    pub(crate) async fn write(
        &self,
        db: &SqlitePool,
    ) -> Result<Transaction<'static, Sqlite>, ApiError> {
        let (db, confirmed_at) = write(db, self.session).await?;
        recent(confirmed_at, now())?;
        Ok(db)
    }
}

/// Routes below `/admin/api/auth`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/setup/start", post(setup_start))
        .route("/setup/finish", post(setup_finish))
        .route("/sign-in", post(sign_in))
        .route("/confirm", post(confirm))
        .route("/session", get(session))
        .route("/terms", post(terms::admin_agree))
        .route("/notices/read", post(notices_read))
        .route("/sign-out", post(sign_out))
        .merge(admin_care::api())
        .merge(admin_passkeys::api())
        .layer(DefaultBodyLimit::max(16 * 1024))
}

pub(super) fn seal(secret: &ServerSecret) -> Seal {
    Seal::new(secret, "innkeeper/v1/authenticator-secret")
}

/// False if there are admins and the server secret opens nothing of theirs: it
/// is then the secret of another database.
pub async fn secret_fits(
    db: &mut SqliteConnection,
    secret: &ServerSecret,
) -> Result<bool, sqlx::Error> {
    let admins: Vec<(Uuid, Vec<u8>)> = sqlx::query_as("SELECT id, totp FROM admins")
        .fetch_all(db)
        .await?;
    let seal = seal(secret);
    let opens = |(id, totp): &(Uuid, Vec<u8>)| seal.open(id.as_bytes(), totp).is_ok();
    Ok(admins.is_empty() || admins.iter().any(opens))
}

/// For whoever runs the server and has lost their way in. This is the one link
/// that is ever shown. It works once, for a day.
///
/// The code goes after `#`, which browsers do not send, so no proxy logs it.
pub async fn new_setup_link(state: &AppState, origin: &str) -> Result<Private<String>, ApiError> {
    let code = new_setup_code(state).await?;
    Ok(setup_link(origin, &code))
}

/// Makes a code that allows setting up one admin, and cancels any earlier one.
/// No route leads here: it takes access to the machine. Admins who already
/// exist keep working and get a notice.
pub async fn new_setup_code(state: &AppState) -> Result<Private<String>, ApiError> {
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    let code = write_setup_code(state, &mut db).await?;
    db.commit().await?;
    Ok(code)
}

/// The same way back in without a terminal, by the setting `INNKEEPER_ADMIN_CODE`.
/// A link for a word that this server has not had before, and none for others. A
/// server that is not set up yet needs none, and only remembers the word.
pub async fn setup_link_for(
    state: &AppState,
    word: &Private<String>,
    origin: &str,
) -> Result<Option<Private<String>>, ApiError> {
    let key = state.secret.derive("innkeeper/v1/admin-word");
    let hash: token::Hash = token::keyed(&key, [b"", word.expose().trim().as_bytes()])
        .finalize()
        .into_bytes()
        .into();
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    let new =
        sqlx::query("INSERT INTO admin_words (hash, used_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
            .bind(&hash[..])
            .bind(now())
            .execute(&mut *db)
            .await?
            .rows_affected()
            == 1;
    let set_up: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM server_setup)")
        .fetch_one(&mut *db)
        .await?;
    let link = if new && set_up {
        let code = write_setup_code(state, &mut db).await?;
        Some(setup_link(origin, &code))
    } else {
        None
    };
    db.commit().await?;
    Ok(link)
}

fn setup_link(origin: &str, code: &Private<String>) -> Private<String> {
    format!("{origin}/admin#setup={}", code.expose()).into()
}

async fn write_setup_code(
    state: &AppState,
    db: &mut SqliteConnection,
) -> Result<Private<String>, ApiError> {
    let (token, hash) = token::create()?;
    let secret = state.auth.0.seal.lock(&hash, &totp::new_secret()?)?;
    sqlx::query(
        "INSERT OR REPLACE INTO admin_setup (only_one, token_hash, expires_at, totp)
         VALUES (1, ?, ?, ?)",
    )
    .bind(&hash[..])
    .bind(now() + SETUP_VALID_FOR)
    .bind(secret)
    .execute(&mut *db)
    .await?;
    notify(db, AdminNoticeKind::SetupLinkMade, Uuid::nil()).await?;
    Ok(token)
}

/// Leaves a notice for every admin but one.
pub(super) async fn notify(
    db: &mut SqliteConnection,
    kind: AdminNoticeKind,
    except: Uuid,
) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO admin_notices (admin_id, kind, created_at)
         SELECT id, ?, ? FROM admins WHERE id <> ?",
    )
    .bind(name(kind))
    .bind(now())
    .bind(except)
    .execute(db)
    .await?;
    Ok(())
}

/// Like [`notify`], for what may happen often: a new notice takes the place of
/// an unread one of the same kind.
pub(crate) async fn tell_others(
    db: &mut SqliteConnection,
    kind: AdminNoticeKind,
    except: Uuid,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM admin_notices WHERE kind = ? AND admin_id <> ?")
        .bind(name(kind))
        .bind(except)
        .execute(&mut *db)
        .await?;
    notify(db, kind, except).await
}

const fn name(kind: AdminNoticeKind) -> &'static str {
    match kind {
        AdminNoticeKind::SetupLinkMade => "setup_link_made",
        AdminNoticeKind::AdminAdded => "admin_added",
        AdminNoticeKind::WrongCodes => "wrong_codes",
        AdminNoticeKind::AdminRemoved => "admin_removed",
        AdminNoticeKind::PasskeyAdded => "passkey_added",
        AdminNoticeKind::ReportedShareOpened => "reported_share_opened",
        AdminNoticeKind::ReportedMessagesOpened => "reported_messages_opened",
        AdminNoticeKind::ReportClosed => "report_closed",
        AdminNoticeKind::ItemCorrected => "item_corrected",
        AdminNoticeKind::HighestLevelChanged => "highest_level_changed",
        AdminNoticeKind::ItemTakenDown => "item_taken_down",
        AdminNoticeKind::BackupDownloaded => "backup_downloaded",
        AdminNoticeKind::RestoreCodeChanged => "restore_code_changed",
        AdminNoticeKind::BackupDeleted => "backup_deleted",
        AdminNoticeKind::NightlyBackupsOff => "nightly_backups_off",
        AdminNoticeKind::UserStopped => "user_stopped",
        AdminNoticeKind::UserAllowedAgain => "user_allowed_again",
        AdminNoticeKind::ResetLinkMade => "reset_link_made",
    }
}

/// Leaves a notice for one admin, in place of the last one of its kind.
pub(super) async fn tell(
    db: &mut SqliteConnection,
    admin: Uuid,
    kind: AdminNoticeKind,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM admin_notices WHERE admin_id = ? AND kind = ?")
        .bind(admin)
        .bind(name(kind))
        .execute(&mut *db)
        .await?;
    sqlx::query("INSERT INTO admin_notices (admin_id, kind, created_at) VALUES (?, ?, ?)")
        .bind(admin)
        .bind(name(kind))
        .bind(now())
        .execute(db)
        .await?;
    Ok(())
}

/// Tells an admin that someone has their password but not their code. One such
/// notice is enough, so a new one takes the place of the last.
async fn wrong_codes(db: &SqlitePool, admin: Uuid) -> Result<(), ApiError> {
    let mut db = db.begin_with("BEGIN IMMEDIATE").await?;
    tell(&mut db, admin, AdminNoticeKind::WrongCodes).await?;
    db.commit().await?;
    Ok(())
}

async fn notices_read(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<AdminNoticesRead>,
) -> Result<StatusCode, ApiError> {
    sqlx::query("DELETE FROM admin_notices WHERE admin_id = ? AND id <= ?")
        .bind(admin.id)
        .bind(input.up_to)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The signed-in admin and what they should know.
async fn account(db: &SqlitePool, admin: Uuid) -> Result<AdminAccount, ApiError> {
    let email = email_of(db, admin).await?.into();
    let rows: Vec<(i64, String, i64)> = sqlx::query_as(
        "SELECT id, kind, created_at FROM admin_notices WHERE admin_id = ? ORDER BY id",
    )
    .bind(admin)
    .fetch_all(db)
    .await?;
    let notices = rows
        .into_iter()
        .map(|(id, kind, at)| {
            // Spelled the same as in `name`.
            let kind =
                serde_json::from_value(kind.into()).map_err(|_| ApiError(ErrorCode::Internal))?;
            Ok(AdminNotice { id, kind, at })
        })
        .collect::<Result<_, ApiError>>()?;
    let agreed = terms::agreed(&mut *db.acquire().await?, By::Admin(admin)).await?;
    Ok(AdminAccount {
        email,
        agreed,
        notices,
    })
}

pub(super) fn check_new_password(password: &Private<String>) -> Result<(), ApiError> {
    let length = password.expose().chars().count();
    (MIN_PASSWORD..=MAX_PASSWORD)
        .contains(&length)
        .then_some(())
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// Gives out a new authenticator secret each time, in place of the one before.
/// Anyone who opened the link earlier is left with a secret that is worth
/// nothing. If they open it later, the owner's code stops working and the owner
/// notices.
async fn setup_start(
    State(state): State<AppState>,
    Input(input): Input<AdminSetupCode>,
) -> Result<Json<AdminSetupStart>, ApiError> {
    let gone = ApiError(ErrorCode::NotFound);
    let hash = token::hash(input.code.expose()).ok_or(gone)?;
    let secret = totp::new_secret()?;
    let stored =
        sqlx::query("UPDATE admin_setup SET totp = ? WHERE token_hash = ? AND expires_at > ?")
            .bind(state.auth.0.seal.lock(&hash, &secret)?)
            .bind(&hash[..])
            .bind(now())
            .execute(&state.db)
            .await?
            .rows_affected();
    if stored != 1 {
        return Err(gone);
    }
    let (secret, address) = totp::describe(&secret, "admin");
    Ok(Json(AdminSetupStart { secret, address }))
}

async fn setup_finish(
    State(state): State<AppState>,
    Input(input): Input<AdminSetup>,
) -> Result<Response, ApiError> {
    terms::check(input.agreement)?;
    let hash = token::hash(input.code.expose()).ok_or(ApiError(ErrorCode::NotFound))?;
    let given: Vec<u8> =
        sqlx::query_scalar("SELECT totp FROM admin_setup WHERE token_hash = ? AND expires_at > ?")
            .bind(&hash[..])
            .bind(now())
            .fetch_optional(&state.db)
            .await?
            .ok_or(ApiError(ErrorCode::NotFound))?;
    let secret = state.auth.0.seal.open(&hash, &given)?;
    let new = NewAdmin::check(&state, &input.email, input.password, &input.totp, &secret).await?;

    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // Not if somebody was given another secret in the meantime.
    let used =
        sqlx::query("DELETE FROM admin_setup WHERE token_hash = ? AND expires_at > ? AND totp = ?")
            .bind(&hash[..])
            .bind(now())
            .bind(given)
            .execute(&mut *db)
            .await?
            .rows_affected();
    if used != 1 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let token = new.add(&mut db).await?;
    db.commit().await?;
    tracing::warn!("admin account created");
    new.signed_in(&state, &token).await
}

/// An admin about to be made, whose authenticator was seen to work.
pub(super) struct NewAdmin {
    id: Uuid,
    email: String,
    salt: [u8; 16],
    verifier: [u8; 32],
    totp: Vec<u8>,
    totp_step: i64,
}

impl NewAdmin {
    pub(super) async fn check(
        state: &AppState,
        email: &Private<String>,
        password: Private<String>,
        code: &Private<String>,
        secret: &[u8],
    ) -> Result<Self, ApiError> {
        let email = email::parse(email.expose())?;
        check_new_password(&password)?;
        let totp_step =
            totp::check(secret, code.expose(), now())?.ok_or(ApiError(ErrorCode::BadRequest))?;
        let id = Uuid::from_bytes(token::random()?);
        let salt = token::random()?;
        Ok(Self {
            id,
            email,
            salt,
            verifier: stretch(&state.auth, false, password, salt).await?,
            totp: state.auth.0.seal.lock(id.as_bytes(), secret)?,
            totp_step,
        })
    }

    /// Call [`terms::check`] first. Makes the account, tells the other admins and starts its first session.
    pub(super) async fn add(&self, db: &mut SqliteConnection) -> Result<Private<String>, ApiError> {
        sqlx::query(
            "INSERT INTO admins (id, created_at, email, salt, verifier, totp, totp_step)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(self.id)
        .bind(now())
        .bind(&self.email)
        .bind(&self.salt[..])
        .bind(&self.verifier[..])
        .bind(&self.totp)
        .bind(self.totp_step)
        .execute(&mut *db)
        .await
        .map_err(conflict_if_taken)?;
        terms::note(db, By::Admin(self.id)).await?;
        notify(db, AdminNoticeKind::AdminAdded, self.id).await?;
        start(db, self.id).await
    }

    pub(super) async fn signed_in(
        &self,
        state: &AppState,
        token: &Private<String>,
    ) -> Result<Response, ApiError> {
        signed_in(state, &self.email, self.id, token).await
    }
}

async fn sign_in(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<AdminSignIn>,
) -> Result<Response, ApiError> {
    let email = email::parse(input.email.expose())?;
    match check(&state, &caller, &email, input.password, input.totp).await? {
        Checked::Right(admin, verifier) => {
            let proof = Proof::Password(verifier);
            open_session(&state, &caller, &email, admin, proof).await
        }
        Checked::Wrong => Err(ApiError(ErrorCode::Unauthorized)),
        Checked::TooSoon(answer) => Ok(answer),
    }
}

/// How an admin has just proved who they are.
pub(super) enum Proof {
    /// The verifier that the password was compared with.
    Password(Vec<u8>),
    /// The passkey's id.
    Passkey(Uuid),
}

pub(super) async fn open_session(
    state: &AppState,
    caller: &Caller,
    email: &str,
    admin: Uuid,
    proof: Proof,
) -> Result<Response, ApiError> {
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // The password may have changed or the passkey gone since it was checked,
    // which ended all other sessions there were.
    let holds = match proof {
        Proof::Password(verifier) => {
            let sql = "SELECT EXISTS (SELECT 1 FROM admins WHERE id = ? AND verifier = ?)";
            sqlx::query_scalar(sql).bind(admin).bind(verifier)
        }
        Proof::Passkey(id) => {
            let sql = "SELECT EXISTS (SELECT 1 FROM admin_passkeys WHERE admin_id = ? AND id = ?)";
            sqlx::query_scalar(sql).bind(admin).bind(id)
        }
    };
    if !holds.fetch_one(&mut *db).await? {
        return Err(ApiError(ErrorCode::Unauthorized));
    }
    // A browser that signs in again leaves no old session behind.
    end(&mut db, &state.auth, &caller.headers).await?;
    let token = start(&mut db, admin).await?;
    db.commit().await?;
    tracing::info!("admin signed in");
    signed_in(state, email, admin, &token).await
}

/// Fails if the session has ended since.
pub(super) async fn confirm_session(db: &SqlitePool, session: Uuid) -> Result<(), ApiError> {
    let confirmed = sqlx::query("UPDATE admin_sessions SET confirmed_at = ? WHERE id = ?")
        .bind(now())
        .bind(session)
        .execute(db)
        .await?
        .rows_affected();
    if confirmed == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::Unauthorized))
    }
}

async fn confirm(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    caller: Caller,
    Input(input): Input<AdminConfirm>,
) -> Result<Response, ApiError> {
    let email = email_of(&state.db, admin.id).await?;
    match check(&state, &caller, &email, input.password, input.totp).await? {
        Checked::Right(id, _) if id == admin.id => {
            confirm_session(&state.db, admin.session).await?;
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        // Not 401, which would tell the browser that the session has ended.
        Checked::Right(..) | Checked::Wrong => Err(ApiError(ErrorCode::Forbidden)),
        Checked::TooSoon(answer) => Ok(answer),
    }
}

async fn session(
    State(state): State<AppState>,
    admin: CurrentAdmin,
) -> Result<Json<AdminAccount>, ApiError> {
    account(&state.db, admin.id).await.map(Json)
}

async fn sign_out(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    let mut db = state.db.acquire().await?;
    end(&mut db, &state.auth, &headers).await?;
    let clear = state.auth.admin_cookie("", Some(0));
    Ok((
        StatusCode::NO_CONTENT,
        AppendHeaders([(header::SET_COOKIE, clear)]),
    )
        .into_response())
}

pub(crate) async fn email_of(db: &SqlitePool, admin: Uuid) -> Result<String, ApiError> {
    sqlx::query_scalar("SELECT email FROM admins WHERE id = ?")
        .bind(admin)
        .fetch_optional(db)
        .await?
        .ok_or(ApiError(ErrorCode::Unauthorized))
}

enum Checked {
    /// Whose password it is, and the verifier it was compared with.
    Right(Uuid, Vec<u8>),
    Wrong,
    TooSoon(Response),
}

/// Checks the password and the code together. The answer does not say which
/// was wrong, and an unknown email takes as long as a known one.
async fn check(
    state: &AppState,
    caller: &Caller,
    email: &str,
    password: Private<String>,
    code: Private<String>,
) -> Result<Checked, ApiError> {
    if password.expose().chars().count() > MAX_PASSWORD {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let auth = &state.auth.0;
    let who = state.auth.who(Side::Admin, caller, email);
    if let Err(wait) = auth.admin_limits.attempt(who).await {
        tracing::warn!("admin sign-in slowed down");
        return Ok(Checked::TooSoon(limits::too_soon(wait)));
    }

    type Row = (Uuid, Vec<u8>, Vec<u8>, Vec<u8>);
    let row: Option<Row> =
        sqlx::query_as("SELECT id, salt, verifier, totp FROM admins WHERE email = ?")
            .bind(email)
            .fetch_optional(&state.db)
            .await?;
    let salt = row
        .as_ref()
        .and_then(|row| row.1.as_slice().try_into().ok())
        .unwrap_or([0; 16]);
    // The mark of somebody who is no admin any more counts for nothing.
    let known = who.familiar && row.is_some();
    let found = stretch(&state.auth, known, password, salt).await?;

    if let Some((id, _, verifier, sealed)) = row {
        // Hashing both sides under a key makes the comparison constant-time.
        let right = token::keyed(&auth.verifier_key, [b"", &found])
            .verify_slice(
                &token::keyed(&auth.verifier_key, [b"", &verifier])
                    .finalize()
                    .into_bytes(),
            )
            .is_ok();
        // A familiar browser has its own count above, so the owner still gets in
        // while a stranger with the password is held up. The answer is the same
        // as for a wrong password, or the wait would say that it was right.
        let codes: token::Hash = Sha256::digest(id.as_bytes()).into();
        let mut tries = 0;
        let mut allowed = right;
        if right && !who.familiar {
            match auth.admin_code_limits.attempt(codes) {
                Ok(count) => tries = count,
                Err(_) => allowed = false,
            }
        }
        if allowed {
            let secret = auth.seal.open(id.as_bytes(), &sealed)?;
            if let Some(step) = totp::check(&secret, code.expose(), now())? {
                // In one statement, so the same code cannot be used twice at once.
                let fresh =
                    sqlx::query("UPDATE admins SET totp_step = ? WHERE id = ? AND totp_step < ?")
                        .bind(step)
                        .bind(id)
                        .bind(step)
                        .execute(&state.db)
                        .await?
                        .rows_affected();
                if fresh == 1 {
                    auth.admin_limits.succeeded(who);
                    if !who.familiar {
                        auth.admin_code_limits.succeeded(codes);
                    }
                    return Ok(Checked::Right(id, verifier));
                }
            }
            if tries >= limits::FREE_ATTEMPTS {
                // In the background, so that it does not make the answer slower.
                let db = state.db.clone();
                tokio::spawn(async move { wrong_codes(&db, id).await });
            }
        }
    }
    tracing::warn!("admin sign-in failed");
    Ok(Checked::Wrong)
}

/// Argon2id with 64 MiB, 3 passes and 1 lane, keyed with the server secret. A
/// few run at a time and few may wait, so that a flood of sign-ins cannot use up
/// the memory. Some places are kept for a browser that is `known`.
pub(super) async fn stretch(
    auth: &Auth,
    known: bool,
    password: Private<String>,
    salt: [u8; 16],
) -> Result<[u8; 32], ApiError> {
    let internal = || ApiError(ErrorCode::Internal);
    let _place = auth
        .0
        .stretch_queue
        .try_acquire()
        .or_else(|full| match known {
            true => auth.0.known_stretch_queue.try_acquire(),
            false => Err(full),
        })
        .map_err(|_| ApiError(ErrorCode::RateLimited))?;
    let permit = auth
        .0
        .stretching
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| internal())?;
    let pepper = auth.0.admin_password_key;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let params = Params::new(64 * 1024, 3, 1, Some(32)).ok()?;
        let argon =
            Argon2::new_with_secret(&pepper, Algorithm::Argon2id, Version::V0x13, params).ok()?;
        let mut out = [0; 32];
        argon
            .hash_password_into(password.expose().as_bytes(), &salt, &mut out)
            .ok()?;
        Some(out)
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(internal)
}

/// The session layer for `/admin/api`.
pub async fn identify(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    let hash = cookie(request.headers(), state.auth.admin_cookie_name()).and_then(token::hash);
    if let Some(hash) = hash {
        match find(&state.db, hash, !in_background(request.headers())).await {
            Ok(Some(admin)) => {
                request.extensions_mut().insert(admin);
            }
            Ok(None) => {}
            Err(error) => return error.into_response(),
        }
    }
    next.run(request).await
}

async fn find(
    db: &SqlitePool,
    hash: token::Hash,
    in_use: bool,
) -> Result<Option<CurrentAdmin>, ApiError> {
    let now = now();
    let row: Option<(Uuid, Uuid, i64, i64)> = sqlx::query_as(
        "SELECT admin_id, id, confirmed_at, last_seen_at FROM admin_sessions
         WHERE token_hash = ? AND last_seen_at > ? AND created_at > ?",
    )
    .bind(&hash[..])
    .bind(now - IDLE)
    .bind(now - LONGEST)
    .fetch_optional(db)
    .await?;
    let Some((id, session, confirmed_at, last_seen_at)) = row else {
        return Ok(None);
    };
    if in_use && now - last_seen_at >= SEEN_STEP {
        sqlx::query("UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?")
            .bind(now)
            .bind(session)
            .execute(db)
            .await?;
    }
    Ok(Some(CurrentAdmin {
        id,
        session,
        confirmed_at,
    }))
}

/// Deletes sessions and setup codes that have run out.
pub(super) async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    let now = now();
    sqlx::query("DELETE FROM admin_sessions WHERE last_seen_at <= ? OR created_at <= ?")
        .bind(now - IDLE)
        .bind(now - LONGEST)
        .execute(db)
        .await?;
    sqlx::query("DELETE FROM admin_setup WHERE expires_at <= ?")
        .bind(now)
        .execute(db)
        .await?;
    Ok(())
}

async fn start(db: &mut SqliteConnection, admin: Uuid) -> Result<Private<String>, ApiError> {
    let now = now();
    let (token, hash) = token::create()?;
    sqlx::query(
        "INSERT INTO admin_sessions
           (token_hash, id, admin_id, created_at, last_seen_at, confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&hash[..])
    .bind(Uuid::from_bytes(token::random()?))
    .bind(admin)
    .bind(now)
    .bind(now)
    .bind(now)
    .execute(db)
    .await?;
    Ok(token)
}

/// Ends the session whose cookie the request carries, if any.
async fn end(db: &mut SqliteConnection, auth: &Auth, headers: &HeaderMap) -> Result<(), ApiError> {
    if let Some(hash) = cookie(headers, auth.admin_cookie_name()).and_then(token::hash) {
        sqlx::query("DELETE FROM admin_sessions WHERE token_hash = ?")
            .bind(&hash[..])
            .execute(db)
            .await?;
    }
    Ok(())
}

async fn signed_in(
    state: &AppState,
    email: &str,
    admin: Uuid,
    token: &Private<String>,
) -> Result<Response, ApiError> {
    let auth = &state.auth;
    let cookies = AppendHeaders([
        (header::SET_COOKIE, auth.admin_cookie(token.expose(), None)),
        (
            header::SET_COOKIE,
            auth.familiar_cookie(Side::Admin, email)?,
        ),
    ]);
    let account = account(&state.db, admin).await?;
    Ok((cookies, Json(account)).into_response())
}

impl Auth {
    /// Browsers send a cookie to every port of a host, so the app and `/admin`
    /// need different names even when each has its own listener.
    fn admin_cookie_name(&self) -> &'static str {
        if self.secure(Side::Admin) {
            "__Secure-innkeeper-admin"
        } else {
            "innkeeper-admin"
        }
    }

    fn admin_cookie(&self, value: &str, max_age: Option<i64>) -> axum::http::HeaderValue {
        let secure = self.secure(Side::Admin);
        build_cookie(self.admin_cookie_name(), value, "/admin", max_age, secure)
    }
}
