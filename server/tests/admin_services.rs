//! AI services, from the admin's side.

#[allow(dead_code)]
mod common;

use common::{Browser, inn, service, set_up_admin, sign_up_body};
use serde_json::{Value, json};

const SERVICES: &str = "/admin/api/services";
const CHANGE: &str = "/admin/api/services/change";
const REMOVE: &str = "/admin/api/services/remove";
const AVAILABLE: &str = "/admin/api/services/available";
const MODELS: &str = "/admin/api/models";
const CHANGE_MODEL: &str = "/admin/api/models/change";
const REMOVE_MODEL: &str = "/admin/api/models/remove";
const KEY: &str = "sk-otter-1";

fn settings(address: &str) -> Value {
    json!({ "name": " Home server ", "kind": "openai_compatible", "base_url": address })
}

fn model(name: &str) -> Value {
    json!({
        "model": name, "name": "Quick", "purpose": "chat", "context_tokens": 8192,
        "explicit_allowed": true, "tools": false, "enabled": true, "picture_setup": null,
    })
}

async fn add(desk: &mut Browser, address: &str) -> Value {
    let body = json!({ "settings": settings(address), "key": KEY });
    let (status, added) = desk.post(SERVICES, body).await;
    assert_eq!(status, 200);
    added["id"].clone()
}

#[tokio::test]
async fn an_admin_offers_a_model_that_users_then_see() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let list = json!({ "data": [{ "id": "small" }, { "id": "large" }] });
    let fake = service::start(200, list.to_string()).await;

    let id = add(&mut desk, &format!("{}/", fake.address)).await;
    let (status, found) = desk.post(AVAILABLE, json!({ "id": id })).await;
    assert_eq!((status, &found["type"]), (200, &json!("found")));
    assert_eq!(found["models"].as_array().unwrap().len(), 2);
    let sent = fake.received().pop().unwrap().1;
    assert_eq!(sent["authorization"], format!("Bearer {KEY}"));

    let body = json!({ "service": id, "settings": model("small") });
    let (status, added) = desk.post(MODELS, body.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(desk.post(MODELS, body).await.0, 409, "it is there already");

    let (_, all) = desk.get(SERVICES).await;
    assert!(!all.to_string().contains(KEY), "a key is never shown");
    assert_eq!(all[0]["settings"], {
        let mut kept = settings(&fake.address);
        kept["name"] = "Home server".into();
        kept
    });
    assert_eq!(all[0]["has_key"], true);
    assert_eq!(
        all[0]["models"],
        json!([{ "id": added["id"], "settings": model("small") }])
    );

    let mut guest = Browser::new(&inn);
    let token = innkeeper_server::auth::invites::create(&inn.db, "")
        .await
        .unwrap();
    let body = sign_up_body(token.expose(), "wren@inn.example");
    assert_eq!(guest.post("/api/auth/sign-up", body).await.0, 200);
    let offered = guest.get("/api/relay/models").await.1;
    assert_eq!(offered[0]["name"], "Quick");
    assert!(!offered.to_string().contains(&fake.address));

    let mut off = model("small");
    off["enabled"] = false.into();
    let body = json!({ "id": added["id"], "settings": off });
    assert_eq!(desk.post(CHANGE_MODEL, body).await.0, 204);
    assert_eq!(guest.get("/api/relay/models").await.1, json!([]));
    let body = json!({ "id": added["id"] });
    assert_eq!(desk.post(REMOVE_MODEL, body.clone()).await.0, 204);
    assert_eq!(desk.post(REMOVE_MODEL, body).await.0, 404);
    assert_eq!(desk.post(REMOVE, json!({ "id": id })).await.0, 204);
    assert_eq!(desk.get(SERVICES).await.1, json!([]));
}

#[tokio::test]
async fn a_key_never_follows_a_service_to_a_new_address() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let id = add(&mut desk, "https://ai.example/v1").await;
    let change =
        |address: &str, key: Value| json!({ "id": id, "settings": settings(address), "key": key });

    let keep = json!({ "type": "keep" });
    let same = change("https://ai.example/v1", keep.clone());
    assert_eq!(desk.post(CHANGE, same).await.0, 204);
    let moved = change("https://other.example/v1", keep);
    assert_eq!(desk.post(CHANGE, moved).await.0, 400);
    let new_key = json!({ "type": "set", "key": "sk-otter-2" });
    let moved = change("https://other.example/v1", new_key);
    assert_eq!(desk.post(CHANGE, moved).await.0, 204);
    let without = change("https://other.example/v1", json!({ "type": "remove" }));
    assert_eq!(desk.post(CHANGE, without).await.0, 204);
    assert_eq!(desk.get(SERVICES).await.1[0]["has_key"], false);
}

#[tokio::test]
async fn a_service_that_fails_says_only_why() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let fake = service::start(401, "{\"error\":{\"message\":\"unknown\"}}".into()).await;
    let id = add(&mut desk, &fake.address).await;
    let answer = desk.post(AVAILABLE, json!({ "id": id })).await;
    let expected = json!({ "type": "failed", "code": "bad_credentials" });
    assert_eq!(answer, (200, expected));
}

