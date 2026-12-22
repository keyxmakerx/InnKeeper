//! Pictures from pretend services.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use axum::{
    Json, Router,
    body::Body,
    http::Uri,
    response::{IntoResponse, Response},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{
    Inn, User,
    comfy::{self, Mood, workflow},
    inn,
    service::{self, offer, offer_for, picture_body, request_to},
    user,
};
use futures_util::StreamExt;
use http_body_util::BodyExt;
use inn_protocol::{
    ErrorCode, ModelPurpose, OfferedModel, PictureFailed, ProviderKind, RelayErrorCode,
};
use innkeeper_server::relay::usage;
use serde_json::{Value, json};
use tokio::{
    sync::mpsc,
    time::{Instant, timeout},
};
use tower::ServiceExt;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";
const OPENAI: ProviderKind = ProviderKind::OpenaiCompatible;
const A1111: ProviderKind = ProviderKind::Automatic1111;

async fn send(inn: &Inn, user: &User, model: &OfferedModel) -> Response {
    let request = request_to("/api/relay/picture", user, picture_body(model, "A lamp"));
    inn.app.clone().oneshot(request).await.unwrap()
}

/// The file, or what went wrong.
async fn read(response: Response) -> Result<Vec<u8>, RelayErrorCode> {
    assert_eq!(response.status(), 200);
    assert_eq!(
        response.headers()["content-type"],
        "application/octet-stream"
    );
    let body = response.into_body().collect().await.unwrap().to_bytes();
    let start = body.iter().position(|byte| *byte != 0).unwrap();
    let frame = &body[start..];
    if frame[0] == 2 {
        let failed: PictureFailed = serde_json::from_slice(&frame[1..]).unwrap();
        return Err(failed.code);
    }
    let length = u32::from_be_bytes(frame[1..5].try_into().unwrap());
    assert_eq!((frame[0], length as usize), (1, frame.len() - 5));
    Ok(frame[5..].to_vec())
}

async fn make(inn: &Inn, user: &User, model: &OfferedModel) -> Result<Vec<u8>, RelayErrorCode> {
    read(send(inn, user, model).await).await
}

async fn offer_pictures(inn: &Inn, kind: ProviderKind, address: &str) -> OfferedModel {
    offer_for(inn, ModelPurpose::Pictures, kind, address).await
}

async fn counted(inn: &Inn, user: &User) -> i64 {
    sqlx::query_scalar("SELECT coalesce(sum(pictures), 0) FROM picture_usage WHERE user_id = ?")
        .bind(user.id)
        .fetch_one(&inn.state.db)
        .await
        .unwrap()
}

fn answer(data: &[u8]) -> String {
    json!({ "data": [{ "b64_json": BASE64_STANDARD.encode(data) }] }).to_string()
}

#[tokio::test]
async fn a_picture_comes_back_whole() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    // As large as an answer may be, and a little more.
    let most: Vec<u8> = PNG.iter().copied().cycle().take(18_000_000).collect();
    let more: Vec<u8> = PNG.iter().copied().cycle().take(19_000_000).collect();
    for (data, expected) in [
        (PNG, Ok(PNG.to_vec())),
        (&most, Ok(most.clone())),
        (&more, Err(RelayErrorCode::ServiceFailed)),
    ] {
        let user = &user(&inn).await;
        let fake = service::start(200, answer(data)).await;
        let model = offer_pictures(&inn, OPENAI, &fake.address).await;
        // Not `assert_eq`, which would print it all.
        assert!(make(&inn, user, &model).await == expected);
        assert_eq!(counted(&inn, user).await, 1);
        let (uri, _, body) = fake.received().pop().unwrap();
        assert_eq!(uri.path(), "/images/generations");
        let body: Value = serde_json::from_str(&body).unwrap();
        let prompt = body["prompt"].as_str().unwrap();
        assert!(prompt.starts_with("A lamp\n") && prompt.contains("adult"));
        assert_eq!(body["size"], "1216x832");
    }
}

