//! Questions for the small AI that directs a scene, against pretend ones.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use axum::Router;
use common::{
    Inn, User, inn,
    service::{self, Fake, decide_body, offer, offer_decider, request, request_to},
    user,
};
use http_body_util::BodyExt;
use inn_protocol::{Decided, ErrorCode, ModelPurpose, OfferedModel, ProviderKind, RelayErrorCode};
use innkeeper_server::relay::usage;
use serde_json::{Value, json};
use tokio::{sync::mpsc, time::timeout};
use tower::ServiceExt;

const KIND: ProviderKind = ProviderKind::OpenaiCompatible;

async fn ask(inn: &Inn, user: &User, body: String) -> (u16, Value) {
    let request = request_to("/api/relay/decide", user, body);
    let response = inn.app.clone().oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&body).unwrap())
}

async fn decide(inn: &Inn, user: &User, model: &OfferedModel) -> Decided {
    let (status, body) = ask(inn, user, decide_body(model, "tea")).await;
    assert_eq!(status, 200);
    serde_json::from_value(body).unwrap()
}

/// Input tokens, over all days.
async fn spent(inn: &Inn, user: &User) -> Option<i64> {
    sqlx::query_scalar("SELECT input_tokens FROM token_usage WHERE user_id = ?")
        .bind(user.id)
        .fetch_optional(&inn.state.db)
        .await
        .unwrap()
}

async fn answers(usage: Value) -> Fake {
    let answers = json!({
        "q1": { "type": "choice", "choice": "Ash", "probabilities": { "Ash": 0.75, "Wren tea": 0.25 } },
        "q2": { "type": "noul", "noul": 0.125 },
    });
    let body = json!({ "answers": answers, "usage": usage });
    service::start(200, body.to_string()).await
}

#[tokio::test]
async fn likelihoods_come_back_in_the_order_of_the_options() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let fake = answers(json!({ "input_tokens": 90, "output_tokens": 0 })).await;
    let model = offer_decider(&inn, KIND, &fake.address).await;
    assert_eq!(
        decide(&inn, user, &model).await,
        Decided::Answered {
            answers: vec![Some(vec![0.25, 0.75]), Some(vec![0.125])]
        }
    );
    // Counted before the answer leaves, so the next check sees it.
    assert_eq!(spent(&inn, user).await, Some(90));
    let (uri, _, body) = fake.received().pop().unwrap();
    assert_eq!(uri.path(), "/systemone");
    assert!(body.starts_with(r#"{"model":"tiny","state":"tea","questions":{"q1":"#));

    usage::set_allowance(&mut inn.state.db.acquire().await.unwrap(), None, Some(90))
        .await
        .unwrap();
    let (status, body) = ask(&inn, user, decide_body(&model, "tea")).await;
    assert_eq!((status, &body["code"]), (429, &json!("allowance_spent")));
    assert_eq!(fake.received().len(), 1);
}

#[tokio::test]
async fn each_model_takes_only_the_requests_it_is_for() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let fake = answers(Value::Null).await;
    let writer = offer(&inn, &fake, "sk-test").await;
    let decider = offer_decider(&inn, KIND, &fake.address).await;
    assert_eq!(ask(&inn, user, decide_body(&writer, "tea")).await.0, 404);
    let chat = request(user, service::chat_body(&decider, "tea"));
    let response = inn.app.clone().oneshot(chat).await.unwrap();
    assert_eq!(response.status(), 404);

    // The format exists only beside that of OpenAI.
    let claude = service::add_for(
        &inn,
        ModelPurpose::Decisions,
        ProviderKind::Anthropic,
        &fake.address,
    )
    .await;
    assert_eq!(claude.unwrap_err().0, ErrorCode::BadRequest);
    let moved = OfferedModel {
        reader: writer.reader,
        ..decider.clone()
    };
    assert_eq!(ask(&inn, user, decide_body(&moved, "tea")).await.0, 409);
    let mut odd: Value = serde_json::from_str(&decide_body(&decider, "tea")).unwrap();
    odd["questions"][0]["options"][1]["name"] = "Wren tea".into();
    assert_eq!(ask(&inn, user, odd.to_string()).await.0, 400);
    let nested = "[".repeat(17) + &"]".repeat(17);
    let body = decide_body(&decider, &nested);
    assert_eq!(ask(&inn, user, body).await.0, 400);
    let long = "tea ".repeat(200_000);
    assert_eq!(ask(&inn, user, decide_body(&decider, &long)).await.0, 413);
    assert!(fake.received().is_empty());

    let body = decide_body(&decider, "tea");
    let mut stranger = request_to("/api/relay/decide", user, body);
    stranger.headers_mut().remove("cookie");
    let response = inn.app.clone().oneshot(stranger).await.unwrap();
    assert_eq!(response.status(), 401);
}

#[tokio::test]
async fn a_failure_is_only_a_code() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    for (status, body, code, charged) in [
        (
            401,
            "{\"error\":\"bad key sk-1\"}",
            RelayErrorCode::BadCredentials,
            false,
        ),
        (
            501,
            "{\"error\":\"not a decision model\"}",
            RelayErrorCode::ServiceFailed,
            false,
        ),
        (200, "<html>", RelayErrorCode::ServiceFailed, true),
        // It must not lead anywhere else.
        (
            307,
            "http://127.0.0.1:9/",
            RelayErrorCode::ServiceFailed,
            false,
        ),
    ] {
        let user = &user(&inn).await;
        let fake = service::start(status, body.into()).await;
        let model = offer_decider(&inn, KIND, &fake.address).await;
        assert_eq!(decide(&inn, user, &model).await, Decided::Failed { code });
        assert_eq!(spent(&inn, user).await.is_some(), charged, "{status}");
    }
    let user = &user(&inn).await;
    let model = offer_decider(&inn, KIND, "http://127.0.0.1:9").await;
    let code = RelayErrorCode::Unreachable;
    assert_eq!(decide(&inn, user, &model).await, Decided::Failed { code });
}

/// Tells when somebody asks, and when their connection is dropped.
struct Alarm(mpsc::Sender<&'static str>);

impl Drop for Alarm {
    fn drop(&mut self) {
        let _ = self.0.try_send("dropped");
    }
}

#[tokio::test]
async fn hanging_up_stops_the_service_and_still_counts() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let (sender, mut events) = mpsc::channel(4);
    let address = service::serve(Router::new().fallback(move || {
        let alarm = Alarm(sender.clone());
        async move {
            alarm.0.send("asked").await.unwrap();
            std::future::pending::<()>().await;
        }
    }))
    .await;
    let model = offer_decider(&inn, KIND, &address).await;
    let wait = Duration::from_secs(5);
    {
        let asking = ask(&inn, user, decide_body(&model, "tea"));
        tokio::select! {
            _ = asking => panic!("answered"),
            event = events.recv() => assert_eq!(event, Some("asked")),
        }
    }
    assert_eq!(timeout(wait, events.recv()).await.unwrap(), Some("dropped"));
    timeout(wait, async {
        while spent(&inn, user).await.is_none() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("nothing was counted");
}
