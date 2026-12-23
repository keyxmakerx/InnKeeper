//! Admin accounts over HTTP, and the wall between them and user accounts.

#[allow(dead_code)]
mod common;

use std::time::Duration;

use common::{
    ADMIN_PASSWORD, Browser, Inn, agreement, inn, routes, set_up_admin, sign_up_body, totp,
};
use innkeeper_server::auth::{admin, invites};
use serde_json::{Value, json};

const KEEPER: &str = "keeper@desk.example";
const SESSION: &str = "/admin/api/auth/session";
const SIGN_IN: &str = "/admin/api/auth/sign-in";
const CONFIRM: &str = "/admin/api/auth/confirm";
const FINISH: &str = "/admin/api/auth/setup/finish";

fn credentials(email: &str, password: &str, totp: String) -> Value {
    json!({ "email": email, "password": password, "totp": totp })
}

async fn run(inn: &Inn, sql: &'static str) {
    sqlx::query(sql).execute(&inn.db).await.unwrap();
}

#[tokio::test]
async fn the_setup_code_makes_one_admin() {
    let inn = inn(true).await;
    let first = admin::new_setup_code(&inn.state).await.unwrap();
    let code = admin::new_setup_code(&inn.state).await.unwrap();
    let mut desk = Browser::admin(&inn);
    let start = "/admin/api/auth/setup/start";
    // A newer code cancels the one before it.
    let old = json!({ "code": first.expose() });
    assert_eq!(desk.post(start, old).await.0, 404);
    let (status, started) = desk.post(start, json!({ "code": code.expose() })).await;
    assert_eq!(status, 200);
    let secret = started["secret"].as_str().unwrap();
    assert!(started["address"].as_str().unwrap().contains(secret));

    let good = json!({
        "code": code.expose(), "email": KEEPER, "password": ADMIN_PASSWORD,
        "totp": totp(secret, 0), "agreement": agreement(),
    });
    let mut young = good.clone();
    young["agreement"]["adult"] = false.into();
    let refused = json!({ "code": "terms_needed" });
    assert_eq!(desk.post(FINISH, young).await, (403, refused));
    for (field, bad) in [
        ("password", "thirteen char"),
        ("totp", "12345"),
        ("email", "keeper"),
    ] {
        let mut body = good.clone();
        body[field] = bad.into();
        assert_eq!(desk.post(FINISH, body).await.0, 400, "{field}");
    }
    assert_eq!(desk.get(SESSION).await.0, 401);
    assert_eq!(desk.post(FINISH, good.clone()).await.0, 200);
    assert_eq!(
        desk.get(SESSION).await,
        (
            200,
            json!({ "email": KEEPER, "agreed": true, "notices": [] })
        )
    );

    let mut again = good;
    again["email"] = "second@desk.example".into();
    assert_eq!(desk.post(FINISH, again).await.0, 404);

    let late = admin::new_setup_code(&inn.state).await.unwrap();
    run(&inn, "UPDATE admin_setup SET expires_at = 1").await;
    let late = json!({ "code": late.expose() });
    assert_eq!(desk.post(start, late).await.0, 404);
}

#[tokio::test]
async fn sign_in_needs_the_password_and_a_code_that_was_not_used() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let (_, secret) = set_up_admin(&inn, &mut desk, KEEPER).await;
    let copy = desk.clone();
    assert_eq!(
        desk.post("/admin/api/auth/sign-out", Value::Null).await.0,
        204
    );
    assert_eq!(copy.clone().get(SESSION).await.0, 401);

    // The code from setup is used up. The next one is within the leeway.
    let refused = (401, json!({ "code": "unauthorized" }));
    let used = credentials(KEEPER, ADMIN_PASSWORD, totp(&secret, 0));
    let next = totp(&secret, 30);
    let no_code = credentials(KEEPER, ADMIN_PASSWORD, String::new());
    let wrong_password = credentials(KEEPER, "a lantern in the cellar", next.clone());
    let nobody = credentials("nobody@desk.example", ADMIN_PASSWORD, next.clone());
    for body in [used, no_code, wrong_password, nobody] {
        assert_eq!(desk.post(SIGN_IN, body).await, refused);
    }
    let good = credentials(KEEPER, ADMIN_PASSWORD, next);
    assert_eq!(desk.post(SIGN_IN, good.clone()).await.0, 200);
    assert_eq!(desk.get(SESSION).await.0, 200);
    assert_eq!(Browser::admin(&inn).post(SIGN_IN, good).await, refused);
}

