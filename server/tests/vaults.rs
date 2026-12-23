//! Showing that a session holds the key of a vault.

#[allow(dead_code)]
mod common;

use common::{Browser, Inn, agreement, blob, inn, key, sign_up_body};
use innkeeper_server::auth::{
    invites,
    vaults::{self, Vault},
};
use serde_json::{Value, json};
use uuid::Uuid;

const SHOW: &str = "/api/auth/vault/show";
const PREPARE: &str = "/api/auth/vault/prepare";
const CHANGE: &str = "/api/auth/vault/change";
const FRESH: &str = "/api/auth/start-fresh";
const SESSION: &str = "/api/auth/session";

/// Someone with a vault, whose browser made it and so has shown its key.
async fn guest(inn: &Inn, email: &str) -> (Browser, Uuid) {
    let mut browser = Browser::new(inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), email);
    let (status, answer) = browser.post("/api/auth/sign-up", body).await;
    assert_eq!(status, 200);
    let vault = answer["account"]["vault"].as_str().unwrap();
    (browser, vault.parse().unwrap())
}

/// Another session of the same person, as after a reset or with a stolen
/// password. It has shown nothing.
async fn elsewhere(inn: &Inn, email: &str) -> Browser {
    let mut browser = Browser::new(inn);
    let body = json!({ "email": email, "proof": blob(1, 32), "trust_device": false });
    let status = browser.post("/api/auth/password/sign-in", body).await.0;
    assert_eq!(status, 200);
    browser
}

/// What the server knows about the account's vaults for this browser's session,
/// those in use first.
async fn seen(inn: &Inn, browser: &mut Browser) -> Vec<Vault> {
    let account = browser.get(SESSION).await.1;
    let user: Uuid = account["user"].as_str().unwrap().parse().unwrap();
    let sessions = browser.get("/api/auth/sessions").await.1;
    let mut sessions = sessions.as_array().unwrap().iter();
    let session = sessions.find(|one| one["current"] == true).unwrap();
    let session = session["id"].as_str().unwrap().parse().unwrap();
    let mut db = inn.db.acquire().await.unwrap();
    let mut all = vaults::of(&mut db, user, session).await.unwrap();
    all.sort_by_key(|vault| json!(vault.id) != account["vault"]);
    all
}

fn show(vault: Uuid, fill: u8) -> Value {
    json!({ "vault": vault, "proof": blob(fill, 32) })
}

fn fresh(vault: Uuid, proof: u8) -> Value {
    json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(1, 32) },
        "keys": [key("password", vault, 6), key("recovery", vault, 7)],
        "vault_proof": blob(proof, 32),
    })
}

fn change(from: Uuid, to: Uuid) -> Value {
    let mut body = fresh(to, 0);
    body.as_object_mut().unwrap().remove("vault_proof");
    body["from"] = json!(from);
    body["seq"] = json!(0);
    body["passkeys"] = json!([]);
    body
}

fn unproven() -> (u16, Value) {
    (403, json!({ "code": "vault_unproven" }))
}

const fn vault(id: Uuid, shown: bool, released: bool) -> Vault {
    Vault {
        id,
        shown,
        released,
    }
}

