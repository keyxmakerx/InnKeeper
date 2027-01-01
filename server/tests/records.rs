//! The encrypted record store, through the whole server.

#[allow(dead_code)]
mod common;

use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use axum::{
    Router,
    body::Body,
    http::{Request, Response, StatusCode, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{Browser, Inn, ORIGIN, USER_STORAGE, VAULT, blob, inn, key, sealed_in, sign_up_body};
use http_body_util::BodyExt;
use inn_protocol::{
    Collection, ErrorBody, ErrorCode, KeepPictures, PictureId, PictureInfo, PicturePage,
    PictureQuery, RecordBatch, RecordPage, RecordQuery, RecordWrite, SEALED_OVERHEAD,
};
use innkeeper_server::auth::invites;
use serde_json::json;
use tower::ServiceExt;
use uuid::Uuid;

fn sealed(fill: u8) -> Vec<u8> {
    sealed_of(256, fill)
}

fn sealed_of(padded: usize, fill: u8) -> Vec<u8> {
    sealed_in(VAULT, padded, fill)
}

fn write(id: Uuid, base_version: u32, fill: u8) -> RecordWrite {
    RecordWrite {
        id,
        collection: Collection::Message,
        parent: None,
        base_version,
        blob: Some(BASE64_STANDARD.encode(sealed(fill))),
    }
}

fn below(parent: Uuid, write: RecordWrite) -> RecordWrite {
    RecordWrite {
        parent: Some(parent),
        ..write
    }
}

fn chat(id: Uuid, base_version: u32, fill: u8) -> RecordWrite {
    RecordWrite {
        collection: Collection::Chat,
        ..write(id, base_version, fill)
    }
}

fn delete_chat(id: Uuid, base_version: u32) -> RecordWrite {
    RecordWrite {
        blob: None,
        ..chat(id, base_version, 0)
    }
}

fn delete(id: Uuid, base_version: u32) -> RecordWrite {
    RecordWrite {
        blob: None,
        ..write(id, base_version, 0)
    }
}

async fn send(app: &Router, method: &str, path: &str, body: Vec<u8>) -> Response<Body> {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::ORIGIN, ORIGIN)
        .body(Body::from(body))
        .unwrap();
    app.clone().oneshot(request).await.unwrap()
}

/// A call about one picture. Storing one names it in headers, the rest in the body.
async fn picture(
    app: &Router,
    call: &str,
    id: Uuid,
    record: Uuid,
    body: Vec<u8>,
) -> Response<Body> {
    let named = serde_json::to_vec(&PictureId { id }).unwrap();
    let (method, path, body) = match call {
        "PUT" => ("PUT", "/api/blobs", body),
        "GET" => ("POST", "/api/blobs/get", named),
        "DELETE" => ("POST", "/api/blobs/delete", named),
        _ => unreachable!(),
    };
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::ORIGIN, ORIGIN)
        .header("x-picture-id", id.to_string())
        .header("x-record-id", record.to_string())
        .body(Body::from(body))
        .unwrap();
    app.clone().oneshot(request).await.unwrap()
}

async fn batch(app: &Router, writes: Vec<RecordWrite>) -> Result<(), ErrorCode> {
    let body = serde_json::to_vec(&RecordBatch { writes }).unwrap();
    let response = send(app, "POST", "/api/records/batch", body).await;
    if response.status() == StatusCode::NO_CONTENT {
        return Ok(());
    }
    let error: ErrorBody = json(response).await;
    Err(error.code)
}

