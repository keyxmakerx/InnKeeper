//! The AI services everyone here can use, and the models on them.
//!
//! Whoever changes a service decides where people's text goes, so that takes a
//! fresh proof. No answer holds a key.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{
    AddModel, AddService, AvailableModel, AvailableModels, ChangeModel, ChangeService, ErrorCode,
    ModelSettings, PictureSetup, Private, ReadWorkflow, ServiceId, ServiceInfo, ServiceKeyChange,
    ServiceMeter, ServiceModel, ServiceSettings, SetStartingModel, WorkflowParts,
};
use inn_providers::setup_fits;

use crate::{
    AppState,
    auth::admin::{ConfirmedAdmin, CurrentAdmin},
    error::ApiError,
    input::Input,
    relay::{self, services, usage},
};

const LONGEST_NAME: usize = 60;
const LONGEST_MODEL: usize = 200;
const LONGEST_ADDRESS: usize = 500;
const LONGEST_KEY: usize = 4096;

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/services", get(list).post(add))
        .route("/services/change", post(change))
        .route("/services/remove", post(remove))
        .route("/services/available", post(available))
        .route("/services/usage", post(ask_usage))
        .route("/services/workflow", post(read_workflow))
        .route("/services/starting", post(set_starting))
        .route("/models", post(add_model))
        .route("/models/change", post(change_model))
        .route("/models/remove", post(remove_model))
}

