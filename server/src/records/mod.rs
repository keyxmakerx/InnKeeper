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
    body::Bytes,
    extract::{
        DefaultBodyLimit, FromRequestParts, Query,
        rejection::{BytesRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderName, StatusCode, header, request::Parts},
    routing::{get, post, put},
};
use inn_protocol::{ErrorCode, RecordBatch, RecordPage, RecordQuery};
use serde::Deserialize;
use uuid::Uuid;

use crate::{AppState, auth::CurrentUser, error::ApiError, input::Input};
use store::{Store, Write};

/// Largest sealed record and picture, before base64.
const MAX_RECORD: usize = SEAL_OVERHEAD + (1 << 20);
const MAX_PICTURE: usize = SEAL_OVERHEAD + (16 << 20);
/// Largest batch, as JSON.
const MAX_BATCH_BODY: usize = 8 << 20;
const MAX_BATCH_WRITES: usize = 200;
const MAX_PAGE: u32 = 500;

/// What the vault adds around the padded content.
const SEAL_OVERHEAD: usize = 105;
/// The first byte of everything the vault seals. See `docs/vault-format.md`.
const SEAL_FORMAT: u8 = 0x21;

/// Names the picture, and the record it belongs to.
const PICTURE: &str = "x-picture-id";
const RECORD: &str = "x-record-id";

/// Routes below `/api`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/records/changes", get(changes))
        .route("/records/page", post(page))
        .route(
            "/records/batch",
            post(batch).layer(DefaultBodyLimit::max(MAX_BATCH_BODY)),
        )
        .route(
            "/blobs",
            put(put_blob)
                .get(get_blob)
                .delete(delete_blob)
                .layer(DefaultBodyLimit::max(MAX_PICTURE)),
        )
}

/// Every handler gets its store this way, so none can forget who is asking.
impl FromRequestParts<AppState> for Store {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let user = CurrentUser::from_request_parts(parts, state).await?;
        Ok(Self::new(state, user))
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
    query: Result<Query<ChangesQuery>, QueryRejection>,
) -> Result<Json<RecordPage>, ApiError> {
    let Query(query) = query.map_err(bad_request)?;
    let since = cursor(query.since)?;
    Ok(Json(store.changes(since, limit(query.limit)).await?))
}

async fn page(
    store: Store,
    Input(query): Input<RecordQuery>,
) -> Result<Json<RecordPage>, ApiError> {
    let before = query.before.map_or(Ok(i64::MAX), cursor)?;
    let page = store
        .page(query.collection, query.parent, before, limit(query.limit))
        .await?;
    Ok(Json(page))
}

/// Applies every write or none. A conflict does not say which record caused it:
/// the browser finds out by asking for the changes it has not seen.
async fn batch(store: Store, Input(batch): Input<RecordBatch>) -> Result<StatusCode, ApiError> {
    if batch.writes.len() > MAX_BATCH_WRITES {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let writes = batch
        .writes
        .into_iter()
        .map(Write::try_from)
        .collect::<Result<Vec<_>, _>>()?;
    store.apply(&writes).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn put_blob(
    store: Store,
    headers: HeaderMap,
    body: Result<Bytes, BytesRejection>,
) -> Result<StatusCode, ApiError> {
    let (id, record) = (id(&headers, PICTURE)?, id(&headers, RECORD)?);
    let data = body.map_err(|error| {
        ApiError(match error.status() {
            StatusCode::PAYLOAD_TOO_LARGE => ErrorCode::TooLarge,
            _ => ErrorCode::BadRequest,
        })
    })?;
    check_sealed(&data, MAX_PICTURE)?;
    store.put_blob(id, record, &data).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_blob(
    store: Store,
    headers: HeaderMap,
) -> Result<([(HeaderName, &'static str); 1], Vec<u8>), ApiError> {
    let data = store.get_blob(id(&headers, PICTURE)?).await?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], data))
}

async fn delete_blob(store: Store, headers: HeaderMap) -> Result<StatusCode, ApiError> {
    store.delete_blob(id(&headers, PICTURE)?).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn id(headers: &HeaderMap, name: &str) -> Result<Uuid, ApiError> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok()?.parse().ok())
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// Refuses data that cannot have come out of the vault, judging by its
/// length and first byte.
/// This stops a browser bug from storing readable text. It is no proof of
/// encryption, which the server cannot check.
fn check_sealed(data: &[u8], max: usize) -> Result<(), ApiError> {
    const STEP: usize = 64 << 10;
    if data.len() > max {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let padded = data.len().saturating_sub(SEAL_OVERHEAD);
    let valid = if padded <= STEP {
        padded >= 256 && padded.is_power_of_two()
    } else {
        padded.is_multiple_of(STEP)
    };
    if valid && data[0] == SEAL_FORMAT {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::BadRequest))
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
        let check =
            |padded: usize| check_sealed(&vec![SEAL_FORMAT; SEAL_OVERHEAD + padded], MAX_RECORD);
        for good in [256, 512, 65_536, 131_072, 196_608, 1 << 20] {
            assert_eq!(check(good), Ok(()), "{good}");
        }
        for bad in [0, 128, 255, 257, 768, 65_537, 100_000] {
            assert_eq!(check(bad), Err(ApiError(ErrorCode::BadRequest)), "{bad}");
        }
        assert_eq!(check(2 << 20), Err(ApiError(ErrorCode::TooLarge)));
        for text in ["a readable message".into(), "t".repeat(105 + 256)] {
            assert!(check_sealed(text.as_bytes(), MAX_RECORD).is_err());
        }
    }
}
