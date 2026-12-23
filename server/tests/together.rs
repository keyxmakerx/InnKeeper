//! Several people in one story, over HTTP.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use axum::{
    body::Body,
    http::{Method, Request, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{
    Browser, Inn, ORIGIN, USER_STORAGE, blob, inn, key, lock, sealed_in, set_up_admin,
    sign_up_body, signed,
};
use http_body_util::BodyExt;
use inn_protocol::{BOX_FORMAT, BOX_OVERHEAD, INVITE_FORMAT, INVITE_OVERHEAD, MAX_PLAYERS};
use inn_vault::{MESSAGE_COLLECTION, Place};
use innkeeper_server::{
    auth::invites,
    shares::moderation,
    together::{self, reports},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use uuid::Uuid;

const DAY: i64 = 24 * 60 * 60;

fn base64(bytes: &[u8]) -> String {
    BASE64_STANDARD.encode(bytes)
}

fn sealed(vault: Uuid, fill: u8) -> String {
    base64(&sealed_in(vault, 256, fill))
}

fn boxed(purpose: u8, fill: u8) -> String {
    let mut bytes = vec![fill; BOX_OVERHEAD + 256];
    bytes[..2].copy_from_slice(&[BOX_FORMAT, purpose]);
    base64(&bytes)
}

fn invite(fill: u8) -> String {
    let mut bytes = vec![fill; INVITE_OVERHEAD + 256];
    bytes[0] = INVITE_FORMAT;
    base64(&bytes)
}

fn code(code: &str) -> Value {
    json!({ "code": code })
}

/// Everything here belongs to one account, in one browser.
struct Person {
    browser: Browser,
    account: Uuid,
    email: String,
    /// Who they are in the story of the test.
    player: Uuid,
}

impl Person {
    async fn new(inn: &Inn) -> Self {
        let mut browser = Browser::new(inn);
        let code = invites::create(&inn.db, "").await.unwrap();
        let email = format!("{}@inn.example", Uuid::new_v4().simple());
        let body = sign_up_body(code.expose(), &email);
        let (status, answer) = browser.post("/api/auth/sign-up", body).await;
        assert_eq!(status, 200);
        let account = answer["account"]["user"].as_str().unwrap().parse().unwrap();
        Self {
            browser,
            account,
            email,
            player: Uuid::new_v4(),
        }
    }

    async fn post(&mut self, path: &str, body: Value) -> (u16, Value) {
        let path = format!("/api/together/{path}");
        self.browser.post(&path, body).await
    }

    async fn ok(&mut self, path: &str, body: Value) -> Value {
        let (status, answer) = self.post(path, body).await;
        assert!((200..300).contains(&status), "{path}: {status} {answer}");
        answer
    }

    async fn stories(&mut self) -> Value {
        let (status, answer) = self.browser.get("/api/together/stories").await;
        assert_eq!(status, 200);
        answer
    }

    async fn changes(&mut self, table: &Table, private: bool) -> Vec<Value> {
        let ask = json!({ "story": table.story, "private": private, "since": 0 });
        let page = self.ok("changes", ask).await;
        page["records"].as_array().unwrap().clone()
    }

    /// The same person where they have shown no key, as after an emailed reset.
    async fn without_key(&self, inn: &Inn) -> Self {
        let mut browser = Browser::new(inn);
        let body = json!({ "email": self.email, "proof": blob(1, 32), "trust_device": false });
        let status = browser.post("/api/auth/password/sign-in", body).await.0;
        assert_eq!(status, 200);
        Self {
            browser,
            account: self.account,
            email: self.email.clone(),
            player: self.player,
        }
    }
}

/// A shared story, as the host's browser knows it.
struct Table {
    story: Uuid,
    vault: Uuid,
    number: u64,
    last: u64,
}

impl Table {
    async fn open(host: &mut Person) -> Self {
        let table = Self {
            story: Uuid::new_v4(),
            vault: Uuid::new_v4(),
            number: 1000,
            last: 0,
        };
        let body = json!({
            "story": table.story, "vault": table.vault, "player": host.player,
            "players": { "number": table.number, "blob": sealed(table.vault, 1) },
        });
        host.ok("start", body).await;
        table
    }

    fn id(&self) -> Value {
        json!({ "story": self.story })
    }

    fn of(&self, player: Uuid) -> Value {
        json!({ "story": self.story, "player": player })
    }

    /// Makes a link with this secret, and has somebody ask with it.
    async fn invite(&self, host: &mut Person, guest: &mut Person) {
        let find: [u8; 32] = Sha256::digest(guest.player.as_bytes()).into();
        let link = json!({
            "story": self.story, "find_hash": base64(&Sha256::digest(find)), "blob": invite(3),
        });
        host.ok("links/new", link).await;
        guest.ok("ask", ask(guest, 1)).await;
    }

    fn let_in(&self, player: Uuid) -> Value {
        json!({
            "story": self.story, "player": player, "replaces": self.number,
            "players": { "number": self.number + 1, "blob": sealed(self.vault, 2) },
            "handed": [{ "player": player, "vault": self.vault, "blob": boxed(7, 4) }],
        })
    }

    async fn join(&mut self, host: &mut Person, guest: &mut Person) {
        self.invite(host, guest).await;
        host.ok("let-in", self.let_in(guest.player)).await;
        self.number += 1;
    }

    fn new_key(&self, vault: Uuid, lets_in: Option<Uuid>, players: &[&Person]) -> Value {
        let handed = players
            .iter()
            .map(|one| json!({ "player": one.player, "vault": vault, "blob": boxed(7, 5) }));
        json!({
            "story": self.story, "vault": vault, "replaces": self.number,
            "players": { "number": self.number + 1, "blob": sealed(vault, 2) },
            "lets_in": lets_in, "handed": handed.collect::<Vec<_>>(), "seen": self.last,
            "closing": [{
                "id": Uuid::new_v4(), "kind": "closing", "only": null, "base_version": 0,
                "removes": false, "blob": sealed(self.vault, 6), "for_host": null,
            }],
        })
    }

    async fn change_key(&mut self, host: &mut Person, joins: Option<Uuid>, players: &[&Person]) {
        let vault = Uuid::new_v4();
        host.ok("key", self.new_key(vault, joins, players)).await;
        self.vault = vault;
        self.number += 1;
        self.last = 0;
    }

    fn batch<const N: usize>(&self, writes: [&Value; N]) -> Value {
        json!({ "story": self.story, "vault": self.vault, "seen": self.last, "writes": writes.to_vec() })
    }

    /// No two are locked alike, as in a browser.
    fn record(&self, kind: &str, fill: u8) -> Value {
        let id = Uuid::new_v4();
        let mut blob = sealed_in(self.vault, 256, fill);
        blob[100..116].copy_from_slice(id.as_bytes());
        json!({
            "id": id, "kind": kind, "only": null, "base_version": 0,
            "removes": false, "blob": base64(&blob), "for_host": null,
        })
    }

    /// Sends a message and notes its place. Returns it as it was sent.
    async fn say(&mut self, who: &mut Person, fill: u8) -> Value {
        let message = self.record("message", fill);
        who.ok("write", self.batch([&message])).await;
        self.last += 1;
        message
    }
}

fn private(kind: &str, only: Uuid) -> Value {
    json!({
        "id": Uuid::new_v4(), "kind": kind, "only": only, "base_version": 0,
        "removes": false, "blob": boxed(1, 7), "for_host": boxed(1, 8),
    })
}

fn again(record: &Value, base: u32, removes: bool, blob: String) -> Value {
    let mut next = record.clone();
    next["base_version"] = base.into();
    next["removes"] = removes.into();
    next["blob"] = blob.into();
    next
}

fn find(guest: &Person) -> String {
    base64(&Sha256::digest(guest.player.as_bytes()))
}

fn ask(guest: &Person, fill: u8) -> Value {
    json!({ "find": find(guest), "player": guest.player, "blob": boxed(6, fill) })
}

/// A host and two players, at one table.
async fn three(inn: &Inn) -> (Table, Person, Person, Person) {
    let mut host = Person::new(inn).await;
    let mut wren = Person::new(inn).await;
    let mut finch = Person::new(inn).await;
    let mut table = Table::open(&mut host).await;
    table.join(&mut host, &mut wren).await;
    table.join(&mut host, &mut finch).await;
    (table, host, wren, finch)
}

fn all(table: &Table) -> Value {
    json!({ "story": table.story, "private": false, "since": 0 })
}

fn ids(records: &[Value]) -> Vec<&Value> {
    records.iter().map(|one| &one["id"]).collect()
}

/// Moves the days of every shared story into the past.
async fn wait(inn: &Inn, days: i64) {
    for query in [
        "UPDATE together_stories SET last_day = last_day - ?",
        "UPDATE together_links SET last_day = last_day - ?",
        "UPDATE together_players SET left_day = left_day - ?",
        "UPDATE together_receipts SET last_day = last_day - ?",
    ] {
        sqlx::query(query)
            .bind(days * DAY)
            .execute(&inn.db)
            .await
            .unwrap();
    }
    together::purge(&inn.db).await.unwrap();
}

async fn stored(inn: &Inn, account: Uuid) -> i64 {
    sqlx::query_scalar("SELECT bytes FROM storage WHERE user_id = ?")
        .bind(account)
        .fetch_optional(&inn.db)
        .await
        .unwrap()
        .unwrap_or(0)
}

#[tokio::test]
async fn somebody_joins_by_a_link_that_works_once() {
    let inn = inn(false).await;
    let mut host = Person::new(&inn).await;
    let mut wren = Person::new(&inn).await;
    let mut finch = Person::new(&inn).await;
    let table = Table::open(&mut host).await;
    table.invite(&mut host, &mut wren).await;

    let links = host.ok("links", table.id()).await;
    assert_eq!(links[0]["used"], true);
    // A lost answer: the same person asks again, and sees what the link opens.
    wren.ok("ask", ask(&wren, 1)).await;
    let look = json!({ "find": find(&wren) });
    assert_eq!(wren.ok("links/open", look.clone()).await["blob"], invite(3));
    // For anybody else it is as if the link had never been.
    assert_eq!(
        finch.post("links/open", look).await,
        (404, code("not_found"))
    );
    let mut stolen = ask(&wren, 1);
    stolen["player"] = json!(finch.player);
    assert_eq!(finch.post("ask", stolen).await, (404, code("not_found")));

    let asks = host.ok("asks", table.id()).await;
    assert_eq!(asks[0]["player"], json!(wren.player));
    assert_eq!(asks[0]["link"], links[0]["id"]);
    assert_eq!(asks[0]["blob"], boxed(6, 1));
    let waiting = wren.stories().await;
    assert_eq!(waiting["asked"], json!([wren.player]));
    assert_eq!(waiting["stories"], json!([]));
    assert_eq!(wren.post("changes", table.of(wren.player)).await.0, 400);
    let query = json!({ "story": table.story, "private": false, "since": 0 });
    assert_eq!(wren.post("changes", query).await.0, 404, "not in yet");

    let info = host.ok("let-in", table.let_in(wren.player)).await;
    assert_eq!(info["still_in"], json!([host.player, wren.player]));
    assert_eq!(info["players"]["number"], 1001);
    let list = wren.stories().await;
    assert_eq!(list["asked"], json!([]));
    let story = &list["stories"][0];
    assert_eq!(story["player"], json!(wren.player));
    assert_eq!(story["host"], json!(host.player));
    assert_eq!(story["state"], "open");
    assert_eq!(story["handed"][0]["vault"], json!(table.vault));
    assert_eq!(host.ok("links", table.id()).await, json!([]));
}

#[tokio::test]
async fn links_can_be_stopped_refused_and_run_out() {
    let inn = inn(false).await;
    let mut host = Person::new(&inn).await;
    let mut wren = Person::new(&inn).await;
    let table = Table::open(&mut host).await;

    table.invite(&mut host, &mut wren).await;
    host.ok("asks/refuse", table.of(wren.player)).await;
    assert_eq!(wren.stories().await["asked"], json!([]));
    assert_eq!(host.post("let-in", table.let_in(wren.player)).await.0, 404);

    // Whoever asked can take it back, and nobody else.
    table.invite(&mut host, &mut wren).await;
    let mut finch = Person::new(&inn).await;
    let answer = finch.post("asks/refuse", table.of(wren.player)).await;
    assert_eq!(answer, (404, code("not_found")));
    wren.ok("asks/refuse", table.of(wren.player)).await;
    assert_eq!(wren.stories().await["asked"], json!([]));
    assert_eq!(host.ok("links", table.id()).await, json!([]));

    table.invite(&mut host, &mut wren).await;
    let link = host.ok("links", table.id()).await[0]["id"].clone();
    let stop = json!({ "story": table.story, "id": link });
    host.ok("links/stop", stop.clone()).await;
    assert_eq!(host.post("links/stop", stop).await.0, 404);
    assert_eq!(host.ok("asks", table.id()).await, json!([]));

    table.invite(&mut host, &mut wren).await;
    wait(&inn, 7).await;
    assert_eq!(
        host.ok("links", table.id()).await.as_array().unwrap().len(),
        1
    );
    wait(&inn, 1).await;
    assert_eq!(host.ok("links", table.id()).await, json!([]));
    assert_eq!(wren.post("ask", ask(&wren, 1)).await.0, 404);
    assert_eq!(host.post("let-in", table.let_in(wren.player)).await.0, 404);

    // Somebody the admin has stopped from sharing invites nobody.
    table.invite(&mut host, &mut wren).await;
    let mut db = inn.db.begin().await.unwrap();
    moderation::set_stopped(&mut db, host.account, true)
        .await
        .unwrap();
    db.commit().await.unwrap();
    assert_eq!(host.ok("links", table.id()).await, json!([]));
    let link = json!({
        "story": table.story, "find_hash": blob(1, 32), "blob": invite(3),
    });
    assert_eq!(host.post("links/new", link).await, (403, code("forbidden")));
}

#[tokio::test]
async fn at_most_six_people_are_in_a_story() {
    let inn = inn(false).await;
    let mut host = Person::new(&inn).await;
    let mut table = Table::open(&mut host).await;
    for _ in 1..MAX_PLAYERS {
        let mut guest = Person::new(&inn).await;
        table.join(&mut host, &mut guest).await;
    }
    let mut late = Person::new(&inn).await;
    table.invite(&mut host, &mut late).await;
    let refused = host.post("let-in", table.let_in(late.player)).await;
    assert_eq!(refused, (413, code("too_large")));
    // They still wait, and nothing else changed.
    assert_eq!(late.stories().await["asked"], json!([late.player]));
    assert_eq!(
        host.stories().await["stories"][0]["players"]["number"],
        table.number
    );
}

/// The same answer for a stranger, for somebody who was taken out and for a story
/// that does not exist, on every route that names one.
#[tokio::test]
async fn whoever_is_not_in_a_story_learns_nothing() {
    let inn = inn(false).await;
    let (table, mut host, mut wren, _) = three(&inn).await;
    let mut stranger = Person::new(&inn).await;
    host.ok("take-out", table.of(wren.player)).await;

    let nowhere = Table {
        story: Uuid::new_v4(),
        ..table
    };
    for table in [&table, &nowhere] {
        let picture = json!({ "story": table.story, "id": Uuid::new_v4() });
        let mut link = picture.clone();
        link["find_hash"] = blob(1, 32).into();
        link["blob"] = invite(1).into();
        let query = json!({ "story": table.story, "private": false, "since": 0 });
        let doing = json!({ "story": table.story, "what": "writing", "on": true });
        let leave = json!({ "story": table.story, "erase": true });
        let play = json!({ "story": table.story, "tab": Uuid::new_v4(), "take": true });
        for (path, body) in [
            ("links", table.id()),
            ("links/new", link.clone()),
            ("links/stop", link),
            ("asks", table.id()),
            ("asks/refuse", table.of(host.player)),
            ("let-in", table.let_in(host.player)),
            ("key", table.new_key(Uuid::new_v4(), None, &[])),
            ("take-out", table.of(host.player)),
            ("leave", leave),
            ("erase", table.of(host.player)),
            ("end", table.id()),
            ("changes", query),
            ("write", table.batch([&table.record("message", 1)])),
            ("pictures/get", picture.clone()),
            ("pictures/delete", picture),
            ("doing", doing),
            ("play", play),
        ] {
            for person in [&mut stranger, &mut wren] {
                let answer = person.post(path, body.clone()).await;
                assert_eq!(answer, (404, code("not_found")), "{path}");
            }
        }
    }
    assert_eq!(stranger.stories().await["stories"], json!([]));
}

#[tokio::test]
async fn players_never_learn_each_others_account() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    table.say(&mut host, 1).await;
    // The same two people meet again in another story.
    let first = wren.player;
    host.player = Uuid::new_v4();
    wren.player = Uuid::new_v4();
    let mut second = Table::open(&mut host).await;
    second.join(&mut host, &mut wren).await;
    second.say(&mut host, 1).await;

    let mut seen = wren.stories().await.to_string();
    for one in [&table, &second] {
        seen += &json!(wren.changes(one, false).await).to_string();
    }
    assert!(seen.contains(&first.to_string()));
    let accounts: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM users")
        .fetch_all(&inn.db)
        .await
        .unwrap();
    assert_eq!(accounts.len(), 3);
    for account in accounts {
        assert!(!seen.contains(&account.to_string()));
    }
    assert!(!seen.contains("inn.example"));
}

#[tokio::test]
async fn two_who_write_at_once_both_appear_in_one_order() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let one = table.record("message", 1);
    let two = table.record("message", 2);
    let batches = [table.batch([&one]), table.batch([&two])];
    let [first, second] = batches;
    let (a, b) = tokio::join!(wren.post("write", first), finch.post("write", second));
    let mut answers = [a.0, b.0];
    answers.sort_unstable();
    assert_eq!(answers, [204, 409]);

    // Whoever was slower fetches, and sends it again under the same id.
    let found = finch.changes(&table, false).await;
    table.last = found[0]["place"].as_u64().unwrap();
    let (late, message) = if a.0 == 409 {
        (&mut wren, one)
    } else {
        (&mut finch, two)
    };
    late.ok("write", table.batch([&message])).await;
    let order = host.changes(&table, false).await;
    assert_eq!(order.len(), 2);
    assert_eq!(order, wren.changes(&table, false).await);
    assert_eq!(order, finch.changes(&table, false).await);
}

