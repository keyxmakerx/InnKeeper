//! Changing the vault key over HTTP.

#[allow(dead_code)]
mod common;

use common::{Browser, Inn, blob, inn, key, passkey::SoftPasskey, sign_up_body};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use uuid::Uuid;

const CHANGE: &str = "/api/auth/vault/change";
const SESSION: &str = "/api/auth/session";
const SIGN_IN: &str = "/api/auth/password/sign-in";

struct Wren {
    inn: Inn,
    browser: Browser,
    vault: Uuid,
}

async fn wren() -> Wren {
    let inn = inn(false).await;
    let mut browser = Browser::new(&inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), "wren@inn.example");
    let account = browser.post("/api/auth/sign-up", body).await.1;
    let vault = account["account"]["vault"].as_str().unwrap();
    let vault = vault.parse().unwrap();
    Wren {
        inn,
        browser,
        vault,
    }
}

/// Adds a passkey that opens the vault. Returns it, its id and the browser's.
async fn add(browser: &mut Browser, seed: u8, vault: Uuid) -> (SoftPasskey, Value, Value) {
    let mut passkey = SoftPasskey::new(seed);
    let start = browser
        .post("/api/auth/passkeys/add/start", json!({}))
        .await
        .1;
    let credential = passkey.create(&start["options"]);
    let body = json!({ "ticket": start["ticket"], "credential": credential });
    let added = browser.post("/api/auth/passkeys/add/finish", body).await.1;
    let copy = key("passkey", vault, 5);
    let set = json!({ "passkey": added["id"], "key": copy });
    assert_eq!(browser.post("/api/auth/passkeys/key", set).await.0, 204);
    (passkey, added["id"].clone(), credential["id"].clone())
}

async fn prepare(browser: &mut Browser, vault: Uuid) {
    let body = json!({ "vault": vault, "proof": blob(10, 32) });
    let status = browser.post("/api/auth/vault/prepare", body).await.0;
    assert_eq!(status, 204);
}

fn change(from: Uuid, to: Uuid) -> Value {
    json!({
        "from": from, "seq": 0,
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(4, 32) },
        "keys": [key("password", to, 6), key("recovery", to, 7)],
        "passkeys": [],
    })
}

async fn sign_in(inn: &Inn, proof: u8) -> (u16, Value) {
    let body = json!({
        "email": "wren@inn.example", "proof": blob(proof, 32), "trust_device": false,
    });
    Browser::new(inn).post(SIGN_IN, body).await
}

#[tokio::test]
async fn the_account_moves_to_the_new_vault_at_once() {
    let Wren {
        inn,
        mut browser,
        vault,
    } = wren().await;
    let (_, first, credential) = add(&mut browser, 1, vault).await;
    add(&mut browser, 2, vault).await;
    let saved = json!({ "key": { "vault": vault, "blob": blob(9, 60) } });
    assert_eq!(browser.put("/api/auth/session/key", saved).await.0, 204);
    let mut elsewhere = Browser::new(&inn);
    let body = json!({
        "email": "wren@inn.example", "proof": blob(1, 32), "trust_device": true,
    });
    assert_eq!(elsewhere.post(SIGN_IN, body).await.0, 200);

    let new = Uuid::new_v4();
    prepare(&mut browser, new).await;
    let mut body = change(vault, new);
    body["passkeys"] = json!([{ "credential": credential, "key": key("passkey", new, 8) }]);
    assert_eq!(browser.post(CHANGE, body).await.0, 204);

    assert_eq!(elsewhere.get(SESSION).await.0, 401);
    let account = browser.get(SESSION).await.1;
    assert_eq!(account["vault"], json!(new));
    assert_eq!(account["session_key"], Value::Null);
    let notices = account["notices"].as_array().unwrap();
    assert_eq!(notices.last().unwrap()["kind"], "lock_changed");
    // Only the passkey that was used once more is left.
    let list = browser.get("/api/auth/passkeys").await.1;
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(
        (&list[0]["id"], &list[0]["unlocks"]),
        (&first, &json!(true))
    );
    assert_eq!(sign_in(&inn, 1).await.0, 401);
    let (status, answer) = sign_in(&inn, 4).await;
    assert_eq!(status, 200);
    // The old copies stay for a while, behind the new ones.
    let vaults: Vec<_> = answer["keys"].as_array().unwrap().iter().collect();
    assert_eq!(vaults.len(), 7);
    assert!(vaults[..3].iter().all(|key| key["vault"] == json!(new)));
    assert!(vaults[3..].iter().all(|key| key["vault"] == json!(vault)));
    sqlx::query("UPDATE wrapped_keys SET replaced_at = replaced_at - 31 * 24 * 60 * 60")
        .execute(&inn.db)
        .await
        .unwrap();
    innkeeper_server::auth::purge(&inn.db).await.unwrap();
    let keys = sign_in(&inn, 4).await.1["keys"].as_array().unwrap().len();
    assert_eq!(keys, 3);
}

