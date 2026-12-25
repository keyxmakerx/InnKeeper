//! The public library, over HTTP.

#[allow(dead_code)]
mod common;

use std::{
    convert::Infallible,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::{Body, Bytes, HttpBody},
    http::{Method, Request, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{Browser, Inn, ORIGIN, inn, set_up_admin, sign_up_body};
use http_body::Frame;
use inn_protocol::{Correction, ErrorCode, LibraryLevel, ReportReason};
use innkeeper_server::{auth::invites, error::ApiError, library, library::moderation};
use serde_json::{Value, json};
use sqlx::{Sqlite, pool::PoolConnection};
use tokio::{sync::mpsc, task::JoinHandle, time};
use tower::ServiceExt;
use uuid::Uuid;

/// Three by two pixels.
const PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";

/// Signs up and returns the browser and the user's id.
async fn guest(inn: &Inn, email: &str) -> (Browser, Uuid) {
    let mut browser = Browser::new(inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), email);
    let (status, account) = browser.post("/api/auth/sign-up", body).await;
    assert_eq!(status, 200);
    (browser, uuid(&account["account"]["user"]))
}

async fn creator(inn: &Inn, email: &str, name: &str) -> (Browser, Uuid, Value) {
    let (mut browser, user) = guest(inn, email).await;
    let (status, creator) = call(&mut browser, "creators/add", json!({ "name": name })).await;
    assert_eq!(status, 200);
    (browser, user, creator["id"].clone())
}

async fn call(browser: &mut Browser, path: &str, body: Value) -> (u16, Value) {
    browser.post(&format!("/api/library/{path}"), body).await
}

async fn upload(browser: &mut Browser) -> Value {
    let data = BASE64_STANDARD.decode(PICTURE).unwrap();
    let (status, answer) = browser
        .send_bytes(Method::PUT, "/api/library/pictures", data)
        .await;
    assert_eq!(status, 200);
    let answer: Value = serde_json::from_slice(&answer).unwrap();
    assert_eq!(
        (&answer["width"], &answer["height"]),
        (&json!(3), &json!(2))
    );
    answer["id"].clone()
}

async fn catalogue(browser: &mut Browser, since: u64) -> Value {
    let (status, page) = browser
        .get(&format!("/api/library/catalogue?since={since}"))
        .await;
    assert_eq!(status, 200);
    page
}

fn uuid(value: &Value) -> Uuid {
    value.as_str().unwrap().parse().unwrap()
}

fn draft(creator: &Value, name: &str) -> Value {
    json!({
        "update": null, "creator": creator, "level": "sfw", "themes": [],
        "pictures": [], "note": "",
        "story": { "kinds": [], "books": [], "body": { "character": {
            "number": 0, "kind": { "built_in": "person" }, "name": name,
            "summary": "Knows everyone in town.", "picture": null, "accent": null,
            "tags": ["cosy"], "age": 31,
            "sections": [{
                "title": "Looks", "text": "Flour on both sleeves.",
                "reader": "everyone", "place": null,
            }],
            "importance": "standard", "usage": {}, "place": "auto", "links": [],
            "spoiler": false, "plan": null,
            "voice": {
                "called": "", "openings": [], "examples": "",
                "talkativeness": 50, "wordiness": "usual", "playable": true,
            },
        } } },
    })
}

/// A map with one place on it, which has a text.
fn map(name: &str) -> Value {
    json!({
        "name": name, "summary": "Salt and gulls.", "picture": null, "tags": ["sea"],
        "places": [{ "named": "Old mill" }, { "piece": 1 }], "own": [],
        "maps": [{
            "name": name, "inside": null, "distance": "near", "look": "drawn",
            "theme": { "from": "desert", "name": "", "colours": [], "forms": [] },
            "floors": [{ "name": "" }], "stairs": [],
            "spots": [{ "place": 0, "at": [5, 6], "floor": 0 }, { "place": 1, "at": [900, 6], "floor": 0 }],
            "within": [], "ways": [{ "from": 0, "to": 1, "bends": [] }], "shapes": [], "things": [], "sown": [],
        }],
    })
}

fn map_draft(creator: &Value, name: &str) -> Value {
    let mut draft = draft(creator, "The inn");
    let mut inn = piece(&mut draft).take();
    inn["number"] = 1.into();
    inn["kind"] = json!({ "built_in": "place" });
    (inn["age"], inn["voice"]) = (Value::Null, Value::Null);
    draft["story"] = json!({ "kinds": [], "body": { "map": map(name) }, "books": [{
        "name": name, "summary": "", "picture": null, "tags": [], "look_back": null, "owner": null, "pieces": [inn],
    }] });
    draft
}

/// The character inside a draft.
fn piece(draft: &mut Value) -> &mut Value {
    &mut draft["story"]["body"]["character"]
}

fn update(mut draft: Value, id: &Value, base: u32) -> Value {
    draft["update"] = json!({ "id": id, "base_revision": base });
    draft
}

async fn db(inn: &Inn) -> PoolConnection<Sqlite> {
    inn.db.acquire().await.unwrap()
}

async fn count(inn: &Inn, sql: &'static str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(&inn.db).await.unwrap()
}

/// Lets the server delete its leftovers until a count is right. It does so when
/// it starts, before it waits for the next hour.
async fn clean_until(inn: &Inn, sql: &'static str, wanted: i64) {
    let cleaning = tokio::spawn(library::keep_clean(inn.db.clone()));
    for _ in 0..100 {
        if count(inn, sql).await == wanted {
            break;
        }
        time::sleep(Duration::from_millis(20)).await;
    }
    cleaning.abort();
    assert_eq!(count(inn, sql).await, wanted);
}

#[tokio::test]
async fn an_item_is_published_updated_and_withdrawn() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _) = guest(&inn, "osric@inn.example").await;

    let (status, first) = call(&mut wren, "publish", draft(&pen, "Mirelle")).await;
    assert_eq!((status, &first["revision"]), (200, &json!(1)));
    let id = first["id"].clone();
    let page = catalogue(&mut osric, 0).await;
    assert_eq!(page["entries"][0]["id"], id);
    assert_eq!(page["entries"][0]["creator"]["name"], "Quiet Ink");
    assert_eq!(
        page["entries"][0].as_object().unwrap().len(),
        10,
        "keep it small"
    );
    let latest = page["latest"].as_u64().unwrap();
    assert_eq!(catalogue(&mut osric, latest).await["entries"], json!([]));

    let mut changed = update(draft(&pen, "Mirelle"), &id, 1);
    changed["note"] = "New scar.".into();
    piece(&mut changed)["sections"][0]["text"] = "A scar.".into();
    let (status, second) = call(&mut wren, "publish", changed.clone()).await;
    assert_eq!((status, &second["revision"]), (200, &json!(2)));
    assert_eq!(call(&mut wren, "publish", changed).await.0, 409);

    let (status, item) = call(&mut osric, "item", json!({ "id": id })).await;
    assert_eq!(status, 200);
    let character = &item["story"]["body"]["character"];
    assert_eq!(character["sections"][0]["text"], "A scar.");
    assert_eq!(item["revisions"][1]["note"], "New scar.");
    assert_eq!(item["revisions"].as_array().unwrap().len(), 2);
    let page = catalogue(&mut osric, latest).await;
    assert_eq!(page["entries"][0]["revision"], 2);
    let latest = page["latest"].as_u64().unwrap();

    assert_eq!(
        call(&mut wren, "withdraw", json!({ "id": id })).await.0,
        204
    );
    assert_eq!(call(&mut osric, "item", json!({ "id": id })).await.0, 404);
    let page = catalogue(&mut osric, latest).await;
    assert_eq!(
        (&page["entries"], &page["gone"]),
        (&json!([]), &json!([id]))
    );
    let left = "SELECT (SELECT count(*) FROM library_items) \
                + (SELECT count(*) FROM library_revisions)";
    assert_eq!(count(&inn, left).await, 0);
}