#[tokio::test]
async fn a_session_counts_only_once_it_has_shown_the_right_value() {
    let inn = inn(false).await;
    let (mut wren, wrens) = guest(&inn, "wren@inn.example").await;
    let (mut finch, finchs) = guest(&inn, "finch@inn.example").await;
    assert_eq!(seen(&inn, &mut wren).await, [vault(wrens, true, false)]);

    let mut other = elsewhere(&inn, "wren@inn.example").await;
    for body in [
        show(wrens, 8),
        show(Uuid::new_v4(), 9),
        // Right for its owner only.
        show(finchs, 9),
    ] {
        assert_eq!(other.post(SHOW, body).await, unproven());
    }
    for proof in [blob(9, 31), blob(9, 33), "not base64!".into()] {
        let body = json!({ "vault": wrens, "proof": proof });
        assert_eq!(other.post(SHOW, body).await.0, 400);
    }
    assert_eq!(seen(&inn, &mut other).await, [vault(wrens, false, false)]);
    for _ in 0..2 {
        assert_eq!(other.post(SHOW, show(wrens, 9)).await.0, 204);
    }
    assert_eq!(seen(&inn, &mut other).await, [vault(wrens, true, false)]);

    // It ends with the session, and nobody else gains from it.
    let mut third = elsewhere(&inn, "wren@inn.example").await;
    assert_eq!(seen(&inn, &mut third).await, [vault(wrens, false, false)]);
    assert_eq!(finch.post(SHOW, show(wrens, 9)).await, unproven());
    let left = async || -> i64 {
        let count = sqlx::query_scalar("SELECT COUNT(*) FROM shown_vaults");
        count.fetch_one(&inn.db).await.unwrap()
    };
    assert_eq!(left().await, 3);
    assert_eq!(other.post("/api/auth/sign-out", json!({})).await.0, 204);
    assert_eq!(left().await, 2);
    assert_eq!(other.post(SHOW, show(wrens, 9)).await.0, 401);
}

/// What a browser could write down later, a stranger could write down first.
#[tokio::test]
async fn a_vault_without_a_value_never_gets_one() {
    let inn = inn(false).await;
    let (_, wrens) = guest(&inn, "wren@inn.example").await;
    // As the migration leaves a vault from before.
    sqlx::query("UPDATE vaults SET proof = NULL")
        .execute(&inn.db)
        .await
        .unwrap();
    let mut wren = elsewhere(&inn, "wren@inn.example").await;
    assert_eq!(wren.post(SHOW, show(wrens, 9)).await, unproven());
    assert_eq!(seen(&inn, &mut wren).await, [vault(wrens, false, false)]);
    // The same vault again, now with a value.
    assert_eq!(wren.post(FRESH, fresh(wrens, 9)).await.0, 409);
    assert_eq!(wren.post(CHANGE, change(wrens, wrens)).await.0, 409);
    assert_eq!(wren.post(SHOW, show(wrens, 9)).await, unproven());
    assert_eq!(wren.post(PREPARE, show(wrens, 9)).await.0, 409);
    // Changing the lock is still open to them.
    let new = Uuid::new_v4();
    assert_eq!(wren.post(PREPARE, show(new, 10)).await.0, 204);
    assert_eq!(wren.post(CHANGE, change(wrens, new)).await.0, 204);
    let now = [vault(new, true, false), vault(wrens, false, false)];
    assert_eq!(seen(&inn, &mut wren).await, now);
}

#[tokio::test]
async fn a_value_that_does_not_fit_makes_no_vault() {
    let inn = inn(false).await;
    let (mut wren, wrens) = guest(&inn, "wren@inn.example").await;
    let new = Uuid::new_v4();
    let invite = invites::create(&inn.db, "").await.unwrap();
    let sign_up = sign_up_body(invite.expose(), "finch@inn.example");
    for (path, body) in [(FRESH, fresh(new, 9)), ("/api/auth/sign-up", sign_up)] {
        for wrong in [Value::Null, blob(9, 31).into()] {
            let mut body = body.clone();
            body["vault_proof"] = wrong;
            assert_eq!(wren.post(path, body).await.0, 400, "{path}");
        }
        let mut without = body.clone();
        without.as_object_mut().unwrap().remove("vault_proof");
        assert_eq!(wren.post(path, without).await.0, 400, "{path}");
    }
    let body = json!({ "vault": new, "proof": blob(9, 31) });
    assert_eq!(wren.post(PREPARE, body).await.0, 400);
    assert_eq!(wren.get(SESSION).await.1["vault"], json!(wrens));
    assert_eq!(seen(&inn, &mut wren).await, [vault(wrens, true, false)]);
}

