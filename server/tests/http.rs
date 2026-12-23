//! Whole-server checks that every later piece must keep passing.

#[allow(dead_code)]
mod common;

use axum::{
    Router,
    body::Body,
    http::{Request, Response, StatusCode, header},
};
use common::{ADMIN_ORIGIN, ORIGIN, inn};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn get(router: &Router, path: &str) -> Response<Body> {
    let request = Request::get(path).body(Body::empty()).unwrap();
    router.clone().oneshot(request).await.unwrap()
}

async fn text(response: Response<Body>) -> String {
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    String::from_utf8(bytes.to_vec()).unwrap()
}

#[tokio::test]
async fn pages_and_api_answer_where_expected() {
    let inn = inn(false).await;
    for (path, expected) in [
        ("/", "the app page"),
        ("/chats/42", "the app page"),
        ("/assets/main-1a2b.js", "app"),
        ("/admin", "the admin page"),
        ("/admin/", "the admin page"),
        ("/admin/users", "the admin page"),
        ("/admin/assets/main-1a2b.js", "admin"),
    ] {
        let response = get(&inn.app, path).await;
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_eq!(text(response).await, expected, "{path}");
    }
    for path in ["/api/health", "/admin/api/health"] {
        assert!(text(get(&inn.app, path).await).await.contains("version"));
    }
    for path in ["/api/nope", "/admin/api/nope", "/assets/nope.js"] {
        let status = get(&inn.app, path).await.status();
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn a_separate_admin_listener_hides_admin_from_the_public_one() {
    let inn = inn(true).await;
    let admin = inn.admin.as_ref().unwrap();
    for path in [
        "/admin",
        "/admin/",
        "/admin/users",
        "/admin/api/health",
        "/admin/assets/main-1a2b.js",
    ] {
        let public = get(&inn.app, path).await.status();
        assert_eq!(public, StatusCode::NOT_FOUND, "public {path}");
        assert_eq!(get(admin, path).await.status(), StatusCode::OK, "{path}");
    }
    // Someone probing for it still leaves a log line and gets the headers.
    let headers = get(&inn.app, "/admin").await.headers().clone();
    assert!(headers.contains_key("x-request-id"));
    assert!(headers.contains_key(header::CONTENT_SECURITY_POLICY));
    for path in ["/", "/api/health"] {
        let status = get(admin, path).await.status();
        assert_eq!(status, StatusCode::NOT_FOUND, "admin listener {path}");
    }
}

#[tokio::test]
async fn every_answer_carries_the_security_headers() {
    let inn = inn(false).await;
    for path in ["/", "/api/health", "/api/nope", "/admin", "/admin/api/nope"] {
        let response = get(&inn.app, path).await;
        let headers = response.headers();
        let policy = headers[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert!(policy.starts_with("default-src 'none'"), "{path}");
        assert!(!policy.contains("unsafe-inline"), "{path}");
        assert_eq!(headers[header::REFERRER_POLICY], "no-referrer", "{path}");
        // The vault's keys could leave the page without it: docs/vault-format.md.
        let opener = headers.get("cross-origin-opener-policy");
        assert!(opener.is_some_and(|value| value == "same-origin"), "{path}");
        assert!(headers.contains_key(header::STRICT_TRANSPORT_SECURITY));
        assert_eq!(
            policy.contains("wasm-unsafe-eval"),
            !path.starts_with("/admin"),
            "{path}"
        );
    }
    // The admin page has no reason to talk to any AI service.
    for (path, allowed) in [("/", true), ("/admin", false)] {
        let response = get(&inn.app, path).await;
        let policy = response.headers()[header::CONTENT_SECURITY_POLICY].clone();
        let policy = policy.to_str().unwrap();
        for origin in ["https://openrouter.ai", "https://llm.example"] {
            assert_eq!(policy.contains(origin), allowed, "{path} {origin}");
        }
    }
    let asset = get(&inn.app, "/assets/main-1a2b.js").await;
    let cache = asset.headers()[header::CACHE_CONTROL].to_str().unwrap();
    assert!(cache.contains("immutable"));
    let api = get(&inn.app, "/api/health").await;
    assert_eq!(api.headers()[header::CACHE_CONTROL], "no-store");
}

#[tokio::test]
async fn a_compressed_copy_goes_to_browsers_that_take_it() {
    let inn = inn(false).await;
    for (takes, expected) in [("gzip, br", "smaller"), ("identity", "app")] {
        let request = Request::get("/assets/main-1a2b.js")
            .header(header::ACCEPT_ENCODING, takes)
            .body(Body::empty())
            .unwrap();
        let response = inn.app.clone().oneshot(request).await.unwrap();
        let encoding = response.headers().get(header::CONTENT_ENCODING);
        assert_eq!(encoding.is_some(), takes != "identity");
        // Or a proxy that keeps copies would hand the small one to everybody.
        let vary = response.headers().get(header::VARY).unwrap();
        assert_eq!(vary, "accept-encoding");
        assert_eq!(response.headers()[header::CONTENT_TYPE], "text/javascript");
        assert_eq!(text(response).await, expected);
    }
}

#[tokio::test]
async fn other_websites_cannot_change_anything() {
    let inn = inn(false).await;
    let post = async |path: &str, origin: Option<&str>| {
        let mut request = Request::post(path);
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        let request = request.body(Body::empty()).unwrap();
        inn.app.clone().oneshot(request).await.unwrap().status()
    };
    // The route does not exist, so 404 means the request was let through.
    for (path, own, other) in [
        ("/api/nope", ORIGIN, ADMIN_ORIGIN),
        ("/admin/api/nope", ADMIN_ORIGIN, ORIGIN),
    ] {
        assert_eq!(post(path, Some(own)).await, StatusCode::NOT_FOUND);
        for origin in [
            None,
            Some("null"),
            Some("https://evil.example"),
            Some(other),
        ] {
            assert_eq!(post(path, origin).await, StatusCode::FORBIDDEN);
        }
    }
}
