//! A whole server on a temporary folder.

#![allow(clippy::disallowed_methods)]

pub mod comfy;
pub mod entries;
pub mod leaks;
pub mod passkey;
pub mod post;
pub mod routes;
pub mod service;

use std::{
    collections::BTreeMap,
    fs,
    net::SocketAddr,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use aes_gcm::{
    Aes256Gcm, KeyInit as _,
    aead::{Aead, Payload},
};
use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{HeaderMap, HeaderValue, Method, Request, header},
    middleware::map_request,
};
use base64::{Engine, prelude::BASE64_STANDARD};
use http_body_util::BodyExt;
use inn_protocol::{SEALED_FORMAT, SEALED_OVERHEAD, SETUP_HEADER, TERMS};
use inn_vault::{Part, Place, SIGNED_FORMAT, SealedRecord, TWICE_SEALED_LEN, pad};
use innkeeper_server::{
    AppState,
    auth::{
        Auth, admin, invites,
        setup::{self, Setup},
    },
    config::{Config, Network},
    copies::Copies,
    db,
    mail::Mail,
    relay::Relay,
    restart::Restart,
    restore::Restore,
    routers,
    secret::ServerSecret,
    together::Rooms,
    uploads::Uploads,
};
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

pub const ORIGIN: &str = "https://inn.example";
pub const ADMIN_ORIGIN: &str = "https://desk.example";

/// The vault of everyone from [`Inn::signed_in`]. A sealed blob names its vault
/// after the first byte, so one of only `0x21` belongs to this one.
pub const VAULT: Uuid = Uuid::from_bytes([0x21; 16]);

/// Small, so that a test can fill it.
pub const USER_STORAGE: u64 = 20 << 20;

pub struct Inn {
    pub app: Router,
    pub admin: Option<Router>,
    pub state: AppState,
    pub db: SqlitePool,
    pub dir: TempDir,
}

impl Inn {
    /// Signs up someone new and returns the app as their browser reaches it, with
    /// their real session on every request.
    pub async fn signed_in(&self) -> Router {
        let invite = invites::create(&self.db, "").await.unwrap().into_inner();
        let email = format!("{}@inn.example", Uuid::new_v4().simple());
        let mut browser = Browser::new(self);
        let mut body = sign_up_body(&invite, &email);
        for key in body["keys"].as_array_mut().unwrap() {
            key["vault"] = json!(VAULT);
        }
        let (status, _) = browser.post("/api/auth/sign-up", body).await;
        assert_eq!(status, 200);
        self.app_of(&browser)
    }

    /// The app with this browser's session on every request.
    pub fn app_of(&self, browser: &Browser) -> Router {
        let cookies = HeaderValue::from_str(&browser.cookies()).unwrap();
        self.app
            .clone()
            .layer(map_request(move |mut request: Request<Body>| {
                request
                    .headers_mut()
                    .insert(header::COOKIE, cookies.clone());
                async { request }
            }))
    }
}

pub async fn inn(separate_admin: bool) -> Inn {
    inn_in(tempfile::tempdir().unwrap(), separate_admin).await
}

/// The same with a database and a secret that may be in `data` already.
pub async fn inn_in(dir: TempDir, separate_admin: bool) -> Inn {
    let (state, config) = state_in(&dir, separate_admin).await;
    let routers = routers(&config, state.clone());
    Inn {
        app: routers.app,
        admin: routers.admin,
        db: state.db.clone(),
        state,
        dir,
    }
}

pub const SETUP_CODE: &str = "seven brass kettles";

/// A server that nobody has set up yet. `settings` may change what stands in the
/// compose file. Without that it names no address.
pub async fn new_inn(separate_admin: bool, settings: impl FnOnce(&mut Config)) -> Inn {
    let dir = tempfile::tempdir().unwrap();
    let (state, mut config) = state_in(&dir, separate_admin).await;
    config.origin_set = false;
    config.origin = "http://localhost:8080".into();
    config.admin_origin = config.origin.clone();
    config.setup_code = Some(SETUP_CODE.to_owned().into());
    settings(&mut config);
    let routers = setup::routers(Setup::new(state.clone(), config).unwrap());
    Inn {
        app: routers.app,
        admin: routers.admin,
        db: state.db.clone(),
        state,
        dir,
    }
}

