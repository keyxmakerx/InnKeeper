//! The admin's page for the small AI that directs scenes.

#[allow(dead_code)]
mod common;

use common::{
    Browser, inn,
    service::{self, offer, offer_decider},
    set_up_admin,
};
use inn_protocol::ProviderKind;
use innkeeper_server::relay::services::DIRECTOR_ADDRESS;
use serde_json::json;

const TIME: &str = "/admin/api/director/time";
const ADD: &str = "/admin/api/director/add";

/// Four answers, as the made-up scene asks for them.
fn answers() -> String {
    let names = json!({ "Mirelle": 0.1, "Osric": 0.7, "Wren": 0.1, "nobody": 0.1 });
    let choice = json!({ "type": "choice", "choice": "Osric", "probabilities": names });
    let ended = json!({ "type": "noul", "noul": 0.1 });
    json!({ "answers": { "q1": choice, "q2": choice, "q3": choice, "q4": ended } }).to_string()
}

#[tokio::test]
async fn an_admin_times_a_model_that_directs() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let stranger = desk.post(TIME, json!({ "model": null })).await;
    assert_eq!(stranger.0, 401);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;

    let fake = service::start(200, answers()).await;
    let kind = ProviderKind::OpenaiCompatible;
    let model = offer_decider(&inn, kind, &fake.address).await;
    let (status, time) = desk.post(TIME, json!({ "model": model.id })).await;
    assert_eq!((status, &time["type"]), (200, &json!("chose")));
    assert!(time["milliseconds"].as_u64().unwrap() < 5000);
    let (uri, _, body) = fake.received().pop().unwrap();
    assert_eq!(uri.path(), "/systemone");
    // About 600 tokens at four letters each. The container takes 2048.
    assert!((2000..3600).contains(&body.len()), "{}", body.len());

    // Without an answer to each question it is of no use in a chat.
    let fake = service::start(200, json!({ "answers": {} }).to_string()).await;
    let odd = offer_decider(&inn, kind, &fake.address).await;
    let failed = |code: &str| (200, json!({ "type": "failed", "code": code }));
    let answer = desk.post(TIME, json!({ "model": odd.id })).await;
    assert_eq!(answer, failed("service_failed"));
    // Nothing runs beside a test, so the name of the container leads nowhere.
    let answer = desk.post(TIME, json!({ "model": null })).await;
    assert_eq!(answer, failed("unreachable"));

    let writer = offer(&inn, &fake, "sk-test").await;
    let answer = desk.post(TIME, json!({ "model": writer.id })).await;
    assert_eq!(answer.0, 404);
}

#[tokio::test]
async fn an_admin_offers_the_container_once() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    assert_eq!(desk.post(ADD, json!({})).await.0, 401);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    assert_eq!(desk.post(ADD, json!({})).await.0, 204);
    assert_eq!(desk.post(ADD, json!({})).await.0, 409);
    let services = desk.get("/admin/api/services").await.1;
    assert_eq!(services.as_array().unwrap().len(), 1);
    assert_eq!(services[0]["settings"]["base_url"], DIRECTOR_ADDRESS);
    let model = &services[0]["models"][0]["settings"];
    assert_eq!(model["purpose"], "decisions");

    sqlx::query("UPDATE admin_sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let needed = (403, json!({ "code": "confirm_needed" }));
    assert_eq!(desk.post(ADD, json!({})).await, needed);
}
