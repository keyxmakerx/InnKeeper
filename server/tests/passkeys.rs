//! Passkeys over HTTP, with a passkey in software.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use common::{Browser, Inn, blob, inn, key, passkey::SoftPasskey, sign_up_body, totp};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use uuid::Uuid;

const WREN: &str = "wren@inn.example";
const SESSION: &str = "/api/auth/session";
const ADD_START: &str = "/api/auth/passkeys/add/start";
const ADD: &str = "/api/auth/passkeys/add/finish";
const KEY: &str = "/api/auth/passkeys/key";
const LIST: &str = "/api/auth/passkeys";
const REMOVE: &str = "/api/auth/passkeys/remove";
const SIGN_IN_START: &str = "/api/auth/passkey/sign-in/start";
const SIGN_IN: &str = "/api/auth/passkey/sign-in";
const CONFIRM_START: &str = "/api/auth/confirm/passkey/start";
const CONFIRM: &str = "/api/auth/confirm/passkey";

async fn guest(inn: &Inn, email: &str) -> (Browser, Uuid) {
    let mut browser = Browser::new(inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), email);
    let answer = browser.post("/api/auth/sign-up", body).await.1;
    let vault = answer["account"]["vault"].as_str().unwrap();
    (browser, vault.parse().unwrap())
}

/// Adds a passkey and returns its id.
async fn add(browser: &mut Browser, passkey: &mut SoftPasskey) -> (u16, Value) {
    let (status, start) = browser.post(ADD_START, json!({})).await;
    assert_eq!(status, 200);
    let choice = &start["options"]["publicKey"]["authenticatorSelection"];
    assert_eq!(choice["userVerification"], "required");
    assert_eq!(choice["residentKey"], "required");
    let credential = passkey.create(&start["options"]);
    let body = json!({ "ticket": start["ticket"], "credential": credential });
    let (status, added) = browser.post(ADD, body).await;
    (status, added["id"].clone())
}

/// What a page sends to sign in with a passkey.
async fn sign_in_body(browser: &mut Browser, passkey: &SoftPasskey) -> Value {
    let (status, start) = browser.post(SIGN_IN_START, json!({})).await;
    assert_eq!(status, 200);
    let options = &start["options"]["publicKey"];
    assert_eq!(options["userVerification"], "required");
    let named = options["allowCredentials"].as_array();
    assert!(named.is_none_or(Vec::is_empty), "no passkey is named");
    json!({
        "ticket": start["ticket"], "credential": passkey.get(&start["options"]),
        "trust_device": false,
    })
}

fn kinds(answer: &Value) -> Vec<&str> {
    let keys = answer["keys"].as_array().unwrap();
    let mut kinds: Vec<_> = keys.iter().map(|k| k["kind"].as_str().unwrap()).collect();
    kinds.sort();
    kinds
}

