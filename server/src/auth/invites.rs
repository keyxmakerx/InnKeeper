//! Invites. There is no sign-up without one.

use axum::{extract::State, http::StatusCode};
use inn_protocol::{ErrorCode, InviteCheck, InviteInfo, Private};
use sqlx::{SqliteConnection, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use super::{Auth, now, token};
use crate::{AppState, error::ApiError, input::Input};

/// How often sign-up may fail because the email is taken.
const MAX_CONFLICTS: i64 = 5;
const VALID_FOR: i64 = 7 * 24 * 60 * 60;

/// Makes an invite that works once.
pub async fn create(db: impl SqliteExecutor<'_>, note: &str) -> Result<Private<String>, ApiError> {
    let (token, hash) = token::create()?;
    sqlx::query("INSERT INTO invites (token_hash, expires_at, note) VALUES (?, ?, ?)")
        .bind(&hash[..])
        .bind(now() + VALID_FOR)
        .bind(note)
        .execute(db)
        .await?;
    Ok(token)
}

/// Those that can still be used, the newest first.
pub async fn list(db: &SqlitePool) -> Result<Vec<InviteInfo>, ApiError> {
    let rows: Vec<(Uuid, String, i64)> = sqlx::query_as(
        "SELECT id, note, expires_at FROM invites WHERE expires_at > ?
         ORDER BY expires_at DESC, id",
    )
    .bind(now())
    .fetch_all(db)
    .await?;
    let list = rows.into_iter().map(|(id, note, expires_at)| InviteInfo {
        id,
        note: note.into(),
        expires_at,
    });
    Ok(list.collect())
}

/// Answers `NotFound` if somebody has used it in the meantime.
pub async fn cancel(db: &mut SqliteConnection, id: Uuid) -> Result<(), ApiError> {
    let gone = sqlx::query("DELETE FROM invites WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?
        .rows_affected();
    if gone == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

impl Auth {
    /// The token goes after `#`, which browsers do not send, so that no server
    /// or proxy sees it in an address.
    pub fn invite_link(&self, token: &Private<String>) -> Private<String> {
        format!("{}/join#{}", self.0.app_origin, token.expose()).into()
    }
}

pub(super) async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM invites WHERE expires_at <= ?")
        .bind(now())
        .execute(db)
        .await?;
    Ok(())
}

/// Lets the sign-up page say early that an invite is used up.
pub(super) async fn check(
    State(state): State<AppState>,
    Input(input): Input<InviteCheck>,
) -> Result<StatusCode, ApiError> {
    require(&state.db, input.invite.expose()).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Fails if the invite cannot be used. Leaves it as it is.
pub(super) async fn require(db: &SqlitePool, token: &str) -> Result<(), ApiError> {
    let hash = token::hash(token).ok_or(ApiError(ErrorCode::NotFound))?;
    let found = sqlx::query("SELECT 1 FROM invites WHERE token_hash = ? AND expires_at > ?")
        .bind(&hash[..])
        .bind(now())
        .fetch_optional(db)
        .await?;
    found.map(|_| ()).ok_or(ApiError(ErrorCode::NotFound))
}

/// Uses up an invite. It comes back if the transaction is not committed.
pub(super) async fn redeem(db: &mut SqliteConnection, token: &str) -> Result<(), ApiError> {
    let hash = token::hash(token).ok_or(ApiError(ErrorCode::NotFound))?;
    let used = sqlx::query("DELETE FROM invites WHERE token_hash = ? AND expires_at > ?")
        .bind(&hash[..])
        .bind(now())
        .execute(db)
        .await?
        .rows_affected();
    if used == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

/// Counts a sign-up with an email that already has an account. After a few the
/// invite is gone, so that it cannot be used to find out who has one.
pub(super) async fn count_conflict(db: &mut SqliteConnection, token: &str) -> Result<(), ApiError> {
    let hash = token::hash(token).ok_or(ApiError(ErrorCode::NotFound))?;
    sqlx::query("UPDATE invites SET conflicts = conflicts + 1 WHERE token_hash = ?")
        .bind(&hash[..])
        .execute(&mut *db)
        .await?;
    sqlx::query("DELETE FROM invites WHERE token_hash = ? AND conflicts >= ?")
        .bind(&hash[..])
        .bind(MAX_CONFLICTS)
        .execute(db)
        .await?;
    Ok(())
}
