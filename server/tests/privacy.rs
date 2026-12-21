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
use common::{Browser, ORIGIN, blob, inn, sign_up_body};
use innkeeper_server::auth::invites;
use serde_json::json;
use tower::ServiceExt;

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

    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("request"), "the log was not captured");
    assert!(!logged.contains(MARK), "content reached the log");
    assert!(!logged.contains(EMAIL_MARK), "an email reached the log");

    let data: PathBuf = inn.dir.path().join("data");
    for entry in fs::read_dir(data).unwrap() {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        let found = bytes.windows(MARK.len()).any(|w| w == MARK.as_bytes());
        assert!(!found, "content reached {}", path.display());
    }
}
