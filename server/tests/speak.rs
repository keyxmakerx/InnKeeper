//! Reading aloud with pretend services.

#![allow(clippy::disallowed_methods)]

#[allow(dead_code)]
mod common;

use std::{fs, path::Path, time::Duration};

use axum::{Router, body::Body, response::Response};
use common::{
    Inn, User, inn,
    service::{self, offer_for, request_to, speak_body},
    user,
};
use http_body_util::BodyExt;
use inn_protocol::{ModelPurpose, OfferedModel, ProviderKind, RelayErrorCode, SpeechFailed};
use innkeeper_server::relay::usage;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Connection, Executor, SqliteConnection, sqlite::SqliteConnectOptions};
use tokio::{sync::mpsc, time::timeout};
use tower::ServiceExt;

const OPENAI: ProviderKind = ProviderKind::OpenaiCompatible;
const SOUND: &str = "ID3 a sound";

async fn offer(inn: &Inn, address: &str) -> OfferedModel {
    offer_for(inn, ModelPurpose::Speech, OPENAI, address).await
}

async fn send(inn: &Inn, user: &User, body: String) -> Response {
    let request = request_to("/api/relay/speak", user, body);
    inn.app.clone().oneshot(request).await.unwrap()
}

async fn say(inn: &Inn, user: &User, model: &OfferedModel) -> Result<Vec<u8>, RelayErrorCode> {
    let response = send(inn, user, speak_body(model, "Good evening")).await;
    assert_eq!(response.status(), 200);
    assert_eq!(
        response.headers()["content-type"],
        "application/octet-stream"
    );
    let frame = response.into_body().collect().await.unwrap().to_bytes();
    if frame[0] == 2 {
        return Err(serde_json::from_slice::<SpeechFailed>(&frame[1..])
            .unwrap()
            .code);
    }
    let length = u32::from_be_bytes(frame[1..5].try_into().unwrap());
    assert_eq!((frame[0], length as usize), (1, frame.len() - 5));
    Ok(frame[5..].to_vec())
}

async fn number(inn: &Inn, query: &'static str) -> i64 {
    sqlx::query_scalar(query)
        .fetch_one(&inn.state.db)
        .await
        .unwrap()
}

const TOKENS: &str = "SELECT coalesce(sum(input_tokens + output_tokens), 0) FROM token_usage";
const SPOKEN: &str = "SELECT coalesce(sum(spoken), 0) FROM service_totals";
const ASKED: &str = "SELECT coalesce(sum(requests), 0) FROM service_totals";

#[tokio::test]
async fn a_part_comes_back_whole_and_counts_by_its_letters() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let fake = service::start(200, SOUND.into()).await;
    let model = offer(&inn, &fake.address).await;
    assert_eq!(say(&inn, user, &model).await.unwrap(), SOUND.as_bytes());
    let (uri, _, body) = fake.received().pop().unwrap();
    assert_eq!(uri.path(), "/audio/speech");
    let body: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(body["input"], "Good evening");
    // Twelve letters.
    assert_eq!(number(&inn, TOKENS).await, 3);
    assert_eq!(
        (number(&inn, SPOKEN).await, number(&inn, ASKED).await),
        (1, 0)
    );
}

#[tokio::test]
async fn whatever_is_no_sound_is_a_failure_with_only_a_code() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let refused = json!({ "error": { "code": "content_filter" } }).to_string();
    for (status, body, code, tokens) in [
        (
            200,
            "{\"url\":\"http://127.0.0.1:9\"}".into(),
            RelayErrorCode::ServiceFailed,
            3,
        ),
        (400, refused, RelayErrorCode::Refused, 0),
        (429, "{}".into(), RelayErrorCode::RateLimited, 0),
        (
            307,
            "http://127.0.0.1:9/".into(),
            RelayErrorCode::ServiceFailed,
            0,
        ),
    ] {
        let before = number(&inn, TOKENS).await;
        let fake = service::start(status, body).await;
        let model = offer(&inn, &fake.address).await;
        assert_eq!(say(&inn, user, &model).await, Err(code));
        assert_eq!(number(&inn, TOKENS).await - before, tokens, "{status}");
        assert_eq!(fake.received().len(), 1);
    }
}

#[tokio::test]
async fn sound_that_nobody_fetches_makes_the_next_wait() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    // A short one gives its place back at once.
    let long = SOUND.repeat(10_000);
    let fake = service::start(200, long.clone()).await;
    let model = offer(&inn, &fake.address).await;
    let ask = || send(&inn, user, speak_body(&model, "Good evening"));
    let mut waiting = Vec::new();
    for _ in 0..4 {
        waiting.push(ask().await);
    }
    let fifth = timeout(Duration::from_millis(200), ask()).await;
    assert!(fifth.is_err(), "all four places are held");
    waiting.pop();
    // The fifth hung up, which the server notices a moment later.
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(say(&inn, user, &model).await.unwrap(), long.as_bytes());
}

#[tokio::test]
async fn a_part_has_up_to_600_letters() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let fake = service::start(200, SOUND.into()).await;
    let model = offer(&inn, &fake.address).await;
    for (letters, status) in [(601, 400), (600, 200)] {
        let mut body: Value = serde_json::from_str(&speak_body(&model, "Hush")).unwrap();
        body["utterance"]["text"] = "é".repeat(letters).into();
        let answer = send(&inn, user, body.to_string()).await;
        assert_eq!(answer.status(), status, "{letters} letters");
    }
    assert_eq!(fake.received().len(), 1);
}