#[tokio::test]
async fn only_a_newer_message_sends_one_back() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let message = table.say(&mut host, 1).await;
    // A line of the Ledger and a changed message are no newer message.
    let ledger = table.record("ledger", 2);
    let edit = again(&message, 1, false, sealed(table.vault, 3));
    host.ok("write", table.batch([&ledger, &edit])).await;
    let place = table.last;
    table.say(&mut wren, 4).await;

    let found = finch.changes(&table, false).await;
    let edited = found.iter().find(|one| one["id"] == message["id"]).unwrap();
    assert_eq!(edited["place"], place, "its place never changes");
    assert_eq!(edited["seq"], 3);
    assert_eq!(edited["version"], 2);
    let hash = base64(&Sha256::digest(sealed_in(table.vault, 256, 3)));
    assert_eq!(edited["hash"], hash);

    // Naming a message that is not there yet is no way around it.
    let mut ahead = table.batch([&table.record("message", 5)]);
    ahead["seen"] = (table.last + 1).into();
    assert_eq!(finch.post("write", ahead).await, (409, code("conflict")));
}

/// Three times too late, and the next place is free for that player.
#[tokio::test]
async fn nobody_is_kept_out_by_faster_writers() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    for _ in 0..3 {
        let late = table.batch([&table.record("message", 1)]);
        table.say(&mut host, 2).await;
        assert_eq!(wren.post("write", late).await.0, 409);
    }
    let next = table.batch([&table.record("message", 3)]);
    for person in [&mut host, &mut finch] {
        let answer = person.post("write", next.clone()).await;
        assert_eq!(answer, (429, code("rate_limited")));
    }
    // Everything but a message still gets through.
    host.ok("write", table.batch([&table.record("ledger", 1)]))
        .await;
    table.say(&mut wren, 3).await;
    table.say(&mut finch, 4).await;
}

