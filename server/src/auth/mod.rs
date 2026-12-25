//! Accounts, sign-in and sessions.
//!
//! Other parts learn who is asking by taking [`CurrentUser`] as an argument.
//! The session layer puts it on the request, and without it the answer is 401.
//!
//! Nothing here can open what a user writes. Wrapped keys pass through as
//! bytes, and the half of the password that unlocks them never arrives.

mod address;
pub mod admin;
mod admin_care;
mod admin_passkeys;
mod browser;
mod caller;
pub(crate) mod email;
mod familiar;
pub mod invites;
pub mod joining;
mod keys;
mod limits;
pub(crate) mod links;
mod new_key;
pub mod notices;
mod passkeys;
mod password;
pub mod reset;
pub(crate) mod second;
pub mod sessions;
pub mod setup;
pub(crate) mod terms;
mod ticket;
mod token;
mod totp;
pub mod vaults;

use std::{
    fmt,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, State},
    http::{StatusCode, header, request::Parts},
    response::{AppendHeaders, IntoResponse, Response},
    routing::{get, post, put},
};
use inn_protocol::{Account, ErrorCode, SessionKey};
use sqlx::{SqliteConnection, SqlitePool};
use tokio::sync::Semaphore;
use uuid::Uuid;
use webauthn_rs::prelude::Webauthn;

use crate::{
    AppState,
    config::{Config, Network},
    error::ApiError,
    input::to_base64,
    seal::Seal,
    secret::ServerSecret,
};
use sessions::{ConfirmedSession, CurrentSession};

/// The signed-in user. Never an admin: admin sessions are a separate type and
/// have no access to anything that takes a `CurrentUser`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CurrentUser {
    pub id: Uuid,
}

impl<S: Sync> FromRequestParts<S> for CurrentUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        parts
            .extensions
            .get::<Self>()
            .copied()
            .ok_or(ApiError(ErrorCode::Unauthorized))
    }
}

/// What sign-in needs to keep in memory: keys made from the server secret, and
/// the record of failed attempts.
#[derive(Clone)]
pub struct Auth(Arc<AuthInner>);

struct AuthInner {
    /// The address people use for the app.
    app_origin: String,
    /// Cookies are limited to HTTPS. Off only for `http://localhost`.
    app_secure: bool,
    /// Proxies whose word on a visitor's address counts.
    trusted_proxy: Vec<Network>,
    admin_secure: bool,
    verifier_key: [u8; 32],
    made_up_salt_key: [u8; 32],
    familiar_key: [u8; 32],
    admin_familiar_key: [u8; 32],
    admin_password_key: [u8; 32],
    limits: limits::Limits,
    /// Codes from an authenticator, counted by account.
    code_limits: limits::CodeLimits,
    /// Requests for a reset, counted by email.
    reset_limits: limits::Limits,
    /// The same for a link to sign up with.
    join_limits: limits::Limits,
    backup_code_key: [u8; 32],
    vault_proof_key: [u8; 32],
    /// With a new key at each start, because the list of used tickets starts
    /// empty then.
    tickets: Seal,
    used_tickets: ticket::Used,
    webauthn: Option<Webauthn>,
    admin_webauthn: Option<Webauthn>,
    /// Counted apart, so that guessing at one side does not slow the other.
    admin_limits: limits::Limits,
    /// Wrong codes after a right password, counted by admin.
    admin_code_limits: limits::CodeLimits,
    /// Locks authenticator secrets in the database.
    seal: Seal,
    /// How many admin passwords may be stretched at once.
    stretching: Arc<Semaphore>,
    /// How many may be at it or wait their turn.
    stretch_queue: Semaphore,
    /// More places, only for browsers that an admin has signed in with before, so
    /// that a flood of strangers does not keep the admins out.
    known_stretch_queue: Semaphore,
}

/// For adding something that may exist only once, such as an email.
fn conflict_if_taken(error: sqlx::Error) -> ApiError {
    match error.as_database_error() {
        Some(e) if e.is_unique_violation() => ApiError(ErrorCode::Conflict),
        _ => error.into(),
    }
}