#[tokio::test]
async fn nobody_can_change_or_use_what_belongs_to_another() {
    let inn = inn(false).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _, other_pen) = creator(&inn, "osric@inn.example", "Loud Ink").await;
    let hers = upload(&mut wren).await;
    let (_, item) = call(&mut wren, "publish", draft(&pen, "Mirelle")).await;
    let id = &item["id"];

    for (path, body) in [
        ("withdraw", json!({ "id": id })),
        ("publish", draft(&pen, "Soren")),
        ("publish", update(draft(&other_pen, "Mirelle"), id, 1)),
        (
            "creators/rename",
            json!({ "id": pen, "name": "Stolen Ink" }),
        ),
        ("creators/delete", json!({ "id": pen })),
        ("picture", json!({ "id": hers })),
        ("pictures/discard", json!({ "id": hers })),
    ] {
        assert_eq!(call(&mut osric, path, body).await.0, 404, "{path}");
    }
    let mut borrowed = draft(&other_pen, "Soren");
    borrowed["pictures"] = json!([hers]);
    piece(&mut borrowed)["picture"] = 0.into();
    assert_eq!(call(&mut osric, "publish", borrowed).await.0, 400);

    // Nothing another user can ask for shows the account.
    let (_, seen) = call(&mut osric, "item", json!({ "id": id })).await;
    let all = format!("{seen}{}", catalogue(&mut osric, 0).await);
    assert!(!all.contains(&wren_id.to_string()) && !all.contains("wren@"));
}

#[tokio::test]
async fn everything_needs_a_signed_in_user() {
    let inn = inn(false).await;
    let mut stranger = Browser::new(&inn);
    for path in ["catalogue", "mine"] {
        let (status, _) = stranger.get(&format!("/api/library/{path}")).await;
        assert_eq!(status, 401, "{path}");
    }
    let id = json!({ "id": Uuid::new_v4() });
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
        assert_eq!(call(&mut stranger, path, id.clone()).await.0, 401, "{path}");
    }
    let (status, _) = stranger
        .send_bytes(Method::PUT, "/api/library/pictures", vec![1])
        .await;
    assert_eq!(status, 401);
}

#[tokio::test]
async fn a_map_is_published_and_read_and_a_private_field_is_refused() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Night Ink").await;
    let good = map_draft(&pen, "Saltmarsh");
    let (status, made) = call(&mut wren, "publish", good.clone()).await;
    assert_eq!(status, 200);
    let (_, item) = call(&mut wren, "item", json!({ "id": made["id"] })).await;
    assert_eq!(item["entry"]["kind"], "map");
    assert_eq!(item["entry"]["name"], "Saltmarsh");
    assert_eq!(item["story"]["body"], good["story"]["body"]);

    let id = Uuid::from_u128(7).to_string();
    for (path, value) in [
        (
            "/maps/0/things",
            json!([{ "thing": { "app": { "own": id } }, "form": "", "colour": "", "at": [1, 1],
            "size": 100, "tall": 100, "turn": 0, "floor": 0, "belongs": null }]),
        ),
        (
            "/maps/0/spots",
            json!([{ "place": 0, "at": [5, 6], "floor": 0 }]),
        ),
        ("/maps/0/theme/from", json!("HUSHED: where they met")),
        ("/places/0", json!({ "piece": 2 })),
    ] {
        let mut bad = good.clone();
        *bad["story"]["body"]["map"].pointer_mut(path).unwrap() = value;
        assert_eq!(call(&mut wren, "publish", bad).await.0, 400, "{path}");
    }
    for field in ["markers", "id", "left_off", "brushes"] {
        let mut bad = good.clone();
        bad["story"]["body"]["map"]["maps"][0][field] = json!([]);
        assert_eq!(call(&mut wren, "publish", bad).await.0, 400, "{field}");
    }
}