#[tokio::test]
async fn a_player_sends_ten_messages_a_minute() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    for _ in 0..10 {
        table.say(&mut wren, 1).await;
    }
    let more = table.batch([&table.record("message", 1)]);
    assert_eq!(wren.post("write", more).await, (429, code("rate_limited")));
    for _ in 0..11 {
        table.say(&mut host, 1).await;
    }
}

#[tokio::test]
async fn everybody_writes_their_own_and_the_host_the_rest() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let forbidden = (403, code("forbidden"));
    for kind in ["story", "cast", "ledger", "closing"] {
        let batch = table.batch([&table.record(kind, 1)]);
        assert_eq!(wren.post("write", batch).await, forbidden, "{kind}");
    }
    let closing = table.batch([&table.record("closing", 1)]);
    assert_eq!(host.post("write", closing).await, forbidden);
    for record in [
        private("message", finch.player),
        private("persona", finch.player),
        private("ledger", wren.player),
        table.record("persona", 1),
    ] {
        let batch = table.batch([&record]);
        assert_eq!(wren.post("write", batch).await, forbidden);
    }

    let message = table.say(&mut wren, 1).await;
    let edit = again(&message, 1, false, sealed(table.vault, 2));
    let gone = again(&message, 1, true, sealed(table.vault, 3));
    // Not even the host puts words into a player's mouth.
    for person in [&mut host, &mut finch] {
        let batch = table.batch([&edit]);
        assert_eq!(person.post("write", batch).await, forbidden);
    }
    let batch = table.batch([&gone]);
    assert_eq!(finch.post("write", batch.clone()).await, forbidden);
    host.ok("write", batch).await;
    let found = finch.changes(&table, false).await;
    assert_eq!(found[0]["removed"], true);
    assert_eq!(found[0]["author"], json!(wren.player));
    assert_eq!(found[0]["blob"], sealed(table.vault, 3));
    // What is removed stays removed, whoever tries.
    let back = again(&message, 2, false, sealed(table.vault, 4));
    let batch = table.batch([&back]);
    assert_eq!(wren.post("write", batch).await, (409, code("conflict")));

    // All or nothing.
    let good = table.record("message", 5);
    let batch = table.batch([&good, &edit]);
    assert_ne!(wren.post("write", batch).await.0, 204);
    assert_eq!(finch.changes(&table, false).await.len(), 1);
}

#[tokio::test]
async fn what_cannot_be_locked_is_refused() {
    let inn = inn(false).await;
    let (table, mut host, wren, _) = three(&inn).await;
    let good = table.record("message", 1);
    let text = base64(&[b't'; 389]);
    for (field, value) in [
        ("blob", json!(text)),
        ("blob", json!(sealed(Uuid::new_v4(), 1))),
        ("blob", json!(boxed(1, 1))),
        ("for_host", json!(boxed(1, 1))),
        ("only", json!(wren.player)),
        ("removes", json!(true)),
    ] {
        let mut bad = good.clone();
        bad[field] = value;
        let answer = host.post("write", table.batch([&bad])).await;
        assert_eq!(answer, (400, code("bad_request")), "{field}");
    }
    let mut wrong_box = private("ledger", wren.player);
    wrong_box["for_host"] = boxed(7, 1).into();
    let answer = host.post("write", table.batch([&wrong_box])).await;
    assert_eq!(answer.0, 400);
    let twice = table.batch([&good, &good]);
    assert_eq!(host.post("write", twice).await.0, 400);
}

/// Nobody else gets such a record, and nothing they get changes because of it.
#[tokio::test]
async fn a_record_for_one_player_is_noticed_by_nobody_else() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    table.say(&mut host, 1).await;
    let everything = async |person: &mut Person, table: &Table| {
        let shared = json!({ "story": table.story, "private": false, "since": 0 });
        let private = json!({ "story": table.story, "private": true, "since": 0 });
        let news = first_line(&inn, person, table).await;
        [
            person.ok("changes", shared).await,
            person.ok("changes", private).await,
            person.stories().await,
            news,
        ]
    };
    let before = everything(&mut finch, &table).await;
    let secret = private("ledger", wren.player);
    host.ok("write", table.batch([&secret])).await;
    let persona = private("persona", wren.player);
    wren.ok("write", table.batch([&persona])).await;
    host.ok("write", table.batch([&private("ledger", wren.player)]))
        .await;
    assert_eq!(everything(&mut finch, &table).await, before);

    // Each of the two gets the half that is locked for them.
    let hers = wren.changes(&table, true).await;
    let his = host.changes(&table, true).await;
    assert_eq!((hers.len(), his.len()), (3, 3));
    assert_eq!(ids(&hers), ids(&his));
    assert_eq!(hers[0]["blob"], boxed(1, 7));
    assert_eq!(his[0]["blob"], boxed(1, 8));
    let edit = again(&secret, 1, false, boxed(1, 9));
    let batch = table.batch([&edit]);
    assert_eq!(finch.post("write", batch.clone()).await.0, 403);
    host.ok("write", batch).await;
    assert_eq!(wren.changes(&table, true).await[2]["version"], 2);
    let next = table.say(&mut finch, 1).await;
    let found = finch.changes(&table, false).await;
    assert_eq!(found[1]["id"], next["id"]);
    assert_eq!(found[1]["seq"], 2, "no gap in the numbers");
}

#[tokio::test]
async fn whoever_is_taken_out_reads_and_writes_nothing_more() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let old = table.say(&mut wren, 1).await;
    host.ok("take-out", table.of(wren.player)).await;
    assert_eq!(wren.stories().await["stories"], json!([]));

    // Nobody writes before there is a new key, but something can be taken away.
    let closed = (409, code("story_closed"));
    let batch = table.batch([&table.record("message", 2)]);
    assert_eq!(host.post("write", batch.clone()).await, closed);
    assert_eq!(finch.post("write", batch.clone()).await, closed);
    let state = &finch.stories().await["stories"][0];
    assert_eq!(state["state"], "waits_for_host");
    assert_eq!(state["still_in"], json!([host.player, finch.player]));

    // It has to reach everybody who is left, and nobody else.
    let new = Uuid::new_v4();
    let conflict = (409, code("conflict"));
    let short = table.new_key(new, None, &[]);
    assert_eq!(host.post("key", short).await, conflict);
    let long = table.new_key(new, None, &[&wren, &finch]);
    assert_eq!(host.post("key", long).await, conflict);
    let same = table.new_key(table.vault, None, &[&finch]);
    assert_eq!(host.post("key", same).await, conflict);
    let mut behind = table.new_key(new, None, &[&finch]);
    behind["seen"] = 0.into();
    assert_eq!(host.post("key", behind).await, conflict);
    let before = table.vault;
    table.change_key(&mut host, None, &[&finch]).await;

    // The old key is over for writing.
    assert_eq!(finch.post("write", batch).await, closed);
    table.say(&mut finch, 3).await;
    let found = finch.changes(&table, false).await;
    assert_eq!(
        found.len(),
        3,
        "the old message, the closing and the new one"
    );
    let query = json!({ "story": table.story, "private": false, "since": 0 });
    assert_eq!(wren.post("changes", query).await.0, 404);
    // An old message can be removed with the key it had, and no longer rewritten.
    for (vault, removes, status) in [
        (table.vault, false, 403),
        (before, false, 409),
        // Somebody new would otherwise learn of it.
        (table.vault, true, 400),
        (before, true, 204),
    ] {
        let mut batch = table.batch([&again(&old, 1, removes, sealed(vault, 4))]);
        batch["vault"] = json!(vault);
        assert_eq!(host.post("write", batch).await.0, status);
    }
    assert_eq!(finch.changes(&table, false).await[2]["removed"], true);
}

#[tokio::test]
async fn nobody_rewrites_what_an_old_key_locked() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, finch) = three(&inn).await;
    let old = table.say(&mut wren, 1).await;
    let cast = table.record("cast", 1);
    host.ok("write", table.batch([&cast])).await;
    table.change_key(&mut host, None, &[&wren, &finch]).await;
    let edit = again(&old, 1, false, sealed(table.vault, 2));
    let answer = wren.post("write", table.batch([&edit])).await;
    assert_eq!(answer, (403, code("forbidden")));
    // The same for everything else: it is written anew.
    let edit = again(&cast, 1, false, sealed(table.vault, 2));
    let answer = host.post("write", table.batch([&edit])).await;
    assert_eq!(answer, (403, code("forbidden")));
}

