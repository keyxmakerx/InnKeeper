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
use common::{ORIGIN, inn, service, user};
use http_body_util::BodyExt;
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
/// must be added here with a call that succeeds: `routes::assert_all_answered`
/// fails until they are.
#[tokio::test]
async fn nothing_a_user_sends_reaches_the_logs_or_the_disk() {
    const MARK: &str = "zebra-marker-7731";
    const KEY: &str = "sk-walrus-5520";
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

    // The relay: a reply, and a refusal, that both quote the prompt.
    let user = user(&inn).await;
    for (status, reply) in [
        (
            200,
            format!(
                "data: {{\"choices\":[{{\"delta\":{{\"content\":\"{MARK}\"}},\"finish_reason\":\"stop\"}}]}}\n\ndata: [DONE]\n\n"
            ),
        ),
        (200, format!("data: {{\"broken {MARK}\n\n")),
        (
            400,
            format!("{{\"error\":{{\"message\":\"cannot answer: {MARK}\"}}}}"),
        ),
        (500, format!("<p>{MARK}</p>")),
    ] {
        let fake = service::start(status, reply.clone()).await;
        let model = service::offer(&inn, &fake, KEY).await;
        let body = service::chat_body(&model, MARK);
        let request = service::request(user, body);
        let response = inn.app.clone().oneshot(request).await.unwrap();
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        let answer = String::from_utf8(answer.to_vec()).unwrap();
        // Proves the text really went out and came back.
        assert!(fake.last_body().contains(MARK));
        if reply.contains("choices") {
            assert!(answer.contains(MARK));
        }
    }
    let broken = service::request(user, format!("{{\"model\":\"{MARK}\"}}"));
    inn.app.clone().oneshot(broken).await.unwrap();

    let models = Request::get(format!("/api/relay/models?q={MARK}"))
        .extension(user)
        .body(Body::from(MARK))
        .unwrap();
    let response = inn.app.clone().oneshot(models).await.unwrap();
    assert_eq!(response.status(), 200);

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

    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("request"), "the log was not captured");
    for mark in [MARK, KEY] {
        common::leaks::assert_absent("the log", logged.as_bytes(), mark);
    }
    common::routes::assert_all_answered(&logged);

    let data: PathBuf = inn.dir.path().join("data");
    for entry in fs::read_dir(data).unwrap() {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        for mark in [MARK, KEY] {
            common::leaks::assert_absent(&path.display().to_string(), &bytes, mark);
        }
    }
}