#[tokio::test]
async fn an_item_must_keep_to_the_rules() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let good = draft(&pen, "Mirelle");
    let inside = |field: &str| format!("/story/body/character/{field}");
    let changes: [(String, Value); 7] = [
        ("/level".into(), "tame".into()),
        ("/themes".into(), json!(["captivity"])),
        (inside("name"), "".into()),
        (inside("summary"), "two\nlines".into()),
        (inside("tags/0"), "Not Lower Case".into()),
        ("/pictures".into(), json!([Uuid::new_v4()])),
        ("/note".into(), "\u{202e}".into()),
    ];
    for (place, value) in changes {
        let mut bad = good.clone();
        *bad.pointer_mut(&place).unwrap() = value;
        assert_eq!(call(&mut wren, "publish", bad).await.0, 400, "{place}");
    }
    for field in ["model", "temperature", "private_record"] {
        let mut bad = good.clone();
        piece(&mut bad)[field] = "x".into();
        assert_eq!(call(&mut wren, "publish", bad).await.0, 400, "{field}");
    }
    let mut missing = good.clone();
    missing.as_object_mut().unwrap().remove("level");
    let answer = call(&mut wren, "publish", missing).await;
    assert_eq!(answer.0, 400, "no level is chosen for the creator");
    let mut edge = good.clone();
    edge["level"] = "edge".into();
    assert_eq!(call(&mut wren, "publish", edge.clone()).await.0, 400);
    edge["themes"] = json!(["captivity"]);
    for (age, status) in [(json!(null), 400), (json!(17), 400), (json!(18), 200)] {
        piece(&mut edge)["age"] = age;
        assert_eq!(call(&mut wren, "publish", edge.clone()).await.0, status);
    }

    // An item cannot change its kind, nor move between pen names.
    let (_, item) = call(&mut wren, "publish", good.clone()).await;
    let mut other_kind = update(good.clone(), &item["id"], 1);
    let character = piece(&mut other_kind).take();
    other_kind["story"]["body"] = "lorebook".into();
    other_kind["story"]["books"] = json!([{
        "name": "Mirelle", "summary": "", "picture": null, "tags": [],
        "look_back": null, "owner": null, "pieces": [character],
    }]);
    let mut book = other_kind.clone();
    book["update"] = Value::Null;
    assert_eq!(call(&mut wren, "publish", book).await.0, 200);
    assert_eq!(call(&mut wren, "publish", other_kind).await.0, 400);
    let (_, second) = call(&mut wren, "creators/add", json!({ "name": "Night Ink" })).await;
    let mut moved = update(good, &item["id"], 1);
    moved["creator"] = second["id"].clone();
    assert_eq!(call(&mut wren, "publish", moved).await.0, 400);
}