#[tokio::test]
async fn somebody_let_in_from_here_on_gets_nothing_from_before() {
    let inn = inn(false).await;
    let mut host = Person::new(&inn).await;
    let mut wren = Person::new(&inn).await;
    let mut finch = Person::new(&inn).await;
    let mut table = Table::open(&mut host).await;
    table.join(&mut host, &mut wren).await;
    let first = table.say(&mut host, 1).await;
    let picture = Uuid::new_v4();
    let data = sealed_in(table.vault, 512, 1);
    assert_eq!(
        put(&inn, &host, &table, picture, &first["id"], &data).await,
        204
    );
    table.invite(&mut host, &mut finch).await;
    let old = table.vault;
    let joins = Some(finch.player);
    table.change_key(&mut host, joins, &[&wren, &finch]).await;
    let second = table.say(&mut host, 2).await;
    let ask = json!({ "story": table.story, "id": picture });
    assert_eq!(finch.post("pictures/get", ask.clone()).await.0, 404);
    assert_eq!(wren.post("pictures/get", ask).await.0, 200);

    let found = finch.changes(&table, false).await;
    assert_eq!(ids(&found), [&second["id"]]);
    // Nor do the numbers tell how much there was.
    assert_eq!(
        (&found[0]["place"], &found[0]["seq"]),
        (&json!(1), &json!(1))
    );
    let query = json!({ "story": table.story, "private": false, "since": 1 });
    let rest = finch.ok("changes", query).await;
    assert_eq!(rest, json!({ "records": [], "next": null, "latest": 1 }));
    assert_eq!(first_line(&inn, &finch, &table).await["latest"], 1);
    assert_eq!(found[0]["vault"], json!(table.vault));
    // Nothing moves for them when something older goes.
    let gone = again(&first, 1, true, sealed(old, 1));
    host.ok("write", table.batch([&gone])).await;
    assert_eq!(finch.ok("changes", all(&table)).await["latest"], 1);
    assert_eq!(first_line(&inn, &finch, &table).await["latest"], 1);
    assert_eq!(wren.changes(&table, false).await[2]["vault"], json!(old));
    let story = &finch.stories().await["stories"][0];
    assert_eq!(story["handed"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn a_list_is_taken_only_after_the_one_it_replaces() {
    let inn = inn(false).await;
    let mut host = Person::new(&inn).await;
    let mut wren = Person::new(&inn).await;
    let table = Table::open(&mut host).await;
    table.invite(&mut host, &mut wren).await;
    let good = table.let_in(wren.player);
    for (replaces, number) in [(999, 1001), (1000, 1000), (1000, 999)] {
        let mut bad = good.clone();
        bad["replaces"] = replaces.into();
        bad["players"]["number"] = number.into();
        assert_eq!(host.post("let-in", bad).await, (409, code("conflict")));
    }
    // A browser cannot tell larger numbers apart.
    let mut huge = good.clone();
    huge["players"]["number"] = (1_u64 << 53).into();
    assert_eq!(host.post("let-in", huge).await.0, 400);
    // Keys the story never had, and a hand-over without the one in use.
    for vaults in [
        vec![table.vault, Uuid::new_v4()],
        vec![Uuid::new_v4()],
        vec![],
    ] {
        let mut bad = good.clone();
        let handed = vaults
            .into_iter()
            .map(|vault| json!({ "player": wren.player, "vault": vault, "blob": boxed(7, 4) }));
        bad["handed"] = handed.collect();
        assert_eq!(host.post("let-in", bad).await.0, 400);
    }
    for (path, body) in [
        ("let-in", good.clone()),
        ("take-out", table.of(host.player)),
        ("links", table.id()),
        ("asks", table.id()),
        ("end", table.id()),
        ("key", table.new_key(Uuid::new_v4(), None, &[])),
    ] {
        let mut other = Person::new(&inn).await;
        let mut table = Table::open(&mut host).await;
        table.join(&mut host, &mut other).await;
        let mut body = body;
        body["story"] = json!(table.story);
        assert_eq!(other.post(path, body).await.0, 403, "{path}");
        host.player = Uuid::new_v4();
    }
    host.ok("let-in", good).await;
}

/// Someone who reads the mail can reset the password and start fresh. That must
/// not be enough to end a story or to take anybody out.
#[tokio::test]
async fn a_change_needs_the_key_from_when_one_came_in() {
    let inn = inn(false).await;
    let (table, host, mut wren, finch) = three(&inn).await;
    let mut thief = host.without_key(&inn).await;
    let unproven = (403, code("vault_unproven"));
    let leave = json!({ "story": table.story, "erase": true });
    let start = json!({
        "story": Uuid::new_v4(), "vault": table.vault, "player": Uuid::new_v4(),
        "players": { "number": 1, "blob": sealed(table.vault, 1) },
    });
    let calls = [
        ("take-out", table.of(wren.player)),
        ("end", table.id()),
        ("leave", leave.clone()),
        ("erase", table.of(host.player)),
        ("write", table.batch([&table.record("message", 1)])),
        ("key", table.new_key(Uuid::new_v4(), None, &[&wren, &finch])),
        (
            "links/new",
            json!({
                "story": table.story, "find_hash": blob(1, 32), "blob": invite(1),
            }),
        ),
        ("start", start.clone()),
    ];
    for (path, body) in &calls {
        assert_eq!(thief.post(path, body.clone()).await, unproven, "{path}");
    }
    let vault = Uuid::new_v4();
    let fresh = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(1, 32) },
        "keys": [key("password", vault, 6), key("recovery", vault, 7)],
        "vault_proof": blob(5, 32),
    });
    let status = thief.browser.post("/api/auth/start-fresh", fresh).await.0;
    assert_eq!(status, 204);
    for (path, body) in calls.iter().filter(|(path, _)| *path != "start") {
        assert_eq!(thief.post(path, body.clone()).await, unproven, "{path}");
    }
    assert_eq!(wren.stories().await["stories"][0]["state"], "open");
    // After 30 days whoever really lost their key can clear up.
    sqlx::query("UPDATE vaults SET left_at = left_at - ? WHERE left_at IS NOT NULL")
        .bind(31 * DAY)
        .execute(&inn.db)
        .await
        .unwrap();
    let answer = thief.post("take-out", table.of(wren.player)).await;
    assert_eq!(answer, unproven);
    thief.ok("end", table.id()).await;
    assert_eq!(wren.stories().await["stories"][0]["state"], "ended");
}

/// The host may be away for long, and nobody has to wait with that.
#[tokio::test]
async fn a_message_can_be_removed_while_the_story_waits() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, finch) = three(&inn).await;
    let message = table.say(&mut wren, 1).await;
    host.ok("take-out", table.of(finch.player)).await;
    let gone = again(&message, 1, true, sealed(table.vault, 2));
    let both = table.batch([&gone, &table.record("message", 1)]);
    assert_eq!(wren.post("write", both).await, (409, code("story_closed")));
    wren.ok("write", table.batch([&gone])).await;
    assert_eq!(host.changes(&table, false).await[0]["removed"], true);
}

#[tokio::test]
async fn a_story_that_ends_can_be_read_for_30_days() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    table.say(&mut host, 1).await;
    let mut late = Person::new(&inn).await;
    table.invite(&mut host, &mut late).await;
    host.ok("end", table.id()).await;

    assert_eq!(late.post("ask", ask(&late, 1)).await.0, 404);
    let closed = (409, code("story_closed"));
    let batch = table.batch([&table.record("message", 2)]);
    assert_eq!(host.post("write", batch).await, closed);
    let key = table.new_key(Uuid::new_v4(), None, &[]);
    assert_eq!(host.post("key", key).await, closed);
    wait(&inn, 30).await;
    // Ending it again does not keep it for longer.
    host.ok("end", table.id()).await;
    assert_eq!(wren.changes(&table, false).await.len(), 1);
    assert!(stored(&inn, host.account).await > 0);
    wait(&inn, 1).await;
    assert_eq!(wren.stories().await["stories"], json!([]));
    assert_eq!(stored(&inn, host.account).await, 0);
}

#[tokio::test]
async fn a_story_outlives_its_hosts_account() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    table.say(&mut host, 1).await;
    let gone = host
        .browser
        .post("/api/auth/account/delete", json!({}))
        .await;
    assert_eq!(gone.0, 204, "{gone:?}");
    let story = &wren.stories().await["stories"][0];
    assert_eq!(story["state"], "ended");
    assert_eq!(story["still_in"], json!([wren.player, finch.player]));
    assert_eq!(wren.changes(&table, false).await.len(), 1);
    let left: i64 =
        sqlx::query_scalar("SELECT count(*) FROM together_stories WHERE user_id IS NOT NULL")
            .fetch_one(&inn.db)
            .await
            .unwrap();
    assert_eq!(left, 0);

    // Once nobody is in it any more, it goes before the 30 days are over.
    let leave = json!({ "story": table.story, "erase": false });
    wren.ok("leave", leave.clone()).await;
    wait(&inn, 0).await;
    assert_eq!(finch.changes(&table, false).await.len(), 1);
    finch.ok("leave", leave).await;
    wait(&inn, 0).await;
    let stories: i64 = sqlx::query_scalar("SELECT count(*) FROM together_records")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(stories, 0);
}

#[tokio::test]
async fn a_player_who_deletes_the_account_leaves() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    let message = table.say(&mut wren, 1).await;
    let gone = wren
        .browser
        .post("/api/auth/account/delete", json!({}))
        .await;
    assert_eq!(gone.0, 204);
    let story = &host.stories().await["stories"][0];
    assert_eq!(story["state"], "waits_for_host");
    assert_eq!(story["still_in"].as_array().unwrap().len(), 2);
    let found = host.changes(&table, false).await;
    assert_eq!(found[0]["id"], message["id"]);
    assert_eq!(found[0]["blob"], message["blob"]);
}

