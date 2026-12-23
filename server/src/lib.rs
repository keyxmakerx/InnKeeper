//! The InnKeeper server. See `docs/architecture.md`.

pub mod admin;
pub mod answers;
pub mod auth;
pub mod backup;
pub mod config;
pub mod copies;
pub mod db;
pub mod error;
pub mod files;
pub mod input;
pub mod library;
pub mod listen;
pub mod locked;
pub mod logging;
pub mod mail;
pub mod records;
pub mod relay;
pub mod restart;
pub mod restore;
pub mod seal;
pub mod secret;
pub mod security;
pub mod shares;
mod storage;
pub mod together;
pub mod uploads;

use std::path::Path;

use axum::{
    Json, Router,
    extract::DefaultBodyLimit,
    http::HeaderValue,
    middleware,
    response::IntoResponse,
    routing::{any, get},
};
use inn_protocol::{ErrorCode, Health};
use sqlx::SqlitePool;
use tower_http::{
    catch_panic::CatchPanicLayer,
    services::{ServeDir, ServeFile},
};

use crate::{
    auth::Auth,
    config::Config,
    copies::Copies,
    error::ApiError,
    mail::Mail,
    relay::Relay,
    restart::Restart,
    restore::Restore,
    secret::ServerSecret,
    security::{ADMIN_POLICY, Site, app_policy},
    together::Rooms,
    uploads::Uploads,
};

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub secret: ServerSecret,
    pub auth: Auth,
    pub uploads: Uploads,
    pub relay: Relay,
    /// How many bytes each user may store.
    pub user_storage: u64,
    pub mail: Mail,
    /// Who is in which shared story right now.
    pub rooms: Rooms,
    pub restart: Restart,
    pub copies: Copies,
    pub restore: Restore,
}

/// The routers to serve: the app, and `/admin` if it has its own listener.
pub struct Routers {
    pub app: Router,
    pub admin: Option<Router>,
}

pub fn routers(config: &Config, state: AppState) -> Routers {
    let mut app = Router::new()
        .nest("/api", app_api(&state))
        .merge(pages(&config.web_dir.join("app"), ""));
    if config.admin_bind.is_some() {
        // The app's own page must not answer for /admin either.
        app = app
            .route("/admin", any(api_not_found))
            .route("/admin/", any(api_not_found))
            .route("/admin/{*rest}", any(api_not_found));
    }
    let app = finish(
        app,
        Some(&config.origin),
        &app_policy(&config.extra_ai_origins),
        &state,
    );
    let admin = finish(
        Router::new()
            .nest("/admin/api", admin::api(&state))
            .merge(pages(&config.web_dir.join("admin"), "/admin")),
        Some(&config.admin_origin),
        ADMIN_POLICY,
        &state,
    );

    if config.admin_bind.is_some() {
        Routers {
            app,
            admin: Some(admin),
        }
    } else {
        Routers {
            app: admin.merge(app),
            admin: None,
        }
    }
}

/// Routes below `/api`.
fn app_api(state: &AppState) -> Router<AppState> {
    Router::new()
        .route("/health", get(health))
        .nest("/auth", auth::api())
        .nest("/library", library::api())
        .nest("/relay", relay::api())
        .merge(records::api())
        .merge(shares::api())
        .nest("/together", together::api())
        // A route and not a fallback: the page route would win over a fallback.
        .route("/{*rest}", any(api_not_found))
        // Whoever takes more says so and reads it through `uploads`.
        .layer(DefaultBodyLimit::max(64 << 10))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth::sessions::identify,
        ))
}

/// Serves one built web app below `base`. Unknown addresses get its page, so
/// that links into the app work. Missing asset files stay 404.
fn pages<S: Clone + Send + Sync + 'static>(dir: &Path, base: &str) -> Router<S> {
    let page = ServeFile::new(dir.join("index.html"));
    // The image has a compressed copy beside each file: the model that finds old
    // messages by their meaning is 23 MB without. Nothing else is ever compressed.
    let assets = ServeDir::new(dir.join("assets")).precompressed_gzip();
    let router = Router::new()
        .nest_service(&format!("{base}/assets"), assets)
        .route_service(&format!("{base}/{{*path}}"), page.clone());
    if base.is_empty() {
        router.route_service("/", page)
    } else {
        router
            .route_service(base, page.clone())
            .route_service(&format!("{base}/"), page)
    }
}

fn finish<S: Clone + Send + Sync + 'static>(
    router: Router<S>,
    origin: Option<&str>,
    policy: &str,
    state: &S,
) -> Router {
    let site = Site {
        origin: origin.map(str::to_owned),
        policy: HeaderValue::from_str(policy).expect("origins are checked when loaded"),
    };
    router
        // Innermost, so a crash still gets the headers and a log line.
        .layer(CatchPanicLayer::custom(|_| {
            ApiError(ErrorCode::Internal).into_response()
        }))
        .layer(middleware::from_fn_with_state(site, security::protect))
        .layer(middleware::from_fn(logging::log_request))
        .with_state(state.clone())
}

pub(crate) async fn health() -> Json<Health> {
    Json(Health {
        version: env!("CARGO_PKG_VERSION").to_owned(),
    })
}

pub(crate) async fn api_not_found() -> ApiError {
    ApiError(ErrorCode::NotFound)
}
