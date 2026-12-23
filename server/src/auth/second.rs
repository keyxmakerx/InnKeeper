//! The second step of signing in with a password: a code from an authenticator
//! app, or a one-time backup code.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::Response,
};
use hmac::Mac;
use inn_protocol::{
    AuthenticatorStart, AuthenticatorTurnedOn, ErrorCode, FinishAuthenticator, NoticeKind, Private,
    SecondFactor,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{SqliteConnection, SqliteExecutor};
use uuid::Uuid;

use super::{
    Auth, Side,
    caller::Caller,
    keys::Proof,
    limits, notices, now, password,
    sessions::ConfirmedSession,
    ticket::{Purpose, Ticket},
    token, totp,
};
use crate::{AppState, error::ApiError, input::Input};

const BACKUP_CODES: usize = 10;
/// Without letters that look like others.
const LETTERS: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
const CODE_LETTERS: usize = 12;

/// What the ticket after a right password says.
#[derive(Serialize, Deserialize)]
pub(super) struct PasswordWasRight {
    pub user: Uuid,
    pub trust_device: bool,
    /// Which password. Changing it makes the ticket useless.
    pub password: token::Hash,
}

/// What the ticket for setting up an authenticator says.
#[derive(Serialize, Deserialize)]
struct NewAuthenticator {
    session: Uuid,
    secret: totp::Bytes,
}

pub(super) async fn is_on(db: impl SqliteExecutor<'_>, user: Uuid) -> Result<bool, ApiError> {
    let sql = "SELECT EXISTS (SELECT 1 FROM authenticators WHERE user_id = ?)";
    Ok(sqlx::query_scalar(sql).bind(user).fetch_one(db).await?)
}

pub(super) async fn sign_in(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<SecondFactor>,
) -> Result<Response, ApiError> {
    let ticket: Ticket<PasswordWasRight> = state
        .auth
        .read_ticket(Purpose::SecondFactor, &input.ticket)?;
    let note = &ticket.note;
    if password::fingerprint(&state.db, note.user).await? != Some(note.password) {
        return Err(ApiError(ErrorCode::NotFound));
    }
    match check(&state, &caller, note.user, &input.code).await? {
        Checked::Right => {
            state.auth.spend(&ticket)?;
            password::finish(
                &state,
                &caller,
                note.user,
                note.trust_device,
                Proof::PasswordAndCode(note.password),
            )
            .await
        }
        Checked::Wrong => Err(ApiError(ErrorCode::Unauthorized)),
        Checked::TooSoon(answer) => Ok(answer),
    }
}

pub(super) enum Checked {
    Right,
    Wrong,
    TooSoon(Response),
}

/// Checks a code and uses it up. Six digits are few, so guesses are limited by
/// account here, wherever they come from. Only someone who knows the password
/// gets this far. A familiar browser has its own count, so that a stranger with
/// the password does not hold up the owner.
pub(super) async fn check(
    state: &AppState,
    caller: &Caller,
    user: Uuid,
    code: &Private<String>,
) -> Result<Checked, ApiError> {
    let email = password::email_of(&state.db, user).await?;
    let who = state.auth.who(Side::App, caller, &email);
    let count = if who.familiar {
        who.key
    } else {
        Sha256::digest(user.as_bytes()).into()
    };
    let tries = match state.auth.0.code_limits.attempt(count) {
        Ok(tries) => tries,
        Err(wait) => {
            tracing::warn!("codes slowed down");
            return Ok(Checked::TooSoon(limits::too_soon(wait)));
        }
    };
    if use_totp(state, user, code.expose()).await? || use_backup(state, user, code.expose()).await?
    {
        state.auth.0.code_limits.succeeded(count);
        Ok(Checked::Right)
    } else {
        tracing::warn!("wrong code");
        if tries >= limits::FREE_ATTEMPTS && !who.familiar {
            notices::add_latest(&state.db, user, NoticeKind::WrongCodes).await?;
        }
        Ok(Checked::Wrong)
    }
}

async fn use_totp(state: &AppState, user: Uuid, code: &str) -> Result<bool, ApiError> {
    let sealed: Option<Vec<u8>> =
        sqlx::query_scalar("SELECT totp FROM authenticators WHERE user_id = ?")
            .bind(user)
            .fetch_optional(&state.db)
            .await?;
    let Some(sealed) = sealed else {
        return Ok(false);
    };
    let secret = state.auth.0.seal.open(user.as_bytes(), &sealed)?;
    let Some(step) = totp::check(&secret, code, now())? else {
        return Ok(false);
    };
    // In one statement, so the same code cannot be used twice at once.
    let used =
        sqlx::query("UPDATE authenticators SET totp_step = ? WHERE user_id = ? AND totp_step < ?")
            .bind(step)
            .bind(user)
            .bind(step)
            .execute(&state.db)
            .await?
            .rows_affected();
    Ok(used == 1)
}

async fn use_backup(state: &AppState, user: Uuid, code: &str) -> Result<bool, ApiError> {
    let code: String = code
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect::<String>()
        .to_ascii_lowercase();
    if code.len() != CODE_LETTERS {
        return Ok(false);
    }
    let used = sqlx::query("DELETE FROM backup_codes WHERE user_id = ? AND code_hash = ?")
        .bind(user)
        .bind(&backup_hash(&state.auth, user, &code)[..])
        .execute(&state.db)
        .await?
        .rows_affected();
    if used == 1 {
        tracing::warn!("backup code used");
    }
    Ok(used == 1)
}

fn backup_hash(auth: &Auth, user: Uuid, code: &str) -> token::Hash {
    token::keyed(&auth.0.backup_code_key, [user.as_bytes(), code.as_bytes()])
        .finalize()
        .into_bytes()
        .into()
}

/// Gives out a secret for the app. Nothing changes until a code proves that the
/// app has it, so nobody locks themselves out half-way.
pub(super) async fn start(
    State(state): State<AppState>,
    session: ConfirmedSession,
) -> Result<Json<AuthenticatorStart>, ApiError> {
    // A code is asked for only after a password.
    if !password::has_one(&state.db, session.user).await? {
        return Err(ApiError(ErrorCode::Conflict));
    }
    let secret = totp::new_secret()?;
    let session = session.id;
    let ticket = state.auth.ticket(
        Purpose::NewAuthenticator,
        NewAuthenticator { session, secret },
    )?;
    let (secret, address) = totp::describe(&secret, "account");
    Ok(Json(AuthenticatorStart {
        ticket,
        secret,
        address,
    }))
}

/// Turns codes on, or moves them to another app. Old backup codes stop working.
pub(super) async fn finish(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
    Input(input): Input<FinishAuthenticator>,
) -> Result<Json<AuthenticatorTurnedOn>, ApiError> {
    let ticket: Ticket<NewAuthenticator> = state
        .auth
        .read_ticket(Purpose::NewAuthenticator, &input.ticket)?;
    let note = &ticket.note;
    if note.session != session.id {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let step = totp::check(&note.secret, input.code.expose(), now())?
        .ok_or(ApiError(ErrorCode::BadRequest))?;
    state.auth.spend(&ticket)?;
    let sealed = state
        .auth
        .0
        .seal
        .lock(session.user.as_bytes(), &note.secret)?;

    let mut db = session.write(&state.db).await?;
    // The password may have gone since the start.
    if !password::has_one(&mut *db, session.user).await? {
        return Err(ApiError(ErrorCode::Conflict));
    }
    let moved = turn_off(&mut db, session.user).await?;
    sqlx::query("INSERT INTO authenticators (user_id, totp, totp_step) VALUES (?, ?, ?)")
        .bind(session.user)
        .bind(sealed)
        .bind(step)
        .execute(&mut *db)
        .await?;
    let mut backup_codes = Vec::with_capacity(BACKUP_CODES);
    for _ in 0..BACKUP_CODES {
        let code: String = token::random::<CODE_LETTERS>()?
            .iter()
            .map(|byte| char::from(LETTERS[usize::from(byte % 32)]))
            .collect();
        sqlx::query("INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)")
            .bind(session.user)
            .bind(&backup_hash(&state.auth, session.user, &code)[..])
            .execute(&mut *db)
            .await?;
        backup_codes.push(format!("{}-{}-{}", &code[..4], &code[4..8], &code[8..]).into());
    }
    let (user, kind) = (session.user, NoticeKind::CodesMoved);
    let news = notices::changed_if(moved, &mut db, user, kind, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!("authenticator turned on");
    Ok(Json(AuthenticatorTurnedOn { backup_codes }))
}

pub(super) async fn stop(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    let was_on = turn_off(&mut db, session.user).await?;
    let (user, kind) = (session.user, NoticeKind::CodesOff);
    let news = notices::changed_if(was_on, &mut db, user, kind, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::warn!("authenticator turned off");
    Ok(StatusCode::NO_CONTENT)
}

/// Also what an admin does for someone who lost their authenticator. Says whether
/// there was one.
pub async fn turn_off(db: &mut SqliteConnection, user: Uuid) -> Result<bool, ApiError> {
    sqlx::query("DELETE FROM backup_codes WHERE user_id = ?")
        .bind(user)
        .execute(&mut *db)
        .await?;
    let gone = sqlx::query("DELETE FROM authenticators WHERE user_id = ?")
        .bind(user)
        .execute(db)
        .await?
        .rows_affected();
    Ok(gone == 1)
}