#[tokio::test]
async fn whoever_leaves_can_delete_what_they_wrote() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let hers = table.say(&mut wren, 1).await;
    let picture = Uuid::new_v4();
    let data = sealed_in(table.vault, 512, 1);
    assert_eq!(
        put(&inn, &wren, &table, picture, &hers["id"], &data).await,
        204
    );
    let persona = private("persona", wren.player);
    wren.ok("write", table.batch([&persona])).await;
    let his = table.say(&mut host, 2).await;
    let theirs = table.say(&mut finch, 3).await;

    let host_leaves = json!({ "story": table.story, "erase": false });
    assert_eq!(host.post("leave", host_leaves).await.0, 403);
    let leave = json!({ "story": table.story, "erase": true });
    wren.ok("leave", leave).await;
    let found = host.changes(&table, false).await;
    assert_eq!(ids(&found), [&his["id"], &theirs["id"], &hers["id"]]);
    assert_eq!(
        (&found[2]["blob"], &found[2]["version"]),
        (&Value::Null, &json!(2))
    );
    let sent = BASE64_STANDARD.decode(hers["blob"].as_str().unwrap());
    let hash = base64(&Sha256::digest(sent.unwrap()));
    assert_eq!(found[2]["hash"], hash);
    assert_eq!(host.changes(&table, true).await[0]["blob"], Value::Null);
    let get = json!({ "story": table.story, "id": picture });
    assert_eq!(host.post("pictures/get", get).await.0, 404);
    let before = table.vault;
    // The host's browser signs it later, with the key it had.
    table.change_key(&mut host, None, &[&finch]).await;
    let signed = again(&hers, 2, true, sealed(before, 4));
    host.ok("write", table.batch([&signed])).await;

    // Somebody who was taken out has 30 days for it.
    host.ok("take-out", table.of(finch.player)).await;
    wait(&inn, 30).await;
    let left = finch.stories().await["left"].clone();
    assert_eq!(left[0]["player"], json!(finch.player));
    let mine = table.of(finch.player);
    assert_eq!(wren.post("erase", mine.clone()).await.0, 404);
    finch.ok("erase", mine.clone()).await;
    let found = host.changes(&table, false).await;
    let gone = found.iter().find(|one| one["id"] == theirs["id"]).unwrap();
    assert_eq!(gone["blob"], Value::Null);
    let kept = found.iter().find(|one| one["id"] == his["id"]).unwrap();
    assert_eq!(kept["blob"], his["blob"]);
    wait(&inn, 1).await;
    assert_eq!(finch.stories().await["left"], json!([]));
    assert_eq!(finch.post("erase", mine).await.0, 404);
}

#[tokio::test]
async fn a_switched_off_host_pauses_the_story() {
    let inn = inn(false).await;
    let (table, host, mut wren, _) = three(&inn).await;
    let switch = async |off: bool| {
        sqlx::query("UPDATE users SET disabled = ? WHERE id = ?")
            .bind(off)
            .bind(host.account)
            .execute(&inn.db)
            .await
            .unwrap();
    };
    switch(true).await;
    assert_eq!(
        wren.stories().await["stories"][0]["state"],
        "waits_for_host"
    );
    let batch = table.batch([&table.record("message", 1)]);
    assert_eq!(
        wren.post("write", batch.clone()).await,
        (409, code("story_closed"))
    );
    switch(false).await;
    wren.ok("write", batch).await;
}

async fn put(
    inn: &Inn,
    person: &Person,
    table: &Table,
    id: Uuid,
    record: &Value,
    data: &[u8],
) -> u16 {
    let request = Request::builder()
        .method(Method::PUT)
        .uri("/api/together/pictures")
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, person.browser.cookies())
        .header("x-story-id", table.story.to_string())
        .header("x-picture-id", id.to_string())
        .header("x-record-id", record.as_str().unwrap())
        .body(Body::from(data.to_vec()))
        .unwrap();
    let response = inn.app.clone().oneshot(request).await.unwrap();
    response.status().as_u16()
}

#[tokio::test]
async fn pictures_follow_their_record() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let message = table.say(&mut wren, 1).await;
    let secret = private("ledger", wren.player);
    host.ok("write", table.batch([&secret])).await;
    let data = sealed_in(table.vault, 512, 1);
    let (open, hidden) = (Uuid::new_v4(), Uuid::new_v4());
    let id = &message["id"];
    for _ in 0..2 {
        assert_eq!(put(&inn, &wren, &table, open, id, &data).await, 204);
    }
    let other = sealed_in(table.vault, 512, 2);
    assert_eq!(put(&inn, &wren, &table, open, id, &other).await, 409);
    assert_eq!(put(&inn, &host, &table, hidden, id, &data).await, 403);
    let foreign = sealed_in(Uuid::new_v4(), 512, 2);
    assert_eq!(put(&inn, &wren, &table, hidden, id, &foreign).await, 409);
    assert_eq!(
        put(&inn, &wren, &table, hidden, id, b"a picture").await,
        409
    );
    let nothing = json!(Uuid::new_v4());
    assert_eq!(put(&inn, &wren, &table, hidden, &nothing, &data).await, 404);
    let secret = &secret["id"];
    assert_eq!(
        put(&inn, &host, &table, hidden, secret, &foreign).await,
        204
    );

    let get = |id: Uuid| json!({ "story": table.story, "id": id });
    for person in [&mut host, &mut wren, &mut finch] {
        assert_eq!(person.post("pictures/get", get(open)).await.0, 200);
    }
    assert_eq!(wren.post("pictures/get", get(hidden)).await.0, 200);
    assert_eq!(finch.post("pictures/get", get(hidden)).await.0, 404);
    // Somebody else's stays, and the host may take away anything.
    finch.ok("pictures/delete", get(open)).await;
    assert_eq!(finch.post("pictures/get", get(open)).await.0, 200);
    host.ok("pictures/delete", get(open)).await;
    assert_eq!(finch.post("pictures/get", get(open)).await.0, 404);

    assert_eq!(put(&inn, &wren, &table, open, id, &data).await, 204);
    let gone = again(&message, 1, true, sealed(table.vault, 3));
    wren.ok("write", table.batch([&gone])).await;
    assert_eq!(host.post("pictures/get", get(open)).await.0, 404);
    assert_eq!(put(&inn, &wren, &table, open, id, &data).await, 409);
}

/// Everything counts for the host, and a player can neither fill the host's
/// storage nor the whole story.
#[tokio::test]
async fn a_story_has_a_limit_and_each_player_a_share_of_it() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let share = USER_STORAGE as usize / 4 / 8;
    let message = table.say(&mut wren, 1).await;
    let before = stored(&inn, host.account).await;
    let id = &message["id"];
    let half = sealed_in(table.vault, (share / 2 - 1) / 65_536 * 65_536, 1);
    let picture = Uuid::new_v4();
    assert_eq!(put(&inn, &wren, &table, picture, id, &half).await, 204);
    let after = stored(&inn, host.account).await;
    assert_eq!(after - before, half.len() as i64 + 200);
    assert_eq!(stored(&inn, wren.account).await, 0);
    let more = Uuid::new_v4();
    assert_eq!(put(&inn, &wren, &table, more, id, &half).await, 204);
    assert_eq!(
        put(&inn, &wren, &table, Uuid::new_v4(), id, &half).await,
        507
    );
    // The others still have theirs.
    let other = table.say(&mut finch, 1).await;
    let id = &other["id"];
    assert_eq!(
        put(&inn, &finch, &table, Uuid::new_v4(), id, &half).await,
        204
    );

    // With little room left, only the host goes on.
    sqlx::query("UPDATE storage SET bytes = ? WHERE user_id = ?")
        .bind(USER_STORAGE as i64 / 100 * 95)
        .bind(host.account)
        .execute(&inn.db)
        .await
        .unwrap();
    let batch = table.batch([&table.record("message", 1)]);
    let full = (507, code("storage_full"));
    assert_eq!(finch.post("write", batch).await, full);
    // Taking something away works all the same.
    let gone = again(&other, 1, true, sealed(table.vault, 3));
    finch.ok("write", table.batch([&gone])).await;
    table.say(&mut host, 1).await;
}

type Receipt = (Vec<u8>, Option<Uuid>, Uuid);