#[tokio::test]
async fn a_passkey_signs_in_and_brings_the_keys_of_passkeys() {
    let inn = inn(false).await;
    let (mut browser, vault) = guest(&inn, WREN).await;
    let mut phone = SoftPasskey::new(1);
    let mut laptop = SoftPasskey::new(2);
    let (status, id) = add(&mut browser, &mut phone).await;
    assert_eq!(status, 200);
    assert_eq!(add(&mut browser, &mut laptop).await.0, 200);
    // One passkey belongs to one account, once.
    assert_eq!(add(&mut browser, &mut phone.clone()).await.0, 400);
    let (mut other, _) = guest(&inn, "ilse@inn.example").await;
    assert_eq!(add(&mut other, &mut phone.clone()).await.0, 409);

    // Without a key of its own it signs in, and the recovery code must unlock.
    let mut fresh = Browser::new(&inn);
    let body = sign_in_body(&mut fresh, &phone).await;
    let (status, answer) = fresh.post(SIGN_IN, body.clone()).await;
    assert_eq!((status, &answer["status"]), (200, &json!("signed_in")));
    assert_eq!(answer["account"]["email"], WREN);
    assert_eq!(kinds(&answer), ["recovery"]);
    // The same answer does not work a second time.
    assert_eq!(fresh.post(SIGN_IN, body).await.0, 404);

    let wrapped = key("passkey", vault, 6);
    let set = json!({ "passkey": id, "key": wrapped });
    assert_eq!(browser.post(KEY, set).await.0, 204);
    let body = sign_in_body(&mut fresh, &phone).await;
    let answer = fresh.post(SIGN_IN, body).await.1;
    assert_eq!(kinds(&answer), ["passkey", "recovery"]);
    assert!(answer["keys"].as_array().unwrap().contains(&wrapped));
    // Another passkey gets it too, and cannot open it. The server cannot tell for
    // sure which passkey a key belongs to, so the browser tries.
    let body = sign_in_body(&mut fresh, &laptop).await;
    assert_eq!(
        kinds(&fresh.post(SIGN_IN, body).await.1),
        ["passkey", "recovery"]
    );

    let list = browser.get(LIST).await.1;
    let list = list.as_array().unwrap();
    let entry = list.iter().find(|p| p["id"] == id).unwrap();
    assert_eq!((list.len(), &entry["unlocks"]), (2, &json!(true)));
    assert!(entry["last_used_at"].is_number());
}

#[tokio::test]
async fn a_sign_in_under_way_does_not_outlive_its_passkey() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    let mut passkey = SoftPasskey::new(1);
    add(&mut browser, &mut passkey).await;
    let mut thief = Browser::new(&inn);
    let body = sign_in_body(&mut thief, &passkey).await;
    // Holds the sign-in up after it has found the passkey.
    let mut removal = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let ((status, _), ()) = tokio::join!(thief.post(SIGN_IN, body), async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        sqlx::query("DELETE FROM passkeys")
            .execute(&mut *removal)
            .await
            .unwrap();
        removal.commit().await.unwrap();
    });
    assert_eq!(status, 401);
}

#[tokio::test]
async fn wrong_answers_are_refused_alike() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    let mut passkey = SoftPasskey::new(1);
    add(&mut browser, &mut passkey).await;
    let refused = (401, json!({ "code": "unauthorized" }));
    let mut fresh = Browser::new(&inn);

    // Nobody checked who is holding the device.
    passkey.verifies = false;
    let body = sign_in_body(&mut fresh, &passkey).await;
    assert_eq!(fresh.post(SIGN_IN, body).await, refused);
    passkey.verifies = true;

    // Made for another website.
    passkey.origin = "https://evil.example".into();
    let body = sign_in_body(&mut fresh, &passkey).await;
    assert_eq!(fresh.post(SIGN_IN, body).await, refused);
    passkey.origin = common::ORIGIN.into();

    // An answer to an older question.
    let old = sign_in_body(&mut fresh, &passkey).await;
    let mut body = sign_in_body(&mut fresh, &passkey).await;
    body["credential"] = old["credential"].clone();
    assert_eq!(fresh.post(SIGN_IN, body).await, refused);

    // An unknown passkey, and a known one that claims to be someone else.
    let mut unknown = SoftPasskey::new(3);
    unknown.user = passkey.user;
    let body = sign_in_body(&mut fresh, &unknown).await;
    assert_eq!(fresh.post(SIGN_IN, body).await, refused);
    let (own, other) = (passkey.user, Uuid::new_v4());
    passkey.user = other;
    let body = sign_in_body(&mut fresh, &passkey).await;
    assert_eq!(fresh.post(SIGN_IN, body).await, refused);
    passkey.user = own;

    assert_eq!(fresh.get(SESSION).await.0, 401);
    let body = sign_in_body(&mut fresh, &passkey).await;
    assert_eq!(fresh.post(SIGN_IN, body).await.0, 200);
}

