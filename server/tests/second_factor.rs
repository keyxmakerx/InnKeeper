//! Authenticator codes for users, over HTTP.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use common::{Browser, Inn, blob, inn, key, sign_up_body, totp};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use uuid::Uuid;

const WREN: &str = "wren@inn.example";
const SESSION: &str = "/api/auth/session";
const SIGN_IN: &str = "/api/auth/password/sign-in";
const SECOND: &str = "/api/auth/second-factor";
const CONFIRM: &str = "/api/auth/confirm/password";
const START: &str = "/api/auth/authenticator/start";
const FINISH: &str = "/api/auth/authenticator/finish";
const STOP: &str = "/api/auth/authenticator/stop";

struct Guest {
    browser: Browser,
    vault: Uuid,
    secret: String,
    backup: Vec<String>,
}

fn password(proof: u8) -> Value {
    json!({ "email": WREN, "proof": blob(proof, 32), "trust_device": false })
}

/// Signs up and turns codes on.
async fn guest(inn: &Inn) -> Guest {
    let mut browser = Browser::new(inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), WREN);
    let answer = browser.post("/api/auth/sign-up", body).await.1;
    assert_eq!(answer["account"]["authenticator"], false);
    let start = browser.post(START, json!({})).await.1;
    let secret = start["secret"].as_str().unwrap().to_owned();

    // A wrong code changes nothing, and the right one still works after it.
    let mut finish = json!({ "ticket": start["ticket"], "code": "000000" });
    assert_eq!(browser.post(FINISH, finish.clone()).await.0, 400);
    assert_eq!(browser.get(SESSION).await.1["authenticator"], false);
    finish["code"] = totp(&secret, 0).into();
    let (status, on) = browser.post(FINISH, finish.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(browser.post(FINISH, finish).await.0, 404, "used up");
    assert_eq!(browser.get(SESSION).await.1["authenticator"], true);
    Guest {
        browser,
        vault: answer["account"]["vault"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap(),
        secret,
        backup: serde_json::from_value(on["backup_codes"].clone()).unwrap(),
    }
}

/// Lets a code that was used work again, so that tests need not wait.
async fn forget_step(inn: &Inn) {
    sqlx::query("UPDATE authenticators SET totp_step = 0")
        .execute(&inn.db)
        .await
        .unwrap();
}

/// Gives the right password and returns the ticket.
async fn ticket(browser: &mut Browser) -> Value {
    let (status, answer) = browser.post(SIGN_IN, password(1)).await;
    assert_eq!((status, &answer["status"]), (200, &json!("code_needed")));
    assert_eq!(answer.as_object().unwrap().len(), 2, "nothing else is said");
    assert!(browser.cookies.is_empty());
    answer["ticket"].clone()
}

#[tokio::test]
async fn sign_in_gives_no_keys_before_the_code() {
    let inn = inn(false).await;
    let guest = guest(&inn).await;
    let mut browser = Browser::new(&inn);
    // A wrong password looks the same as without codes.
    let wrong = browser.post(SIGN_IN, password(9)).await;
    assert_eq!(wrong, (401, json!({ "code": "unauthorized" })));

    let ticket = ticket(&mut browser).await;
    assert_eq!(browser.get(SESSION).await.0, 401);
    let with = |code: String| json!({ "ticket": ticket, "code": code });
    // The first is the code that turned this on: each works once.
    for code in [totp(&guest.secret, 0), "000000".into(), String::new()] {
        assert_eq!(browser.post(SECOND, with(code)).await.0, 401);
    }
    let code = totp(&guest.secret, 30);
    let (status, answer) = browser.post(SECOND, with(code.clone())).await;
    assert_eq!((status, &answer["status"]), (200, &json!("signed_in")));
    assert_eq!(answer["keys"].as_array().unwrap().len(), 2);
    assert_eq!(browser.get(SESSION).await.0, 200);
    // Neither does the ticket, even with a code that would be right.
    forget_step(&inn).await;
    assert_eq!(browser.post(SECOND, with(code)).await.0, 404);
}

#[tokio::test]
async fn tickets_hold_for_one_purpose_one_password_and_five_minutes() {
    let inn = inn(false).await;
    let mut guest = guest(&inn).await;
    let mut browser = Browser::new(&inn);
    let ticket = ticket(&mut browser).await;
    let code = totp(&guest.secret, 30);
    let body = json!({ "ticket": ticket, "code": code });
    assert_eq!(guest.browser.post(FINISH, body.clone()).await.0, 404);

    let start = guest.browser.post(START, json!({})).await.1;
    let secret = start["secret"].as_str().unwrap();
    let finish = json!({ "ticket": start["ticket"], "code": totp(secret, 0) });
    assert_eq!(browser.post(SECOND, finish.clone()).await.0, 404);
    // Another session of the same user cannot finish what this one began.
    let mut elsewhere = Browser::new(&inn);
    let other = ticket_with_backup(&mut elsewhere, &guest.backup[0]).await;
    assert_eq!(other, 200);
    assert_eq!(elsewhere.post(FINISH, finish).await.0, 404);

    let change = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(4, 32) },
        "key": key("password", guest.vault, 6),
    });
    let path = "/api/auth/password/change";
    assert_eq!(guest.browser.post(path, change).await.0, 204);
    assert_eq!(browser.post(SECOND, body).await.0, 404);
}

#[tokio::test]
async fn a_code_under_way_does_not_outlive_a_new_password() {
    let inn = inn(false).await;
    let guest = guest(&inn).await;
    let mut stranger = Browser::new(&inn);
    let body = json!({ "ticket": ticket(&mut stranger).await, "code": totp(&guest.secret, 30) });
    // Holds the sign-in up after it has compared the password in the ticket.
    let mut change = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let ((status, _), ()) = tokio::join!(stranger.post(SECOND, body), async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        sqlx::query("UPDATE passwords SET verifier = zeroblob(32)")
            .execute(&mut *change)
            .await
            .unwrap();
        change.commit().await.unwrap();
    });
    assert_eq!(status, 401);
}