#[tokio::test]
async fn guessing_is_slowed_down_alike_for_known_and_unknown_admins() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, KEEPER).await;
    for email in [KEEPER, "nobody@desk.example"] {
        let mut stranger = Browser::admin(&inn);
        let mut codes = Vec::new();
        // Stretching takes a moment, so waits of a second or two may pass.
        for _ in 0..12 {
            let body = credentials(email, "wrong", "000000".into());
            codes.push(stranger.post(SIGN_IN, body).await.0);
        }
        assert_eq!(codes[..5], [401; 5], "{email}");
        assert!(codes[5..].contains(&429), "{email}");
        assert!(stranger.last_headers.contains_key("retry-after"));
    }
}

#[tokio::test]
async fn codes_are_counted_by_admin_wherever_they_come_from() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let (_, secret) = set_up_admin(&inn, &mut desk, KEEPER).await;
    let from = |n: usize| {
        let mut browser = Browser::admin(&inn);
        browser.address = Some(format!("2001:db8:{n:x}::1"));
        browser
    };
    // The last two come after the waits of one and two seconds, which leaves
    // four seconds for the rest.
    for (n, pause) in [0, 0, 0, 0, 0, 1_100, 2_100].into_iter().enumerate() {
        tokio::time::sleep(Duration::from_millis(pause)).await;
        let body = credentials(KEEPER, ADMIN_PASSWORD, "000000".into());
        assert_eq!(from(n).post(SIGN_IN, body).await.0, 401);
    }
    let right = credentials(KEEPER, ADMIN_PASSWORD, totp(&secret, 30));
    // The answer does not give away that the password was right.
    assert_eq!(from(99).post(SIGN_IN, right.clone()).await.0, 401);
    // The owner's own browser is not held up, and the code was not used up.
    desk.address = Some("203.0.113.2".into());
    assert_eq!(desk.post(SIGN_IN, right).await.0, 200);
    // The notice is written in the background.
    for _ in 0..100 {
        let (_, account) = desk.get(SESSION).await;
        let notices = account["notices"].as_array().unwrap();
        if notices.iter().any(|notice| notice["kind"] == "wrong_codes") {
            assert_eq!(notices.len(), 1);
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("no notice about the wrong codes");
}

#[tokio::test]
async fn sessions_are_short_and_confirming_needs_a_new_code() {
    for sql in [
        "UPDATE admin_sessions SET last_seen_at = last_seen_at - 1800",
        "UPDATE admin_sessions SET created_at = created_at - 43200",
    ] {
        let inn = inn(true).await;
        let mut desk = Browser::admin(&inn);
        let (_, secret) = set_up_admin(&inn, &mut desk, KEEPER).await;
        let body = |later| json!({ "password": ADMIN_PASSWORD, "totp": totp(&secret, later) });
        assert_eq!(desk.post(CONFIRM, body(0)).await.0, 403);
        assert_eq!(desk.post(CONFIRM, body(30)).await.0, 204);
        run(&inn, sql).await;
        assert_eq!(desk.get(SESSION).await.0, 401);
        assert_eq!(desk.post(CONFIRM, body(30)).await.0, 401);
    }
}

/// Cookies ignore the port, so a browser may send both cookies to both sides.
#[tokio::test]
async fn neither_kind_of_session_opens_the_other_side() {
    for separate in [false, true] {
        let inn = inn(separate).await;
        let mut guest = Browser::new(&inn);
        let invite = invites::create(&inn.db, "").await.unwrap();
        let body = sign_up_body(invite.expose(), "wren@inn.example");
        assert_eq!(guest.post("/api/auth/sign-up", body).await.0, 200);
        let mut desk = Browser::admin(&inn);
        set_up_admin(&inn, &mut desk, KEEPER).await;

        const USER: &str = "__Host-innkeeper";
        const ADMIN: &str = "__Secure-innkeeper-admin";
        let user_token = guest.cookies[USER].clone();
        let admin_token = desk.cookies[ADMIN].clone();

        // Each token under both names, sent to the wrong side.
        let mut intruder = Browser::admin(&inn);
        for name in [USER, ADMIN] {
            intruder.cookies.insert(name.into(), user_token.clone());
        }
        assert_eq!(intruder.get(SESSION).await.0, 401);
        assert_eq!(intruder.post(CONFIRM, json!({})).await.0, 401);
        let mut intruder = Browser::new(&inn);
        for name in [USER, ADMIN] {
            intruder.cookies.insert(name.into(), admin_token.clone());
        }
        for path in ["/api/auth/session", "/api/auth/sessions"] {
            assert_eq!(intruder.get(path).await.0, 401, "{path}");
        }

        // Signing out of one side leaves the other alone.
        guest.cookies.extend(desk.cookies.clone());
        guest.post("/api/auth/sign-out", Value::Null).await;
        assert_eq!(desk.get(SESSION).await.0, 200);
        assert_eq!(guest.cookies[ADMIN], admin_token);
    }
}

#[tokio::test]
async fn the_admin_cookie_stays_below_admin() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, KEEPER).await;
    let cookies = desk.last_headers.get_all("set-cookie");
    assert_eq!(cookies.iter().count(), 2);
    for cookie in cookies {
        let cookie = cookie.to_str().unwrap();
        for rule in [
            "; Path=/admin",
            "; HttpOnly",
            "; Secure",
            "; SameSite=Strict",
        ] {
            assert!(cookie.contains(rule), "{rule}");
        }
    }
}

