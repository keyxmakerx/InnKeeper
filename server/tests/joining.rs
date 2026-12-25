//! Signing up without an invite, and what those people may use.

#[allow(dead_code)]
mod common;

use common::{Browser, Inn, User, inn, post::Post, sealed_in, service, set_up_admin, sign_up_body};
use inn_protocol::{ModelPurpose, ProviderKind};
use innkeeper_server::{auth::invites, relay::usage};
use serde_json::{Value, json};
use uuid::Uuid;

const ILSE: &str = "ilse@post.example";
const JOIN: &str = "/api/auth/join";
const ASK: &str = "/api/auth/join/ask";
const CHECK: &str = "/api/auth/invite";
const SIGN_UP: &str = "/api/auth/sign-up";
const SETTINGS: &str = "/admin/api/joining";
const SAVE: &str = "/admin/api/joining/save";
const VISITOR: &str = "/admin/api/users/visitor";

struct World {
    inn: Inn,
    post: Post,
    desk: Browser,
}

impl World {
    async fn new() -> Self {
        let inn = inn(true).await;
        let post = Post::open().await;
        let mut desk = Browser::admin(&inn);
        let status = set_up_admin(&inn, &mut desk, "keeper@desk.example").await.0;
        assert_eq!(status, 200);
        Self { inn, post, desk }
    }

    async fn open() -> Self {
        let mut world = Self::new().await;
        let mail = world.post.settings();
        let saved = world.desk.post("/admin/api/mail/save", mail).await.0;
        assert_eq!(saved, 204);
        world.set("open", true).await;
        world
    }

    async fn save(&mut self, name: &str, value: impl Into<Value>) -> u16 {
        let mut settings = self.desk.get(SETTINGS).await.1["settings"].clone();
        settings[name] = value.into();
        self.desk.post(SAVE, settings).await.0
    }

    async fn set(&mut self, name: &str, value: impl Into<Value>) {
        assert_eq!(self.save(name, value).await, 204, "{name}");
    }

    async fn ask(&self, email: &str) -> u16 {
        let mut stranger = Browser::new(&self.inn);
        stranger.post(ASK, json!({ "email": email })).await.0
    }

    async fn link(&mut self, email: &str) -> String {
        assert_eq!(self.ask(email).await, 204);
        let letter = self.post.next().await;
        assert_eq!(letter.to, email);
        assert!(letter.text.contains("/join#"));
        letter.token()
    }

    async fn visitor(&mut self, email: &str) -> (Browser, User) {
        let link = self.link(email).await;
        self.joined(&link, email).await
    }

    async fn joined(&self, invite: &str, email: &str) -> (Browser, User) {
        let mut browser = Browser::new(&self.inn);
        let (status, answer) = browser.post(SIGN_UP, sign_up_body(invite, email)).await;
        assert_eq!(status, 200);
        let id = answer["account"]["user"].as_str().unwrap().parse().unwrap();
        let cookie = browser.cookies();
        (browser, User { id, cookie })
    }

