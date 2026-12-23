//! Reported messages.
//!
//! The server never gets the key of a story. Whoever reports a message sends that
//! message's own key along, which opens it and nothing else. The server believes it
//! only if the locked bytes are the ones it once took from somebody's session.
//!
//! All but [`Visitor::report`] is for the admin and must never be reachable with a
//! user session. What changes something runs in the caller's transaction, as in
//! `shares/moderation.rs`.

use inn_protocol::{
    ErrorCode, MessageText, Private, ReportMessage, ReportPicture, ReportedContent,
    ReportedMessage, ReportedMessages, TogetherAuthor, read_message,
};
use inn_vault::{MESSAGE_COLLECTION, Place, SignedRecord, open_with_key};
use serde::{Deserialize, Serialize};
use sqlx::{Row, Sqlite, SqlitePool, Transaction};
use uuid::Uuid;
use zeroize::Zeroizing;

use super::{Visitor, decode, sha256, today};
use crate::{
    AppState,
    error::ApiError,
    input::fixed_bytes,
    records::{MAX_PICTURE, MAX_RECORD, check_sealed},
    seal::Seal,
};

const PICTURE_COLLECTION: &str = "together/blob";
const MOST_IN_ONE: i64 = 20;
/// Reported messages wait for the admin and count towards nobody's storage, so
/// there is an end to them. Pictures have as much room as one user's storage, and
/// cannot take that of text.
const TEXT_ROOM: i64 = 1 << 30;

/// What is kept of a message. The rest is dropped here.
#[derive(Serialize, Deserialize)]
struct Kept {
    text: Private<String>,
    name: Option<Private<String>>,
    written_by: Option<TogetherAuthor>,
    going_to: Option<Private<String>>,
    unreadable: bool,
    names_another: bool,
}

impl Kept {
    fn new(content: &[u8], message: Option<MessageText>, names_another: bool) -> Self {
        match message {
            Some(message) => Self {
                going_to: message.going_to().cloned(),
                text: message.text,
                name: message.name,
                written_by: message.written_by,
                unreadable: false,
                names_another,
            },
            // Nobody gets out of a report by writing it like this.
            None => Self {
                text: String::from_utf8_lossy(content).into_owned().into(),
                name: None,
                written_by: None,
                going_to: None,
                unreadable: true,
                names_another,
            },
        }
    }
}

/// Locks what was reported in the database.
fn seal(state: &AppState) -> Seal {
    Seal::new(&state.secret, "innkeeper/v1/reported-message")
}

/// Nothing of what is inside may show in the answer or the log, so every failure
/// is the same.
fn open(
    key: &Private<String>,
    collection: &str,
    id: Uuid,
    version: u32,
    blob: &[u8],
) -> Result<Zeroizing<Vec<u8>>, ApiError> {
    let key = Zeroizing::new(fixed_bytes::<32>(key.expose())?);
    let bad = ApiError(ErrorCode::BadRequest);
    let place = Place {
        vault: Uuid::from_slice(&blob[1..17]).map_err(|_| bad)?,
        collection,
        id,
        parent: None,
        version,
    };
    open_with_key(&key, &place, blob).map_err(|_| bad)
}

