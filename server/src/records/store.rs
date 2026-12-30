use std::{
    collections::HashSet,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine, prelude::BASE64_STANDARD};
use futures_util::{Stream, TryStreamExt};
use inn_protocol::{
    Collection, ErrorCode, KeepPictures, PictureInfo, PicturePage, Record, RecordPage, RecordWrite,
};
use serde::{
    Deserialize,
    de::{IntoDeserializer, value::StrDeserializer},
};
use sqlx::{Row, SqliteConnection, SqliteExecutor, SqlitePool, sqlite::SqliteRow};
use uuid::Uuid;

use super::{MAX_RECORD, bad_request, check_sealed};
use crate::{
    AppState,
    auth::{
        sessions::CurrentSession,
        vaults::{self, Vault},
    },
    error::ApiError,
    storage,
};

/// A page stops early once its records add up to this many bytes.
const MAX_PAGE_BYTES: usize = 4 << 20;

/// Starts a query with `tree`: the record `?2` of the user `?1` and everything below it.
/// UNION drops repeats, so records that point at each other end the search. CROSS JOIN
/// makes SQLite look up what is below each one. Left to choose, it reads all of the user's
/// records for each.
macro_rules! tree {
    () => {
        "WITH RECURSIVE tree (id) AS (SELECT ?2 UNION SELECT records.id \
             FROM tree CROSS JOIN records ON records.user_id = ?1 AND parent_id = tree.id) "
    };
}

/// One user's records. All queries on these tables live in this file, and
/// each is limited to `self.user`.
pub struct Store {
    db: SqlitePool,
    user: Uuid,
    session: CurrentSession,
    limit: u64,
}

/// The highest `seq` that a user's records use, or 0.
pub async fn latest(db: impl SqliteExecutor<'_>, user: Uuid) -> Result<i64, ApiError> {
    let sql = "SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?";
    Ok(sqlx::query_scalar(sql).bind(user).fetch_one(db).await?)
}

/// A checked [`RecordWrite`].
pub struct Write {
    id: Uuid,
    collection: Collection,
    parent: Option<Uuid>,
    base_version: u32,
    blob: Option<Vec<u8>>,
}

impl TryFrom<RecordWrite> for Write {
    type Error = ApiError;

    fn try_from(write: RecordWrite) -> Result<Self, ApiError> {
        let blob = write
            .blob
            .map(|text| BASE64_STANDARD.decode(text).map_err(bad_request))
            .transpose()?;
        match &blob {
            Some(blob) => check_sealed(blob, MAX_RECORD)?,
            // There is nothing to delete yet.
            None if write.base_version == 0 => return Err(ApiError(ErrorCode::BadRequest)),
            None => {}
        }
        let misplaced = match write.parent {
            Some(_) => !write.collection.can_have_parent(),
            None => !write.collection.fits_below(None),
        };
        if misplaced || write.parent == Some(write.id) || write.base_version == u32::MAX {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        Ok(Self {
            id: write.id,
            collection: write.collection,
            parent: write.parent,
            base_version: write.base_version,
            blob,
        })
    }
}

impl Store {
    pub fn new(state: &AppState, session: CurrentSession) -> Self {
        Self {
            db: state.db.clone(),
            user: session.user,
            session,
            limit: state.user_storage,
        }
    }

    /// `latest` and the rows come from one transaction, so that a write between
    /// them cannot make the server look as if it went back in time.
    pub async fn changes(&self, since: i64, limit: u32) -> Result<RecordPage, ApiError> {
        let mut tx = self.db.begin().await?;
        let latest = self.latest(&mut *tx).await?;
        let rows = sqlx::query(
            "SELECT id, collection, parent_id, version, seq, blob, seq AS cursor FROM records \
             WHERE user_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3",
        )
        .bind(self.user)
        .bind(since)
        // One more than asked for shows whether there is a next page.
        .bind(limit + 1)
        .fetch(&mut *tx);
        collect(rows, limit, latest).await
    }