/// Somebody who can sign in and not unlock starts fresh. Their vault does not
/// open the owner's, and the owner has 30 days that nothing cuts short or extends.
#[tokio::test]
async fn a_fresh_start_leaves_the_old_vault_to_whoever_holds_its_key() {
    let inn = inn(false).await;
    let (mut wren, wrens) = guest(&inn, "wren@inn.example").await;
    let mut stranger = elsewhere(&inn, "wren@inn.example").await;
    let theirs = Uuid::new_v4();
    // The lock changes only for somebody who can open it.
    let refused = stranger.post(PREPARE, show(theirs, 11)).await;
    assert_eq!(refused, unproven());
    let refused = stranger.post(CHANGE, change(wrens, theirs)).await;
    assert_eq!(refused, unproven());
    let body = fresh(theirs, 11);
    assert_eq!(stranger.post(FRESH, body).await.0, 204);
    let now = [vault(theirs, true, false), vault(wrens, false, false)];
    assert_eq!(seen(&inn, &mut stranger).await, now);
    let notice = &stranger.get(SESSION).await.1["notices"][0];
    assert_eq!(notice["kind"], "started_fresh");
    let days = notice["safe_until"].as_i64().unwrap() - notice["at"].as_i64().unwrap();
    assert_eq!(days, 30 * 24 * 60 * 60);

    // The owner's sessions ended. With their old key they can still show it.
    assert_eq!(wren.get(SESSION).await.0, 401);
    let mut wren = elsewhere(&inn, "wren@inn.example").await;
    assert_eq!(wren.post(SHOW, show(wrens, 9)).await.0, 204);
    let now = [vault(theirs, false, false), vault(wrens, true, false)];
    assert_eq!(seen(&inn, &mut wren).await, now);

    let later = async |days: i64| {
        sqlx::query("UPDATE vaults SET left_at = left_at - ?")
            .bind(days * 24 * 60 * 60)
            .execute(&inn.db)
            .await
            .unwrap();
    };
    later(29).await;
    // Another vault now does not move the date of the first.
    let third = Uuid::new_v4();
    let body = fresh(third, 12);
    assert_eq!(stranger.post(FRESH, body).await.0, 204);
    let released = async |browser: &mut Browser| -> Vec<Uuid> {
        let all = seen(&inn, browser).await.into_iter();
        all.filter(|one| one.released).map(|one| one.id).collect()
    };
    assert!(released(&mut stranger).await.is_empty());
    later(1).await;
    assert_eq!(released(&mut stranger).await, [wrens]);
    // Nor can the first come back.
    let again = stranger.post(FRESH, fresh(wrens, 11)).await.0;
    assert_eq!(again, 409);
}