#[tokio::test]
async fn pictures_follow_their_item() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _) = guest(&inn, "osric@inn.example").await;
    let (cover, inside) = (upload(&mut wren).await, upload(&mut wren).await);
    let ask = json!({ "id": cover }).to_string().into_bytes();
    let show = "/api/library/picture";
    let (status, _) = osric.send_bytes(Method::POST, show, ask.clone()).await;
    assert_eq!(status, 404, "nobody else sees it before it is published");

    let mut item = draft(&pen, "Mirelle");
    item["pictures"] = json!([inside, cover]);
    piece(&mut item)["picture"] = 1.into();
    item["story"]["books"] = json!([{
        "name": "Town", "summary": "", "picture": 0, "tags": [],
        "look_back": null, "owner": null, "pieces": [],
    }]);
    let (_, published) = call(&mut wren, "publish", item.clone()).await;
    let (status, data) = osric.send_bytes(Method::POST, show, ask.clone()).await;
    assert_eq!(
        (status, data),
        (200, BASE64_STANDARD.decode(PICTURE).unwrap())
    );
    assert_eq!(osric.last_headers["content-type"], "image/png");
    assert_eq!(osric.last_headers["x-content-type-options"], "nosniff");

    let mut second = draft(&pen, "Soren");
    second["pictures"] = json!([cover]);
    piece(&mut second)["picture"] = 0.into();
    let answer = call(&mut wren, "publish", second).await;
    assert_eq!(answer.0, 400, "a picture belongs to one item");

    assert_eq!(
        catalogue(&mut osric, 0).await["entries"][0]["picture"],
        cover
    );
    let (_, shown) = call(&mut osric, "item", json!({ "id": published["id"] })).await;
    assert_eq!(shown["pictures"], json!([inside, cover]));

    item["pictures"] = json!([inside]);
    piece(&mut item)["picture"] = Value::Null;
    let item = update(item, &published["id"], 1);
    assert_eq!(call(&mut wren, "publish", item).await.0, 200);
    let (status, _) = osric.send_bytes(Method::POST, show, ask).await;
    assert_eq!(status, 404, "an update deletes what it no longer shows");
    let pictures = "SELECT count(*) FROM library_pictures";
    assert_eq!(count(&inn, pictures).await, 1);
    call(&mut wren, "withdraw", json!({ "id": published["id"] })).await;
    assert_eq!(count(&inn, pictures).await, 0);

    // One that was never used can be discarded, or is cleared away a day later.
    let spare = upload(&mut wren).await;
    let (_, mine) = wren.get("/api/library/mine").await;
    assert_eq!(mine["unused_pictures"], json!([spare]));
    let spare = json!({ "id": spare });
    assert_eq!(
        call(&mut wren, "pictures/discard", spare.clone()).await.0,
        204
    );
    assert_eq!(call(&mut wren, "pictures/discard", spare).await.0, 404);
    let mut kept = draft(&pen, "Tamsin");
    kept["pictures"] = json!([upload(&mut wren).await]);
    piece(&mut kept)["picture"] = 0.into();
    assert_eq!(call(&mut wren, "publish", kept).await.0, 200);
    upload(&mut wren).await;
    sqlx::query("UPDATE library_pictures SET uploaded_at = uploaded_at - 90000")
        .execute(&inn.db)
        .await
        .unwrap();
    upload(&mut wren).await;
    assert_eq!(count(&inn, pictures).await, 3);
    // One in use and one fresh.
    clean_until(&inn, pictures, 2).await;
    let (status, _) = wren
        .send_bytes(Method::PUT, "/api/library/pictures", b"<svg/>".to_vec())
        .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn pen_names_are_unique_and_can_be_renamed() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _, other) = creator(&inn, "osric@inn.example", "Loud Ink").await;
    let same = json!({ "name": "quiet_ink" });
    assert_eq!(call(&mut osric, "creators/add", same).await.0, 409);
    let same = json!({ "id": other, "name": "QUIET INK" });
    assert_eq!(call(&mut osric, "creators/rename", same).await.0, 409);
    let email = json!({ "name": "osric@inn.example" });
    assert_eq!(call(&mut osric, "creators/add", email).await.0, 400);

    for name in ["Mirelle", "Soren"] {
        call(&mut wren, "publish", draft(&pen, name)).await;
    }
    let latest = catalogue(&mut osric, 0).await["latest"].as_u64().unwrap();
    let new = json!({ "id": pen, "name": "Quieter Ink" });
    assert_eq!(call(&mut wren, "creators/rename", new).await.0, 204);
    let page = catalogue(&mut osric, latest).await;
    let entries = page["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert!(
        entries
            .iter()
            .all(|entry| entry["creator"]["name"] == "Quieter Ink")
    );

    let old = json!({ "id": pen });
    assert_eq!(call(&mut wren, "creators/delete", old.clone()).await.0, 409);
    for entry in entries {
        call(&mut wren, "withdraw", json!({ "id": entry["id"] })).await;
    }
    assert_eq!(call(&mut wren, "creators/delete", old).await.0, 204);
    for at in 0..5 {
        let name = json!({ "name": format!("Ink {at}") });
        assert_eq!(call(&mut wren, "creators/add", name).await.0, 200);
    }
    let sixth = json!({ "name": "Ink 6" });
    assert_eq!(call(&mut wren, "creators/add", sixth).await.0, 413);
}

#[tokio::test]
async fn an_old_pen_name_is_kept_for_the_one_who_had_it() {
    let inn = inn(false).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _) = guest(&inn, "osric@inn.example").await;
    let rename = |name: &str| json!({ "id": pen, "name": name });
    let old = json!({ "name": "quiet ink" });
    let run = |sql: &'static str| sqlx::query(sql).execute(&inn.db);

    assert_eq!(
        call(&mut wren, "creators/rename", rename("Night Ink"))
            .await
            .0,
        204
    );
    assert_eq!(call(&mut osric, "creators/add", old.clone()).await.0, 409);
    let soon = call(&mut wren, "creators/rename", rename("Quiet Ink")).await;
    assert_eq!(soon.0, 429, "one rename a week");
    run("UPDATE library_creators SET renamed_at = renamed_at - 604800")
        .await
        .unwrap();
    assert_eq!(
        call(&mut wren, "creators/rename", rename("Quiet Ink"))
            .await
            .0,
        204
    );

    // Deleting the account leaves no link to it, and nobody gets the names.
    sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(wren_id)
        .execute(&inn.db)
        .await
        .unwrap();
    let linked = "SELECT count(*) FROM library_old_names WHERE user_id IS NOT NULL";
    assert_eq!(count(&inn, linked).await, 0);
    let night = json!({ "name": "Night Ink" });
    for name in [&old, &night] {
        assert_eq!(call(&mut osric, "creators/add", name.clone()).await.0, 409);
    }
    run("UPDATE library_old_names SET until = until - 7776000")
        .await
        .unwrap();
    assert_eq!(call(&mut osric, "creators/add", old).await.0, 200);
}

#[tokio::test]
async fn names_cannot_be_hoarded_by_adding_and_deleting() {
    let inn = inn(false).await;
    let (mut wren, _) = guest(&inn, "wren@inn.example").await;
    for at in 0..20 {
        let name = json!({ "name": format!("Ink {at}") });
        let (status, pen) = call(&mut wren, "creators/add", name).await;
        assert_eq!(status, 200);
        let old = json!({ "id": pen["id"] });
        assert_eq!(call(&mut wren, "creators/delete", old).await.0, 204);
    }
    let next = json!({ "name": "Ink 20" });
    assert_eq!(call(&mut wren, "creators/add", next).await.0, 413);
}

