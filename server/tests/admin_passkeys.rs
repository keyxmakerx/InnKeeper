//! Passkeys for `/admin` over HTTP, with a passkey in software.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use common::{Browser, Inn, inn, passkey::SoftPasskey, set_up_admin, sign_up_body};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};

const KEEPER: &str = "keeper@desk.example";
const DESK: &str = "/admin/api/auth";
const APP: &str = "/api/auth";

async fn admin(inn: &Inn, email: &str) -> Browser {
    let mut desk = Browser::admin(inn);
    assert_eq!(set_up_admin(inn, &mut desk, email).await.0, 200);
    desk
}

/// Adds a passkey below `base` and returns its id.
async fn add(browser: &mut Browser, base: &str, passkey: &mut SoftPasskey) -> Value {
    let (status, start) = browser
        .post(&format!("{base}/passkeys/add/start"), json!({}))
        .await;
    assert_eq!(status, 200);
    let credential = passkey.create(&start["options"]);
    let body = json!({ "ticket": start["ticket"], "credential": credential });
    let (status, added) = browser
        .post(&format!("{base}/passkeys/add/finish"), body)
        .await;
    assert_eq!(status, 200);
    added["id"].clone()
}

/// Asks for a passkey at `path` and answers with this one.
async fn answer(browser: &mut Browser, path: &str, passkey: &SoftPasskey) -> Value {
    let (status, start) = browser.post(&format!("{path}/start"), json!({})).await;
    assert_eq!(status, 200);
    let options = &start["options"]["publicKey"];
    assert_eq!(options["userVerification"], "required");
    json!({
        "ticket": start["ticket"], "credential": passkey.get(&start["options"]),
        "trust_device": true,
    })
}

#[tokio::test]
async fn a_passkey_signs_an_admin_in_and_confirms() {
    let inn = inn(true).await;
    let mut desk = admin(&inn, KEEPER).await;
    let mut passkey = SoftPasskey::admin(1);
    let id = add(&mut desk, DESK, &mut passkey).await;

    let mut fresh = Browser::admin(&inn);
    let sign_in = format!("{DESK}/passkey/sign-in");
    let body = answer(&mut fresh, &sign_in, &passkey).await;
    let (status, account) = fresh.post(&sign_in, body.clone()).await;
    assert_eq!((status, &account["email"]), (200, &json!(KEEPER)));
    // Whoever added it, the admin hears of it.
    assert_eq!(account["notices"][0]["kind"], "passkey_added");
    assert_eq!(fresh.get(&format!("{DESK}/session")).await.0, 200);
    // The same answer does not work a second time.
    assert_eq!(fresh.post(&sign_in, body).await.0, 404);

    sqlx::query("UPDATE admin_sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let needed = (403, json!({ "code": "confirm_needed" }));
    for path in ["add/start", "add/finish", "remove"] {
        let path = format!("{DESK}/passkeys/{path}");
        assert_eq!(desk.post(&path, json!({})).await, needed, "{path}");
    }
    let confirm = format!("{DESK}/confirm/passkey");
    let body = answer(&mut desk, &confirm, &passkey).await;
    // The question was put to this session and to no other.
    assert_eq!(fresh.post(&confirm, body.clone()).await.0, 404);
    assert_eq!(desk.post(&confirm, body).await.0, 204);

    let list = desk.get(&format!("{DESK}/passkeys")).await.1;
    assert_eq!((list.as_array().unwrap().len(), &list[0]["id"]), (1, &id));
    assert!(list[0]["last_used_at"].is_number());
    let remove = format!("{DESK}/passkeys/remove");
    assert_eq!(desk.post(&remove, json!({ "id": id })).await.0, 204);
    assert_eq!(fresh.get(&format!("{DESK}/session")).await.0, 401);
    assert_eq!(desk.get(&format!("{DESK}/session")).await.0, 200);
    let body = answer(&mut fresh, &sign_in, &passkey).await;
    assert_eq!(fresh.post(&sign_in, body).await.0, 401);
}

#[tokio::test]
async fn a_sign_in_under_way_does_not_outlive_its_passkey() {
    let inn = inn(true).await;
    let mut desk = admin(&inn, KEEPER).await;
    let mut passkey = SoftPasskey::admin(1);
    add(&mut desk, DESK, &mut passkey).await;
    let mut thief = Browser::admin(&inn);
    let sign_in = format!("{DESK}/passkey/sign-in");
    let body = answer(&mut thief, &sign_in, &passkey).await;
    // Holds the sign-in up after it has found the passkey.
    let mut removal = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let ((status, _), ()) = tokio::join!(thief.post(&sign_in, body), async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        sqlx::query("DELETE FROM admin_passkeys")
            .execute(&mut *removal)
            .await
            .unwrap();
        removal.commit().await.unwrap();
    });
    assert_eq!(status, 401);
}

#[tokio::test]
async fn wrong_answers_are_refused() {
    let inn = inn(true).await;
    let mut desk = admin(&inn, KEEPER).await;
    let mut passkey = SoftPasskey::admin(1);
    let id = add(&mut desk, DESK, &mut passkey).await;
    let mut fresh = Browser::admin(&inn);
    let sign_in = format!("{DESK}/passkey/sign-in");

    // Nobody checked who is holding the device.
    passkey.verifies = false;
    let body = answer(&mut fresh, &sign_in, &passkey).await;
    assert_eq!(fresh.post(&sign_in, body).await.0, 401);
    passkey.verifies = true;

    // Another admin's passkey neither confirms nor can be removed here.
    let mut other = admin(&inn, "second@desk.example").await;
    let confirm = format!("{DESK}/confirm/passkey");
    let body = answer(&mut other, &confirm, &passkey).await;
    assert_eq!(other.post(&confirm, body).await.0, 403);
    let remove = format!("{DESK}/passkeys/remove");
    assert_eq!(other.post(&remove, json!({ "id": id })).await.0, 404);
    let list = other.get(&format!("{DESK}/passkeys")).await;
    assert_eq!(list, (200, json!([])));
}

/// The app and `/admin` may share a host, and then a browser offers both kinds
/// of passkey on both pages.
#[tokio::test]
async fn neither_kind_of_passkey_opens_the_other_side() {
    let inn = inn(false).await;
    let mut desk = admin(&inn, KEEPER).await;
    let mut keeper = SoftPasskey::admin(1);
    add(&mut desk, DESK, &mut keeper).await;
    let mut guest = Browser::new(&inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), "wren@inn.example");
    assert_eq!(guest.post("/api/auth/sign-up", body).await.0, 200);
    let mut wren = SoftPasskey::new(2);
    add(&mut guest, APP, &mut wren).await;

    // Each passkey answers as if it had been made for the other side.
    let mut as_admin = SoftPasskey::admin(2);
    as_admin.user = wren.user;
    let mut as_guest = SoftPasskey::new(1);
    as_guest.user = keeper.user;
    let desk_in = format!("{DESK}/passkey/sign-in");
    let app_in = format!("{APP}/passkey/sign-in");
    let body = answer(&mut desk, &desk_in, &as_admin).await;
    assert_eq!(desk.post(&desk_in, body).await.0, 401);
    let body = answer(&mut guest, &app_in, &as_guest).await;
    assert_eq!(guest.post(&app_in, body).await.0, 401);

    // A ticket from one side is worth nothing on the other.
    let body = answer(&mut guest, &app_in, &wren).await;
    assert_eq!(desk.post(&desk_in, body).await.0, 404);
    let body = answer(&mut desk, &desk_in, &keeper).await;
    assert_eq!(guest.post(&app_in, body).await.0, 404);
}
