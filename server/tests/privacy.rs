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
use common::{Browser, Inn, ORIGIN, blob, inn, key, sign_up_body};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const MARK: &str = "zebra-marker-7731";
const EMAIL_MARK: &str = "heron-marker-5502";
/// Inside the sign-in half of a password.
const PROOF_MARK: &str = "otter-marker-4410";

/// In what someone publishes, which may be stored but not logged.
const PUBLIC_MARK: &str = "badger-marker-2264";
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
/// must be added here with a call that succeeds: `routes::assert_all_answered`
/// fails until they are.
#[tokio::test]
async fn nothing_a_user_sends_reaches_the_logs_or_the_disk() {
    let log = Captured::default();
    let writer = log.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_writer(move || writer.clone())
        .with_ansi(false)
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

    for path in ["/api/health", "/admin/api/health"] {
        let request = Request::builder()
            .uri(format!("{path}?q={MARK}"))
            .header(header::COOKIE, format!("session={MARK}"))
            .header(header::USER_AGENT, MARK)
            .body(Body::from(MARK))
            .unwrap();
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200, "{path}");
    }
    refused_account_calls(&mut Browser::new(&inn)).await;
    real_account_calls(&inn).await;
    library_calls(&inn).await;

    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("request"), "the log was not captured");
    for mark in [MARK, EMAIL_MARK, PROOF_MARK, PUBLIC_MARK] {
        common::leaks::assert_absent("the log", logged.as_bytes(), mark);
    }
    common::routes::assert_all_answered(&logged);

    let data: PathBuf = inn.dir.path().join("data");
    for entry in fs::read_dir(data).unwrap() {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        // An email may be stored. What someone writes may not, and neither may
        // the half of a password that signs in.
        for mark in [MARK, PROOF_MARK] {
            common::leaks::assert_absent(&path.display().to_string(), &bytes, mark);
        }
    }
}

/// Every accounts route that reads a body, with the mark in each field.
async fn refused_account_calls(browser: &mut Browser) {
    let marked = json!({
        "invite": MARK, "email": MARK, "proof": MARK, "adult": MARK, "id": MARK,
        "trust_device": MARK, "keys": MARK,
        "key": { "id": MARK, "vault": MARK, "kind": MARK, "blob": MARK },
        "password": { "kdf": MARK, "salt": MARK, "proof": MARK },
    });
    for path in [
        "/api/auth/invite",
        "/api/auth/sign-up",
        "/api/auth/password/hint",
        "/api/auth/password/sign-in",
        "/api/auth/password/change",
        "/api/auth/confirm/password",
        "/api/auth/recovery/change",
        "/api/auth/sessions/end",
    ] {
        let status = browser.post(path, marked.clone()).await.0;
        assert!((400..500).contains(&status), "{path}");
    }
    let status = browser.put("/api/auth/session/key", marked).await.0;
    assert!((400..500).contains(&status));
}

/// Every accounts route used for real. The email and the sign-in half carry
/// marks of their own, and each body carries the content mark in a field that
/// the server does not know.
async fn real_account_calls(inn: &Inn) {
    let email = format!("{EMAIL_MARK}@inn.example");
    let mut proof = PROOF_MARK.as_bytes().to_vec();
    proof.resize(32, 0);
    let proof = BASE64_STANDARD.encode(proof);

    let post = async |browser: &mut Browser, path: &str, mut body: Value| {
        body["note"] = MARK.into();
        let (status, answer) = browser.post(&format!("/api/auth/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
        answer
    };
    let mut browser = Browser::new(inn);
    let invite = invites::create(&inn.db).await.unwrap();
    post(&mut browser, "invite", json!({ "invite": invite.expose() })).await;
    let mut sign_up = sign_up_body(invite.expose(), &email);
    sign_up["password"]["proof"] = proof.clone().into();
    let account = post(&mut browser, "sign-up", sign_up).await;
    let vault: Uuid = account["vault"].as_str().unwrap().parse().unwrap();
    // Again as a signed-in user, whose bodies are read further.
    refused_account_calls(&mut browser).await;

    post(&mut browser, "password/hint", json!({ "email": email })).await;
    let sign_in = json!({ "email": email, "proof": proof, "trust_device": true });
    let mut other = Browser::new(inn);
    post(&mut other, "password/sign-in", sign_in.clone()).await;
    let answer = browser.get("/api/auth/sessions").await;
    assert_eq!(answer.0, 200);
    let sessions = answer.1;
    let sessions = sessions.as_array().unwrap();
    let elsewhere = sessions.iter().find(|s| s["current"] == false).unwrap();
    post(
        &mut browser,
        "sessions/end",
        json!({ "id": elsewhere["id"] }),
    )
    .await;
    post(&mut browser, "sessions/end-others", json!({})).await;

    let copy = json!({ "key": { "vault": vault, "blob": blob(5, 95) }, "note": MARK });
    assert_eq!(browser.put("/api/auth/session/key", copy).await.0, 204);
    assert_eq!(browser.get("/api/auth/session").await.0, 200);

    post(&mut browser, "confirm/password", json!({ "proof": proof })).await;
    let recovery = json!({ "key": key("recovery", vault, 6) });
    post(&mut browser, "recovery/change", recovery).await;
    let change = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": proof },
        "key": key("password", vault, 6),
    });
    post(&mut browser, "password/change", change).await;
    post(&mut browser, "sign-out", json!({})).await;

    // A wrong password and a taken email take other paths through the code.
    let mut wrong = sign_in;
    wrong["proof"] = blob(9, 32).into();
    assert_eq!(
        browser.post("/api/auth/password/sign-in", wrong).await.0,
        401
    );
    let invite = invites::create(&inn.db).await.unwrap();
    let taken = sign_up_body(invite.expose(), &email);
    assert_eq!(browser.post("/api/auth/sign-up", taken).await.0, 409);
}

