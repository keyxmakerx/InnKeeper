//! A whole server on a temporary folder.

pub mod leaks;
pub mod routes;

use std::{collections::BTreeMap, fs};

use axum::{
    Router,
    body::Body,
    http::{HeaderMap, Method, Request, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use http_body_util::BodyExt;
use innkeeper_server::{
    AppState, auth::Auth, config::Config, db, routers, secret::ServerSecret, uploads::Uploads,
};
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

pub const ORIGIN: &str = "https://inn.example";
pub const ADMIN_ORIGIN: &str = "https://desk.example";

pub struct Inn {
    pub app: Router,
    pub admin: Option<Router>,
    pub db: SqlitePool,
    pub dir: TempDir,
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
    let secret = ServerSecret::load_or_create(&config.secret_file).unwrap();
    let state = AppState {
        db: db::open(&data_dir).await.unwrap(),
        auth: Auth::new(&config, &secret),
        uploads: Uploads::default(),
        secret,
    };
    let db = state.db.clone();
    let routers = routers(&config, state);
    Inn {
        app: routers.app,
        admin: routers.admin,
        db,
        dir,
    }
}

/// Base64 of `length` bytes that all equal `fill`.
pub fn blob(fill: u8, length: usize) -> String {
    BASE64_STANDARD.encode(vec![fill; length])
}

pub fn key(kind: &str, vault: Uuid, fill: u8) -> Value {
    json!({ "id": Uuid::new_v4(), "vault": vault, "kind": kind, "blob": blob(fill, 95) })
}

/// A complete sign-up. The sign-in half is `blob(1, 32)`.
pub fn sign_up_body(invite: &str, email: &str) -> Value {
    let vault = Uuid::new_v4();
    json!({
        "invite": invite,
        "email": email,
        "adult": true,
        "password": { "kdf": 1, "salt": blob(7, 16), "proof": blob(1, 32) },
        "keys": [key("password", vault, 2), key("recovery", vault, 3)],
        "trust_device": false,
    })
}

/// Calls the API the way a browser does, keeping its cookies.
#[derive(Clone)]
pub struct Browser {
    router: Router,
    pub cookies: BTreeMap<String, String>,
    pub last_headers: HeaderMap,
}

impl Browser {
    pub fn new(inn: &Inn) -> Self {
        Self {
            router: inn.app.clone(),
            cookies: BTreeMap::new(),
            last_headers: HeaderMap::new(),
        }
    }

    pub async fn get(&mut self, path: &str) -> (u16, Value) {
        self.send(Method::GET, path, None).await
    }

    pub async fn post(&mut self, path: &str, body: Value) -> (u16, Value) {
        self.send(Method::POST, path, Some(body)).await
    }

    pub async fn put(&mut self, path: &str, body: Value) -> (u16, Value) {
        self.send(Method::PUT, path, Some(body)).await
    }

    async fn send(&mut self, method: Method, path: &str, body: Option<Value>) -> (u16, Value) {
        let body = body.map_or_else(Vec::new, |body| body.to_string().into_bytes());
        let (status, bytes) = self.send_bytes(method, path, body).await;
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    pub async fn send_bytes(
        &mut self,
        method: Method,
        path: &str,
        body: Vec<u8>,
    ) -> (u16, Vec<u8>) {
        let cookies: Vec<_> = self
            .cookies
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect();
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::ORIGIN, ORIGIN)
            .header(header::COOKIE, cookies.join("; "))
            .body(Body::from(body))
            .unwrap();
        let response = self.router.clone().oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        self.last_headers = response.headers().clone();
        for cookie in self.last_headers.get_all(header::SET_COOKIE) {
            let pair = cookie.to_str().unwrap().split(';').next().unwrap();
            let (name, value) = pair.split_once('=').unwrap();
            if value.is_empty() {
                self.cookies.remove(name);
            } else {
                self.cookies.insert(name.into(), value.into());
            }
        }
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (status, bytes.to_vec())
    }
}
