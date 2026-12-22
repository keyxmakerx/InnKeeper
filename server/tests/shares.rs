//! Private shares, over HTTP.

#[allow(dead_code)]
mod common;

use axum::{
    Router,
    body::Body,
    http::{Method, Request, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{Browser, Inn, ORIGIN, USER_STORAGE, User, inn, set_up_admin, user};
use hkdf::Hkdf;
use http_body_util::BodyExt;
use inn_protocol::{ErrorCode, MAX_SHARE, SHARE_FORMAT, SHARE_OVERHEAD};
use innkeeper_server::{
    error::ApiError,
    shares::{self, moderation},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use uuid::Uuid;

const DAY: i64 = 24 * 60 * 60;

/// The fixed examples that the browser's code is tested with too.
struct Example {
    secret: Vec<u8>,
    find: Vec<u8>,
    find_hash: Vec<u8>,
    copy: Vec<u8>,
    wrong_check: Vec<u8>,
}

fn example() -> Example {
    let file = include_str!("../../crates/inn-vault/tests/share.json");
    let file: Value = serde_json::from_str(file).unwrap();
    let bytes = |value: &Value| {
        let text = value.as_str().unwrap();
        (0..text.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
            .collect()
    };
    Example {
        secret: bytes(&file["secret"]),
        find: bytes(&file["find"]),
        find_hash: bytes(&file["findHash"]),
        copy: bytes(&file["blob"]),
        wrong_check: bytes(&file["refused"]["wrongCheck"]),
    }
}

fn base64(bytes: &[u8]) -> String {
    BASE64_STANDARD.encode(bytes)
}

/// The right shape for a copy, with `padded` bytes of content.
fn copy(fill: u8, padded: usize) -> Vec<u8> {
    let mut copy = vec![fill; SHARE_OVERHEAD + padded];
    copy[0] = SHARE_FORMAT;
    copy
}

struct Person {
    app: Router,
    user: User,
}

impl Person {
    async fn new(inn: &Inn) -> Self {
        Self {
            app: inn.app.clone(),
            user: user(inn).await,
        }
    }

    async fn send(&self, method: &str, path: &str, hash: &str, body: Vec<u8>) -> (u16, Vec<u8>) {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/shares{path}"))
            .header(header::ORIGIN, ORIGIN)
            .header(header::COOKIE, &self.user.cookie)
            .header("x-find-hash", hash)
            .body(Body::from(body))
            .unwrap();
        let response = self.app.clone().oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        (status, body.to_vec())
    }

    async fn make(&self, find: &[u8], copy: &[u8]) -> (u16, Value) {
        let hash = base64(&Sha256::digest(find));
        json_answer(self.send("POST", "", &hash, copy.to_vec()).await)
    }

    async fn list(&self) -> Value {
        json_answer(self.send("GET", "", "", vec![]).await).1
    }

    async fn stop(&self, id: &Value) -> u16 {
        let body = json!({ "id": id }).to_string().into();
        self.send("POST", "/stop", "", body).await.0
    }

    async fn open(&self, find: &[u8], token: u8) -> (u16, Vec<u8>) {
        self.send("POST", "/open", "", finder(find, token)).await
    }

    async fn done(&self, find: &[u8], token: u8) -> (u16, Value) {
        json_answer(self.send("POST", "/done", "", finder(find, token)).await)
    }

    async fn report(&self, secret: &[u8], copy: &[u8]) -> u16 {
        let body = [secret, copy].concat();
        self.send("POST", "/report", "", body).await.0
    }
}

fn finder(find: &[u8], token: u8) -> Vec<u8> {
    json!({ "find": base64(find), "token": base64(&[token; 32]) })
        .to_string()
        .into()
}

fn json_answer((status, body): (u16, Vec<u8>)) -> (u16, Value) {
    (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

/// Moves every share and receipt `days` into the past.
async fn wait(inn: &Inn, days: i64) {
    for query in [
        "UPDATE shares SET last_day = last_day - ?",
        "UPDATE share_receipts SET last_day = last_day - ?",
    ] {
        sqlx::query(query)
            .bind(days * DAY)
            .execute(&inn.db)
            .await
            .unwrap();
    }
}

async fn close(inn: &Inn, report: Uuid) -> Result<(), ApiError> {
    let mut tx = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    moderation::close(&mut tx, report).await?;
    tx.commit().await.unwrap();
    Ok(())
}

async fn set_stopped(inn: &Inn, account: Uuid, stopped: bool) {
    let mut tx = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    moderation::set_stopped(&mut tx, account, stopped)
        .await
        .unwrap();
    tx.commit().await.unwrap();
}

async fn count(inn: &Inn, query: &'static str) -> i64 {
    sqlx::query_scalar(query).fetch_one(&inn.db).await.unwrap()
}

async fn stored(inn: &Inn, user: Uuid) -> i64 {
    sqlx::query_scalar("SELECT coalesce(sum(bytes), 0) FROM storage WHERE user_id = ?")
        .bind(user)
        .fetch_one(&inn.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_link_opens_once() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let example = example();
    assert_eq!(
        Sha256::digest(&example.find).to_vec(),
        example.find_hash,
        "the browser hashes it the same way"
    );

    let (status, made) = sender.make(&example.find, &example.copy).await;
    assert_eq!(status, 200);
    assert_eq!(made["opened"], false);
    assert_eq!(made["last_day"].as_i64().unwrap() % DAY, 0);
    assert_eq!(sender.list().await, json!([made]));
    assert_eq!(receiver.list().await, json!([]));
    let size = example.copy.len() as i64;
    assert_eq!(stored(&inn, sender.user.id).await, 200 + size);
    // The answer got lost, so the browser sends it again.
    assert_eq!(
        sender.make(&example.find, &example.copy).await,
        (200, made.clone())
    );
    assert_eq!(sender.list().await.as_array().unwrap().len(), 1);

    assert_eq!(receiver.done(&example.find, 1).await.0, 404, "not opened");
    assert_eq!(receiver.open(&[9; 32], 1).await.0, 404);
    let opened = (200, example.copy.clone());
    assert_eq!(receiver.open(&example.find, 1).await, opened);
    assert_eq!(receiver.open(&example.find, 1).await, opened, "a retry");
    assert_eq!(receiver.open(&example.find, 2).await.0, 404);
    assert_eq!(receiver.done(&example.find, 2).await.0, 404);
    assert_eq!(sender.list().await[0]["opened"], true);
    assert_eq!(sender.stop(&made["id"]).await, 409, "too late");

    let (status, done) = receiver.done(&example.find, 1).await;
    assert_eq!(status, 200);
    let days = (done["last_day"].as_i64().unwrap() - made["last_day"].as_i64().unwrap()) / DAY;
    assert_eq!(days, 83, "90 days against 7");
    assert_eq!(receiver.done(&example.find, 1).await, (200, done));
    assert_eq!(receiver.open(&example.find, 1).await.0, 404);
    assert_eq!(
        count(&inn, "SELECT count(*) FROM shares WHERE data IS NOT NULL").await,
        0
    );
    assert_eq!(stored(&inn, sender.user.id).await, 200);
    assert_eq!(sender.list().await[0]["opened"], true);
}

#[tokio::test]
async fn only_one_of_two_people_gets_a_copy() {
    let inn = inn(false).await;
    let sender = Person::new(&inn).await;
    let (first, second) = (Person::new(&inn).await, Person::new(&inn).await);
    for round in 0..10 {
        let find = [round; 32];
        assert_eq!(sender.make(&find, &copy(round, 256)).await.0, 200);
        let (a, b) = tokio::join!(first.open(&find, 1), second.open(&find, 2));
        let mut both = [a.0, b.0];
        both.sort_unstable();
        assert_eq!(both, [200, 404]);
    }
}

#[tokio::test]
async fn a_share_can_be_stopped_until_it_is_opened() {
    let inn = inn(false).await;
    let (sender, other) = (Person::new(&inn).await, Person::new(&inn).await);
    let (_, made) = sender.make(&[1; 32], &copy(1, 256)).await;
    assert_eq!(other.stop(&made["id"]).await, 404, "not theirs");
    assert_eq!(sender.stop(&made["id"]).await, 204);
    assert_eq!(sender.stop(&made["id"]).await, 404);
    assert_eq!(other.open(&[1; 32], 1).await.0, 404);
    assert_eq!(sender.list().await, json!([]));
    assert_eq!(stored(&inn, sender.user.id).await, 0);
}

#[tokio::test]
async fn a_share_ends_after_seven_days() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    sender.make(&[1; 32], &copy(1, 256)).await;
    sender.make(&[2; 32], &copy(2, 256)).await;
    wait(&inn, 7).await;
    shares::purge(&inn.db).await.unwrap();
    assert_eq!(receiver.open(&[1; 32], 1).await.0, 200, "the last day");
    wait(&inn, 1).await;
    // Before the timer has run, and after.
    assert_eq!(receiver.open(&[2; 32], 1).await.0, 404);
    assert_eq!(receiver.open(&[1; 32], 1).await.0, 404);
    assert_eq!(sender.list().await, json!([]));
    shares::purge(&inn.db).await.unwrap();
    assert_eq!(count(&inn, "SELECT count(*) FROM shares").await, 0);
    assert_eq!(stored(&inn, sender.user.id).await, 0);
    assert_eq!(count(&inn, "SELECT count(*) FROM share_receipts").await, 1);
}

#[tokio::test]
async fn only_locked_copies_of_a_sensible_size_are_taken() {
    let inn = inn(false).await;
    let sender = Person::new(&inn).await;
    let mut plain = copy(1, 256);
    plain[0] = b'{';
    for wrong in [vec![], plain, copy(1, 255), copy(1, 300)] {
        assert_eq!(sender.make(&[1; 32], &wrong).await.0, 400);
    }
    let long = copy(1, (15 << 20) + (64 << 10));
    let (status, answer) = sender.make(&[1; 32], &long).await;
    assert_eq!((status, &answer["code"]), (413, &json!("too_large")));
    for hash in ["", "not base64!", &base64(&[1; 31])] {
        let sent = sender.send("POST", "", hash, copy(1, 256)).await;
        assert_eq!(sent.0, 400);
    }

    let largest = copy(1, 15 << 20);
    assert_eq!(largest.len(), MAX_SHARE);
    assert_eq!(sender.make(&[1; 32], &largest).await.0, 200);
    let (status, answer) = sender.make(&[2; 32], &copy(2, 15 << 20)).await;
    assert_eq!((status, &answer["code"]), (507, &json!("storage_full")));
    assert!(stored(&inn, sender.user.id).await as u64 <= USER_STORAGE);
    assert_eq!(sender.list().await.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn the_number_of_shares_is_limited() {
    let inn = inn(false).await;
    let (sender, other) = (Person::new(&inn).await, Person::new(&inn).await);
    for number in 0..50 {
        let made = sender.make(&[number; 32], &copy(number, 256)).await;
        assert_eq!(made.0, 200);
    }
    // Opened ones count too, or two people could fill the disk with receipts.
    other.open(&[0; 32], 1).await;
    other.done(&[0; 32], 1).await;
    let (status, answer) = sender.make(&[50; 32], &copy(50, 256)).await;
    assert_eq!((status, &answer["code"]), (429, &json!("rate_limited")));
    assert_eq!(other.make(&[50; 32], &copy(50, 256)).await.0, 200);
}

#[tokio::test]
async fn nobody_can_send_a_copy_as_their_own_or_block_a_link() {
    let inn = inn(false).await;
    let (sender, other) = (Person::new(&inn).await, Person::new(&inn).await);
    sender.make(&[1; 32], &copy(1, 256)).await;
    for (find, fill) in [(1, 1), (2, 1), (1, 2)] {
        let again = other.make(&[find; 32], &copy(fill, 256)).await;
        assert_eq!(again.0, 409);
    }
    // Also when only the receipt is left.
    other.open(&[1; 32], 1).await;
    wait(&inn, 8).await;
    shares::purge(&inn.db).await.unwrap();
    assert_eq!(other.make(&[2; 32], &copy(1, 256)).await.0, 409);
}

#[tokio::test]
async fn sharing_needs_an_account() {
    let inn = inn(false).await;
    let sender = Person::new(&inn).await;
    sender.make(&[1; 32], &copy(1, 256)).await;
    let stranger = Person {
        app: inn.app.clone(),
        user: User {
            id: Uuid::new_v4(),
            cookie: String::new(),
        },
    };
    assert_eq!(stranger.make(&[2; 32], &copy(2, 256)).await.0, 401);
    assert_eq!(stranger.send("GET", "", "", vec![]).await.0, 401);
    assert_eq!(stranger.stop(&json!(Uuid::new_v4())).await, 401);
    assert_eq!(stranger.open(&[1; 32], 1).await.0, 401);
    assert_eq!(stranger.done(&[1; 32], 1).await.0, 401);
    assert_eq!(stranger.report(&[1; 32], &copy(1, 256)).await, 401);
    assert_eq!(sender.list().await[0]["opened"], false);
}

#[tokio::test]
async fn a_report_is_believed_only_for_a_copy_that_was_handed_out() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let Example {
        secret,
        find,
        copy: sent,
        wrong_check,
        ..
    } = example();
    assert_eq!(receiver.report(&secret, &sent).await, 404, "never shared");
    sender.make(&find, &sent).await;
    assert_eq!(receiver.report(&secret, &sent).await, 404, "never opened");
    receiver.open(&find, 1).await;
    receiver.done(&find, 1).await;

    let mut changed = sent.clone();
    *changed.last_mut().unwrap() ^= 1;
    assert_eq!(receiver.report(&secret, &changed).await, 404);
    assert_eq!(receiver.report(&secret, &wrong_check).await, 400);
    assert_eq!(receiver.report(&[7; 32], &sent).await, 400, "wrong secret");
    assert_eq!(receiver.report(&secret[..31], &[]).await, 400);
    assert_eq!(receiver.report(&secret, &[]).await, 400);
    assert!(moderation::reported(&inn.db).await.unwrap().is_empty());

    assert_eq!(receiver.report(&secret, &sent).await, 204);
    assert_eq!(receiver.report(&secret, &sent).await, 204, "again");
    let reports = moderation::reported(&inn.db).await.unwrap();
    let [report] = &reports[..] else {
        panic!("one report, not {}", reports.len());
    };
    assert_eq!(report.account, Some(sender.user.id));
    assert_eq!(report.size as usize, sent.len());
    assert_eq!(report.day % DAY, 0);
    assert!(!report.stopped);
    let read = moderation::read(&inn.state, report.id).await.unwrap();
    assert_eq!(*read.expose(), [&secret[..], &sent].concat());

    let kept: Vec<u8> = sqlx::query_scalar("SELECT secret FROM share_reports")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert!(!kept.windows(secret.len()).any(|part| part == secret));

    close(&inn, report.id).await.unwrap();
    assert_eq!(count(&inn, "SELECT count(*) FROM share_reports").await, 0);
    let gone = Err(ApiError(ErrorCode::NotFound));
    assert_eq!(close(&inn, report.id).await, gone);
    assert_eq!(
        receiver.report(&secret, &sent).await,
        204,
        "closed for good"
    );
    assert_eq!(count(&inn, "SELECT count(*) FROM share_reports").await, 0);
    assert!(moderation::read(&inn.state, report.id).await.is_err());
}

#[tokio::test]
async fn reports_are_taken_for_ninety_days() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let example = example();
    sender.make(&example.find, &example.copy).await;
    receiver.open(&example.find, 1).await;
    wait(&inn, 90).await;
    shares::purge(&inn.db).await.unwrap();
    let report = || receiver.report(&example.secret, &example.copy);
    assert_eq!(report().await, 204, "the last day");
    sqlx::query("DELETE FROM share_reports")
        .execute(&inn.db)
        .await
        .unwrap();
    wait(&inn, 1).await;
    assert_eq!(report().await, 404, "before the timer has run");
    shares::purge(&inn.db).await.unwrap();
    assert_eq!(count(&inn, "SELECT count(*) FROM share_receipts").await, 0);
}

#[tokio::test]
async fn deleting_the_account_does_not_destroy_the_evidence() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let example = example();
    sender.make(&example.find, &example.copy).await;
    sender.make(&[1; 32], &copy(1, 256)).await;
    receiver.open(&example.find, 1).await;
    sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(sender.user.id)
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(count(&inn, "SELECT count(*) FROM shares").await, 0);
    assert_eq!(receiver.report(&example.secret, &example.copy).await, 204);
    // With and without someone in the list of stopped accounts.
    for stopped in [false, true] {
        set_stopped(&inn, receiver.user.id, stopped).await;
        let reports = moderation::reported(&inn.db).await.unwrap();
        assert_eq!(reports[0].account, None);
        assert!(!reports[0].stopped);
    }
}

#[tokio::test]
async fn an_admin_can_stop_someone_from_sharing() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let example = example();
    sender.make(&example.find, &example.copy).await;
    sender.make(&[1; 32], &copy(1, 256)).await;
    receiver.open(&example.find, 1).await;
    receiver.report(&example.secret, &example.copy).await;

    let stop = |stopped| set_stopped(&inn, sender.user.id, stopped);
    stop(true).await;
    stop(true).await;
    assert!(moderation::reported(&inn.db).await.unwrap()[0].stopped);
    assert_eq!(receiver.open(&[1; 32], 1).await.0, 404, "deleted");
    let opened = receiver.open(&example.find, 1).await;
    assert_eq!(opened.0, 200, "already theirs");
    let (status, answer) = sender.make(&[2; 32], &copy(2, 256)).await;
    assert_eq!((status, &answer["code"]), (403, &json!("forbidden")));
    // They can still receive.
    assert_eq!(receiver.make(&[3; 32], &copy(3, 256)).await.0, 200);
    assert_eq!(sender.open(&[3; 32], 1).await.0, 200);

    stop(false).await;
    assert_eq!(sender.make(&[2; 32], &copy(2, 256)).await.0, 200);
    set_stopped(&inn, Uuid::new_v4(), true).await;
    assert_eq!(count(&inn, "SELECT count(*) FROM share_stopped").await, 0);
}

/// A secret and a copy that belongs to it.
fn reportable(number: u8) -> (Vec<u8>, Vec<u8>) {
    let secret = vec![number; 32];
    let mut copy = copy(number, 256);
    Hkdf::<Sha256>::new(None, &secret)
        .expand(b"innkeeper/v1/share-check", &mut copy[1..33])
        .unwrap();
    (secret, copy)
}

/// Makes a share, opens it and returns the secret and copy for a report. Its
/// link asks for the copy with the secret itself.
async fn opened(sender: &Person, receiver: &Person, number: u8) -> (Vec<u8>, Vec<u8>) {
    let (secret, copy) = reportable(number);
    assert_eq!(sender.make(&secret, &copy).await.0, 200);
    assert_eq!(receiver.open(&secret, 1).await.0, 200);
    (secret, copy)
}

#[tokio::test]
async fn reports_cannot_fill_the_disk() {
    let inn = inn(false).await;
    let receiver = Person::new(&inn).await;
    let (sender, other) = (Person::new(&inn).await, Person::new(&inn).await);
    let before = stored(&inn, sender.user.id).await;
    for number in 1..=20 {
        let (secret, copy) = opened(&sender, &receiver, number).await;
        assert_eq!(receiver.report(&secret, &copy).await, 204);
        receiver.done(&secret, 1).await;
    }
    let held = stored(&inn, sender.user.id).await - before;
    assert_eq!(held, 20 * 200, "the sender cannot tell from their storage");

    let (secret, copy) = opened(&sender, &receiver, 21).await;
    assert_eq!(receiver.report(&secret, &copy).await, 429);
    let again = reportable(20);
    assert_eq!(receiver.report(&again.0, &again.1).await, 204, "known");
    // Others can still be reported, and a closed report makes room.
    let theirs = opened(&other, &receiver, 22).await;
    assert_eq!(receiver.report(&theirs.0, &theirs.1).await, 204);
    let oldest = moderation::reported(&inn.db).await.unwrap()[0].id;
    close(&inn, oldest).await.unwrap();
    assert_eq!(receiver.report(&secret, &copy).await, 204);

    // Two gigabytes for everyone together.
    sqlx::query("UPDATE share_reports SET size = 0")
        .execute(&inn.db)
        .await
        .unwrap();
    sqlx::query("UPDATE share_reports SET size = ? WHERE user_id = ?")
        .bind((2_i64 << 30) - 400)
        .bind(other.user.id)
        .execute(&inn.db)
        .await
        .unwrap();
    let last = opened(&other, &receiver, 23).await;
    assert_eq!(receiver.report(&last.0, &last.1).await, 204, "just fits");
    let last = opened(&other, &receiver, 24).await;
    assert_eq!(receiver.report(&last.0, &last.1).await, 429);
}

#[tokio::test]
async fn links_of_someone_switched_off_do_not_open() {
    let inn = inn(false).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let (secret, copy) = opened(&sender, &receiver, 1).await;
    sender.make(&[2; 32], &self::copy(2, 256)).await;
    sqlx::query("UPDATE users SET disabled = 1 WHERE id = ?")
        .bind(sender.user.id)
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(receiver.open(&[2; 32], 1).await.0, 404);
    assert_eq!(receiver.open(&secret, 1).await.0, 200, "already theirs");
    assert_eq!(receiver.done(&secret, 1).await.0, 200);
    assert_eq!(receiver.report(&secret, &copy).await, 204);
}

/// Reads a report the way the admin's page does.
async fn read(desk: &mut Browser, id: &Value) -> (u16, Vec<u8>) {
    let body = json!({ "id": id }).to_string().into_bytes();
    desk.send_bytes(Method::POST, "/admin/api/shares/read", body)
        .await
}

#[tokio::test]
async fn an_admin_reads_a_report_stops_its_sender_and_closes_it() {
    let inn = inn(true).await;
    let (sender, receiver) = (Person::new(&inn).await, Person::new(&inn).await);
    let Example {
        secret,
        find,
        copy: sent,
        ..
    } = example();
    sender.make(&find, &sent).await;
    receiver.open(&find, 1).await;
    receiver.done(&find, 1).await;
    assert_eq!(receiver.report(&secret, &sent).await, 204);
    sender.make(&[2; 32], &copy(2, 256)).await;

    let mut desk = Browser::admin(&inn);
    let mut other = Browser::admin(&inn);
    let list = "/admin/api/shares";
    assert_eq!(desk.get(list).await.0, 401);
    assert_eq!(read(&mut desk, &json!(Uuid::new_v4())).await.0, 401);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    set_up_admin(&inn, &mut other, "second@desk.example").await;
    let (_, reports) = desk.get(list).await;
    let id = &reports[0]["id"];
    let account = &reports[0]["account"];
    assert_eq!(*account, json!(sender.user.id));

    // It takes a fresh proof, and the other admin is told.
    let old = "UPDATE admin_sessions SET confirmed_at = 0";
    sqlx::query(old).execute(&inn.db).await.unwrap();
    assert_eq!(read(&mut desk, id).await.0, 403);
    assert_eq!(told(&mut other).await, Vec::<String>::new());
    let fresh = "UPDATE admin_sessions SET confirmed_at = created_at";
    sqlx::query(fresh).execute(&inn.db).await.unwrap();
    assert_eq!(read(&mut desk, &json!(Uuid::new_v4())).await.0, 404);
    for _ in 0..2 {
        assert_eq!(
            read(&mut desk, id).await,
            (200, [&secret[..], &sent].concat())
        );
    }
    assert_eq!(told(&mut other).await, ["reported_share_opened"]);
    assert!(
        !told(&mut desk)
            .await
            .contains(&"reported_share_opened".into())
    );

    let stop = |stopped: bool| json!({ "id": account, "from": "sharing", "stopped": stopped });
    let path = "/admin/api/users/stop";
    assert_eq!(desk.post(path, stop(true)).await.0, 204);
    assert_eq!(sender.make(&[3; 32], &copy(3, 256)).await.0, 403);
    assert_eq!(desk.get(list).await.1[0]["stopped"], true);
    let close = json!({ "id": id });
    let closing = "/admin/api/shares/close";
    assert_eq!(desk.post(closing, close.clone()).await.0, 204);
    assert_eq!(desk.post(closing, close).await.0, 404);
    assert_eq!(read(&mut desk, id).await.0, 404);

    // With the report gone, the list of people is where it can be undone.
    let users = desk.get("/admin/api/users").await.1;
    let theirs = users.as_array().unwrap().iter();
    let theirs = theirs.filter(|u| u["stopped_sharing"] == true);
    assert_eq!(theirs.map(|u| &u["id"]).collect::<Vec<_>>(), [account]);
    assert_eq!(desk.post(path, stop(false)).await.0, 204);
    assert_eq!(sender.make(&[3; 32], &copy(3, 256)).await.0, 200);
    assert_eq!(
        told(&mut other).await,
        [
            "reported_share_opened",
            "user_stopped",
            "report_closed",
            "user_allowed_again"
        ]
    );
    let nobody = json!({ "id": Uuid::new_v4(), "from": "sharing", "stopped": true });
    assert_eq!(desk.post(path, nobody).await.0, 404);
}

/// The kinds of notices an admin has not read yet.
async fn told(desk: &mut Browser) -> Vec<String> {
    let (_, account) = desk.get("/admin/api/auth/session").await;
    let notices = account["notices"].as_array().unwrap().iter();
    let kinds = notices.map(|n| n["kind"].as_str().unwrap().to_owned());
    kinds
        .filter(|kind| kind != "admin_added")
        .filter(|k| k != "setup_link_made")
        .collect()
}