/// Every library route, first refused with the content mark and then for real
/// with the mark for published text.
async fn library_calls(inn: &Inn) {
    let mut reader = Browser::new(inn);
    let invite = invites::create(&inn.db).await.unwrap();
    let body = sign_up_body(invite.expose(), "reader@inn.example");
    assert_eq!(reader.post("/api/auth/sign-up", body).await.0, 200);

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
        let path = format!("/api/library/{path}");
        assert_eq!(reader.post(&path, marked.clone()).await.0, 400, "{path}");
    }
    let pictures = "/api/library/pictures";
    let bytes = MARK.as_bytes().to_vec();
    assert_eq!(reader.send_bytes(Method::PUT, pictures, bytes).await.0, 400);
    let wrong = format!("/api/library/catalogue?since={MARK}");
    assert_eq!(reader.get(&wrong).await.0, 400);

    let mut uploaded = Vec::new();
    for _ in 0..2 {
        let bytes = BASE64_STANDARD.decode(PICTURE).unwrap();
        let (status, answer) = reader.send_bytes(Method::PUT, pictures, bytes).await;
        assert_eq!(status, 200);
        let answer: Value = serde_json::from_slice(&answer).unwrap();
        uploaded.push(json!({ "id": answer["id"] }));
    }
    let pen = json!({ "name": PUBLIC_MARK });
    let (status, pen) = reader.post("/api/library/creators/add", pen).await;
    assert_eq!(status, 200);
    let mut item = json!({
        "update": null, "creator": pen["id"], "level": "edge", "themes": [PUBLIC_MARK],
        "pictures": [uploaded[0]["id"]], "note": PUBLIC_MARK,
        "story": { "kinds": [], "body": "lorebook", "books": [{
            "name": PUBLIC_MARK, "summary": PUBLIC_MARK, "picture": 0,
            "tags": [PUBLIC_MARK], "look_back": null, "owner": null, "pieces": [],
        }] },
    });
    let (status, published) = reader.post("/api/library/publish", item.clone()).await;
    assert_eq!(status, 200);
    item["private_note"] = MARK.into();
    assert_eq!(reader.post("/api/library/publish", item).await.0, 400);

    for path in ["catalogue?since=0", "mine"] {
        assert_eq!(reader.get(&format!("/api/library/{path}")).await.0, 200);
    }
    let id = json!({ "id": published["id"] });
    for (path, body) in [
        ("item", id.clone()),
        ("picture", uploaded[0].clone()),
        ("pictures/discard", uploaded[1].clone()),
        (
            "report",
            json!({ "id": published["id"], "reason": "other" }),
        ),
        (
            "creators/rename",
            json!({ "id": pen["id"], "name": "badger marker 2264" }),
        ),
        ("withdraw", id),
        ("creators/delete", json!({ "id": pen["id"] })),
    ] {
        let (status, _) = reader.post(&format!("/api/library/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
    }
}
