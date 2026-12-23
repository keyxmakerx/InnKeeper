//! Invites and the list of users, from the admin's side.

#[allow(dead_code)]
mod common;

use base64::{Engine, prelude::BASE64_STANDARD};
use common::{Browser, Inn, ORIGIN, blob, inn, sealed_in, set_up_admin, sign_up_body, totp};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;
use uuid::Uuid;

const INVITES: &str = "/admin/api/invites";
const CANCEL: &str = "/admin/api/invites/cancel";
const USERS: &str = "/admin/api/users";
const SWITCH: &str = "/admin/api/users/switch";
const REMOVE: &str = "/admin/api/users/remove";
const REMOVE_CODES: &str = "/admin/api/users/remove-codes";
const RESET_LINK: &str = "/admin/api/users/reset-link";
const SIGN_UP: &str = "/api/auth/sign-up";
const SIGN_IN: &str = "/api/auth/password/sign-in";
const SESSION: &str = "/api/auth/session";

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
        [
            "authenticator",
            "created_at",
            "email",
            "id",
            "off",
            "shared_bytes",
            "shared_stories",
            "stopped_publishing",
            "stopped_sharing",
            "visitor"
        ],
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

/// Signs somebody up and returns their browser and their id.
async fn guest(inn: &Inn, desk: &mut Browser, email: &str) -> (Browser, Value) {
    let token = invite(desk, "").await;
    let mut browser = Browser::new(inn);
    let answer = browser.post(SIGN_UP, sign_up_body(&token, email)).await.1;
    (browser, answer["account"]["user"].clone())
}

fn password(email: &str) -> Value {
    json!({ "email": email, "proof": blob(1, 32), "trust_device": false })
}

#[tokio::test]
async fn an_admin_switches_an_account_off_and_on() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let (mut wren, id) = guest(&inn, &mut desk, "wren@inn.example").await;
    let (mut ilse, _) = guest(&inn, &mut desk, "ilse@inn.example").await;
    let switch = |off| json!({ "id": id, "off": off });
    let link = "INSERT INTO email_links SELECT randomblob(32), id, 'confirm', email, id, 1, 9
                FROM users WHERE email = 'wren@inn.example'";
    sqlx::query(link).execute(&inn.db).await.unwrap();
    for _ in 0..2 {
        assert_eq!(desk.post(SWITCH, switch(true)).await.0, 204);
    }
    assert_eq!(wren.get(SESSION).await.0, 401);
    assert_eq!(ilse.get(SESSION).await.0, 200);
    let refused = wren.post(SIGN_IN, password("wren@inn.example")).await;
    assert_eq!(refused, (403, json!({ "code": "forbidden" })));
    let users = desk.get(USERS).await.1;
    let users = users.as_array().unwrap();
    assert_eq!(users.iter().filter(|u| u["off"] == true).count(), 1);

    assert_eq!(desk.post(SWITCH, switch(false)).await.0, 204);
    let live = "SELECT count(*) FROM email_links WHERE expires_at > 0";
    let live: i64 = sqlx::query_scalar(live).fetch_one(&inn.db).await.unwrap();
    assert_eq!(live, 0, "links that were on their way are void");
    assert_eq!(wren.get(SESSION).await.0, 401, "old sessions stay ended");
    let answer = wren.post(SIGN_IN, password("wren@inn.example")).await.1;
    // Everything is still there, and the person learns of it, once.
    assert_eq!(answer["keys"].as_array().unwrap().len(), 2);
    let notices = answer["account"]["notices"].as_array().unwrap();
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0]["kind"], "switched_off_by_admin");
}

