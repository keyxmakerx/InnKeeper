use inn_protocol::{ErrorCode, Private, ShareInfo};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use super::{DAY, Hash, SECRET, moderation, sha256, today};
use crate::{AppState, auth::CurrentUser, error::ApiError, storage};

const OPENS_FOR: i64 = 7 * DAY;
const REPORTABLE_FOR: i64 = 90 * DAY;
/// How many shares one user may make in that week, opened or not.
const MOST: i64 = 50;
/// Reported copies wait for the admin and count towards nobody's storage, so
/// without a limit they could fill the disk while the admin is away. How much
/// one account may report in a day is limited too, but never how much about one
/// sender: they could report themselves until there is no room for others.
const MOST_REPORTED: i64 = 2 << 30;

/// One user's own shares.
pub struct Sender {
    db: SqlitePool,
    user: Uuid,
    limit: u64,
}

impl Sender {
    pub fn new(state: &AppState, user: CurrentUser) -> Self {
        Self {
            db: state.db.clone(),
            user: user.id,
            limit: state.user_storage,
        }
    }

    /// Newest first.
    pub async fn list(&self) -> Result<Vec<ShareInfo>, ApiError> {
        let rows = sqlx::query(
            "SELECT id, last_day, token_hash IS NOT NULL AS opened FROM shares \
             WHERE user_id = ? AND last_day >= ? ORDER BY last_day DESC, rowid DESC",
        )
        .bind(self.user)
        .bind(today())
        .fetch_all(&self.db)
        .await?;
        let info = rows.iter().map(|row| {
            Ok(ShareInfo {
                id: row.try_get("id")?,
                last_day: row.try_get("last_day")?,
                opened: row.try_get("opened")?,
            })
        });
        Ok(info.collect::<Result<_, sqlx::Error>>()?)
    }

    /// Sending the same copy twice is fine, because an answer can get lost.
    pub async fn make(&self, find_hash: Hash, copy: &[u8]) -> Result<ShareInfo, ApiError> {
        let copy_hash = sha256(copy);
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await?;
        if moderation::is_stopped(&mut tx, self.user).await? {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        let before = sqlx::query(
            "SELECT id, last_day, token_hash IS NOT NULL AS opened FROM shares \
             WHERE user_id = ? AND find_hash = ? AND copy_hash = ? AND last_day >= ?",
        )
        .bind(self.user)
        .bind(&find_hash[..])
        .bind(&copy_hash[..])
        .bind(today())
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(row) = before {
            return Ok(ShareInfo {
                id: row.try_get("id")?,
                last_day: row.try_get("last_day")?,
                opened: row.try_get("opened")?,
            });
        }
        // A copy belongs to whoever sent it first, so that nobody can put their
        // name, or have another's put, on something that was already shared.
        let known: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shares WHERE copy_hash = ?1 OR find_hash = ?2) \
             OR EXISTS (SELECT 1 FROM share_receipts WHERE copy_hash = ?1)",
        )
        .bind(&copy_hash[..])
        .bind(&find_hash[..])
        .fetch_one(&mut *tx)
        .await?;
        if known {
            return Err(ApiError(ErrorCode::Conflict));
        }
        let made: i64 =
            sqlx::query_scalar("SELECT count(*) FROM shares WHERE user_id = ? AND last_day >= ?")
                .bind(self.user)
                .bind(today())
                .fetch_one(&mut *tx)
                .await?;
        if made >= MOST {
            return Err(ApiError(ErrorCode::RateLimited));
        }

        let share = ShareInfo {
            id: Uuid::new_v4(),
            last_day: today() + OPENS_FOR,
            opened: false,
        };
        let used = storage::used(&mut tx, self.user).await?;
        sqlx::query(
            "INSERT INTO shares (id, user_id, find_hash, copy_hash, last_day, data) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(share.id)
        .bind(self.user)
        .bind(&find_hash[..])
        .bind(&copy_hash[..])
        .bind(share.last_day)
        .bind(copy)
        .execute(&mut *tx)
        .await?;
        storage::check_room(&mut tx, self.user, used, self.limit).await?;
        tx.commit().await?;
        Ok(share)
    }

