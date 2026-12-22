//! What a user should know about their account. An admin who controls the mail
//! server could hold back an email, so these are shown in the app as well.

use axum::{extract::State, http::StatusCode};
use inn_protocol::{ErrorCode, Notice, NoticeKind, NoticesRead};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{CurrentUser, now};
use crate::{AppState, error::ApiError, input::Input};

const KINDS: [NoticeKind; 6] = [
    NoticeKind::PasswordReset,
    NoticeKind::EmailChanged,
    NoticeKind::StartedFresh,
    NoticeKind::AuthenticatorRemovedByAdmin,
    NoticeKind::WrongCodes,
    NoticeKind::SwitchedOffByAdmin,
];

const fn name(kind: NoticeKind) -> &'static str {
    match kind {
        NoticeKind::PasswordReset => "password_reset",
        NoticeKind::EmailChanged => "email_changed",
        NoticeKind::StartedFresh => "started_fresh",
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

pub(super) async fn list(db: &SqlitePool, user: Uuid) -> Result<Vec<Notice>, ApiError> {
    let rows: Vec<(i64, String, i64)> =
        sqlx::query_as("SELECT id, kind, created_at FROM notices WHERE user_id = ? ORDER BY id")
            .bind(user)
            .fetch_all(db)
            .await?;
    rows.into_iter()
        .map(|(id, kind, at)| {
            let kind = KINDS
                .into_iter()
                .find(|k| name(*k) == kind)
                .ok_or(ApiError(ErrorCode::Internal))?;
            Ok(Notice { id, kind, at })
        })
        .collect()
}

pub(super) async fn read(
    State(state): State<AppState>,
    user: CurrentUser,
    Input(input): Input<NoticesRead>,
) -> Result<StatusCode, ApiError> {
    sqlx::query("DELETE FROM notices WHERE user_id = ? AND id <= ?")
        .bind(user.id)
        .bind(input.up_to)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
