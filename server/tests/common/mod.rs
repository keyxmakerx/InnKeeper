//! A whole server on a temporary folder.

pub mod leaks;
pub mod routes;

use std::fs;

use axum::{Extension, Router};
use innkeeper_server::{
    AppState, auth::CurrentUser, config::Config, db, routers, secret::ServerSecret,
};
use sqlx::SqlitePool;
use tempfile::TempDir;
use uuid::Uuid;

pub const ORIGIN: &str = "https://inn.example";
pub const ADMIN_ORIGIN: &str = "https://desk.example";

/// Small, so that a test can fill it.
pub const USER_STORAGE: u64 = 20 << 20;

pub struct Inn {
    pub app: Router,
    pub admin: Option<Router>,
    pub dir: TempDir,
    pub db: SqlitePool,
}

impl Inn {
    /// Adds a user and returns the app as that user sees it once signed in.
    pub async fn signed_in(&self) -> Router {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO users (id, created_at) VALUES (?1, 0)")
            .bind(id)
            .execute(&self.db)
            .await
            .unwrap();
        self.app.clone().layer(Extension(CurrentUser { id }))
    }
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
        user_storage: USER_STORAGE,
        web_dir,
    };
    let state = AppState {
        db: db::open(&data_dir).await.unwrap(),
        secret: ServerSecret::load_or_create(&config.secret_file).unwrap(),
        user_storage: config.user_storage,
    };
    let db = state.db.clone();
    let routers = routers(&config, state);
    Inn {
        app: routers.app,
        admin: routers.admin,
        dir,
        db,
    }
}
