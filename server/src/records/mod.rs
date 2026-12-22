//! The encrypted record store: one generic store for everything users write.
//!
//! See section 6 of `docs/architecture.md`. Handlers check the shape of a
//! request and leave every query to [`Store`], which is tied to one user.
//!
//! Ids travel in bodies and headers and never in addresses. A reverse proxy
//! logs addresses, which would give a timed list of who opened which chat.

mod store;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Query, rejection::QueryRejection},
    http::{HeaderMap, StatusCode, request::Parts},
    response::Response,
    routing::{get, post, put},
};
use inn_protocol::{
    ErrorCode, KeepPictures, PictureId, PicturePage, PictureQuery, RecordBatch, RecordPage,
    RecordQuery, SEALED_FORMAT, SEALED_OVERHEAD,
};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    AppState,
    answers::Answers,
    auth::sessions::CurrentSession,
    error::ApiError,
    input::Input,
    uploads::{PictureUpload, RecordUpload},
};
pub(crate) use store::latest;
use store::{Store, Write};

/// Largest sealed record and picture, before base64.
pub(crate) const MAX_RECORD: usize = SEALED_OVERHEAD + (1 << 20);
pub(crate) const MAX_PICTURE: usize = SEALED_OVERHEAD + (16 << 20);
/// Largest batch, as JSON.
const MAX_BATCH_BODY: usize = 8 << 20;
const MAX_BATCH_WRITES: usize = 200;
const MAX_PAGE: u32 = 500;
const MAX_KEPT: usize = 1000;

/// Names the picture, and the record it belongs to.
const PICTURE: &str = "x-picture-id";
const RECORD: &str = "x-record-id";

/// Routes below `/api`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/records/changes", get(changes))
        .route("/records/list", post(list))
        .route(
            "/records/batch",
            post(batch).layer(DefaultBodyLimit::max(MAX_BATCH_BODY)),
        )
        .route(
            "/blobs",
            put(put_blob).layer(DefaultBodyLimit::max(MAX_PICTURE)),
        )
        .route("/blobs/list", post(list_blobs))
        .route("/blobs/get", post(get_blob))
        .route("/blobs/delete", post(delete_blob))
        .route("/blobs/keep", post(keep_blobs))
}

/// Every handler gets its store this way, so none can forget who is asking.
impl FromRequestParts<AppState> for Store {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let session = CurrentSession::from_request_parts(parts, state).await?;
        Ok(Self::new(state, session))
    }
}

#[derive(Deserialize)]
struct ChangesQuery {
    #[serde(default)]
    since: u64,
    limit: Option<u32>,
}

/// Everything that changed after `since`, oldest change first.
async fn changes(
    store: Store,
    answers: Answers,
    query: Result<Query<ChangesQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let Query(query) = query.map_err(bad_request)?;
    let since = cursor(query.since)?;
    let answer = answers.place().await?;
    answer.json(&store.changes(since, limit(query.limit)).await?)
}

async fn list(
    store: Store,
    answers: Answers,
    Input(query): Input<RecordQuery>,
) -> Result<Response, ApiError> {
    let before = query.before.map_or(Ok(i64::MAX), cursor)?;
    let answer = answers.place().await?;
    let page: RecordPage = store
        .page(query.collection, query.parent, before, limit(query.limit))
        .await?;
    answer.json(&page)
}

/// Applies every write or none. A conflict does not say which record caused it:
/// the browser finds out by asking for the changes it has not seen.
async fn batch(
    store: Store,
    RecordUpload(mut batch): RecordUpload<RecordBatch>,
) -> Result<StatusCode, ApiError> {
    if batch.value.writes.len() > MAX_BATCH_WRITES {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let writes = std::mem::take(&mut batch.value.writes)
        .into_iter()
        .map(Write::try_from)
        .collect::<Result<Vec<_>, _>>()?;
    store.apply(&writes).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn put_blob(
    store: Store,
    headers: HeaderMap,
    PictureUpload(upload): PictureUpload,
) -> Result<StatusCode, ApiError> {
    let (id, record) = (id(&headers, PICTURE)?, id(&headers, RECORD)?);
    check_sealed(&upload.body, MAX_PICTURE)?;
    store.put_blob(id, record, &upload.body).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_blobs(
    store: Store,
    Input(query): Input<PictureQuery>,
) -> Result<Json<PicturePage>, ApiError> {
    Ok(Json(store.blobs(query.after, MAX_PAGE).await?))
}

async fn get_blob(
    store: Store,
    answers: Answers,
    Input(picture): Input<PictureId>,
) -> Result<Response, ApiError> {
    let answer = answers.place().await?;
    let data = store.get_blob(picture.id).await?;
    Ok(answer.bytes("application/octet-stream", data))
}

async fn delete_blob(
    store: Store,
    Input(picture): Input<PictureId>,
) -> Result<StatusCode, ApiError> {
    store.delete_blob(picture.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn keep_blobs(
    store: Store,
    Input(pictures): Input<KeepPictures>,
) -> Result<StatusCode, ApiError> {
    if pictures.keep.len() > MAX_KEPT {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    store.keep_blobs(&pictures).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) fn id(headers: &HeaderMap, name: &str) -> Result<Uuid, ApiError> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok()?.parse().ok())
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// Refuses data that cannot have come out of the vault, judging by its
/// length and first byte.
/// This stops a browser bug from storing readable text. It is no proof of
/// encryption, which the server cannot check.
pub(crate) fn check_sealed(data: &[u8], max: usize) -> Result<(), ApiError> {
    if data.len() > max {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let padded = data.len().saturating_sub(SEALED_OVERHEAD);
    if is_padded_length(padded) && data[0] == SEALED_FORMAT {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::BadRequest))
    }
}

/// Whether the browser's padding ends in this length. Shares use the same steps.
pub(crate) fn is_padded_length(length: usize) -> bool {
    const STEP: usize = 64 << 10;
    if length <= STEP {
        length >= 256 && length.is_power_of_two()
    } else {
        length.is_multiple_of(STEP)
    }
}

fn limit(asked: Option<u32>) -> u32 {
    asked.unwrap_or(MAX_PAGE).clamp(1, MAX_PAGE)
}

/// SQLite counts in signed numbers.
fn cursor(value: u64) -> Result<i64, ApiError> {
    i64::try_from(value).map_err(bad_request)
}

/// The reason is dropped on purpose, because it can quote the request.
fn bad_request<E>(_: E) -> ApiError {
    ApiError(ErrorCode::BadRequest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_sizes_the_vault_makes_are_accepted() {
        let check = |padded: usize| {
            check_sealed(&vec![SEALED_FORMAT; SEALED_OVERHEAD + padded], MAX_RECORD)
        };
        for good in [256, 512, 65_536, 131_072, 196_608, 1 << 20] {
            assert_eq!(check(good), Ok(()), "{good}");
        }
        for bad in [0, 128, 255, 257, 768, 65_537, 100_000] {
            assert_eq!(check(bad), Err(ApiError(ErrorCode::BadRequest)), "{bad}");
        }
        assert_eq!(check(2 << 20), Err(ApiError(ErrorCode::TooLarge)));
        for text in [
            "a readable message".into(),
            "t".repeat(SEALED_OVERHEAD + 256),
        ] {
            assert!(check_sealed(text.as_bytes(), MAX_RECORD).is_err());
        }
    }
}
