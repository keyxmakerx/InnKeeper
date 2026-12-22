//! Reported messages from shared stories.
//!
//! As with private shares, a report is the only way in which an admin can read
//! one. Who reported is not told. Whoever opens or closes a report leaves a
//! notice for the other admins.

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderName, StatusCode, header},
    routing::{get, post},
};
use inn_protocol::{AdminNoticeKind, ReportId, ReportedContent, ReportedMessages};

use crate::{
    AppState,
    auth::admin::{ConfirmedAdmin, CurrentAdmin, tell_others},
    error::ApiError,
    input::Input,
    together::reports,
};

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/together", get(list))
        .route("/together/read", post(read))
        .route("/together/picture", post(picture))
        .route("/together/close", post(close))
}

async fn list(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<ReportedMessages>>, ApiError> {
    reports::reported(&state.db).await.map(Json)
}

async fn read(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ReportId>,
) -> Result<Json<Vec<ReportedContent>>, ApiError> {
    let messages = reports::read(&state, input.id).await?;
    // The other admins know of it before anything is handed out.
    let mut db = admin.write(&state.db).await?;
    tell_others(&mut db, AdminNoticeKind::ReportedMessagesOpened, admin.id).await?;
    db.commit().await?;
    tracing::warn!("reported messages were opened");
    Ok(Json(messages))
}

/// By the id of the message. What is in it may be anything.
async fn picture(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ReportId>,
) -> Result<([(HeaderName, &'static str); 1], Vec<u8>), ApiError> {
    let picture = reports::picture(&state, input.id).await?;
    // The other admins know of it before anything is handed out.
    let mut db = admin.write(&state.db).await?;
    tell_others(&mut db, AdminNoticeKind::ReportedMessagesOpened, admin.id).await?;
    db.commit().await?;
    tracing::warn!("reported messages were opened");
    let kind = (header::CONTENT_TYPE, "application/octet-stream");
    Ok(([kind], picture.into_inner()))
}

/// Deletes the messages. Nobody can open them again.
async fn close(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ReportId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    reports::close(&mut db, input.id).await?;
    tell_others(&mut db, AdminNoticeKind::ReportClosed, admin.id).await?;
    db.commit().await?;
    tracing::warn!("a report of messages was closed");
    Ok(StatusCode::NO_CONTENT)
}
