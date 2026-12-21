//! Everything under `/admin`. Admin handlers never take a `CurrentUser`.

use axum::{
    Router,
    routing::{any, get},
};

use crate::{AppState, api_not_found, health};

/// Routes below `/admin/api`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/health", get(health))
        .route("/{*rest}", any(api_not_found))
}