#[tokio::test]
async fn a_long_catalogue_arrives_whole_in_pages() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let creator = uuid(&pen);
    // Every third change is a removal.
    for seq in 1..=2500_i64 {
        let id = Uuid::new_v4();
        if seq % 3 == 0 {
            sqlx::query("INSERT INTO library_gone VALUES (?, ?)")
                .bind(seq)
                .bind(id)
        } else {
            sqlx::query(
                "INSERT INTO library_items VALUES \
                 (?2, ?3, ?1, 'scene', 'Ferry', '', '[]', 'sfw', '[]', NULL, '[]', 1, '')",
            )
            .bind(seq)
            .bind(id)
            .bind(creator)
        }
        .execute(&inn.db)
        .await
        .unwrap();
    }
    sqlx::query("UPDATE library_clock SET seq = 2500")
        .execute(&inn.db)
        .await
        .unwrap();

    let (mut since, mut pages, mut changes) = (0, 0, 0);
    loop {
        let page = catalogue(&mut wren, since).await;
        changes += page["entries"].as_array().unwrap().len();
        changes += page["gone"].as_array().unwrap().len();
        pages += 1;
        assert_eq!(page["latest"], 2500);
        match page["next"].as_u64() {
            Some(next) => since = next,
            None => break,
        }
    }
    assert_eq!((pages, changes), (3, 2500));
}

#[tokio::test]
async fn changes_are_limited_each_day() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    assert_eq!(
        call(&mut wren, "publish", draft(&pen, "Mirelle")).await.0,
        200
    );
    let set = |sql: &'static str| sqlx::query(sql).execute(&inn.db);
    set("UPDATE library_activity SET changes = 100")
        .await
        .unwrap();
    assert_eq!(
        call(&mut wren, "publish", draft(&pen, "Soren")).await.0,
        429
    );
    set("UPDATE library_activity SET day = day - 86400")
        .await
        .unwrap();
    assert_eq!(
        call(&mut wren, "publish", draft(&pen, "Soren")).await.0,
        200
    );
}

