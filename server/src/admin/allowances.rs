//! How much of the shared AI services each person may use in a day.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{Allowances, ErrorCode, SetAllowance, UserId};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{AppState, auth::admin::CurrentAdmin, error::ApiError, input::Input, relay::usage};

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/allowances", get(list))
        .route("/allowances/tokens", post(set_tokens))
        .route("/allowances/tokens/clear", post(clear_tokens))
        .route("/allowances/pictures", post(set_pictures))
        .route("/allowances/pictures/clear", post(clear_pictures))
}

/// Shows the numbers that admins chose, and not what anybody has used.
async fn list(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Allowances>, ApiError> {
    Ok(Json(Allowances {
        tokens: usage::allowances(&state.db).await?,
        pictures: usage::picture_allowances(&state.db).await?,
    }))
}

async fn set_tokens(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<SetAllowance>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    if let Some(user) = input.user {
        require_user(&mut db, user).await?;
    }
    usage::set_allowance(&mut db, input.user, input.daily).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn clear_tokens(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<UserId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    usage::clear_allowance(&mut db, input.id).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn set_pictures(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<SetAllowance>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    if let Some(user) = input.user {
        require_user(&mut db, user).await?;
    }
    usage::set_picture_allowance(&mut db, input.user, input.daily).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn clear_pictures(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<UserId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    usage::clear_picture_allowance(&mut db, input.id).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn require_user(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    let there: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = ?)")
        .bind(user)
        .fetch_one(db)
        .await?;
    there.then_some(()).ok_or(ApiError(ErrorCode::NotFound))
}