/// Somebody who got in for a moment starts fresh and changes their own lock over
/// and over. The owner, back in, must not have to wait until their old stories
/// may be deleted.
#[tokio::test]
async fn nobody_uses_up_the_vaults_of_somebody_else() {
    let inn = inn(false).await;
    let (_, wrens) = guest(&inn, "wren@inn.example").await;
    let mut stranger = elsewhere(&inn, "wren@inn.example").await;
    let mut last = Uuid::new_v4();
    assert_eq!(stranger.post(FRESH, fresh(last, 11)).await.0, 204);
    for _ in 0..18 {
        let next = Uuid::new_v4();
        assert_eq!(stranger.post(PREPARE, show(next, 10)).await.0, 204);
        assert_eq!(stranger.post(CHANGE, change(last, next)).await.0, 204);
        last = next;
    }
    let refused = async |browser: &mut Browser| {
        for (path, body) in [
            (PREPARE, show(Uuid::new_v4(), 10)),
            (FRESH, fresh(Uuid::new_v4(), 10)),
        ] {
            assert_eq!(browser.post(path, body).await.0, 413, "{path}");
        }
    };
    refused(&mut stranger).await;
    assert_eq!(stranger.get(SESSION).await.1["vault"], json!(last));

    let run = async |sql: &'static str| {
        sqlx::query(sql).execute(&inn.db).await.unwrap();
    };
    // A day later the owner is back.
    run("UPDATE vaults SET left_at = left_at - 86400").await;
    run("UPDATE wrapped_keys SET replaced_at = replaced_at - 86400").await;
    run("UPDATE users SET fresh_at = fresh_at - 86400").await;
    innkeeper_server::auth::purge(&inn.db).await.unwrap();
    let mut wren = elsewhere(&inn, "wren@inn.example").await;
    assert_eq!(wren.post(SHOW, show(wrens, 9)).await.0, 204);
    let own = Uuid::new_v4();
    assert_eq!(wren.post(FRESH, fresh(own, 12)).await.0, 204);
    let all = seen(&inn, &mut wren).await;
    assert_eq!(all[0], vault(own, true, false));
    assert!(all.contains(&vault(wrens, true, false)));
    let copies: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM wrapped_keys WHERE vault = ?")
        .bind(wrens)
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(copies, 2);
    // Only once a day.
    refused(&mut wren).await;

    // Everything is open again after a month, up to the last limit.
    run("UPDATE vaults SET left_at = left_at - 2592000").await;
    run("UPDATE users SET fresh_at = fresh_at - 2592000").await;
    assert_eq!(wren.post(PREPARE, show(Uuid::new_v4(), 10)).await.0, 204);
    run(
        "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 978)
         INSERT INTO vaults (user_id, vault, left_at)
         SELECT users.id, randomblob(16), 0 FROM n, users",
    )
    .await;
    refused(&mut wren).await;
}

#[tokio::test]
async fn a_new_vault_is_made_ready_before_the_lock_changes() {
    let inn = inn(false).await;
    let (mut wren, wrens) = guest(&inn, "wren@inn.example").await;
    let (given_up, new) = (Uuid::new_v4(), Uuid::new_v4());
    assert_eq!(wren.post(CHANGE, change(wrens, new)).await.0, 409);
    assert_eq!(wren.post(PREPARE, show(given_up, 10)).await.0, 204);
    let keys = async || -> Vec<(Vec<u8>, Option<i64>)> {
        let all = sqlx::query_as("SELECT id, replaced_at FROM wrapped_keys ORDER BY id");
        all.fetch_all(&inn.db).await.unwrap()
    };
    let before = keys().await;
    let mut other = elsewhere(&inn, "wren@inn.example").await;
    assert_eq!(wren.post(PREPARE, show(new, 10)).await.0, 204);
    // Only once, whatever the value.
    for fill in [10, 11] {
        assert_eq!(wren.post(PREPARE, show(new, fill)).await.0, 409);
    }
    assert_eq!(wren.post(SHOW, show(new, 11)).await, unproven());
    // Nothing else has changed yet.
    let all = seen(&inn, &mut wren).await;
    assert_eq!(all[0], vault(wrens, true, false));
    assert!(all[1..].contains(&vault(new, true, false)));
    assert_eq!(keys().await, before);
    assert_eq!(wren.get(SESSION).await.1["notices"], json!([]));

    // Another session of theirs did not make it ready.
    for shown in [show(wrens, 9), show(new, 10)] {
        assert_eq!(other.post(SHOW, shown).await.0, 204);
    }
    assert_eq!(other.post(CHANGE, change(wrens, new)).await.0, 409);

    assert_eq!(wren.post(CHANGE, change(wrens, new)).await.0, 204);
    let all = seen(&inn, &mut wren).await;
    assert_eq!(all[0], vault(new, true, false));
    assert!(all.contains(&vault(wrens, true, false)));
    assert!(all.contains(&vault(given_up, true, false)));
    // One that is in use or was used cannot be made ready.
    for (used, fill) in [(wrens, 9), (new, 10)] {
        assert_eq!(wren.post(PREPARE, show(used, fill)).await.0, 409);
    }
    assert_eq!(wren.post(CHANGE, change(new, wrens)).await.0, 409);
    assert_eq!(wren.get(SESSION).await.1["vault"], json!(new));

    // After a month, any session may clean up behind a try that broke off.
    sqlx::query("UPDATE vaults SET left_at = left_at - 2592000")
        .execute(&inn.db)
        .await
        .unwrap();
    let mut later = elsewhere(&inn, "wren@inn.example").await;
    let all = seen(&inn, &mut later).await;
    assert_eq!(all[0], vault(new, false, false));
    assert!(all.contains(&vault(given_up, false, true)));
}

