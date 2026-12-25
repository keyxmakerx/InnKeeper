//! What people write in a shared story.

use std::collections::HashSet;

use base64::{Engine, prelude::BASE64_STANDARD};
use futures_util::TryStreamExt;
use inn_protocol::{
    BOX_OVERHEAD, BOX_RECORD, ErrorCode, NowDoing, PlayHere, SEALED_OVERHEAD, TogetherBatch,
    TogetherKind, TogetherPage, TogetherPicture, TogetherQuery, TogetherRecord, TogetherState,
    TogetherWrite,
};
use serde::{
    Deserialize,
    de::{IntoDeserializer, value::StrDeserializer},
};
use sqlx::{Row, Sqlite, SqliteConnection, Transaction, sqlite::SqliteRow};
use uuid::Uuid;

use super::{DAY, Hash, Visitor, boxed, check_vault, decode, number, sealed_for, sha256, today};
use crate::{
    auth::vaults,
    error::ApiError,
    records::{MAX_PICTURE, MAX_RECORD, check_sealed},
    storage,
};

const PAGE: usize = 500;
/// A page stops early once its records add up to this many bytes.
const PAGE_BYTES: usize = 4 << 20;
/// The least that a locked part is padded to.
const SMALLEST: usize = 256;
/// What the closing of a vault may take up, in all its parts together, and how
/// much more for each record of the vault. An entry is about 70 bytes, and padding
/// can double it.
const CLOSING: usize = 8 << 10;
const CLOSING_ENTRY: usize = 200;
/// How long the server can say who sent a message, for a report.
const REPORTABLE_FOR: i64 = 90 * DAY;

/// Somebody who is in a story, and how the story stands.
#[derive(sqlx::FromRow)]
pub(super) struct Member {
    pub id: Uuid,
    pub own_vault: Uuid,
    own_private: i64,
    begins: i64,
    own_bytes: i64,
    pub story: Uuid,
    /// The host's account.
    pub user: Option<Uuid>,
    pub host: Uuid,
    pub vault: Uuid,
    waiting: bool,
    pub last_day: Option<i64>,
    pub list_number: i64,
    pub list: Vec<u8>,
    /// The highest number of what everybody gets and this player may.
    latest: i64,
    all_private: i64,
    pub messages: i64,
    bytes: i64,
}

impl Member {
    pub fn is_host(&self) -> bool {
        self.id == self.host
    }

    pub fn state(&self) -> TogetherState {
        if self.last_day.is_some() {
            TogetherState::Ended
        } else if self.waiting {
            TogetherState::WaitsForHost
        } else {
            TogetherState::Open
        }
    }

    /// The highest number of what everybody gets, as this player counts.
    pub fn latest(&self) -> i64 {
        self.latest - self.begins
    }

    /// The highest number among the records for one player that they get.
    pub fn latest_private(&self) -> i64 {
        if self.is_host() {
            self.all_private
        } else {
            self.own_private
        }
    }

    pub fn require_host(&self) -> Result<(), ApiError> {
        if self.is_host() {
            Ok(())
        } else {
            Err(ApiError(ErrorCode::Forbidden))
        }
    }

    pub fn require_open(&self) -> Result<(), ApiError> {
        if self.state() == TogetherState::Open {
            Ok(())
        } else {
            Err(ApiError(ErrorCode::StoryClosed))
        }
    }
}

/// The one place that decides whether somebody is in a story. A stranger,
/// somebody who was taken out and a story that does not exist look the same.
pub(super) async fn member(
    db: &mut SqliteConnection,
    story: Uuid,
    user: Uuid,
) -> Result<Member, ApiError> {
    sqlx::query_as(
        "SELECT p.id, p.own_vault, p.latest_private AS own_private, p.begins, p.bytes AS own_bytes, \
         s.id AS story, s.user_id AS user, s.host, s.vault, \
         (s.waiting OR EXISTS (SELECT 1 FROM users WHERE id = s.user_id AND disabled = 1)) \
             AS waiting, \
         s.last_day, s.list_number, s.list, s.latest_private AS all_private, \
         s.messages, s.bytes, \
         coalesce((SELECT seq FROM together_records AS r WHERE r.story = s.id \
             AND only_for IS NULL AND seq > p.begins AND (p.id = s.host OR EXISTS ( \
                 SELECT 1 FROM together_keys AS k \
                 WHERE k.story = s.id AND k.player = p.id AND k.vault = r.vault)) \
             ORDER BY seq DESC LIMIT 1), p.begins) AS latest \
         FROM together_players AS p JOIN together_stories AS s ON s.id = p.story \
         WHERE p.story = ?1 AND p.user_id = ?2 AND p.left_day IS NULL \
         AND (s.last_day IS NULL OR s.last_day >= ?3)",
    )
    .bind(story)
    .bind(user)
    .bind(today())
    .fetch_optional(db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))
}