/// The browser's raw answer holds the secret that unlocks the vault.
#[tokio::test]
async fn an_answer_that_still_holds_the_unlock_secret_is_refused() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    let mut passkey = SoftPasskey::new(1);
    add(&mut browser, &mut passkey).await;
    let secret = json!({ "prf": { "results": { "first": blob(9, 32) } } });
    let refused = (400, json!({ "code": "bad_request" }));
    for name in ["clientExtensionResults", "extensions"] {
        let mut body = sign_in_body(&mut browser, &passkey).await;
        body["credential"][name] = secret.clone();
        assert_eq!(browser.post(SIGN_IN, body).await, refused, "{name}");

        let start = browser.post(ADD_START, json!({})).await.1;
        let mut credential = SoftPasskey::new(2).create(&start["options"]);
        credential[name] = secret.clone();
        let body = json!({ "ticket": start["ticket"], "credential": credential });
        assert_eq!(browser.post(ADD, body).await, refused, "{name}");
    }
}

#[tokio::test]
async fn a_passkey_needs_no_code_and_confirms_changes() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    let mut passkey = SoftPasskey::new(1);
    add(&mut browser, &mut passkey).await;
    let start = browser
        .post("/api/auth/authenticator/start", json!({}))
        .await
        .1;
    let code = totp(start["secret"].as_str().unwrap(), 0);
    let finish = json!({ "ticket": start["ticket"], "code": code });
    let path = "/api/auth/authenticator/finish";
    assert_eq!(browser.post(path, finish).await.0, 200);
    let mut fresh = Browser::new(&inn);
    let body = sign_in_body(&mut fresh, &passkey).await;
    assert_eq!(fresh.post(SIGN_IN, body).await.1["status"], "signed_in");

    sqlx::query("UPDATE sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let needed = (403, json!({ "code": "confirm_needed" }));
    for path in [ADD_START, ADD, KEY, REMOVE] {
        assert_eq!(browser.post(path, json!({})).await, needed, "{path}");
    }
    let answer = |start: &Value, passkey: &SoftPasskey| json!({ "ticket": start["ticket"], "credential": passkey.get(&start["options"]) });
    let start = browser.post(CONFIRM_START, json!({})).await.1;
    let body = answer(&start, &passkey);
    // The question was put to this session and to no other.
    assert_eq!(fresh.post(CONFIRM, body.clone()).await.0, 404);
    // A sign-in question is not a confirming one.
    let other = browser.post(SIGN_IN_START, json!({})).await.1;
    assert_eq!(browser.post(CONFIRM, answer(&other, &passkey)).await.0, 404);
    let (status, keys) = browser.post(CONFIRM, body).await;
    assert_eq!((status, kinds(&keys)), (200, vec!["recovery"]));
    assert_eq!(browser.post(ADD_START, json!({})).await.0, 200);

    // Somebody else's passkey confirms nothing here.
    let (mut ilse, _) = guest(&inn, "ilse@inn.example").await;
    let mut theirs = SoftPasskey::new(5);
    add(&mut ilse, &mut theirs).await;
    let start = browser.post(CONFIRM_START, json!({})).await.1;
    assert_eq!(browser.post(CONFIRM, answer(&start, &theirs)).await.0, 403);
}

