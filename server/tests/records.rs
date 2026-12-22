//! The encrypted record store, through the whole server.

#[allow(dead_code)]
mod common;

use axum::{
    Router,
    body::Body,
    http::{Request, Response, StatusCode, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{Inn, ORIGIN, USER_STORAGE, inn};
use http_body_util::BodyExt;
use inn_protocol::{
    Collection, ErrorBody, ErrorCode, KeepPictures, PictureId, PictureInfo, PicturePage,
    PictureQuery, RecordBatch, RecordPage, RecordQuery, RecordWrite, SEALED_OVERHEAD,
};
use tower::ServiceExt;
use uuid::Uuid;

/// Stands in for sealed data. Only the length and the first byte matter
/// to the server.
fn sealed(fill: u8) -> Vec<u8> {
    sealed_of(256, fill)
}

fn sealed_of(padded: usize, fill: u8) -> Vec<u8> {
    let mut blob = vec![fill; SEALED_OVERHEAD + padded];
    blob[0] = 0x21;
    blob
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