async fn receipts(inn: &Inn) -> Vec<Receipt> {
    sqlx::query_as("SELECT hash, user_id, player FROM together_receipts")
        .fetch_all(&inn.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn who_sent_a_message_is_known_for_90_days() {
    let inn = inn(false).await;
    let (mut table, _, mut wren, _) = three(&inn).await;
    let message = table.say(&mut wren, 9).await;
    let gone = again(&message, 1, true, sealed(table.vault, 3));
    let wish = table.record("wish", 4);
    let yes = private("yes", wren.player);
    wren.ok("write", table.batch([&gone, &wish, &yes])).await;
    // Removing the message does not take the proof away, and nothing else has one.
    let sent = BASE64_STANDARD.decode(message["blob"].as_str().unwrap());
    let hash = Sha256::digest(sent.unwrap()).to_vec();
    let mine = (hash, Some(wren.account), wren.player);
    assert_eq!(receipts(&inn).await, [mine]);
    wait(&inn, 90).await;
    assert_eq!(receipts(&inn).await.len(), 1);
    wait(&inn, 1).await;
    assert_eq!(receipts(&inn).await.len(), 0);
}

#[tokio::test]
async fn receipts_go_30_days_after_the_story_has_ended() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    table.say(&mut wren, 9).await;
    let mut other = Table::open(&mut host).await;
    other.say(&mut host, 8).await;
    host.ok("end", table.id()).await;
    wait(&inn, 30).await;
    assert_eq!(receipts(&inn).await.len(), 2);
    wait(&inn, 1).await;
    let left = receipts(&inn).await;
    assert_eq!(left.len(), 1, "the other story goes on");
    assert_eq!(left[0].1, Some(host.account));
}

/// Neither counts towards a limit, so both have to be small.
#[tokio::test]
async fn removals_and_closings_have_little_room() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, finch) = three(&inn).await;
    let big = |vault, size| base64(&sealed_in(vault, size, 1));
    let wish = table.record("wish", 1);
    let yes = private("yes", wren.player);
    wren.ok("write", table.batch([&wish, &yes])).await;
    let mut boxes = again(&yes, 1, true, boxed(1, 2));
    let mut large = vec![7; BOX_OVERHEAD + 512];
    large[..2].copy_from_slice(&[BOX_FORMAT, 1]);
    boxes["for_host"] = base64(&large).into();
    for removal in [again(&wish, 1, true, big(table.vault, 512)), boxes] {
        let answer = wren.post("write", table.batch([&removal])).await;
        assert_eq!(answer, (413, code("too_large")));
    }

    let players = [&wren, &finch];
    let key = table.new_key(Uuid::new_v4(), None, &players);
    let refused = async |host: &mut Person, closing: Value, status: u16| {
        let mut key = key.clone();
        key["closing"] = closing;
        assert_eq!(host.post("key", key).await.0, status);
    };
    refused(&mut host, json!([]), 400).await;
    let part = |size| {
        let mut part = table.record("closing", 1);
        part["blob"] = big(table.vault, size).into();
        part
    };
    refused(&mut host, json!([part(16_384)]), 413).await;
    refused(&mut host, json!([part(4096), part(4096), part(256)]), 413).await;
    // Each record of the vault makes room for its line.
    for fill in 0..5 {
        let many: Vec<Value> = (0..10).map(|_| table.record("cast", fill)).collect();
        let batch = json!({
            "story": table.story, "vault": table.vault, "seen": 0, "writes": many,
        });
        host.ok("write", batch).await;
    }
    let closing = part(16_384);
    let mut key = key.clone();
    key["closing"] = json!([closing]);
    let vault = key["vault"].clone();
    host.ok("key", key).await;

    // And nobody takes it away again.
    let gone = again(&closing, 1, true, sealed(table.vault, 1));
    table.vault = vault.as_str().unwrap().parse().unwrap();
    let answer = host.post("write", table.batch([&gone])).await;
    assert_eq!(answer, (403, code("forbidden")));
    host.ok("erase", table.of(host.player)).await;
    let records = host.changes(&table, false).await;
    let closing = records.iter().find(|one| one["kind"] == "closing").unwrap();
    assert!(closing["blob"].is_string());
    let cast = records.iter().find(|one| one["kind"] == "cast").unwrap();
    assert!(cast["blob"].is_null());
}

impl Table {
    /// Sends a message that can be opened, and returns what a report of it says.
    async fn say_openly(&mut self, who: &mut Person, author: Uuid, content: &Value) -> Value {
        self.say_exactly(who, author, &content.to_string()).await
    }

    async fn say_exactly(&mut self, who: &mut Person, author: Uuid, content: &str) -> Value {
        let mut message = self.record("message", 0);
        let id: Uuid = message["id"].as_str().unwrap().parse().unwrap();
        let key = *id.as_bytes().repeat(2).first_chunk::<32>().unwrap();
        let place = Place {
            vault: self.vault,
            collection: MESSAGE_COLLECTION,
            id,
            parent: None,
            version: 1,
        };
        let blob = lock(&key, &place, &signed(author, 1, content));
        message["blob"] = base64(&blob).into();
        who.ok("write", self.batch([&message])).await;
        self.last += 1;
        json!({
            "report": Uuid::new_v4(), "id": id, "version": 1, "key": base64(&key),
            "blob": message["blob"], "picture": null,
        })
    }
}

async fn close_report(inn: &Inn, report: Uuid) -> bool {
    let mut db = inn.db.begin().await.unwrap();
    let done = reports::close(&mut db, report).await.is_ok();
    db.commit().await.unwrap();
    done
}

fn id_of(value: &Value) -> Uuid {
    value.as_str().unwrap().parse().unwrap()
}

#[tokio::test]
async fn a_reported_message_is_read_by_the_admin_until_it_is_closed() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let player = wren.player;
    let picture = Uuid::new_v4();
    let place = Place {
        vault: table.vault,
        collection: "together/blob",
        id: picture,
        parent: None,
        version: 1,
    };
    let locked = lock(&[8; 32], &place, b"a drawing of a lighthouse");
    let content = json!({
        "text": "The kettle is mine.", "name": "Wren", "out_of_character": null,
        "going": { "to": { "named": "The lighthouse" }, "with": [] },
        "picture": { "id": picture, "hash": base64(&Sha256::digest(&locked)) },
    });
    let mut first = table.say_openly(&mut wren, player, &content).await;
    first["picture"] = json!({ "key": base64(&[8; 32]), "blob": base64(&locked) });
    let content = json!({ "text": "Rain again.", "written_by": "ai_changed", "picture": null,
        "going": { "to": { "place": Uuid::new_v4() }, "with": [] } });
    // The host's page says it was Wren.
    let mut second = table.say_openly(&mut host, player, &content).await;
    second["report"] = first["report"].clone();
    // Removing it does not help, and whoever was taken out can still report.
    let gone = json!({
        "id": first["id"], "kind": "message", "only": null, "base_version": 1,
        "removes": true, "blob": sealed(table.vault, 1), "for_host": null,
    });
    wren.ok("write", table.batch([&gone])).await;
    host.ok("take-out", table.of(finch.player)).await;
    finch.ok("report", first.clone()).await;
    finch.ok("report", second.clone()).await;
    // Once more, also from somebody else and as another report, changes nothing.
    let mut again = first.clone();
    again["report"] = json!(Uuid::new_v4());
    host.ok("report", again.clone()).await;
    // One's own is not for reporting.
    let own = wren.post("report", again.clone()).await;
    assert_eq!(own, (403, code("forbidden")));

    let found = reports::reported(&inn.db).await.unwrap();
    assert_eq!(found.len(), 1);
    let report = found[0].report;
    assert_eq!(json!(report), first["report"]);
    let accounts: Vec<_> = found[0].messages.iter().map(|one| one.account).collect();
    assert_eq!(accounts, [Some(wren.account), Some(host.account)]);
    let read = json!(reports::read(&inn.state, report).await.unwrap());
    let id = found[0].messages[0].id;
    assert_eq!(
        read,
        json!([
            {
                "id": id, "text": "The kettle is mine.", "name": "Wren", "written_by": null,
                "going_to": "The lighthouse",
                "unreadable": false, "names_another": false,
            },
            {
                "id": found[0].messages[1].id, "text": "Rain again.", "name": null,
                "written_by": "ai_changed", "going_to": null, "unreadable": false,
                "names_another": true,
            },
        ])
    );
    let drawing = reports::picture(&inn.state, id).await.unwrap();
    assert_eq!(drawing.expose(), b"a drawing of a lighthouse");
    let without = reports::picture(&inn.state, found[0].messages[1].id).await;
    assert!(without.is_err());

    // The database holds neither the text nor the message's key.
    let kept: Vec<(Vec<u8>, Option<Vec<u8>>)> =
        sqlx::query_as("SELECT content, picture FROM together_reports")
            .fetch_all(&inn.db)
            .await
            .unwrap();
    let kept = kept
        .into_iter()
        .flat_map(|(one, two)| [one, two.unwrap_or_default()]);
    for bytes in kept {
        for secret in [&b"kettle"[..], b"lighthouse"] {
            assert!(!bytes.windows(secret.len()).any(|part| part == secret));
        }
    }

    // It outlives the story, and shows no account once that is deleted.
    wren.browser
        .post("/api/auth/account/delete", json!({}))
        .await;
    let found = reports::reported(&inn.db).await.unwrap();
    assert_eq!(found[0].messages[0].account, None);
    assert!(close_report(&inn, report).await);
    assert!(!close_report(&inn, report).await);
    assert!(reports::read(&inn.state, report).await.is_err());
    host.ok("report", again).await;
    assert!(reports::reported(&inn.db).await.unwrap().is_empty());
}