/// A copied database must not give up the authenticator secret.
#[tokio::test]
async fn authenticator_secrets_are_locked_in_the_database() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let (_, secret) = set_up_admin(&inn, &mut desk, KEEPER).await;
    let raw = totp_rs::Secret::try_from_base32(&secret).unwrap();
    for file in std::fs::read_dir(inn.dir.path().join("data")).unwrap() {
        let bytes = std::fs::read(file.unwrap().path()).unwrap();
        for form in [raw.as_bytes(), secret.as_bytes(), ADMIN_PASSWORD.as_bytes()] {
            assert!(!bytes.windows(form.len()).any(|w| w == form));
        }
    }
}

/// The way back in after losing an authenticator takes access to the machine,
/// and never happens behind an admin's back.
#[tokio::test]
async fn a_new_setup_link_leaves_admins_working_and_tells_them() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let (_, secret) = set_up_admin(&inn, &mut desk, KEEPER).await;
    let mut second = Browser::admin(&inn);
    assert_eq!(
        set_up_admin(&inn, &mut second, "second@desk.example")
            .await
            .0,
        200
    );
    assert_eq!(second.get(SESSION).await.1["notices"], json!([]));

    let body = credentials(KEEPER, ADMIN_PASSWORD, totp(&secret, 30));
    let (status, account) = desk.post(SIGN_IN, body).await;
    assert_eq!(status, 200);
    let notices = account["notices"].as_array().unwrap();
    let kinds: Vec<_> = notices.iter().map(|n| n["kind"].clone()).collect();
    assert_eq!(kinds, ["setup_link_made", "admin_added"]);

    let read = "/admin/api/auth/notices/read";
    let first = json!({ "up_to": notices[0]["id"] });
    // Another admin cannot clear them.
    let all = json!({ "up_to": notices[1]["id"] });
    assert_eq!(second.post(read, all).await.0, 204);
    assert_eq!(desk.post(read, first).await.0, 204);
    assert_eq!(desk.get(SESSION).await.1["notices"], json!([notices[1]]));
}

