//! Confirmed addresses, resets, starting fresh and mail settings over HTTP,
//! with a small mail server.

#[allow(dead_code)]
mod common;

use common::{
    Browser, Inn, ORIGIN, blob, inn, key, passkey::SoftPasskey, post::Post, set_up_admin,
    sign_up_body, totp,
};
use innkeeper_server::auth::invites;
use serde_json::{Value, json};
use uuid::Uuid;

const WREN: &str = "wren@inn.example";
const SESSION: &str = "/api/auth/session";
const SIGN_IN: &str = "/api/auth/password/sign-in";
const EMAIL: &str = "/api/auth/email/start";
const CONFIRM: &str = "/api/auth/email/confirm";
const REQUEST: &str = "/api/auth/reset/request";
const CHECK: &str = "/api/auth/reset/check";
const RESET: &str = "/api/auth/reset/finish";
const ALLOW: &str = "/api/auth/reset/allow";
const BY_ADMIN: &str = "/admin/api/users/reset-link";
const FRESH: &str = "/api/auth/start-fresh";
const FIREFOX: &str = "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0";

struct World {
    inn: Inn,
    post: Post,
    desk: Browser,
}

async fn world() -> World {
    let inn = inn(true).await;
    let post = Post::open().await;
    let mut desk = Browser::admin(&inn);
    let status = set_up_admin(&inn, &mut desk, "keeper@desk.example").await.0;
    assert_eq!(status, 200);
    let saved = desk.post("/admin/api/mail/save", post.settings()).await.0;
    assert_eq!(saved, 204);
    World { inn, post, desk }
}

async fn sign_up(inn: &Inn, email: &str) -> (Browser, Uuid) {
    let mut browser = Browser::new(inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), email);
    let account = browser.post("/api/auth/sign-up", body).await.1["account"].clone();
    assert_eq!(account["email_confirmed"], false);
    let vault = account["vault"].as_str().unwrap().parse().unwrap();
    (browser, vault)
}

impl World {
    /// Signs up and confirms the address.
    async fn guest(&mut self, email: &str) -> (Browser, Uuid) {
        let (mut browser, vault) = sign_up(&self.inn, email).await;
        self.confirm(&mut browser, email).await;
        (browser, vault)
    }

    async fn confirm(&mut self, browser: &mut Browser, email: &str) {
        let start = browser.post(EMAIL, json!({ "email": email })).await;
        assert_eq!(start.0, 204);
        let letter = self.post.next().await;
        assert_eq!(letter.to, email);
        let token = json!({ "token": letter.token() });
        assert_eq!(browser.post(CONFIRM, token).await.0, 204);
        let account = browser.get(SESSION).await.1;
        assert_eq!(account["email"], email);
        assert_eq!(account["email_confirmed"], true);
    }

    /// Asks for a reset and returns the token from the message.
    async fn reset_token(&mut self, email: &str) -> String {
        let mut stranger = Browser::new(&self.inn);
        let asked = stranger.post(REQUEST, json!({ "email": email })).await;
        assert_eq!(asked, (204, Value::Null));
        self.post.link().await
    }
}

fn new_password(proof: u8) -> Value {
    json!({ "kdf": 1, "salt": blob(8, 16), "proof": blob(proof, 32) })
}

fn reset(token: &str, proof: u8) -> Value {
    json!({ "token": token, "password": new_password(proof), "code": null, "trust_device": false })
}

fn password(email: &str, proof: u8) -> Value {
    json!({ "email": email, "proof": blob(proof, 32), "trust_device": false })
}