#[tokio::test]
async fn gemini_can_refuse_in_a_good_answer() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let data = BASE64_STANDARD.encode(PNG);
    let drawn = json!({ "content": { "parts": [{ "inlineData": { "data": data } }] } });
    for (candidate, expected) in [
        (drawn, Ok(PNG.to_vec())),
        (
            json!({ "finishReason": "IMAGE_SAFETY" }),
            Err(RelayErrorCode::Refused),
        ),
    ] {
        let user = &user(&inn).await;
        let answer = json!({ "candidates": [candidate] }).to_string();
        let fake = service::start(200, answer).await;
        let model = offer_pictures(&inn, ProviderKind::Gemini, &fake.address).await;
        assert_eq!(make(&inn, user, &model).await, expected);
        assert_eq!(counted(&inn, user).await, 1);
        let (uri, _, body) = fake.received().pop().unwrap();
        assert!(uri.path().ends_with(":generateContent"));
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["store"], false);
    }
}

#[tokio::test]
async fn a_program_that_writes_descriptions_down_gets_none() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    for (flags, expected) in [
        (Some(json!({ "no_prompt_history": true })), Ok(PNG.to_vec())),
        (
            Some(json!({ "no_prompt_history": false, "api_auth": "wren:tea" })),
            Err(RelayErrorCode::KeepsRecord),
        ),
        // Another program with the same format.
        (None, Ok(PNG.to_vec())),
    ] {
        let user = &user(&inn).await;
        let (sender, mut asked) = mpsc::channel(4);
        let address = service::serve(Router::new().fallback(async move |uri: Uri| {
            sender.send(uri.path().to_owned()).await.unwrap();
            match (uri.path(), flags) {
                ("/sdapi/v1/cmd-flags", Some(flags)) => Json(flags).into_response(),
                ("/sdapi/v1/cmd-flags", None) => http_status(404),
                _ => Json(json!({ "images": [BASE64_STANDARD.encode(PNG)] })).into_response(),
            }
        }))
        .await;
        let model = offer_pictures(&inn, A1111, &address).await;
        assert_eq!(make(&inn, user, &model).await, expected);
        assert_eq!(asked.recv().await.unwrap(), "/sdapi/v1/cmd-flags");
        let went_out = asked.try_recv().is_ok();
        assert_eq!(went_out, expected.is_ok());
        assert_eq!(counted(&inn, user).await, i64::from(went_out));
    }
}

fn http_status(status: u16) -> Response {
    Response::builder()
        .status(status)
        .body(Body::empty())
        .unwrap()
}

#[tokio::test]
async fn whatever_is_no_picture_is_a_failure_with_only_a_code() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let failed = RelayErrorCode::ServiceFailed;
    for (status, body, code, count) in [
        (
            200,
            "{\"data\":[{\"url\":\"http://127.0.0.1:9/a.png\"}]}".to_owned(),
            failed,
            1,
        ),
        (200, answer(b"<html><script>"), failed, 1),
        (
            400,
            "{\"error\":{\"code\":\"moderation_blocked\",\"message\":\"A lamp\"}}".into(),
            RelayErrorCode::Refused,
            0,
        ),
        (307, "http://127.0.0.1:9/".into(), failed, 0),
    ] {
        let user = &user(&inn).await;
        let fake = service::start(status, body).await;
        let model = offer_pictures(&inn, OPENAI, &fake.address).await;
        assert_eq!(make(&inn, user, &model).await, Err(code));
        assert_eq!(counted(&inn, user).await, count, "{status}");
        assert_eq!(fake.received().len(), 1);
    }
}