/// The app or `/admin`.
#[derive(Debug, Clone, Copy)]
enum Side {
    App,
    Admin,
}

impl Auth {
    pub fn new(config: &Config, secret: &ServerSecret) -> Self {
        Self(Arc::new(AuthInner {
            app_origin: config.origin.clone(),
            trusted_proxy: config.trusted_proxy.clone(),
            app_secure: config.origin.starts_with("https://"),
            admin_secure: config.admin_origin.starts_with("https://"),
            verifier_key: secret.derive("innkeeper/v1/password-verifier"),
            made_up_salt_key: secret.derive("innkeeper/v1/made-up-salt"),
            familiar_key: secret.derive("innkeeper/v1/familiar-browser"),
            admin_familiar_key: secret.derive("innkeeper/v1/admin-familiar-browser"),
            admin_password_key: secret.derive("innkeeper/v1/admin-password"),
            limits: limits::Limits::default(),
            code_limits: limits::CodeLimits::default(),
            reset_limits: limits::Limits::default(),
            join_limits: limits::Limits::default(),
            backup_code_key: secret.derive("innkeeper/v1/backup-code"),
            vault_proof_key: secret.derive("innkeeper/v1/vault-proof-check"),
            tickets: Seal::for_this_run(),
            used_tickets: ticket::Used::default(),
            webauthn: passkeys::build(&config.origin),
            admin_webauthn: passkeys::build(&config.admin_origin),
            admin_limits: limits::Limits::default(),
            admin_code_limits: limits::CodeLimits::default(),
            seal: admin::seal(secret),
            stretching: Arc::new(Semaphore::new(2)),
            stretch_queue: Semaphore::new(12),
            known_stretch_queue: Semaphore::new(4),
        }))
    }

    fn secure(&self, side: Side) -> bool {
        match side {
            Side::App => self.0.app_secure,
            Side::Admin => self.0.admin_secure,
        }
    }
}

impl fmt::Debug for Auth {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[private]")
    }
}

/// Routes below `/api/auth`. Values that identify anyone travel in bodies and
/// never in addresses, which a reverse proxy may log.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/invite", post(invites::check))
        .route("/join", get(joining::info))
        .route("/join/ask", post(joining::ask))
        .route("/sign-up", post(password::sign_up))
        .route("/password/hint", post(password::hint))
        .route("/password/sign-in", post(password::sign_in))
        .route("/second-factor", post(second::sign_in))
        .route("/authenticator/start", post(second::start))
        .route("/authenticator/finish", post(second::finish))
        .route("/authenticator/stop", post(second::stop))
        .route("/passkey/sign-in/start", post(passkeys::sign_in_start))
        .route("/passkey/sign-in", post(passkeys::sign_in))
        .route("/passkeys", get(passkeys::list))
        .route("/passkeys/add/start", post(passkeys::add_start))
        .route("/passkeys/add/finish", post(passkeys::add_finish))
        .route("/passkeys/key", post(passkeys::set_key))
        .route("/passkeys/remove", post(passkeys::remove))
        .route("/confirm/passkey/start", post(passkeys::confirm_start))
        .route("/confirm/passkey", post(passkeys::confirm))
        .route("/passkey/join/start", post(passkeys::join_start))
        .route("/passkey/join/made", post(passkeys::join_made))
        .route("/password/change", post(password::change))
        .route("/password/remove", post(password::remove))
        .route("/email/start", post(address::start))
        .route("/email/check", post(address::check))
        .route("/email/confirm", post(address::finish))
        .route("/reset/request", post(reset::request))
        .route("/reset/check", post(reset::check))
        .route("/reset/finish", post(reset::finish))
        .route("/reset/allow", post(reset::allow))
        .route("/start-fresh", post(reset::start_fresh))
        .route("/vault/change", post(new_key::change))
        .route("/vault/prepare", post(vaults::prepare))
        .route("/vault/show", post(vaults::show))
        .route("/terms", post(terms::agree))
        .route("/notices", get(notices::list))
        .route("/notices/read", post(notices::read))
        .route("/confirm/password", post(password::confirm))
        .route("/recovery/change", post(keys::change_recovery))
        .route("/session", get(session))
        .route("/session/key", put(sessions::save_key))
        .route("/sessions", get(sessions::list))
        .route("/sessions/end", post(sessions::end_one))
        .route("/sessions/end-others", post(sessions::end_others))
        .route("/sign-out", post(sessions::sign_out))
        .route("/account/delete", post(delete_account))
        .layer(DefaultBodyLimit::max(16 * 1024))
}

