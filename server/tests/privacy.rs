//! Proof that content stays out of the logs and off the disk.
//!
//! Keep this the only test in the file. It captures the log of the whole
//! process, including database worker threads.

#[allow(dead_code)]
mod common;

use std::{
    fs,
    io::{self, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::{
    body::Body,
    http::{Method, Request, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{Browser, ORIGIN, blob, inn, sign_up_body};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use tower::ServiceExt;

/// Three by two pixels.
const PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";

/// Collects everything written to the log.
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Sends marked text through every place a request can carry it. New routes
/// must be added here with their bodies.
#[tokio::test]
async fn nothing_a_user_sends_reaches_the_logs_or_the_disk() {
    const MARK: &str = "zebra-marker-7731";
    const EMAIL_MARK: &str = "heron-marker-5502";
    let log = Captured::default();
    let writer = log.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_writer(move || writer.clone())
        .finish();
    tracing::subscriber::set_global_default(subscriber).unwrap();

    let inn = inn(false).await;
    for path in ["/api/health", "/api", "/admin/api", "/admin", ""] {
        for method in [
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::from_bytes(MARK.as_bytes()).unwrap(),
        ] {
            let request = Request::builder()
                .method(method)
                .uri(format!("{path}/{MARK}?q={MARK}"))
                .header(header::ORIGIN, ORIGIN)
                .header(header::COOKIE, format!("__Host-innkeeper={MARK}"))
                .header(header::AUTHORIZATION, format!("Bearer {MARK}"))
                .header(header::USER_AGENT, MARK)
                .body(Body::from(format!("{{\"text\":\"{MARK}\"}}")))
                .unwrap();
            inn.app.clone().oneshot(request).await.unwrap();
        }
    }

    // Every accounts route, first with the mark in each field, then for real
    // with the mark only in the email. An email may be stored but not logged.
    let mut browser = Browser::new(&inn);
    let marked = json!({
        "invite": MARK, "email": MARK, "proof": MARK, "adult": MARK, "id": MARK,
        "trust_device": MARK, "keys": MARK,
        "key": { "id": MARK, "vault": MARK, "kind": MARK, "blob": MARK },
        "password": { "kdf": MARK, "salt": MARK, "proof": MARK },
    });
    let posts = [
        "/api/auth/invite",
        "/api/auth/sign-up",
        "/api/auth/password/hint",
        "/api/auth/password/sign-in",
        "/api/auth/password/change",
        "/api/auth/confirm/password",
        "/api/auth/recovery/change",
        "/api/auth/sessions/end",
        "/api/auth/sessions/end-others",
        "/api/auth/sign-out",
    ];
    let gets = ["/api/auth/session", "/api/auth/sessions"];
    for signed_in in [false, true] {
        if signed_in {
            let invite = invites::create(&inn.db).await.unwrap();
            let email = format!("{EMAIL_MARK}@inn.example");
            let body = sign_up_body(invite.expose(), &email);
            assert_eq!(browser.post("/api/auth/sign-up", body).await.0, 200);
            let again = invites::create(&inn.db).await.unwrap();
            let body = sign_up_body(again.expose(), &email);
            assert_eq!(browser.post("/api/auth/sign-up", body).await.0, 409);
            for proof in [blob(1, 32), blob(9, 32)] {
                let body = json!({ "email": email, "proof": proof, "trust_device": true });
                browser.post("/api/auth/password/sign-in", body).await;
            }
            let body = json!({ "email": email });
            browser.post("/api/auth/password/hint", body).await;
        }
        for path in gets {
            browser.get(path).await;
        }
        browser.put("/api/auth/session/key", marked.clone()).await;
        // Sign-out is last, so that the others are asked by a signed-in user.
        for path in posts {
            browser.post(path, marked.clone()).await;
        }
    }

    // The library. What is published may be stored, but never logged. What was
    // refused may be neither.
    const PUBLIC_MARK: &str = "otter-marker-2264";
    let mut reader = Browser::new(&inn);
    let invite = invites::create(&inn.db).await.unwrap();
    let body = sign_up_body(invite.expose(), "reader@inn.example");
    assert_eq!(reader.post("/api/auth/sign-up", body).await.0, 200);
    let pen = json!({ "name": PUBLIC_MARK });
    let (status, pen) = reader.post("/api/library/creators/add", pen).await;
    assert_eq!(status, 200);
    let picture = BASE64_STANDARD.decode(PICTURE).unwrap();
    let (status, uploaded) = reader
        .send_bytes(Method::PUT, "/api/library/pictures", picture)
        .await;
    assert_eq!(status, 200);
    let uploaded: Value = serde_json::from_slice(&uploaded).unwrap();
    let picture = BASE64_STANDARD.decode(PICTURE).unwrap();
    let (_, spare) = reader
        .send_bytes(Method::PUT, "/api/library/pictures", picture)
        .await;
    let spare: Value = serde_json::from_slice(&spare).unwrap();
    let mut item = json!({
        "update": null, "creator": pen["id"], "kind": "scene", "name": PUBLIC_MARK,
        "summary": PUBLIC_MARK, "tags": [PUBLIC_MARK], "explicit": false,
        "pictures": [uploaded["id"]], "picture": 0, "note": PUBLIC_MARK,
        "story": { "pieces": [{
            "name": PUBLIC_MARK, "character": false, "age": null, "picture": null,
            "sections": [{ "title": PUBLIC_MARK, "text": PUBLIC_MARK, "spoiler": true }],
        }] },
    });
    let (status, published) = reader.post("/api/library/publish", item.clone()).await;
    assert_eq!(status, 200);
    item["private_note"] = MARK.into();
    assert_eq!(reader.post("/api/library/publish", item).await.0, 400);
    let id = json!({ "id": published["id"] });
    for path in ["catalogue?since=0", "mine"] {
        assert_eq!(reader.get(&format!("/api/library/{path}")).await.0, 200);
    }
    for (path, body) in [
        ("item", id.clone()),
        ("picture", json!({ "id": uploaded["id"] })),
        (
            "report",
            json!({ "id": published["id"], "reason": "other" }),
        ),
        (
            "creators/rename",
            json!({ "id": pen["id"], "name": "otter marker 2264" }),
        ),
        ("withdraw", id),
        ("pictures/discard", json!({ "id": spare["id"] })),
        ("creators/delete", json!({ "id": pen["id"] })),
    ] {
        let (status, _) = reader.post(&format!("/api/library/{path}"), body).await;
        assert!(matches!(status, 200 | 204), "{path}: {status}");
    }
    let marked = json!({ "id": MARK, "name": MARK, "reason": MARK, "update": MARK });
    for path in [
        "item",
        "picture",
        "report",
        "creators/add",
        "creators/rename",
        "creators/delete",
        "withdraw",
        "pictures/discard",
        "publish",
    ] {
        reader
            .post(&format!("/api/library/{path}"), marked.clone())
            .await;
    }
    let bytes = MARK.as_bytes().to_vec();
    reader
        .send_bytes(Method::PUT, "/api/library/pictures", bytes)
        .await;
    reader
        .get(&format!("/api/library/catalogue?since={MARK}"))
        .await;

    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("request"), "the log was not captured");
    assert!(!logged.contains(MARK), "content reached the log");
    assert!(!logged.contains(EMAIL_MARK), "an email reached the log");
    assert!(
        !logged.contains(PUBLIC_MARK),
        "a published item reached the log"
    );

    let data: PathBuf = inn.dir.path().join("data");
    for entry in fs::read_dir(data).unwrap() {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        let found = bytes.windows(MARK.len()).any(|w| w == MARK.as_bytes());
        assert!(!found, "content reached {}", path.display());
    }
}
