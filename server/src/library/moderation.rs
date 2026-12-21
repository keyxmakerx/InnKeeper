//! What an admin can do about published items.
//!
//! These have no routes yet. The admin part adds them under `/admin/api`, behind
//! an admin session. They must never be reachable with a user session, because
//! they show which account owns a pen name.

use std::collections::BTreeMap;

use inn_protocol::{ErrorCode, LibraryItem, ReasonCount, ReportReason, ReportedItem};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use super::{
    store::{self, entries, entry, from_name, to_name},
    today,
};
use crate::error::ApiError;

/// Everything with an open report, most reported first.
pub async fn reported(db: &SqlitePool) -> Result<Vec<ReportedItem>, ApiError> {
    let mut tx = db.begin().await?;
    let mut reasons: BTreeMap<Uuid, Vec<ReasonCount>> = BTreeMap::new();
    for row in sqlx::query(
        "SELECT item_id, reason, count(*) AS count FROM library_reports \
         GROUP BY item_id, reason ORDER BY count DESC, reason",
    )
    .fetch_all(&mut *tx)
    .await?
    {
        reasons
            .entry(row.try_get("item_id")?)
            .or_default()
            .push(ReasonCount {
                reason: from_name(row.try_get("reason")?)?,
                count: row.try_get("count")?,
            });
    }
    let mut items = Vec::new();
    for (id, reasons) in reasons {
        let row = sqlx::query(entries!("WHERE i.id = ?"))
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        let entry = entry(&row)?;
        let account: Uuid = sqlx::query_scalar("SELECT user_id FROM library_creators WHERE id = ?")
            .bind(entry.creator.id)
            .fetch_one(&mut *tx)
            .await?;
        items.push(ReportedItem {
            stopped: store::is_stopped(&mut tx, account).await?,
            entry,
            account,
            reasons,
        });
    }
    items.sort_by_key(|item| {
        std::cmp::Reverse(item.reasons.iter().map(|reason| reason.count).sum::<u32>())
    });
    Ok(items)
}

/// The item as every reader sees it.
pub async fn read(db: &SqlitePool, item: Uuid) -> Result<LibraryItem, ApiError> {
    store::item(db, item).await
}

/// Closes the reports of an item that may stay. People can report it again.
pub async fn dismiss(db: &SqlitePool, item: Uuid) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM library_reports WHERE item_id = ?")
        .bind(item)
        .execute(db)
        .await?;
    Ok(())
}

/// Deletes an item with its text and pictures, and tells its creator why.
pub async fn take_down(db: &SqlitePool, item: Uuid, reason: ReportReason) -> Result<(), ApiError> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let done = sqlx::query(
        "INSERT INTO library_taken_down (item_id, user_id, reason, day) \
         SELECT i.id, c.user_id, ?, ? FROM library_items i \
         JOIN library_creators c ON c.id = i.creator_id WHERE i.id = ?",
    )
    .bind(to_name(reason)?)
    .bind(today())
    .bind(item)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    sqlx::query("DELETE FROM library_items WHERE id = ?")
        .bind(item)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Keeps an account from publishing under any pen name, or allows it again.
/// What it has already published stays until it is taken down.
pub async fn set_stopped(db: &SqlitePool, account: Uuid, stopped: bool) -> Result<(), ApiError> {
    let query = if stopped {
        sqlx::query(
            "INSERT INTO library_stopped (user_id) SELECT id FROM users WHERE id = ? \
             ON CONFLICT DO NOTHING",
        )
    } else {
        sqlx::query("DELETE FROM library_stopped WHERE user_id = ?")
    };
    query.bind(account).execute(db).await?;
    Ok(())
}
