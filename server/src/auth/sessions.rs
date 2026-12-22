//! Sessions: who is signed in, and where.

use axum::{
    Json,
    extract::{FromRequestParts, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    middleware::Next,
    response::{AppendHeaders, IntoResponse, Response},
};
use inn_protocol::{EndSession, ErrorCode, Private, SaveSessionKey, SessionInfo};
use sqlx::{Sqlite, SqliteConnection, SqlitePool, Transaction};
use uuid::Uuid;

use super::{Auth, CurrentUser, Side, keys::MAX_BLOB, now, token};
use crate::{
    AppState,
    error::ApiError,
    input::{Input, some_bytes},
};

const HOUR: i64 = 60 * 60;
const DAY: i64 = 24 * HOUR;

/// An untrusted device is signed out after this long without use. That also
/// locks the vault there.
const IDLE: i64 = 12 * HOUR;
/// The same for a trusted device.
const IDLE_TRUSTED: i64 = 30 * DAY;
/// Every session ends after this long, used or not.
const LONGEST: i64 = 7 * DAY;
const LONGEST_TRUSTED: i64 = 180 * DAY;
/// How long proving who you are covers changes to the account's protection.
const CONFIRMED_FOR: i64 = 10 * 60;
/// Use is written down at most this often, to spare the disk.
const SEEN_STEP: i64 = 5 * 60;

/// The page puts this header on requests it makes by itself, such as sync. They
/// do not count as use, so an open tab does not keep a session alive.
const BACKGROUND: &str = "x-innkeeper-background";

pub(crate) fn in_background(headers: &HeaderMap) -> bool {
    headers.contains_key(BACKGROUND)
}

/// The session a request came with. The session layer puts it on the request
/// together with [`CurrentUser`].
#[derive(Debug, Clone, Copy)]
pub struct CurrentSession {
    pub id: Uuid,
    pub user: Uuid,
    confirmed_at: i64,
}

impl<S: Sync> FromRequestParts<S> for CurrentSession {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        parts
            .extensions
            .get::<Self>()
            .copied()
            .ok_or(ApiError(ErrorCode::Unauthorized))
    }
}

impl CurrentSession {
    /// Opens a transaction for a change. A request can wait while its session is
    /// ended somewhere else, so this looks again. Nothing can end it after that
    /// until the change is made.
    pub(crate) async fn write(
        &self,
        db: &SqlitePool,
    ) -> Result<Transaction<'static, Sqlite>, ApiError> {
        Ok(write(db, self.id).await?.0)
    }

    /// Whether it still counts. For a request that stays open for long.
    pub(crate) async fn lives(&self, db: &SqlitePool) -> Result<bool, ApiError> {
        let now = now();
        let found = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM sessions JOIN users ON users.id = user_id
             WHERE sessions.id = ? AND users.disabled = 0
               AND last_seen_at > ? - CASE trusted WHEN 1 THEN ? ELSE ? END
               AND sessions.created_at > ? - CASE trusted WHEN 1 THEN ? ELSE ? END)",
        )
        .bind(self.id)
        .bind(now)
        .bind(IDLE_TRUSTED)
        .bind(IDLE)
        .bind(now)
        .bind(LONGEST_TRUSTED)
        .bind(LONGEST)
        .fetch_one(db)
        .await?;
        Ok(found)
    }
}

/// Returns when the session was last confirmed, too.
async fn write(
    db: &SqlitePool,
    session: Uuid,
) -> Result<(Transaction<'static, Sqlite>, i64), ApiError> {
    let mut db = db.begin_with("BEGIN IMMEDIATE").await?;
    let confirmed_at: Option<i64> = sqlx::query_scalar(
        "SELECT confirmed_at FROM sessions JOIN users ON users.id = user_id
         WHERE sessions.id = ? AND users.disabled = 0",
    )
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

/// A session whose owner proved who they are within the last few minutes.
/// Anything that changes how an account is protected takes this, and makes the
/// change in a transaction from [`ConfirmedSession::write`].
#[derive(Debug, Clone, Copy)]
pub struct ConfirmedSession {
    pub id: Uuid,
    pub user: Uuid,
}

impl<S: Sync> FromRequestParts<S> for ConfirmedSession {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let session = CurrentSession::from_request_parts(parts, state).await?;
        recent(session.confirmed_at, now())?;
        Ok(Self {
            id: session.id,
            user: session.user,
        })
    }
}

