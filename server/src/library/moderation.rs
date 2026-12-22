//! What an admin can do about published items.
//!
//! Only `server/src/admin/reports.rs` calls these, behind an admin session. They
//! must never be reachable with a user session, because they show which account
//! owns a pen name.
//!
//! What changes something runs in the caller's transaction, which looks at the
//! admin's session again.

use inn_picture::Format;
use inn_protocol::{
    Correction, ErrorCode, LibraryItem, LibraryLevel, PublicStory, ReportReason, ReportedItem,
    WithdrawnItem,
};
use sqlx::{Row, SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{
    store::{self, entries, entry, from_json, from_name, next_seq, to_json, to_name},
    today,
};
use crate::error::ApiError;

/// Everything with an open report, most reported first.
pub async fn reported(db: &SqlitePool) -> Result<Vec<ReportedItem>, ApiError> {
    let mut tx = db.begin().await?;
    let reported: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT item_id FROM library_reports")
        .fetch_all(&mut *tx)
        .await?;
    let mut items = Vec::new();
    for id in reported {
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
            correction: store::correction(&row)?,
            entry,
            account,
            reasons: store::open_reports(&mut tx, id).await?,
        });
    }
    items.sort_by_key(|item| {
        std::cmp::Reverse(item.reasons.iter().map(|reason| reason.count).sum::<u32>())
    });
    Ok(items)
}

/// What creators withdrew in the last 90 days while it had open reports or a
/// correction, newest first.
pub async fn withdrawn(db: &SqlitePool) -> Result<Vec<WithdrawnItem>, ApiError> {
    let rows = sqlx::query(
        "SELECT item_id, user_id, reasons, corrected, level, day FROM library_withdrawn \
         ORDER BY day DESC, item_id",
    )
    .fetch_all(db)
    .await?;
    let mut items = Vec::new();
    for row in &rows {
        let level: Option<&str> = row.try_get("level")?;
        items.push(WithdrawnItem {
            id: row.try_get("item_id")?,
            account: row.try_get("user_id")?,
            reasons: from_json(row.try_get("reasons")?)?,
            corrected: row.try_get("corrected")?,
            level: level.map(from_name).transpose()?,
            day: row.try_get("day")?,
        });
    }
    Ok(items)
}

/// The item as every reader sees it.
pub async fn read(db: &SqlitePool, item: Uuid) -> Result<LibraryItem, ApiError> {
    store::item(db, item).await
}

/// A picture of a published item.
pub async fn picture(db: &SqlitePool, id: Uuid) -> Result<(Format, Vec<u8>), ApiError> {
    let (format, data): (String, Vec<u8>) = sqlx::query_as(
        "SELECT format, data FROM library_pictures WHERE id = ? AND item_id IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    let format = Format::from_mime(&format).ok_or(ApiError(ErrorCode::Internal))?;
    Ok((format, data))
}

pub async fn highest_level(db: &SqlitePool) -> Result<LibraryLevel, ApiError> {
    store::highest_level(&mut *db.acquire().await?).await
}

/// Refuses a decision about an item that has changed since the admin read it.
pub async fn require_revision(
    db: &mut SqliteConnection,
    item: Uuid,
    read: u32,
) -> Result<(), ApiError> {
    let now: Option<u32> = sqlx::query_scalar("SELECT revision FROM library_items WHERE id = ?")
        .bind(item)
        .fetch_optional(db)
        .await?;
    match now {
        None => Err(ApiError(ErrorCode::NotFound)),
        Some(now) if now != read => Err(ApiError(ErrorCode::Conflict)),
        Some(_) => Ok(()),
    }
}

/// Closes the reports of an item that may stay. People can report it again.
pub async fn dismiss(db: &mut SqliteConnection, item: Uuid) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM library_reports WHERE item_id = ?")
        .bind(item)
        .execute(db)
        .await?;
    Ok(())
}

/// Puts an item that was marked wrongly at a higher level, or adds themes to it.
/// Replaces any earlier correction, and an empty one takes it back. The creator
/// sees it and keeps it in later revisions.
///
/// A conflict means that the item cannot have that level, because an age in it is
/// empty or under 18. It can only be taken down then.
pub async fn correct(db: &mut SqliteConnection, new: &Correction) -> Result<(), ApiError> {
    if !new.check() {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let (level, themes, pictures, story): (String, String, String, String) =
        sqlx::query_as("SELECT level, themes, pictures, story FROM library_items WHERE id = ?")
            .bind(new.id)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(ApiError(ErrorCode::NotFound))?;
    let own: Vec<String> = from_json(&themes)?;
    let (level, themes) = new.apply(from_name(&level)?, &own);
    if !level.accepts(&themes) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let highest = store::highest_level(db).await?;
    if new.level.is_some_and(|least| least > highest) {
        return Err(ApiError(ErrorCode::Forbidden));
    }
    let pictures: Vec<Uuid> = from_json(&pictures)?;
    let story: PublicStory = from_json(&story)?;
    if story.check(level.is_explicit(), pictures.len()).is_err() {
        return Err(ApiError(ErrorCode::Conflict));
    }
    sqlx::query("DELETE FROM library_corrections WHERE item_id = ?")
        .bind(new.id)
        .execute(&mut *db)
        .await?;
    if new.level.is_some() || !new.themes.is_empty() {
        sqlx::query("INSERT INTO library_corrections (item_id, level, themes) VALUES (?, ?, ?)")
            .bind(new.id)
            .bind(new.level.map(to_name).transpose()?)
            .bind(to_json(&new.themes)?)
            .execute(&mut *db)
            .await?;
    }
    let seq = next_seq(db).await?;
    sqlx::query("UPDATE library_items SET seq = ? WHERE id = ?")
        .bind(seq)
        .bind(new.id)
        .execute(&mut *db)
        .await?;
    Ok(())
}

/// The highest level that new and updated items may have. Items that are already
/// above it stay until they are taken down.
pub async fn set_highest_level(
    db: &mut SqliteConnection,
    level: LibraryLevel,
) -> Result<(), ApiError> {
    sqlx::query("UPDATE library_settings SET highest_level = ?")
        .bind(to_name(level)?)
        .execute(db)
        .await?;
    Ok(())
}

/// Deletes an item with its text and pictures, and tells its creator why.
pub async fn take_down(
    db: &mut SqliteConnection,
    item: Uuid,
    reason: ReportReason,
) -> Result<(), ApiError> {
    let done = sqlx::query(
        "INSERT INTO library_taken_down (item_id, user_id, reason, day) \
         SELECT i.id, c.user_id, ?, ? FROM library_items i \
         JOIN library_creators c ON c.id = i.creator_id WHERE i.id = ?",
    )
    .bind(to_name(reason)?)
    .bind(today())
    .bind(item)
    .execute(&mut *db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    sqlx::query("DELETE FROM library_items WHERE id = ?")
        .bind(item)
        .execute(&mut *db)
        .await?;
    Ok(())
}

/// Keeps an account from publishing under any pen name, or allows it again.
/// What it has already published stays until it is taken down.
pub async fn set_stopped(
    db: &mut SqliteConnection,
    account: Uuid,
    stopped: bool,
) -> Result<(), ApiError> {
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
