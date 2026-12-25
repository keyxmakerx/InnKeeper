//! Invites, sign-up, password sign-in and sessions, over HTTP.

#[allow(dead_code)]
mod common;

use std::{fs, time::Duration};

use common::{Browser, Inn, blob, inn, key, sign_up_body};
use innkeeper_server::auth::{invites, purge};
use serde_json::{Value, json};
use uuid::Uuid;

const WREN: &str = "wren@inn.example";
const SESSION: &str = "/api/auth/session";
const SIGN_IN: &str = "/api/auth/password/sign-in";
const SIGN_UP: &str = "/api/auth/sign-up";

async fn invite(inn: &Inn) -> String {
    invites::create(&inn.db, "").await.unwrap().into_inner()
}

/// Signs up and returns the browser and its account.
async fn guest(inn: &Inn, email: &str) -> (Browser, Value) {
    let mut browser = Browser::new(inn);
    let body = sign_up_body(&invite(inn).await, email);
    let (status, account) = browser.post(SIGN_UP, body).await;
    assert_eq!(status, 200);
    (browser, account["account"].clone())
}

fn password(email: &str, proof: u8) -> Value {
    json!({ "email": email, "proof": blob(proof, 32), "trust_device": false })
}

fn vault(account: &Value) -> Uuid {
    account["vault"].as_str().unwrap().parse().unwrap()
}

/// Moves every session's times into the past.
async fn age_sessions(inn: &Inn, column: &'static str, seconds: i64) {
    let sql = match column {
        "last_seen_at" => "UPDATE sessions SET last_seen_at = last_seen_at - ?",
        "created_at" => "UPDATE sessions SET created_at = created_at - ?",
        "confirmed_at" => "UPDATE sessions SET confirmed_at = confirmed_at - ?",
        _ => unreachable!(),
    };
    sqlx::query(sql)
        .bind(seconds)
        .execute(&inn.db)
        .await
        .unwrap();
}

#[tokio::test]
async fn sign_up_sign_out_and_sign_in_return_the_same_keys() {
    let inn = inn(false).await;
    let mut browser = Browser::new(&inn);
    let body = sign_up_body(&invite(&inn).await, "Wren@Inn.Example");
    let (status, account) = browser.post(SIGN_UP, body.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(account["account"]["email"], WREN);
    let sorted = |keys: &Value| {
        let mut keys: Vec<_> = keys
            .as_array()
            .unwrap()
            .iter()
            .map(Value::to_string)
            .collect();
        keys.sort();
        keys
    };
    assert_eq!(sorted(&account["keys"]), sorted(&body["keys"]));
    assert_eq!(
        browser.get(SESSION).await,
        (200, account["account"].clone())
    );

    let copy = browser.clone();
    assert_eq!(browser.post("/api/auth/sign-out", Value::Null).await.0, 204);
    // The session is gone on the server, not only in the browser.
    assert_eq!(copy.clone().get(SESSION).await.0, 401);

    assert_eq!(browser.post(SIGN_IN, password(WREN, 9)).await.0, 401);
    assert_eq!(browser.get(SESSION).await.0, 401);
    let (status, again) = browser.post(SIGN_IN, password(WREN, 1)).await;
    assert_eq!((status, again), (200, account));
}

#[tokio::test]
async fn invites_work_once_and_only_when_sign_up_succeeds() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    let token = invite(&inn).await;
    let mut browser = Browser::new(&inn);
    let mut try_with = async |change: fn(&mut Value)| {
        let mut body = sign_up_body(&token, "ilse@inn.example");
        change(&mut body);
        browser.post(SIGN_UP, body).await.0
    };
    // None of these may use up the invite.
    assert_eq!(try_with(|b| b["email"] = WREN.into()).await, 409);
    // Both boxes, for the terms as they are now.
    assert_eq!(
        try_with(|b| b["agreement"]["adult"] = false.into()).await,
        403
    );
    assert_eq!(try_with(|b| b["agreement"]["terms"] = 0.into()).await, 403);
    assert_eq!(try_with(|b| b["agreement"] = Value::Null).await, 400);
    assert_eq!(
        try_with(|b| b["keys"][1]["kind"] = "password".into()).await,
        400
    );
    assert_eq!(
        try_with(|b| b["keys"][1]["vault"] = json!(Uuid::new_v4())).await,
        400
    );
    assert_eq!(
        try_with(|b| b["keys"][1]["blob"] = blob(1, 513).into()).await,
        413
    );
    assert_eq!(try_with(|b| b["password"]["kdf"] = 0.into()).await, 400);
    assert_eq!(
        try_with(|b| b["password"]["proof"] = blob(1, 31).into()).await,
        400
    );

    let check = json!({ "invite": token });
    let mut other = Browser::new(&inn);
    assert_eq!(other.post("/api/auth/invite", check.clone()).await.0, 200);
    assert_eq!(try_with(|_| ()).await, 200);
    assert_eq!(other.post("/api/auth/invite", check).await.0, 404);
    assert_eq!(
        try_with(|b| b["email"] = "third@inn.example".into()).await,
        404
    );

    let old = invite(&inn).await;
    sqlx::query("UPDATE invites SET expires_at = 1")
        .execute(&inn.db)
        .await
        .unwrap();
    let body = sign_up_body(&old, "third@inn.example");
    assert_eq!(other.post(SIGN_UP, body).await.0, 404);
}