async fn session(
    State(state): State<AppState>,
    session: CurrentSession,
) -> Result<Json<Account>, ApiError> {
    account(&state.db, session.user, session.id).await.map(Json)
}

/// Takes everything the user has stored and published with it. Reports about them
/// stay without a name, and copies that others made stay with those people.
pub(crate) async fn remove_user(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    let removed = sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(user)
        .execute(db)
        .await?
        .rows_affected();
    if removed == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

/// A person's own account, for good. Only a backup of the server from before
/// still holds it, locked.
///
/// Refused as a conflict for 30 days after an emailed reset or a fresh start, as
/// long as the copies from before are kept. Otherwise whoever controls the mailbox
/// could destroy everything. An admin can still remove the account.
async fn delete_account(
    State(state): State<AppState>,
    session: ConfirmedSession,
) -> Result<Response, ApiError> {
    let mut db = session.write(&state.db).await?;
    let too_early: bool = sqlx::query_scalar(
        "SELECT MAX(COALESCE(reset_at, 0), COALESCE(fresh_at, 0)) > ? FROM users WHERE id = ?",
    )
    .bind(now() - keys::KEPT_FOR)
    .bind(session.user)
    .fetch_one(&mut *db)
    .await?;
    if too_early {
        return Err(ApiError(ErrorCode::Conflict));
    }
    remove_user(&mut db, session.user).await?;
    db.commit().await?;
    tracing::info!("a user deleted their account");
    let clear = state.auth.set_session_cookie("", Some(0));
    Ok((
        StatusCode::NO_CONTENT,
        AppendHeaders([(header::SET_COOKIE, clear)]),
    )
        .into_response())
}

/// Deletes everything that has run out. Runs on a timer.
pub async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sessions::purge(db).await?;
    admin::purge(db).await?;
    links::purge(db).await?;
    notices::purge(db).await?;
    keys::purge(db).await?;
    invites::purge(db).await
}

/// The account, with this session's own copy of the vault key. The other copies
/// are given only to someone who has just proved who they are, because the
/// password's copy lets its holder guess the password without limits.
async fn account(db: &SqlitePool, user: Uuid, session: Uuid) -> Result<Account, ApiError> {
    type Row = (String, bool, bool, Uuid, Option<Vec<u8>>, Option<Uuid>);
    let (email, email_confirmed, email_reset, vault, key, key_vault): Row = sqlx::query_as(
        "SELECT users.email, email_confirmed_at IS NOT NULL, email_reset, users.vault,
                session_key, session_key_vault
         FROM users JOIN sessions ON sessions.user_id = users.id
         WHERE users.id = ? AND sessions.id = ?",
    )
    .bind(user)
    .bind(session)
    .fetch_optional(db)
    .await?
    .ok_or(ApiError(ErrorCode::Unauthorized))?;
    // With it a page would open and be refused everything, and it could not show the
    // key, which takes the password or a passkey. Without it, it asks for those.
    let key = match vaults::shown_in_use(&mut *db.acquire().await?, user, session).await {
        Ok(_) => key,
        Err(ApiError(ErrorCode::VaultUnproven)) => None,
        Err(error) => return Err(error),
    };
    Ok(Account {
        user,
        email: email.into(),
        email_confirmed,
        email_reset,
        agreed: terms::agreed(&mut *db.acquire().await?, terms::By::User(user)).await?,
        sends_email: crate::mail::is_set_up(db).await?,
        vault,
        password: password::has_one(db, user).await?,
        authenticator: second::is_on(db, user).await?,
        notices: notices::unread(db, session).await?,
        session_key: key.zip(key_vault).map(|(blob, vault)| SessionKey {
            vault,
            blob: to_base64(&blob).into(),
        }),
    })
}

/// Seconds since 1970.
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs() as i64)
}
