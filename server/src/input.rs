//! Reading request bodies without repeating them.

use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{FromRequest, Request},
    http::StatusCode,
    response::IntoResponse,
};
use base64::{Engine, prelude::BASE64_STANDARD};
use inn_protocol::ErrorCode;
use serde::de::DeserializeOwned;
use tokio::time::timeout;

use crate::error::ApiError;

/// How long a small body may take. Large ones have limits in [`crate::uploads`].
const READ: Duration = Duration::from_secs(30);

/// A JSON body. Use this and not `axum::Json`, whose error answers and trace
/// logs quote the input.
#[derive(Debug)]
pub struct Input<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for Input<T> {
    type Rejection = ApiError;

    async fn from_request(request: Request, state: &S) -> Result<Self, ApiError> {
        let bytes = timeout(READ, Bytes::from_request(request, state))
            .await
            .map_err(|_| ApiError(ErrorCode::BadRequest))?
            .map_err(|error| match error.into_response().status() {
                StatusCode::PAYLOAD_TOO_LARGE => ApiError(ErrorCode::TooLarge),
                _ => ApiError(ErrorCode::BadRequest),
            })?;
        serde_json::from_slice(&bytes)
            .map(Self)
            .map_err(|_| ApiError(ErrorCode::BadRequest))
    }
}

/// Decodes base64 that must hold exactly `N` bytes.
pub fn fixed_bytes<const N: usize>(text: &str) -> Result<[u8; N], ApiError> {
    BASE64_STANDARD
        .decode(text)
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// Decodes base64 that must hold between 1 and `max` bytes.
pub fn some_bytes(text: &str, max: usize) -> Result<Vec<u8>, ApiError> {
    match BASE64_STANDARD.decode(text) {
        Ok(bytes) if bytes.len() > max => Err(ApiError(ErrorCode::TooLarge)),
        Ok(bytes) if !bytes.is_empty() => Ok(bytes),
        _ => Err(ApiError(ErrorCode::BadRequest)),
    }
}

pub fn to_base64(bytes: &[u8]) -> String {
    BASE64_STANDARD.encode(bytes)
}