/// Tells when somebody asks, and when their connection is dropped.
struct Alarm(mpsc::Sender<&'static str>);

impl Drop for Alarm {
    fn drop(&mut self) {
        let _ = self.0.try_send("dropped");
    }
}

/// A service that never answers.
async fn stuck() -> (String, mpsc::Receiver<&'static str>) {
    let (sender, events) = mpsc::channel(8);
    let address = service::serve(Router::new().fallback(move || {
        let alarm = Alarm(sender.clone());
        async move {
            alarm.0.send("asked").await.unwrap();
            std::future::pending::<()>().await;
        }
    }))
    .await;
    (address, events)
}

#[tokio::test]
async fn one_at_a_time_and_hanging_up_makes_room() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let (address, mut events) = stuck().await;
    let model = offer_pictures(&inn, OPENAI, &address).await;
    let mut first = send(&inn, user, &model)
        .await
        .into_body()
        .into_data_stream();
    // A sign of life at once, so that nobody in between gives up.
    assert_eq!(&first.next().await.unwrap().unwrap()[..], [0]);
    let wait = Duration::from_secs(5);
    assert_eq!(timeout(wait, events.recv()).await.unwrap(), Some("asked"));
    assert_eq!(send(&inn, user, &model).await.status(), 429);

    drop(first);
    assert_eq!(timeout(wait, events.recv()).await.unwrap(), Some("dropped"));
    timeout(wait, async {
        while counted(&inn, user).await == 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        while send(&inn, user, &model).await.status() == 429 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("still busy");
}

#[tokio::test]
async fn a_service_gets_five_minutes() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let (address, mut events) = stuck().await;
    let model = offer_pictures(&inn, OPENAI, &address).await;
    let mut body = send(&inn, user, &model)
        .await
        .into_body()
        .into_data_stream();
    events.recv().await.unwrap();
    // From here on the clock jumps ahead whenever everyone waits.
    tokio::time::pause();
    let start = Instant::now();
    let (mut beats, mut took) = (0, 0);
    let last = loop {
        let piece = body.next().await.unwrap().unwrap();
        if piece[..] != [0] {
            break piece;
        }
        beats += 1;
        took = start.elapsed().as_secs();
    };
    // The picture is counted before the last piece, and the clock runs wild while
    // the database works. So the last sign of life counts.
    tokio::time::resume();
    assert_eq!(&last[..], b"\x02{\"code\":\"timed_out\"}");
    assert!((280..302).contains(&took) && beats >= 19, "{took} {beats}");
}

#[tokio::test]
async fn an_allowance_counts_pictures_and_other_requests_are_refused() {
    let inn = inn(false).await;
    let db = &inn.state.db;
    let (ada, ben) = (&user(&inn).await, &user(&inn).await);
    let fake = service::start(200, answer(PNG)).await;
    let model = offer_pictures(&inn, OPENAI, &fake.address).await;
    usage::set_picture_allowance(&mut db.acquire().await.unwrap(), None, Some(1))
        .await
        .unwrap();
    usage::set_picture_allowance(&mut db.acquire().await.unwrap(), Some(ben.id), Some(2))
        .await
        .unwrap();
    for (user, expected) in [(ada, 200), (ada, 429), (ben, 200), (ben, 200), (ben, 429)] {
        let response = send(&inn, user, &model).await;
        assert_eq!(response.status(), expected);
        let _ = response.into_body().collect().await;
        // Its place is free a moment after the last byte.
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    usage::clear_picture_allowance(&mut db.acquire().await.unwrap(), ben.id)
        .await
        .unwrap();
    assert_eq!(send(&inn, ben, &model).await.status(), 429);

    let user = &user(&inn).await;
    let writer = offer(&inn, &fake, "sk-test").await;
    assert_eq!(send(&inn, user, &writer).await.status(), 404);
    let kind = ProviderKind::Anthropic;
    let claude = service::add_for(&inn, ModelPurpose::Pictures, kind, &fake.address).await;
    assert_eq!(claude.unwrap_err().0, ErrorCode::BadRequest);
    let empty = request_to("/api/relay/picture", user, picture_body(&model, " "));
    let response = inn.app.clone().oneshot(empty).await.unwrap();
    assert_eq!(response.status(), 400);
    assert_eq!(fake.received().len(), 3);
}

/// Waits until the pretend ComfyUI holds nothing anymore.
async fn cleaned(comfy: &comfy::Comfy) {
    timeout(Duration::from_secs(10), async {
        while !comfy.is_clean() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("something was left behind");
}

#[tokio::test]
async fn comfyui_sends_the_finished_picture_and_keeps_nothing() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let most: Vec<u8> = PNG.iter().copied().cycle().take(18_000_000).collect();
    let more: Vec<u8> = PNG.iter().copied().cycle().take(19_000_000).collect();
    let failed = RelayErrorCode::ServiceFailed;
    for (mood, picture, expected, count) in [
        (Mood::Works, PNG, Ok(PNG.to_vec()), 1),
        (Mood::Works, &most, Ok(most.clone()), 1),
        (Mood::Works, &more, Err(failed), 1),
        (
            Mood::Works,
            b"<html>",
            Ok(b"\x89PNG\r\n\x1a\n the second of two".to_vec()),
            1,
        ),
        (Mood::Breaks, PNG, Err(failed), 1),
        (Mood::Refuses, PNG, Err(failed), 0),
    ] {
        let user = &user(&inn).await;
        let comfy = comfy::start(mood, picture).await;
        let model = comfy::offer(&inn, &comfy.address, &workflow()).await;
        assert!(make(&inn, user, &model).await == expected, "{mood:?}");
        assert_eq!(counted(&inn, user).await, count, "{mood:?}");
        cleaned(&comfy).await;
        let sent = comfy.bodies().pop().unwrap();
        let text = sent["prompt"]["7"]["inputs"]["text"].as_str().unwrap();
        assert!(text.starts_with("A lamp\n") && text.contains("adult"));
        assert_eq!(sent["prompt"]["5"]["inputs"]["width"], 1216);
        assert!(!sent.to_string().contains(&user.id.to_string()));
    }
}

#[tokio::test]
async fn hanging_up_stops_and_deletes_a_job_at_comfyui() {
    let inn = inn(false).await;
    for mood in [Mood::Hangs, Mood::Busy, Mood::Late, Mood::Unanswered] {
        let user = &user(&inn).await;
        let comfy = comfy::start(mood, PNG).await;
        let model = comfy::offer(&inn, &comfy.address, &workflow()).await;
        let response = send(&inn, user, &model).await;
        timeout(Duration::from_secs(5), async {
            while comfy.is_clean() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("nothing arrived there");
        drop(response);
        cleaned(&comfy).await;
        // The next one need not wait for that.
        assert_eq!(send(&inn, user, &model).await.status(), 200);
    }
}

#[tokio::test]
async fn a_job_that_stops_late_is_deleted_later() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let comfy = comfy::start(Mood::Loading, PNG).await;
    let model = comfy::offer(&inn, &comfy.address, &workflow()).await;
    let response = send(&inn, user, &model).await;
    while comfy.is_clean() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    drop(response);
    let real = |time| tokio::time::sleep(Duration::from_millis(time));
    // The clock runs as usual while anything is sent, and only jumps in between.
    // First the server has to hear that the job had begun.
    real(1000).await;
    jump(65).await;
    real(300).await;
    assert!(!comfy.is_clean(), "it still runs there");
    jump(6).await;
    real(300).await;
    assert!(!comfy.is_clean(), "it ended by itself, and nobody saw it");
    // The attempt after this one is far away.
    jump(10).await;
    cleaned(&comfy).await;
}

async fn jump(seconds: u64) {
    tokio::time::pause();
    tokio::time::advance(Duration::from_secs(seconds)).await;
    tokio::time::resume();
}

#[tokio::test]
async fn a_comfyui_that_does_not_know_our_jobs_is_refused() {
    let inn = inn(false).await;
    let refused = Err(RelayErrorCode::TooOld);
    for (mood, sent) in [(Mood::Old, 0), (Mood::Renames, 1)] {
        let user = &user(&inn).await;
        let comfy = comfy::start(mood, PNG).await;
        let model = comfy::offer(&inn, &comfy.address, &workflow()).await;
        assert_eq!(make(&inn, user, &model).await, refused);
        cleaned(&comfy).await;
        assert_eq!(comfy.bodies().len(), sent);
    }
}

#[tokio::test]
async fn a_workflow_that_saves_on_the_way_gets_no_description() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let comfy = comfy::start(Mood::Works, PNG).await;
    let mut saves = workflow();
    saves["8"]["class_type"] = "Image Save".into();
    let model = comfy::offer(&inn, &comfy.address, &saves).await;
    let refused = Err(RelayErrorCode::KeepsRecord);
    assert_eq!(make(&inn, user, &model).await, refused);
    assert_eq!((comfy.bodies().len(), counted(&inn, user).await), (0, 0));

    // No workflow, and something else than ComfyUI.
    let model = offer_pictures(&inn, ProviderKind::Comfyui, &comfy.address).await;
    assert_eq!(send(&inn, user, &model).await.status(), 400);
    for (status, body, code) in [
        (200, "{}", RelayErrorCode::ServiceFailed),
        (302, "http://127.0.0.1:9/", RelayErrorCode::ServiceFailed),
        (401, "", RelayErrorCode::BadCredentials),
    ] {
        let fake = service::start(status, body.into()).await;
        let model = comfy::offer(&inn, &fake.address, &workflow()).await;
        assert_eq!(make(&inn, user, &model).await, Err(code));
        assert_eq!(fake.received().len(), 1);
    }
}