#[tokio::test]
async fn reports_lead_to_a_take_down_that_the_creator_learns_about() {
    let inn = inn(false).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, osric_id) = guest(&inn, "osric@inn.example").await;
    let (tamsin, _) = guest(&inn, "tamsin@inn.example").await;
    let (_, quiet) = call(&mut wren, "publish", draft(&pen, "Mirelle")).await;
    let (_, loud) = call(&mut wren, "publish", draft(&pen, "Soren")).await;
    let report = |id: &Value, reason: &str| json!({ "id": id, "reason": reason });

    for (mut browser, id, reason) in [
        (osric.clone(), &quiet["id"], "other"),
        (osric.clone(), &loud["id"], "copied"),
        (osric.clone(), &loud["id"], "illegal"),
        (tamsin, &loud["id"], "copied"),
    ] {
        assert_eq!(
            call(&mut browser, "report", report(id, reason)).await.0,
            204
        );
    }
    let missing = report(&json!(Uuid::new_v4()), "other");
    assert_eq!(call(&mut osric, "report", missing).await.0, 404);
    let mut chatty = report(&quiet["id"], "other");
    chatty["details"] = "what was said".into();
    assert_eq!(call(&mut osric, "report", chatty).await.0, 400);

    // The database does not say who reported, not even that it was one person.
    let reporters: Vec<Vec<u8>> = sqlx::query_scalar("SELECT reporter FROM library_reports")
        .fetch_all(&inn.db)
        .await
        .unwrap();
    assert_eq!(reporters.len(), 3);
    assert!(
        reporters
            .iter()
            .all(|one| !one.starts_with(osric_id.as_bytes()))
    );
    assert!((1..3).all(|at| !reporters[..at].contains(&reporters[at])));

    let found = moderation::reported(&inn.db).await.unwrap();
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].entry.id, uuid(&loud["id"]));
    assert_eq!((found[0].account, found[0].stopped), (wren_id, false));
    assert_eq!(found[0].reasons.len(), 1, "one report for each person");
    assert_eq!(found[0].reasons[0].count, 2);
    moderation::dismiss(&mut *db(&inn).await, uuid(&quiet["id"]))
        .await
        .unwrap();

    let id = uuid(&loud["id"]);
    assert!(moderation::read(&inn.db, id).await.is_ok());
    let take_down =
        async || moderation::take_down(&mut *db(&inn).await, id, ReportReason::Copied).await;
    take_down().await.unwrap();
    assert_eq!(take_down().await, Err(ApiError(ErrorCode::NotFound)));
    assert!(moderation::reported(&inn.db).await.unwrap().is_empty());
    assert_eq!(catalogue(&mut osric, 0).await["gone"], json!([id]));
    let (_, mine) = wren.get("/api/library/mine").await;
    assert_eq!(mine["taken_down"][0]["id"], json!(id));
    assert_eq!(mine["taken_down"][0]["reason"], "copied");
    assert_eq!(mine["items"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn a_wrong_level_is_corrected_and_stays_corrected() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let good = draft(&pen, "Mirelle");
    let (_, item) = call(&mut wren, "publish", good.clone()).await;
    let mut ageless = draft(&pen, "Soren");
    piece(&mut ageless)["age"] = Value::Null;
    let (_, no_age) = call(&mut wren, "publish", ageless).await;
    let (id, no_age) = (uuid(&item["id"]), uuid(&no_age["id"]));
    let latest = catalogue(&mut wren, 0).await["latest"].as_u64().unwrap();

    let correct = async |id: Uuid, level: Option<LibraryLevel>, themes: &[&str]| {
        let themes = themes.iter().map(|&theme| theme.to_owned()).collect();
        moderation::correct(&mut *db(&inn).await, &Correction { id, level, themes }).await
    };
    let refused = |code| Err(ApiError(code));
    use LibraryLevel::{Edge, Nsfw};
    let answer = correct(no_age, Some(Nsfw), &[]).await;
    assert_eq!(
        answer,
        refused(ErrorCode::Conflict),
        "only a take-down is left"
    );
    let answer = correct(id, Some(Edge), &[]).await;
    assert_eq!(answer, refused(ErrorCode::BadRequest), "edge needs a theme");
    let answer = correct(id, None, &["horror"]).await;
    assert_eq!(answer, refused(ErrorCode::BadRequest), "sfw has none");
    let answer = correct(Uuid::new_v4(), Some(Nsfw), &[]).await;
    assert_eq!(answer, refused(ErrorCode::NotFound));

    correct(id, Some(Edge), &["horror"]).await.unwrap();
    let page = catalogue(&mut wren, latest).await;
    assert_eq!(page["entries"][0]["level"], "edge");
    assert_eq!(page["entries"][0]["themes"], json!(["horror"]));
    let (_, mine) = wren.get("/api/library/mine").await;
    assert_eq!(mine["corrections"][0]["level"], "edge");

    // A later revision keeps it, and has to follow the rules of that level.
    let mut without_age = update(good.clone(), &item["id"], 1);
    piece(&mut without_age)["age"] = Value::Null;
    assert_eq!(call(&mut wren, "publish", without_age).await.0, 400);
    let again = update(good.clone(), &item["id"], 1);
    assert_eq!(call(&mut wren, "publish", again).await.0, 200);
    let (_, seen) = call(&mut wren, "item", json!({ "id": id })).await;
    assert_eq!(seen["entry"]["level"], "edge");
    assert_eq!(seen["entry"]["themes"], json!(["horror"]));

    correct(id, None, &[]).await.unwrap();
    let (_, seen) = call(&mut wren, "item", json!({ "id": id })).await;
    assert_eq!(
        seen["entry"]["level"], "sfw",
        "a correction can be taken back"
    );
}

#[tokio::test]
async fn the_library_accepts_nothing_above_its_highest_level() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let mut nsfw = draft(&pen, "Mirelle");
    nsfw["level"] = "nsfw".into();
    let (_, old) = call(&mut wren, "publish", nsfw.clone()).await;
    let (_, tame) = call(&mut wren, "publish", draft(&pen, "Soren")).await;
    moderation::set_highest_level(&mut *db(&inn).await, LibraryLevel::Sfw)
        .await
        .unwrap();
    assert_eq!(
        wren.get("/api/library/mine").await.1["highest_level"],
        "sfw"
    );
    assert_eq!(call(&mut wren, "publish", nsfw.clone()).await.0, 403);
    let changed = update(nsfw, &old["id"], 1);
    assert_eq!(call(&mut wren, "publish", changed).await.0, 403);
    assert_eq!(
        call(&mut wren, "publish", draft(&pen, "Tamsin")).await.0,
        200
    );
    let raise = Correction {
        id: uuid(&tame["id"]),
        level: Some(LibraryLevel::Nsfw),
        themes: Vec::new(),
    };
    let answer = moderation::correct(&mut *db(&inn).await, &raise).await;
    assert_eq!(answer, Err(ApiError(ErrorCode::Forbidden)));

    // What counts is the level that readers see, not the one the creator chose.
    moderation::set_highest_level(&mut *db(&inn).await, LibraryLevel::Nsfw)
        .await
        .unwrap();
    moderation::correct(&mut *db(&inn).await, &raise)
        .await
        .unwrap();
    let changed = update(draft(&pen, "Soren"), &tame["id"], 1);
    assert_eq!(call(&mut wren, "publish", changed.clone()).await.0, 200);
    moderation::set_highest_level(&mut *db(&inn).await, LibraryLevel::Sfw)
        .await
        .unwrap();
    let again = update(changed, &tame["id"], 2);
    assert_eq!(call(&mut wren, "publish", again).await.0, 403);
}

/// A body of which nothing ever arrives. Tells when the server waits for it.
struct Silent(mpsc::UnboundedSender<()>);

impl HttpBody for Silent {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        let _ = self.0.send(());
        Poll::Pending
    }
}

/// Starts an upload that never ends, and returns once the server waits for it.
async fn hanging_upload(
    inn: &Inn,
    browser: &Browser,
    method: Method,
    path: &str,
) -> JoinHandle<u16> {
    let (sender, mut waiting) = mpsc::unbounded_channel();
    let cookies: Vec<_> = browser
        .cookies
        .iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect();
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/library/{path}"))
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, cookies.join("; "))
        .body(Body::new(Silent(sender)))
        .unwrap();
    let app = inn.app.clone();
    let answer = tokio::spawn(async move { app.oneshot(request).await.unwrap().status().as_u16() });
    waiting.recv().await.unwrap();
    answer
}

#[tokio::test]
async fn a_user_has_two_uploads_at_once_and_a_minute_for_each() {
    let inn = inn(false).await;
    let (mut wren, _, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _, other) = creator(&inn, "osric@inn.example", "Loud Ink").await;
    let first = hanging_upload(&inn, &wren, Method::POST, "publish").await;
    let second = hanging_upload(&inn, &wren, Method::PUT, "pictures").await;

    let mut third = wren.clone();
    let mirelle = draft(&pen, "Mirelle");
    let third = tokio::spawn(async move { call(&mut third, "publish", mirelle).await.0 });
    let soren = draft(&other, "Soren");
    assert_eq!(call(&mut osric, "publish", soren).await.0, 200);
    assert!(!third.is_finished(), "it waits for its turn");
    // Small requests do not wait.
    assert_eq!(wren.get("/api/library/mine").await.0, 200);

    // Someone who gives up makes room at once.
    second.abort();
    assert!(second.await.unwrap_err().is_cancelled());
    assert_eq!(third.await.unwrap(), 200);

    let second = hanging_upload(&inn, &wren, Method::PUT, "pictures").await;
    time::pause();
    time::advance(Duration::from_secs(59)).await;
    assert!(!first.is_finished() && !second.is_finished());
    time::advance(Duration::from_secs(2)).await;
    assert_eq!((first.await.unwrap(), second.await.unwrap()), (400, 400));
    time::resume();
    for _ in 0..3 {
        upload(&mut wren).await;
    }
}

