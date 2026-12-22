//! What an admin can do about shares.
//!
//! These have no routes yet. The admin part adds them under `/admin/api`, behind
//! an admin session. They must never be reachable with a user session, because
//! they open reported copies and say who made them.

use inn_protocol::{ErrorCode, Private, ReportedShare};
use sqlx::{Row, SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::{AppState, error::ApiError, seal::Seal};

/// Locks the secrets of reported shares in the database.
pub(super) fn seal(state: &AppState) -> Seal {
    Seal::new(&state.secret, "innkeeper/v1/reported-share")
}

/// All open reports, oldest first.
pub async fn reported(db: &SqlitePool) -> Result<Vec<ReportedShare>, ApiError> {
    let rows = sqlx::query(
        "SELECT id, user_id, day, length(data) AS size, \
         user_id IN (SELECT user_id FROM share_stopped) AS stopped \
         FROM share_reports ORDER BY day, rowid",
    )
    .fetch_all(db)
    .await?;
    let shares = rows.iter().map(|row| {
        Ok(ReportedShare {
            id: row.try_get("id")?,
            account: row.try_get("user_id")?,
            stopped: row.try_get::<Option<bool>, _>("stopped")?.unwrap_or(false),
            day: row.try_get("day")?,
            size: row.try_get("size")?,
        })
    });
    Ok(shares.collect::<Result<_, sqlx::Error>>()?)
}

/// The secret (32 bytes) and then the copy, as they were reported. The admin's
/// page opens it with `web/src/app/vault/share.ts` and must treat what is inside
/// as hostile.
pub async fn read(state: &AppState, report: Uuid) -> Result<Private<Vec<u8>>, ApiError> {
    let (secret, copy): (Vec<u8>, Vec<u8>) =
        sqlx::query_as("SELECT secret, data FROM share_reports WHERE id = ?")
            .bind(report)
            .fetch_optional(&state.db)
            .await?
            .ok_or(ApiError(ErrorCode::NotFound))?;
    let mut both = seal(state).open(report.as_bytes(), &secret)?;
    both.extend(copy);
    Ok(Private::new(both))
}

/// Closes a report and deletes the copy and its secret.
pub async fn close(db: &SqlitePool, report: Uuid) -> Result<(), ApiError> {
    let done = sqlx::query("DELETE FROM share_reports WHERE id = ?")
        .bind(report)
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    Ok(())
}

/// Keeps an account from sharing, or allows it again. Stopping also deletes its
/// shares that nobody has opened yet.
pub async fn set_stopped(db: &SqlitePool, account: Uuid, stopped: bool) -> Result<(), ApiError> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    if stopped {
        sqlx::query(
            "INSERT INTO share_stopped (user_id) SELECT id FROM users WHERE id = ? \
             ON CONFLICT DO NOTHING",
        )
        .bind(account)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM shares WHERE user_id = ? AND token_hash IS NULL")
            .bind(account)
            .execute(&mut *tx)
            .await?;
    } else {
        sqlx::query("DELETE FROM share_stopped WHERE user_id = ?")
            .bind(account)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub(super) async fn is_stopped(db: &mut SqliteConnection, account: Uuid) -> Result<bool, ApiError> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM share_stopped WHERE user_id = ?)")
            .bind(account)
            .fetch_one(db)
            .await?,
    )
}