#[tokio::test]
async fn passkeys_belong_to_their_owner_and_go_with_their_key() {
    let inn = inn(false).await;
    let (mut wren, vault) = guest(&inn, WREN).await;
    let (mut ilse, ilse_vault) = guest(&inn, "ilse@inn.example").await;
    let mut passkey = SoftPasskey::new(1);
    let id = add(&mut wren, &mut passkey).await.1;
    let set = |kind, vault| json!({ "passkey": id, "key": key(kind, vault, 6) });
    assert_eq!(ilse.post(KEY, set("passkey", ilse_vault)).await.0, 404);
    assert_eq!(wren.post(KEY, set("passkey", ilse_vault)).await.0, 400);
    assert_eq!(wren.post(KEY, set("password", vault)).await.0, 400);
    // A second key takes the place of the first.
    for _ in 0..2 {
        assert_eq!(wren.post(KEY, set("passkey", vault)).await.0, 204);
    }
    let count = async || -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM wrapped_keys WHERE kind = 'passkey'")
            .fetch_one(&inn.db)
            .await
            .unwrap()
    };
    assert_eq!(count().await, 1);

    assert_eq!(ilse.get(LIST).await, (200, json!([])));
    assert_eq!(ilse.post(REMOVE, json!({ "id": id })).await.0, 404);
    // Nobody can throw away their last way in.
    let sql = "DELETE FROM passwords WHERE user_id = (SELECT id FROM users WHERE email = ?)";
    sqlx::query(sql).bind(WREN).execute(&inn.db).await.unwrap();
    assert_eq!(wren.post(REMOVE, json!({ "id": id })).await.0, 409);
    assert_eq!(count().await, 1);
    let mut second = SoftPasskey::new(2);
    let (status, spare) = add(&mut wren, &mut second).await;
    assert_eq!(status, 200);
    // One that cannot unlock would leave only the recovery code.
    assert_eq!(wren.post(REMOVE, json!({ "id": id })).await.0, 409);
    let set = json!({ "passkey": spare, "key": key("passkey", vault, 6) });
    assert_eq!(wren.post(KEY, set).await.0, 204);
    let mut thief = Browser::new(&inn);
    let body = sign_in_body(&mut thief, &passkey).await;
    assert_eq!(thief.post(SIGN_IN, body).await.0, 200);
    assert_eq!(wren.post(REMOVE, json!({ "id": id })).await.0, 204);
    assert_eq!(thief.get(SESSION).await.0, 401, "its sessions end too");
    assert_eq!(wren.get(SESSION).await.0, 200);
    assert_eq!(count().await, 1);
    let body = sign_in_body(&mut wren, &passkey).await;
    assert_eq!(wren.post(SIGN_IN, body).await.0, 401);
}

const JOIN_START: &str = "/api/auth/passkey/join/start";
const JOIN_MADE: &str = "/api/auth/passkey/join/made";
const SIGN_UP: &str = "/api/auth/sign-up";