async fn json<T: serde::de::DeserializeOwned>(response: Response<Body>) -> T {
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

async fn records(app: &Router, path: &str) -> RecordPage {
    let response = send(app, "GET", path, vec![]).await;
    assert_eq!(response.status(), StatusCode::OK, "{path}");
    json(response).await
}

async fn page(app: &Router, parent: Option<Uuid>, before: Option<u64>) -> RecordPage {
    let query = RecordQuery {
        collection: Collection::Message,
        parent,
        before,
        limit: Some(2),
    };
    let body = serde_json::to_vec(&query).unwrap();
    json(send(app, "POST", "/api/records/list", body).await).await
}

fn ids(page: &RecordPage) -> Vec<Uuid> {
    page.records.iter().map(|record| record.id).collect()
}

async fn two_users() -> (Inn, Router, Router) {
    let inn = inn(false).await;
    let (one, two) = (inn.signed_in().await, inn.signed_in().await);
    (inn, one, two)
}

#[tokio::test]
async fn nothing_works_without_signing_in() {
    let inn = inn(false).await;
    for (method, path) in [
        ("GET", "/api/records/changes"),
        ("POST", "/api/records/list"),
        ("POST", "/api/records/batch"),
        ("PUT", "/api/blobs"),
        ("POST", "/api/blobs/list"),
        ("POST", "/api/blobs/get"),
        ("POST", "/api/blobs/delete"),
        ("POST", "/api/blobs/keep"),
    ] {
        let response = send(&inn.app, method, path, sealed(1)).await;
        assert_eq!(
            response.status(),
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
    }
}

#[tokio::test]
async fn changes_arrive_once_and_in_order() {
    let (_inn, app, _) = two_users().await;
    let [a, b, c] = [(); 3].map(|()| Uuid::new_v4());
    batch(&app, vec![write(a, 0, 1), write(b, 0, 2)])
        .await
        .unwrap();
    batch(&app, vec![write(a, 1, 3), write(c, 0, 4)])
        .await
        .unwrap();

    let all = records(&app, "/api/records/changes").await;
    assert_eq!(ids(&all), [b, a, c]);
    assert_eq!((all.next, all.latest), (None, 4));
    assert_eq!(all.records[1].version, 2);
    assert_eq!(
        all.records[1].blob.as_deref(),
        write(a, 0, 3).blob.as_deref()
    );

    let first = records(&app, "/api/records/changes?limit=2").await;
    assert_eq!(ids(&first), [b, a]);
    let next = first.next.unwrap();
    let rest = records(&app, &format!("/api/records/changes?limit=2&since={next}")).await;
    assert_eq!((ids(&rest), rest.next), (vec![c], None));
}

#[tokio::test]
async fn a_stale_write_is_a_conflict_and_undoes_its_batch() {
    let (_inn, app, _) = two_users().await;
    let [a, b] = [(); 2].map(|()| Uuid::new_v4());
    batch(&app, vec![write(a, 0, 1)]).await.unwrap();
    batch(&app, vec![write(a, 1, 2)]).await.unwrap();
    let before = records(&app, "/api/records/changes").await;

    for stale in [
        write(a, 0, 9),
        write(a, 1, 9),
        write(a, 3, 9),
        delete(a, 1),
        write(Uuid::new_v4(), 1, 9),
        // A record cannot turn into another kind.
        RecordWrite {
            collection: Collection::Provider,
            ..write(a, 2, 9)
        },
    ] {
        let result = batch(&app, vec![write(b, 0, 3), stale]).await;
        assert_eq!(result, Err(ErrorCode::Conflict));
    }
    assert_eq!(records(&app, "/api/records/changes").await, before);
}

#[tokio::test]
async fn deleting_a_chat_removes_its_messages_from_the_database() {
    let (inn, app, other) = two_users().await;
    let [inn_chat, a, b, elsewhere] = [(); 4].map(|()| Uuid::new_v4());
    batch(
        &app,
        vec![
            chat(inn_chat, 0, 1),
            below(inn_chat, write(a, 0, 2)),
            below(inn_chat, write(b, 0, 3)),
            write(elsewhere, 0, 4),
        ],
    )
    .await
    .unwrap();
    // Another user's records may carry the same ids.
    batch(
        &other,
        vec![chat(inn_chat, 0, 5), below(inn_chat, write(a, 0, 6))],
    )
    .await
    .unwrap();

    batch(&app, vec![delete_chat(inn_chat, 1)]).await.unwrap();

    let changes = records(&app, "/api/records/changes?since=4").await;
    assert_eq!(ids(&changes), [inn_chat, a, b]);
    assert!(
        changes
            .records
            .iter()
            .all(|r| r.blob.is_none() && r.version == 2)
    );
    let seqs: Vec<_> = changes.records.iter().map(|r| r.seq).collect();
    assert_eq!(seqs, [5, 6, 7]);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM records WHERE blob IS NOT NULL")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(left, 3);

    // A device that has not heard yet cannot add to the deleted chat.
    let late = below(inn_chat, write(Uuid::new_v4(), 0, 7));
    assert_eq!(batch(&app, vec![late]).await, Err(ErrorCode::Conflict));
}

#[tokio::test]
async fn a_chat_pages_backwards_and_edits_do_not_move_messages() {
    let (_inn, app, _) = two_users().await;
    let story = Uuid::new_v4();
    let messages: Vec<_> = (0..5).map(|_| Uuid::new_v4()).collect();
    let loose = Uuid::new_v4();
    batch(&app, vec![chat(story, 0, 0), write(loose, 0, 0)])
        .await
        .unwrap();
    for id in &messages {
        batch(&app, vec![below(story, write(*id, 0, 1))])
            .await
            .unwrap();
    }
    batch(&app, vec![below(story, write(messages[0], 1, 2))])
        .await
        .unwrap();
    batch(&app, vec![below(story, delete(messages[3], 1))])
        .await
        .unwrap();

    let first = page(&app, Some(story), None).await;
    assert_eq!(ids(&first), [messages[4], messages[2]]);
    let rest = page(&app, Some(story), first.next).await;
    assert_eq!(ids(&rest), [messages[1], messages[0]]);
    assert_eq!(rest.next, None);
    // Without a parent, only messages that have none.
    assert_eq!(ids(&page(&app, None, None).await), [loose]);
}

#[tokio::test]
async fn no_user_can_reach_anothers_data() {
    let (_inn, one, two) = two_users().await;
    let id = Uuid::new_v4();
    let blob = async |app, call, body| picture(app, call, id, id, body).await;
    batch(&one, vec![write(id, 0, 1)]).await.unwrap();
    assert_eq!(blob(&one, "PUT", sealed(1)).await.status(), 204);
    let before = records(&one, "/api/records/changes").await;

    assert!(
        records(&two, "/api/records/changes")
            .await
            .records
            .is_empty()
    );
    assert!(page(&two, None, None).await.records.is_empty());
    assert_eq!(
        batch(&two, vec![write(id, 1, 9)]).await,
        Err(ErrorCode::Conflict)
    );
    assert_eq!(
        batch(&two, vec![delete(id, 1)]).await,
        Err(ErrorCode::Conflict)
    );
    assert_eq!(blob(&two, "GET", vec![]).await.status(), 404);
    blob(&two, "DELETE", vec![]).await;

    // The same ids are free for the second user, so nothing reveals their use.
    // Deleting there touches nothing here.
    batch(&two, vec![write(id, 0, 2)]).await.unwrap();
    assert_eq!(blob(&two, "PUT", sealed(2)).await.status(), 204);
    batch(&two, vec![delete(id, 1)]).await.unwrap();
    assert_eq!(blob(&two, "GET", vec![]).await.status(), 404);

    assert_eq!(records(&one, "/api/records/changes").await, before);
    let mine = blob(&one, "GET", vec![]).await;
    let mine = mine.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(mine, sealed(1));
}

#[tokio::test]
async fn pictures_can_be_retried_and_deleted_but_not_changed() {
    let (_inn, app, _) = two_users().await;
    let (id, record) = (Uuid::new_v4(), Uuid::new_v4());
    let early = picture(&app, "PUT", id, record, sealed(1)).await;
    assert_eq!(early.status(), 404, "the record has to be there first");
    batch(&app, vec![write(record, 0, 1)]).await.unwrap();
    for (method, body, status) in [
        ("GET", vec![], 404),
        ("PUT", sealed(1), 204),
        ("PUT", sealed(1), 204),
        ("PUT", sealed(2), 409),
        ("GET", vec![], 200),
        ("DELETE", vec![], 204),
        ("GET", vec![], 404),
        ("PUT", sealed_of(17 << 20, 1), 413),
        ("PUT", vec![b't'; SEALED_OVERHEAD + 256], 400),
    ] {
        let response = picture(&app, method, id, record, body).await;
        assert_eq!(response.status(), status, "{method}");
    }
}

#[tokio::test]
async fn pictures_are_listed_for_their_owner_only() {
    let (_inn, app, other) = two_users().await;
    let list = async |app: &Router, after: Option<Uuid>| -> PicturePage {
        let body = serde_json::to_vec(&PictureQuery { after }).unwrap();
        json(send(app, "POST", "/api/blobs/list", body).await).await
    };
    let record = Uuid::new_v4();
    batch(&app, vec![write(record, 0, 1)]).await.unwrap();
    let mut ids = [(); 3].map(|()| Uuid::new_v4());
    ids.sort();
    for id in ids {
        let put = picture(&app, "PUT", id, record, sealed(1)).await;
        assert_eq!(put.status(), StatusCode::NO_CONTENT);
    }
    let info = |id| PictureInfo { id, record };
    let all = list(&app, None).await;
    assert_eq!(all.pictures, ids.map(info));
    assert_eq!(all.next, None);
    assert_eq!(list(&app, Some(ids[1])).await.pictures, [info(ids[2])]);
    assert_eq!(list(&other, None).await.pictures, []);
}

#[tokio::test]
async fn unused_pictures_go_but_not_ones_about_to_be_used() {
    let (_inn, one, two) = two_users().await;
    let [record, other, old, kept, elsewhere, new] = [(); 6].map(|()| Uuid::new_v4());
    let keep = async |app, record, version, keep: Vec<Uuid>| {
        let body = KeepPictures {
            record,
            version,
            keep,
        };
        let body = serde_json::to_vec(&body).unwrap();
        send(app, "POST", "/api/blobs/keep", body).await.status()
    };
    let left = async |app| {
        let mut left = Vec::new();
        for id in [old, kept, elsewhere, new] {
            if picture(app, "GET", id, id, vec![]).await.status() == 200 {
                left.push(id);
            }
        }
        left
    };
    for app in [&one, &two] {
        let writes = vec![write(record, 0, 1), write(other, 0, 2)];
        batch(app, writes).await.unwrap();
        for (id, record) in [(old, record), (kept, record), (elsewhere, other)] {
            let put = picture(app, "PUT", id, record, sealed(1)).await;
            assert_eq!(put.status(), 204);
        }
    }
    let all = [old, kept, elsewhere];
    assert_eq!(keep(&one, record, 1, vec![]).await, 204);
    assert_eq!(left(&one).await, all, "the record may be about to use them");

    batch(&one, vec![write(record, 1, 2)]).await.unwrap();
    picture(&one, "PUT", new, record, sealed(1)).await;
    assert_eq!(keep(&one, record, 1, vec![]).await, 409, "not the newest");
    assert_eq!(keep(&one, Uuid::new_v4(), 1, vec![]).await, 404);
    assert_eq!(keep(&one, record, 2, vec![kept; 1001]).await, 413);
    assert_eq!(left(&one).await, [old, kept, elsewhere, new]);

    for _ in 0..2 {
        assert_eq!(keep(&one, record, 2, vec![kept]).await, 204);
        assert_eq!(left(&one).await, [kept, elsewhere, new]);
    }
    assert_eq!(left(&two).await, all, "nobody else's");
}

#[tokio::test]
async fn deleting_reaches_every_level_and_the_pictures() {
    let (inn, app, _) = two_users().await;
    let [story, message, deeper, stays] = [(); 4].map(|()| Uuid::new_v4());
    // Two levels are only possible when the lower one arrives first.
    batch(
        &app,
        vec![
            chat(story, 0, 1),
            below(message, write(deeper, 0, 3)),
            below(story, write(message, 0, 2)),
            write(stays, 0, 4),
        ],
    )
    .await
    .unwrap();
    // Each picture has the id of its record, to keep this short.
    for id in [story, message, deeper, stays] {
        let put = picture(&app, "PUT", id, id, sealed(1)).await;
        assert_eq!(put.status(), 204);
    }

    batch(&app, vec![delete_chat(story, 1)]).await.unwrap();

    let changes = records(&app, "/api/records/changes?since=4").await;
    assert_eq!(ids(&changes), [story, deeper, message]);
    assert!(changes.records.iter().all(|record| record.blob.is_none()));
    let pictures: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM blobs")
        .fetch_all(&inn.db)
        .await
        .unwrap();
    assert_eq!(pictures, [stays]);
    // An upload that was still under way must not leave a picture behind.
    let late = picture(&app, "PUT", Uuid::new_v4(), message, sealed(1)).await;
    assert_eq!(late.status(), 409);
}

/// How much SQLite has to do for this batch, in hundreds of its smallest steps. Counted and
/// not timed, so that a busy machine changes nothing.
async fn work_of(inn: &Inn, app: &Router, writes: Vec<RecordWrite>) -> u64 {
    let steps = Arc::new(AtomicU64::new(0));
    // Any of the connections may get the batch, so all of them count.
    let mut all = Vec::new();
    while all.len() < inn.db.options().get_max_connections() as usize {
        all.push(inn.db.acquire().await.unwrap());
    }
    for connection in &mut all {
        let steps = steps.clone();
        let mut handle = connection.lock_handle().await.unwrap();
        handle.set_progress_handler(100, move || {
            steps.fetch_add(1, Ordering::Relaxed);
            true
        });
    }
    drop(all);
    batch(app, writes).await.unwrap();
    steps.load(Ordering::Relaxed)
}

/// Nobody else can write while something is deleted.
#[tokio::test]
async fn deleting_takes_only_as_much_work_as_there_is_to_delete() {
    const MESSAGES: u64 = 2000;
    let (inn, app, _) = two_users().await;
    let [story, other] = [(); 2].map(|()| Uuid::new_v4());
    let writes = vec![chat(story, 0, 1), chat(other, 0, 1)];
    batch(&app, writes).await.unwrap();
    for chat in [story, other] {
        sqlx::query(
            "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
             INSERT INTO records
             (user_id, id, collection, parent_id, version, seq, position, blob, updated_at)
             SELECT user_id, randomblob(16), 'message', id, 1, last + i, last + i, blob, 0
             FROM n, records, (SELECT max(seq) AS last FROM records) WHERE id = ?1",
        )
        .bind(chat)
        .bind(MESSAGES as i64)
        .execute(&inn.db)
        .await
        .unwrap();
    }

    // Many small ones in a large account.
    let some: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM records WHERE parent_id = ? LIMIT 100")
            .bind(other)
            .fetch_all(&inn.db)
            .await
            .unwrap();
    let writes = some.iter().map(|id| below(other, delete(*id, 1))).collect();
    let work = work_of(&inn, &app, writes).await;
    assert!(work < 100 * 20, "{work} for 100 messages");

    // One large one.
    let work = work_of(&inn, &app, vec![delete_chat(story, 1)]).await;
    assert!(work < MESSAGES * 10, "{work} for {MESSAGES} messages");
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM records WHERE blob IS NOT NULL")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(left as u64, 1 + MESSAGES - 100);
}

#[tokio::test]
async fn only_messages_and_memories_go_below_and_only_below_a_chat() {
    let (_inn, app, _) = two_users().await;
    let [story, message] = [(); 2].map(|()| Uuid::new_v4());
    batch(
        &app,
        vec![chat(story, 0, 1), below(story, write(message, 0, 2))],
    )
    .await
    .unwrap();
    let memory = RecordWrite {
        collection: Collection::Memory,
        ..write(Uuid::new_v4(), 0, 3)
    };
    batch(&app, vec![below(story, memory)]).await.unwrap();
    for misplaced in [
        below(message, write(Uuid::new_v4(), 0, 4)),
        below(story, chat(Uuid::new_v4(), 0, 4)),
        below(Uuid::new_v4(), chat(Uuid::new_v4(), 0, 4)),
    ] {
        assert_eq!(
            batch(&app, vec![misplaced]).await,
            Err(ErrorCode::BadRequest)
        );
    }
}

#[tokio::test]
async fn bad_batches_are_refused() {
    let (_inn, app, _) = two_users().await;
    let id = Uuid::new_v4();
    let refused = async |writes| batch(&app, writes).await.unwrap_err();
    assert_eq!(refused(vec![delete(id, 0)]).await, ErrorCode::BadRequest);
    assert_eq!(
        refused(vec![write(id, 0, 1), write(id, 1, 2)]).await,
        ErrorCode::BadRequest
    );
    assert_eq!(
        refused(vec![below(id, write(id, 0, 1))]).await,
        ErrorCode::BadRequest
    );
    let many = (0..201).map(|_| write(Uuid::new_v4(), 0, 1)).collect();
    assert_eq!(refused(many).await, ErrorCode::TooLarge);
    let big = RecordWrite {
        blob: Some(BASE64_STANDARD.encode(sealed_of(2 << 20, 0))),
        ..write(id, 0, 0)
    };
    assert_eq!(refused(vec![big]).await, ErrorCode::TooLarge);
}

#[tokio::test]
async fn devices_writing_at_once_all_succeed() {
    let (_inn, app, _) = two_users().await;
    let tasks: Vec<_> = (0..40)
        .map(|_| {
            let app = app.clone();
            tokio::spawn(async move { batch(&app, vec![write(Uuid::new_v4(), 0, 1)]).await })
        })
        .collect();
    for task in tasks {
        task.await.unwrap().unwrap();
    }
    let all = records(&app, "/api/records/changes").await;
    let seqs: Vec<_> = all.records.iter().map(|r| r.seq).collect();
    assert_eq!(seqs, (1..=40).collect::<Vec<_>>());
}

#[tokio::test]
async fn a_large_history_is_sent_in_several_pages() {
    let (_inn, app, _) = two_users().await;
    for _ in 0..6 {
        let big = RecordWrite {
            blob: Some(BASE64_STANDARD.encode(sealed_of(1 << 20, 0))),
            ..write(Uuid::new_v4(), 0, 0)
        };
        batch(&app, vec![big]).await.unwrap();
    }
    let first = records(&app, "/api/records/changes").await;
    assert!(first.records.len() < 6);
    let next = first.next.unwrap();
    let rest = records(&app, &format!("/api/records/changes?since={next}")).await;
    assert_eq!(first.records.len() + rest.records.len(), 6);
}

#[tokio::test]
async fn removing_a_user_removes_everything_they_stored() {
    let (inn, app, _) = two_users().await;
    let id = Uuid::new_v4();
    batch(&app, vec![write(id, 0, 1)]).await.unwrap();
    picture(&app, "PUT", id, id, sealed(1)).await;
    sqlx::query("DELETE FROM users")
        .execute(&inn.db)
        .await
        .unwrap();
    let left: i64 =
        sqlx::query_scalar("SELECT (SELECT count(*) FROM records) + (SELECT count(*) FROM blobs)")
            .fetch_one(&inn.db)
            .await
            .unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
async fn a_full_store_refuses_more_but_still_deletes() {
    let (inn, app, other) = two_users().await;
    let status = async |app, method, n: u8, body| {
        let id = Uuid::from_bytes([n; 16]);
        picture(app, method, id, id, body).await.status()
    };
    let big = sealed_of(4 << 20, 1);
    for user in [&app, &other] {
        let owners = (0..5)
            .map(|n| write(Uuid::from_bytes([n; 16]), 0, 1))
            .collect();
        batch(user, owners).await.unwrap();
    }
    for n in 0..4 {
        assert_eq!(status(&app, "PUT", n, big.clone()).await, 204);
    }
    assert_eq!(status(&app, "PUT", 4, big.clone()).await, 507);
    assert_eq!(status(&app, "GET", 4, vec![]).await, 404);

    // Records count towards the same limit.
    let record = |id| RecordWrite {
        blob: Some(BASE64_STANDARD.encode(sealed_of(1 << 20, 0))),
        ..write(id, 0, 0)
    };
    let ids = [(); 4].map(|()| Uuid::new_v4());
    for id in &ids[..3] {
        batch(&app, vec![record(*id)]).await.unwrap();
    }
    let refused = batch(&app, vec![record(ids[3])]).await;
    assert_eq!(refused, Err(ErrorCode::StorageFull));

    let used: i64 = sqlx::query_scalar("SELECT max(bytes) FROM storage")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    let expected = 5 * (200 + SEALED_OVERHEAD + 256)
        + 4 * (200 + SEALED_OVERHEAD + (4 << 20))
        + 3 * (200 + SEALED_OVERHEAD + (1 << 20));
    assert_eq!(used, expected as i64);
    assert!(used as u64 <= USER_STORAGE);

    // Another user has their own allowance, and deleting makes room again.
    assert_eq!(status(&other, "PUT", 4, big.clone()).await, 204);
    batch(&app, vec![delete(ids[0], 1)]).await.unwrap();
    batch(&app, vec![record(ids[3])]).await.unwrap();
    assert_eq!(status(&app, "DELETE", 0, vec![]).await, 204);
    assert_eq!(status(&app, "PUT", 4, big).await, 204);
}

#[tokio::test]
async fn lore_belongs_to_a_lorebook_and_goes_with_it() {
    let (inn, app, _) = two_users().await;
    let record = |collection, id| RecordWrite {
        collection,
        ..write(id, 0, 1)
    };
    let [book, story, scene, kind] = [(); 4].map(|()| Uuid::new_v4());
    batch(
        &app,
        vec![
            record(Collection::Lorebook, book),
            record(Collection::Chat, story),
            record(Collection::Scene, scene),
            record(Collection::Kind, kind),
        ],
    )
    .await
    .unwrap();
    let lore = || record(Collection::Lore, Uuid::new_v4());
    let misplaced = [
        lore(),
        below(story, lore()),
        below(scene, lore()),
        below(book, record(Collection::Scene, Uuid::new_v4())),
        below(book, record(Collection::Kind, Uuid::new_v4())),
        below(book, record(Collection::Message, Uuid::new_v4())),
    ];
    for write in misplaced {
        assert_eq!(batch(&app, vec![write]).await, Err(ErrorCode::BadRequest));
    }

    // Importing a large book takes a few batches.
    for _ in 0..5 {
        let pieces = (0..200).map(|_| below(book, lore())).collect();
        batch(&app, pieces).await.unwrap();
    }
    let piece = Uuid::new_v4();
    batch(&app, vec![below(book, record(Collection::Lore, piece))])
        .await
        .unwrap();
    let put = picture(&app, "PUT", Uuid::new_v4(), piece, sealed(1)).await;
    assert_eq!(put.status(), 204);

    let gone = RecordWrite {
        base_version: 1,
        blob: None,
        ..record(Collection::Lorebook, book)
    };
    batch(&app, vec![gone]).await.unwrap();
    let left: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM records WHERE blob IS NOT NULL), \
         (SELECT count(*) FROM blobs)",
    )
    .fetch_one(&inn.db)
    .await
    .unwrap();
    assert_eq!(left, (3, 0), "the chat, the scene and the kind stay");
}

#[tokio::test]
async fn a_map_belongs_to_a_story_or_a_scene_and_goes_with_it() {
    let (inn, app, _) = two_users().await;
    let record = |collection, id| RecordWrite {
        collection,
        ..write(id, 0, 1)
    };
    let [story, scene, book, map, its_map] = [(); 5].map(|()| Uuid::new_v4());
    let new = vec![
        record(Collection::Chat, story),
        record(Collection::Scene, scene),
        record(Collection::Lorebook, book),
        below(story, record(Collection::Map, map)),
        below(scene, record(Collection::Map, its_map)),
    ];
    batch(&app, new).await.unwrap();
    let another = || record(Collection::Map, Uuid::new_v4());
    for misplaced in [another(), below(book, another()), below(map, another())] {
        let refused = batch(&app, vec![misplaced]).await;
        assert_eq!(refused, Err(ErrorCode::BadRequest));
    }
    for map in [map, its_map] {
        let put = picture(&app, "PUT", Uuid::new_v4(), map, sealed(1)).await;
        assert_eq!(put.status(), 204);
    }

    let gone = |collection, id| RecordWrite {
        base_version: 1,
        blob: None,
        ..record(collection, id)
    };
    let both = [(Collection::Chat, story), (Collection::Scene, scene)];
    batch(&app, both.map(|(kind, id)| gone(kind, id)).to_vec())
        .await
        .unwrap();
    let left: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM records WHERE blob IS NOT NULL), \
         (SELECT count(*) FROM blobs)",
    )
    .fetch_one(&inn.db)
    .await
    .unwrap();
    assert_eq!(left, (1, 0), "the lorebook stays");
}

