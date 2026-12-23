//! Large bodies and large answers take memory, so each has a place, and one person
//! cannot take them all.

#[allow(dead_code)]
mod common;

use std::{
    collections::BTreeSet,
    convert::Infallible,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::{
    Router,
    body::{Body, Bytes},
    http::{Request, header},
    response::Response,
};
use common::{ORIGIN, VAULT, blob, inn, routes, sealed_in};
use futures_util::stream;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio::time::{sleep, timeout};
use tower::ServiceExt;
use uuid::Uuid;

const PIECE: usize = 16 << 10;

/// A body in pieces of 16 KB, and how many of them were read.
fn counted(pieces: usize) -> (Body, Arc<AtomicUsize>) {
    let read = Arc::new(AtomicUsize::new(0));
    let count = read.clone();
    let body = Body::from_stream(stream::unfold(0, move |sent| {
        let count = count.clone();
        async move {
            count.store(sent, Ordering::Relaxed);
            let piece = Bytes::from(vec![b' '; PIECE]);
            (sent < pieces).then_some((Ok::<_, Infallible>(piece), sent + 1))
        }
    }));
    (body, read)
}

/// A body that sends a little now and then and never ends.
fn endless() -> Body {
    Body::from_stream(stream::unfold((), async |()| {
        sleep(Duration::from_secs(1)).await;
        Some((Ok::<_, Infallible>(Bytes::from_static(b" ")), ()))
    }))
}

fn request(method: &str, path: &str, body: Body) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(path)
        .header(header::ORIGIN, ORIGIN)
        .body(body)
        .unwrap()
}

async fn ask(app: &Router, path: &str, body: Value) -> Response {
    let request = request("POST", path, Body::from(body.to_string()));
    app.clone().oneshot(request).await.unwrap()
}

/// Holds as many places as this route gives one person.
async fn hold(app: &Router, method: &'static str, path: &'static str) {
    for _ in 0..2 {
        tokio::spawn(app.clone().oneshot(request(method, path, endless())));
    }
    sleep(Duration::from_millis(100)).await;
}

/// The status of a page of changes.
async fn changes(app: &Router) -> u16 {
    let changes = request("GET", "/api/records/changes?since=0", Body::empty());
    app.clone().oneshot(changes).await.unwrap().status().into()
}

/// Saves a record with a picture of 1 MB.
async fn with_picture(app: &Router) -> (Uuid, Vec<u8>) {
    let (record, picture) = (Uuid::new_v4(), Uuid::new_v4());
    let write = json!({
        "id": record, "collection": "character", "parent": null,
        "base_version": 0, "blob": blob(0x21, 133 + 256),
    });
    let saved = ask(app, "/api/records/batch", json!({ "writes": [write] })).await;
    assert_eq!(saved.status(), 204);
    let data = sealed_in(VAULT, 1 << 20, 7);
    let mut upload = request("PUT", "/api/blobs", Body::from(data.clone()));
    for (name, id) in [("x-picture-id", picture), ("x-record-id", record)] {
        let id = id.to_string().parse().unwrap();
        upload.headers_mut().insert(name, id);
    }
    let answer = app.clone().oneshot(upload).await.unwrap();
    assert_eq!(answer.status(), 204);
    (picture, data)
}

/// Whoever adds a route that takes more than 64 KB has to read it through `uploads`,
/// or this fails.
///
/// Not in here is `setup/restore/piece`, which takes 1 MB before there is an account.
/// It needs the token from the setup code and is gone after the setup. The admin's
/// routes are not either: only an admin gets as far as sending a body.
#[tokio::test]
async fn no_large_body_is_read_without_a_place() {
    let inn = inn(true).await;
    let app = inn.signed_in().await;
    hold(&app, "PUT", "/api/blobs").await;
    hold(&app, "PUT", "/api/library/pictures").await;

    let mut waiting = BTreeSet::new();
    for (method, path) in routes::below("/api", &routes::code()) {
        let (body, read) = counted(8);
        // Some of these end the session.
        let app = match path.starts_with("/api/auth/") {
            true => inn.signed_in().await,
            false => app.clone(),
        };
        let answer = app.oneshot(request(&method, &path, body));
        let waits = timeout(Duration::from_millis(300), answer).await.is_err();
        let read = read.load(Ordering::Relaxed);
        assert!(read <= 5, "{method} {path} reads more without a place");
        if waits && read == 0 {
            waiting.insert(path);
        }
    }
    let expected = [
        "/api/blobs",
        "/api/library/pictures",
        "/api/library/publish",
        "/api/records/batch",
        "/api/relay/chat",
        "/api/relay/decide",
        "/api/relay/picture",
        "/api/relay/speak",
        "/api/shares",
        "/api/shares/report",
        "/api/together/key",
        "/api/together/let-in",
        "/api/together/pictures",
        "/api/together/report",
        "/api/together/start",
        "/api/together/write",
    ];
    assert_eq!(waiting, expected.map(str::to_owned).into());
}

#[tokio::test]
async fn a_story_is_saved_and_read_while_other_bodies_wait() {
    let inn = inn(false).await;
    let app = inn.signed_in().await;
    hold(&app, "PUT", "/api/library/pictures").await;
    let write = json!({
        "id": Uuid::new_v4(), "collection": "character", "parent": null,
        "base_version": 0, "blob": blob(0x21, 133 + 256),
    });
    let saved = ask(&app, "/api/records/batch", json!({ "writes": [write] })).await;
    assert_eq!(saved.status(), 204);
}

#[tokio::test]
async fn a_large_answer_holds_its_place_until_it_is_sent() {
    let inn = inn(false).await;
    let app = inn.signed_in().await;
    let (picture, data) = with_picture(&app).await;

    let get = || ask(&app, "/api/blobs/get", json!({ "id": picture }));
    let mut slow = Vec::new();
    for _ in 0..4 {
        let mut answer = get().await;
        assert_eq!(
            answer.headers()[header::CONTENT_TYPE],
            "application/octet-stream"
        );
        let first = answer.body_mut().frame().await.unwrap().unwrap();
        assert_eq!(first.into_data().unwrap().len(), 64 << 10);
        slow.push(answer);
    }
    let waits = Duration::from_millis(200);
    assert!(timeout(waits, get()).await.is_err(), "all four are held");
    // Their story goes on all the same.
    assert_eq!(changes(&app).await, 200);

    let rest = slow.pop().unwrap().into_body().collect().await.unwrap();
    assert_eq!(rest.to_bytes(), data[64 << 10..]);
    let whole = get().await.into_body().collect().await.unwrap();
    assert_eq!(whole.to_bytes(), data);
    slow.pop();
    assert_eq!(get().await.status(), 200, "a reader who has left frees it");
}

#[tokio::test]
async fn slow_readers_of_pictures_hold_up_nobodys_records() {
    let inn = inn(false).await;
    let mut slow = Vec::new();
    for _ in 0..4 {
        let app = inn.signed_in().await;
        let (picture, _) = with_picture(&app).await;
        for _ in 0..4 {
            slow.push(ask(&app, "/api/blobs/get", json!({ "id": picture })).await);
        }
    }
    let app = inn.signed_in().await;
    let (picture, _) = with_picture(&app).await;
    let picture = ask(&app, "/api/blobs/get", json!({ "id": picture }));
    let waits = Duration::from_millis(200);
    assert!(timeout(waits, picture).await.is_err(), "all 16 are held");
    let soon = Duration::from_secs(10);
    assert_eq!(timeout(soon, changes(&app)).await.unwrap(), 200);
}
