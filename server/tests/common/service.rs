//! A pretend AI service on this computer.

use std::sync::{Arc, Mutex};

use axum::{
    Router,
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, Request, Response, Uri, header},
};
use inn_protocol::{ModelPurpose, OfferedModel, ProviderKind};
use innkeeper_server::{
    error::ApiError,
    relay::{
        services::{self, ModelSettings, Purpose, ServiceSettings},
        usage,
    },
};
use serde_json::json;
use uuid::Uuid;

use super::{Inn, ORIGIN, User};

pub type Received = (Uri, HeaderMap, String);

#[derive(Clone)]
pub struct Fake {
    /// Such as `http://127.0.0.1:4000`.
    pub address: String,
    received: Arc<Mutex<Vec<Received>>>,
    answer: (u16, String),
}

impl Fake {
    pub fn received(&self) -> Vec<Received> {
        self.received.lock().unwrap().clone()
    }

    pub fn last_body(&self) -> String {
        self.received().pop().expect("nothing was sent").2
    }
}

/// Listens on a free port and serves `router`.
pub async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    address
}

/// Answers everything the same way, and keeps what it was sent. A status of
/// 3xx takes `body` as the address to go to.
pub async fn start(status: u16, body: String) -> Fake {
    let mut fake = Fake {
        address: String::new(),
        received: Arc::default(),
        answer: (status, body),
    };
    let router = Router::new().fallback(answer).with_state(fake.clone());
    fake.address = serve(router).await;
    fake
}

async fn answer(
    State(fake): State<Fake>,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response<Body> {
    let body = String::from_utf8(body.to_vec()).unwrap();
    fake.received.lock().unwrap().push((uri, headers, body));
    let (status, body) = fake.answer;
    let response = Response::builder().status(status);
    if (300..400).contains(&status) {
        let response = response.header(header::LOCATION, body);
        return response.body(Body::empty()).unwrap();
    }
    response.body(Body::from(body)).unwrap()
}

pub fn model(name: &str) -> ModelSettings {
    ModelSettings {
        model: name.into(),
        name: format!("The {name}"),
        purpose: Purpose(ModelPurpose::Chat),
        context_tokens: Some(8192),
        explicit_allowed: true,
        tools: true,
        enabled: true,
        picture_setup: None,
    }
}

pub fn settings(kind: ProviderKind, base_url: &str) -> ServiceSettings {
    ServiceSettings {
        name: "Home server".into(),
        kind,
        base_url: base_url.into(),
    }
}

pub async fn offer(inn: &Inn, fake: &Fake, key: &str) -> OfferedModel {
    offer_at(inn, ProviderKind::OpenaiCompatible, &fake.address, key).await
}

/// Adds a service with one model, and returns the model as users see it.
pub async fn offer_at(inn: &Inn, kind: ProviderKind, address: &str, key: &str) -> OfferedModel {
    let (db, secret) = (&inn.state.db, &inn.state.secret);
    let key = Some(key.to_owned().into());
    let mut change = db.acquire().await.unwrap();
    let id = services::add(&mut change, secret, settings(kind, address), key)
        .await
        .unwrap();
    drop(change);
    offer_model(inn, id, model("small")).await
}

/// The small AI that directs a scene.
pub async fn offer_decider(inn: &Inn, kind: ProviderKind, address: &str) -> OfferedModel {
    offer_for(inn, ModelPurpose::Decisions, kind, address).await
}

/// Adds a service without a key, with one model for this.
pub async fn offer_for(
    inn: &Inn,
    purpose: ModelPurpose,
    kind: ProviderKind,
    address: &str,
) -> OfferedModel {
    let id = add_for(inn, purpose, kind, address).await.unwrap();
    offered(inn, id).await
}

/// The same, and gives the id of the model or why it was refused.
pub async fn add_for(
    inn: &Inn,
    purpose: ModelPurpose,
    kind: ProviderKind,
    address: &str,
) -> Result<Uuid, ApiError> {
    let (db, secret) = (&inn.state.db, &inn.state.secret);
    let mut change = db.acquire().await.unwrap();
    let id = services::add(&mut change, secret, settings(kind, address), None).await?;
    let purpose = Purpose(purpose);
    let model = ModelSettings {
        purpose,
        ..model("tiny")
    };
    services::add_model(&mut change, id, model).await
}

async fn offer_model(inn: &Inn, service: Uuid, model: ModelSettings) -> OfferedModel {
    let mut change = inn.state.db.acquire().await.unwrap();
    let id = services::add_model(&mut change, service, model)
        .await
        .unwrap();
    drop(change);
    offered(inn, id).await
}

async fn offered(inn: &Inn, id: Uuid) -> OfferedModel {
    let (db, secret) = (&inn.state.db, &inn.state.secret);
    let models = services::offered(db, secret).await.unwrap();
    models.into_iter().find(|model| model.id == id).unwrap()
}

pub fn chat_body(model: &OfferedModel, text: &str) -> String {
    let messages = json!([{ "role": "user", "content": text }]);
    json!({ "model": model.id, "reader": model.reader, "messages": messages }).to_string()
}

/// Asks who is next and whether the scene has ended.
pub fn decide_body(model: &OfferedModel, text: &str) -> String {
    json!({
        "model": model.id, "reader": model.reader, "state": text,
        "questions": [
            { "ask": format!("Who is next? {text}"), "options": [
                { "name": format!("Wren {text}"), "about": text }, { "name": "Ash" },
            ] },
            { "ask": "Has the scene ended?" },
        ],
    })
    .to_string()
}

pub fn picture_body(model: &OfferedModel, text: &str) -> String {
    let picture = json!({ "description": text, "unwanted": text, "shape": "wide" });
    json!({ "model": model.id, "reader": model.reader, "picture": picture }).to_string()
}

pub fn speak_body(model: &OfferedModel, text: &str) -> String {
    let utterance = json!({ "text": text, "voice": text, "speed": 1 });
    json!({ "model": model.id, "reader": model.reader, "utterance": utterance }).to_string()
}

pub fn request(user: &User, body: String) -> Request<Body> {
    request_to("/api/relay/chat", user, body)
}

pub fn request_to(path: &str, user: &User, body: String) -> Request<Body> {
    Request::post(path)
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, &user.cookie)
        .body(Body::from(body))
        .unwrap()
}

/// Gives everybody a daily limit that no test reaches. Without one, nothing says
/// who used how much.
pub async fn count_everyone(inn: &Inn) {
    let mut db = inn.state.db.acquire().await.unwrap();
    usage::set_allowance(&mut db, None, Some(u32::MAX))
        .await
        .unwrap();
    usage::set_picture_allowance(&mut db, None, Some(u32::MAX))
        .await
        .unwrap();
}