#[tokio::test]
async fn a_flood_of_sign_ins_is_turned_away_instead_of_queued() {
    let inn = inn(true).await;
    let attempts = (0..40).map(|n| {
        let mut stranger = Browser::admin(&inn);
        tokio::spawn(async move {
            let body = credentials(&format!("a{n}@desk.example"), "wrong", "000000".into());
            stranger.post(SIGN_IN, body).await.0
        })
    });
    let mut answers = Vec::new();
    for attempt in attempts.collect::<Vec<_>>() {
        answers.push(attempt.await.unwrap());
    }
    assert!(answers.contains(&401) && answers.contains(&429));
    assert!(answers.iter().all(|status| [401, 429].contains(status)));
}

#[tokio::test]
async fn a_flood_leaves_places_for_a_browser_that_an_admin_has_used() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, KEEPER).await;
    let flood = (0..40).map(|n| {
        let mut stranger = Browser::admin(&inn);
        tokio::spawn(async move {
            let mut answers = Vec::new();
            for round in 0..5 {
                let email = format!("a{n}.{round}@desk.example");
                let body = credentials(&email, "wrong", "000000".into());
                answers.push(stranger.post(SIGN_IN, body).await.0);
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            answers
        })
    });
    let flood: Vec<_> = flood.collect();
    tokio::time::sleep(Duration::from_millis(20)).await;
    // Wrong on purpose, because a right code works only once.
    for _ in 0..3 {
        let body = credentials(KEEPER, "wrong", "000000".into());
        assert_eq!(desk.post(SIGN_IN, body).await.0, 401, "looked at");
    }
    let mut answers = Vec::new();
    for stranger in flood {
        answers.extend(stranger.await.unwrap());
    }
    assert!(answers.contains(&429));
}

/// The setup link is in the log. Whoever opened it first must not be left with
/// a secret that keeps working.
#[tokio::test]
async fn only_the_last_one_to_open_the_setup_link_can_finish() {
    let inn = inn(true).await;
    let code = admin::new_setup_code(&inn.state).await.unwrap();
    let start = "/admin/api/auth/setup/start";
    let open = json!({ "code": code.expose() });
    let secret = |answer: Value| answer["secret"].as_str().unwrap().to_owned();
    let mut reader = Browser::admin(&inn);
    let mut owner = Browser::admin(&inn);
    let seen = secret(reader.post(start, open.clone()).await.1);
    let own = secret(owner.post(start, open).await.1);
    assert_ne!(seen, own);
    let mut body = json!({
        "code": code.expose(), "email": KEEPER, "password": ADMIN_PASSWORD,
        "totp": totp(&seen, 0), "agreement": agreement(),
    });
    assert_eq!(reader.post(FINISH, body.clone()).await.0, 400);
    body["totp"] = totp(&own, 0).into();
    assert_eq!(owner.post(FINISH, body).await.0, 200);
    let guess = credentials(KEEPER, ADMIN_PASSWORD, totp(&seen, 30));
    assert_eq!(reader.post(SIGN_IN, guess).await.0, 401);
}

#[tokio::test]
async fn an_open_page_does_not_keep_an_admin_signed_in() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    set_up_admin(&inn, &mut desk, KEEPER).await;
    let later = "UPDATE admin_sessions SET last_seen_at = last_seen_at - 1000";
    run(&inn, later).await;
    desk.background = true;
    assert_eq!(desk.get(SESSION).await.0, 200);
    run(&inn, later).await;
    assert_eq!(desk.get(SESSION).await.0, 401);
}

