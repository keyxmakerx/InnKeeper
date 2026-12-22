//! What a user should know about their account. An admin who controls the mail
//! server could hold back an email, so these are shown in the app as well.
//!
//! Someone who got in with an emailed reset sees them first. So reading one
//! clears it only for that session, and the list of all stays for 90 days.

use axum::{Json, extract::State, http::StatusCode};
use inn_protocol::{ErrorCode, Notice, NoticeKind, NoticesRead};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{CurrentUser, keys::KEPT_FOR as KEYS_KEPT_FOR, now, sessions::CurrentSession};
use crate::{AppState, error::ApiError, input::Input};

const DAY: i64 = 24 * 60 * 60;
/// How long each new session shows a notice.
const SHOWN_FOR: i64 = 30 * DAY;
const KEPT_FOR: i64 = 90 * DAY;

const KINDS: [NoticeKind; 7] = [
    NoticeKind::PasswordReset,
    NoticeKind::EmailChanged,
    NoticeKind::StartedFresh,
    NoticeKind::LockChanged,
    NoticeKind::AuthenticatorRemovedByAdmin,
    NoticeKind::WrongCodes,
    NoticeKind::SwitchedOffByAdmin,
];

const fn name(kind: NoticeKind) -> &'static str {
    match kind {
        NoticeKind::PasswordReset => "password_reset",
        NoticeKind::EmailChanged => "email_changed",
        NoticeKind::StartedFresh => "started_fresh",
        NoticeKind::LockChanged => "lock_changed",
        NoticeKind::AuthenticatorRemovedByAdmin => "authenticator_removed_by_admin",
        NoticeKind::WrongCodes => "wrong_codes",
        NoticeKind::SwitchedOffByAdmin => "switched_off_by_admin",
    }
}

/// Leaves a notice. Anything an admin does to an account leaves one.
pub async fn add(db: &mut SqliteConnection, user: Uuid, kind: NoticeKind) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO notices (user_id, kind, created_at) VALUES (?, ?, ?)")
        .bind(user)
        .bind(name(kind))
        .bind(now())
        .execute(db)
        .await?;
    Ok(())
}

/// Leaves a notice in place of the last one of its kind.
pub(super) async fn add_latest(
    db: &SqlitePool,
    user: Uuid,
    kind: NoticeKind,
) -> Result<(), ApiError> {
    let mut db = db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("DELETE FROM notices WHERE user_id = ? AND kind = ?")
        .bind(user)
        .bind(name(kind))
        .execute(&mut *db)
        .await?;
    add(&mut db, user, kind).await?;
    db.commit().await?;
    Ok(())
}

/// The recent ones that this session has not read yet, oldest first.
pub(super) async fn unread(db: &SqlitePool, session: Uuid) -> Result<Vec<Notice>, ApiError> {
    let rows = sqlx::query_as(
        "SELECT notices.id, kind, notices.created_at
         FROM notices JOIN sessions ON sessions.user_id = notices.user_id
         WHERE sessions.id = ? AND notices.id > notices_seen AND notices.created_at > ?
         ORDER BY notices.id",
    )
    .bind(session)
    .bind(now() - SHOWN_FOR)
    .fetch_all(db)
    .await?;
    from_rows(rows)
}

/// Everything that is still kept, newest first. Nobody can clear this list.
pub(super) async fn list(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<Vec<Notice>>, ApiError> {
    let rows = sqlx::query_as(
        "SELECT id, kind, created_at FROM notices WHERE user_id = ? ORDER BY id DESC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    from_rows(rows).map(Json)
}

fn from_rows(rows: Vec<(i64, String, i64)>) -> Result<Vec<Notice>, ApiError> {
    rows.into_iter()
        .map(|(id, kind, at)| {
            let kind = KINDS
                .into_iter()
                .find(|k| name(*k) == kind)
                .ok_or(ApiError(ErrorCode::Internal))?;
            let safe = matches!(kind, NoticeKind::PasswordReset | NoticeKind::StartedFresh);
            let safe_until = safe.then_some(at + KEYS_KEPT_FOR);
            Ok(Notice {
                id,
                kind,
                at,
                safe_until,
            })
        })
        .collect()
}

/// Counts for this session only, and not for notices that are still to come.
pub(super) async fn read(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<NoticesRead>,
) -> Result<StatusCode, ApiError> {
    sqlx::query(
        "UPDATE sessions SET notices_seen = max(notices_seen, min(?,
           (SELECT COALESCE(max(id), 0) FROM notices WHERE notices.user_id = sessions.user_id)))
         WHERE id = ?",
    )
    .bind(input.up_to)
    .bind(session.id)
    .execute(&state.db)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM notices WHERE created_at <= ?")
        .bind(now() - KEPT_FOR)
        .execute(db)
        .await?;
    Ok(())
}