/// One account whose stories are locked by an old vault: somebody with only the
/// password started fresh.
struct Locked {
    inn: Inn,
    /// The one who started fresh. Holds the key of the new vault only.
    stranger: Router,
    /// Holds the key of the old vault only.
    owner: Router,
    old: Uuid,
    new: Uuid,
    chat: Uuid,
    message: Uuid,
    picture: Uuid,
}

const EMAIL: &str = "wren@inn.example";

async fn sign_in(inn: &Inn) -> Browser {
    let mut browser = Browser::new(inn);
    let body = json!({ "email": EMAIL, "proof": blob(1, 32), "trust_device": false });
    let status = browser.post("/api/auth/password/sign-in", body).await.0;
    assert_eq!(status, 200);
    browser
}

async fn locked() -> Locked {
    let inn = inn(false).await;
    let invite = invites::create(&inn.db, "").await.unwrap();
    let mut wren = Browser::new(&inn);
    let body = sign_up_body(invite.expose(), EMAIL);
    let (status, answer) = wren.post("/api/auth/sign-up", body).await;
    assert_eq!(status, 200);
    let old: Uuid = answer["account"]["vault"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let [new, chat, message, picture_id] = [(); 4].map(|()| Uuid::new_v4());
    let app = inn.app_of(&wren);
    let writes = vec![
        locked_by(old, some_chat(chat, 0)),
        locked_by(old, below(chat, write(message, 0, 1))),
    ];
    batch(&app, writes).await.unwrap();
    let put = picture(&app, "PUT", picture_id, message, sealed_in(old, 256, 1)).await;
    assert_eq!(put.status(), 204);

    let mut stranger = sign_in(&inn).await;
    let fresh = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(1, 32) },
        "keys": [key("password", new, 6), key("recovery", new, 7)],
        "vault_proof": blob(11, 32),
    });
    assert_eq!(stranger.post("/api/auth/start-fresh", fresh).await.0, 204);
    let mut owner = sign_in(&inn).await;
    for (vault, value) in [(old, 9), (new, 11)] {
        let show = json!({ "vault": vault, "proof": blob(value, 32) });
        assert_eq!(owner.post("/api/auth/vault/show", show).await.0, 204);
    }
    Locked {
        stranger: inn.app_of(&stranger),
        owner: inn.app_of(&owner),
        inn,
        old,
        new,
        chat,
        message,
        picture: picture_id,
    }
}

