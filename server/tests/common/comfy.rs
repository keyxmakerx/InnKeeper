//! A pretend ComfyUI, with the lists the real one keeps.

use std::{
    collections::{BTreeSet, HashMap},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{
        Query, State,
        ws::{Message, WebSocketUpgrade},
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use inn_protocol::{ModelPurpose, OfferedModel, PictureSetup, ProviderKind};
use innkeeper_server::relay::services::{self, ModelSettings, Purpose};
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

use super::{Inn, service};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mood {
    Works,
    /// Breaks in the middle, and quotes its input.
    Breaks,
    /// Runs until it is stopped.
    Hangs,
    /// Has somebody else's job first.
    Busy,
    /// Has begun when it is told to stop, and first ends a step of three seconds.
    Late,
    /// Runs, takes as long to stop, and does not answer before that.
    Unanswered,
    /// Loads a model, and stops only after 70 seconds.
    Loading,
    /// A version that stops other people's jobs.
    Old,
    /// Gives a job another id, whatever version it claims to be.
    Renames,
    Refuses,
}

#[derive(Clone)]
pub struct Comfy {
    pub address: String,
    mood: Mood,
    picture: Vec<u8>,
    lists: Arc<Mutex<Lists>>,
}

#[derive(Default)]
struct Lists {
    sockets: HashMap<String, UnboundedSender<Message>>,
    /// Every job there has been, with its socket.
    jobs: Vec<(String, String)>,
    bodies: Vec<Value>,
    waiting: BTreeSet<String>,
    running: BTreeSet<String>,
    history: BTreeSet<String>,
    /// Requests that named no job of ours.
    careless: usize,
}

impl Comfy {
    pub fn bodies(&self) -> Vec<Value> {
        self.lists.lock().unwrap().bodies.clone()
    }

    /// Whether no list holds a job, and nobody else's was touched.
    pub fn is_clean(&self) -> bool {
        let lists = self.lists.lock().unwrap();
        lists.waiting.is_empty()
            && lists.running.is_empty()
            && lists.history.is_empty()
            && lists.careless == 0
    }
}

pub async fn start(mood: Mood, picture: &[u8]) -> Comfy {
    let mut comfy = Comfy {
        address: String::new(),
        mood,
        picture: picture.to_vec(),
        lists: Arc::default(),
    };
    let router = Router::new()
        .route("/ws", get(socket))
        .route("/api/system_stats", get(version))
        .route("/api/prompt", post(prompt))
        .route("/api/queue", post(queue))
        .route("/api/interrupt", post(interrupt))
        .route("/api/history", post(history))
        .with_state(comfy.clone());
    comfy.address = service::serve(router).await;
    comfy
}

async fn socket(
    State(comfy): State<Comfy>,
    Query(query): Query<HashMap<String, String>>,
    upgrade: WebSocketUpgrade,
) -> Response {
    let (sender, mut messages) = unbounded_channel();
    sender
        .send(text("status", json!({ "status": {}, "sid": "x" })))
        .unwrap();
    let client = query["clientId"].clone();
    comfy.lists.lock().unwrap().sockets.insert(client, sender);
    upgrade.on_upgrade(async move |mut socket| {
        while let Some(message) = messages.recv().await {
            if socket.send(message).await.is_err() {
                break;
            }
        }
    })
}

fn text(kind: &str, data: Value) -> Message {
    Message::Text(json!({ "type": kind, "data": data }).to_string().into())
}

async fn version(State(comfy): State<Comfy>) -> Json<Value> {
    let old = comfy.mood == Mood::Old;
    let version = if old { "0.3.56" } else { "0.3.57" };
    Json(json!({ "system": { "comfyui_version": version } }))
}

async fn prompt(State(comfy): State<Comfy>, Json(body): Json<Value>) -> Response {
    let answer = begin(&comfy, &body);
    if comfy.mood == Mood::Unanswered {
        std::future::pending::<()>().await;
    }
    answer
}

fn begin(comfy: &Comfy, body: &Value) -> Response {
    let mut id = body["prompt_id"].as_str().unwrap().to_owned();
    if comfy.mood == Mood::Renames {
        id = uuid::Uuid::new_v4().to_string();
    }
    let answer = Json(json!({ "prompt_id": id }));
    let client = body["client_id"].as_str().unwrap().to_owned();
    let output = body["prompt"].as_object().unwrap().iter();
    let output = output
        .filter(|(_, node)| node["class_type"] == "SaveImageWebsocket")
        .map(|(id, _)| id.clone())
        .next()
        .unwrap();
    let mut lists = comfy.lists.lock().unwrap();
    lists.bodies.push(body.clone());
    if comfy.mood == Mood::Refuses {
        let error = json!({ "error": { "message": body.to_string() }, "node_errors": {} });
        return (StatusCode::BAD_REQUEST, Json(error)).into_response();
    }
    lists.jobs.push((id.clone(), client.clone()));
    if matches!(comfy.mood, Mood::Busy | Mood::Late) {
        lists.waiting.insert(id);
        return answer.into_response();
    }
    lists.running.insert(id.clone());
    let socket = lists.sockets[&client].clone();
    let send = |message| drop(socket.send(message));
    let executing = |node: Value| text("executing", json!({ "node": node, "prompt_id": id }));
    let file = |kind: u8, file: &[u8]| {
        Message::Binary([&[0, 0, 0, 1, 0, 0, 0, kind][..], file].concat().into())
    };
    send(text("execution_start", json!({ "prompt_id": id })));
    send(executing("3".into()));
    send(file(1, b"\xff\xd8\xff a preview"));
    send(file(2, b"\x89PNG\r\n\x1a\n a preview"));
    match comfy.mood {
        Mood::Hangs | Mood::Unanswered | Mood::Loading | Mood::Renames => {
            return answer.into_response();
        }
        Mood::Breaks => send(text(
            "execution_error",
            json!({ "prompt_id": id, "current_inputs": body }),
        )),
        _ => {
            send(executing(output.into()));
            send(file(2, &comfy.picture));
            send(file(2, b"\x89PNG\r\n\x1a\n the second of two"));
        }
    }
    drop(lists);
    comfy.end(&id);
    answer.into_response()
}

impl Comfy {
    fn end(&self, id: &str) {
        let mut lists = self.lists.lock().unwrap();
        if lists.running.remove(id) {
            lists.history.insert(id.to_owned());
            let (_, client) = lists.jobs.iter().find(|(job, _)| job == id).unwrap();
            let over = json!({ "node": null, "prompt_id": id });
            let _ = lists.sockets[client].send(text("executing", over));
        }
    }

    fn delete(&self, body: &Value, from: impl Fn(&mut Lists) -> &mut BTreeSet<String>) {
        let mut lists = self.lists.lock().unwrap();
        let ids = body["delete"].as_array().cloned().unwrap_or_default();
        let known = |id: &Value| lists.jobs.iter().any(|(job, _)| *id == **job);
        let good = !ids.is_empty() && body.as_object().unwrap().len() == 1;
        // A job that was refused is deleted too, to be sure.
        if !good || (self.mood != Mood::Refuses && !ids.iter().all(known)) {
            lists.careless += 1;
        }
        for id in ids {
            from(&mut lists).remove(id.as_str().unwrap());
        }
    }
}

async fn queue(State(comfy): State<Comfy>, Json(body): Json<Value>) {
    if comfy.mood == Mood::Late {
        let mut lists = comfy.lists.lock().unwrap();
        if let Some(id) = lists.waiting.pop_first() {
            let (_, client) = lists.jobs.iter().find(|(job, _)| *job == id).unwrap();
            let start = text("execution_start", json!({ "prompt_id": id }));
            let _ = lists.sockets[client].send(start);
            lists.running.insert(id);
        }
    }
    comfy.delete(&body, |lists| &mut lists.waiting);
}

async fn history(State(comfy): State<Comfy>, Json(body): Json<Value>) {
    comfy.delete(&body, |lists| &mut lists.history);
}

async fn interrupt(State(comfy): State<Comfy>, Json(body): Json<Value>) {
    match body["prompt_id"].as_str() {
        Some(id) => {
            let step = match comfy.mood {
                Mood::Late | Mood::Unanswered => 3,
                Mood::Loading => 70,
                _ => return comfy.end(id),
            };
            let (comfy, id) = (comfy.clone(), id.to_owned());
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(step)).await;
                comfy.end(&id);
            });
        }
        None => comfy.lists.lock().unwrap().careless += 1,
    }
}

