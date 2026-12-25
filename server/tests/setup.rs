//! A new server, from its first visitor to the first admin.

#![allow(clippy::disallowed_methods)]

#[allow(dead_code)]
mod common;

use axum::{
    Router,
    body::Body,
    http::{Request, Response, header},
};
use common::{Browser, Inn, ORIGIN, SETUP_CODE, inn_in, new_inn, set_up_server, totp};
use innkeeper_server::auth::setup;
use serde_json::{Value, json};
use tower::ServiceExt;

const KEEPER: &str = "keeper@desk.example";
const BEGIN: &str = "/admin/api/setup/begin";
const START: &str = "/admin/api/setup/account/start";
const FINISH: &str = "/admin/api/setup/account/finish";

async fn get(router: &Router, path: &str) -> Response<Body> {
    let request = Request::get(path).body(Body::empty()).unwrap();
    router.clone().oneshot(request).await.unwrap()
}

async fn leads_to(router: &Router, path: &str) -> Option<String> {
    let response = get(router, path).await;
    let to = response.headers().get(header::LOCATION)?;
    // Browsers remember other redirects after the setup is over.
    assert_eq!(response.status(), 307);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    Some(to.to_str().unwrap().to_owned())
}

#[tokio::test]
async fn every_page_leads_to_the_setup_and_nothing_else_answers() {
    let inn = new_inn(false, |_| {}).await;
    for path in ["/", "/join", "/chats/42", "/assets/main-1a2b.js", "/adminx"] {
        assert_eq!(
            leads_to(&inn.app, path).await.as_deref(),
            Some("/admin"),
            "{path}"
        );
    }
    for path in ["/admin", "/admin/", "/admin/assets/main-1a2b.js"] {
        assert_eq!(get(&inn.app, path).await.status(), 200, "{path}");
    }
    assert_eq!(get(&inn.app, "/api/health").await.status(), 200);

    let mut page = Browser::new(&inn);
    let state = page.get("/admin/api/setup").await;
    assert_eq!(state, (200, json!({ "done": false, "at": null })));
    for path in [
        "/api/auth/sign-up",
        "/api/auth/password/sign-in",
        "/api/relay/chat",
        "/api/records",
        "/admin/api/auth/sign-in",
        "/admin/api/auth/setup/start",
        "/admin/api/auth/setup/finish",
        "/admin/api/invites",
    ] {
        assert_eq!(page.post(path, json!({})).await.0, 404, "{path}");
    }
}

#[tokio::test]
async fn an_admin_address_of_its_own_is_the_only_one_for_the_setup() {
    let inn = new_inn(true, |config| {
        config.origin_set = true;
        config.origin = ORIGIN.into();
        config.admin_origin = common::ADMIN_ORIGIN.into();
    })
    .await;
    let desk = inn.admin.as_ref().unwrap();
    assert_eq!(
        leads_to(&inn.app, "/").await.as_deref(),
        Some("https://desk.example/admin")
    );
    for path in ["/admin", "/admin/api/setup"] {
        assert_eq!(get(&inn.app, path).await.status(), 404, "{path}");
        assert_eq!(get(desk, path).await.status(), 200, "{path}");
    }
    let mut elsewhere = Browser::admin(&inn);
    elsewhere.origin = ORIGIN;
    let code = json!({ "code": SETUP_CODE });
    assert_eq!(elsewhere.post(BEGIN, code).await.0, 403);
    let mut page = Browser::admin(&inn);
    assert_eq!(set_up_server(&mut page, SETUP_CODE, KEEPER).await.0, 200);
    // What is kept is the address of the app.
    let kept = setup::origin(&inn.db).await.unwrap();
    assert_eq!(kept.as_deref(), Some(ORIGIN));
}

