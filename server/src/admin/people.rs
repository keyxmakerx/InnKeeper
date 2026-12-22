//! Who may join, and who has joined.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{CancelInvite, ErrorCode, InviteInfo, MakeInvite, NewInvite, UserInfo};
use uuid::Uuid;

use crate::{
    AppState,
    auth::{admin::CurrentAdmin, invites},
    error::ApiError,
    input::Input,
};

const LONGEST_NOTE: usize = 60;

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/invites", get(list_invites).post(make_invite))
        .route("/invites/cancel", post(cancel_invite))
        .route("/users", get(list_users))
}

async fn list_invites(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<InviteInfo>>, ApiError> {
    invites::list(&state.db).await.map(Json)
}

async fn make_invite(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<MakeInvite>,
) -> Result<Json<NewInvite>, ApiError> {
    let note = input.note.expose().trim();
    if note.chars().count() > LONGEST_NOTE || note.chars().any(char::is_control) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let token = invites::create(&state.db, note).await?;
    tracing::info!("invite made");
    let link = state.auth.invite_link(&token);
    Ok(Json(NewInvite { link }))
}

async fn cancel_invite(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<CancelInvite>,
) -> Result<StatusCode, ApiError> {
    invites::cancel(&state.db, input.id).await?;
    tracing::info!("invite cancelled");
    Ok(StatusCode::NO_CONTENT)
}

/// Nothing about what they do here or when, only that they have an account.
async fn list_users(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<UserInfo>>, ApiError> {
    let rows: Vec<(Uuid, String, i64)> =
        sqlx::query_as("SELECT id, email, created_at FROM users ORDER BY created_at DESC, id")
            .fetch_all(&state.db)
            .await?;
    let users = rows
        .into_iter()
        .map(|(id, email, created_at)| UserInfo {
            id,
            email: email.into(),
            created_at,
        })
        .collect();
    Ok(Json(users))
}
