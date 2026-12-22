//! The setup's other way to end: with a backup from an earlier server.

use std::time::Instant;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    routing::{get, post, put},
};
use inn_protocol::{ErrorCode, RestoreCode, RestoreState, StartRestore};

use super::{SettingUp, Setup, VALID_FOR};
use crate::{error::ApiError, input::Input};

/// Small enough for a reverse proxy that nobody has told anything.
const PIECE: usize = 1 << 20;

/// All need the token that the setup code gives out.
pub fn routes() -> Router<Setup> {
    Router::new()
        .route("/setup/restore", get(state))
        .route("/setup/restore/start", post(start))
        .route("/setup/restore/piece/{offset}", put(piece))
        .route("/setup/restore/open", post(open))
        .route("/setup/restore/use", post(accept))
        .route("/setup/restore/cancel", post(cancel))
        .layer(DefaultBodyLimit::max(PIECE))
}

async fn state(State(setup): State<Setup>, _: SettingUp) -> Json<RestoreState> {
    Json(setup.app().restore.state())
}

async fn start(
    State(setup): State<Setup>,
    _: SettingUp,
    Input(input): Input<StartRestore>,
) -> Result<StatusCode, ApiError> {
    setup.app().restore.start(input.bytes)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn piece(
    State(setup): State<Setup>,
    who: SettingUp,
    Path(offset): Path<String>,
    piece: Result<Bytes, axum::extract::rejection::BytesRejection>,
) -> Result<StatusCode, ApiError> {
    let offset = offset.parse();
    let offset = offset.map_err(|_| ApiError(ErrorCode::BadRequest))?;
    let piece = piece.map_err(|error| {
        if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
            ApiError(ErrorCode::TooLarge)
        } else {
            ApiError(ErrorCode::BadRequest)
        }
    })?;
    setup.app().restore.piece(offset, &piece)?;
    // A big file over a slow line takes longer than the hour.
    setup.begun(&who.token, &who.origin, |begun| {
        begun.until = Instant::now() + VALID_FOR;
    })?;
    Ok(StatusCode::NO_CONTENT)
}

/// Goes on in the background. The page asks for the state until it is over.
async fn open(
    State(setup): State<Setup>,
    _: SettingUp,
    Input(input): Input<RestoreCode>,
) -> Result<StatusCode, ApiError> {
    setup.app().restore.open(input.code.expose())?;
    Ok(StatusCode::ACCEPTED)
}

/// Ends the setup and starts the server again with the backup.
async fn accept(State(setup): State<Setup>, who: SettingUp) -> Result<StatusCode, ApiError> {
    // The address from now on is where this request was made, or the one in the
    // settings. Never the one in the backup.
    let mut config = setup.0.config.clone();
    config.found_at(&who.origin);
    let app = setup.app();
    let accepted = app.restore.accept(&app.db, config.origin, &app.restart);
    accepted
        .await
        .map_err(|_| ApiError(ErrorCode::Internal))??;
    Ok(StatusCode::NO_CONTENT)
}

async fn cancel(State(setup): State<Setup>, _: SettingUp) -> Result<StatusCode, ApiError> {
    setup.app().restore.cancel()?;
    Ok(StatusCode::NO_CONTENT)
}