pub fn workflow() -> Value {
    json!({
        "3": { "class_type": "KSampler", "inputs": {
            "seed": 5, "positive": ["7", 0], "negative": ["6", 0], "latent_image": ["5", 0],
        } },
        "5": { "class_type": "EmptyLatentImage", "inputs": { "width": 512, "height": 512 } },
        "6": { "class_type": "CLIPTextEncode", "inputs": { "text": "blur" } },
        "7": { "class_type": "CLIPTextEncode", "inputs": { "text": "a cat" } },
        "8": { "class_type": "VAEDecode", "inputs": { "samples": ["3", 0] } },
        "9": { "class_type": "SaveImage", "inputs": { "images": ["8", 0] } },
    })
}

/// Offers a model with this workflow.
pub async fn offer(inn: &Inn, address: &str, workflow: &Value) -> OfferedModel {
    let (db, secret) = (&inn.state.db, &inn.state.secret);
    let settings = service::settings(ProviderKind::Comfyui, address);
    let mut change = db.acquire().await.unwrap();
    let id = services::add(&mut change, secret, settings, None)
        .await
        .unwrap();
    let parts = inn_providers::read_workflow(&workflow.to_string()).unwrap();
    let model = ModelSettings {
        purpose: Purpose(ModelPurpose::Pictures),
        picture_setup: Some(PictureSetup {
            workflow: parts.guess,
            ..PictureSetup::default()
        }),
        ..service::model("workflow")
    };
    let id = services::add_model(&mut change, id, model).await.unwrap();
    let models = services::offered(db, secret).await.unwrap();
    models.into_iter().find(|model| model.id == id).unwrap()
}
