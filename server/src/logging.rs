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
use tracing_subscriber::{
    filter::filter_fn, fmt::MakeWriter, layer::SubscriberExt, util::SubscriberInitExt,
};
use uuid::Uuid;

/// The only place that hands out the container's output.
#[allow(clippy::disallowed_methods)]
pub fn start_on_stdout() {
    start(std::io::stdout);
}

/// Starts the log. It takes entries of this server at INFO and above and
/// nothing from any library, at any level: a library can print the very values
/// it was given when it cannot read them.
pub fn start<W>(writer: W)
where
    W: for<'a> MakeWriter<'a> + Send + Sync + 'static,
{
    tracing_subscriber::fmt()
        .with_writer(writer)
        .with_ansi(false)
        .finish()
        .with(filter_fn(move |entry| {
            // The program and its library.
            let from = entry.target().split("::").next();
            let ours = matches!(from, Some("innkeeper" | "innkeeper_server"));
            ours && *entry.level() <= tracing::Level::INFO
        }))
        .init();
}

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
    // Docker asks every 30 seconds, which would push all else out of sight.
    let by_docker =
        route.ends_with("/health") && request.headers().contains_key("x-innkeeper-background");

    let mut response = next.run(request).await;

    if !(by_docker && response.status().is_success()) {
        tracing::info!(
            method,
            route,
            status = response.status().as_u16(),
            ms = started.elapsed().as_millis() as u64,
            id,
            "request"
        );
    }
    // Lets a user quote an id to the admin without revealing anything else.
    if let Ok(value) = HeaderValue::from_str(&id) {
        response.headers_mut().insert("x-request-id", value);
    }
    response
}
