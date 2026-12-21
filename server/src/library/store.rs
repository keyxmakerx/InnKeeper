use inn_picture::Format;
use inn_protocol::{
    CatalogueEntry, CataloguePage, Creator, ErrorCode, LibraryItem, MyLibrary, Publish, Published,
    Report, Revision, TakenDown,
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use sqlx::{Row, Sqlite, SqliteConnection, SqlitePool, Transaction, sqlite::SqliteRow};
use uuid::Uuid;

use super::{DAY, now, today};
use crate::{auth::CurrentUser, error::ApiError};

const MAX_CREATORS: i64 = 5;
/// Pen names in use and given up lately, so that nobody can reserve many names
/// by adding and deleting them.
const MAX_NAMES: i64 = 20;
const RENAME_EVERY: i64 = 7 * DAY;
const MAX_ITEMS: i64 = 500;
/// Text and pictures of one account together.
const MAX_BYTES: i64 = 512 << 20;
/// Every change is downloaded by everybody, so they are limited per day.
const MAX_CHANGES_A_DAY: i64 = 100;
const MAX_REVISIONS_SHOWN: i64 = 100;

/// A query for catalogue entries, with the given ending.
macro_rules! entries {
    ($ending:literal) => {
        concat!(
            "SELECT i.id, i.seq, i.kind, i.name, i.summary, i.tags, i.explicit, i.picture, \
             i.revision, c.id AS creator_id, c.name AS creator_name \
             FROM library_items i JOIN library_creators c ON c.id = i.creator_id ",
            $ending
        )
    };
}
pub(super) use entries;

pub(super) fn entry(row: &SqliteRow) -> Result<CatalogueEntry, sqlx::Error> {
    Ok(CatalogueEntry {
        id: row.try_get("id")?,
        kind: from_name(row.try_get("kind")?)?,
        name: row.try_get("name")?,
        summary: row.try_get("summary")?,
        tags: from_json(row.try_get("tags")?)?,
        explicit: row.try_get("explicit")?,
        creator: Creator {
            id: row.try_get("creator_id")?,
            name: row.try_get("creator_name")?,
        },
        revision: row.try_get("revision")?,
        picture: row.try_get("picture")?,
    })
}

/// Everything that changed after `since`. The rows and `latest` come from one
/// transaction, so that no change can fall between them.
pub async fn catalogue(db: &SqlitePool, since: i64, limit: u32) -> Result<CataloguePage, ApiError> {
    let mut tx = db.begin().await?;
    let latest: i64 = sqlx::query_scalar("SELECT seq FROM library_clock")
        .fetch_one(&mut *tx)
        .await?;
    // Up to one page of each kind, of which the earliest `limit` are sent.
    let changed = sqlx::query(entries!("WHERE i.seq > ? ORDER BY i.seq LIMIT ?"))
        .bind(since)
        .bind(limit)
        .fetch_all(&mut *tx)
        .await?;
    let gone: Vec<(i64, Uuid)> =
        sqlx::query_as("SELECT seq, id FROM library_gone WHERE seq > ? ORDER BY seq LIMIT ?")
            .bind(since)
            .bind(limit)
            .fetch_all(&mut *tx)
            .await?;

    let mut seqs = gone.iter().map(|(seq, _)| *seq).collect::<Vec<_>>();
    for row in &changed {
        seqs.push(row.try_get("seq")?);
    }
    seqs.sort_unstable();
    let last = seqs.get(limit as usize - 1).copied().unwrap_or(latest);
    let mut entries = Vec::new();
    for row in &changed {
        if row.try_get::<i64, _>("seq")? <= last {
            entries.push(entry(row)?);
        }
    }
    Ok(CataloguePage {
        entries,
        gone: gone
            .into_iter()
            .filter(|(seq, _)| *seq <= last)
            .map(|(_, id)| id)
            .collect(),
        next: (last < latest).then_some(last as u64),
        latest: latest as u64,
    })
}

pub async fn item(db: &SqlitePool, id: Uuid) -> Result<LibraryItem, ApiError> {
    let mut tx = db.begin().await?;
    let row = sqlx::query(entries!("WHERE i.id = ?"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
    let (pictures, story): (String, String) =
        sqlx::query_as("SELECT pictures, story FROM library_items WHERE id = ?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    let mut revisions: Vec<Revision> = sqlx::query_as(
        "SELECT number, note, day FROM library_revisions WHERE item_id = ? \
         ORDER BY number DESC LIMIT ?",
    )
    .bind(id)
    .bind(MAX_REVISIONS_SHOWN)
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|(number, note, day)| Revision { number, note, day })
    .collect();
    revisions.reverse();
    Ok(LibraryItem {
        entry: entry(&row)?,
        pictures: from_json(&pictures)?,
        story: from_json(&story)?,
        revisions,
    })
}

/// A second report of the same item by the same person changes nothing.
pub async fn report(db: &SqlitePool, report: Report, reporter: &[u8]) -> Result<(), ApiError> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("SELECT 1 FROM library_items WHERE id = ?")
        .bind(report.id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
    sqlx::query(
        "INSERT INTO library_reports (item_id, reporter, reason) VALUES (?, ?, ?) \
         ON CONFLICT DO NOTHING",
    )
    .bind(report.id)
    .bind(reporter)
    .bind(to_name(report.reason)?)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// What one user may do in the library. Every query that changes an item, a pen
/// name or a picture on a user's behalf is here and limited to `self.user`.
pub struct Publisher {
    db: SqlitePool,
    user: Uuid,
}

impl Publisher {
    pub fn new(db: &SqlitePool, user: CurrentUser) -> Self {
        Self {
            db: db.clone(),
            user: user.id,
        }
    }

    pub async fn mine(&self) -> Result<MyLibrary, ApiError> {
        let mut tx = self.db.begin().await?;
        let creators: Vec<(Uuid, String)> =
            sqlx::query_as("SELECT id, name FROM library_creators WHERE user_id = ? ORDER BY name")
                .bind(self.user)
                .fetch_all(&mut *tx)
                .await?;
        let items = sqlx::query(entries!("WHERE c.user_id = ? ORDER BY i.seq DESC"))
            .bind(self.user)
            .fetch_all(&mut *tx)
            .await?;
        let removed = sqlx::query(
            "SELECT item_id, reason, day FROM library_taken_down WHERE user_id = ? ORDER BY day",
        )
        .bind(self.user)
        .fetch_all(&mut *tx)
        .await?;
        let mut taken_down = Vec::new();
        for row in &removed {
            taken_down.push(TakenDown {
                id: row.try_get("item_id")?,
                reason: from_name(row.try_get("reason")?)?,
                day: row.try_get("day")?,
            });
        }
        let unused_pictures = sqlx::query_scalar(
            "SELECT id FROM library_pictures WHERE user_id = ? AND item_id IS NULL",
        )
        .bind(self.user)
        .fetch_all(&mut *tx)
        .await?;
        Ok(MyLibrary {
            creators: creators
                .into_iter()
                .map(|(id, name)| Creator { id, name })
                .collect(),
            items: items.iter().map(entry).collect::<Result<_, _>>()?,
            taken_down,
            unused_pictures,
            stopped: is_stopped(&mut tx, self.user).await?,
        })
    }

    /// Starts a change. Taking the write lock first keeps two changes from
    /// getting the same number. Dropping the transaction undoes it.
    async fn begin(&self) -> Result<Transaction<'static, Sqlite>, ApiError> {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await?;
        if is_stopped(&mut tx, self.user).await? {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        Ok(tx)
    }

    async fn count_change(&self, db: &mut SqliteConnection) -> Result<(), ApiError> {
        let changes: i64 = sqlx::query_scalar(
            "INSERT INTO library_activity (user_id, day, changes) VALUES (?, ?, 1) \
             ON CONFLICT DO UPDATE SET \
             changes = CASE WHEN day = excluded.day THEN changes + 1 ELSE 1 END, \
             day = excluded.day RETURNING changes",
        )
        .bind(self.user)
        .bind(today())
        .fetch_one(db)
        .await?;
        if changes > MAX_CHANGES_A_DAY {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        Ok(())
    }

    async fn check_room(&self, db: &mut SqliteConnection) -> Result<(), ApiError> {
        let used: i64 = sqlx::query_scalar(
            "SELECT (SELECT coalesce(sum(length(data)), 0) FROM library_pictures \
                     WHERE user_id = ?1) \
                  + (SELECT coalesce(sum(octet_length(story)), 0) FROM library_items \
                     WHERE creator_id IN (SELECT id FROM library_creators WHERE user_id = ?1))",
        )
        .bind(self.user)
        .fetch_one(db)
        .await?;
        if used > MAX_BYTES {
            return Err(ApiError(ErrorCode::TooLarge));
        }
        Ok(())
    }

    /// Another user's pen name is answered like one that does not exist.
    async fn check_creator(&self, db: &mut SqliteConnection, id: Uuid) -> Result<(), ApiError> {
        sqlx::query("SELECT 1 FROM library_creators WHERE id = ? AND user_id = ?")
            .bind(id)
            .bind(self.user)
            .fetch_optional(db)
            .await?
            .map(|_| ())
            .ok_or(ApiError(ErrorCode::NotFound))
    }

    /// Refuses a name that someone else gave up lately. Taking back an own one
    /// ends its reservation.
    async fn take_name(&self, db: &mut SqliteConnection, key: &str) -> Result<(), ApiError> {
        let reserved = sqlx::query(
            "SELECT 1 FROM library_old_names \
             WHERE name_key = ? AND until > ? AND user_id IS NOT ?",
        )
        .bind(key)
        .bind(now())
        .bind(self.user)
        .fetch_optional(&mut *db)
        .await?;
        if reserved.is_some() {
            return Err(ApiError(ErrorCode::Conflict));
        }
        sqlx::query("DELETE FROM library_old_names WHERE name_key = ?")
            .bind(key)
            .execute(db)
            .await?;
        Ok(())
    }

    pub async fn add_creator(&self, name: String, key: &str) -> Result<Creator, ApiError> {
        let mut tx = self.begin().await?;
        let (used, old): (i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM library_creators WHERE user_id = ?1), \
             (SELECT count(*) FROM library_old_names WHERE user_id = ?1 AND until > ?2)",
        )
        .bind(self.user)
        .bind(now())
        .fetch_one(&mut *tx)
        .await?;
        if used >= MAX_CREATORS || used + old >= MAX_NAMES {
            return Err(ApiError(ErrorCode::TooLarge));
        }
        self.take_name(&mut tx, key).await?;
        let id = Uuid::new_v4();
        let done = sqlx::query(
            "INSERT INTO library_creators (id, user_id, name, name_key) VALUES (?, ?, ?, ?) \
             ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(self.user)
        .bind(&name)
        .bind(key)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }
        tx.commit().await?;
        Ok(Creator { id, name })
    }

    pub async fn rename_creator(&self, id: Uuid, name: &str, key: &str) -> Result<(), ApiError> {
        let mut tx = self.begin().await?;
        self.check_creator(&mut tx, id).await?;
        self.count_change(&mut tx).await?;
        // Every item is sent to everyone again with the new name.
        let renamed_at: i64 =
            sqlx::query_scalar("SELECT renamed_at FROM library_creators WHERE id = ?")
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        if renamed_at > now() - RENAME_EVERY {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        self.take_name(&mut tx, key).await?;
        let done = sqlx::query(
            "UPDATE OR IGNORE library_creators SET name = ?, name_key = ?, renamed_at = ? \
             WHERE id = ?",
        )
        .bind(name)
        .bind(key)
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }
        // Browsers learn the new name from the entries that carry it.
        let items: Vec<Uuid> =
            sqlx::query_scalar("SELECT id FROM library_items WHERE creator_id = ?")
                .bind(id)
                .fetch_all(&mut *tx)
                .await?;
        for item in items {
            let seq = next_seq(&mut tx).await?;
            sqlx::query("UPDATE library_items SET seq = ? WHERE id = ?")
                .bind(seq)
                .bind(item)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn delete_creator(&self, id: Uuid) -> Result<(), ApiError> {
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await?;
        self.check_creator(&mut tx, id).await?;
        let done = sqlx::query(
            "DELETE FROM library_creators WHERE id = ?1 \
             AND NOT EXISTS (SELECT 1 FROM library_items WHERE creator_id = ?1)",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }
        tx.commit().await?;
        Ok(())
    }

    /// The item must have passed [`Publish::check`].
    pub async fn publish(&self, item: &Publish) -> Result<Published, ApiError> {
        let mut tx = self.begin().await?;
        self.check_creator(&mut tx, item.creator).await?;
        self.count_change(&mut tx).await?;
        let published = match item.update {
            None => {
                self.check_item_count(&mut tx).await?;
                Published {
                    id: Uuid::new_v4(),
                    revision: 1,
                }
            }
            Some(update) => {
                let (creator, kind, revision): (Uuid, String, u32) = sqlx::query_as(
                    "SELECT creator_id, kind, revision FROM library_items WHERE id = ? \
                     AND creator_id IN (SELECT id FROM library_creators WHERE user_id = ?)",
                )
                .bind(update.id)
                .bind(self.user)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(ApiError(ErrorCode::NotFound))?;
                // Moving an item would show that two pen names are one person.
                if creator != item.creator || kind != to_name(item.kind)? {
                    return Err(ApiError(ErrorCode::BadRequest));
                }
                if revision != update.base_revision {
                    return Err(ApiError(ErrorCode::Conflict));
                }
                Published {
                    id: update.id,
                    revision: revision + 1,
                }
            }
        };
        let seq = next_seq(&mut tx).await?;
        sqlx::query(
            "INSERT INTO library_items \
             (id, creator_id, seq, kind, name, summary, tags, explicit, picture, pictures, \
             revision, story) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, name = excluded.name, \
             summary = excluded.summary, tags = excluded.tags, explicit = excluded.explicit, \
             picture = excluded.picture, pictures = excluded.pictures, \
             revision = excluded.revision, story = excluded.story",
        )
        .bind(published.id)
        .bind(item.creator)
        .bind(seq)
        .bind(to_name(item.kind)?)
        .bind(&item.name)
        .bind(&item.summary)
        .bind(to_json(&item.tags)?)
        .bind(item.explicit)
        .bind(item.picture.map(|at| item.pictures[usize::from(at)]))
        .bind(to_json(&item.pictures)?)
        .bind(published.revision)
        .bind(to_json(&item.story)?)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO library_revisions (item_id, number, note, day) VALUES (?, ?, ?, ?)",
        )
        .bind(published.id)
        .bind(published.revision)
        .bind(&item.note)
        .bind(today())
        .execute(&mut *tx)
        .await?;
        self.use_pictures(&mut tx, published.id, &item.pictures)
            .await?;
        self.check_room(&mut tx).await?;
        tx.commit().await?;
        Ok(published)
    }

    async fn check_item_count(&self, db: &mut SqliteConnection) -> Result<(), ApiError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM library_items \
             WHERE creator_id IN (SELECT id FROM library_creators WHERE user_id = ?)",
        )
        .bind(self.user)
        .fetch_one(db)
        .await?;
        if count >= MAX_ITEMS {
            return Err(ApiError(ErrorCode::TooLarge));
        }
        Ok(())
    }

    /// Ties pictures to an item, and deletes those it no longer shows. Each
    /// belongs to one item, so that it always goes when its item goes.
    async fn use_pictures(
        &self,
        db: &mut SqliteConnection,
        item: Uuid,
        wanted: &[Uuid],
    ) -> Result<(), ApiError> {
        for id in wanted {
            let done = sqlx::query(
                "UPDATE library_pictures SET item_id = ?1 \
                 WHERE id = ?2 AND user_id = ?3 AND (item_id IS NULL OR item_id = ?1)",
            )
            .bind(item)
            .bind(id)
            .bind(self.user)
            .execute(&mut *db)
            .await?;
            if done.rows_affected() == 0 {
                return Err(ApiError(ErrorCode::BadRequest));
            }
        }
        let present: Vec<Uuid> =
            sqlx::query_scalar("SELECT id FROM library_pictures WHERE item_id = ?")
                .bind(item)
                .fetch_all(&mut *db)
                .await?;
        for id in present.iter().filter(|id| !wanted.contains(id)) {
            sqlx::query("DELETE FROM library_pictures WHERE id = ?")
                .bind(id)
                .execute(&mut *db)
                .await?;
        }
        Ok(())
    }

    /// Also open to a creator who was stopped. Everything that belongs to the
    /// item goes with it, and the catalogue learns that it is gone.
    pub async fn withdraw(&self, id: Uuid) -> Result<(), ApiError> {
        let done = sqlx::query(
            "DELETE FROM library_items WHERE id = ? \
             AND creator_id IN (SELECT id FROM library_creators WHERE user_id = ?)",
        )
        .bind(id)
        .bind(self.user)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::NotFound));
        }
        Ok(())
    }

    pub async fn add_picture(&self, id: Uuid, format: Format, data: &[u8]) -> Result<(), ApiError> {
        let mut tx = self.begin().await?;
        sqlx::query(
            "INSERT INTO library_pictures (id, user_id, uploaded_at, format, data) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(self.user)
        .bind(now())
        .bind(format.mime())
        .bind(data)
        .execute(&mut *tx)
        .await?;
        self.check_room(&mut tx).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Deletes an uploaded picture that no item uses.
    pub async fn discard_picture(&self, id: Uuid) -> Result<(), ApiError> {
        let done = sqlx::query(
            "DELETE FROM library_pictures WHERE id = ? AND user_id = ? AND item_id IS NULL",
        )
        .bind(id)
        .bind(self.user)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::NotFound));
        }
        Ok(())
    }

    /// A picture that no item uses yet is shown to its uploader only.
    pub async fn picture(&self, id: Uuid) -> Result<(Format, Vec<u8>), ApiError> {
        let (format, data): (String, Vec<u8>) = sqlx::query_as(
            "SELECT format, data FROM library_pictures \
             WHERE id = ? AND (item_id IS NOT NULL OR user_id = ?)",
        )
        .bind(id)
        .bind(self.user)
        .fetch_optional(&self.db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
        let format = Format::from_mime(&format).ok_or(ApiError(ErrorCode::Internal))?;
        Ok((format, data))
    }
}