#[tokio::test]
async fn an_admin_removes_an_account_with_all_it_holds() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let (mut wren, id) = guest(&inn, &mut desk, "wren@inn.example").await;
    guest(&inn, &mut desk, "ilse@inn.example").await;
    let vault = wren.get(SESSION).await.1["vault"].as_str().unwrap().parse();
    let write = json!({ "writes": [{
        "id": Uuid::new_v4(), "collection": "chat", "parent": null, "base_version": 0,
        "blob": BASE64_STANDARD.encode(sealed_in(vault.unwrap(), 256, 1)),
    }]});
    assert_eq!(wren.post("/api/records/batch", write).await.0, 204);
    let gone = json!({ "id": id });
    assert_eq!(desk.post(REMOVE, gone.clone()).await.0, 204);
    assert_eq!(desk.post(REMOVE, gone).await.0, 404);
    assert_eq!(wren.get(SESSION).await.0, 401);
    let refused = wren.post(SIGN_IN, password("wren@inn.example")).await.0;
    assert_eq!(refused, 401, "as for any unknown address");
    // Every table that names a user, now and in later versions.
    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT m.name FROM sqlite_master AS m JOIN pragma_table_info(m.name) AS c
         WHERE m.type = 'table' AND c.name = 'user_id'",
    )
    .fetch_all(&inn.db)
    .await
    .unwrap();
    assert!(tables.len() > 8);
    let user: Uuid = serde_json::from_value(id).unwrap();
    for table in tables {
        let sql = format!("SELECT COUNT(*) FROM {table} WHERE user_id = ?");
        let left: i64 = sqlx::query_scalar(AssertSqlSafe(sql))
            .bind(user)
            .fetch_one(&inn.db)
            .await
            .unwrap();
        assert_eq!(left, 0, "{table}");
    }
    assert_eq!(desk.get(USERS).await.1.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn an_admin_takes_away_lost_codes_but_not_the_password() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let (mut wren, id) = guest(&inn, &mut desk, "wren@inn.example").await;
    let remove = json!({ "id": id });
    assert_eq!(desk.post(REMOVE_CODES, remove.clone()).await.0, 404);
    let path = "/api/auth/authenticator";
    let start = wren.post(&format!("{path}/start"), json!({})).await.1;
    let code = totp(start["secret"].as_str().unwrap(), 0);
    let finish = json!({ "ticket": start["ticket"], "code": code });
    assert_eq!(wren.post(&format!("{path}/finish"), finish).await.0, 200);
    assert_eq!(desk.get(USERS).await.1[0]["authenticator"], true);

    assert_eq!(desk.post(REMOVE_CODES, remove).await.0, 204);
    let mut wrong = password("wren@inn.example");
    wrong["proof"] = blob(9, 32).into();
    assert_eq!(wren.post(SIGN_IN, wrong).await.0, 401);
    let answer = wren.post(SIGN_IN, password("wren@inn.example")).await.1;
    assert_eq!(answer["status"], "signed_in");
    let notice = &answer["account"]["notices"][0]["kind"];
    assert_eq!(notice, "authenticator_removed_by_admin");
}

#[tokio::test]
async fn changes_to_accounts_need_a_fresh_proof() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    sqlx::query("UPDATE admin_sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let needed = (403, json!({ "code": "confirm_needed" }));
    for path in [SWITCH, REMOVE, REMOVE_CODES, RESET_LINK] {
        assert_eq!(desk.post(path, json!({})).await, needed, "{path}");
        assert_eq!(Browser::admin(&inn).post(path, json!({})).await.0, 401);
    }
}

#[tokio::test]
async fn the_other_admins_hear_of_a_link_for_a_new_password() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let mut other = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    set_up_admin(&inn, &mut other, "second@desk.example").await;
    let token = invite(&mut desk, "").await;
    let body = sign_up_body(&token, "wren@inn.example");
    assert_eq!(Browser::new(&inn).post(SIGN_UP, body).await.0, 200);
    let user = desk.get(USERS).await.1[0]["id"].clone();
    let nobody = json!({ "id": Uuid::new_v4() });
    assert_eq!(desk.post(RESET_LINK, nobody).await.0, 404);
    let told = async |desk: &mut Browser| {
        let account = desk.get("/admin/api/auth/session").await.1;
        account["notices"]
            .to_string()
            .matches("reset_link_made")
            .count()
    };
    assert_eq!(told(&mut other).await, 0);
    for _ in 0..2 {
        let made = desk.post(RESET_LINK, json!({ "id": user })).await;
        assert_eq!(made.0, 200);
    }
    assert_eq!((told(&mut desk).await, told(&mut other).await), (0, 1));
}