/// Everything up to the sign-up of someone who joins with a passkey and no
/// password. Returns what they would send.
async fn joining(inn: &Inn, browser: &mut Browser, passkey: &mut SoftPasskey) -> Value {
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = json!({ "invite": invite.expose(), "email": WREN });
    let (status, start) = browser.post(JOIN_START, body).await;
    assert_eq!(status, 200);
    let choice = &start["options"]["publicKey"]["authenticatorSelection"];
    assert_eq!(choice["userVerification"], "required");
    let credential = passkey.create(&start["options"]);
    let body = json!({ "ticket": start["ticket"], "credential": credential });
    let (status, ask) = browser.post(JOIN_MADE, body.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(browser.post(JOIN_MADE, body).await.0, 404, "used up");
    let vault = Uuid::new_v4();
    let mut body = sign_up_body(invite.expose(), WREN);
    body["password"] = Value::Null;
    body["keys"] = json!([key("passkey", vault, 2), key("recovery", vault, 3)]);
    body["passkey"] =
        json!({ "ticket": ask["ticket"], "credential": passkey.get(&ask["options"]) });
    body
}

async fn users(inn: &Inn) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&inn.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn joining_takes_no_password() {
    let inn = inn(false).await;
    let mut browser = Browser::new(&inn);
    let mut passkey = SoftPasskey::new(1);
    let body = joining(&inn, &mut browser, &mut passkey).await;
    assert_eq!(users(&inn).await, 0, "no account before the passkey worked");
    let (status, answer) = browser.post(SIGN_UP, body.clone()).await;
    assert_eq!((status, &answer["status"]), (200, &json!("signed_in")));
    assert_eq!(answer["account"]["password"], false);
    assert_eq!(kinds(&answer), ["passkey", "recovery"]);
    let list = browser.get(LIST).await.1;
    assert_eq!(list[0]["unlocks"], true);

    // The passkey signs in and there is no password to guess.
    let mut fresh = Browser::new(&inn);
    let sign_in = sign_in_body(&mut fresh, &passkey).await;
    let answer = fresh.post(SIGN_IN, sign_in).await.1;
    assert_eq!(kinds(&answer), ["passkey", "recovery"]);
    let guess = json!({ "email": WREN, "proof": blob(1, 32), "trust_device": false });
    let path = "/api/auth/password/sign-in";
    assert_eq!(fresh.post(path, guess).await.0, 401);
    // It is the only way in, and codes would guard nothing.
    let remove = json!({ "id": list[0]["id"] });
    assert_eq!(browser.post(REMOVE, remove).await.0, 409);
    let path = "/api/auth/authenticator/start";
    assert_eq!(browser.post(path, json!({})).await.0, 409);
    // The answer made one account and makes no second one.
    let mut again = body;
    let invite = invites::create(&inn.db, "").await.unwrap();
    again["invite"] = invite.expose().as_str().into();
    again["email"] = "ilse@inn.example".into();
    assert_ne!(browser.post(SIGN_UP, again).await.0, 200);
    assert_eq!(users(&inn).await, 1);
}

#[tokio::test]
async fn joining_needs_ways_in_that_fit_the_keys() {
    let inn = inn(false).await;
    let mut browser = Browser::new(&inn);
    let mut passkey = SoftPasskey::new(1);
    let body = joining(&inn, &mut browser, &mut passkey).await;
    let vault: Uuid = body["keys"][0]["vault"].as_str().unwrap().parse().unwrap();
    let password = json!({ "kdf": 1, "salt": blob(7, 16), "proof": blob(1, 32) });
    let [by_password, by_passkey, recovery] =
        ["password", "passkey", "recovery"].map(|kind| key(kind, vault, 4));
    let elsewhere = key("recovery", Uuid::new_v4(), 4);
    for (with_password, with_passkey, keys) in [
        // The passkey cannot unlock, so the recovery code would be the only way.
        (false, true, json!([recovery])),
        (false, true, json!([by_passkey])),
        (false, true, json!([by_passkey, elsewhere])),
        (false, true, json!([by_password, recovery])),
        (false, false, json!([by_passkey, recovery])),
        (true, false, json!([by_password, by_passkey, recovery])),
        (true, true, json!([by_passkey, recovery])),
        (
            true,
            true,
            json!([by_password, by_passkey, by_passkey, recovery]),
        ),
    ] {
        let mut bad = body.clone();
        bad["keys"] = keys.clone();
        if with_password {
            bad["password"] = password.clone();
        }
        if !with_passkey {
            bad["passkey"] = Value::Null;
        }
        assert_eq!(browser.post(SIGN_UP, bad).await.0, 400, "{keys}");
    }

    // None of that used anything up. With a password, the passkey need not unlock.
    let mut both = body;
    both["password"] = password;
    both["keys"] = json!([by_password, recovery]);
    let (status, answer) = browser.post(SIGN_UP, both).await;
    assert_eq!(
        (status, &answer["account"]["password"]),
        (200, &json!(true))
    );
    assert_eq!(browser.get(LIST).await.1[0]["unlocks"], false);
}

#[tokio::test]
async fn joining_needs_an_invite_and_the_same_passkey_twice() {
    let inn = inn(false).await;
    let mut browser = Browser::new(&inn);
    let no_invite = json!({ "invite": blob(1, 32), "email": WREN });
    assert_eq!(browser.post(JOIN_START, no_invite).await.0, 404);
    let mut passkey = SoftPasskey::new(1);
    let body = joining(&inn, &mut browser, &mut passkey).await;

    // Somebody else's passkey, the unlock secret left in, and a sign-in question.
    let mut other = SoftPasskey::new(2);
    let theirs = joining(&inn, &mut browser, &mut other).await;
    let mut bad = body.clone();
    bad["passkey"]["credential"] = theirs["passkey"]["credential"].clone();
    assert_eq!(browser.post(SIGN_UP, bad).await.0, 401);
    let mut bad = body.clone();
    bad["passkey"]["credential"]["clientExtensionResults"] = json!({});
    assert_eq!(browser.post(SIGN_UP, bad).await.0, 400);
    let start = browser.post(SIGN_IN_START, json!({})).await.1;
    let mut bad = body.clone();
    bad["passkey"]["ticket"] = start["ticket"].clone();
    assert_eq!(browser.post(SIGN_UP, bad).await.0, 404);
    assert_eq!(users(&inn).await, 0);

    // A taken email leaves the passkey usable for another.
    guest(&inn, "ilse@inn.example").await;
    let mut taken = body.clone();
    taken["email"] = "ilse@inn.example".into();
    assert_eq!(browser.post(SIGN_UP, taken).await.0, 409);
    assert_eq!(browser.post(SIGN_UP, body).await.0, 200);
}

#[tokio::test]
async fn a_password_can_go_once_a_passkey_unlocks() {
    let inn = inn(false).await;
    let (mut browser, vault) = guest(&inn, WREN).await;
    let path = "/api/auth/password/remove";
    assert_eq!(browser.post(path, json!({})).await.0, 409);
    let mut passkey = SoftPasskey::new(1);
    let id = add(&mut browser, &mut passkey).await.1;
    assert_eq!(browser.post(path, json!({})).await.0, 409, "cannot unlock");
    let set = json!({ "passkey": id, "key": key("passkey", vault, 6) });
    assert_eq!(browser.post(KEY, set).await.0, 204);
    let mut other = Browser::new(&inn);
    let sign_in = json!({ "email": WREN, "proof": blob(1, 32), "trust_device": false });
    let by_password = "/api/auth/password/sign-in";
    assert_eq!(other.post(by_password, sign_in.clone()).await.0, 200);

    assert_eq!(browser.post(path, json!({})).await.0, 204);
    assert_eq!(browser.get(SESSION).await.1["password"], false);
    assert_eq!(other.get(SESSION).await.0, 401, "other sessions end");
    assert_eq!(other.post(by_password, sign_in).await.0, 401);
    let left: Vec<String> = sqlx::query_scalar("SELECT kind FROM wrapped_keys ORDER BY kind")
        .fetch_all(&inn.db)
        .await
        .unwrap();
    assert_eq!(left, ["passkey", "recovery"]);

    // A new password can be set later, after confirming with the passkey.
    let change = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(4, 32) },
        "key": key("password", vault, 6),
    });
    assert_eq!(
        browser.post("/api/auth/password/change", change).await.0,
        204
    );
    assert_eq!(browser.post(REMOVE, json!({ "id": id })).await.0, 204);

    sqlx::query("UPDATE sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(browser.post(path, json!({})).await.0, 403);
}

