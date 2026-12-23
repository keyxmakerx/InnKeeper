//! The public library. See section 13 of `docs/architecture.md`.
//!
//! What people publish is readable here, unlike everything else they write. So
//! this module has its own tables and picture store, and never touches the
//! encrypted records. Text enters it only in [`publish`] and in pen names.
//!
//! The server also learns as little as it can about readers. There is no search
//! and no list of who follows whom, because browsers download the catalogue and
//! do both themselves. Ids travel in bodies, because proxies log addresses.

pub mod moderation;
mod store;

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Query, State, rejection::QueryRejection},
    http::{StatusCode, request::Parts},
    response::Response,
    routing::{get, post, put},
};
use hmac::{Hmac, KeyInit, Mac};
use inn_protocol::{
    CataloguePage, Creator, ErrorCode, LibraryId, LibraryItem, LibraryPicture, MyLibrary,
    NewPenName, Publish, Published, RenamePenName, Report, pen_name_key,
};
use serde::Deserialize;
use sha2::Sha256;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    answers::Answers,
    auth::{CurrentUser, vaults::Unlocked},
    error::ApiError,
    input::Input,
    uploads::{JsonUpload, Upload},
};
use store::Publisher;

/// Largest item, as JSON. Its text may be about half of this, because JSON
/// spells some characters with more bytes.
const MAX_ITEM_BODY: usize = 8 << 20;
const MAX_PICTURE: usize = 4 << 20;
const MAX_PAGE: u32 = 1000;

/// Routes below `/api/library`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/catalogue", get(catalogue))
        .route("/item", post(item))
        .route("/picture", post(show_picture))
        .route("/report", post(report))
        .route("/mine", get(mine))
        .route("/creators/add", post(add_creator))
        .route("/creators/rename", post(rename_creator))
        .route("/creators/delete", post(delete_creator))
        .route("/withdraw", post(withdraw))
        .route("/pictures/discard", post(discard_picture))
        .layer(DefaultBodyLimit::max(4 * 1024))
        .route(
            "/publish",
            post(publish).layer(DefaultBodyLimit::max(MAX_ITEM_BODY)),
        )
        .route(
            "/pictures",
            put(add_picture).layer(DefaultBodyLimit::max(MAX_PICTURE)),
        )
}

/// Handlers that change something get the tables this way, tied to one user.
impl FromRequestParts<AppState> for Publisher {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let user = Unlocked::from_request_parts(parts, state).await?.user();
        Ok(Self::new(&state.db, user))
    }
}

#[derive(Deserialize)]
struct CatalogueQuery {
    #[serde(default)]
    since: u64,
}

async fn catalogue(
    State(state): State<AppState>,
    answers: Answers,
    query: Result<Query<CatalogueQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let since = query.ok().and_then(|query| i64::try_from(query.since).ok());
    let since = since.ok_or(ApiError(ErrorCode::BadRequest))?;
    let answer = answers.place().await?;
    let page: CataloguePage = store::catalogue(&state.db, since, MAX_PAGE).await?;
    answer.json(&page)
}

async fn item(
    State(state): State<AppState>,
    answers: Answers,
    Input(wanted): Input<LibraryId>,
) -> Result<Response, ApiError> {
    let answer = answers.place().await?;
    let item: LibraryItem = store::item(&state.db, wanted.id).await?;
    answer.json(&item)
}

/// The type comes from the check at upload, never from the uploader.
async fn show_picture(
    State(state): State<AppState>,
    user: CurrentUser,
    answers: Answers,
    Input(wanted): Input<LibraryId>,
) -> Result<Response, ApiError> {
    let answer = answers.place().await?;
    let (format, data) = Publisher::new(&state.db, user).picture(wanted.id).await?;
    Ok(answer.bytes(format.mime(), data))
}

async fn report(
    State(state): State<AppState>,
    user: CurrentUser,
    Input(report): Input<Report>,
) -> Result<StatusCode, ApiError> {
    let key = state.secret.derive("innkeeper/v1/library-reporter");
    let mut reporter = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes any key length");
    reporter.update(report.id.as_bytes());
    reporter.update(user.id.as_bytes());
    let reporter = reporter.finalize().into_bytes();
    store::report(&state.db, report, &reporter).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn mine(publisher: Publisher) -> Result<Json<MyLibrary>, ApiError> {
    Ok(Json(publisher.mine().await?))
}

async fn add_creator(
    publisher: Publisher,
    Input(new): Input<NewPenName>,
) -> Result<Json<Creator>, ApiError> {
    let key = pen_name_key(&new.name).ok_or(ApiError(ErrorCode::BadRequest))?;
    Ok(Json(publisher.add_creator(new.name, &key).await?))
}

async fn rename_creator(
    publisher: Publisher,
    Input(new): Input<RenamePenName>,
) -> Result<StatusCode, ApiError> {
    let key = pen_name_key(&new.name).ok_or(ApiError(ErrorCode::BadRequest))?;
    publisher.rename_creator(new.id, &new.name, &key).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Only once nothing is published under it, so that one tap cannot withdraw
/// everything.
async fn delete_creator(
    publisher: Publisher,
    Input(old): Input<LibraryId>,
) -> Result<StatusCode, ApiError> {
    publisher.delete_creator(old.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn publish(
    publisher: Publisher,
    upload: JsonUpload<Publish>,
) -> Result<Json<Published>, ApiError> {
    let item = &upload.value;
    let listing = item.check().ok_or(ApiError(ErrorCode::BadRequest))?;
    Ok(Json(publisher.publish(item, &listing).await?))
}

async fn withdraw(
    publisher: Publisher,
    Input(old): Input<LibraryId>,
) -> Result<StatusCode, ApiError> {
    publisher.withdraw(old.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn add_picture(
    publisher: Publisher,
    upload: Upload,
) -> Result<Json<LibraryPicture>, ApiError> {
    let checked = inn_picture::check(&upload.body).ok_or(ApiError(ErrorCode::BadRequest))?;
    let id = Uuid::new_v4();
    publisher
        .add_picture(id, checked.format, &upload.body)
        .await?;
    Ok(Json(LibraryPicture {
        id,
        width: checked.width,
        height: checked.height,
    }))
}

async fn discard_picture(
    publisher: Publisher,
    Input(old): Input<LibraryId>,
) -> Result<StatusCode, ApiError> {
    publisher.discard_picture(old.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Deletes leftovers now and then every hour, for as long as the server runs.
pub async fn keep_clean(db: SqlitePool) {
    let mut hours = tokio::time::interval(Duration::from_secs(60 * 60));
    loop {
        hours.tick().await;
        // A failure is already in the log, and the next hour tries again.
        let _ = store::clean_up(&db).await;
    }
}

const DAY: i64 = 24 * 60 * 60;

/// Seconds since 1970.
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs() as i64)
}

/// Now, rounded down to the day.
fn today() -> i64 {
    now() / DAY * DAY
}
