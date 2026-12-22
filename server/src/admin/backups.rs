//! Copies of the database: the nightly ones, and one whenever an admin likes.
//!
//! A copy holds everybody's email address, the locked stories and the server
//! secret, so it is a file that only the restore code opens. The server cannot
//! open it either. See `locked`.

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Request, State},
    http::{HeaderValue, StatusCode, header},
    response::Response,
    routing::{get, post},
};
use futures_util::StreamExt;
use inn_protocol::{
    AdminNoticeKind, BackupSettings, Backups, ErrorCode, RemoveBackup, RestoreCode,
};
use tower_http::services::ServeFile;

use crate::{
    AppState,
    auth::admin::{self, ConfirmedAdmin, CurrentAdmin},
    copies,
    error::ApiError,
    input::Input,
};

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/backups", get(list))
        .route("/backups/code", post(new_code))
        .route("/backups/code/confirm", post(confirm_code))
        .route("/backups/settings", post(set))
        .route("/backups/make", post(make))
        .route("/backups/remove", post(remove))
        .route("/backups/{name}", get(download))
}

async fn list(State(state): State<AppState>, _: CurrentAdmin) -> Result<Json<Backups>, ApiError> {
    // Before the list: whoever reads "done" then finds the copy in it.
    let working = state.copies.working();
    Ok(Json(Backups {
        settings: copies::settings(&state.db).await?,
        has_code: copies::public(&mut *state.db.acquire().await?)
            .await?
            .is_some(),
        copies: state.copies.list(&state.db).await?,
        working,
        failed: state.copies.failed(),
    }))
}

async fn new_code(
    State(state): State<AppState>,
    _admin: ConfirmedAdmin,
) -> Result<Json<RestoreCode>, ApiError> {
    let code = state.copies.new_code()?.into();
    Ok(Json(RestoreCode { code }))
}

async fn confirm_code(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<RestoreCode>,
) -> Result<StatusCode, ApiError> {
    let public = state.copies.confirmed(input.code.expose())?;
    let mut db = admin.write(&state.db).await?;
    copies::set_public(&mut db, public).await?;
    admin::tell_others(&mut db, AdminNoticeKind::RestoreCodeChanged, admin.id).await?;
    db.commit().await?;
    tracing::info!("the restore code for backups was changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn set(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<BackupSettings>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    if copies::set(&mut db, input).await? {
        admin::tell_others(&mut db, AdminNoticeKind::NightlyBackupsOff, admin.id).await?;
    }
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn make(State(state): State<AppState>, _: CurrentAdmin) -> Result<StatusCode, ApiError> {
    state.copies.start(&state.db).await?;
    Ok(StatusCode::ACCEPTED)
}

async fn remove(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<RemoveBackup>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    admin::tell_others(&mut db, AdminNoticeKind::BackupDeleted, admin.id).await?;
    state.copies.remove(&input.name)?;
    db.commit().await?;
    tracing::info!("a backup was deleted");
    Ok(StatusCode::NO_CONTENT)
}

/// Sends the file as it is read, and a part of it when a browser goes on with a
/// download that broke off.
async fn download(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Path(name): Path<String>,
    request: Request,
) -> Result<Response, ApiError> {
    let path = state.copies.path(&name)?;
    let place = state.copies.sending()?;
    let mut db = admin.write(&state.db).await?;
    admin::tell_others(&mut db, AdminNoticeKind::BackupDownloaded, admin.id).await?;
    db.commit().await?;
    let sent = ServeFile::new(path).try_call(request).await;
    let mut response = sent
        .map_err(|_| ApiError(ErrorCode::NotFound))?
        .map(|body| {
            let parts = Body::new(body).into_data_stream();
            Body::from_stream(parts.inspect(move |_| {
                // Moved in here, so the place is free when the body is gone.
                let _ = &place;
            }))
        });
    // The name is one of ours, so it is plain letters.
    let attached = HeaderValue::try_from(format!("attachment; filename=\"{name}\""))
        .map_err(|_| ApiError(ErrorCode::NotFound))?;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_DISPOSITION, attached);
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    tracing::info!("a backup was downloaded");
    Ok(response)
}
