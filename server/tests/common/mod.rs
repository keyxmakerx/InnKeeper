//! A whole server on a temporary folder.

pub mod leaks;
pub mod routes;
pub mod service;

use std::fs;

use axum::Router;
use innkeeper_server::{
    AppState, auth::CurrentUser, config::Config, db, relay::Relay, routers, secret::ServerSecret,
};
use tempfile::TempDir;
use uuid::Uuid;

pub const ORIGIN: &str = "https://inn.example";
pub const ADMIN_ORIGIN: &str = "https://desk.example";

pub struct Inn {
    pub app: Router,
    pub admin: Option<Router>,
    pub dir: TempDir,
    pub state: AppState,
}

pub async fn inn(separate_admin: bool) -> Inn {
    let dir = tempfile::tempdir().unwrap();
    let web_dir = dir.path().join("web");
    for (name, page) in [("app", "the app page"), ("admin", "the admin page")] {
        let assets = web_dir.join(name).join("assets");
        fs::create_dir_all(&assets).unwrap();
        fs::write(web_dir.join(name).join("index.html"), page).unwrap();
        fs::write(assets.join("main-1a2b.js"), name).unwrap();
    }
    let data_dir = dir.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();

    let config = Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        admin_bind: separate_admin.then(|| "127.0.0.1:0".parse().unwrap()),
        origin: ORIGIN.into(),
        admin_origin: ADMIN_ORIGIN.into(),
        extra_ai_origins: vec!["https://llm.example".into()],
        secret_file: data_dir.join("server.secret"),
        data_dir: data_dir.clone(),
        web_dir,
    };
    let state = AppState {
        db: db::open(&data_dir).await.unwrap(),
        secret: ServerSecret::load_or_create(&config.secret_file).unwrap(),
        relay: Relay::new().unwrap(),
    };
    let routers = routers(&config, state.clone());
    Inn {
        app: routers.app,
        admin: routers.admin,
        dir,
        state,
    }
}

/// Adds a user to the database.
pub async fn user(inn: &Inn) -> CurrentUser {
    let user = CurrentUser { id: Uuid::new_v4() };
    sqlx::query("INSERT INTO users (id, created_at) VALUES (?, 0)")
        .bind(user.id)
        .execute(&inn.state.db)
        .await
        .unwrap();
    user
}