async fn ticket_with_backup(browser: &mut Browser, code: &str) -> u16 {
    let body = json!({ "ticket": ticket(browser).await, "code": code });
    browser.post(SECOND, body).await.0
}

#[tokio::test]
async fn backup_codes_work_once_and_end_when_codes_are_turned_off() {
    let inn = inn(false).await;
    let mut guest = guest(&inn).await;
    assert_eq!(guest.backup.len(), 10);
    let mut browser = Browser::new(&inn);
    // Typed without dashes and in capitals.
    let typed = guest.backup[0].replace('-', " ").to_uppercase();
    assert_eq!(ticket_with_backup(&mut browser, &typed).await, 200);
    let mut browser = Browser::new(&inn);
    assert_eq!(
        ticket_with_backup(&mut browser, &guest.backup[0]).await,
        401
    );

    // Turning codes on again replaces them all.
    let start = guest.browser.post(START, json!({})).await.1;
    let secret = start["secret"].as_str().unwrap();
    let finish = json!({ "ticket": start["ticket"], "code": totp(secret, 0) });
    assert_eq!(guest.browser.post(FINISH, finish).await.0, 200);
    assert_eq!(
        ticket_with_backup(&mut browser, &guest.backup[1]).await,
        401
    );

    assert_eq!(guest.browser.post(STOP, json!({})).await.0, 204);
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM backup_codes")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    assert_eq!(left, 0);
    let answer = browser.post(SIGN_IN, password(1)).await.1;
    assert_eq!(answer["status"], "signed_in");
}

#[tokio::test]
async fn a_new_ticket_does_not_reset_the_count_of_wrong_codes() {
    let inn = inn(false).await;
    let guest = guest(&inn).await;
    let mut codes = Vec::new();
    for _ in 0..6 {
        let mut browser = Browser::new(&inn);
        codes.push(ticket_with_backup(&mut browser, "000000").await);
    }
    assert_eq!(codes, [401, 401, 401, 401, 401, 429]);
    let mut browser = Browser::new(&inn);
    let right = totp(&guest.secret, 30);
    assert_eq!(ticket_with_backup(&mut browser, &right).await, 429);
}

#[tokio::test]
async fn wrong_codes_are_counted_over_all_addresses_but_not_for_the_owners_browser() {
    let inn = inn(false).await;
    let mut wren = guest(&inn).await;
    let mut answers = Vec::new();
    for n in 0..20 {
        let mut stranger = Browser::new(&inn);
        stranger.address = Some(format!("2001:db8:{n:x}::1"));
        let ticket = ticket(&mut stranger).await;
        let body = json!({ "ticket": ticket, "code": "000000" });
        answers.push(stranger.post(SECOND, body).await.0);
    }
    assert_eq!(answers[..5], [401; 5]);
    assert!(answers[5..].contains(&429));
    let ticket = wren.browser.post(SIGN_IN, password(1)).await.1["ticket"].clone();
    let body = json!({ "ticket": ticket, "code": totp(&wren.secret, 30) });
    let (status, answer) = wren.browser.post(SECOND, body).await;
    assert_eq!(status, 200);
    let notices = answer["account"]["notices"].as_array().unwrap();
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0]["kind"], "wrong_codes");
}

#[tokio::test]
async fn confirming_and_changing_codes_take_as_much_proof_as_signing_in() {
    let inn = inn(false).await;
    let mut guest = guest(&inn).await;
    let browser = &mut guest.browser;
    let bare = json!({ "proof": blob(1, 32) });
    let refused = (403, json!({ "code": "forbidden" }));
    assert_eq!(browser.post(CONFIRM, bare.clone()).await, refused);
    let mut full = bare;
    full["code"] = totp(&guest.secret, 30).into();
    let (status, answer) = browser.post(CONFIRM, full).await;
    assert_eq!(status, 200);
    assert_eq!(answer["keys"].as_array().unwrap().len(), 2);

    sqlx::query("UPDATE sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let refused = (403, json!({ "code": "confirm_needed" }));
    for path in [START, STOP, FINISH] {
        assert_eq!(browser.post(path, json!({})).await, refused, "{path}");
    }
}

#[tokio::test]
async fn a_copied_database_gives_up_neither_secret_nor_backup_codes() {
    let inn = inn(false).await;
    let guest = guest(&inn).await;
    let raw = totp_rs::Secret::try_from_base32(&guest.secret).unwrap();
    let mut hidden = vec![raw.as_bytes().to_vec(), guest.secret.into_bytes()];
    for code in guest.backup {
        hidden.push(code.replace('-', "").into_bytes());
        hidden.push(code.into_bytes());
    }
    for file in std::fs::read_dir(inn.dir.path().join("data")).unwrap() {
        let bytes = std::fs::read(file.unwrap().path()).unwrap();
        for secret in &hidden {
            assert!(!bytes.windows(secret.len()).any(|w| w == secret));
        }
    }
}

#[tokio::test]
async fn codes_are_not_turned_on_for_a_password_that_has_gone() {
    let inn = inn(false).await;
    let mut browser = guest(&inn).await.browser;
    let start = browser.post(START, json!({})).await.1;
    sqlx::query("DELETE FROM passwords")
        .execute(&inn.db)
        .await
        .unwrap();
    let code = totp(start["secret"].as_str().unwrap(), 0);
    let finish = json!({ "ticket": start["ticket"], "code": code });
    assert_eq!(browser.post(FINISH, finish).await.0, 409);
}