/// One write, checked as far as that goes without the stored record.
struct Write<'a> {
    asked: &'a TogetherWrite,
    blob: Vec<u8>,
    for_host: Option<Vec<u8>>,
}

impl<'a> Write<'a> {
    fn new(asked: &'a TogetherWrite, vault: Uuid) -> Result<Self, ApiError> {
        // A removal holds nothing, so it needs no more than the smallest size.
        let max = |overhead| match asked.removes {
            true => overhead + SMALLEST,
            false => MAX_RECORD,
        };
        let (blob, for_host) = match (asked.only, &asked.for_host) {
            // For which vault shows once the record is found.
            (None, None) if asked.removes => {
                let blob = decode(&asked.blob)?;
                check_sealed(&blob, max(SEALED_OVERHEAD))?;
                (blob, None)
            }
            (None, None) => (sealed_for(vault, &asked.blob, MAX_RECORD)?, None),
            (Some(_), Some(for_host)) => (
                boxed(BOX_RECORD, &asked.blob, max(BOX_OVERHEAD))?,
                Some(boxed(BOX_RECORD, for_host, max(BOX_OVERHEAD))?),
            ),
            _ => return Err(ApiError(ErrorCode::BadRequest)),
        };
        // There is nothing to remove yet.
        if (asked.removes && asked.base_version == 0) || asked.base_version == u32::MAX {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        Ok(Self {
            asked,
            blob,
            for_host,
        })
    }

    fn is_new_message(&self) -> bool {
        self.asked.kind == TogetherKind::Message && self.asked.base_version == 0
    }

    /// Whose it is shows once the record is found. Nobody takes a closing away.
    fn takes_away(&self) -> bool {
        self.asked.removes && self.asked.kind != TogetherKind::Closing
    }

    /// Whether this player may write such a record at all.
    fn allowed(&self, me: &Member) -> bool {
        use TogetherKind::{Cast, Closing, Ledger, Message, Notes, Persona, Story, Wish, Yes};
        let only = self.asked.only;
        match self.asked.kind {
            // Closings come with a new key and in no other way.
            Closing => false,
            Message => only.is_none(),
            Story => me.is_host() && only.is_none(),
            Cast => me.is_host() && only.is_none(),
            Ledger | Notes => me.is_host() && only != Some(me.host),
            Wish => !me.is_host() && only.is_none(),
            Persona | Yes => !me.is_host() && only == Some(me.id),
        }
    }
}

/// A record as it is stored, without its content.
#[derive(sqlx::FromRow)]
struct Stored {
    kind: String,
    author: Uuid,
    only_for: Option<Uuid>,
    version: u32,
    place: i64,
    vault: Option<Uuid>,
    removed: bool,
}

impl Visitor {
    /// A transaction for a change by somebody who is in the story and has shown
    /// the vault they had when they came in. Without that, a mailbox and a fresh
    /// start would be enough to destroy what others write.
    pub(super) async fn enter(
        &self,
        story: Uuid,
    ) -> Result<(Transaction<'static, Sqlite>, Member), ApiError> {
        let mut db = self.session.write(&self.db).await?;
        let me = member(&mut db, story, self.session.user).await?;
        self.require_shown(&mut db, me.own_vault, false).await?;
        Ok((db, me))
    }

    /// `released`: a vault that is out of use for 30 days is enough too, so that
    /// nobody is stuck in a story whose key they lost.
    pub(super) async fn require_shown(
        &self,
        db: &mut SqliteConnection,
        vault: Uuid,
        released: bool,
    ) -> Result<(), ApiError> {
        let known = vaults::of(db, self.session.user, self.session.id).await?;
        let fits = known
            .iter()
            .any(|one| one.id == vault && (one.shown || (released && one.released)));
        if fits {
            Ok(())
        } else {
            Err(ApiError(ErrorCode::VaultUnproven))
        }
    }