/// The same write with something that this vault sealed.
fn locked_by(vault: Uuid, write: RecordWrite) -> RecordWrite {
    let blob = Some(BASE64_STANDARD.encode(sealed_in(vault, 256, 1)));
    RecordWrite { blob, ..write }
}

fn some_chat(id: Uuid, base_version: u32) -> RecordWrite {
    chat(id, base_version, 1)
}

async fn everything(app: &Router) -> Vec<(Uuid, u32, bool)> {
    let page = records(app, "/api/records/changes").await;
    let row = |record: &inn_protocol::Record| (record.id, record.version, record.blob.is_some());
    page.records.iter().map(row).collect()
}

#[tokio::test]
async fn whoever_cannot_open_something_cannot_destroy_it() {
    let it = locked().await;
    let before = everything(&it.stranger).await;
    let own = Uuid::new_v4();
    let of_both = Uuid::new_v4();
    let writes = vec![
        locked_by(it.new, some_chat(own, 0)),
        // A story of the new vault. The message goes below it further down.
        locked_by(it.new, some_chat(of_both, 0)),
    ];
    batch(&it.stranger, writes).await.unwrap();
    let mixed = Uuid::new_v4();
    let writes = vec![locked_by(it.old, below(of_both, write(mixed, 0, 1)))];
    batch(&it.owner, writes).await.unwrap();

    let refused = Err(ErrorCode::VaultUnproven);
    for write in [
        delete_chat(it.chat, 1),
        below(it.chat, delete(it.message, 1)),
        // Rubbish over it, in the name of either vault.
        locked_by(it.new, some_chat(it.chat, 1)),
        locked_by(it.old, some_chat(it.chat, 1)),
        // Their own story, with something of the old vault below.
        delete_chat(of_both, 1),
    ] {
        assert_eq!(batch(&it.stranger, vec![write.clone()]).await, refused);
        // Nothing else in the batch happens either.
        let both = vec![delete_chat(own, 1), write];
        assert_eq!(batch(&it.stranger, both).await, refused);
    }
    let keep = KeepPictures {
        record: it.message,
        version: 1,
        keep: vec![],
    };
    let keep = serde_json::to_vec(&keep).unwrap();
    let kept = send(&it.stranger, "POST", "/api/blobs/keep", keep).await;
    assert_eq!(kept.status(), 403);
    let gone = picture(&it.stranger, "DELETE", it.picture, it.message, vec![]).await;
    assert_eq!(gone.status(), 403);
    let there = picture(&it.stranger, "GET", it.picture, it.message, vec![]).await;
    assert_eq!(there.status(), 200);
    let after = everything(&it.stranger).await;
    assert_eq!(after[..before.len()], before);
    assert_eq!(after.len(), before.len() + 3);
    assert!(
        after
            .iter()
            .all(|(_, version, there)| *version == 1 && *there)
    );

    // Their own things are theirs, and the owner still has the say over the old.
    batch(&it.stranger, vec![delete_chat(own, 1)])
        .await
        .unwrap();
    let moved = locked_by(it.new, some_chat(it.chat, 1));
    batch(&it.owner, vec![moved]).await.unwrap();
    let gone = picture(&it.owner, "DELETE", it.picture, it.message, vec![]).await;
    assert_eq!(gone.status(), 204);
    let writes = vec![below(it.chat, delete(it.message, 1))];
    batch(&it.owner, writes).await.unwrap();
    // What is deleted locks nothing, so its id is free again.
    let again = locked_by(it.new, below(it.chat, write(it.message, 2, 1)));
    batch(&it.stranger, vec![again]).await.unwrap();
}