#[tokio::test]
async fn unknown_emails_look_like_known_ones() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    let mut browser = Browser::new(&inn);
    let mut hint = async |email: &str| {
        let body = json!({ "email": email });
        let (status, hint) = browser.post("/api/auth/password/hint", body).await;
        assert_eq!((status, hint["kdf"].clone()), (200, json!(1)));
        hint["salt"].as_str().unwrap().to_owned()
    };
    assert_eq!(hint(WREN).await, blob(7, 16));
    let made_up = hint("nobody@inn.example").await;
    assert_eq!(made_up.len(), blob(7, 16).len());
    assert_eq!(hint("Nobody@inn.example").await, made_up);
    assert_ne!(hint("someone@inn.example").await, made_up);

    // The same answers in the same order, including when to slow down.
    let mut answers = Vec::new();
    for email in [WREN, "nobody@inn.example"] {
        let mut browser = Browser::new(&inn);
        let mut seen = Vec::new();
        for _ in 0..7 {
            seen.push(browser.post(SIGN_IN, password(email, 9)).await);
        }
        assert!(browser.last_headers.contains_key("retry-after"));
        answers.push(seen);
    }
    assert_eq!(answers[0], answers[1]);
    let codes: Vec<_> = answers[0].iter().map(|answer| answer.0).collect();
    assert_eq!(codes, [401, 401, 401, 401, 401, 429, 429]);
}

#[tokio::test]
async fn an_attack_does_not_hold_up_a_browser_that_signed_in_before() {
    let inn = inn(false).await;
    let (mut own, _) = guest(&inn, WREN).await;
    let (mut other, _) = guest(&inn, "ilse@inn.example").await;
    own.post("/api/auth/sign-out", Value::Null).await;
    let mut stranger = Browser::new(&inn);
    for _ in 0..6 {
        stranger.post(SIGN_IN, password(WREN, 9)).await;
    }
    assert_eq!(stranger.post(SIGN_IN, password(WREN, 1)).await.0, 429);
    // Having signed in to a different account earns nothing here.
    assert_eq!(other.post(SIGN_IN, password(WREN, 1)).await.0, 429);
    assert_eq!(own.post(SIGN_IN, password(WREN, 1)).await.0, 200);
}

#[tokio::test]
async fn sessions_end_when_idle_or_old_and_trusted_ones_last_longer() {
    const DAY: i64 = 24 * 60 * 60;
    for (trusted, column, alive, ended) in [
        (false, "last_seen_at", DAY / 2 - 60, DAY / 2),
        (false, "created_at", 7 * DAY - 60, 7 * DAY),
        (true, "last_seen_at", 30 * DAY - 60, 30 * DAY),
        (true, "created_at", 180 * DAY - 60, 180 * DAY),
    ] {
        for (age, expected) in [(alive, 200), (ended, 401)] {
            let inn = inn(false).await;
            let mut browser = Browser::new(&inn);
            let mut body = sign_up_body(&invite(&inn).await, WREN);
            body["trust_device"] = trusted.into();
            assert_eq!(browser.post(SIGN_UP, body).await.0, 200);
            age_sessions(&inn, column, age).await;
            let status = browser.get(SESSION).await.0;
            assert_eq!(status, expected, "{trusted} {column} {age}");
        }
    }
}