async fn state_in(dir: &TempDir, separate_admin: bool) -> (AppState, Config) {
    let web_dir = dir.path().join("web");
    for (name, page) in [("app", "the app page"), ("admin", "the admin page")] {
        let assets = web_dir.join(name).join("assets");
        fs::create_dir_all(&assets).unwrap();
        fs::write(web_dir.join(name).join("index.html"), page).unwrap();
        fs::write(assets.join("main-1a2b.js"), name).unwrap();
        fs::write(assets.join("main-1a2b.js.gz"), "smaller").unwrap();
    }
    let data_dir = dir.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();

    let config = Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        admin_bind: separate_admin.then(|| "127.0.0.1:0".parse().unwrap()),
        origin: ORIGIN.into(),
        origin_set: true,
        setup_code: None,
        admin_code: None,
        admin_origin: ADMIN_ORIGIN.into(),
        extra_ai_origins: vec!["https://llm.example".into()],
        trusted_proxy: vec![Network::parse("172.16.0.0/12").unwrap()],
        secret_file: data_dir.join("server.secret"),
        backup_dir: dir.path().join("backups"),
        data_dir: data_dir.clone(),
        user_storage: USER_STORAGE,
        web_dir,
    };
    let secret = ServerSecret::load_or_create(&config.secret_file).unwrap();
    let state = AppState {
        db: db::open(&data_dir).await.unwrap(),
        auth: Auth::new(&config, &secret),
        mail: Mail::new(&config, &secret),
        copies: Copies::new(&config, &secret),
        restore: Restore::new(&config),
        uploads: Uploads::default(),
        secret,
        relay: Relay::new().unwrap(),
        user_storage: config.user_storage,
        rooms: Rooms::default(),
        restart: Restart::default(),
    };
    (state, config)
}

/// Someone who signed up, with the cookie their browser sends.
pub struct User {
    pub id: Uuid,
    pub cookie: String,
}

