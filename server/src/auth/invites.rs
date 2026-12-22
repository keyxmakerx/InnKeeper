//! Invites. There is no sign-up without one.

use axum::{extract::State, http::StatusCode};
use inn_protocol::{ErrorCode, InviteCheck, Private};
use sqlx::{SqliteConnection, SqlitePool};

use super::{now, token};
use crate::{AppState, error::ApiError, input::Input};

/// How often sign-up may fail because the email is taken.
const MAX_CONFLICTS: i64 = 5;
const VALID_FOR: i64 = 7 * 24 * 60 * 60;

/// Makes an invite that works once. The token goes after `#` in the link, so
/// that no server or proxy sees it in an address.
pub async fn create(db: &SqlitePool) -> Result<Private<String>, ApiError> {
    let (token, hash) = token::create()?;
    sqlx::query("INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)")
        .bind(&hash[..])
        .bind(now() + VALID_FOR)
        .execute(db)
        .await?;
    Ok(token)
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
    let hash = token::hash(input.invite.expose()).ok_or(ApiError(ErrorCode::NotFound))?;
    let found = sqlx::query("SELECT 1 FROM invites WHERE token_hash = ? AND expires_at > ?")
        .bind(&hash[..])
        .bind(now())
        .fetch_optional(&state.db)
        .await?;
    found
        .map(|_| StatusCode::NO_CONTENT)
        .ok_or(ApiError(ErrorCode::NotFound))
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
