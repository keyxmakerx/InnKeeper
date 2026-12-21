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
use common::{ORIGIN, inn};
use inn_protocol::SEALED_OVERHEAD;
use serde_json::json;
use tower::ServiceExt;
use uuid::Uuid;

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
    const MARK: &str = "zebra-marker-7731";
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
                .header(header::COOKIE, format!("session={MARK}"))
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

    // The record store, as a signed-in user. Text that skipped the vault must be
    // turned away, and ids must stay out of the log.
    let app = inn.signed_in().await;
    let id = Uuid::new_v4();
    let write = |blob: &[u8]| {
        json!({ "writes": [{
            "id": id, "collection": "message", "parent": null, "base_version": 0,
            "blob": BASE64_STANDARD.encode(blob),
        }]})
        .to_string()
        .into_bytes()
    };
    let sealed = [0x21; SEALED_OVERHEAD + 256];
    let long = MARK.repeat(5000);
    let ids = id.to_string();
    let query = json!({ "collection": "chat", "parent": id, "before": null, "limit": null });
    for (method, path, picture, body, status) in [
        ("GET", "/api/records/changes", MARK, vec![], 200),
        (
            "GET",
            "/api/records/changes?since=zebra-marker-7731",
            MARK,
            vec![],
            400,
        ),
        (
            "POST",
            "/api/records/list",
            MARK,
            json!({ "parent": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/records/list",
            MARK,
            query.to_string().into(),
            200,
        ),
        ("POST", "/api/records/batch", MARK, MARK.into(), 400),
        (
            "POST",
            "/api/records/batch",
            MARK,
            json!({ "writes": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/records/batch",
            MARK,
            write(MARK.as_bytes()),
            400,
        ),
        (
            "POST",
            "/api/records/batch",
            MARK,
            write(long.as_bytes()),
            400,
        ),
        (
            "POST",
            "/api/records/batch",
            MARK,
            write(&long.as_bytes()[..SEALED_OVERHEAD + 256]),
            400,
        ),
        ("POST", "/api/records/batch", MARK, write(&sealed), 204),
        ("POST", "/api/records/batch", MARK, write(&sealed), 409),
        ("PUT", "/api/blobs", MARK, sealed.to_vec(), 400),
        ("PUT", "/api/blobs", &ids, long.clone().into(), 400),
        ("PUT", "/api/blobs", &ids, sealed.to_vec(), 204),
        (
            "POST",
            "/api/blobs/get",
            MARK,
            json!({ "id": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/blobs/get",
            MARK,
            json!({ "id": id }).to_string().into(),
            200,
        ),
        (
            "POST",
            "/api/blobs/delete",
            MARK,
            json!({ "id": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/blobs/delete",
            MARK,
            json!({ "id": id }).to_string().into(),
            204,
        ),
    ] {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::ORIGIN, ORIGIN)
            .header("x-picture-id", picture)
            .header("x-record-id", &ids)
            .body(Body::from(body))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), status, "{method} {path}");
    }

    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("request"), "the log was not captured");
    for private in [MARK, &ids, &id.simple().to_string()] {
        common::leaks::assert_absent("the log", logged.as_bytes(), private);
    }
    common::routes::assert_all_answered(&logged);

    let data: PathBuf = inn.dir.path().join("data");
    for entry in fs::read_dir(data).unwrap() {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        common::leaks::assert_absent(&path.display().to_string(), &bytes, MARK);
    }
}