    /// Everything that changed after `since`, oldest change first.
    pub async fn changes(&self, query: &TogetherQuery) -> Result<TogetherPage, ApiError> {
        let since = number(query.since)?;
        let mut db = self.db.begin().await?;
        let me = member(&mut db, query.story, self.session.user).await?;
        // Each of these binds the story, the player and `since`.
        let sql = match (query.private, me.is_host()) {
            (false, true) => {
                "SELECT id, kind, author, only_for, version, vault, place, seq, removed, hash, blob \
                 FROM together_records WHERE story = ?1 AND only_for IS NULL AND seq > ?3 \
                 ORDER BY seq LIMIT ?4"
            }
            (false, false) => {
                "SELECT id, kind, author, only_for, version, vault, place, seq, removed, hash, blob \
                 FROM together_records AS r WHERE story = ?1 AND only_for IS NULL AND seq > ?3 \
                 AND EXISTS (SELECT 1 FROM together_keys AS o \
                             WHERE o.story = ?1 AND o.player = ?2 AND o.vault = r.vault) \
                 ORDER BY seq LIMIT ?4"
            }
            (true, true) => {
                "SELECT id, kind, author, only_for, version, vault, place, host_seq AS seq, \
                 removed, host_hash AS hash, host_blob AS blob \
                 FROM together_records WHERE story = ?1 AND only_for IS NOT NULL \
                 AND host_seq > ?3 ORDER BY host_seq LIMIT ?4"
            }
            (true, false) => {
                "SELECT id, kind, author, only_for, version, vault, place, seq, removed, hash, blob \
                 FROM together_records WHERE story = ?1 AND only_for = ?2 AND seq > ?3 \
                 ORDER BY seq LIMIT ?4"
            }
        };
        let (latest, begins) = if query.private {
            (me.latest_private(), 0)
        } else {
            (me.latest(), me.begins)
        };
        let mut rows = sqlx::query(sql)
            .bind(me.story)
            .bind(me.id)
            .bind(since.saturating_add(begins))
            // One more than fits shows whether there is a next page.
            .bind(PAGE as i64 + 1)
            .fetch(&mut *db);
        let mut page = TogetherPage {
            records: Vec::new(),
            next: None,
            latest: latest as u64,
        };
        let mut bytes = 0;
        while let Some(row) = rows.try_next().await? {
            if page.records.len() == PAGE || bytes >= PAGE_BYTES {
                page.next = page.records.last().map(|last| last.seq);
                break;
            }
            let record = record(&row, begins)?;
            bytes += record.blob.as_ref().map_or(0, String::len);
            page.records.push(record);
        }
        Ok(page)
    }

