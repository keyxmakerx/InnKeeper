//! A pretend AI service on this computer.

use std::sync::{Arc, Mutex};

use axum::{
    Router,
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, Request, Response, Uri, header},
};
use inn_protocol::{OfferedModel, ProviderKind};
use innkeeper_server::relay::services::{self, ModelSettings, ServiceSettings};
use serde_json::json;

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
        context_tokens: Some(8192),
        explicit_allowed: true,
        tools: true,
        enabled: true,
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
    let id = services::add_model(&mut change, id, model("small"))
        .await
        .unwrap();
    let models = services::offered(db, secret).await.unwrap();
    models.into_iter().find(|model| model.id == id).unwrap()
}

pub fn chat_body(model: &OfferedModel, text: &str) -> String {
    let messages = json!([{ "role": "user", "content": text }]);
    json!({ "model": model.id, "reader": model.reader, "messages": messages }).to_string()
}

pub fn request(user: &User, body: String) -> Request<Body> {
    Request::post("/api/relay/chat")
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, &user.cookie)
        .body(Body::from(body))
        .unwrap()
}