#[tokio::test]
async fn an_admin_reads_messages_with_a_fresh_proof_and_the_others_are_told() {
    const LIST: &str = "/admin/api/together";
    const READ: &str = "/admin/api/together/read";
    const PICTURE: &str = "/admin/api/together/picture";
    const CLOSE: &str = "/admin/api/together/close";
    let inn = inn(true).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    let player = wren.player;
    let content = json!({ "text": "The kettle is mine.", "name": "Wren", "picture": null });
    let report = table.say_openly(&mut wren, player, &content).await;
    host.ok("report", report.clone()).await;
    let id = json!({ "id": report["report"] });

    let mut desk = Browser::admin(&inn);
    let mut other = Browser::admin(&inn);
    assert_eq!(desk.get(LIST).await.0, 401);
    for path in [READ, PICTURE, CLOSE] {
        assert_eq!(desk.post(path, id.clone()).await.0, 401, "{path}");
        // Nor does a player get there, not even with a session of their own.
        assert_ne!(host.browser.post(path, id.clone()).await.0, 200, "{path}");
    }
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    set_up_admin(&inn, &mut other, "second@desk.example").await;
    let told = async |other: &mut Browser| {
        let session = other.get("/admin/api/auth/session").await.1;
        let notices = session["notices"].as_array().unwrap().iter();
        notices.map(|one| one["kind"].clone()).collect::<Vec<_>>()
    };

    let (status, list) = desk.get(LIST).await;
    assert_eq!(status, 200);
    assert_eq!(list[0]["messages"][0]["account"], json!(wren.account));
    assert!(!list.to_string().contains("kettle"));
    let old = "UPDATE admin_sessions SET confirmed_at = 0";
    sqlx::query(old).execute(&inn.db).await.unwrap();
    for path in [READ, PICTURE, CLOSE] {
        assert_eq!(desk.post(path, id.clone()).await.0, 403, "{path}");
    }
    assert!(told(&mut other).await.is_empty());
    let fresh = "UPDATE admin_sessions SET confirmed_at = created_at";
    sqlx::query(fresh).execute(&inn.db).await.unwrap();

    let (status, read) = desk.post(READ, id.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(read[0]["text"], "The kettle is mine.");
    assert_eq!(told(&mut other).await, ["reported_messages_opened"]);
    let message = json!({ "id": list[0]["messages"][0]["id"] });
    assert_eq!(desk.post(PICTURE, message).await.0, 404, "it has none");

    assert_eq!(desk.post(CLOSE, id.clone()).await.0, 204);
    assert_eq!(desk.post(CLOSE, id.clone()).await.0, 404);
    assert_eq!(desk.post(READ, id).await.0, 404);
    assert_eq!(desk.get(LIST).await.1, json!([]));
    assert_eq!(
        told(&mut other).await,
        ["reported_messages_opened", "report_closed"]
    );

    // Of the story itself an admin learns its size and whose storage it uses.
    let users = desk.get("/admin/api/users").await.1;
    let users = users.as_array().unwrap().iter();
    let hosts: Vec<_> = users.filter(|one| one["shared_stories"] == 1).collect();
    assert_eq!(hosts.len(), 1);
    assert_eq!(hosts[0]["id"], json!(host.account));
    assert_eq!(hosts[0]["shared_bytes"], 10_000_000, "not exact");
}

#[tokio::test]
async fn nobody_can_make_up_a_report() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    let player = wren.player;
    let hash = base64(&[1; 32]);
    let picture = Uuid::new_v4();
    let content = json!({ "text": "Hello.", "picture": { "id": picture, "hash": hash } });
    let good = table.say_openly(&mut wren, player, &content).await;
    let change = |field: &str, value: Value| {
        let mut other = good.clone();
        other[field] = value;
        other
    };
    let place = Place {
        vault: table.vault,
        collection: MESSAGE_COLLECTION,
        id: id_of(&good["id"]),
        parent: None,
        version: 1,
    };
    let own = |what, text| base64(&lock(&[4; 32], &place, &signed(player, what, text)));
    // Everything opens here, but the server never took it from anybody.
    let mut made_up = change("key", blob(4, 32).into());
    made_up["blob"] = own(1, r#"{ "text": "Something else." }"#).into();
    assert_eq!(host.post("report", made_up.clone()).await.0, 404);
    // A removal, and a message that was taken back.
    for (what, text) in [(2, ""), (1, "null")] {
        made_up["blob"] = own(what, text).into();
        assert_eq!(host.post("report", made_up.clone()).await.0, 400);
    }
    // It opens, and is not the one that the message shows.
    let other = Place {
        collection: "together/blob",
        id: picture,
        ..place
    };
    let other = base64(&lock(&[4; 32], &other, b"another drawing"));
    let other = json!({ "key": blob(4, 32), "blob": other });
    for bad in [
        change("key", blob(4, 32).into()),
        change("key", blob(4, 31).into()),
        change("version", 2.into()),
        change("id", json!(Uuid::new_v4())),
        change("blob", "AAAA".into()),
        change("picture", other),
    ] {
        assert_eq!(host.post("report", bad).await, (400, code("bad_request")));
    }
    let mut stranger = Browser::new(&inn);
    let answer = stranger.post("/api/together/report", good.clone()).await;
    assert_eq!(answer.0, 401);
    assert!(reports::reported(&inn.db).await.unwrap().is_empty());

    // Also before the timer has deleted what ran out.
    sqlx::query("UPDATE together_receipts SET last_day = last_day - ?")
        .bind(91 * DAY)
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(host.post("report", good).await, (404, code("not_found")));
}

/// Two people could otherwise put the blame on an account that does not matter.
#[tokio::test]
async fn nobody_takes_the_blame_for_the_bytes_of_another() {
    let inn = inn(false).await;
    let (table, mut host, mut wren, mut finch) = three(&inn).await;
    let (id, key) = (Uuid::new_v4(), [4; 32]);
    let place = Place {
        vault: table.vault,
        collection: MESSAGE_COLLECTION,
        id,
        parent: None,
        version: 1,
    };
    let locked = lock(
        &key,
        &place,
        &signed(wren.player, 1, r#"{"text":"Go away."}"#),
    );
    let mut early = table.record("message", 0);
    early["blob"] = base64(&locked).into();
    finch.ok("write", table.batch([&early])).await;
    let mut real = early.clone();
    real["id"] = json!(id);
    let mut batch = table.batch([&real]);
    batch["seen"] = 1.into();
    let answer = wren.post("write", batch.clone()).await;
    assert_eq!(answer, (400, code("bad_request")));
    // Nor does the receipt count for another place than its own.
    let report = json!({
        "report": Uuid::new_v4(), "id": id, "version": 1, "key": base64(&key),
        "blob": real["blob"], "picture": null,
    });
    assert_eq!(host.post("report", report).await, (404, code("not_found")));
}

/// Whatever somebody writes, it can be reported.
#[tokio::test]
async fn an_odd_message_can_be_reported_too() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    let player = wren.player;
    let odd = [
        r#"{"text":"Hi","text":"Go away."}"#,
        r#"{"text":"Go away.\ud83d"}"#,
        r#"{"text":"Go away.","name":5}"#,
        r#"{"text":"Go away.","written_by":"robot"}"#,
        r#"{"text":"Go away.","picture":{}}"#,
        r#"{"text":"","going":{"to":{"named":"Go away.","place":5},"with":[]}}"#,
        "Go away.",
    ];
    let report = Uuid::new_v4();
    for content in odd {
        let mut message = table.say_exactly(&mut wren, player, content).await;
        message["report"] = json!(report);
        // A picture with it is no reason to refuse.
        message["picture"] = json!({ "key": blob(4, 32), "blob": sealed(table.vault, 1) });
        host.ok("report", message).await;
    }
    let read = reports::read(&inn.state, report).await.unwrap();
    assert!(read.iter().all(|one| one.unreadable));
    let texts: Vec<&str> = read.iter().map(|one| one.text.expose().as_str()).collect();
    assert_eq!(texts, odd);
}

#[tokio::test]
async fn a_picture_can_come_later_and_does_not_take_the_room_of_text() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, mut finch) = three(&inn).await;
    let player = wren.player;
    let picture = Uuid::new_v4();
    let place = Place {
        vault: table.vault,
        collection: "together/blob",
        id: picture,
        parent: None,
        version: 1,
    };
    let locked = lock(&[8; 32], &place, b"a drawing");
    let content = json!({
        "text": "Look.", "picture": { "id": picture, "hash": base64(&Sha256::digest(&locked)) },
    });
    let without = table.say_openly(&mut wren, player, &content).await;
    let mut with = without.clone();
    with["picture"] = json!({ "key": base64(&[8; 32]), "blob": base64(&locked) });
    with["report"] = json!(Uuid::new_v4());
    let only = async || {
        let found = reports::reported(&inn.db).await.unwrap();
        assert_eq!(found.len(), 1);
        (found[0].report, found[0].messages[0].clone())
    };

    // Added to the report that is there, and also after that was closed.
    finch.ok("report", without.clone()).await;
    assert!(!only().await.1.picture);
    host.ok("report", with.clone()).await;
    let (report, message) = only().await;
    assert_eq!(json!(report), without["report"]);
    let kept = reports::picture(&inn.state, message.id).await.unwrap();
    assert_eq!(kept.expose(), b"a drawing");
    assert!(close_report(&inn, report).await);
    host.ok("report", with.clone()).await;
    assert!(reports::reported(&inn.db).await.unwrap().is_empty());

    let second = json!({ "text": "Look again.", "picture": content["picture"] });
    let without = table.say_openly(&mut wren, player, &second).await;
    finch.ok("report", without.clone()).await;
    assert!(close_report(&inn, id_of(&without["report"])).await);
    let mut with = without.clone();
    with["picture"] = json!({ "key": base64(&[8; 32]), "blob": base64(&locked) });
    host.ok("report", without).await;
    assert!(reports::reported(&inn.db).await.unwrap().is_empty());
    host.ok("report", with.clone()).await;
    let (report, message) = only().await;
    assert!(message.picture && !message.picture_left_out);
    assert!(close_report(&inn, report).await);

    // With no room for pictures the text still gets through.
    sqlx::query(
        "INSERT INTO together_reports (id, report, hash, sent_day, day, content, picture) \
         VALUES (?, ?, zeroblob(32), 0, 0, zeroblob(1), zeroblob(?))",
    )
    .bind(Uuid::new_v4())
    .bind(Uuid::new_v4())
    .bind(USER_STORAGE as i64)
    .execute(&inn.db)
    .await
    .unwrap();
    let third = json!({ "text": "And again.", "picture": content["picture"] });
    let mut with = table.say_openly(&mut wren, player, &third).await;
    with["picture"] = json!({ "key": base64(&[8; 32]), "blob": base64(&locked) });
    host.ok("report", with).await;
    let found = reports::reported(&inn.db).await.unwrap();
    let last = &found[1].messages[0];
    assert!(last.picture_left_out && !last.picture);
    let read = reports::read(&inn.state, found[1].report).await.unwrap();
    assert_eq!(read[0].text.expose(), "And again.");
}