#[tokio::test]
async fn a_change_that_does_not_fit_changes_nothing() {
    let Wren {
        inn,
        mut browser,
        vault,
    } = wren().await;
    let new = Uuid::new_v4();
    prepare(&mut browser, new).await;
    let with = |field: &str, value: Value| {
        let mut body = change(vault, new);
        body[field] = value;
        body
    };
    let passkey = |id| json!([{ "credential": id, "key": key("passkey", new, 8) }]);
    let recovery = key("recovery", new, 7);
    let password = key("password", new, 6);
    for (body, status) in [
        // Another change came first, or something was written since.
        (with("from", json!(Uuid::new_v4())), 409),
        (with("seq", json!(1)), 409),
        // The old vault is no new one.
        (change(vault, vault), 409),
        (with("keys", json!([password])), 400),
        (with("keys", json!([recovery])), 400),
        (with("keys", json!([password, recovery, recovery])), 400),
        (
            with("keys", json!([password, key("recovery", vault, 7)])),
            400,
        ),
        // A password that is left out would sign in and open nothing.
        (with("password", Value::Null), 400),
        (with("passkeys", passkey("bm9uZQ")), 404),
        (with("passkeys", passkey("not base64!")), 400),
        (
            with(
                "passkeys",
                json!([{ "credential": "bm9uZQ", "key": recovery }]),
            ),
            400,
        ),
    ] {
        assert_eq!(browser.post(CHANGE, body.clone()).await.0, status, "{body}");
    }
    assert_eq!(browser.get(SESSION).await.1["vault"], json!(vault));
    let keys = sign_in(&inn, 1).await.1["keys"].clone();
    assert_eq!(keys.as_array().unwrap().len(), 2);
    let retired: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM wrapped_keys WHERE replaced_at IS NOT NULL")
            .fetch_one(&inn.db)
            .await
            .unwrap();
    assert_eq!(retired, 0);
}

#[tokio::test]
async fn somebody_with_only_passkeys_keeps_one() {
    let Wren {
        inn: _inn,
        mut browser,
        vault,
    } = wren().await;
    let (_, _, id) = add(&mut browser, 1, vault).await;
    let new = Uuid::new_v4();
    prepare(&mut browser, new).await;
    let mut body = change(vault, new);
    body["password"] = Value::Null;
    body["keys"] = json!([key("recovery", new, 7)]);
    body["passkeys"] = json!([{ "credential": id, "key": key("passkey", new, 8) }]);
    assert_eq!(browser.post(CHANGE, body.clone()).await.0, 409);
    let gone = browser.post("/api/auth/password/remove", json!({})).await.0;
    assert_eq!(gone, 204);
    let mut none = body.clone();
    none["passkeys"] = json!([]);
    assert_eq!(browser.post(CHANGE, none).await.0, 400);
    assert_eq!(browser.post(CHANGE, body).await.0, 204);
    assert_eq!(browser.get(SESSION).await.1["vault"], json!(new));
}

/// Whoever controls the mailbox can reset the password, and may then try to
/// replace every copy with made-up ones.
#[tokio::test]
async fn it_takes_a_fresh_proof_and_never_deletes_the_old_copies() {
    let Wren {
        inn,
        mut browser,
        vault,
    } = wren().await;
    let new = Uuid::new_v4();
    prepare(&mut browser, new).await;
    let status = browser.post(CHANGE, change(vault, new)).await.0;
    assert_eq!(status, 204);
    let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM wrapped_keys WHERE vault = ?")
        .bind(vault)
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(kept, 2);
    sqlx::query("UPDATE sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let late = browser.post(CHANGE, change(new, Uuid::new_v4())).await;
    assert_eq!(late, (403, json!({ "code": "confirm_needed" })));
}