/// What someone may do who has not unlocked, apart from what is below `/api/auth`.
/// It tells nothing about them. Think twice before adding to it.
const OPEN: [&str; 8] = [
    "GET /api/health",
    "GET /api/library/catalogue",
    "POST /api/library/item",
    "POST /api/library/picture",
    "POST /api/library/report",
    "POST /api/shares/open",
    "POST /api/shares/done",
    "POST /api/shares/report",
];

#[tokio::test]
async fn without_the_vault_s_key_a_session_gets_nothing_of_its_person() {
    let inn = inn(false).await;
    let (_, vault) = guest(&inn, "wren@inn.example").await;
    let mut other = elsewhere(&inn, "wren@inn.example").await;
    let mut nobody = Browser::new(&inn);
    let unproven = json!({ "code": "vault_unproven" });

    let mut seen = Vec::new();
    for (method, path) in common::routes::below("/api", &common::routes::code()) {
        if path.starts_with("/api/auth/") {
            continue;
        }
        let send = async |browser: &mut Browser| match method.as_str() {
            "GET" => browser.get(&path).await,
            "POST" => browser.post(&path, json!({})).await,
            "PUT" => browser.put(&path, json!({})).await,
            _ => panic!("teach this test to send {method}"),
        };
        // Most of these addresses do not exist, see `below`.
        if [404, 405].contains(&send(&mut nobody).await.0) {
            continue;
        }
        let route = format!("{method} {path}");
        let (status, answer) = send(&mut other).await;
        if OPEN.contains(&route.as_str()) {
            assert_ne!(answer, unproven, "{route}");
        } else {
            assert_eq!((status, &answer), (403, &unproven), "{route}");
        }
        seen.push(route);
    }
    for route in OPEN.into_iter().chain([
        "GET /api/relay/usage",
        "POST /api/relay/chat",
        "GET /api/records/changes",
        "PUT /api/blobs",
        "GET /api/library/mine",
        "PUT /api/library/pictures",
        "GET /api/shares",
        "POST /api/shares",
        "GET /api/together/stories",
        "POST /api/together/news",
    ]) {
        assert!(seen.iter().any(|one| one == route), "{route} was not tried");
    }

    let read = [
        "/api/relay/usage",
        "/api/records/changes",
        "/api/library/mine",
        "/api/shares",
        "/api/together/stories",
    ];
    assert_eq!(other.post(SHOW, show(vault, 8)).await.0, 403);
    assert_eq!(other.get(read[0]).await.0, 403);
    // The value that `sign_up_body` gives.
    assert_eq!(other.post(SHOW, show(vault, 9)).await.0, 204);
    for path in read {
        assert_eq!(other.get(path).await.0, 200, "{path}");
    }
    // What opens the page after a reload goes to nobody else either.
    let copy = json!({ "vault": vault, "blob": blob(5, 95) });
    let mut third = elsewhere(&inn, "wren@inn.example").await;
    for browser in [&mut other, &mut third] {
        let save = json!({ "key": copy });
        assert_eq!(browser.put("/api/auth/session/key", save).await.0, 204);
    }
    assert_eq!(other.get(SESSION).await.1["session_key"], copy);
    assert_eq!(third.get(SESSION).await.1["session_key"], Value::Null);
    // This one has still shown nothing.
    assert_eq!(third.get(read[0]).await.0, 403);
    // Neither of these can ever be shown, so they stay shut.
    for gone in ["UPDATE vaults SET proof = NULL", "DELETE FROM vaults"] {
        sqlx::query(gone).execute(&inn.db).await.unwrap();
        let refused = (403, unproven.clone());
        assert_eq!(third.get(read[0]).await, refused, "{gone}");
        assert_eq!(third.post(SHOW, show(vault, 9)).await, refused, "{gone}");
    }
}