#[tokio::test]
async fn one_part_at_a_time_and_hanging_up_makes_room() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let (sender, mut asked) = mpsc::channel(4);
    let stuck = Router::new().fallback(async move || {
        sender.send(()).await.unwrap();
        std::future::pending::<()>().await;
    });
    let model = offer(&inn, &service::serve(stuck).await).await;
    let first = tokio::spawn({
        let (app, request) = (
            inn.app.clone(),
            request_to("/api/relay/speak", user, speak_body(&model, "One")),
        );
        app.oneshot(request)
    });
    asked.recv().await.unwrap();
    assert_eq!(
        send(&inn, user, speak_body(&model, "Two")).await.status(),
        429
    );
    first.abort();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let fake = service::start(200, SOUND.into()).await;
    let model = offer(&inn, &fake.address).await;
    assert!(say(&inn, user, &model).await.is_ok());
}

#[tokio::test]
async fn nothing_goes_out_without_the_right_reader_model_or_allowance() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let fake = service::start(200, SOUND.into()).await;
    let model = offer(&inn, &fake.address).await;
    let moved = OfferedModel {
        reader: model.id,
        ..model.clone()
    };
    assert_eq!(
        send(&inn, user, speak_body(&moved, "Hello")).await.status(),
        409
    );
    let long = "a".repeat(2_001);
    for text in ["", &long] {
        assert_eq!(
            send(&inn, user, speak_body(&model, text)).await.status(),
            400
        );
    }
    let writer = offer_for(&inn, ModelPurpose::Chat, OPENAI, &fake.address).await;
    assert_eq!(
        send(&inn, user, speak_body(&writer, "Hello"))
            .await
            .status(),
        404
    );

    let mut db = inn.state.db.acquire().await.unwrap();
    usage::set_allowance(&mut db, None, Some(0)).await.unwrap();
    drop(db);
    let spent = send(&inn, user, speak_body(&model, "Hello")).await;
    assert_ne!(spent.status(), 200);
    assert!(fake.received().is_empty());

    // Our own helper costs nobody anything. It is not here, so nothing answers.
    let helper = offer(&inn, "http://voice-helper:8080/v1").await;
    assert_eq!(
        say(&inn, user, &helper).await,
        Err(RelayErrorCode::Unreachable)
    );
}

#[tokio::test]
async fn voices_are_listed_and_a_service_that_cannot_say_gives_none() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let list = json!({ "voices": ["af_heart"], "mixes": true }).to_string();
    for (status, body, expected) in [(200, list, 1), (404, "<p>no</p>".into(), 0)] {
        let fake = service::start(status, body).await;
        let model = offer(&inn, &fake.address).await;
        let body = json!({ "model": model.id, "reader": model.reader }).to_string();
        let mut request = request_to("/api/relay/voices", user, body);
        let json = "application/json".parse().unwrap();
        request.headers_mut().insert("content-type", json);
        let response: Response<Body> = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200);
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        let answer: Value = serde_json::from_slice(&answer).unwrap();
        assert_eq!(answer["voices"].as_array().unwrap().len(), expected);
        assert_eq!(fake.received()[0].0.path(), "/audio/voices");
    }
}

#[tokio::test]
async fn an_update_keeps_the_models_and_what_points_at_them() {
    let options = SqliteConnectOptions::new().foreign_keys(true);
    let mut db = SqliteConnection::connect_with(&options).await.unwrap();
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let mut files: Vec<_> = fs::read_dir(folder)
        .unwrap()
        .map(|file| file.unwrap().path())
        .collect();
    files.sort();
    let speech = files
        .iter()
        .position(|file| file.ends_with("20261222215516_speech.sql"));
    for (at, file) in files.iter().enumerate() {
        if Some(at) == speech {
            for query in [
                "INSERT INTO services (id, name, kind, base_url)
                 VALUES (zeroblob(16), 'Home', 'openai_compatible', 'http://127.0.0.1:9/v1')",
                "INSERT INTO service_models (id, service_id, model, name, purpose)
                 VALUES (zeroblob(16), zeroblob(16), 'brush', 'Brush', 'pictures')",
                "CREATE TABLE points_at_it (
                 model BLOB NOT NULL REFERENCES service_models (id) ON DELETE CASCADE) STRICT",
                "INSERT INTO points_at_it VALUES (zeroblob(16))",
            ] {
                db.execute(query).await.unwrap();
            }
        }
        let sql = fs::read_to_string(file).unwrap();
        let mut change = db.begin().await.unwrap();
        change.execute(AssertSqlSafe(sql)).await.unwrap();
        change.commit().await.unwrap();
    }
    let left: (i64, String) = sqlx::query_as(
        "SELECT count(*), purpose FROM points_at_it JOIN service_models ON id = points_at_it.model",
    )
    .fetch_one(&mut db)
    .await
    .unwrap();
    assert_eq!(left, (1, "pictures".to_owned()));
    for (purpose, fits) in [("speech", true), ("songs", false)] {
        let changed = sqlx::query("UPDATE service_models SET purpose = ?")
            .bind(purpose)
            .execute(&mut db)
            .await;
        assert_eq!(changed.is_ok(), fits);
    }
}