impl ConfirmedSession {
    /// Like [`CurrentSession::write`], and the proof must still be recent.
    pub(super) async fn write(
        &self,
        db: &SqlitePool,
    ) -> Result<Transaction<'static, Sqlite>, ApiError> {
        let (db, confirmed_at) = write(db, self.id).await?;
        recent(confirmed_at, now())?;
        Ok(db)
    }
}

/// The session layer. A request without a valid session goes on as nobody.
pub async fn identify(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    let background = in_background(request.headers());
    let hash = cookie(request.headers(), state.auth.session_cookie()).and_then(token::hash);
    if let Some(hash) = hash {
        match find(&state.db, hash, !background).await {
            Ok(Some(session)) => {
                request
                    .extensions_mut()
                    .insert(CurrentUser { id: session.user });
                request.extensions_mut().insert(session);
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
) -> Result<Option<CurrentSession>, ApiError> {
    let now = now();
    let row: Option<(Uuid, Uuid, i64, i64)> = sqlx::query_as(
        "SELECT sessions.id, user_id, confirmed_at, last_seen_at
         FROM sessions JOIN users ON users.id = user_id
         WHERE token_hash = ? AND users.disabled = 0
           AND last_seen_at > ? - CASE trusted WHEN 1 THEN ? ELSE ? END
           AND sessions.created_at > ? - CASE trusted WHEN 1 THEN ? ELSE ? END",
    )
    .bind(&hash[..])
    .bind(now)
    .bind(IDLE_TRUSTED)
    .bind(IDLE)
    .bind(now)
    .bind(LONGEST_TRUSTED)
    .bind(LONGEST)
    .fetch_optional(db)
    .await?;
    let Some((id, user, confirmed_at, last_seen_at)) = row else {
        return Ok(None);
    };
    if in_use && now - last_seen_at >= SEEN_STEP {
        sqlx::query("UPDATE sessions SET last_seen_at = ? WHERE id = ?")
            .bind(now)
            .bind(id)
            .execute(db)
            .await?;
    }
    Ok(Some(CurrentSession {
        id,
        user,
        confirmed_at,
    }))
}

/// Deletes sessions that have run out, and with them the wrapped keys they hold.
pub(super) async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    let now = now();
    sqlx::query(
        "DELETE FROM sessions
         WHERE last_seen_at <= ? - CASE trusted WHEN 1 THEN ? ELSE ? END
            OR created_at <= ? - CASE trusted WHEN 1 THEN ? ELSE ? END",
    )
    .bind(now)
    .bind(IDLE_TRUSTED)
    .bind(IDLE)
    .bind(now)
    .bind(LONGEST_TRUSTED)
    .bind(LONGEST)
    .execute(db)
    .await?;
    Ok(())
}

/// A session that was just made, and the token its browser must keep.
pub(super) struct NewSession {
    pub id: Uuid,
    pub token: Private<String>,
}

/// Starts a session. Call it only once the person has proved who they are.
pub(super) async fn start(
    db: &mut SqliteConnection,
    user: Uuid,
    trusted: bool,
) -> Result<NewSession, ApiError> {
    let now = now();
    let (token, hash) = token::create()?;
    let id = Uuid::from_bytes(token::random()?);
    sqlx::query(
        "INSERT INTO sessions
           (token_hash, id, user_id, created_at, last_seen_at, confirmed_at, trusted)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&hash[..])
    .bind(id)
    .bind(user)
    .bind(now)
    .bind(now)
    .bind(now)
    .bind(trusted)
    .execute(db)
    .await?;
    Ok(NewSession { id, token })
}

/// Notes that the person has just proved again who they are. Fails if the session
/// has ended since, as it does when the password changes.
pub(super) async fn confirm(db: &SqlitePool, session: Uuid) -> Result<(), ApiError> {
    let confirmed = sqlx::query("UPDATE sessions SET confirmed_at = ? WHERE id = ?")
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

/// Ends every session of a user apart from one.
pub(super) async fn end_all_but(
    db: &mut SqliteConnection,
    user: Uuid,
    keep: Uuid,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM sessions WHERE user_id = ? AND id <> ?")
        .bind(user)
        .bind(keep)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn end_all(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM sessions WHERE user_id = ?")
        .bind(user)
        .execute(db)
        .await?;
    Ok(())
}

pub(super) async fn save_key(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<SaveSessionKey>,
) -> Result<StatusCode, ApiError> {
    let blob = input
        .key
        .as_ref()
        .map(|key| some_bytes(key.blob.expose(), MAX_BLOB))
        .transpose()?;
    sqlx::query("UPDATE sessions SET session_key = ?, session_key_vault = ? WHERE id = ?")
        .bind(blob)
        .bind(input.key.map(|key| key.vault))
        .bind(session.id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The copy of the vault key that opens the app after a reload is of no use now.
pub(super) async fn forget_key(db: &mut SqliteConnection, session: Uuid) -> Result<(), ApiError> {
    sqlx::query("UPDATE sessions SET session_key = NULL, session_key_vault = NULL WHERE id = ?")
        .bind(session)
        .execute(db)
        .await?;
    Ok(())
}

pub(super) async fn list(
    State(state): State<AppState>,
    session: CurrentSession,
) -> Result<Json<Vec<SessionInfo>>, ApiError> {
    let now = now();
    let rows: Vec<(Uuid, i64, i64, bool)> = sqlx::query_as(
        "SELECT id, created_at, last_seen_at, trusted FROM sessions
         WHERE user_id = ?
           AND last_seen_at > ? - CASE trusted WHEN 1 THEN ? ELSE ? END
           AND created_at > ? - CASE trusted WHEN 1 THEN ? ELSE ? END
         ORDER BY last_seen_at DESC, id",
    )
    .bind(session.user)
    .bind(now)
    .bind(IDLE_TRUSTED)
    .bind(IDLE)
    .bind(now)
    .bind(LONGEST_TRUSTED)
    .bind(LONGEST)
    .fetch_all(&state.db)
    .await?;
    let sessions = rows
        .into_iter()
        .map(|(id, created_at, last_seen_at, trusted)| SessionInfo {
            id,
            created_at,
            last_seen_at,
            trusted,
            current: id == session.id,
        })
        .collect();
    Ok(Json(sessions))
}

pub(super) async fn end_one(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<EndSession>,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    let ended = sqlx::query("DELETE FROM sessions WHERE user_id = ? AND id = ?")
        .bind(session.user)
        .bind(input.id)
        .execute(&mut *db)
        .await?
        .rows_affected();
    db.commit().await?;
    if ended == 1 {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

pub(super) async fn end_others(
    State(state): State<AppState>,
    session: CurrentSession,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    end_all_but(&mut db, session.user, session.id).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Works without a session too, so a stale cookie can always be cleared.
pub(super) async fn sign_out(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    if let Some(hash) = cookie(&headers, state.auth.session_cookie()).and_then(token::hash) {
        sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
            .bind(&hash[..])
            .execute(&state.db)
            .await?;
    }
    let clear = state.auth.set_session_cookie("", Some(0));
    Ok((
        StatusCode::NO_CONTENT,
        AppendHeaders([(header::SET_COOKIE, clear)]),
    )
        .into_response())
}

/// Reads one cookie.
pub(super) fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
}

/// Builds a cookie that scripts cannot read and other sites cannot send.
/// `value` must be one of our own tokens.
pub(super) fn build_cookie(
    name: &str,
    value: &str,
    path: &str,
    max_age: Option<i64>,
    secure: bool,
) -> HeaderValue {
    let mut text = format!("{name}={value}; Path={path}; HttpOnly; SameSite=Strict");
    if let Some(seconds) = max_age {
        text.push_str(&format!("; Max-Age={seconds}"));
    }
    if secure {
        text.push_str("; Secure");
    }
    let mut header = HeaderValue::from_str(&text).expect("tokens are plain text");
    header.set_sensitive(true);
    header
}

impl Auth {
    /// The `__Host-` prefix makes browsers refuse a copy set by another
    /// subdomain. It needs HTTPS.
    pub(super) fn session_cookie(&self) -> &'static str {
        if self.secure(Side::App) {
            "__Host-innkeeper"
        } else {
            "innkeeper"
        }
    }

    pub(super) fn set_session_cookie(&self, value: &str, max_age: Option<i64>) -> HeaderValue {
        build_cookie(
            self.session_cookie(),
            value,
            "/",
            max_age,
            self.secure(Side::App),
        )
    }

    /// Without trust the browser forgets the cookie when it closes.
    pub(super) fn new_session_cookie(&self, token: &str, trusted: bool) -> HeaderValue {
        self.set_session_cookie(token, trusted.then_some(LONGEST_TRUSTED))
    }
}
