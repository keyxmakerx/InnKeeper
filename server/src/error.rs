use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use inn_protocol::{ErrorBody, ErrorCode};

/// What every handler returns on failure: a fixed code and nothing else.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ApiError(pub ErrorCode);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self.0 {
            ErrorCode::BadRequest => StatusCode::BAD_REQUEST,
            ErrorCode::Unauthorized => StatusCode::UNAUTHORIZED,
            ErrorCode::Forbidden
            | ErrorCode::ConfirmNeeded
            | ErrorCode::VaultUnproven
            | ErrorCode::TermsNeeded => StatusCode::FORBIDDEN,
            ErrorCode::NotFound => StatusCode::NOT_FOUND,
            ErrorCode::Conflict | ErrorCode::StoryClosed => StatusCode::CONFLICT,
            ErrorCode::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            ErrorCode::StorageFull => StatusCode::INSUFFICIENT_STORAGE,
            ErrorCode::RateLimited | ErrorCode::AllowanceSpent => StatusCode::TOO_MANY_REQUESTS,
            ErrorCode::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(ErrorBody { code: self.0 })).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        // Database errors can quote the values involved, so only the kind of
        // failure is logged.
        let kind = match &error {
            sqlx::Error::Database(e) => e.code().map(|c| c.into_owned()),
            sqlx::Error::PoolTimedOut => Some("pool timed out".into()),
            sqlx::Error::Io(_) => Some("io".into()),
            _ => None,
        };
        tracing::error!(kind = kind.as_deref().unwrap_or("other"), "database error");
        Self(ErrorCode::Internal)
    }
}