    /// Applies all writes or none.
    pub async fn write(&self, batch: &TogetherBatch) -> Result<(), ApiError> {
        let seen = number(batch.seen)?;
        let writes: Vec<Write<'_>> = batch
            .writes
            .iter()
            .map(|write| Write::new(write, batch.vault))
            .collect::<Result<_, _>>()?;
        let mut ids = HashSet::new();
        if !writes.iter().all(|write| ids.insert(write.asked.id)) {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        let (mut db, me) = self.enter(batch.story).await?;
        let only_removes = writes.iter().all(|write| write.asked.removes);
        let taken = if only_removes {
            me.state() != TogetherState::Ended
        } else {
            me.state() == TogetherState::Open && batch.vault == me.vault
        };
        if !taken {
            return Err(ApiError(ErrorCode::StoryClosed));
        }
        if !writes
            .iter()
            .all(|write| write.allowed(&me) || write.takes_away())
        {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        let messages = writes.iter().filter(|w| w.is_new_message()).count();
        if messages > 0 {
            self.rooms.check_turn(me.story, me.id)?;
            if seen != me.messages {
                if seen < me.messages {
                    let tried = (me.vault, seen, me.messages);
                    self.rooms.came_too_late(me.story, me.id, tried);
                }
                return Err(ApiError(ErrorCode::Conflict));
            }
        }
        if !me.is_host() {
            let others = writes.len() - messages;
            self.rooms.count(me.story, me.id, messages, others)?;
        }
        for write in &writes {
            self.put(&mut db, &me, write).await?;
        }
        if !only_removes {
            self.check_room(&mut db, &me).await?;
        }
        db.commit().await?;
        if messages > 0 {
            self.rooms.message_taken(me.story, me.id);
        }
        self.rooms.changed(me.story);
        Ok(())
    }

    /// What closes the vault before it, in the transaction that changes the key.
    pub(super) async fn close_vault(
        &self,
        db: &mut SqliteConnection,
        me: &Member,
        closing: &[TogetherWrite],
    ) -> Result<(), ApiError> {
        let records: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM together_records WHERE story = ? AND vault = ?",
        )
        .bind(me.story)
        .bind(me.vault)
        .fetch_one(&mut *db)
        .await?;
        if closing.is_empty() {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        // A host whose storage is full still has to be able to do this. So it is
        // held to what a list of these records takes up.
        let mut left = CLOSING + CLOSING_ENTRY * records as usize;
        for write in closing {
            let fits = write.kind == TogetherKind::Closing
                && write.base_version == 0
                && !write.removes
                && write.only.is_none();
            if !fits {
                return Err(ApiError(ErrorCode::BadRequest));
            }
            let write = Write::new(write, me.vault)?;
            left = left
                .checked_sub(write.blob.len())
                .ok_or(ApiError(ErrorCode::TooLarge))?;
            self.put(db, me, &write).await?;
        }
        Ok(())
    }

    /// Refuses what does not fit the stored record, and stores the rest.
    async fn put(
        &self,
        db: &mut SqliteConnection,
        me: &Member,
        write: &Write<'_>,
    ) -> Result<(), ApiError> {
        let asked = write.asked;
        let stored: Option<Stored> = sqlx::query_as(
            "SELECT kind, author, only_for, version, vault, place, removed \
             FROM together_records WHERE story = ? AND id = ?",
        )
        .bind(me.story)
        .bind(asked.id)
        .fetch_optional(&mut *db)
        .await?;
        if let Some(stored) = &stored {
            let hidden = stored
                .only_for
                .is_some_and(|only| only != me.id && !me.is_host());
            if hidden || (stored.author != me.id && !(me.is_host() && asked.removes)) {
                return Err(ApiError(ErrorCode::Forbidden));
            }
            // Something removed stays removed.
            if stored.removed || stored.version != asked.base_version {
                return Err(ApiError(ErrorCode::Conflict));
            }
            if stored.kind != name(asked.kind) || stored.only_for != asked.only {
                return Err(ApiError(ErrorCode::BadRequest));
            }
            if let Some(vault) = stored.vault {
                // A closed vault takes removals and nothing else.
                if vault != me.vault && !asked.removes {
                    return Err(ApiError(ErrorCode::Forbidden));
                }
                // Whoever never got the old key must not learn of it by this.
                check_vault(vault, &write.blob, MAX_RECORD)?;
            }
        } else if asked.base_version != 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }

        if let Some(only) = asked.only
            && !asked.removes
            && !super::people::still_in(db, me.story).await?.contains(&only)
        {
            return Err(ApiError(ErrorCode::NotFound));
        }
        let (seq, host_seq) = next_numbers(db, me.story, asked.only).await?;
        let place: i64 = match &stored {
            Some(stored) => stored.place,
            None if asked.kind == TogetherKind::Message => {
                sqlx::query_scalar(
                    "UPDATE together_stories SET messages = messages + 1 WHERE id = ? \
                     RETURNING messages",
                )
                .bind(me.story)
                .fetch_one(&mut *db)
                .await?
            }
            None => 0,
        };
        let hash = sha256(&write.blob);
        let host_hash = write.for_host.as_deref().map(sha256);
        sqlx::query(
            "INSERT INTO together_records (story, id, kind, author, only_for, version, place, \
                 seq, host_seq, vault, removed, hash, blob, host_hash, host_blob) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6 + 1, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15) \
             ON CONFLICT (story, id) DO UPDATE SET version = excluded.version, \
                 seq = excluded.seq, host_seq = excluded.host_seq, \
                 removed = excluded.removed, hash = excluded.hash, blob = excluded.blob, \
                 host_hash = excluded.host_hash, host_blob = excluded.host_blob",
        )
        .bind(me.story)
        .bind(asked.id)
        .bind(name(asked.kind))
        .bind(me.id)
        .bind(asked.only)
        .bind(asked.base_version)
        .bind(place)
        .bind(seq)
        .bind(host_seq)
        .bind(asked.only.is_none().then_some(me.vault))
        .bind(asked.removes)
        .bind(&hash[..])
        .bind(&write.blob)
        .bind(host_hash.as_ref().map(|hash| &hash[..]))
        .bind(&write.for_host)
        .execute(&mut *db)
        .await?;
        if asked.removes {
            sqlx::query("DELETE FROM together_pictures WHERE story = ? AND record = ?")
                .bind(me.story)
                .bind(asked.id)
                .execute(&mut *db)
                .await?;
            return Ok(());
        }
        if asked.kind == TogetherKind::Message {
            self.keep_receipt(db, me, asked, hash).await?;
        }
        Ok(())
    }

    async fn keep_receipt(
        &self,
        db: &mut SqliteConnection,
        me: &Member,
        asked: &TogetherWrite,
        hash: Hash,
    ) -> Result<(), ApiError> {
        // Honest bytes never come twice. Otherwise somebody could send them first
        // where nobody can open them, and take the blame for another.
        let made = sqlx::query(
            "INSERT INTO together_receipts (hash, user_id, story, player, record, version, day, last_day) \
             VALUES (?, ?, ?, ?, ?, ? + 1, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(&hash[..])
        .bind(self.session.user)
        .bind(me.story)
        .bind(me.id)
        .bind(asked.id)
        .bind(asked.base_version)
        .bind(today())
        .bind(today() + REPORTABLE_FOR)
        .execute(db)
        .await?;
        if made.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        Ok(())
    }

    /// A story has a limit inside the host's storage, each player a share of that,
    /// and nobody but the host can use up the last of the host's room. `me` is
    /// from before the change.
    async fn check_room(&self, db: &mut SqliteConnection, me: &Member) -> Result<(), ApiError> {
        let full = Err(ApiError(ErrorCode::StorageFull));
        let now = member(db, me.story, self.session.user).await?;
        if now.bytes <= me.bytes {
            return Ok(());
        }
        let Some(host) = me.user else {
            return full;
        };
        let room = storage::limit_of(db, host, self.storage).await?;
        let story = room / 4;
        if now.bytes as u64 > story {
            return full;
        }
        let used = storage::used(db, host).await? as u64;
        let most = if me.is_host() {
            room
        } else if now.own_bytes as u64 > story / 8 {
            return full;
        } else {
            room / 10 * 9
        };
        if used > most { full } else { Ok(()) }
    }

    /// A picture belongs to a record that its author has saved before. Storing the
    /// same one twice is fine, so a browser can safely retry.
    pub async fn put_picture(
        &self,
        picture: &TogetherPicture,
        record: Uuid,
        data: &[u8],
    ) -> Result<(), ApiError> {
        let (mut db, me) = self.enter(picture.story).await?;
        me.require_open()?;
        let stored: Option<(Uuid, Option<Uuid>, bool)> = sqlx::query_as(
            "SELECT author, only_for, removed OR blob IS NULL FROM together_records \
             WHERE story = ? AND id = ?",
        )
        .bind(me.story)
        .bind(record)
        .fetch_optional(&mut *db)
        .await?;
        match stored {
            Some((author, _, _)) if author != me.id => {
                return Err(ApiError(ErrorCode::Forbidden));
            }
            Some((_, _, true)) => return Err(ApiError(ErrorCode::Conflict)),
            None => return Err(ApiError(ErrorCode::NotFound)),
            // A picture for one player has a key of its own, which stands in the
            // record. So the vault it names is not the story's.
            Some((_, Some(_), _)) => check_sealed(data, MAX_PICTURE)?,
            Some((_, None, _)) => {
                if data.get(1..17) != Some(&me.vault.as_bytes()[..]) {
                    return Err(ApiError(ErrorCode::StoryClosed));
                }
                check_vault(me.vault, data, MAX_PICTURE)?;
            }
        }
        if !me.is_host() {
            self.rooms.count(me.story, me.id, 0, 1)?;
        }
        let done = sqlx::query(
            "INSERT INTO together_pictures (story, id, record, author, data) \
             VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(me.story)
        .bind(picture.id)
        .bind(record)
        .bind(me.id)
        .bind(data)
        .execute(&mut *db)
        .await?;
        if done.rows_affected() == 0 {
            let same: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM together_pictures \
                 WHERE story = ? AND id = ? AND record = ? AND data = ?)",
            )
            .bind(me.story)
            .bind(picture.id)
            .bind(record)
            .bind(data)
            .fetch_one(&mut *db)
            .await?;
            let known = ApiError(ErrorCode::Conflict);
            return if same { Ok(()) } else { Err(known) };
        }
        self.check_room(&mut db, &me).await?;
        db.commit().await?;
        Ok(())
    }

    /// Whoever gets a record gets its pictures, and nobody else.
    pub async fn get_picture(&self, picture: &TogetherPicture) -> Result<Vec<u8>, ApiError> {
        let mut db = self.db.begin().await?;
        let me = member(&mut db, picture.story, self.session.user).await?;
        sqlx::query_scalar(
            "SELECT data FROM together_pictures AS p \
             JOIN together_records AS r ON r.story = p.story AND r.id = p.record \
             WHERE p.story = ?1 AND p.id = ?2 AND (?4 OR r.only_for = ?3 \
                 OR (r.only_for IS NULL AND EXISTS (SELECT 1 FROM together_keys AS o \
                     WHERE o.story = ?1 AND o.player = ?3 AND o.vault = r.vault)))",
        )
        .bind(me.story)
        .bind(picture.id)
        .bind(me.id)
        .bind(me.is_host())
        .fetch_optional(&mut *db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))
    }