#[tokio::test]
async fn who_has_not_agreed_to_the_terms_gets_nothing_until_they_do() {
    let inn = inn(false).await;
    let (mut wren, vault) = guest(&inn, "wren@inn.example").await;
    let mut other = elsewhere(&inn, "wren@inn.example").await;
    let needed = json!({ "code": "terms_needed" });
    assert_eq!(wren.get(SESSION).await.1["agreed"], true);

    // As somebody from before there were terms, and for an older version of them.
    for before in [
        "DELETE FROM agreements",
        "INSERT INTO agreements SELECT id, NULL, 0, 0 FROM users",
    ] {
        sqlx::query(before).execute(&inn.db).await.unwrap();
        assert_eq!(wren.get(SESSION).await.1["agreed"], false);
        let mut seen = 0;
        for (method, path) in common::routes::below("/api", &common::routes::code()) {
            let route = format!("{method} {path}");
            if path.starts_with("/api/auth/") || OPEN.contains(&route.as_str()) {
                continue;
            }
            let (status, answer) = match method.as_str() {
                "GET" => wren.get(&path).await,
                "POST" => wren.post(&path, json!({})).await,
                "PUT" => wren.put(&path, json!({})).await,
                _ => panic!("teach this test to send {method}"),
            };
            if ![404, 405].contains(&status) {
                assert_eq!((status, &answer), (403, &needed), "{route}");
                seen += 1;
            }
        }
        assert!(seen > 20, "only {seen} routes were tried");
    }

    const TERMS: &str = "/api/auth/terms";
    const CHANGES: &str = "/api/records/changes";
    for (field, bad) in [("adult", json!(false)), ("terms", json!(0))] {
        let mut body = agreement();
        body[field] = bad;
        assert_eq!(wren.post(TERMS, body).await, (403, needed.clone()));
    }
    // Somebody with only the password cannot say yes for the owner.
    let unproven = json!({ "code": "vault_unproven" });
    assert_eq!(other.post(TERMS, agreement()).await, (403, unproven));
    assert_eq!(wren.get(CHANGES).await.0, 403);
    // Twice, as with a double click.
    for _ in 0..2 {
        assert_eq!(wren.post(TERMS, agreement()).await.0, 204);
    }
    assert_eq!(wren.get(CHANGES).await.0, 200);
    let kept: Vec<(i64, bool)> =
        sqlx::query_as("SELECT version, agreed_at > 0 FROM agreements WHERE user_id IS NOT NULL")
            .fetch_all(&inn.db)
            .await
            .unwrap();
    assert_eq!(kept, [(1, true)]);
    // It is the person's, so it counts wherever they open their stories.
    assert_eq!(other.post(SHOW, show(vault, 9)).await.0, 204);
    assert_eq!(other.get(CHANGES).await.0, 200);
}

#[tokio::test]
async fn an_account_can_be_deleted_without_agreeing_to_the_terms() {
    let inn = inn(false).await;
    let (mut wren, _) = guest(&inn, "wren@inn.example").await;
    let delete = "/api/auth/account/delete";
    sqlx::query("DELETE FROM agreements")
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(wren.post(delete, json!({})).await.0, 204);
    let (mut ilse, _) = guest(&inn, "ilse@inn.example").await;
    assert_eq!(ilse.post(delete, json!({})).await.0, 204);
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM agreements")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(left, 0);
}
