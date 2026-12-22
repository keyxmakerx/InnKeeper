//! The small AI that directs scenes: whether the container that comes with
//! InnKeeper is there, offering it to everyone, and how fast it is.
//!
//! An admin switches the container on outside of the app, in the settings of
//! Docker. See `compose.director.yaml`.

use axum::{Json, Router, extract::State, http::StatusCode, routing::post};
use inn_protocol::{DirectorTime, ErrorCode, ModelPurpose, ProviderKind, TimeDirector};

use crate::{
    AppState,
    auth::admin::{ConfirmedAdmin, CurrentAdmin},
    error::ApiError,
    input::Input,
    relay::{
        self,
        services::{self, ModelSettings, Purpose, ServiceSettings},
    },
};

/// Users see both when they choose who may read a story.
const SERVICE: &str = "This server";
const MODEL: &str = "Scene director";
/// What the container can take at once.
const CONTEXT_TOKENS: u32 = 2048;

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/director/time", post(time))
        .route("/director/add", post(add))
}

async fn time(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<TimeDirector>,
) -> Result<Json<DirectorTime>, ApiError> {
    Ok(Json(relay::time_director(&state, input.model).await?))
}

/// Offers the container to everyone. Its address is ours and never the admin's.
async fn add(State(state): State<AppState>, admin: ConfirmedAdmin) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    if services::is_offered(&mut db, services::DIRECTOR_ADDRESS).await? {
        return Err(ApiError(ErrorCode::Conflict));
    }
    let settings = ServiceSettings {
        name: SERVICE.to_owned(),
        kind: ProviderKind::OpenaiCompatible,
        base_url: services::DIRECTOR_ADDRESS.to_owned(),
    };
    let service = services::add(&mut db, &state.secret, settings, None).await?;
    let model = ModelSettings {
        model: services::DIRECTOR_MODEL.to_owned(),
        name: MODEL.to_owned(),
        purpose: Purpose(ModelPurpose::Decisions),
        context_tokens: Some(CONTEXT_TOKENS),
        // It writes nothing, and has no rules about what it reads.
        explicit_allowed: true,
        tools: false,
        enabled: true,
        picture_setup: None,
    };
    services::add_model(&mut db, service, model).await?;
    db.commit().await?;
    tracing::info!("AI service added");
    Ok(StatusCode::NO_CONTENT)
}