    /// Deletes a share that nobody has opened yet. One that was opened stays, so
    /// that this cannot get in the way of a report.
    pub async fn stop(&self, id: Uuid) -> Result<(), ApiError> {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await?;
        let done =
            sqlx::query("DELETE FROM shares WHERE user_id = ? AND id = ? AND token_hash IS NULL")
                .bind(self.user)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        let opened: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shares WHERE user_id = ? AND id = ?)")
                .bind(self.user)
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        tx.commit().await?;
        match (done.rows_affected(), opened) {
            (0, true) => Err(ApiError(ErrorCode::Conflict)),
            (0, false) => Err(ApiError(ErrorCode::NotFound)),
            _ => Ok(()),
        }
    }
}

/// Gives out a copy to the first token that asks for it, and to that one again.
/// From then on a report about it is believed. A link of a user the admin has
/// switched off no longer opens, but a copy that was already opened still does.
pub async fn open(db: &SqlitePool, find: Hash, token: Hash) -> Result<Vec<u8>, ApiError> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let copy: Vec<u8> = sqlx::query_scalar(
        "UPDATE shares SET token_hash = ?1 WHERE find_hash = ?2 AND last_day >= ?3 \
         AND data IS NOT NULL AND (token_hash = ?1 OR (token_hash IS NULL \
         AND user_id IN (SELECT id FROM users WHERE disabled = 0))) RETURNING data",
    )
    .bind(&token[..])
    .bind(&find[..])
    .bind(today())
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    sqlx::query(
        "INSERT INTO share_receipts (copy_hash, user_id, size, last_day) \
         SELECT copy_hash, user_id, length(data), ? FROM shares WHERE find_hash = ? \
         ON CONFLICT DO NOTHING",
    )
    .bind(today() + REPORTABLE_FOR)
    .bind(&find[..])
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(copy)
}

/// Deletes the copy once its receiver has it, and answers the last day for a
/// report.
pub async fn done(db: &SqlitePool, find: Hash, token: Hash) -> Result<i64, ApiError> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let copy_hash: Vec<u8> = sqlx::query_scalar(
        "UPDATE shares SET data = NULL WHERE find_hash = ? AND token_hash = ? \
         RETURNING copy_hash",
    )
    .bind(&find[..])
    .bind(&token[..])
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    let last_day = sqlx::query_scalar("SELECT last_day FROM share_receipts WHERE copy_hash = ?")
        .bind(copy_hash)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(last_day)
}

/// Keeps a reported copy for the admin, if this server really handed it out.
/// Reporting it again changes nothing, also after the admin has closed it.
pub async fn report(
    state: &AppState,
    reporter: CurrentUser,
    secret: &Private<[u8; SECRET]>,
    copy: &[u8],
) -> Result<(), ApiError> {
    let copy_hash = sha256(copy);
    let id = Uuid::new_v4();
    let secret = moderation::seal(state).lock(id.as_bytes(), secret.expose())?;
    let mut tx = state.db.begin_with("BEGIN IMMEDIATE").await?;
    let (sender, size, closed): (Option<Uuid>, i64, bool) = sqlx::query_as(
        "SELECT user_id, size, closed FROM share_receipts WHERE copy_hash = ? AND last_day >= ?",
    )
    .bind(&copy_hash[..])
    .bind(today())
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    let (known, stored): (bool, i64) = sqlx::query_as(
        "SELECT coalesce(max(copy_hash = ?), 0), coalesce(sum(size), 0) FROM share_reports",
    )
    .bind(&copy_hash[..])
    .fetch_one(&mut *tx)
    .await?;
    if closed || known {
        return Ok(());
    }
    if stored + size > MOST_REPORTED {
        return Err(ApiError(ErrorCode::RateLimited));
    }
    // Together with their reports from shared stories.
    state.rooms.count_report(reporter.id, copy.len())?;
    sqlx::query(
        "INSERT INTO share_reports (id, copy_hash, user_id, day, size, secret, data) \
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(&copy_hash[..])
    .bind(sender)
    .bind(today())
    .bind(size)
    .bind(secret)
    .bind(copy)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Deletes what has run out. Runs on a timer. Reports stay until they are closed.
pub async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    for query in [
        "DELETE FROM shares WHERE last_day < ?",
        "DELETE FROM share_receipts WHERE last_day < ?",
    ] {
        sqlx::query(query).bind(today()).execute(db).await?;
    }
    Ok(())
}