impl Visitor {
    /// Keeps a message for the admin, if this server really took it from somebody
    /// else. Reporting it again changes nothing, also after the admin has closed it,
    /// unless it brings a picture that the admin never had.
    pub(super) async fn report(&self, seal: &Seal, ask: &ReportMessage) -> Result<(), ApiError> {
        let bad = ApiError(ErrorCode::BadRequest);
        let blob = decode(&ask.blob)?;
        check_sealed(&blob, MAX_RECORD)?;
        let opened = open(&ask.key, MESSAGE_COLLECTION, ask.id, ask.version, &blob)?;
        let signed = SignedRecord::from_bytes(&opened).map_err(|_| bad)?;
        // The second is what the host writes over a message that was taken back.
        if signed.removed || signed.content == b"null" {
            return Err(bad);
        }
        let message = read_message(signed.content);
        let mut picture = match (&ask.picture, &message) {
            // Our browsers show no picture with a message that cannot be read.
            (None, _) | (_, None) => None,
            (Some(given), Some(message)) => Some(open_picture(given, message)?),
        };

        let hash = sha256(&blob);
        let mut db = self.session.write(&self.db).await?;
        let (sender, player, sent_day, closed): (Option<Uuid>, Uuid, i64, i64) = sqlx::query_as(
            "SELECT user_id, player, day, closed FROM together_receipts \
             WHERE hash = ? AND record = ? AND version = ? AND last_day >= ?",
        )
        .bind(&hash[..])
        .bind(ask.id)
        .bind(ask.version)
        .bind(today())
        .fetch_optional(&mut *db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
        // Their account would stand there as if somebody else had reported them.
        if sender == Some(self.session.user) {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        let known: Option<(Uuid, bool)> =
            sqlx::query_as("SELECT id, picture IS NOT NULL FROM together_reports WHERE hash = ?")
                .bind(&hash[..])
                .fetch_optional(&mut *db)
                .await?;
        let had_picture = closed == 2 || known.is_some_and(|(_, picture)| picture);
        if (known.is_some() || closed > 0) && (picture.is_none() || had_picture) {
            return Ok(());
        }
        let (together, text_bytes, picture_bytes): (i64, i64, i64) = sqlx::query_as(
            "SELECT count(*) FILTER (WHERE report = ?), coalesce(sum(length(content)), 0), \
             coalesce(sum(length(picture)), 0) FROM together_reports",
        )
        .bind(ask.report)
        .fetch_one(&mut *db)
        .await?;
        let size = picture.as_ref().map_or(0, |picture| picture.len());
        // The text is worth having without it.
        let left_out = (picture_bytes as u64).saturating_add(size as u64) > self.storage
            && picture.take().is_some();
        // What is counted is the room that it takes here, once it is sure to be kept.
        let size = picture.as_ref().map_or(0, |picture| picture.len());
        let count = |text| self.rooms.count_report(self.session.user, text + size);

        let id = known.map_or_else(Uuid::new_v4, |(id, _)| id);
        let picture = picture
            .map(|picture| seal.lock(&place(id, true), &picture))
            .transpose()?;
        if known.is_some() {
            count(0)?;
            sqlx::query("UPDATE together_reports SET picture = ?, left_out = ? WHERE id = ?")
                .bind(picture)
                .bind(left_out)
                .bind(id)
                .execute(&mut *db)
                .await?;
            db.commit().await?;
            return Ok(());
        }
        if together >= MOST_IN_ONE {
            return Err(ApiError(ErrorCode::TooLarge));
        }
        let kept = Kept::new(signed.content, message, signed.author != player);
        let kept = serde_json::to_vec(&kept)
            .map(Zeroizing::new)
            .map_err(|_| ApiError(ErrorCode::Internal))?;
        if text_bytes + kept.len() as i64 > TEXT_ROOM {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        count(kept.len())?;
        sqlx::query(
            "INSERT INTO together_reports \
             (id, report, hash, user_id, sent_day, day, content, picture, left_out) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(ask.report)
        .bind(&hash[..])
        .bind(sender)
        .bind(sent_day)
        .bind(today())
        .bind(seal.lock(&place(id, false), &kept)?)
        .bind(picture)
        .bind(left_out)
        .execute(&mut *db)
        .await?;
        db.commit().await?;
        Ok(())
    }
}

/// A picture has no receipt. The message says by its hash that it belongs to it.
fn open_picture(
    given: &ReportPicture,
    message: &MessageText,
) -> Result<Zeroizing<Vec<u8>>, ApiError> {
    let bad = ApiError(ErrorCode::BadRequest);
    let shown = message.picture.as_ref().ok_or(bad)?;
    let blob = decode(&given.blob)?;
    check_sealed(&blob, MAX_PICTURE)?;
    if sha256(&blob) != fixed_bytes::<32>(shown.hash.expose())? {
        return Err(bad);
    }
    open(&given.key, PICTURE_COLLECTION, shown.id, 1, &blob)
}

pub(super) async fn report(
    state: &AppState,
    visitor: Visitor,
    ask: &ReportMessage,
) -> Result<(), ApiError> {
    visitor.report(&seal(state), ask).await
}

/// What a locked value is bound to: its row, and which of the two it is.
fn place(id: Uuid, picture: bool) -> [u8; 17] {
    let mut place = [u8::from(picture); 17];
    place[..16].copy_from_slice(id.as_bytes());
    place
}

/// All open reports, oldest first. Nothing in it was written by anybody.
pub async fn reported(db: &SqlitePool) -> Result<Vec<ReportedMessages>, ApiError> {
    let rows = sqlx::query(
        "SELECT id, report, user_id, sent_day, day, picture IS NOT NULL AS picture, left_out, \
         user_id IN (SELECT user_id FROM share_stopped) AS stopped \
         FROM together_reports ORDER BY rowid",
    )
    .fetch_all(db)
    .await?;
    let mut reports: Vec<ReportedMessages> = Vec::new();
    for row in rows {
        let report: Uuid = row.try_get("report")?;
        let message = ReportedMessage {
            id: row.try_get("id")?,
            account: row.try_get("user_id")?,
            stopped: row.try_get::<Option<bool>, _>("stopped")?.unwrap_or(false),
            sent_day: row.try_get("sent_day")?,
            picture: row.try_get("picture")?,
            picture_left_out: row.try_get("left_out")?,
        };
        match reports.iter_mut().find(|one| one.report == report) {
            Some(one) => one.messages.push(message),
            None => reports.push(ReportedMessages {
                report,
                day: row.try_get("day")?,
                messages: vec![message],
            }),
        }
    }
    Ok(reports)
}

/// What stands in the messages of one report.
pub async fn read(state: &AppState, report: Uuid) -> Result<Vec<ReportedContent>, ApiError> {
    let rows: Vec<(Uuid, Vec<u8>)> =
        sqlx::query_as("SELECT id, content FROM together_reports WHERE report = ? ORDER BY rowid")
            .bind(report)
            .fetch_all(&state.db)
            .await?;
    if rows.is_empty() {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let seal = seal(state);
    let contents = rows.into_iter().map(|(id, content)| {
        let content = Zeroizing::new(seal.open(&place(id, false), &content)?);
        let kept: Kept =
            serde_json::from_slice(&content).map_err(|_| ApiError(ErrorCode::Internal))?;
        Ok(ReportedContent {
            id,
            text: kept.text,
            name: kept.name,
            written_by: kept.written_by,
            going_to: kept.going_to,
            unreadable: kept.unreadable,
            names_another: kept.names_another,
        })
    });
    contents.collect()
}

/// The picture of one reported message, by the message's `id` in the report. The
/// page must treat it as hostile.
pub async fn picture(state: &AppState, id: Uuid) -> Result<Private<Vec<u8>>, ApiError> {
    let picture: Vec<u8> = sqlx::query_scalar(
        "SELECT picture FROM together_reports WHERE id = ? AND picture IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    seal(state)
        .open(&place(id, true), &picture)
        .map(Private::new)
}

/// Closes a report and deletes its messages. The same ones cannot be reported
/// again, except for one with a picture that was not in this report.
pub async fn close(tx: &mut Transaction<'_, Sqlite>, report: Uuid) -> Result<(), ApiError> {
    let closed: Vec<(Vec<u8>, i64)> = sqlx::query_as(
        "DELETE FROM together_reports WHERE report = ? \
         RETURNING hash, 1 + (picture IS NOT NULL)",
    )
    .bind(report)
    .fetch_all(&mut **tx)
    .await?;
    if closed.is_empty() {
        return Err(ApiError(ErrorCode::NotFound));
    }
    for (hash, closed) in closed {
        sqlx::query("UPDATE together_receipts SET closed = ? WHERE hash = ?")
            .bind(closed)
            .bind(hash)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