/// Deletes what has had its time: pictures left over from publishing that was
/// never finished, and reservations of old names.
pub async fn clean_up(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM library_pictures WHERE item_id IS NULL AND uploaded_at <= ?")
        .bind(now() - DAY)
        .execute(db)
        .await?;
    sqlx::query("DELETE FROM library_old_names WHERE until <= ?")
        .bind(now())
        .execute(db)
        .await?;
    Ok(())
}

async fn next_seq(db: &mut SqliteConnection) -> Result<i64, ApiError> {
    Ok(
        sqlx::query_scalar("UPDATE library_clock SET seq = seq + 1 RETURNING seq")
            .fetch_one(db)
            .await?,
    )
}

pub(super) async fn is_stopped(db: &mut SqliteConnection, user: Uuid) -> Result<bool, ApiError> {
    let row = sqlx::query("SELECT 1 FROM library_stopped WHERE user_id = ?")
        .bind(user)
        .fetch_optional(db)
        .await?;
    Ok(row.is_some())
}

/// How a fixed name is written in the database, the same as on the wire.
pub(super) fn to_name(value: impl Serialize) -> Result<String, ApiError> {
    match serde_json::to_value(value) {
        Ok(Value::String(name)) => Ok(name),
        _ => Err(ApiError(ErrorCode::Internal)),
    }
}

pub(super) fn from_name<T: DeserializeOwned>(name: &str) -> Result<T, sqlx::Error> {
    serde_json::from_value(Value::String(name.into())).map_err(unreadable)
}

fn to_json(value: &impl Serialize) -> Result<String, ApiError> {
    serde_json::to_string(value).map_err(|_| ApiError(ErrorCode::Internal))
}

fn from_json<T: DeserializeOwned>(text: &str) -> Result<T, sqlx::Error> {
    serde_json::from_str(text).map_err(unreadable)
}

/// The reason is dropped on purpose, because it can quote what was published.
fn unreadable(_: serde_json::Error) -> sqlx::Error {
    sqlx::Error::Decode("a library row cannot be read".into())
}