/// Somebody could make a record under the id that others already point to, and
/// delete that one.
#[tokio::test]
async fn what_points_to_a_record_that_was_missing_is_safe_too() {
    let it = locked().await;
    let (missing, orphan) = (Uuid::new_v4(), Uuid::new_v4());
    let writes = vec![locked_by(it.old, below(missing, write(orphan, 0, 1)))];
    batch(&it.owner, writes).await.unwrap();
    let refused = Err(ErrorCode::VaultUnproven);
    assert_eq!(
        batch(&it.stranger, vec![delete_chat(missing, 1)]).await,
        refused
    );
    let writes = vec![locked_by(it.new, some_chat(missing, 0))];
    batch(&it.stranger, writes).await.unwrap();
    assert_eq!(
        batch(&it.stranger, vec![delete_chat(missing, 1)]).await,
        refused
    );
    let all = everything(&it.owner).await;
    assert!(all.contains(&(orphan, 1, true)));
}

#[tokio::test]
async fn nothing_may_name_a_vault_the_account_never_had() {
    let it = locked().await;
    let other = Uuid::new_v4();
    let new = Uuid::new_v4();
    let writes = [
        locked_by(other, some_chat(new, 0)),
        locked_by(other, some_chat(it.chat, 1)),
    ];
    for write in writes {
        let refused = batch(&it.owner, vec![write]).await;
        assert_eq!(refused, Err(ErrorCode::BadRequest));
    }
    let data = sealed_in(other, 256, 1);
    let put = picture(&it.owner, "PUT", new, it.message, data).await;
    assert_eq!(put.status(), 400);
}

#[tokio::test]
async fn after_thirty_days_the_old_can_be_deleted_but_never_replaced() {
    let it = locked().await;
    let later = async |days: i64| {
        sqlx::query("UPDATE vaults SET left_at = left_at - ?")
            .bind(days * 24 * 60 * 60)
            .execute(&it.inn.db)
            .await
            .unwrap();
    };
    let refused = Err(ErrorCode::VaultUnproven);
    later(29).await;
    assert_eq!(
        batch(&it.stranger, vec![delete_chat(it.chat, 1)]).await,
        refused
    );
    later(1).await;
    let rubbish = locked_by(it.new, some_chat(it.chat, 1));
    assert_eq!(batch(&it.stranger, vec![rubbish]).await, refused);
    let gone = picture(&it.stranger, "DELETE", it.picture, it.message, vec![]).await;
    assert_eq!(gone.status(), 204);
    batch(&it.stranger, vec![delete_chat(it.chat, 1)])
        .await
        .unwrap();
    let all = everything(&it.owner).await;
    assert!(all.iter().all(|(_, _, there)| !there));
}