#[tokio::test]
async fn a_report_holds_so_many_messages_and_no_more() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    let report = json!(Uuid::new_v4());
    let author = host.player;
    for number in 0..21 {
        let content = json!({ "text": format!("Line {number}.") });
        let mut message = table.say_openly(&mut host, author, &content).await;
        message["report"] = report.clone();
        let status = wren.post("report", message).await.0;
        assert_eq!(status, if number < 20 { 204 } else { 413 });
    }
}

#[tokio::test]
async fn reports_count_by_the_room_they_take() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, _) = three(&inn).await;
    let author = host.player;
    // Not a message, so it is kept as it is, and each of these signs takes six there.
    let odd = "\u{1}".repeat(1_000_000);
    for number in 0..18 {
        let message = table.say_exactly(&mut host, author, &odd).await;
        let mut taken_back = table.record("message", 1);
        taken_back["id"] = message["id"].clone();
        let status = wren.post("report", message).await.0;
        assert_eq!(status, if number < 17 { 204 } else { 429 });
        // The story itself has less room than all of them need.
        let taken_back = again(
            &taken_back,
            1,
            true,
            taken_back["blob"].as_str().unwrap().into(),
        );
        host.ok("write", table.batch([&taken_back])).await;
    }
}

/// An open request for news.
struct News(Body);

impl News {
    async fn open(inn: &Inn, person: &Person, table: &Table, tab: Uuid) -> Result<Self, u16> {
        Self::open_as(inn, person, table, tab, false).await
    }

    async fn open_as(
        inn: &Inn,
        person: &Person,
        table: &Table,
        tab: Uuid,
        unseen: bool,
    ) -> Result<Self, u16> {
        let body = json!({ "story": table.story, "tab": tab, "unseen": unseen }).to_string();
        let request = Request::builder()
            .method(Method::POST)
            .uri("/api/together/news")
            .header(header::ORIGIN, ORIGIN)
            .header(header::COOKIE, person.browser.cookies())
            .header("x-innkeeper-background", "1")
            .body(Body::from(body))
            .unwrap();
        let response = inn.app.clone().oneshot(request).await.unwrap();
        if response.status() == 200 {
            Ok(Self(response.into_body()))
        } else {
            Err(response.status().as_u16())
        }
    }

    /// The next line that says something, or `None` once the request has ended.
    async fn next(&mut self) -> Option<Value> {
        loop {
            let wait = tokio::time::timeout(Duration::from_secs(10), self.0.frame());
            let frame = wait.await.expect("no news came")?;
            let line = frame.unwrap().into_data().unwrap();
            if line.as_ref() != b"\n" {
                return Some(serde_json::from_slice(&line).unwrap());
            }
        }
    }

    /// Reads on until a line fits.
    async fn until(&mut self, fits: impl Fn(&Value) -> bool) -> Value {
        loop {
            let line = self.next().await.expect("the request ended");
            if fits(&line) {
                return line;
            }
        }
    }

    async fn ends(&mut self) {
        while self.next().await.is_some() {}
    }
}

async fn first_line(inn: &Inn, person: &Person, table: &Table) -> Value {
    let mut news = News::open(inn, person, table, Uuid::new_v4())
        .await
        .unwrap();
    news.next().await.unwrap()
}

#[tokio::test]
async fn news_say_that_something_is_new_and_never_what() {
    let inn = inn(false).await;
    let (mut table, mut host, mut wren, finch) = three(&inn).await;
    let tab = Uuid::new_v4();
    let mut hers = News::open(&inn, &wren, &table, Uuid::new_v4())
        .await
        .unwrap();
    assert_eq!(
        hers.next().await.unwrap(),
        json!({
            "latest": 0, "private": 0, "state": "open", "players": table.number, "asks": 0,
            "here": [wren.player], "writing": [], "goes_on": false, "plays": null,
        })
    );
    let mut his = News::open(&inn, &host, &table, tab).await.unwrap();
    hers.until(|news| news["here"].as_array().unwrap().len() == 2)
        .await;

    let writing = json!({ "story": table.story, "what": "writing", "on": true });
    wren.ok("doing", writing).await;
    let line = his.until(|news| news["writing"] != json!([])).await;
    assert_eq!(line["writing"], json!([wren.player]));
    table.say(&mut wren, 1).await;
    let line = his.until(|news| news["latest"] == 1).await;
    assert_eq!(line["writing"], json!([]), "sent, so no longer writing");

    // Only the host says that the story goes on, and only the host hears which tab
    // plays and who asks.
    let goes_on = json!({ "story": table.story, "what": "playing", "on": true });
    assert_eq!(wren.post("doing", goes_on.clone()).await.0, 403);
    host.ok("doing", goes_on).await;
    let play = |tab, take| json!({ "story": table.story, "tab": tab, "take": take });
    assert_eq!(wren.post("play", play(tab, true)).await.0, 403);
    assert_eq!(host.post("play", play(Uuid::new_v4(), true)).await.0, 409);
    host.ok("play", play(tab, false)).await;
    let mut late = Person::new(&inn).await;
    table.invite(&mut host, &mut late).await;
    let line = his.until(|news| news["asks"] == 1).await;
    assert_eq!(
        (&line["plays"], &line["goes_on"]),
        (&json!(tab), &json!(true))
    );
    let line = first_line(&inn, &finch, &table).await;
    assert_eq!((&line["plays"], &line["asks"]), (&Value::Null, &json!(0)));
    let again = News::open(&inn, &host, &table, tab).await.unwrap();
    drop((his, again));
    let line = hers
        .until(|news| news["here"].as_array().unwrap().len() == 1)
        .await;
    assert_eq!(line["here"], json!([wren.player]));
}

#[tokio::test]
async fn whoever_wants_to_is_here_unseen() {
    let inn = inn(false).await;
    let (table, mut host, wren, finch) = three(&inn).await;
    let tab = Uuid::new_v4();
    let mut his = News::open_as(&inn, &host, &table, tab, true).await.unwrap();
    assert_eq!(his.next().await.unwrap()["here"], json!([]));
    let play = json!({ "story": table.story, "tab": tab, "take": true });
    let answer = host.post("play", play).await;
    assert_eq!(answer, (409, code("conflict")), "nobody would know why");
    let _hers = News::open_as(&inn, &wren, &table, Uuid::new_v4(), true)
        .await
        .unwrap();
    let line = first_line(&inn, &finch, &table).await;
    assert_eq!(line["here"], json!([finch.player]));
}

#[tokio::test]
async fn an_open_request_ends_with_the_right_to_it() {
    let inn = inn(false).await;
    let (mut table, mut host, wren, mut finch) = three(&inn).await;
    let listen = async |person: &Person| {
        News::open(&inn, person, &table, Uuid::new_v4())
            .await
            .unwrap()
    };
    let (mut hers, mut theirs) = (listen(&wren).await, listen(&finch).await);
    host.ok("take-out", table.of(wren.player)).await;
    hers.ends().await;
    theirs.until(|news| news["state"] == "waits_for_host").await;
    assert_eq!(
        News::open(&inn, &wren, &table, Uuid::new_v4()).await.err(),
        Some(404)
    );

    // Signed out in another tab: not one more line.
    let mut again = finch.without_key(&inn).await;
    let account = again.browser.get("/api/auth/session").await.1;
    let show = json!({ "vault": account["vault"], "proof": blob(9, 32) });
    let shown = again.browser.post("/api/auth/vault/show", show).await.0;
    assert_eq!(shown, 204);
    let mut second = listen(&again).await;
    second.next().await.unwrap();
    again.browser.post("/api/auth/sign-out", json!({})).await;
    table.change_key(&mut host, None, &[&finch]).await;
    assert_eq!(second.next().await, None);
    theirs.until(|news| news["state"] == "open").await;

    // The end is the last thing one hears.
    finch
        .ok("leave", json!({ "story": table.story, "erase": false }))
        .await;
    theirs.ends().await;
    let mut his = News::open(&inn, &host, &table, Uuid::new_v4())
        .await
        .unwrap();
    host.ok("end", table.id()).await;
    his.until(|news| news["state"] == "ended").await;
    assert_eq!(his.next().await, None);
}

#[tokio::test]
async fn listening_does_not_count_as_use() {
    let inn = inn(false).await;
    let (table, host, mut wren, _) = three(&inn).await;
    let ask = json!({ "story": table.story, "tab": Uuid::new_v4(), "unseen": false });
    let answer = wren.post("news", ask).await;
    assert_eq!(
        answer,
        (400, code("bad_request")),
        "not marked as background"
    );
    let mut open = Vec::new();
    for _ in 0..8 {
        let news = News::open(&inn, &host, &table, Uuid::new_v4()).await;
        open.push(news.ok().unwrap());
    }
    let more = News::open(&inn, &host, &table, Uuid::new_v4()).await;
    assert_eq!(more.err(), Some(429));
    let theirs = News::open(&inn, &wren, &table, Uuid::new_v4()).await;
    assert!(theirs.is_ok());
    // A server that stops does not wait for them.
    inn.state.rooms.close();
    open[0].ends().await;
}