#[tokio::test]
async fn the_first_admin_ends_the_setup_for_good() {
    let inn = new_inn(false, |_| {}).await;
    let mut page = Browser::new(&inn);
    assert_eq!(set_up_server(&mut page, SETUP_CODE, KEEPER).await.0, 200);
    // The cookie is already the one for the encrypted address.
    assert!(page.cookies().contains("__Secure-innkeeper-admin="));
    assert_eq!(
        setup::origin(&inn.db).await.unwrap().as_deref(),
        Some(ORIGIN)
    );
    inn.state.restart.asked().await;

    // The same routers are there until the restart, and refuse.
    assert_eq!(page.post(START, json!({})).await.0, 404);
    let begun = page.post(BEGIN, json!({ "code": SETUP_CODE })).await.1;
    page.setup = Some(begun["token"].as_str().unwrap().into());
    assert_eq!(page.post(START, json!({})).await.0, 404);

    // Not even without any admin.
    sqlx::query("DELETE FROM admins")
        .execute(&inn.db)
        .await
        .unwrap();
    assert!(setup::is_done(&inn.db).await.unwrap());
    let Inn { dir, db, .. } = inn;
    db.close().await;
    let after = inn_in(dir, false).await;
    let state = Browser::admin(&after).get("/admin/api/setup").await;
    assert_eq!(state, (200, json!({ "done": true, "at": null })));
}

/// Every step has to come from the address where the code was entered.
#[tokio::test]
async fn a_token_works_only_where_it_was_made_and_only_the_last_one() {
    let inn = new_inn(false, |_| {}).await;
    let mut page = Browser::new(&inn);
    let code = json!({ "code": format!("  {SETUP_CODE}\n") });
    let begin = async |page: &mut Browser| {
        let (status, begun) = page.post(BEGIN, code.clone()).await;
        assert_eq!(status, 200);
        Some(begun["token"].as_str().unwrap().to_owned())
    };
    let first = begin(&mut page).await;
    let second = begin(&mut page).await;
    assert_eq!(page.post(START, json!({})).await.0, 404, "without a token");
    page.setup = first;
    assert_eq!(page.post(START, json!({})).await.0, 404, "replaced");
    page.setup = second;
    page.origin = "https://other.example";
    assert_eq!(page.post(START, json!({})).await.0, 404, "another address");
    page.origin = ORIGIN;

    let (_, old) = page.post(START, json!({})).await;
    let (_, new) = page.post(START, json!({})).await;
    let finish = |started: &Value| {
        json!({
            "email": KEEPER, "password": common::ADMIN_PASSWORD,
            "totp": totp(started["secret"].as_str().unwrap(), 0),
            "agreement": common::agreement(),
        })
    };
    let mut without = finish(&new);
    without["agreement"]["adult"] = false.into();
    assert_eq!(page.post(FINISH, without).await.0, 403);
    assert_eq!(page.post(FINISH, finish(&old)).await.0, 400);
    assert!(!setup::is_done(&inn.db).await.unwrap());
    assert_eq!(page.post(FINISH, finish(&new)).await.0, 200);
    assert_eq!(page.post(FINISH, finish(&new)).await.0, 404);
}

/// A website that points its own name at the server has no certificate for it,
/// so it gets no further than plain http.
#[tokio::test]
async fn only_an_encrypted_address_can_set_the_server_up() {
    let inn = new_inn(false, |_| {}).await;
    let mut page = Browser::new(&inn);
    for (origin, status) in [
        ("http://192.168.1.20:8080", 403),
        ("http://inn.example", 403),
        ("null", 403),
        ("https://inn.example/", 403),
        ("https://Inn.Example", 403),
        ("https://inn.example:443", 403),
        ("http://localhost:8080", 200),
        ("https://inn.example:8443", 200),
    ] {
        page.origin = origin;
        let code = json!({ "code": SETUP_CODE });
        assert_eq!(page.post(BEGIN, code).await.0, status, "{origin}");
    }
    let without = Request::post(BEGIN)
        .body(Body::from(json!({ "code": SETUP_CODE }).to_string()))
        .unwrap();
    let answer = inn.app.clone().oneshot(without).await.unwrap();
    assert_eq!(answer.status(), 403);
}

#[tokio::test]
async fn guessing_the_code_is_slowed_for_everyone_together() {
    let inn = new_inn(false, |_| {}).await;
    let mut page = Browser::new(&inn);
    for guess in 0..5 {
        page.address = Some(format!("203.0.113.{guess}"));
        let wrong = json!({ "code": "seven brass kettle" });
        assert_eq!(page.post(BEGIN, wrong).await.0, 401);
    }
    page.address = Some("203.0.113.99".into());
    let (status, _) = page.post(BEGIN, json!({ "code": SETUP_CODE })).await;
    assert_eq!(status, 429);
    assert!(page.last_headers.contains_key(header::RETRY_AFTER));
}