#[tokio::test]
async fn a_disabled_user_is_out_at_once() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    sqlx::query("UPDATE users SET disabled = 1")
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(browser.get(SESSION).await.0, 401);
    assert_eq!(browser.post(SIGN_IN, password(WREN, 1)).await.0, 403);
    assert_eq!(browser.post(SIGN_IN, password(WREN, 9)).await.0, 401);
}

#[tokio::test]
async fn cookies_are_out_of_reach_of_scripts_and_other_sites() {
    let inn = inn(false).await;
    let (browser, _) = guest(&inn, WREN).await;
    let cookies: Vec<_> = browser
        .last_headers
        .get_all("set-cookie")
        .iter()
        .map(|value| value.to_str().unwrap())
        .collect();
    assert_eq!(cookies.len(), 2);
    for cookie in &cookies {
        for rule in ["; HttpOnly", "; Secure", "; SameSite=Strict"] {
            assert!(cookie.contains(rule), "{rule}");
        }
    }
    let session = cookies.iter().find(|c| c.starts_with("__Host-innkeeper="));
    let session = session.unwrap();
    assert!(session.contains("; Path=/;"));
    assert!(!session.contains("Max-Age"), "an untrusted device forgets");
}

#[tokio::test]
async fn the_session_copy_belongs_to_one_session() {
    let inn = inn(false).await;
    let (mut first, account) = guest(&inn, WREN).await;
    let mut second = Browser::new(&inn);
    second.post(SIGN_IN, password(WREN, 1)).await;

    let copy = json!({ "vault": vault(&account), "blob": blob(5, 95) });
    let save = json!({ "key": copy });
    assert_eq!(first.put("/api/auth/session/key", save).await.0, 204);
    assert_eq!(first.get(SESSION).await.1["session_key"], copy);
    assert_eq!(second.get(SESSION).await.1["session_key"], Value::Null);
    let none = json!({ "key": null });
    assert_eq!(first.put("/api/auth/session/key", none).await.0, 204);
    assert_eq!(first.get(SESSION).await.1["session_key"], Value::Null);
}

#[tokio::test]
async fn changing_the_password_needs_a_recent_proof_and_ends_other_sessions() {
    let inn = inn(false).await;
    let (mut browser, account) = guest(&inn, WREN).await;
    let mut other = Browser::new(&inn);
    other.post(SIGN_IN, password(WREN, 1)).await;

    let change = |vault| {
        json!({
            "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(4, 32) },
            "key": key("password", vault, 6),
        })
    };
    let path = "/api/auth/password/change";
    let good = change(vault(&account));
    age_sessions(&inn, "confirmed_at", 10 * 60).await;
    let refused = (403, json!({ "code": "confirm_needed" }));
    assert_eq!(browser.post(path, good.clone()).await, refused);
    let recovery = json!({ "key": key("recovery", vault(&account), 6) });
    let recovery_path = "/api/auth/recovery/change";
    assert_eq!(browser.post(recovery_path, recovery.clone()).await, refused);

    let confirm = "/api/auth/confirm/password";
    let proof = |fill| json!({ "proof": blob(fill, 32) });
    assert_eq!(browser.post(confirm, proof(9)).await.0, 403);
    assert_eq!(browser.post(path, good.clone()).await, refused);
    let (status, confirmed) = browser.post(confirm, proof(1)).await;
    assert_eq!(status, 200);
    assert_eq!(confirmed["keys"].as_array().unwrap().len(), 2);

    // A key for some other vault would leave the password unable to unlock, and
    // the whole change must then be undone.
    assert_eq!(browser.post(path, change(Uuid::new_v4())).await.0, 400);
    assert_eq!(other.get(SESSION).await.0, 200);
    let mut fresh = Browser::new(&inn);
    assert_eq!(fresh.post(SIGN_IN, password(WREN, 1)).await.0, 200);

    assert_eq!(browser.post(path, good.clone()).await.0, 204);
    assert_eq!(other.get(SESSION).await.0, 401);
    // A stolen session cookie must not hand over what guessing needs.
    let now = browser.get(SESSION).await;
    assert_eq!(now.0, 200);
    assert!(!now.1.to_string().contains(&blob(6, 95)));
    let now = browser.post(confirm, proof(4)).await.1;
    let keys = now["keys"].as_array().unwrap();
    assert_eq!(keys.len(), 2);
    assert!(keys.contains(&good["key"]));
    assert_eq!(fresh.post(SIGN_IN, password(WREN, 1)).await.0, 401);
    assert_eq!(fresh.post(SIGN_IN, password(WREN, 4)).await.0, 200);

    assert_eq!(browser.post(recovery_path, recovery.clone()).await.0, 204);
    let keys = browser.post(confirm, proof(4)).await.1["keys"].clone();
    let keys = keys.as_array().unwrap();
    assert_eq!(keys.len(), 2);
    assert!(keys.contains(&recovery["key"]));
}

