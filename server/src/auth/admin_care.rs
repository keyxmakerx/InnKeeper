//! What admins can do about admin accounts: see who else is one, remove another,
//! change their own password and end their other sessions. After
//! `innkeeper admin-code` this closes the account that was lost.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{AdminInfo, AdminNoticeKind, ChangeAdminPassword, ErrorCode, RemoveAdmin};
use sqlx::SqliteConnection;
use uuid::Uuid;

use super::{
    admin::{self, ConfirmedAdmin, CurrentAdmin},
    token,
};
use crate::{AppState, error::ApiError, input::Input};

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/admins", get(list))
        .route("/admins/remove", post(remove))
        .route("/password/change", post(change_password))
        .route("/sessions/end-others", post(end_others))
}

async fn list(
    State(state): State<AppState>,
    admin: CurrentAdmin,
) -> Result<Json<Vec<AdminInfo>>, ApiError> {
    let rows: Vec<(Uuid, String, i64)> =
        sqlx::query_as("SELECT id, email, created_at FROM admins ORDER BY created_at, id")
            .fetch_all(&state.db)
            .await?;
    let list = rows
        .into_iter()
        .map(|(id, email, created_at)| AdminInfo {
            id,
            email: email.into(),
            created_at,
            you: id == admin.id,
        })
        .collect();
    Ok(Json(list))
}

/// Takes their sessions with them. Nobody can remove themselves,
/// so there is always an admin left.
async fn remove(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<RemoveAdmin>,
) -> Result<StatusCode, ApiError> {
    if input.id == admin.id {
        return Err(ApiError(ErrorCode::Conflict));
    }
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // The one who asks must still be an admin: two could remove each other at
    // the same moment.
    let removed = sqlx::query(
        "DELETE FROM admins WHERE id = ? AND EXISTS (SELECT 1 FROM admins WHERE id = ?)",
    )
    .bind(input.id)
    .bind(admin.id)
    .execute(&mut *db)
    .await?
    .rows_affected();
    if removed != 1 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    admin::notify(&mut db, AdminNoticeKind::AdminRemoved, admin.id).await?;
    db.commit().await?;
    tracing::warn!("admin removed");
    Ok(StatusCode::NO_CONTENT)
}

/// Ends the admin's other sessions too.
async fn change_password(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ChangeAdminPassword>,
) -> Result<StatusCode, ApiError> {
    admin::check_new_password(&input.password)?;
    let salt = token::random()?;
    let verifier = admin::stretch(&state.auth, input.password, salt).await?;
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("UPDATE admins SET salt = ?, verifier = ? WHERE id = ?")
        .bind(&salt[..])
        .bind(&verifier[..])
        .bind(admin.id)
        .execute(&mut *db)
        .await?;
    end_all_but(&mut db, admin).await?;
    db.commit().await?;
    tracing::warn!("admin password changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn end_others(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
) -> Result<StatusCode, ApiError> {
    let mut db = state.db.acquire().await?;
    end_all_but(&mut db, admin).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn end_all_but(
    db: &mut SqliteConnection,
    admin: ConfirmedAdmin,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM admin_sessions WHERE admin_id = ? AND id <> ?")
        .bind(admin.id)
        .bind(admin.session)
        .execute(db)
        .await?;
    Ok(())
}