#[tokio::test]
async fn withdrawing_does_not_hide_reports_and_corrections_from_the_admin() {
    let inn = inn(false).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _) = guest(&inn, "osric@inn.example").await;
    let mut ids = Vec::new();
    for name in ["Mirelle", "Soren", "Tamsin", "Ivo"] {
        let (_, item) = call(&mut wren, "publish", draft(&pen, name)).await;
        ids.push(item["id"].clone());
    }
    let [reported, corrected, dismissed, plain] = &ids[..] else {
        panic!()
    };
    for id in [reported, dismissed] {
        let report = json!({ "id": id, "reason": "copied" });
        assert_eq!(call(&mut osric, "report", report).await.0, 204);
    }
    moderation::dismiss(&mut *db(&inn).await, uuid(dismissed))
        .await
        .unwrap();
    let correction = Correction {
        id: uuid(corrected),
        level: Some(LibraryLevel::Nsfw),
        themes: vec!["captivity".into()],
    };
    moderation::correct(&mut *db(&inn).await, &correction)
        .await
        .unwrap();

    // Not even someone else's attempt leaves a trace.
    let theirs = json!({ "id": reported });
    assert_eq!(call(&mut osric, "withdraw", theirs).await.0, 404);
    assert!(moderation::withdrawn(&inn.db).await.unwrap().is_empty());
    for id in [reported, corrected, dismissed, plain] {
        let answer = call(&mut wren, "withdraw", json!({ "id": id })).await;
        assert_eq!(answer.0, 204);
    }

    let found = moderation::withdrawn(&inn.db).await.unwrap();
    assert_eq!(found.len(), 2);
    let of = |id: &Value| found.iter().find(|item| item.id == uuid(id)).unwrap();
    assert_eq!(of(reported).account, wren_id);
    assert_eq!(of(reported).reasons[0].reason, ReportReason::Copied);
    assert_eq!((of(reported).corrected, of(reported).level), (false, None));
    assert!(of(corrected).reasons.is_empty() && of(corrected).corrected);
    assert_eq!(of(corrected).level, Some(LibraryLevel::Nsfw));

    // The creator learns of the correction, and not that someone reported them.
    let (_, mine) = wren.get("/api/library/mine").await;
    assert_eq!(mine["withdrawn"].as_array().unwrap().len(), 1);
    assert_eq!(mine["withdrawn"][0]["id"], *corrected);
    assert_eq!(mine["withdrawn"][0]["level"], "nsfw");

    let age = "UPDATE library_withdrawn SET day = day - 86400 * (90 - corrected)";
    sqlx::query(age).execute(&inn.db).await.unwrap();
    clean_until(&inn, "SELECT count(*) FROM library_withdrawn", 1).await;
    let left = moderation::withdrawn(&inn.db).await.unwrap();
    assert!(left[0].corrected, "one has a day to go");
}

#[tokio::test]
async fn a_stopped_account_can_only_withdraw() {
    let inn = inn(false).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (_, item) = call(&mut wren, "publish", draft(&pen, "Mirelle")).await;
    let visitor = "UPDATE users SET visitor = ? WHERE id = ?";
    // By an admin for them alone, and as a visitor where those may not publish.
    for stopped in [true, false] {
        moderation::set_stopped(&mut *db(&inn).await, wren_id, stopped)
            .await
            .unwrap();
        sqlx::query(visitor)
            .bind(!stopped)
            .bind(wren_id)
            .execute(&inn.db)
            .await
            .unwrap();
        for (path, body) in [
            ("publish", draft(&pen, "Soren")),
            ("publish", update(draft(&pen, "Mirelle"), &item["id"], 1)),
            ("creators/add", json!({ "name": "Fresh Ink" })),
            ("creators/rename", json!({ "id": pen, "name": "Fresh Ink" })),
        ] {
            assert_eq!(call(&mut wren, path, body).await.0, 403, "{path}");
        }
        let picture = BASE64_STANDARD.decode(PICTURE).unwrap();
        let answer = wren
            .send_bytes(Method::PUT, "/api/library/pictures", picture)
            .await;
        assert_eq!(answer.0, 403);
        assert_eq!(wren.get("/api/library/mine").await.1["stopped"], true);
    }
    let withdrawn = call(&mut wren, "withdraw", json!({ "id": item["id"] })).await;
    assert_eq!(withdrawn.0, 204);
    sqlx::query(visitor)
        .bind(false)
        .bind(wren_id)
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(
        call(&mut wren, "publish", draft(&pen, "Soren")).await.0,
        200
    );
}