/// After a lost phone, `admin-code` makes a second admin, who closes the first.
#[tokio::test]
async fn a_new_admin_can_remove_the_lost_one() {
    let inn = inn(true).await;
    let mut lost = Browser::admin(&inn);
    set_up_admin(&inn, &mut lost, KEEPER).await;
    let mut desk = Browser::admin(&inn);
    let second = "second@desk.example";
    set_up_admin(&inn, &mut desk, second).await;
    let list = desk.get("/admin/api/auth/admins").await.1;
    let find = |email: &str| {
        let list = list.as_array().unwrap();
        list.iter().find(|a| a["email"] == email).unwrap().clone()
    };
    assert_eq!(find(KEEPER)["you"], false);
    assert_eq!(find(second)["you"], true);

    let remove = "/admin/api/auth/admins/remove";
    let own = json!({ "id": find(second)["id"] });
    assert_eq!(desk.post(remove, own.clone()).await.0, 409);
    let old = json!({ "id": find(KEEPER)["id"] });
    assert_eq!(desk.post(remove, old.clone()).await.0, 204);
    assert_eq!(desk.post(remove, old).await.0, 404);
    assert_eq!(lost.get(SESSION).await.0, 401);
    assert_eq!(lost.post(remove, own).await.0, 401);

    // The address is free again, and the others hear of a removal.
    let mut third = Browser::admin(&inn);
    assert_eq!(set_up_admin(&inn, &mut third, KEEPER).await.0, 200);
    let fourth = "fourth@desk.example";
    set_up_admin(&inn, &mut Browser::admin(&inn), fourth).await;
    let list = desk.get("/admin/api/auth/admins").await.1;
    let mut list = list.as_array().unwrap().iter();
    let last = list.find(|a| a["email"] == fourth).unwrap();
    assert_eq!(desk.post(remove, json!({ "id": last["id"] })).await.0, 204);
    let account = third.get(SESSION).await.1;
    let mut told = account["notices"].as_array().unwrap().iter();
    assert!(told.any(|n| n["kind"] == "admin_removed"));
}

#[tokio::test]
async fn a_new_admin_password_ends_other_sessions() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    let (_, secret) = set_up_admin(&inn, &mut desk, KEEPER).await;
    let mut other = Browser::admin(&inn);
    let sign_in = credentials(KEEPER, ADMIN_PASSWORD, totp(&secret, 30));
    assert_eq!(other.post(SIGN_IN, sign_in.clone()).await.0, 200);
    let end = "/admin/api/auth/sessions/end-others";
    assert_eq!(desk.post(end, json!({})).await.0, 204);
    assert_eq!(other.get(SESSION).await.0, 401);

    let code_again = "UPDATE admins SET totp_step = 0";
    run(&inn, code_again).await;
    assert_eq!(other.post(SIGN_IN, sign_in.clone()).await.0, 200);
    let change = "/admin/api/auth/password/change";
    let new = "a kettle by the west door";
    let short = json!({ "password": "thirteen char" });
    assert_eq!(desk.post(change, short).await.0, 400);
    assert_eq!(desk.post(change, json!({ "password": new })).await.0, 204);
    assert_eq!(other.get(SESSION).await.0, 401);
    assert_eq!(desk.get(SESSION).await.0, 200);
    run(&inn, code_again).await;
    assert_eq!(other.post(SIGN_IN, sign_in).await.0, 401);
    let good = credentials(KEEPER, new, totp(&secret, 30));
    assert_eq!(other.post(SIGN_IN, good).await.0, 200);

    run(
        &inn,
        "UPDATE admin_sessions SET confirmed_at = confirmed_at - 600",
    )
    .await;
    let needed = (403, json!({ "code": "confirm_needed" }));
    for path in [end, change, "/admin/api/auth/admins/remove"] {
        assert_eq!(desk.post(path, json!({})).await, needed, "{path}");
    }
}