#[tokio::test]
async fn an_admin_sets_how_much_people_may_use() {
    const LIST: &str = "/admin/api/allowances";
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    let token = invite(&mut desk, "").await;
    let body = sign_up_body(&token, "wren@inn.example");
    assert_eq!(Browser::new(&inn).post(SIGN_UP, body).await.0, 200);
    let wren = desk.get(USERS).await.1[0]["id"].clone();
    let none = json!({ "everyone": null, "own": [] });
    for (kind, other) in [("tokens", "pictures"), ("pictures", "tokens")] {
        let (set, clear) = (&format!("{LIST}/{kind}"), &format!("{LIST}/{kind}/clear"));
        let shown = |everyone: Value, own: Value| {
            let changed = json!({ "everyone": everyone, "own": own });
            (200, json!({ kind: changed, other: none }))
        };
        assert_eq!(desk.get(LIST).await, shown(Value::Null, json!([])));
        for body in [
            json!({ "user": null, "daily": 5000 }),
            json!({ "user": wren, "daily": 900 }),
            json!({ "user": wren, "daily": null }),
        ] {
            assert_eq!(desk.post(set, body).await.0, 204);
        }
        let own = json!([{ "user": wren, "daily": null }]);
        assert_eq!(desk.get(LIST).await, shown(json!(5000), own));
        let nobody = json!({ "user": Uuid::new_v4(), "daily": 1 });
        assert_eq!(desk.post(set, nobody).await.0, 404);
        let below = json!({ "user": wren, "daily": -1 });
        assert_eq!(desk.post(set, below).await.0, 400);
        assert_eq!(desk.post(clear, json!({ "id": wren })).await.0, 204);
        assert_eq!(desk.get(LIST).await, shown(json!(5000), json!([])));
        let lifted = json!({ "user": null, "daily": null });
        assert_eq!(desk.post(set, lifted).await.0, 204);
    }
}

#[tokio::test]
async fn someone_deletes_their_own_account() {
    const DELETE: &str = "/api/auth/account/delete";
    let inn = inn(false).await;
    let mut wren = Browser::new(&inn);
    let mut osric = Browser::new(&inn);
    assert_eq!(wren.post(DELETE, json!({})).await.0, 401);
    for (browser, email) in [
        (&mut wren, "wren@inn.example"),
        (&mut osric, "osric@inn.example"),
    ] {
        let invite = invites::create(&inn.db, "").await.unwrap();
        let body = sign_up_body(invite.expose(), email);
        assert_eq!(browser.post(SIGN_UP, body).await.0, 200);
    }
    let age = "UPDATE sessions SET confirmed_at = confirmed_at - 600";
    sqlx::query(age).execute(&inn.db).await.unwrap();
    let needed = (403, json!({ "code": "confirm_needed" }));
    assert_eq!(wren.post(DELETE, json!({})).await, needed);
    let fresh = "UPDATE sessions SET confirmed_at = confirmed_at + 600";
    sqlx::query(fresh).execute(&inn.db).await.unwrap();

    assert_eq!(wren.post(DELETE, json!({})).await.0, 204);
    assert_eq!(wren.get(SESSION).await.0, 401);
    let sign_in = wren.post(SIGN_IN, password("wren@inn.example")).await;
    assert_eq!(sign_in.0, 401);
    // Only the one who asked is gone.
    assert_eq!(osric.get(SESSION).await.0, 200);
    let left: Vec<String> = sqlx::query_scalar("SELECT email FROM users")
        .fetch_all(&inn.db)
        .await
        .unwrap();
    assert_eq!(left, ["osric@inn.example"]);
}
