//! Sign-in and sessions.
//!
//! The accounts work fills this in. What is fixed now is how every other part
//! learns who is asking: a handler takes [`CurrentUser`] as an argument. The
//! session layer puts it on the request, and without it the answer is 401.

use axum::{extract::FromRequestParts, http::request::Parts};
use inn_protocol::ErrorCode;
use uuid::Uuid;

use crate::error::ApiError;

/// The signed-in user. Never an admin: admin sessions are a separate type and
/// have no access to anything that takes a `CurrentUser`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CurrentUser {
    pub id: Uuid,
}

impl<S: Sync> FromRequestParts<S> for CurrentUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        parts
            .extensions
            .get::<Self>()
            .copied()
            .ok_or(ApiError(ErrorCode::Unauthorized))
    }
}