#[tokio::test]
async fn users_see_and_end_only_their_own_sessions() {
    let inn = inn(false).await;
    let (mut wren, _) = guest(&inn, WREN).await;
    let (mut ilse, _) = guest(&inn, "ilse@inn.example").await;
    let mut phone = Browser::new(&inn);
    phone.post(SIGN_IN, password(WREN, 1)).await;

    let sessions = wren.get("/api/auth/sessions").await.1;
    let sessions = sessions.as_array().unwrap();
    assert_eq!(sessions.len(), 2);
    let phone_session = sessions.iter().find(|s| s["current"] == false).unwrap();
    let end = json!({ "id": phone_session["id"] });
    let path = "/api/auth/sessions/end";
    assert_eq!(ilse.post(path, end.clone()).await.0, 404);
    assert_eq!(phone.get(SESSION).await.0, 200);
    assert_eq!(wren.post(path, end).await.0, 204);
    assert_eq!(phone.get(SESSION).await.0, 401);

    phone.post(SIGN_IN, password(WREN, 1)).await;
    let others = "/api/auth/sessions/end-others";
    assert_eq!(wren.post(others, Value::Null).await.0, 204);
    assert_eq!(phone.get(SESSION).await.0, 401);
    assert_eq!(wren.get(SESSION).await.0, 200);
    assert_eq!(ilse.get(SESSION).await.0, 200);
}

#[tokio::test]
async fn private_routes_refuse_strangers() {
    let inn = inn(false).await;
    let mut stranger = Browser::new(&inn);
    for path in [SESSION, "/api/auth/sessions"] {
        assert_eq!(stranger.get(path).await.0, 401, "{path}");
    }
    let nothing = json!({ "key": null });
    assert_eq!(stranger.put("/api/auth/session/key", nothing).await.0, 401);
    for path in [
        "/api/auth/password/change",
        "/api/auth/confirm/password",
        "/api/auth/recovery/change",
        "/api/auth/sessions/end",
        "/api/auth/sessions/end-others",
    ] {
        assert_eq!(stranger.post(path, json!({})).await.0, 401, "{path}");
    }
}

/// Someone who copies the database must not be able to sign in with it.
#[tokio::test]
async fn the_database_holds_no_token_and_no_sign_in_half() {
    let inn = inn(false).await;
    let token = invite(&inn).await;
    let unused = invite(&inn).await;
    let mut browser = Browser::new(&inn);
    browser.post(SIGN_UP, sign_up_body(&token, WREN)).await;

    use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD as URL};
    let mut secrets = vec![[1; 32].to_vec()];
    for text in [&unused, &browser.cookies["__Host-innkeeper"]] {
        secrets.push(text.as_bytes().to_vec());
        secrets.push(URL.decode(text).unwrap());
    }
    for file in fs::read_dir(inn.dir.path().join("data")).unwrap() {
        let bytes = fs::read(file.unwrap().path()).unwrap();
        for secret in &secrets {
            assert!(!bytes.windows(secret.len()).any(|w| w == secret));
        }
    }
}

#[tokio::test]
async fn junk_sign_ins_do_not_shut_out_everyone_else() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    let junk = async |address: Option<String>, n: usize| {
        let mut stranger = Browser::new(&inn);
        stranger.address = address;
        let email = format!("junk{n}@inn.example");
        stranger.post(SIGN_IN, password(&email, 9)).await.0
    };
    // One address runs out of attempts, whichever accounts it tries.
    let noisy = Some("203.0.113.1".to_owned());
    for n in 0..30 {
        assert_eq!(junk(noisy.clone(), n).await, 401);
    }
    assert_eq!(junk(noisy, 30).await, 429);
    // Many addresses fill the server-wide count. A new browser still gets in.
    for n in 31..302 {
        junk(Some(format!("198.51.{}.{}", n / 250, n % 250)), n).await;
    }
    for address in [Some("192.0.2.1".to_owned()), None] {
        let mut fresh = Browser::new(&inn);
        fresh.address = address;
        assert_eq!(fresh.post(SIGN_IN, password(WREN, 1)).await.0, 200);
    }
}