#[tokio::test]
async fn what_cannot_work_is_refused() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    for (name, address, key) in [
        ("", "https://ai.example/v1", KEY),
        ("Two\nlines", "https://ai.example/v1", KEY),
        ("Plain http, far away", "http://ai.example/v1", KEY),
        ("Key with a space", "https://ai.example/v1", "sk otter"),
        ("Empty key", "https://ai.example/v1", " "),
    ] {
        let mut body = json!({ "settings": settings(address), "key": key });
        body["settings"]["name"] = name.into();
        assert_eq!(desk.post(SERVICES, body).await.0, 400, "{name}");
    }
    assert_eq!(desk.get(SERVICES).await.1, json!([]));
    let id = add(&mut desk, "https://ai.example/v1").await;
    for (field, value) in [
        ("model", json!(" ")),
        ("name", json!("x".repeat(61))),
        ("context_tokens", json!(0)),
    ] {
        let mut body = json!({ "service": id, "settings": model("small") });
        body["settings"][field] = value;
        assert_eq!(desk.post(MODELS, body).await.0, 400, "{field}");
    }
}

#[tokio::test]
async fn nothing_is_offered_that_cannot_be_asked_to_keep_nothing() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let nano = "https://api.nano-gpt.com/api/v1";
    for address in ["https://openrouter.ai/api", "https://api.redpill.ai", nano] {
        for kind in ["anthropic", "gemini"] {
            let mut settings = settings(address);
            settings["kind"] = kind.into();
            let body = json!({ "settings": settings, "key": KEY });
            assert_eq!(desk.post(SERVICES, body).await.0, 400, "{address} {kind}");
        }
    }
    let id = add(&mut desk, nano).await;
    let mut other = settings(nano);
    other["kind"] = "anthropic".into();
    let set = json!({ "type": "set", "key": KEY });
    let body = json!({ "id": id, "settings": other, "key": set });
    assert_eq!(desk.post(CHANGE, body).await.0, 400);

    let mut pictures = model("a/b");
    pictures["purpose"] = "pictures".into();
    let refused = [pictures, model("a/b:memory"), model("a/b:online")];
    for settings in &refused {
        let body = json!({ "service": id, "settings": settings });
        assert_eq!(desk.post(MODELS, body).await.0, 400, "{settings}");
    }
    let body = json!({ "service": id, "settings": model("a/b") });
    let (status, added) = desk.post(MODELS, body).await;
    assert_eq!(status, 200);
    for settings in &refused {
        let body = json!({ "id": added["id"], "settings": settings });
        assert_eq!(desk.post(CHANGE_MODEL, body).await.0, 400, "{settings}");
    }

    let router = add(&mut desk, "https://openrouter.ai/api/v1").await;
    let body = json!({ "service": router, "settings": model("a/b:online") });
    assert_eq!(desk.post(MODELS, body).await.0, 400);

    // One from before this was checked is not shown to anyone.
    let mut guest = Browser::new(&inn);
    let token = innkeeper_server::auth::invites::create(&inn.db, "")
        .await
        .unwrap();
    let body = sign_up_body(token.expose(), "wren@inn.example");
    assert_eq!(guest.post("/api/auth/sign-up", body).await.0, 200);
    let shown = guest.get("/api/relay/models").await.1;
    assert_eq!(shown.as_array().unwrap().len(), 1);
    sqlx::query("UPDATE services SET kind = 'anthropic'")
        .execute(&inn.db)
        .await
        .unwrap();
    let shown = guest.get("/api/relay/models").await.1;
    assert_eq!(shown, json!([]));
}

#[tokio::test]
async fn changing_a_service_takes_a_fresh_proof() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let id = add(&mut desk, "https://ai.example/v1").await;
    sqlx::query("UPDATE admin_sessions SET confirmed_at = 1")
        .execute(&inn.db)
        .await
        .unwrap();
    let keep = json!({ "type": "keep" });
    let address = "https://ai.example/v1";
    for (path, body) in [
        (
            SERVICES,
            json!({ "settings": settings(address), "key": null }),
        ),
        (
            CHANGE,
            json!({ "id": id, "settings": settings(address), "key": keep }),
        ),
        (REMOVE, json!({ "id": id })),
    ] {
        let (status, answer) = desk.post(path, body).await;
        assert_eq!(
            (status, &answer["code"]),
            (403, &json!("confirm_needed")),
            "{path}"
        );
    }
    let mut stranger = Browser::admin(&inn);
    assert_eq!(stranger.get(SERVICES).await.0, 401);
    for path in [
        SERVICES,
        CHANGE,
        REMOVE,
        AVAILABLE,
        MODELS,
        CHANGE_MODEL,
        REMOVE_MODEL,
    ] {
        assert_eq!(stranger.post(path, json!({})).await.0, 401, "{path}");
    }
}
