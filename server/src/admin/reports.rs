//! What people reported: items in the library, and private shares.
//!
//! A report is the only way in which an admin can read a share, and the app says
//! so before somebody makes one. Whoever opens, closes or decides something here
//! leaves a notice for the other admins.

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderName, StatusCode, header},
    routing::{get, post},
};
use inn_protocol::{
    AdminNoticeKind, CorrectItem, ErrorCode, HighestLevel, ItemRead, LibraryDesk, LibraryId,
    LibraryItem, ReportId, ReportedShare, StopFrom, StopUser, TakeItemDown,
};

use crate::{
    AppState,
    auth::admin::{ConfirmedAdmin, CurrentAdmin, tell_others},
    error::ApiError,
    input::Input,
    library::moderation as library,
    shares::moderation as shares,
};

type Bytes = ([(HeaderName, &'static str); 1], Vec<u8>);

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/library", get(library_desk))
        .route("/library/item", post(read_item))
        .route("/library/picture", post(show_picture))
        .route("/library/dismiss", post(dismiss))
        .route("/library/correct", post(correct))
        .route("/library/take-down", post(take_down))
        .route("/library/highest-level", post(set_highest_level))
        .route("/shares", get(list_shares))
        .route("/shares/read", post(read_share))
        .route("/shares/close", post(close_share))
        .route("/users/stop", post(stop_user))
}

async fn library_desk(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<LibraryDesk>, ApiError> {
    Ok(Json(LibraryDesk {
        reported: library::reported(&state.db).await?,
        withdrawn: library::withdrawn(&state.db).await?,
        highest_level: library::highest_level(&state.db).await?,
    }))
}

async fn read_item(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<LibraryId>,
) -> Result<Json<LibraryItem>, ApiError> {
    library::read(&state.db, input.id).await.map(Json)
}

async fn show_picture(
    State(state): State<AppState>,
    _: CurrentAdmin,
    Input(input): Input<LibraryId>,
) -> Result<Bytes, ApiError> {
    let (format, data) = library::picture(&state.db, input.id).await?;
    Ok(([(header::CONTENT_TYPE, format.mime())], data))
}

async fn dismiss(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<ItemRead>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    library::require_revision(&mut db, input.id, input.revision).await?;
    library::dismiss(&mut db, input.id).await?;
    tell_others(&mut db, AdminNoticeKind::ReportClosed, admin.id).await?;
    db.commit().await?;
    tracing::info!("reports of an item were closed");
    Ok(StatusCode::NO_CONTENT)
}

async fn correct(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<CorrectItem>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let CorrectItem {
        revision,
        correction,
    } = input;
    library::require_revision(&mut db, correction.id, revision).await?;
    library::correct(&mut db, &correction).await?;
    tell_others(&mut db, AdminNoticeKind::ItemCorrected, admin.id).await?;
    db.commit().await?;
    tracing::info!("an item's level or themes were corrected");
    Ok(StatusCode::NO_CONTENT)
}

async fn take_down(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<TakeItemDown>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let TakeItemDown { revision, report } = input;
    library::require_revision(&mut db, report.id, revision).await?;
    library::take_down(&mut db, report.id, report.reason).await?;
    tell_others(&mut db, AdminNoticeKind::ItemTakenDown, admin.id).await?;
    db.commit().await?;
    tracing::warn!("an item was taken down");
    Ok(StatusCode::NO_CONTENT)
}

async fn set_highest_level(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<HighestLevel>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    library::set_highest_level(&mut db, input.level).await?;
    tell_others(&mut db, AdminNoticeKind::HighestLevelChanged, admin.id).await?;
    db.commit().await?;
    tracing::info!("the library's highest level was changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn list_shares(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<ReportedShare>>, ApiError> {
    shares::reported(&state.db).await.map(Json)
}

/// The secret and then the locked copy, which the page opens. It takes a fresh
/// proof, because this was written for one other person.
async fn read_share(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ReportId>,
) -> Result<Bytes, ApiError> {
    let both = shares::read(&state, input.id).await?;
    let mut db = admin.write(&state.db).await?;
    tell_others(&mut db, AdminNoticeKind::ReportedShareOpened, admin.id).await?;
    db.commit().await?;
    tracing::warn!("a reported share was opened");
    let kind = (header::CONTENT_TYPE, "application/octet-stream");
    Ok(([kind], both.into_inner()))
}

/// Deletes the copy. Nobody can open it again.
async fn close_share(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<ReportId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    shares::close(&mut db, input.id).await?;
    tell_others(&mut db, AdminNoticeKind::ReportClosed, admin.id).await?;
    db.commit().await?;
    tracing::warn!("the report of a share was closed");
    Ok(StatusCode::NO_CONTENT)
}

async fn stop_user(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<StopUser>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let there: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = ?)")
        .bind(input.id)
        .fetch_one(&mut *db)
        .await?;
    if !there {
        return Err(ApiError(ErrorCode::NotFound));
    }
    match input.from {
        StopFrom::Sharing => shares::set_stopped(&mut db, input.id, input.stopped).await?,
        StopFrom::Publishing => library::set_stopped(&mut db, input.id, input.stopped).await?,
    }
    let kind = if input.stopped {
        AdminNoticeKind::UserStopped
    } else {
        AdminNoticeKind::UserAllowedAgain
    };
    tell_others(&mut db, kind, admin.id).await?;
    db.commit().await?;
    tracing::warn!("a user's right to share or publish was changed");
    Ok(StatusCode::NO_CONTENT)
}