    async fn number(&self, sql: &'static str) -> i64 {
        sqlx::query_scalar(sql)
            .fetch_one(&self.inn.db)
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn nobody_signs_up_without_an_invite_until_an_admin_says_so() {
    let mut world = World::new().await;
    let mut stranger = Browser::new(&world.inn);
    let shut = (200, json!({ "open": false, "shared_ai": false }));
    assert_eq!(stranger.get(JOIN).await, shut);
    assert_eq!(world.ask(ILSE).await, 404);
    // The link has to reach them.
    assert_eq!(world.desk.get(SETTINGS).await.1["sends_email"], false);
    assert_eq!(world.save("open", true).await, 409);

    let mail = world.post.settings();
    world.desk.post("/admin/api/mail/save", mail).await;
    assert_eq!(world.ask(ILSE).await, 404);
    world.set("open", true).await;
    let open = (200, json!({ "open": true, "shared_ai": false }));
    assert_eq!(stranger.get(JOIN).await, open);

    // Whoever only looks at the page of a user gets nowhere here.
    let mut user = stranger.clone();
    user.origin = common::ADMIN_ORIGIN;
    assert_eq!(user.get(SETTINGS).await.0, 404);
    let mut nobody = Browser::admin(&world.inn);
    assert_eq!(nobody.get(SETTINGS).await.0, 401);
    assert_eq!(nobody.post(SAVE, json!({})).await.0, 401);
    assert_eq!(nobody.post(VISITOR, json!({})).await.0, 401);

    // Links on their way stop working too, whichever way it ends.
    let link = world.link(ILSE).await;
    world.desk.post("/admin/api/mail/remove", json!({})).await;
    assert_eq!(stranger.get(JOIN).await, shut);
    assert_eq!(stranger.post(CHECK, json!({ "invite": link })).await.0, 404);
    let body = sign_up_body(&link, ILSE);
    assert_eq!(stranger.post(SIGN_UP, body.clone()).await.0, 404);
    let mail = world.post.settings();
    world.desk.post("/admin/api/mail/save", mail).await;
    world.set("open", false).await;
    assert_eq!(stranger.post(SIGN_UP, body.clone()).await.0, 404);
    world.set("open", true).await;
    assert_eq!(stranger.post(SIGN_UP, body).await.0, 404, "gone for good");
}

#[tokio::test]
async fn a_link_makes_one_visitor_with_a_confirmed_address() {
    let mut world = World::open().await;
    let link = world.link(ILSE).await;
    let mut browser = Browser::new(&world.inn);
    let checked = browser.post(CHECK, json!({ "invite": link })).await;
    assert_eq!(checked, (200, json!({ "email": ILSE })));
    // Admins see only the invites they made.
    assert_eq!(world.desk.get("/admin/api/invites").await.1, json!([]));

    let other = sign_up_body(&link, "somebody-else@post.example");
    assert_eq!(browser.post(SIGN_UP, other).await.0, 400);
    let (status, answer) = browser.post(SIGN_UP, sign_up_body(&link, ILSE)).await;
    assert_eq!(status, 200, "the link was not used up");
    assert_eq!(answer["account"]["email_confirmed"], true);
    let again = sign_up_body(&link, ILSE);
    assert_eq!(browser.post(SIGN_UP, again).await.0, 404);

    let invite = invites::create(&world.inn.db, "").await.unwrap();
    let mut member = Browser::new(&world.inn);
    let checked = member
        .post(CHECK, json!({ "invite": invite.expose() }))
        .await;
    assert_eq!(checked, (200, json!({ "email": null })));
    world.joined(invite.expose(), "wren@inn.example").await;
    let users = world.desk.get("/admin/api/users").await.1;
    for user in users.as_array().unwrap() {
        assert_eq!(user["visitor"], user["email"] == ILSE);
    }
    assert_eq!(world.desk.get(SETTINGS).await.1["visitors"], 1);
}

#[tokio::test]
async fn asking_says_nothing_about_who_has_an_account() {
    let mut world = World::open().await;
    // Joined without asking, or the fifth time she asks below would have to wait.
    let invite = invites::create(&world.inn.db, "").await.unwrap();
    world.joined(invite.expose(), ILSE).await;
    assert_eq!(world.ask(ILSE).await, 204);
    let letter = world.post.next().await;
    assert_eq!(letter.to, ILSE);
    assert!(!letter.text.contains("https://"));

    // At most one message in a while, and three in a day, whoever asks.
    for email in [ILSE, "new@post.example"] {
        sqlx::query("DELETE FROM invites")
            .execute(&world.inn.db)
            .await
            .unwrap();
        for _ in 0..3 {
            assert_eq!(world.ask(email).await, 204);
            assert_eq!(world.post.next().await.to, email);
            sqlx::query("UPDATE invites SET expires_at = expires_at - 301")
                .execute(&world.inn.db)
                .await
                .unwrap();
        }
        assert_eq!(world.ask(email).await, 204);
        world.post.assert_quiet().await;
    }
    let mut last = 0;
    for _ in 0..8 {
        last = world.ask("on-and-on@post.example").await;
    }
    assert_eq!(last, 429);
}

#[tokio::test]
async fn a_flood_ends_at_the_number_of_links_and_places() {
    let mut world = World::open().await;
    let link = world.link(ILSE).await;
    let late = world.link("late@post.example").await;
    sqlx::query(
        "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 98)
         INSERT INTO invites (token_hash, expires_at, email)
         SELECT randomblob(32), unixepoch() + 1000, i || '@post.example' FROM n",
    )
    .execute(&world.inn.db)
    .await
    .unwrap();
    assert_eq!(world.ask("one-more@post.example").await, 204);
    world.post.assert_quiet().await;
    // An admin's invites do not count, and still work.
    invites::create(&world.inn.db, "").await.unwrap();

    world.set("places", 1).await;
    world.joined(&link, ILSE).await;
    let mut browser = Browser::new(&world.inn);
    assert_eq!(browser.get(JOIN).await.1["open"], false);
    assert_eq!(world.ask("one-more@post.example").await, 404);
    let body = sign_up_body(&late, "late@post.example");
    assert_eq!(browser.post(SIGN_UP, body).await.0, 404);
    let invite = invites::create(&world.inn.db, "").await.unwrap();
    world.joined(invite.expose(), "wren@inn.example").await;
}

#[tokio::test]
async fn the_shared_ai_answers_visitors_only_if_an_admin_allows_it() {
    let mut world = World::open().await;
    let fake = service::start(200, "data: [DONE]\n\n".into()).await;
    let model = service::offer(&world.inn, &fake, "a key").await;
    let speech = service::offer_for(
        &world.inn,
        ModelPurpose::Speech,
        ProviderKind::OpenaiCompatible,
        &fake.address,
    )
    .await;
    let (mut ilse, user) = world.visitor(ILSE).await;

    // Every route of the relay, so that a new one has to be thought of too.
    let code = common::routes::code();
    let mut tried = std::collections::BTreeSet::new();
    for (method, path) in common::routes::below("/api/relay", &code) {
        if method == "GET" {
            continue;
        }
        let (status, answer) = ilse.post(&path, json!({})).await;
        // The code does not say which address is below which.
        if status == 404 || status == 405 {
            continue;
        }
        assert_eq!(
            (status, answer),
            (403, json!({ "code": "forbidden" })),
            "{path}"
        );
        tried.insert(path);
    }
    assert_eq!(tried.len(), 5, "{tried:?}");
    assert_eq!(ilse.get("/api/relay/models").await, (200, json!([])));
    let none = json!({ "tokens": null, "pictures": null });
    assert_eq!(ilse.get("/api/relay/usage").await, (200, none));
    let chat: Value = serde_json::from_str(&service::chat_body(&model, "tea")).unwrap();
    let speak: Value = serde_json::from_str(&service::speak_body(&speech, "tea")).unwrap();
    assert_eq!(ilse.post("/api/relay/chat", chat.clone()).await.0, 403);
    assert_eq!(ilse.post("/api/relay/speak", speak).await.0, 403);
    // Not even with a number of their own.
    let own = json!({ "user": user.id, "daily": 1000 });
    world
        .desk
        .post("/admin/api/allowances/tokens", own.clone())
        .await;
    assert_eq!(ilse.post("/api/relay/chat", chat.clone()).await.0, 403);
    world
        .desk
        .post(
            "/admin/api/allowances/tokens/clear",
            json!({ "id": user.id }),
        )
        .await;
    assert!(fake.received().is_empty(), "nothing reached the service");

    // A member from then on, without a limit, like everyone else.
    let member = |visitor| json!({ "id": user.id, "visitor": visitor });
    assert_eq!(world.desk.post(VISITOR, member(false)).await.0, 204);
    let offered = ilse.get("/api/relay/models").await.1;
    assert_eq!(offered.as_array().unwrap().len(), 2);
    let asked = service::request(&user, chat.to_string());
    let answer = tower::ServiceExt::oneshot(world.inn.app.clone(), asked);
    assert_eq!(answer.await.unwrap().status(), 200);
    assert_eq!(world.desk.post(VISITOR, member(true)).await.0, 204);
    assert_eq!(ilse.post("/api/relay/chat", chat.clone()).await.0, 403);
    let nobody = json!({ "id": Uuid::new_v4(), "visitor": true });
    assert_eq!(world.desk.post(VISITOR, nobody).await.0, 404);

    // With numbers for visitors, which nobody else has.
    world.set("tokens", 0).await;
    world.set("pictures", 3).await;
    world.set("shared_ai", true).await;
    let (status, answer) = ilse.post("/api/relay/chat", chat).await;
    assert_eq!(
        (status, answer["code"].as_str()),
        (429, Some("allowance_spent"))
    );
    let today = ilse.get("/api/relay/usage").await.1;
    assert_eq!(today["pictures"], json!({ "daily": 3, "used": 0 }));
    world
        .desk
        .post("/admin/api/allowances/tokens", own.clone())
        .await;
    let today = ilse.get("/api/relay/usage").await.1;
    assert_eq!(today["tokens"]["daily"], 1000);
    assert_eq!(ilse.get(JOIN).await.1["shared_ai"], true);
}

#[tokio::test]
async fn a_member_takes_no_count_along() {
    let mut world = World::open().await;
    let (_, user) = world.visitor(ILSE).await;
    sqlx::query("INSERT INTO token_usage VALUES (?, 20809, 7, 7)")
        .bind(user.id)
        .execute(&world.inn.db)
        .await
        .unwrap();
    let mut db = world.inn.db.acquire().await.unwrap();
    usage::forget_unlimited(&mut db).await.unwrap();
    drop(db);
    let counted = "SELECT count(*) FROM token_usage";
    assert_eq!(world.number(counted).await, 1);
    let member = json!({ "id": user.id, "visitor": false });
    assert_eq!(world.desk.post(VISITOR, member).await.0, 204);
    assert_eq!(world.number(counted).await, 0);
}

#[tokio::test]
async fn visitors_have_less_room_and_publish_only_if_allowed() {
    let mut world = World::open().await;
    world.set("storage_mb", 1).await;
    assert_eq!(world.save("storage_mb", 0).await, 400);
    let (mut ilse, _) = world.visitor(ILSE).await;
    let invite = invites::create(&world.inn.db, "").await.unwrap();
    let (mut wren, _) = world.joined(invite.expose(), "wren@inn.example").await;

    for (browser, status) in [(&mut ilse, 507), (&mut wren, 204)] {
        let account = browser.get("/api/auth/session").await.1;
        let vault = account["vault"].as_str().unwrap().parse().unwrap();
        let sealed = sealed_in(vault, 1 << 19, 5);
        let write = |_| {
            use base64::Engine;
            let blob = base64::prelude::BASE64_STANDARD.encode(&sealed);
            json!({ "id": Uuid::new_v4(), "collection": "chat", "parent": null, "base_version": 0, "blob": blob })
        };
        let writes: Vec<Value> = (0..2).map(write).collect();
        let answer = browser
            .post("/api/records/batch", json!({ "writes": writes }))
            .await;
        assert_eq!(answer.0, status, "{:?}", answer.1);
    }

    // Every route that sends something to the library is one of the two kinds. In
    // tests/library.rs those of the second refuse whoever may not publish.
    let mut code = String::new();
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/src/library");
    common::routes::sources(folder.as_ref(), &mut code);
    let code: String = code.split_whitespace().collect();
    let found: Vec<&str> = code
        .split(".route(\"/")
        .skip(1)
        .filter_map(|call| common::routes::arguments(call).split_once("\","))
        .filter(|(_, handlers)| !handlers.starts_with("get("))
        .map(|(path, _)| path)
        .collect();
    assert_eq!(found.len(), 10, "{found:?}");
    let free = [
        "creators/delete",
        "item",
        "picture",
        "pictures/discard",
        "report",
        "withdraw",
    ];
    let shut = ["creators/add", "creators/rename", "pictures", "publish"];
    let known = [&free[..], &shut[..]].concat();
    for route in &found {
        assert!(known.contains(route), "can a visitor publish with {route}?");
    }
    let pen = json!({ "name": "Quiet Ink" });
    assert_eq!(
        ilse.post("/api/library/creators/add", pen.clone()).await.0,
        403
    );
    assert_eq!(ilse.get("/api/library/mine").await.1["stopped"], true);
    assert_eq!(ilse.get("/api/library/catalogue").await.0, 200);
    world.set("publish", true).await;
    assert_eq!(ilse.get("/api/library/mine").await.1["stopped"], false);
    assert_eq!(ilse.post("/api/library/creators/add", pen).await.0, 200);
}