    pub async fn page(
        &self,
        collection: Collection,
        parent: Option<Uuid>,
        before: i64,
        limit: u32,
    ) -> Result<RecordPage, ApiError> {
        let mut tx = self.db.begin().await?;
        let latest = self.latest(&mut *tx).await?;
        let rows = sqlx::query(
            "SELECT id, collection, parent_id, version, seq, blob, position AS cursor \
             FROM records WHERE user_id = ?1 AND collection = ?2 AND parent_id IS ?3 \
             AND position < ?4 AND blob IS NOT NULL ORDER BY position DESC LIMIT ?5",
        )
        .bind(self.user)
        .bind(name(collection))
        .bind(parent)
        .bind(before)
        .bind(limit + 1)
        .fetch(&mut *tx);
        collect(rows, limit, latest).await
    }

    /// Applies all writes or none.
    pub async fn apply(&self, writes: &[Write]) -> Result<(), ApiError> {
        let mut seen = HashSet::new();
        if !writes.iter().all(|write| seen.insert(write.id)) {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        // Taking the write lock first keeps two batches from reading the same
        // `seq`. Dropping the transaction on an error undoes it.
        let mut tx = self.session.write(&self.db).await?;
        let keys = self.keys(&mut tx).await?;
        let mut seq = self.latest(&mut *tx).await?;
        let used = storage::used(&mut tx, self.user).await?;
        for write in writes {
            seq += 1;
            self.check_vaults(&mut tx, &keys, write).await?;
            self.write_one(&mut tx, write, seq).await?;
            if write.blob.is_none() {
                seq += self.delete_below(&mut tx, write.id, seq).await?;
            }
        }
        storage::check_room(&mut tx, self.user, used, self.limit).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn latest(&self, db: impl SqliteExecutor<'_>) -> Result<i64, ApiError> {
        latest(db, self.user).await
    }

    async fn keys(&self, db: &mut SqliteConnection) -> Result<Keys, ApiError> {
        Ok(Keys(vaults::of(db, self.user, self.session.id).await?))
    }

    /// Refuses a change that would destroy what this session has not shown it can
    /// open. For a deletion that includes everything below. A write that does not
    /// fit the stored version is left to fail as a conflict.
    async fn check_vaults(
        &self,
        db: &mut SqliteConnection,
        keys: &Keys,
        write: &Write,
    ) -> Result<(), ApiError> {
        if let Some(blob) = &write.blob {
            keys.check_known(blob)?;
            let old: Option<Uuid> = sqlx::query_scalar(
                "SELECT substr(blob, 2, 16) FROM records \
                 WHERE user_id = ?1 AND id = ?2 AND version = ?3 AND blob IS NOT NULL",
            )
            .bind(self.user)
            .bind(write.id)
            .bind(write.base_version)
            .fetch_optional(db)
            .await?;
            return old.map_or(Ok(()), |old| keys.check_replace(old));
        }
        let old: Vec<Uuid> = sqlx::query_scalar(concat!(
            tree!(),
            "SELECT DISTINCT substr(blob, 2, 16) FROM records \
                 WHERE user_id = ?1 AND id IN tree AND blob IS NOT NULL",
        ))
        .bind(self.user)
        .bind(write.id)
        .fetch_all(db)
        .await?;
        old.into_iter().try_for_each(|old| keys.check_delete(old))
    }

    async fn write_one(
        &self,
        db: &mut SqliteConnection,
        write: &Write,
        seq: i64,
    ) -> Result<(), ApiError> {
        if write.blob.is_some()
            && let Some(parent) = write.parent
        {
            self.check_parent(db, write.collection, parent).await?;
        }
        let query = if write.base_version == 0 {
            sqlx::query(
                "INSERT INTO records \
                 (user_id, id, collection, parent_id, version, seq, position, blob, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5 + 1, ?6, ?6, ?7, ?8) ON CONFLICT DO NOTHING",
            )
        } else {
            sqlx::query(
                "UPDATE records SET parent_id = ?4, version = ?5 + 1, seq = ?6, blob = ?7, \
                 updated_at = ?8 \
                 WHERE user_id = ?1 AND id = ?2 AND collection = ?3 AND version = ?5",
            )
        };
        let done = query
            .bind(self.user)
            .bind(write.id)
            .bind(name(write.collection))
            .bind(write.parent)
            .bind(write.base_version)
            .bind(seq)
            .bind(write.blob.as_deref())
            .bind(today())
            .execute(db)
            .await?;
        if done.rows_affected() == 1 {
            Ok(())
        } else {
            Err(ApiError(ErrorCode::Conflict))
        }
    }

    /// Nothing may be added to a chat that another device has deleted, nor to a
    /// record of the wrong kind. One that is not there yet may still arrive.
    async fn check_parent(
        &self,
        db: &mut SqliteConnection,
        child: Collection,
        parent: Uuid,
    ) -> Result<(), ApiError> {
        match self.kind_of(db, parent).await? {
            Some((kind, _)) if !child.fits_below(Some(kind)) => {
                Err(ApiError(ErrorCode::BadRequest))
            }
            Some((_, true)) => Err(ApiError(ErrorCode::Conflict)),
            _ => Ok(()),
        }
    }

    /// The kind of a record and whether it is deleted.
    async fn kind_of(
        &self,
        db: &mut SqliteConnection,
        id: Uuid,
    ) -> Result<Option<(Collection, bool)>, ApiError> {
        let row = sqlx::query(
            "SELECT collection, blob IS NULL AS deleted FROM records \
             WHERE user_id = ?1 AND id = ?2",
        )
        .bind(self.user)
        .bind(id)
        .fetch_optional(db)
        .await?;
        Ok(match row {
            Some(row) => Some((collection(&row)?, row.try_get("deleted")?)),
            None => None,
        })
    }

    /// Deleting a record deletes everything below it, at any depth, and all their
    /// pictures. That includes what this browser has not loaded. Returns how many
    /// records there were.
    async fn delete_below(
        &self,
        db: &mut SqliteConnection,
        id: Uuid,
        seq: i64,
    ) -> Result<i64, ApiError> {
        sqlx::query(concat!(
            tree!(),
            "DELETE FROM blobs WHERE user_id = ?1 AND record_id IN tree",
        ))
        .bind(self.user)
        .bind(id)
        .execute(&mut *db)
        .await?;
        // The plus keeps SQLite from walking through all of the user's records in the
        // order of `seq` to find these.
        let done = sqlx::query(concat!(
            tree!(),
            "UPDATE records SET version = version + 1, seq = ?3 + below.n, blob = NULL, \
             updated_at = ?4 \
             FROM (SELECT id, row_number() OVER (ORDER BY +seq) AS n FROM records \
                   WHERE user_id = ?1 AND id IN tree AND blob IS NOT NULL) AS below \
             WHERE records.user_id = ?1 AND records.id = below.id",
        ))
        .bind(self.user)
        .bind(id)
        .bind(seq)
        .bind(today())
        .execute(db)
        .await?;
        Ok(done.rows_affected() as i64)
    }

    /// The record a picture belongs to has to be there first.
    ///
    /// Storing the same picture twice is fine, so a browser can safely retry.
    /// Changing one is not.
    pub async fn put_blob(&self, id: Uuid, record: Uuid, data: &[u8]) -> Result<(), ApiError> {
        let mut tx = self.session.write(&self.db).await?;
        self.keys(&mut tx).await?.check_known(data)?;
        // Otherwise nothing would ever delete the picture.
        match self.kind_of(&mut tx, record).await? {
            Some((_, false)) => {}
            Some((_, true)) => return Err(ApiError(ErrorCode::Conflict)),
            None => return Err(ApiError(ErrorCode::NotFound)),
        }
        let used = storage::used(&mut tx, self.user).await?;
        let done = sqlx::query(
            "INSERT INTO blobs (user_id, id, record_id, data, record_version) \
             SELECT user_id, ?2, id, ?4, version FROM records WHERE user_id = ?1 AND id = ?3 \
             ON CONFLICT DO NOTHING",
        )
        .bind(self.user)
        .bind(id)
        .bind(record)
        .bind(data)
        .execute(&mut *tx)
        .await?;
        storage::check_room(&mut tx, self.user, used, self.limit).await?;
        tx.commit().await?;
        if done.rows_affected() == 1 || self.get_blob(id).await? == data {
            Ok(())
        } else {
            Err(ApiError(ErrorCode::Conflict))
        }
    }

    /// Which pictures there are and what they belong to.
    pub async fn blobs(&self, after: Option<Uuid>, limit: u32) -> Result<PicturePage, ApiError> {
        let rows: Vec<(Uuid, Uuid)> = sqlx::query_as(
            "SELECT id, record_id FROM blobs WHERE user_id = ?1 AND (?2 IS NULL OR id > ?2) \
             ORDER BY id LIMIT ?3",
        )
        .bind(self.user)
        .bind(after)
        .bind(limit)
        .fetch_all(&self.db)
        .await?;
        let next = (rows.len() == limit as usize).then(|| rows.last().map(|(id, _)| *id));
        Ok(PicturePage {
            next: next.flatten(),
            pictures: rows
                .into_iter()
                .map(|(id, record)| PictureInfo { id, record })
                .collect(),
        })
    }

    pub async fn get_blob(&self, id: Uuid) -> Result<Vec<u8>, ApiError> {
        sqlx::query_scalar("SELECT data FROM blobs WHERE user_id = ?1 AND id = ?2")
            .bind(self.user)
            .bind(id)
            .fetch_optional(&self.db)
            .await?
            .ok_or(ApiError(ErrorCode::NotFound))
    }

    /// Deletes the other pictures of a record, except those that arrived since it
    /// was last saved: another device may be about to save it with them.
    pub async fn keep_blobs(&self, pictures: &KeepPictures) -> Result<(), ApiError> {
        let mut tx = self.session.write(&self.db).await?;
        let (version, vault): (u32, Option<Uuid>) = sqlx::query_as(
            "SELECT version, substr(blob, 2, 16) FROM records WHERE user_id = ?1 AND id = ?2",
        )
        .bind(self.user)
        .bind(pictures.record)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
        if version != pictures.version {
            return Err(ApiError(ErrorCode::Conflict));
        }
        if let Some(vault) = vault {
            self.keys(&mut tx).await?.check_delete(vault)?;
        }
        let stored: Vec<Uuid> = sqlx::query_scalar(
            "SELECT id FROM blobs WHERE user_id = ?1 AND record_id = ?2 AND record_version < ?3",
        )
        .bind(self.user)
        .bind(pictures.record)
        .bind(version)
        .fetch_all(&mut *tx)
        .await?;
        for id in stored.iter().filter(|id| !pictures.keep.contains(id)) {
            sqlx::query("DELETE FROM blobs WHERE user_id = ?1 AND id = ?2")
                .bind(self.user)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn delete_blob(&self, id: Uuid) -> Result<(), ApiError> {
        let mut tx = self.session.write(&self.db).await?;
        // The vault of the record counts. A picture can still have an older seal.
        let vault: Option<Uuid> = sqlx::query_scalar(
            "SELECT substr(records.blob, 2, 16) FROM blobs \
             JOIN records ON records.user_id = ?1 AND records.id = record_id \
             WHERE blobs.user_id = ?1 AND blobs.id = ?2 AND records.blob IS NOT NULL",
        )
        .bind(self.user)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(vault) = vault {
            self.keys(&mut tx).await?.check_delete(vault)?;
        }
        sqlx::query("DELETE FROM blobs WHERE user_id = ?1 AND id = ?2")
            .bind(self.user)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// The account's vaults, and what this session may do with what each one locks.
/// Whoever cannot open something must not be able to destroy it either.
struct Keys(Vec<Vault>);

impl Keys {
    fn get(&self, vault: Uuid) -> Option<&Vault> {
        self.0.iter().find(|known| known.id == vault)
    }

    /// Nobody could ever show the key of a vault that the account never had, so
    /// what names one could never be deleted again.
    fn check_known(&self, sealed: &[u8]) -> Result<(), ApiError> {
        let vault = sealed.get(1..17).and_then(|id| Uuid::from_slice(id).ok());
        match vault.and_then(|vault| self.get(vault)) {
            Some(_) => Ok(()),
            None => Err(ApiError(ErrorCode::BadRequest)),
        }
    }

    fn check_replace(&self, vault: Uuid) -> Result<(), ApiError> {
        check_shown(self.get(vault).is_some_and(|vault| vault.shown))
    }

    fn check_delete(&self, vault: Uuid) -> Result<(), ApiError> {
        check_shown(
            self.get(vault)
                .is_some_and(|vault| vault.shown || vault.released),
        )
    }
}

const fn check_shown(shown: bool) -> Result<(), ApiError> {
    if shown {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::VaultUnproven))
    }
}

/// Turns rows into a page of at most `limit` records and about
/// [`MAX_PAGE_BYTES`], with the cursor of the last one if more follow.
async fn collect(
    mut rows: impl Stream<Item = Result<SqliteRow, sqlx::Error>> + Unpin,
    limit: u32,
    latest: i64,
) -> Result<RecordPage, ApiError> {
    let latest = latest as u64;
    let mut records = Vec::new();
    let mut bytes = 0;
    let mut last = 0;
    while let Some(row) = rows.try_next().await? {
        if records.len() == limit as usize || bytes >= MAX_PAGE_BYTES {
            return Ok(RecordPage {
                records,
                next: Some(last),
                latest,
            });
        }
        let record = record(&row)?;
        bytes += record.blob.as_ref().map_or(0, String::len);
        last = row.try_get::<i64, _>("cursor")? as u64;
        records.push(record);
    }
    Ok(RecordPage {
        records,
        next: None,
        latest,
    })
}

fn record(row: &SqliteRow) -> Result<Record, sqlx::Error> {
    Ok(Record {
        id: row.try_get("id")?,
        collection: collection(row)?,
        parent: row.try_get("parent_id")?,
        version: row.try_get("version")?,
        seq: row.try_get::<i64, _>("seq")? as u64,
        blob: row
            .try_get::<Option<&[u8]>, _>("blob")?
            .map(|blob| BASE64_STANDARD.encode(blob)),
    })
}

fn collection(row: &SqliteRow) -> Result<Collection, sqlx::Error> {
    let name: StrDeserializer<serde::de::value::Error> =
        row.try_get::<&str, _>("collection")?.into_deserializer();
    Collection::deserialize(name).map_err(|error| sqlx::Error::Decode(error.into()))
}

/// How a collection is written in the database, the same as on the wire.
fn name(collection: Collection) -> &'static str {
    match collection {
        Collection::Character => "character",
        Collection::Chat => "chat",
        Collection::Message => "message",
        Collection::Persona => "persona",
        Collection::Lorebook => "lorebook",
        Collection::Lore => "lore",
        Collection::Preset => "preset",
        Collection::Provider => "provider",
        Collection::Settings => "settings",
        Collection::Memory => "memory",
        Collection::Map => "map",
        Collection::Own => "own",
        Collection::Scene => "scene",
        Collection::Kind => "kind",
        Collection::Share => "share",
        Collection::Together => "together",
    }
}

/// Now, rounded down to the day.
fn today() -> i64 {
    const DAY: u64 = 86_400;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    (now / DAY * DAY) as i64
}