fn notices(answer: &Value) -> Vec<&str> {
    let notices = answer["notices"].as_array().unwrap();
    notices
        .iter()
        .map(|n| n["kind"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn a_reset_gives_back_the_account_and_keeps_every_key() {
    let mut world = world().await;
    let (mut old, _) = world.guest(WREN).await;
    let token = world.reset_token(WREN).await;

    let mut fresh = Browser::new(&world.inn);
    let info = fresh.post(CHECK, json!({ "token": token })).await;
    assert_eq!(info, (200, json!({ "code_needed": false, "email": WREN })));
    let (status, answer) = fresh.post(RESET, reset(&token, 4)).await;
    assert_eq!((status, &answer["status"]), (200, &json!("signed_in")));
    // The copies are the ones from sign-up. The server cannot make others.
    let mut blobs: Vec<_> = answer["keys"].as_array().unwrap().iter().collect();
    blobs.sort_by_key(|k| k["kind"].as_str());
    assert_eq!(blobs.len(), 2);
    assert_eq!(blobs[0]["blob"], blob(2, 95));
    assert_eq!(blobs[1]["blob"], blob(3, 95));
    assert_eq!(notices(&answer["account"]), ["password_reset"]);
    let told = world.post.next().await;
    assert_eq!(told.to, WREN);
    assert!(!told.text.contains("https://"));

    // Everyone else is signed out, and the link and old password are dead.
    assert_eq!(old.get(SESSION).await.0, 401);
    for path in [CHECK, RESET] {
        assert_eq!(old.post(path, reset(&token, 5)).await.0, 404, "{path}");
    }
    assert_eq!(old.post(SIGN_IN, password(WREN, 1)).await.0, 401);
    assert_eq!(old.post(SIGN_IN, password(WREN, 4)).await.0, 200);

    let id = answer["account"]["notices"][0]["id"].clone();
    let read = json!({ "up_to": id });
    assert_eq!(fresh.post("/api/auth/notices/read", read).await.0, 204);
    assert_eq!(notices(&fresh.get(SESSION).await.1), Vec::<&str>::new());

    // It was read in one session. Whoever signs in next sees it too, and nobody
    // can take it off the list.
    let ahead = json!({ "up_to": i64::MAX });
    assert_eq!(old.post("/api/auth/notices/read", ahead).await.0, 204);
    assert_eq!(notices(&old.get(SESSION).await.1), Vec::<&str>::new());
    let mut later = Browser::new(&world.inn);
    let answer = later.post(SIGN_IN, password(WREN, 4)).await.1;
    assert_eq!(notices(&answer["account"]), ["password_reset"]);
    let run = async |sql: &'static str| {
        sqlx::query(sql).execute(&world.inn.db).await.unwrap();
        innkeeper_server::auth::purge(&world.inn.db).await.unwrap();
    };
    run("UPDATE notices SET created_at = created_at - 30 * 86400").await;
    assert_eq!(notices(&later.get(SESSION).await.1), Vec::<&str>::new());
    let all = later.get("/api/auth/notices").await.1;
    assert_eq!(all[0]["kind"], "password_reset");
    // "Everything so far" does not cover what comes after it.
    let new = "INSERT INTO notices (user_id, kind, created_at)
               SELECT id, 'email_changed', unixepoch() FROM users";
    run(new).await;
    assert_eq!(notices(&old.get(SESSION).await.1), ["email_changed"]);
    run("UPDATE notices SET created_at = created_at - 60 * 86400").await;
    let all = later.get("/api/auth/notices").await.1;
    assert_eq!(all.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn asking_for_a_reset_says_nothing_about_who_has_an_account() {
    let mut world = world().await;
    world.guest(WREN).await;
    sign_up(&world.inn, "ilse@inn.example").await;
    let mut stranger = Browser::new(&world.inn);
    // Unknown, and known but never confirmed.
    for email in ["nobody@inn.example", "ilse@inn.example"] {
        let asked = stranger.post(REQUEST, json!({ "email": email })).await;
        assert_eq!(asked, (204, Value::Null), "{email}");
    }
    world.post.assert_quiet().await;

    // Asking twice sends one message.
    world.reset_token(WREN).await;
    let again = stranger.post(REQUEST, json!({ "email": WREN })).await;
    assert_eq!(again, (204, Value::Null));
    world.post.assert_quiet().await;

    // Asking on and on is slowed down alike.
    for email in ["nobody@inn.example", WREN] {
        let mut last = 0;
        for _ in 0..8 {
            last = stranger.post(REQUEST, json!({ "email": email })).await.0;
        }
        assert_eq!(last, 429, "{email}");
    }

    // A disabled account answers alike and gets no message.
    let ash = "ash@inn.example";
    world.guest(ash).await;
    sqlx::query("UPDATE users SET disabled = 1 WHERE email = ?")
        .bind(ash)
        .execute(&world.inn.db)
        .await
        .unwrap();
    let mut other = Browser::new(&world.inn);
    let asked = other.post(REQUEST, json!({ "email": ash })).await;
    assert_eq!(asked, (204, Value::Null));
    world.post.assert_quiet().await;

    let desk = world.desk.post("/admin/api/mail/remove", json!({})).await.0;
    assert_eq!(desk, 204);
    // Without a mail server the page can say so, whoever asks.
    for email in ["nobody@inn.example", WREN] {
        let asked = other.post(REQUEST, json!({ "email": email })).await.0;
        assert_eq!(asked, 404);
    }
}

#[tokio::test]
async fn a_dead_link_resets_nothing() {
    let mut world = world().await;
    let (mut wren, vault) = world.guest(WREN).await;
    let run = async |sql: &'static str| {
        sqlx::query(sql).execute(&world.inn.db).await.unwrap();
    };
    let mut stranger = Browser::new(&world.inn);
    let ask = json!({ "email": WREN });
    let mut post = world.post;
    let mut token = async || {
        run("UPDATE email_links SET created_at = created_at - 300").await;
        assert_eq!(stranger.post(REQUEST, ask.clone()).await.0, 204);
        post.link().await
    };

    let late = token().await;
    run("UPDATE email_links SET expires_at = 1").await;
    let disabled = token().await;
    run("UPDATE users SET disabled = 1").await;
    assert_eq!(wren.post(RESET, reset(&disabled, 4)).await.0, 404);
    run("UPDATE users SET disabled = 0").await;
    // Changing the password voids links that are on their way.
    let change = json!({ "password": new_password(1), "key": key("password", vault, 6) });
    let changed = wren.post("/api/auth/password/change", change).await.0;
    assert_eq!(changed, 204);
    for dead in [&late, &disabled, "", "nonsense"] {
        assert_eq!(wren.post(RESET, reset(dead, 4)).await.0, 404);
    }
    assert_eq!(wren.get(SESSION).await.0, 200);

    // A link that confirms an address cannot reset, or the other way round.
    assert_eq!(wren.post(EMAIL, ask.clone()).await.0, 204);
    let confirm = post.link().await;
    assert_eq!(wren.post(RESET, reset(&confirm, 4)).await.0, 404);
    assert_eq!(wren.post(CONFIRM, json!({ "token": confirm })).await.0, 204);
}

#[tokio::test]
async fn a_reset_still_needs_the_code() {
    let mut world = world().await;
    let (mut wren, _) = world.guest(WREN).await;
    let start = wren
        .post("/api/auth/authenticator/start", json!({}))
        .await
        .1;
    let secret = start["secret"].as_str().unwrap();
    let finish = json!({ "ticket": start["ticket"], "code": totp(secret, 0) });
    let on = wren.post("/api/auth/authenticator/finish", finish).await.0;
    assert_eq!(on, 200);

    let token = world.reset_token(WREN).await;
    let mut fresh = Browser::new(&world.inn);
    let info = fresh.post(CHECK, json!({ "token": token })).await.1;
    assert_eq!(info["code_needed"], true);
    let mut body = reset(&token, 4);
    // No code, and one that was already used.
    assert_eq!(fresh.post(RESET, body.clone()).await.0, 403);
    body["code"] = totp(secret, 0).into();
    assert_eq!(fresh.post(RESET, body.clone()).await.0, 403);
    assert_eq!(wren.get(SESSION).await.0, 200);
    body["code"] = totp(secret, 30).into();
    let (status, answer) = fresh.post(RESET, body).await;
    assert_eq!(status, 200);
    // Codes stay on.
    assert_eq!(answer["account"]["authenticator"], true);
}

/// A typing mistake at sign-up must not hand the account to whoever owns the
/// other address.
#[tokio::test]
async fn only_the_account_that_asked_can_confirm_an_address() {
    let mut world = world().await;
    let (mut wren, _) = sign_up(&world.inn, WREN).await;
    let (mut ilse, _) = world.guest("ilse@inn.example").await;
    assert_eq!(wren.post(EMAIL, json!({ "email": WREN })).await.0, 204);
    let token = json!({ "token": world.post.link().await });
    let mut nobody = Browser::new(&world.inn);
    assert_eq!(nobody.post(CONFIRM, token.clone()).await.0, 401);
    let look = "/api/auth/email/check";
    let mut elsewhere = Browser::new(&world.inn);
    assert_eq!(elsewhere.post(SIGN_IN, password(WREN, 1)).await.0, 200);
    for path in [look, CONFIRM] {
        assert_eq!(ilse.post(path, token.clone()).await.0, 404, "{path}");
        let other = elsewhere.post(path, token.clone()).await.0;
        assert_eq!(other, 404, "only in the session that asked");
    }
    let shown = wren.post(look, token.clone()).await;
    assert_eq!(shown, (200, json!({ "email": WREN })));
    assert_eq!(wren.post(CONFIRM, token.clone()).await.0, 204);
    assert_eq!(wren.post(CONFIRM, token).await.0, 404);

    // A taken address answers alike and sends nothing.
    let taken = wren
        .post(EMAIL, json!({ "email": "ilse@inn.example" }))
        .await;
    assert_eq!(taken, (204, Value::Null));
    world.post.assert_quiet().await;

    // Moving to a new address tells the old one.
    let new = "wren@post.example";
    world.confirm(&mut wren, new).await;
    let told = world.post.next().await;
    assert_eq!(told.to, WREN);
    assert_eq!(notices(&wren.get(SESSION).await.1), ["email_changed"]);
    let mut fresh = Browser::new(&world.inn);
    assert_eq!(fresh.post(SIGN_IN, password(WREN, 1)).await.0, 401);
    assert_eq!(fresh.post(SIGN_IN, password(new, 1)).await.0, 200);

    // The sender chooses where these go, so there is a daily limit.
    let mut last = 0;
    for _ in 0..11 {
        last = wren.post(EMAIL, json!({ "email": WREN })).await.0;
    }
    assert_eq!(last, 429);
}

#[tokio::test]
async fn starting_fresh_adds_a_vault_and_keeps_the_old_keys() {
    let inn = inn(false).await;
    let (mut wren, old_vault) = sign_up(&inn, WREN).await;
    let mut elsewhere = Browser::new(&inn);
    assert_eq!(elsewhere.post(SIGN_IN, password(WREN, 1)).await.0, 200);
    // A passkey with a copy for the old vault.
    let mut passkey = SoftPasskey::new(1);
    let start = wren.post("/api/auth/passkeys/add/start", json!({})).await.1;
    let add = json!({
        "ticket": start["ticket"], "credential": passkey.create(&start["options"]),
    });
    let added = wren.post("/api/auth/passkeys/add/finish", add).await.1;
    let set = |vault| json!({ "passkey": added["id"], "key": key("passkey", vault, 5) });
    let path = "/api/auth/passkeys/key";
    assert_eq!(wren.post(path, set(old_vault)).await.0, 204);

    let vault = Uuid::new_v4();
    let fresh = |a, b| {
        json!({
            "password": new_password(4), "keys": [key("password", a, 6), key("recovery", b, 7)],
            "vault_proof": blob(11, 32),
        })
    };
    assert_eq!(wren.post(FRESH, fresh(vault, Uuid::new_v4())).await.0, 400);
    assert_eq!(wren.post(FRESH, fresh(old_vault, old_vault)).await.0, 409);
    assert_eq!(wren.post(FRESH, fresh(vault, vault)).await.0, 204);
    assert_eq!(elsewhere.get(SESSION).await.0, 401);
    let account = wren.get(SESSION).await.1;
    assert_eq!(account["vault"], json!(vault));
    assert_eq!(notices(&account), ["passkey_added", "started_fresh"]);

    // The passkey's copy for the old vault stays beside its new one.
    assert_eq!(wren.post(path, set(vault)).await.0, 204);
    let answer = elsewhere.post(SIGN_IN, password(WREN, 4)).await.1;
    let keys = answer["keys"].as_array().unwrap();
    let of = |vault: Uuid| keys.iter().filter(|k| k["vault"] == json!(vault)).count();
    assert_eq!((of(old_vault), of(vault)), (3, 3));

    sqlx::query("UPDATE sessions SET confirmed_at = confirmed_at - 600")
        .execute(&inn.db)
        .await
        .unwrap();
    let needed = (403, json!({ "code": "confirm_needed" }));
    for path in [FRESH, EMAIL, ALLOW] {
        assert_eq!(wren.post(path, json!({})).await, needed, "{path}");
    }
}

/// Somebody with the password asks to move the account to their own address. The
/// link must not outlive what the owner does about it.
#[tokio::test]
async fn a_planted_address_goes_with_the_stranger() {
    let mut world = world().await;
    let (mut wren, vault) = world.guest(WREN).await;
    let mut stranger = Browser::new(&world.inn);
    let theirs = "stranger@post.example";
    let plant = async |browser: &mut Browser, post: &mut Post, proof| {
        assert_eq!(browser.post(SIGN_IN, password(WREN, proof)).await.0, 200);
        assert_eq!(browser.post(EMAIL, json!({ "email": theirs })).await.0, 204);
        json!({ "token": post.link().await })
    };

    let link = plant(&mut stranger, &mut world.post, 1).await;
    let change = json!({ "password": new_password(5), "key": key("password", vault, 6) });
    let own = wren
        .post(EMAIL, json!({ "email": "wren@post.example" }))
        .await;
    assert_eq!(own.0, 204);
    let own = json!({ "token": world.post.link().await });
    let changed = wren.post("/api/auth/password/change", change).await.0;
    assert_eq!(changed, 204);
    for link in [&link, &own] {
        assert_eq!(wren.post(CONFIRM, link.clone()).await.0, 404);
    }
    assert_eq!(stranger.post(CONFIRM, link).await.0, 401);

    let link = plant(&mut stranger, &mut world.post, 5).await;
    let token = world.reset_token(WREN).await;
    assert_eq!(wren.post(RESET, reset(&token, 7)).await.0, 200);
    world.post.next().await;
    assert_eq!(wren.post(CONFIRM, link.clone()).await.0, 404);
    assert_eq!(stranger.post(CONFIRM, link).await.0, 401);
    assert_eq!(wren.get(SESSION).await.1["email"], WREN);
}

/// What was true when a reset or a sign-in was checked can change before it is
/// written down.
#[tokio::test]
async fn codes_and_switching_off_win_against_a_reset_under_way() {
    let mut world = world().await;
    world.guest(WREN).await;
    let codes = "INSERT INTO authenticators SELECT id, x'00', 0 FROM users";
    let off = "UPDATE users SET disabled = 1";
    for (path, sql, answer) in [
        (RESET, codes, 403),
        (RESET, off, 404),
        (SIGN_IN, codes, 401),
        (SIGN_IN, off, 403),
    ] {
        let body = if path == RESET {
            let undo = "UPDATE email_links SET created_at = created_at - 300";
            sqlx::query(undo).execute(&world.inn.db).await.unwrap();
            reset(&world.reset_token(WREN).await, 4)
        } else {
            password(WREN, 1)
        };
        let mut browser = Browser::new(&world.inn);
        let mut first = world.inn.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
        let ((status, _), ()) = tokio::join!(browser.post(path, body), async {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            sqlx::query(sql).execute(&mut *first).await.unwrap();
            first.commit().await.unwrap();
        });
        assert_eq!(status, answer, "{path} {sql}");
        assert_eq!(browser.get(SESSION).await.0, 401);
        for undo in [
            "DELETE FROM authenticators",
            "UPDATE users SET disabled = 0",
        ] {
            sqlx::query(undo).execute(&world.inn.db).await.unwrap();
        }
    }
    // None of them changed the password.
    let mut wren = Browser::new(&world.inn);
    assert_eq!(wren.post(SIGN_IN, password(WREN, 1)).await.0, 200);
}

/// A stranger who got in with a reset can say that the owner's passkey opens
/// something made up. The passkey must still get its own copy back.
#[tokio::test]
async fn a_passkey_finds_its_copy_after_a_stranger() {
    for start_fresh in [false, true] {
        let mut world = world().await;
        let (mut wren, vault) = world.guest(WREN).await;
        let mut passkey = SoftPasskey::new(1);
        let start = wren.post("/api/auth/passkeys/add/start", json!({})).await.1;
        let credential = passkey.create(&start["options"]);
        let add = json!({ "ticket": start["ticket"], "credential": credential });
        let id = wren.post("/api/auth/passkeys/add/finish", add).await.1["id"].clone();
        let set = "/api/auth/passkeys/key";
        let own = json!({ "passkey": id, "key": key("passkey", vault, 5) });
        assert_eq!(wren.post(set, own).await.0, 204);
        sqlx::query("UPDATE wrapped_keys SET created_at = created_at - 10")
            .execute(&world.inn.db)
            .await
            .unwrap();

        let token = world.reset_token(WREN).await;
        let mut stranger = Browser::new(&world.inn);
        assert_eq!(stranger.post(RESET, reset(&token, 4)).await.0, 200);
        let (path, planted) = if start_fresh {
            let theirs = Uuid::new_v4();
            let keys = [("password", 21), ("passkey", 22), ("recovery", 23)];
            let keys = keys.map(|(kind, fill)| key(kind, theirs, fill));
            (
                FRESH,
                json!({
                    "password": new_password(4), "passkey": id, "keys": keys,
                    "vault_proof": blob(11, 32),
                }),
            )
        } else {
            (
                set,
                json!({ "passkey": id, "key": key("passkey", vault, 22) }),
            )
        };
        assert_eq!(stranger.post(path, planted).await.0, 204);

        let mut device = Browser::new(&world.inn);
        let start = json!({ "email": WREN });
        let start = device
            .post("/api/auth/passkey/sign-in/start", start)
            .await
            .1;
        let credential = passkey.get(&start["options"]);
        let answer = json!({
            "ticket": start["ticket"], "credential": credential, "trust_device": false,
        });
        let (status, answer) = device.post("/api/auth/passkey/sign-in", answer).await;
        assert_eq!(status, 200);
        let keys = answer["keys"].as_array().unwrap();
        let blobs: Vec<_> = keys.iter().map(|k| &k["blob"]).collect();
        let (made_up, own) = (json!(blob(22, 95)), json!(blob(5, 95)));
        assert_eq!(
            blobs[0], &made_up,
            "the one that is said to fit comes first"
        );
        assert!(blobs.contains(&&own));
        assert!(keys.iter().all(|k| k["kind"] != "password"));
        assert_eq!(
            notices(&answer["account"])[..2],
            ["passkey_added", "password_reset"]
        );
    }
}

/// Somebody whose passkeys no longer open the vault and who lost the recovery
/// code, but who has another passkey that can.
#[tokio::test]
async fn starting_fresh_works_with_a_passkey_and_no_password() {
    let inn = inn(false).await;
    let (mut wren, old_vault) = sign_up(&inn, WREN).await;
    let mut add = async |seed| {
        let start = wren.post("/api/auth/passkeys/add/start", json!({})).await.1;
        let credential = SoftPasskey::new(seed).create(&start["options"]);
        let add = json!({ "ticket": start["ticket"], "credential": credential });
        wren.post("/api/auth/passkeys/add/finish", add).await.1["id"].clone()
    };
    let (first, second) = (add(1).await, add(2).await);
    let set = json!({ "passkey": first, "key": key("passkey", old_vault, 5) });
    assert_eq!(wren.post("/api/auth/passkeys/key", set).await.0, 204);

    let vault = Uuid::new_v4();
    let fresh = json!({
        "password": null, "passkey": second,
        "keys": [key("passkey", vault, 6), key("recovery", vault, 7)],
        "vault_proof": blob(11, 32),
    });
    // An old password would go on signing in without opening anything.
    assert_eq!(wren.post(FRESH, fresh.clone()).await.0, 409);
    let gone = wren.post("/api/auth/password/remove", json!({})).await.0;
    assert_eq!(gone, 204);
    let mut unknown = fresh.clone();
    unknown["passkey"] = json!(Uuid::new_v4());
    assert_eq!(wren.post(FRESH, unknown).await.0, 404);
    assert_eq!(wren.get(SESSION).await.1["vault"], json!(old_vault));
    assert_eq!(wren.post(FRESH, fresh).await.0, 204);
    assert_eq!(wren.get(SESSION).await.1["vault"], json!(vault));

    // The second is now the only one that opens the vault in use.
    let remove = "/api/auth/passkeys/remove";
    assert_eq!(wren.post(remove, json!({ "id": second })).await.0, 409);
    assert_eq!(wren.post(remove, json!({ "id": first })).await.0, 204);
}

/// A password from a reset signs in, but opens nothing until it has a copy.
#[tokio::test]
async fn a_password_from_a_reset_does_not_count_as_a_way_to_unlock() {
    let mut world = world().await;
    let (mut wren, vault) = world.guest(WREN).await;
    let start = wren.post("/api/auth/passkeys/add/start", json!({})).await.1;
    let credential = SoftPasskey::new(1).create(&start["options"]);
    let add = json!({ "ticket": start["ticket"], "credential": credential });
    let id = wren.post("/api/auth/passkeys/add/finish", add).await.1["id"].clone();
    let set = json!({ "passkey": id, "key": key("passkey", vault, 5) });
    assert_eq!(wren.post("/api/auth/passkeys/key", set).await.0, 204);
    let token = world.reset_token(WREN).await;
    assert_eq!(wren.post(RESET, reset(&token, 4)).await.0, 200);
    sqlx::query("UPDATE users SET reset_at = reset_at - 5")
        .execute(&world.inn.db)
        .await
        .unwrap();
    sqlx::query("UPDATE wrapped_keys SET created_at = created_at - 10")
        .execute(&world.inn.db)
        .await
        .unwrap();
    let remove = "/api/auth/passkeys/remove";
    assert_eq!(wren.post(remove, json!({ "id": id })).await.0, 409);
    let change = json!({ "password": new_password(4), "key": key("password", vault, 6) });
    assert_eq!(wren.post("/api/auth/password/change", change).await.0, 204);
    assert_eq!(wren.post(remove, json!({ "id": id })).await.0, 204);
}

#[tokio::test]
async fn mail_settings_are_checked_and_never_show_the_password() {
    let mut world = world().await;
    let desk = &mut world.desk;
    let (save, show) = ("/admin/api/mail/save", "/admin/api/mail/settings");
    let sent = desk.post("/admin/api/mail/test", json!({})).await;
    assert_eq!(sent, (200, json!({ "result": "sent" })));
    let letter = world.post.next().await;
    assert_eq!(letter.to, "keeper@desk.example");
    assert!(letter.text.contains("From: InnKeeper <post@inn.example>"));

    let good = json!({ "settings": {
        "host": "smtp.post.example", "port": 465, "security": "tls",
        "username": "innkeeper", "sender": "post@inn.example",
    }, "password": "a paper boat" });
    assert_eq!(desk.post(save, good.clone()).await.0, 204);
    let shown = desk.get(show).await.1;
    assert_eq!(shown["has_password"], true);
    assert_eq!(shown["settings"], good["settings"]);
    assert!(!shown.to_string().contains("paper boat"));

    // The saved password stays with its server.
    let mut keep = good.clone();
    keep["password"] = Value::Null;
    keep["settings"]["sender"] = "hello@inn.example".into();
    assert_eq!(desk.post(save, keep.clone()).await.0, 204);
    for (field, value) in [
        ("host", json!("elsewhere.example")),
        ("port", json!(25)),
        ("security", json!("start_tls")),
        ("username", json!("someone")),
    ] {
        let mut body = keep.clone();
        body["settings"][field] = value;
        assert_eq!(desk.post(save, body).await.0, 400, "{field}");
    }
    // No password without encryption, and no odd hosts or senders.
    for (field, value) in [
        ("security", json!("none")),
        ("host", json!("a b")),
        ("host", json!("")),
        ("port", json!(0)),
        ("username", Value::Null),
        ("sender", json!("post@inn.example\r\nBcc: x@inn.example")),
    ] {
        let mut body = good.clone();
        body["settings"][field] = value;
        assert_eq!(desk.post(save, body).await.0, 400, "{field}");
    }

    // Nothing listens there any more.
    let mut gone = world.post.settings();
    gone["settings"]["port"] = 1.into();
    assert_eq!(desk.post(save, gone).await.0, 204);
    let answer = desk.post("/admin/api/mail/test", json!({})).await.1;
    assert_eq!(answer, json!({ "result": "unreachable" }));
    // A connection that must be encrypted never falls back.
    let mut plain = world.post.settings();
    plain["settings"]["security"] = "start_tls".into();
    assert_eq!(desk.post(save, plain).await.0, 204);
    let answer = desk.post("/admin/api/mail/test", json!({})).await.1;
    assert_ne!(answer["result"], "sent");
    world.post.assert_quiet().await;

    sqlx::query("UPDATE admin_sessions SET confirmed_at = confirmed_at - 600")
        .execute(&world.inn.db)
        .await
        .unwrap();
    for route in ["save", "remove", "test"] {
        let path = format!("/admin/api/mail/{route}");
        assert_eq!(desk.post(&path, json!({})).await.0, 403, "{path}");
    }
}

/// Whoever controls the mailbox gets into the account. They must not be able to
/// destroy the owner's way back to their records, or pass off a vault of their
/// own as the owner's.
#[tokio::test]
async fn a_stranger_who_resets_cannot_destroy_or_swap_the_vault() {
    let mut world = world().await;
    let (mut wren, vault) = world.guest(WREN).await;
    let mut passkey = SoftPasskey::new(1);
    let start = wren.post("/api/auth/passkeys/add/start", json!({})).await.1;
    let add = json!({
        "ticket": start["ticket"], "credential": passkey.create(&start["options"]),
    });
    let id = wren.post("/api/auth/passkeys/add/finish", add).await.1["id"].clone();
    let set = json!({ "passkey": id, "key": key("passkey", vault, 5) });
    assert_eq!(wren.post("/api/auth/passkeys/key", set).await.0, 204);
    let blobs = |answer: &Value| -> Vec<String> {
        let keys = answer["keys"].as_array().unwrap();
        keys.iter()
            .map(|k| k["blob"].as_str().unwrap().into())
            .collect()
    };
    let mut owners: Vec<_> = blobs(&wren.post(SIGN_IN, password(WREN, 1)).await.1);
    owners.sort();
    assert_eq!(owners.len(), 3);

    // Put a few seconds between sign-up, the reset and what follows.
    let db = world.inn.db.clone();
    let run = async |sql: &'static str| {
        sqlx::query(sql).execute(&db).await.unwrap();
    };
    run("UPDATE wrapped_keys SET created_at = created_at - 10").await;
    let token = world.reset_token(WREN).await;
    let mut stranger = Browser::new(&world.inn);
    assert_eq!(stranger.post(RESET, reset(&token, 4)).await.0, 200);
    world.post.next().await;
    run("UPDATE users SET reset_at = reset_at - 5").await;
    // Twice, so that the second round replaces the stranger's own copies.
    for fill in [21, 22] {
        let change = json!({ "password": new_password(4), "key": key("password", vault, fill) });
        let changed = stranger.post("/api/auth/password/change", change).await.0;
        assert_eq!(changed, 204);
        let recovery = json!({ "key": key("recovery", vault, fill) });
        let changed = stranger.post("/api/auth/recovery/change", recovery).await.0;
        assert_eq!(changed, 204);
    }
    let remove = stranger
        .post("/api/auth/passkeys/remove", json!({ "id": id }))
        .await
        .0;
    assert_eq!(remove, 204);
    let theirs = Uuid::new_v4();
    let fresh = json!({
        "password": new_password(4), "keys": [key("password", theirs, 23), key("recovery", theirs, 24)],
        "vault_proof": blob(11, 32),
    });
    assert_eq!(stranger.post(FRESH, fresh).await.0, 204);
    let delete = "/api/auth/account/delete";
    assert_eq!(stranger.post(delete, json!({})).await.0, 409);
    // The owner is told of each of these: the password twice, the passkey, and this.
    let mut told = Vec::new();
    for _ in 0..4 {
        let letter = world.post.next().await;
        assert_eq!(letter.to, WREN);
        told.push(letter.text);
    }
    let about = |what: &str| told.iter().filter(|text| text.contains(what)).count();
    assert_eq!(about("Your password was changed"), 2);
    assert_eq!(about("A passkey was removed"), 1);
    assert_eq!(about("30 days"), 1);
    innkeeper_server::auth::purge(&world.inn.db).await.unwrap();

    // The owner takes the account back. Every copy they had is still there.
    run("UPDATE email_links SET created_at = created_at - 300").await;
    let token = world.reset_token(WREN).await;
    let answer = wren.post(RESET, reset(&token, 6)).await.1;
    let found = blobs(&answer);
    for blob in &owners {
        assert!(found.contains(blob));
    }
    // Only the copies in use and the owner's own: two, two and three.
    assert_eq!(found.len(), 7);
    assert!(!owners.contains(&found[0]), "those in use come first");
    // Each device learns that the vault is another one.
    assert_eq!(answer["account"]["vault"], json!(theirs));
    let mut device = Browser::new(&world.inn);
    let answer = device.post(SIGN_IN, password(WREN, 6)).await.1;
    assert_eq!(answer["account"]["vault"], json!(theirs));
    for browser in [&mut wren, &mut device] {
        assert_eq!(browser.get(SESSION).await.1["vault"], json!(theirs));
    }

    // Replaced copies go after a month.
    run("UPDATE wrapped_keys SET replaced_at = replaced_at - 2592000").await;
    innkeeper_server::auth::purge(&world.inn.db).await.unwrap();
    let answer = device.post(SIGN_IN, password(WREN, 6)).await.1;
    assert_eq!(blobs(&answer).len(), 4);
    assert_eq!(device.post(delete, json!({})).await.0, 409);
    run("UPDATE users SET reset_at = reset_at - 2592000").await;
    // Starting fresh late does not cut the owner's month short.
    assert_eq!(device.post(delete, json!({})).await.0, 409);
    run("UPDATE users SET fresh_at = fresh_at - 2592000").await;
    assert_eq!(device.post(delete, json!({})).await.0, 204);
}

#[tokio::test]
async fn an_account_says_whether_this_server_sends_email() {
    let without = inn(true).await;
    let (mut wren, _) = sign_up(&without, WREN).await;
    assert_eq!(wren.get(SESSION).await.1["sends_email"], false);
    let mut world = world().await;
    let (mut wren, _) = world.guest(WREN).await;
    assert_eq!(wren.get(SESSION).await.1["sends_email"], true);
}

/// The secret part of a new link from the admin for this account.
async fn link_by_admin(desk: &mut Browser, user: &Value) -> String {
    let (status, made) = desk.post(BY_ADMIN, json!({ "id": user })).await;
    assert_eq!(status, 200);
    let link = made["link"].as_str().unwrap();
    let token = link.strip_prefix(&format!("{ORIGIN}/reset#"));
    token.expect("the page for a new password").to_owned()
}

#[tokio::test]
async fn an_admin_helps_someone_whose_address_nobody_confirmed() {
    let mut world = world().await;
    let (mut wren, _) = sign_up(&world.inn, WREN).await;
    let user = wren.get(SESSION).await.1["user"].clone();
    let first = link_by_admin(&mut world.desk, &user).await;
    assert_eq!(notices(&wren.get(SESSION).await.1), ["reset_link_by_admin"]);
    let token = link_by_admin(&mut world.desk, &user).await;
    let mut fresh = Browser::new(&world.inn);
    let dead = fresh.post(CHECK, json!({ "token": first })).await.0;
    assert_eq!(dead, 404, "a new link ends the one before");

    // It works for a day, and not only for as long as one that was sent.
    let age = async |hours: i64| {
        sqlx::query(
            "UPDATE email_links SET created_at = created_at - ?1, expires_at = expires_at - ?1",
        )
        .bind(hours * 3600)
        .execute(&world.inn.db)
        .await
        .unwrap();
    };
    age(23).await;
    let info = fresh.post(CHECK, json!({ "token": token })).await;
    assert_eq!(info, (200, json!({ "code_needed": false, "email": WREN })));
    age(2).await;
    assert_eq!(fresh.post(RESET, reset(&token, 4)).await.0, 404);
    age(-3).await;

    let (status, answer) = fresh.post(RESET, reset(&token, 4)).await;
    assert_eq!(status, 200);
    // All that guards an emailed reset holds here too.
    let told = answer["account"]["notices"].as_array().unwrap();
    let last = told.last().unwrap();
    assert_eq!(last["kind"], "password_reset_by_admin");
    assert!(last["safe_until"].is_number());
    assert_eq!(answer["keys"].as_array().unwrap().len(), 2);
    assert_eq!(wren.get(SESSION).await.0, 401);
    assert_eq!(fresh.post(RESET, reset(&token, 5)).await.0, 404);
    let delete = fresh.post("/api/auth/account/delete", json!({})).await.0;
    assert_eq!(delete, 409);
    assert_eq!(wren.post(SIGN_IN, password(WREN, 4)).await.0, 200);
    // Whoever has that address may be somebody else.
    world.post.assert_quiet().await;
}

#[tokio::test]
async fn an_admin_s_link_tells_a_confirmed_address_and_needs_the_code() {
    let mut world = world().await;
    let (mut wren, _) = world.guest(WREN).await;
    let user = wren.get(SESSION).await.1["user"].clone();
    let start = wren
        .post("/api/auth/authenticator/start", json!({}))
        .await
        .1;
    let secret = start["secret"].as_str().unwrap();
    let finish = json!({ "ticket": start["ticket"], "code": totp(secret, 0) });
    let on = wren.post("/api/auth/authenticator/finish", finish).await.0;
    assert_eq!(on, 200);

    let token = link_by_admin(&mut world.desk, &user).await;
    let told = world.post.next().await;
    assert_eq!(told.to, WREN);
    assert!(!told.text.contains("https://") && !told.text.contains(&token));
    let mut fresh = Browser::new(&world.inn);
    let mut body = reset(&token, 4);
    assert_eq!(fresh.post(RESET, body.clone()).await.0, 403);
    body["code"] = totp(secret, 30).into();
    assert_eq!(fresh.post(RESET, body).await.0, 200);
    let told = world.post.next().await;
    assert_eq!(told.to, WREN);
    assert!(told.text.contains("the person who runs your server made"));
}

#[tokio::test]
async fn an_admin_cannot_let_in_who_does_not_want_that() {
    let mut world = world().await;
    let (mut wren, _) = sign_up(&world.inn, WREN).await;
    let user = wren.get(SESSION).await.1["user"].clone();
    let make = json!({ "id": user });
    let token = link_by_admin(&mut world.desk, &user).await;
    let allow = async |browser: &mut Browser, allowed: bool| {
        let status = browser.post(ALLOW, json!({ "allowed": allowed })).await.0;
        assert_eq!(status, 204);
    };
    allow(&mut wren, false).await;
    assert_eq!(world.desk.post(BY_ADMIN, make.clone()).await.0, 409);
    allow(&mut wren, true).await;
    let mut fresh = Browser::new(&world.inn);
    assert_eq!(fresh.post(RESET, reset(&token, 4)).await.0, 404);

    let switch = async |desk: &mut Browser, off: bool| {
        let body = json!({ "id": user, "off": off });
        assert_eq!(desk.post("/admin/api/users/switch", body).await.0, 204);
    };
    let token = link_by_admin(&mut world.desk, &user).await;
    switch(&mut world.desk, true).await;
    assert_eq!(world.desk.post(BY_ADMIN, make.clone()).await.0, 409);
    switch(&mut world.desk, false).await;
    assert_eq!(fresh.post(RESET, reset(&token, 4)).await.0, 404);

    let nobody = json!({ "id": Uuid::new_v4() });
    assert_eq!(world.desk.post(BY_ADMIN, nobody).await.0, 404);
    sqlx::query("UPDATE admin_sessions SET confirmed_at = 0")
        .execute(&world.inn.db)
        .await
        .unwrap();
    let refused = world.desk.post(BY_ADMIN, make).await;
    assert_eq!(refused, (403, json!({ "code": "confirm_needed" })));
}

#[tokio::test]
async fn a_user_can_switch_resets_off() {
    let mut world = world().await;
    let (mut wren, _) = world.guest(WREN).await;
    assert_eq!(wren.get(SESSION).await.1["email_reset"], true);
    let token = world.reset_token(WREN).await;
    let off = wren.post(ALLOW, json!({ "allowed": false })).await.0;
    assert_eq!(off, 204);
    assert_eq!(wren.get(SESSION).await.1["email_reset"], false);

    // The link that was on its way is dead, and asking again answers alike.
    let mut stranger = Browser::new(&world.inn);
    assert_eq!(stranger.post(RESET, reset(&token, 4)).await.0, 404);
    let asked = stranger.post(REQUEST, json!({ "email": WREN })).await;
    assert_eq!(asked, (204, Value::Null));
    world.post.assert_quiet().await;

    let on = wren.post(ALLOW, json!({ "allowed": true })).await.0;
    assert_eq!(on, 204);
    let token = world.reset_token(WREN).await;
    assert_eq!(stranger.post(RESET, reset(&token, 4)).await.0, 200);
}

#[tokio::test]
async fn what_protects_an_account_does_not_change_in_silence() {
    let mut world = world().await;
    let (mut wren, vault) = world.guest(WREN).await;
    wren.claims = Some(FIREFOX);
    let start = wren.post("/api/auth/passkeys/add/start", json!({})).await.1;
    let credential = SoftPasskey::new(1).create(&start["options"]);
    let add = json!({ "ticket": start["ticket"], "credential": credential });
    let id = wren.post("/api/auth/passkeys/add/finish", add).await.1["id"].clone();
    let told = world.post.next().await;
    assert_eq!(told.to, WREN);
    assert!(told.text.contains("A passkey was added to your account"));
    assert!(told.text.contains("From: Firefox on Windows"));
    assert!(told.text.contains(" GMT"));
    assert!(!told.text.contains("Mozilla") && !told.text.contains("https://"));

    // Turning codes on is no loss. Moving them to another app could be one.
    let mut secrets = Vec::new();
    for _ in 0..2 {
        let start = wren.post("/api/auth/authenticator/start", json!({})).await;
        let secret = start.1["secret"].as_str().unwrap().to_owned();
        let finish = json!({ "ticket": start.1["ticket"], "code": totp(&secret, 0) });
        let on = wren.post("/api/auth/authenticator/finish", finish).await.0;
        assert_eq!(on, 200);
        secrets.push(secret);
    }
    let told = world.post.next().await.text;
    assert!(told.contains("Codes at sign-in come from another app"));

    let gone = json!({ "id": id });
    let change = json!({ "password": new_password(4), "key": key("password", vault, 6) });
    for (path, body, says) in [
        (
            "authenticator/stop",
            json!({}),
            "Codes at sign-in were switched off",
        ),
        (
            "passkeys/remove",
            gone,
            "A passkey was removed from your account",
        ),
        ("password/change", change, "Your password was changed"),
    ] {
        assert_eq!(wren.post(&format!("/api/auth/{path}"), body).await.0, 204);
        let told = world.post.next().await.text;
        assert!(told.contains(says), "{path}");
    }
    // Only what really changed is told.
    for allowed in [true, false, false, true] {
        assert_eq!(wren.post(ALLOW, json!({ "allowed": allowed })).await.0, 204);
    }
    let told = world.post.next().await.text;
    assert!(told.contains("Resets were switched on"));
    let stop = wren.post("/api/auth/authenticator/stop", json!({})).await.0;
    assert_eq!(stop, 204);
    world.post.assert_quiet().await;

    let account = wren.get(SESSION).await.1;
    let kinds = [
        "passkey_added",
        "codes_moved",
        "codes_off",
        "passkey_removed",
        "password_changed",
        "resets_allowed",
    ];
    assert_eq!(notices(&account), kinds);
    for notice in account["notices"].as_array().unwrap() {
        assert_eq!(notice["browser"], "Firefox on Windows");
    }
}

#[tokio::test]
async fn nobody_can_bury_a_notice_or_flood_the_mailbox() {
    let mut world = world().await;
    let (mut wren, _) = world.guest(WREN).await;
    let mut first = None;
    for _ in 0..12 {
        for allowed in [false, true] {
            assert_eq!(wren.post(ALLOW, json!({ "allowed": allowed })).await.0, 204);
        }
        let list = wren.get("/api/auth/notices").await.1;
        let oldest = list.as_array().unwrap().last().cloned();
        assert_eq!(first.get_or_insert(oldest.clone()), &oldest);
    }
    for _ in 0..5 {
        world.post.next().await;
    }
    world.post.assert_quiet().await;
    assert_eq!(notices(&wren.get(SESSION).await.1), ["resets_allowed"; 5]);
}
