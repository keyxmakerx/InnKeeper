//! Whether anyone can sign up, and what those without an invite may use.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{JoinSettings, Joining};

use crate::{
    AppState,
    auth::{
        admin::{ConfirmedAdmin, CurrentAdmin},
        joining,
    },
    error::ApiError,
    input::Input,
};

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/joining", get(show))
        .route("/joining/save", post(save))
}

async fn show(State(state): State<AppState>, _: CurrentAdmin) -> Result<Json<Joining>, ApiError> {
    joining::load(&state.db).await.map(Json)
}

async fn save(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<JoinSettings>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    joining::save(&mut db, &input).await?;
    db.commit().await?;
    tracing::warn!("who can sign up was changed");
    Ok(StatusCode::NO_CONTENT)
}