/// Tickets for more passkeys than allowed can be under way together.
#[tokio::test]
async fn the_limit_holds_for_passkeys_added_at_once() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    let mut waiting = Vec::new();
    for seed in 1..=22 {
        let start = browser.post(ADD_START, json!({})).await.1;
        let credential = SoftPasskey::new(seed).create(&start["options"]);
        waiting.push(json!({ "ticket": start["ticket"], "credential": credential }));
    }
    let mut answers = Vec::new();
    for body in waiting {
        answers.push(browser.post(ADD, body).await.0);
    }
    assert_eq!(answers[..20], [200; 20]);
    assert_eq!(answers[20..], [413; 2]);
}

#[tokio::test]
async fn a_new_passkey_belongs_to_the_session_that_asked() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    let mut other = Browser::new(&inn);
    let sign_in = json!({ "email": WREN, "proof": blob(1, 32), "trust_device": false });
    let path = "/api/auth/password/sign-in";
    assert_eq!(other.post(path, sign_in).await.0, 200);
    let start = other.post(ADD_START, json!({})).await.1;
    let credential = SoftPasskey::new(1).create(&start["options"]);
    let body = json!({ "ticket": start["ticket"], "credential": credential });
    assert_eq!(browser.post(ADD, body.clone()).await.0, 404);
    assert_eq!(other.post(ADD, body).await.0, 200);
}
