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
    ErrorCode, Private, ReportMessage, ReportedContent, ReportedMessage, ReportedMessages,
    WrittenBy,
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
/// Reported messages wait for the admin and count towards nobody's storage, so
/// there is an end to them.
const MOST_IN_ONE: i64 = 20;
const MOST_ABOUT_ONE: i64 = 100;
const MOST_STORED: i64 = 1 << 30;

/// What the browsers lock as a message, as far as a report needs it. The rest is
/// dropped here.
#[derive(Deserialize)]
struct Message {
    text: Private<String>,
    #[serde(default)]
    name: Option<Private<String>>,
    #[serde(default)]
    written_by: Option<WrittenBy>,
    #[serde(default)]
    picture: Option<Shown>,
}

#[derive(Deserialize)]
struct Shown {
    id: Uuid,
    /// Of the locked picture, in base64.
    hash: Private<String>,
}

/// What is kept of it.
#[derive(Serialize, Deserialize)]
struct Kept {
    text: Private<String>,
    name: Option<Private<String>>,
    written_by: Option<WrittenBy>,
    names_another: bool,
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
    /// Keeps a message for the admin, if this server really took it from somebody.
    /// Reporting it again changes nothing, also after the admin has closed it.
    pub(super) async fn report(&self, seal: &Seal, ask: &ReportMessage) -> Result<(), ApiError> {
        let bad = ApiError(ErrorCode::BadRequest);
        let blob = decode(&ask.blob)?;
        check_sealed(&blob, MAX_RECORD)?;
        let opened = open(&ask.key, MESSAGE_COLLECTION, ask.id, ask.version, &blob)?;
        let signed = SignedRecord::from_bytes(&opened).map_err(|_| bad)?;
        // A removal has no content, and neither has a version that was taken back.
        let message: Message = serde_json::from_slice(signed.content).map_err(|_| bad)?;
        let picture = match (&ask.picture, message.picture) {
            (None, _) => None,
            (Some(_), None) => return Err(bad),
            (Some(given), Some(shown)) => {
                let blob = decode(&given.blob)?;
                check_sealed(&blob, MAX_PICTURE)?;
                // The picture has no receipt. The message says that it belongs to it.
                if sha256(&blob) != fixed_bytes::<32>(shown.hash.expose())? {
                    return Err(bad);
                }
                Some(open(&given.key, PICTURE_COLLECTION, shown.id, 1, &blob)?)
            }
        };

        let hash = sha256(&blob);
        let mut db = self.session.write(&self.db).await?;
        let (sender, player, sent_day, closed): (Option<Uuid>, Uuid, i64, bool) = sqlx::query_as(
            "SELECT user_id, player, day, closed FROM together_receipts \
             WHERE hash = ? AND last_day >= ?",
        )
        .bind(&hash[..])
        .bind(today())
        .fetch_optional(&mut *db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
        let (known, together, about_sender, stored): (bool, i64, i64, i64) = sqlx::query_as(
            "SELECT coalesce(max(hash = ?), 0), count(*) FILTER (WHERE report = ?), \
             count(*) FILTER (WHERE user_id = ?), \
             coalesce(sum(length(content) + coalesce(length(picture), 0)), 0) \
             FROM together_reports",
        )
        .bind(&hash[..])
        .bind(ask.report)
        .bind(sender)
        .fetch_one(&mut *db)
        .await?;
        if closed || known {
            return Ok(());
        }
        if together >= MOST_IN_ONE {
            return Err(ApiError(ErrorCode::TooLarge));
        }
        let size = opened.len() + picture.as_ref().map_or(0, |picture| picture.len());
        if about_sender >= MOST_ABOUT_ONE || stored + size as i64 > MOST_STORED {
            return Err(ApiError(ErrorCode::RateLimited));
        }

        let id = Uuid::new_v4();
        let kept = Kept {
            text: message.text,
            name: message.name,
            written_by: message.written_by,
            names_another: signed.author != player,
        };
        let kept = serde_json::to_vec(&kept)
            .map(Zeroizing::new)
            .map_err(|_| ApiError(ErrorCode::Internal))?;
        let picture = picture
            .map(|picture| seal.lock(&place(id, true), &picture))
            .transpose()?;
        sqlx::query(
            "INSERT INTO together_reports \
             (id, report, hash, user_id, sent_day, day, content, picture) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(ask.report)
        .bind(&hash[..])
        .bind(sender)
        .bind(sent_day)
        .bind(today())
        .bind(seal.lock(&place(id, false), &kept)?)
        .bind(picture)
        .execute(&mut *db)
        .await?;
        db.commit().await?;
        Ok(())
    }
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
        "SELECT id, report, user_id, sent_day, day, picture IS NOT NULL AS picture, \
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
/// again.
pub async fn close(tx: &mut Transaction<'_, Sqlite>, report: Uuid) -> Result<(), ApiError> {
    let hashes: Vec<Vec<u8>> =
        sqlx::query_scalar("DELETE FROM together_reports WHERE report = ? RETURNING hash")
            .bind(report)
            .fetch_all(&mut **tx)
            .await?;
    if hashes.is_empty() {
        return Err(ApiError(ErrorCode::NotFound));
    }
    for hash in hashes {
        sqlx::query("UPDATE together_receipts SET closed = 1 WHERE hash = ?")
            .bind(hash)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