async fn list(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<ServiceInfo>>, ApiError> {
    let mut models = services::list_models(&state.db).await?;
    let mut totals = usage::totals(&state.db).await?;
    let starting = services::starting(&state.db).await?;
    let list = services::list(&state.db).await?.into_iter().map(|service| {
        let on_it = models.extract_if(.., |model| model.service_id == service.id);
        let (weeks, spoken) = totals
            .take(service.id)
            .map(|weeks| (weeks.requests, weeks.spoken))
            .unzip();
        ServiceInfo {
            id: service.id,
            has_key: service.has_key,
            weeks,
            spoken,
            trouble: state.relay.troubles.of(service.id),
            models: on_it
                .map(|model| ServiceModel {
                    id: model.id,
                    starts_as: starting.of(model.id, model.settings.purpose.0),
                    settings: shown(model.settings),
                })
                .collect(),
            settings: ServiceSettings {
                name: service.name,
                kind: service.kind,
                base_url: service.base_url.into(),
            },
        }
    });
    Ok(Json(list.collect()))
}

async fn add(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<AddService>,
) -> Result<Json<ServiceId>, ApiError> {
    let key = input.key.map(checked_key).transpose()?;
    let settings = checked_service(input.settings)?;
    let mut db = admin.write(&state.db).await?;
    let id = services::add(&mut db, &state.secret, settings, key).await?;
    db.commit().await?;
    tracing::info!("AI service added");
    Ok(Json(ServiceId { id }))
}

async fn change(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ChangeService>,
) -> Result<StatusCode, ApiError> {
    let key = match input.key {
        ServiceKeyChange::Keep => services::KeyChange::Keep,
        ServiceKeyChange::Set { key } => services::KeyChange::Set(checked_key(key)?),
        ServiceKeyChange::Remove => services::KeyChange::Remove,
    };
    let settings = checked_service(input.settings)?;
    let mut db = admin.write(&state.db).await?;
    services::update(&mut db, &state.secret, input.id, settings, key).await?;
    db.commit().await?;
    // Whether it works now is for the next request to find out.
    state.relay.troubles.over(input.id);
    tracing::info!("AI service changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ServiceId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    services::remove(&mut db, input.id).await?;
    db.commit().await?;
    state.relay.troubles.over(input.id);
    tracing::info!("AI service removed");
    Ok(StatusCode::NO_CONTENT)
}

/// Asks the service itself, which also shows whether its address and key work.
async fn available(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<ServiceId>,
) -> Result<Json<AvailableModels>, ApiError> {
    Ok(Json(
        match relay::available_models(&state, input.id).await? {
            Err(code) => AvailableModels::Failed { code },
            Ok(models) => AvailableModels::Found {
                models: models
                    .into_iter()
                    .map(|model| AvailableModel {
                        model: model.id,
                        name: model.name,
                        purpose: model.purpose,
                        context_tokens: model.context_tokens,
                        tools: model.tools,
                        reads_scans: model.reads_scans,
                    })
                    .collect(),
            },
        },
    ))
}

/// Asks the service what it says about the account. The admin's page may not contact
/// it, and has no key.
async fn ask_usage(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<ServiceId>,
) -> Result<Json<ServiceMeter>, ApiError> {
    Ok(Json(relay::meter(&state, input.id).await?))
}

/// Finds the places in a pasted workflow. The admin's page cannot do this itself,
/// because it runs no WebAssembly.
async fn read_workflow(
    _: CurrentAdmin,
    Input(input): Input<ReadWorkflow>,
) -> Result<Json<WorkflowParts>, ApiError> {
    inn_providers::read_workflow(input.graph.expose())
        .map(Json)
        .ok_or(ApiError(ErrorCode::BadRequest))
}

async fn add_model(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<AddModel>,
) -> Result<Json<ServiceId>, ApiError> {
    let settings = checked_model(input.settings)?;
    let mut db = admin.write(&state.db).await?;
    let id = services::add_model(&mut db, input.service, settings).await?;
    db.commit().await?;
    Ok(Json(ServiceId { id }))
}

async fn change_model(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<ChangeModel>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    services::update_model(&mut db, input.id, checked_model(input.settings)?).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_model(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<ServiceId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    services::remove_model(&mut db, input.id).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// This leads people's text to a service, so it takes a proof as adding one does.
async fn set_starting(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<SetStartingModel>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    services::set_starting(&mut db, input.job, input.model).await?;
    db.commit().await?;
    tracing::info!("starting model set");
    Ok(StatusCode::NO_CONTENT)
}

fn shown(model: services::ModelSettings) -> ModelSettings {
    ModelSettings {
        model: model.model,
        name: model.name,
        purpose: model.purpose.0,
        context_tokens: model.context_tokens,
        explicit_allowed: model.explicit_allowed,
        tools: model.tools,
        enabled: model.enabled,
        picture_setup: model.picture_setup,
    }
}

fn checked_service(settings: ServiceSettings) -> Result<services::ServiceSettings, ApiError> {
    Ok(services::ServiceSettings {
        name: line(&settings.name, LONGEST_NAME)?,
        kind: settings.kind,
        base_url: line(settings.base_url.expose(), LONGEST_ADDRESS)?,
    })
}

fn checked_model(settings: ModelSettings) -> Result<services::ModelSettings, ApiError> {
    let odd_setup = |setup: &PictureSetup| !setup_fits(setup);
    if settings.context_tokens == Some(0) || settings.picture_setup.as_ref().is_some_and(odd_setup)
    {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    Ok(services::ModelSettings {
        model: line(&settings.model, LONGEST_MODEL)?,
        name: line(&settings.name, LONGEST_NAME)?,
        purpose: services::Purpose(settings.purpose),
        context_tokens: settings.context_tokens,
        explicit_allowed: settings.explicit_allowed,
        tools: settings.tools,
        enabled: settings.enabled,
        picture_setup: settings.picture_setup,
    })
}

/// A key travels in a header, where only these letters may stand.
fn checked_key(key: Private<String>) -> Result<Private<String>, ApiError> {
    let key = key.expose().trim();
    if key.is_empty() || key.len() > LONGEST_KEY || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    Ok(key.to_owned().into())
}

/// One line of text that is not empty.
fn line(text: &str, longest: usize) -> Result<String, ApiError> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > longest || text.chars().any(char::is_control) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    Ok(text.to_owned())
}
