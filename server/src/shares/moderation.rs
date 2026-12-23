//! What an admin can do about shares.
//!
//! Only `server/src/admin/reports.rs` calls these, behind an admin session. They
//! must never be reachable with a user session, because they open reported copies
//! and say who made them.
//!
//! What changes something runs in the caller's transaction, so that the caller can
//! check the admin's session in it. Begin it with `BEGIN IMMEDIATE`.

use inn_protocol::{ErrorCode, Private, ReportedShare};
use sqlx::{Row, Sqlite, SqliteConnection, SqlitePool, Transaction};
use uuid::Uuid;

use crate::{AppState, error::ApiError, seal::Seal};

/// Locks the secrets of reported shares in the database.
pub(super) fn seal(state: &AppState) -> Seal {
    Seal::new(&state.secret, "innkeeper/v1/reported-share")
}

/// All open reports, oldest first.
pub async fn reported(db: &SqlitePool) -> Result<Vec<ReportedShare>, ApiError> {
    let rows = sqlx::query(
        "SELECT id, user_id, day, size, \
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

/// Closes a report and deletes the copy and its secret. The same copy cannot be
/// reported again.
pub async fn close(tx: &mut Transaction<'_, Sqlite>, report: Uuid) -> Result<(), ApiError> {
    let copy_hash: Vec<u8> =
        sqlx::query_scalar("DELETE FROM share_reports WHERE id = ? RETURNING copy_hash")
            .bind(report)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ApiError(ErrorCode::NotFound))?;
    sqlx::query("UPDATE share_receipts SET closed = 1 WHERE copy_hash = ?")
        .bind(copy_hash)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Keeps an account from sharing, or allows it again. Stopping also deletes its
/// shares that nobody has opened yet, and its links to shared stories.
pub async fn set_stopped(
    tx: &mut Transaction<'_, Sqlite>,
    account: Uuid,
    stopped: bool,
) -> Result<(), ApiError> {
    let queries: &[&'static str] = if stopped {
        &[
            "INSERT INTO share_stopped (user_id) SELECT id FROM users WHERE id = ? \
             ON CONFLICT DO NOTHING",
            "DELETE FROM shares WHERE user_id = ? AND token_hash IS NULL",
            "DELETE FROM together_links \
             WHERE story IN (SELECT id FROM together_stories WHERE user_id = ?)",
        ]
    } else {
        &["DELETE FROM share_stopped WHERE user_id = ?"]
    };
    for query in queries {
        sqlx::query(*query).bind(account).execute(&mut **tx).await?;
    }
    Ok(())
}

pub(crate) async fn is_stopped(db: &mut SqliteConnection, account: Uuid) -> Result<bool, ApiError> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM share_stopped WHERE user_id = ?)")
            .bind(account)
            .fetch_one(db)
            .await?,
    )
}