    /// Deleting one that is gone already is fine.
    pub async fn delete_picture(&self, picture: &TogetherPicture) -> Result<(), ApiError> {
        let (mut db, me) = self.enter(picture.story).await?;
        sqlx::query(
            "DELETE FROM together_pictures WHERE story = ? AND id = ? AND (author = ? OR ?)",
        )
        .bind(me.story)
        .bind(picture.id)
        .bind(me.id)
        .bind(me.is_host())
        .execute(&mut *db)
        .await?;
        db.commit().await?;
        Ok(())
    }

    pub async fn doing(&self, now: &NowDoing) -> Result<(), ApiError> {
        let me = member(&mut *self.db.acquire().await?, now.story, self.session.user).await?;
        if now.what == inn_protocol::Doing::Playing {
            me.require_host()?;
        }
        self.rooms.doing(me.story, me.id, now.what, now.on)
    }

    pub async fn play(&self, here: &PlayHere) -> Result<(), ApiError> {
        let me = member(
            &mut *self.db.acquire().await?,
            here.story,
            self.session.user,
        )
        .await?;
        me.require_host()?;
        self.rooms.play(me.story, me.id, here.tab, here.take)
    }
}

/// The next number in the count that fits, and in the host's if it is for one
/// player. Others must not notice such a record by a gap.
pub(super) async fn next_numbers(
    db: &mut SqliteConnection,
    story: Uuid,
    only: Option<Uuid>,
) -> Result<(i64, Option<i64>), ApiError> {
    let Some(player) = only else {
        let sql = "UPDATE together_stories SET latest = latest + 1 WHERE id = ? RETURNING latest";
        return Ok((
            sqlx::query_scalar(sql).bind(story).fetch_one(db).await?,
            None,
        ));
    };
    let own = sqlx::query_scalar(
        "UPDATE together_players SET latest_private = latest_private + 1 \
         WHERE story = ? AND id = ? RETURNING latest_private",
    )
    .bind(story)
    .bind(player)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    let all = sqlx::query_scalar(
        "UPDATE together_stories SET latest_private = latest_private + 1 \
         WHERE id = ? RETURNING latest_private",
    )
    .bind(story)
    .fetch_one(db)
    .await?;
    Ok((own, Some(all)))
}

fn record(row: &SqliteRow, begins: i64) -> Result<TogetherRecord, sqlx::Error> {
    let kind: StrDeserializer<serde::de::value::Error> =
        row.try_get::<&str, _>("kind")?.into_deserializer();
    Ok(TogetherRecord {
        id: row.try_get("id")?,
        kind: TogetherKind::deserialize(kind).map_err(|e| sqlx::Error::Decode(e.into()))?,
        author: row.try_get("author")?,
        only: row.try_get("only_for")?,
        version: row.try_get("version")?,
        vault: row.try_get("vault")?,
        place: row.try_get::<i64, _>("place")? as u64,
        seq: (row.try_get::<i64, _>("seq")? - begins) as u64,
        removed: row.try_get("removed")?,
        hash: BASE64_STANDARD.encode(row.try_get::<&[u8], _>("hash")?),
        blob: row
            .try_get::<Option<&[u8]>, _>("blob")?
            .map(|blob| BASE64_STANDARD.encode(blob)),
    })
}

/// How a kind is written in the database, the same as on the wire.
const fn name(kind: TogetherKind) -> &'static str {
    match kind {
        TogetherKind::Message => "message",
        TogetherKind::Persona => "persona",
        TogetherKind::Wish => "wish",
        TogetherKind::Yes => "yes",
        TogetherKind::Story => "story",
        TogetherKind::Cast => "cast",
        TogetherKind::Ledger => "ledger",
        TogetherKind::Notes => "notes",
        TogetherKind::Closing => "closing",
    }
}
