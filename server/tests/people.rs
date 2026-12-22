//! Invites and the list of users, from the admin's side.

#[allow(dead_code)]
mod common;

use common::{Browser, ORIGIN, inn, set_up_admin, sign_up_body};
use serde_json::{Value, json};

const INVITES: &str = "/admin/api/invites";
const CANCEL: &str = "/admin/api/invites/cancel";
const USERS: &str = "/admin/api/users";
const SIGN_UP: &str = "/api/auth/sign-up";

async fn invite(desk: &mut Browser, note: &str) -> String {
    let (status, made) = desk.post(INVITES, json!({ "note": note })).await;
    assert_eq!(status, 200);
    let link = made["link"].as_str().unwrap();
    let token = link.strip_prefix(&format!("{ORIGIN}/join#"));
    token.expect("the address of the sign-up page").to_owned()
}

fn notes(list: &Value) -> Vec<&str> {
    let list = list.as_array().unwrap();
    list.iter().map(|i| i["note"].as_str().unwrap()).collect()
}

#[tokio::test]
async fn an_admin_invites_someone_who_then_joins() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    assert_eq!(desk.get(USERS).await, (200, json!([])));

    let token = invite(&mut desk, "  For Wren ").await;
    let open = desk.get(INVITES).await.1;
    assert_eq!(notes(&open), ["For Wren"]);
    assert!(!open.to_string().contains(&token), "the link is shown once");

    let mut guest = Browser::new(&inn);
    let body = sign_up_body(&token, "wren@inn.example");
    assert_eq!(guest.post(SIGN_UP, body).await.0, 200);
    assert_eq!(desk.get(INVITES).await.1, json!([]));
    let users = desk.get(USERS).await.1;
    assert_eq!(users[0]["email"], "wren@inn.example");
    let mut fields: Vec<_> = users[0].as_object().unwrap().keys().collect();
    fields.sort();
    assert_eq!(
        fields,
        ["created_at", "email", "id"],
        "nothing more is told"
    );
}

#[tokio::test]
async fn a_cancelled_invite_no_longer_works() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let token = invite(&mut desk, "").await;
    invite(&mut desk, "Ivo").await;
    let open = desk.get(INVITES).await.1;
    let unnamed = open.as_array().unwrap().iter().find(|i| i["note"] == "");
    let id = json!({ "id": unnamed.unwrap()["id"] });
    assert_eq!(desk.post(CANCEL, id.clone()).await.0, 204);
    assert_eq!(desk.post(CANCEL, id).await.0, 404);
    assert_eq!(notes(&desk.get(INVITES).await.1), ["Ivo"]);
    let body = sign_up_body(&token, "wren@inn.example");
    assert_eq!(Browser::new(&inn).post(SIGN_UP, body).await.0, 404);

    sqlx::query("UPDATE invites SET expires_at = 1")
        .execute(&inn.db)
        .await
        .unwrap();
    assert_eq!(desk.get(INVITES).await.1, json!([]), "expired");
    for note in ["a\nb".to_owned(), "x".repeat(61)] {
        let answer = desk.post(INVITES, json!({ "note": note })).await;
        assert_eq!(answer.0, 400);
    }
}

#[tokio::test]
async fn only_admins_get_in() {
    let inn = inn(false).await;
    let mut user = inn_user(&inn).await;
    for path in [INVITES, USERS] {
        assert_eq!(user.get(path).await.0, 401, "{path}");
    }
    for path in [INVITES, CANCEL] {
        assert_eq!(user.post(path, json!({})).await.0, 401, "{path}");
    }
}

/// A signed-in user who tries the admin's addresses from the admin page.
async fn inn_user(inn: &common::Inn) -> Browser {
    let token = innkeeper_server::auth::invites::create(&inn.db, "")
        .await
        .unwrap();
    let mut user = Browser::new(inn);
    let body = sign_up_body(token.expose(), "wren@inn.example");
    assert_eq!(user.post(SIGN_UP, body).await.0, 200);
    let mut desk = Browser::admin(inn);
    desk.cookies = user.cookies;
    desk
}