#[tokio::test]
async fn guesses_from_one_address_do_not_slow_the_owner_at_another() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    let mut attacker = Browser::new(&inn);
    attacker.address = Some("203.0.113.1".into());
    for _ in 0..6 {
        attacker.post(SIGN_IN, password(WREN, 9)).await;
    }
    assert_eq!(attacker.post(SIGN_IN, password(WREN, 1)).await.0, 429);
    let mut owner = Browser::new(&inn);
    owner.address = Some("203.0.113.2".into());
    assert_eq!(owner.post(SIGN_IN, password(WREN, 1)).await.0, 200);
}

#[tokio::test]
async fn guesses_at_one_account_from_many_addresses_are_slowed() {
    let inn = inn(false).await;
    let (mut known, _) = guest(&inn, WREN).await;
    let mut answers = Vec::new();
    for n in 0..100 {
        let mut stranger = Browser::new(&inn);
        stranger.address = Some(format!("2001:db8:{n:x}::1"));
        answers.push(stranger.post(SIGN_IN, password(WREN, 9)).await.0);
    }
    assert_eq!(answers[..50], [401; 50]);
    assert!(answers[50..].contains(&429));
    known.address = Some("203.0.113.2".into());
    assert_eq!(known.post(SIGN_IN, password(WREN, 1)).await.0, 200);
}

#[tokio::test]
async fn an_open_tab_that_only_syncs_still_runs_out() {
    let inn = inn(false).await;
    let (mut browser, _) = guest(&inn, WREN).await;
    const ELEVEN_HOURS: i64 = 11 * 60 * 60;
    for (background, afterwards) in [(false, 200), (true, 401)] {
        browser.background = background;
        age_sessions(&inn, "last_seen_at", ELEVEN_HOURS).await;
        assert_eq!(browser.get(SESSION).await.0, 200);
        age_sessions(&inn, "last_seen_at", 2 * 60 * 60).await;
        assert_eq!(browser.get(SESSION).await.0, afterwards);
    }
}

#[tokio::test]
async fn an_invite_cannot_be_used_to_look_for_accounts() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    let token = invite(&inn).await;
    let mut browser = Browser::new(&inn);
    let mut codes = Vec::new();
    for _ in 0..6 {
        codes.push(browser.post(SIGN_UP, sign_up_body(&token, WREN)).await.0);
    }
    assert_eq!(codes, [409, 409, 409, 409, 409, 404]);
}

#[tokio::test]
async fn an_invite_keeps_its_limit_when_asked_all_at_once() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    let token = invite(&inn).await;
    let attempts: Vec<_> = (0..60)
        .map(|_| {
            let mut browser = Browser::new(&inn);
            let body = sign_up_body(&token, WREN);
            tokio::spawn(async move { browser.post(SIGN_UP, body).await.0 })
        })
        .collect();
    let mut conflicts = 0;
    for attempt in attempts {
        match attempt.await.unwrap() {
            409 => conflicts += 1,
            other => assert_eq!(other, 404),
        }
    }
    assert_eq!(conflicts, 5);
}

#[tokio::test]
async fn cleaning_up_removes_what_has_run_out_and_nothing_else() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    invite(&inn).await;
    let count = async || -> (i64, i64) {
        sqlx::query_as("SELECT (SELECT COUNT(*) FROM sessions), (SELECT COUNT(*) FROM invites)")
            .fetch_one(&inn.db)
            .await
            .unwrap()
    };
    purge(&inn.db).await.unwrap();
    assert_eq!(count().await, (1, 1));
    age_sessions(&inn, "last_seen_at", 12 * 60 * 60).await;
    sqlx::query("UPDATE invites SET expires_at = 1")
        .execute(&inn.db)
        .await
        .unwrap();
    purge(&inn.db).await.unwrap();
    assert_eq!(count().await, (0, 0));
}

#[tokio::test]
async fn a_sign_in_under_way_does_not_outlive_a_new_password() {
    let inn = inn(false).await;
    guest(&inn, WREN).await;
    // Holds the sign-in up between checking the password and starting a session.
    let mut change = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let mut stranger = Browser::new(&inn);
    let ((status, _), ()) = tokio::join!(stranger.post(SIGN_IN, password(WREN, 1)), async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        sqlx::query("UPDATE passwords SET verifier = zeroblob(32)")
            .execute(&mut *change)
            .await
            .unwrap();
        change.commit().await.unwrap();
    });
    assert_eq!(status, 401);
}