/// Signs up someone new.
pub async fn user(inn: &Inn) -> User {
    let invite = invites::create(&inn.db, "").await.unwrap();
    let email = format!("{}@inn.example", Uuid::new_v4());
    let mut browser = Browser::new(inn);
    let body = sign_up_body(invite.expose(), &email);
    let (status, account) = browser.post("/api/auth/sign-up", body).await;
    assert_eq!(status, 200);
    User {
        id: account["account"]["user"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap(),
        cookie: browser.cookies(),
    }
}

/// Stands in for sealed data. Only the length, the first byte and the vault
/// after it matter to the server.
pub fn sealed_in(vault: Uuid, padded: usize, fill: u8) -> Vec<u8> {
    let mut blob = vec![fill; SEALED_OVERHEAD + padded];
    blob[0] = SEALED_FORMAT;
    blob[1..17].copy_from_slice(vault.as_bytes());
    blob
}

/// Base64 of `length` bytes that all equal `fill`.
pub fn blob(fill: u8, length: usize) -> String {
    BASE64_STANDARD.encode(vec![fill; length])
}

pub fn key(kind: &str, vault: Uuid, fill: u8) -> Value {
    json!({ "id": Uuid::new_v4(), "vault": vault, "kind": kind, "blob": blob(fill, 95) })
}

/// Both boxes ticked, for the terms as they are now.
pub fn agreement() -> Value {
    json!({ "adult": true, "terms": TERMS })
}

/// A complete sign-up. The sign-in half is `blob(1, 32)`, and what shows the
/// vault's key is `blob(9, 32)`.
pub fn sign_up_body(invite: &str, email: &str) -> Value {
    let vault = Uuid::new_v4();
    json!({
        "invite": invite,
        "email": email,
        "agreement": agreement(),
        "password": { "kdf": 1, "salt": blob(7, 16), "proof": blob(1, 32) },
        "keys": [key("password", vault, 2), key("recovery", vault, 3)],
        "vault_proof": blob(9, 32),
        "trust_device": false,
    })
}

/// Calls the API the way a browser does, keeping its cookies.
#[derive(Clone)]
pub struct Browser {
    router: Router,
    pub origin: &'static str,
    /// Shows that this page knew the setup code.
    pub setup: Option<String>,
    /// The visitor's address as the proxy reports it. None: not known.
    pub address: Option<String>,
    /// What it says it is.
    pub claims: Option<&'static str>,
    /// Whether to mark requests as made by the page itself.
    pub background: bool,
    pub cookies: BTreeMap<String, String>,
    pub last_headers: HeaderMap,
}

impl Browser {
    pub fn new(inn: &Inn) -> Self {
        Self {
            router: inn.app.clone(),
            origin: ORIGIN,
            setup: None,
            address: None,
            claims: None,
            background: false,
            cookies: BTreeMap::new(),
            last_headers: HeaderMap::new(),
        }
    }

    /// A browser on the admin page, with no cookies of its own yet.
    pub fn admin(inn: &Inn) -> Self {
        Self {
            router: inn.admin.as_ref().unwrap_or(&inn.app).clone(),
            origin: ADMIN_ORIGIN,
            ..Self::new(inn)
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

    /// The cookies as one header.
    pub fn cookies(&self) -> String {
        let pairs: Vec<_> = self
            .cookies
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect();
        pairs.join("; ")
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
        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::ORIGIN, self.origin)
            .header(header::COOKIE, self.cookies())
            .body(Body::from(body))
            .unwrap();
        if let Some(token) = &self.setup {
            let token = HeaderValue::from_str(token).unwrap();
            request.headers_mut().insert(SETUP_HEADER, token);
        }
        if let Some(address) = &self.address {
            let proxy = SocketAddr::from(([172, 18, 0, 1], 443));
            request.extensions_mut().insert(ConnectInfo(proxy));
            let value = address.parse().unwrap();
            request.headers_mut().insert("x-forwarded-for", value);
        }
        if let Some(claims) = self.claims {
            let claims = HeaderValue::from_static(claims);
            request.headers_mut().insert(header::USER_AGENT, claims);
        }
        if self.background {
            let one = HeaderValue::from_static("1");
            request.headers_mut().insert("x-innkeeper-background", one);
        }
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

pub const ADMIN_PASSWORD: &str = "a lantern in the window";

/// The code an authenticator app shows for a base32 secret, `later` seconds
/// after the first code asked for with that secret. Going by the first code and
/// not by the clock keeps "used" and "next" apart when a 30 second step passes
/// in the middle of a test. The server's leeway covers that step.
pub fn totp(secret: &str, later: u64) -> String {
    static FIRST: Mutex<BTreeMap<String, u64>> = Mutex::new(BTreeMap::new());
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let mut first = FIRST.lock().unwrap();
    let first = *first.entry(secret.into()).or_insert(now.as_secs());
    totp_rs::Builder::new()
        .with_secret(totp_rs::Secret::try_from_base32(secret).unwrap())
        .build()
        .unwrap()
        .generate(first + later)
        .to_string()
}

/// Goes through the setup of a new server. Returns the status of the last step
/// and the authenticator secret.
pub async fn set_up_server(page: &mut Browser, code: &str, email: &str) -> (u16, String) {
    let begin = json!({ "code": code });
    let (status, begun) = page.post("/admin/api/setup/begin", begin).await;
    assert_eq!(status, 200);
    page.setup = Some(begun["token"].as_str().unwrap().into());
    let start = "/admin/api/setup/account/start";
    let (_, started) = page.post(start, json!({})).await;
    let secret = started["secret"].as_str().unwrap().to_owned();
    let body = json!({
        "email": email, "password": ADMIN_PASSWORD, "totp": totp(&secret, 0),
        "agreement": agreement(),
    });
    let (status, _) = page.post("/admin/api/setup/account/finish", body).await;
    (status, secret)
}

/// Makes an admin with a link from `admin-code`. Returns the status and the
/// authenticator secret.
pub async fn set_up_admin(inn: &Inn, desk: &mut Browser, email: &str) -> (u16, String) {
    let code = admin::new_setup_code(&inn.state).await.unwrap();
    let start = json!({ "code": code.expose() });
    let (_, start) = desk.post("/admin/api/auth/setup/start", start).await;
    let secret = start["secret"].as_str().unwrap().to_owned();
    let body = json!({
        "code": code.expose(), "email": email, "password": ADMIN_PASSWORD,
        "totp": totp(&secret, 0), "agreement": agreement(),
    });
    let (status, _) = desk.post("/admin/api/auth/setup/finish", body).await;
    (status, secret)
}

/// Locks something as the browser does, with a key of its own.
pub fn lock(key: &[u8; 32], place: &Place, content: &[u8]) -> Vec<u8> {
    let nonce = [9; 12];
    let payload = Payload {
        msg: &pad(content).unwrap(),
        aad: &place.binding(Part::Body),
    };
    let body = Aes256Gcm::new(key.into()).encrypt(&nonce.into(), payload);
    SealedRecord {
        vault: place.vault,
        key_nonce: [1; 12],
        outer_nonce: [2; 12],
        sealed_key: [3; TWICE_SEALED_LEN],
        body_nonce: nonce,
        sealed_body: &body.unwrap(),
    }
    .to_bytes()
}

/// A message as its author signs it. Nobody but the browsers can check that.
pub fn signed(author: Uuid, what: u8, content: &str) -> Vec<u8> {
    let head = [&[SIGNED_FORMAT, 1][..], &[5; 64], &[what]].concat();
    [&head, &author.as_bytes()[..], &[6; 56], content.as_bytes()].concat()
}