#[tokio::test]
async fn a_sign_in_under_way_does_not_outlive_a_new_password() {
    let inn = inn(true).await;
    let (_, secret) = set_up_admin(&inn, &mut Browser::admin(&inn), KEEPER).await;
    // Holds the sign-in up between checking the password and starting a session.
    let mut change = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let mut stranger = Browser::admin(&inn);
    let proof = json!({
        "email": KEEPER, "password": ADMIN_PASSWORD, "totp": totp(&secret, 30),
    });
    let ((status, _), ()) = tokio::join!(stranger.post(SIGN_IN, proof), async {
        tokio::time::sleep(Duration::from_secs(2)).await;
        sqlx::query("UPDATE admins SET verifier = zeroblob(32)")
            .execute(&mut *change)
            .await
            .unwrap();
        change.commit().await.unwrap();
    });
    assert_eq!(status, 401);
}

#[tokio::test]
async fn two_admins_cannot_remove_each_other_at_once() {
    let inn = inn(true).await;
    let mut one = Browser::admin(&inn);
    let mut two = Browser::admin(&inn);
    set_up_admin(&inn, &mut one, KEEPER).await;
    set_up_admin(&inn, &mut two, "second@desk.example").await;
    let (_, admins) = one.get("/admin/api/auth/admins").await;
    let id = |you: bool| {
        let mut admins = admins.as_array().unwrap().iter();
        json!({ "id": admins.find(|a| a["you"] == you).unwrap()["id"] })
    };
    // Both have shown who they are before either is removed.
    let hold = inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let remove = "/admin/api/auth/admins/remove";
    let (first, second, ()) = tokio::join!(
        one.post(remove, id(false)),
        two.post(remove, id(true)),
        async {
            tokio::time::sleep(Duration::from_millis(500)).await;
            hold.rollback().await.unwrap();
        }
    );
    let mut answers = [first.0, second.0];
    answers.sort_unstable();
    assert_eq!(answers, [204, 401]);
}

#[tokio::test]
async fn an_admin_who_has_not_agreed_to_the_terms_can_only_sign_in_and_out() {
    let inn = inn(true).await;
    let mut desk = Browser::admin(&inn);
    assert_eq!(set_up_admin(&inn, &mut desk, KEEPER).await.0, 200);
    // As somebody from before there were terms, and for an older version of them.
    for before in [
        "UPDATE agreements SET version = 0",
        "DELETE FROM agreements",
    ] {
        run(&inn, before).await;
        assert_eq!(desk.get(SESSION).await.1["agreed"], false);
        let mut seen = Vec::new();
        for (method, path) in routes::below("/admin/api", &routes::code()) {
            let open = ["/admin/api/auth/", "/admin/api/health", "/admin/api/setup"];
            if open.iter().any(|open| path.starts_with(open)) {
                continue;
            }
            let (status, answer) = match method.as_str() {
                "GET" => desk.get(&path).await,
                "POST" => desk.post(&path, json!({})).await,
                "PUT" => desk.put(&path, json!({})).await,
                _ => panic!("teach this test to send {method}"),
            };
            // Most of these addresses do not exist, see `below`.
            if [404, 405].contains(&status) {
                continue;
            }
            assert_eq!(
                (status, answer),
                (403, json!({ "code": "terms_needed" })),
                "{method} {path}"
            );
            seen.push(path);
        }
        for path in ["users", "invites", "services", "backups"] {
            let path = format!("/admin/api/{path}");
            assert!(seen.contains(&path), "{path} was not tried");
        }
        assert_eq!(desk.get("/admin/api/mail/settings").await.0, 403);
    }

    let terms = "/admin/api/auth/terms";
    let mut nobody = Browser::admin(&inn);
    assert_eq!(nobody.post(terms, agreement()).await.0, 401);
    let half = json!({ "adult": false, "terms": agreement()["terms"] });
    assert_eq!(desk.post(terms, half).await.0, 403);
    assert_eq!(desk.get("/admin/api/invites").await.0, 403);
    // Twice, as with a double click.
    for _ in 0..2 {
        assert_eq!(desk.post(terms, agreement()).await.0, 204);
    }
    assert_eq!(desk.get("/admin/api/invites").await.0, 200);
    assert_eq!(desk.get(SESSION).await.1["agreed"], true);
}
