//! A request can wait while its session is ended somewhere else. Whoever ended
//! it must be able to rely on that nothing is changed by it afterwards.

#[allow(dead_code)]
mod common;

use std::{path::Path, time::Duration};

use common::{Browser, Inn, blob, inn, key, set_up_admin, sign_up_body};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use uuid::Uuid;

/// Sends a change that has to wait, and meanwhile runs `sql`.
async fn overtaken(
    inn: &Inn,
    browser: &mut Browser,
    path: &str,
    body: Value,
    sql: &'static str,
) -> u16 {
    let mut first = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let ((status, _), ()) = tokio::join!(browser.post(path, body), async {
        // An admin's new password takes a moment to stretch.
        tokio::time::sleep(Duration::from_secs(2)).await;
        sqlx::query(sql).execute(&mut *first).await.unwrap();
        first.commit().await.unwrap();
    });
    status
}

#[tokio::test]
async fn a_user_s_change_does_not_outlive_the_session() {
    for (sql, answer) in [
        ("DELETE FROM sessions", 401),
        ("UPDATE users SET disabled = 1", 401),
        ("UPDATE sessions SET confirmed_at = 0", 403),
        ("DELETE FROM invites", 204),
    ] {
        let inn = inn(false).await;
        let mut browser = Browser::new(&inn);
        let invite = invites::create(&inn.db, "").await.unwrap();
        let body = sign_up_body(invite.expose(), "wren@inn.example");
        let account = browser.post("/api/auth/sign-up", body).await.1;
        let vault: Uuid = account["account"]["vault"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        let change = json!({
            "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(4, 32) },
            "key": key("password", vault, 6),
        });
        let path = "/api/auth/password/change";
        let status = overtaken(&inn, &mut browser, path, change, sql).await;
        assert_eq!(status, answer, "{sql}");
        let salt: Vec<u8> = sqlx::query_scalar("SELECT salt FROM passwords")
            .fetch_one(&inn.db)
            .await
            .unwrap();
        assert_eq!(salt == [8; 16], answer == 204, "{sql}");
    }
}

#[tokio::test]
async fn an_admin_s_change_does_not_outlive_the_session() {
    for (sql, answer) in [
        ("DELETE FROM admin_sessions", 401),
        ("UPDATE admin_sessions SET confirmed_at = 0", 403),
        ("DELETE FROM invites", 204),
    ] {
        let inn = inn(true).await;
        let mut desk = Browser::admin(&inn);
        set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
        let verifier = async || -> Vec<u8> {
            sqlx::query_scalar("SELECT verifier FROM admins")
                .fetch_one(&inn.db)
                .await
                .unwrap()
        };
        let before = verifier().await;
        let change = json!({ "password": "a lantern by the door" });
        let path = "/admin/api/auth/password/change";
        let status = overtaken(&inn, &mut desk, path, change, sql).await;
        assert_eq!(status, answer, "{sql}");
        assert_eq!(verifier().await != before, answer == 204, "{sql}");
    }
}

/// Fails for a route that asks for a fresh proof and then changes something in
/// any other way than the one that looks at the session again.
#[test]
fn every_confirmed_change_looks_again() {
    // These change nothing: a question whose answer brings the change, a test
    // message to the admin who asks, and a restore code that waits to be typed back.
    const ONLY_ASK: [&str; 4] = ["add_start", "test", "start", "new_code"];
    let mut code = String::new();
    common::routes::sources(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut code,
    );
    let mut seen = 0;
    for function in code.split("async fn ").skip(1) {
        let (name, rest) = function.split_once('(').unwrap();
        let (header, body) = rest.split_once("{\n").unwrap();
        let session = ["session", "admin"].into_iter().find(|session| {
            header.contains(&format!("{session}: Confirmed")) && header.contains("State(")
        });
        assert!(
            session.is_some() || !(header.contains("State(") && header.contains("Confirmed")),
            "{name}: call it session or admin"
        );
        let Some(session) = session else { continue };
        seen += 1;
        let body = body.split("\n}\n").next().unwrap();
        // The one that asks for an authenticator's code, not the one for an email.
        let asks = ONLY_ASK.contains(&name) && !header.contains("SetEmail");
        let writes = body.contains(&format!("{session}.write(&state.db)"));
        assert_eq!(writes, !asks, "{name}");
        for other in [
            "db.begin",
            "db.acquire",
            ".execute(&state.db)",
            "execute(db)",
        ] {
            assert!(!body.contains(other), "{name} uses {other}");
        }
    }
    assert!(seen >= 15, "only {seen} found");
}