#[tokio::test]
async fn deleting_an_account_removes_its_items_from_every_catalogue() {
    let inn = inn(false).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let (mut osric, _) = guest(&inn, "osric@inn.example").await;
    for name in ["Mirelle", "Soren"] {
        call(&mut wren, "publish", draft(&pen, name)).await;
    }
    upload(&mut wren).await;
    let (_, reported) = call(&mut wren, "publish", draft(&pen, "Tamsin")).await;
    let report = json!({ "id": reported["id"], "reason": "other" });
    assert_eq!(call(&mut osric, "report", report).await.0, 204);
    let old = json!({ "id": reported["id"] });
    assert_eq!(call(&mut wren, "withdraw", old).await.0, 204);
    assert_eq!(moderation::withdrawn(&inn.db).await.unwrap().len(), 1);
    let latest = catalogue(&mut osric, 0).await["latest"].as_u64().unwrap();
    sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(wren_id)
        .execute(&inn.db)
        .await
        .unwrap();
    let page = catalogue(&mut osric, latest).await;
    assert_eq!(page["gone"].as_array().unwrap().len(), 2);
    assert_eq!(page["latest"], latest + 2);
    let left = "SELECT (SELECT count(*) FROM library_items) \
                + (SELECT count(*) FROM library_creators) \
                + (SELECT count(*) FROM library_withdrawn) \
                + (SELECT count(*) FROM library_pictures)";
    assert_eq!(count(&inn, left).await, 0);
}

#[tokio::test]
async fn an_admin_decides_about_reported_items() {
    let inn = inn(true).await;
    let (mut wren, wren_id, pen) = creator(&inn, "wren@inn.example", "Quiet Ink").await;
    let mut item = draft(&pen, "Mirelle");
    let used = upload(&mut wren).await;
    let unused = upload(&mut wren).await;
    item["pictures"] = json!([used]);
    piece(&mut item)["picture"] = json!(0);
    let (_, kept) = call(&mut wren, "publish", item).await;
    let (_, gone) = call(&mut wren, "publish", draft(&pen, "Soren")).await;
    for item in [&kept, &gone] {
        let report = json!({ "id": item["id"], "reason": "wrong_level" });
        assert_eq!(call(&mut wren, "report", report).await.0, 204);
    }

    let mut desk = Browser::admin(&inn);
    let mut other = Browser::admin(&inn);
    assert_eq!(desk.get("/admin/api/library").await.0, 401);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    set_up_admin(&inn, &mut other, "second@desk.example").await;
    let library = desk.get("/admin/api/library").await.1;
    assert_eq!(library["reported"].as_array().unwrap().len(), 2);
    assert_eq!(library["highest_level"], "edge");
    let mut decide = async |path: &str, body: Value| -> (u16, Value) {
        desk.post(&format!("/admin/api/{path}"), body).await
    };
    let id = |item: &Value| json!({ "id": item["id"] });
    let read = decide("library/item", id(&kept)).await;
    assert_eq!(read.1["story"]["body"]["character"]["name"], "Mirelle");
    assert_eq!(read.1["pictures"], json!([used]));

    let raise = |level: &str| {
        let correction = json!({ "id": kept["id"], "level": level, "themes": ["duel"] });
        json!({ "revision": 1, "correction": correction })
    };
    // Its creator may have changed it since the admin read it.
    let mut newer = raise("nsfw");
    newer["revision"] = 2.into();
    assert_eq!(decide("library/correct", newer).await.0, 409);
    let as_read = |revision: u32| json!({ "id": kept["id"], "revision": revision });
    assert_eq!(decide("library/dismiss", as_read(2)).await.0, 409);
    assert_eq!(decide("library/correct", raise("nsfw")).await.0, 204);
    assert_eq!(decide("library/dismiss", as_read(1)).await.0, 204);
    let highest = json!({ "level": "nsfw" });
    assert_eq!(decide("library/highest-level", highest).await.0, 204);
    assert_eq!(decide("library/correct", raise("edge")).await.0, 403);
    let copied = json!({ "id": gone["id"], "reason": "copied" });
    let mut copied = json!({ "revision": 2, "report": copied });
    assert_eq!(decide("library/take-down", copied.clone()).await.0, 409);
    copied["revision"] = 1.into();
    assert_eq!(decide("library/take-down", copied.clone()).await.0, 204);
    assert_eq!(decide("library/take-down", copied).await.0, 404);
    let stop = json!({ "id": wren_id, "from": "publishing", "stopped": true });
    assert_eq!(decide("users/stop", stop).await.0, 204);

    let library = desk.get("/admin/api/library").await.1;
    assert_eq!(library["reported"], json!([]));
    assert_eq!(library["highest_level"], "nsfw");
    assert_eq!(
        desk.get("/admin/api/users").await.1[0]["stopped_publishing"],
        true
    );
    let mine = wren.get("/api/library/mine").await.1;
    assert_eq!(
        (&mine["stopped"], &mine["highest_level"]),
        (&json!(true), &json!("nsfw"))
    );
    assert_eq!(mine["items"][0]["level"], "nsfw");
    assert_eq!(mine["taken_down"][0]["reason"], "copied");

    // A picture that nobody has published is its owner's alone.
    for (picture, status) in [(&used, 200), (&unused, 404)] {
        let body = json!({ "id": picture }).to_string().into_bytes();
        let path = "/admin/api/library/picture";
        assert_eq!(desk.send_bytes(Method::POST, path, body).await.0, status);
    }
    let account = other.get("/admin/api/auth/session").await.1;
    let notices = account["notices"].as_array().unwrap().iter();
    let told = notices.map(|n| n["kind"].as_str().unwrap());
    let told: Vec<_> = told.filter(|kind| *kind != "setup_link_made").collect();
    let expected = [
        "item_corrected",
        "report_closed",
        "highest_level_changed",
        "item_taken_down",
        "user_stopped",
    ];
    assert_eq!(told, expected);
}
