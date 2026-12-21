//! Request logging that cannot carry content.
//!
//! One line per request: method, route template, status, time taken and a
//! random id. The filled-in path, query, headers and bodies are never read
//! here. Do not add a general tracing layer from another crate: most log the
//! full address by default.

use std::{panic, time::Instant};

use axum::{
    extract::{MatchedPath, Request},
    http::{HeaderValue, Method},
    middleware::Next,
    response::Response,
};
use uuid::Uuid;

/// Reports a crash by place only. Rust's own report prints the crash message
/// straight to the container's output, and a message can hold whatever the code
/// was working on.
pub fn install_panic_hook() {
    panic::set_hook(Box::new(|info| {
        let (file, line) = info
            .location()
            .map_or(("unknown", 0), |place| (place.file(), place.line()));
        tracing::error!(file, line, "crashed");
    }));
}

pub async fn log_request(request: Request, next: Next) -> Response {
    let started = Instant::now();
    // A client can invent any method name, so unknown ones are not repeated.
    let method = match *request.method() {
        Method::GET => "GET",
        Method::HEAD => "HEAD",
        Method::POST => "POST",
        Method::PUT => "PUT",
        Method::PATCH => "PATCH",
        Method::DELETE => "DELETE",
        Method::OPTIONS => "OPTIONS",
        _ => "other",
    };
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map_or("(page or unknown)", MatchedPath::as_str)
        .to_owned();
    let id = Uuid::new_v4().to_string();

    let mut response = next.run(request).await;

    tracing::info!(
        method,
        route,
        status = response.status().as_u16(),
        ms = started.elapsed().as_millis() as u64,
        id,
        "request"
    );
    // Lets a user quote an id to the admin without revealing anything else.
    if let Ok(value) = HeaderValue::from_str(&id) {
        response.headers_mut().insert("x-request-id", value);
    }
    response
}
