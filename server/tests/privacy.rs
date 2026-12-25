//! Proof that content stays out of the logs and off the disk.
//!
//! Keep this the only test in the file. It captures the log of the whole
//! process, including database worker threads.

#[allow(dead_code)]
mod common;

use std::{
    fs,
    io::{self, Write},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Router,
    body::Body,
    http::{Method, Request, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use common::{
    Browser, Inn, ORIGIN, agreement, blob,
    comfy::{self, Mood},
    inn, key, lock, new_inn,
    passkey::{self, SoftPasskey},
    post::Post,
    service, set_up_admin, set_up_server, sign_up_body, signed, totp, user,
};
use hkdf::Hkdf;
use http_body_util::BodyExt;
use inn_protocol::{
    BOX_FORMAT, BOX_OVERHEAD, INVITE_FORMAT, INVITE_OVERHEAD, ModelPurpose, ProviderKind,
    SEALED_FORMAT, SEALED_OVERHEAD, SHARE_FORMAT, SHARE_OVERHEAD,
};
use inn_vault::{MESSAGE_COLLECTION, Place};
use innkeeper_server::{
    auth::{admin, invites},
    logging,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use uuid::Uuid;

const MARK: &str = "zebra-marker-7731";
const EMAIL_MARK: &str = "heron-marker-5502";
/// Inside the sign-in half of a password, and inside an admin's password.
const PROOF_MARK: &str = "otter-marker-4410";
/// The admin's key for an AI service.
const SERVICE_KEY: &str = "sk-walrus-5520";

const ADDRESS: &str = "203.0.113.77";

/// In what someone publishes, which may be stored but not logged.
const PUBLIC_MARK: &str = "badger-marker-2264";
/// Three by two pixels.
const PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";

/// Collects everything written to the log.
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// One that works, two that fail and one that is cancelled.
async fn pictures(inn: &Inn, user: &common::User) {
    let marked = [&b"\x89PNG\r\n\x1a\n"[..], MARK.as_bytes()].concat();
    let picture = json!({ "b64_json": BASE64_STANDARD.encode(&marked), "revised_prompt": MARK });
    for (status, reply) in [
        (200, json!({ "data": [picture] })),
        (200, json!({ "data": [{ "url": MARK }] })),
        (400, json!({ "error": { "message": MARK } })),
    ] {
        let fake = service::start(status, reply.to_string()).await;
        let purpose = ModelPurpose::Pictures;
        let kind = ProviderKind::OpenaiCompatible;
        let model = service::offer_for(inn, purpose, kind, &fake.address).await;
        let body = service::picture_body(&model, MARK);
        let request = service::request_to("/api/relay/picture", user, body);
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200);
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        assert!(fake.last_body().contains(MARK));
        assert_eq!(answer.ends_with(&marked), reply["data"][0] == picture);
        // Its place is free a moment after the last byte.
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    let (sender, mut asked) = tokio::sync::mpsc::channel(1);
    let stuck = Router::new().fallback(async move |body: String| {
        sender.send(body).await.unwrap();
        std::future::pending::<()>().await;
    });
    let address = service::serve(stuck).await;
    let kind = ProviderKind::OpenaiCompatible;
    let model = service::offer_for(inn, ModelPurpose::Pictures, kind, &address).await;
    let body = service::picture_body(&model, MARK);
    let request = service::request_to("/api/relay/picture", user, body);
    let response = inn.app.clone().oneshot(request).await.unwrap();
    assert!(asked.recv().await.unwrap().contains(MARK));
    drop(response);
    tokio::time::sleep(Duration::from_millis(50)).await;

    for mood in [Mood::Works, Mood::Breaks, Mood::Refuses, Mood::Hangs] {
        let comfy = comfy::start(mood, &marked).await;
        let model = comfy::offer(inn, &comfy.address, &comfy::workflow()).await;
        let body = service::picture_body(&model, MARK);
        let request = service::request_to("/api/relay/picture", user, body);
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200);
        if mood != Mood::Hangs {
            let answer = response.into_body().collect().await.unwrap().to_bytes();
            assert_eq!(answer.ends_with(&marked), mood == Mood::Works);
        } else {
            while comfy.bodies().is_empty() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            drop(response);
        }
        assert!(comfy.bodies()[0].to_string().contains(MARK));
        while !comfy.is_clean() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// One that works, three that fail, and the list of voices.
async fn speech(inn: &Inn, user: &common::User) {
    let sound = format!("ID3{MARK}");
    for (status, reply) in [
        (200, sound.clone()),
        (200, format!("<p>{MARK}</p>")),
        (400, json!({ "error": { "message": MARK } }).to_string()),
        (
            400,
            json!({ "error": { "code": "content_filter" } }).to_string(),
        ),
    ] {
        let fake = service::start(status, reply.clone()).await;
        let kind = ProviderKind::OpenaiCompatible;
        let model = service::offer_for(inn, ModelPurpose::Speech, kind, &fake.address).await;
        let request =
            service::request_to("/api/relay/speak", user, service::speak_body(&model, MARK));
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200);
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        assert!(fake.last_body().contains(MARK));
        let whole = answer.ends_with(sound.as_bytes());
        assert_eq!(whole, reply == sound);
        assert_eq!(String::from_utf8_lossy(&answer).contains(MARK), whole);

        let body = json!({ "model": model.id, "reader": model.reader }).to_string();
        let request = Request::post(format!("/api/relay/voices?q={MARK}"))
            .header(header::ORIGIN, ORIGIN)
            .header(header::COOKIE, &user.cookie)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body))
            .unwrap();
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200);
    }
}

/// Sends marked text through every place a request can carry it. New routes
/// must be added here with a call that succeeds: `routes::assert_all_answered`
/// fails until they are.
#[tokio::test]
async fn nothing_a_user_sends_reaches_the_logs_or_the_disk() {
    let log = Captured::default();
    let writer = log.clone();
    logging::start(move || writer.clone());

    let inn = inn(false).await;
    for path in ["/api/health", "/api", "/admin/api", "/admin", ""] {
        for method in [
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::from_bytes(MARK.as_bytes()).unwrap(),
        ] {
            let request = Request::builder()
                .method(method)
                .uri(format!("{path}/{MARK}?q={MARK}"))
                .header(header::ORIGIN, ORIGIN)
                .header(header::COOKIE, format!("__Host-innkeeper={MARK}"))
                .header(header::AUTHORIZATION, format!("Bearer {MARK}"))
                .header(header::USER_AGENT, MARK)
                .body(Body::from(format!("{{\"text\":\"{MARK}\"}}")))
                .unwrap();
            inn.app.clone().oneshot(request).await.unwrap();
        }
    }

    // The relay: a reply, and a refusal, that both quote the prompt.
    let user = &user(&inn).await;
    for (status, reply) in [
        (
            200,
            format!(
                "data: {{\"choices\":[{{\"delta\":{{\"content\":\"{MARK}\"}},\"finish_reason\":\"stop\"}}]}}\n\ndata: [DONE]\n\n"
            ),
        ),
        (200, format!("data: {{\"broken {MARK}\n\n")),
        (
            400,
            format!("{{\"error\":{{\"message\":\"cannot answer: {MARK}\"}}}}"),
        ),
        (500, format!("<p>{MARK}</p>")),
        // Refused for its content, at once and in the middle.
        (
            400,
            "{\"error\":{\"code\":\"content_filter\",\"message\":\"no\"}}".into(),
        ),
        (
            403,
            "{\"error\":{\"message\":\"violates content_filter\"}}".into(),
        ),
        (
            200,
            "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"content_filter\"}]}\n\n".into(),
        ),
    ] {
        let fake = service::start(status, reply.clone()).await;
        let model = service::offer(&inn, &fake, SERVICE_KEY).await;
        let body = service::chat_body(&model, MARK);
        let request = service::request(user, body);
        let response = inn.app.clone().oneshot(request).await.unwrap();
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        let answer = String::from_utf8(answer.to_vec()).unwrap();
        // Proves the text really went out and came back.
        assert!(fake.last_body().contains(MARK));
        if reply.contains("content_filter") {
            assert!(answer.contains("\"refused\""));
        } else if reply.contains("choices") {
            assert!(answer.contains(MARK));
        }
    }
    // The small AI that directs a scene. Its answer names what it was given.
    let named = json!({ "Ash": 0.25, format!("Wren {MARK}"): 0.75 });
    for (status, reply) in [
        (
            200,
            json!({ "answers": { "q1": { "probabilities": named }, "q2": { "noul": 1 } } }),
        ),
        (200, json!({ "broken": MARK })),
        (400, json!({ "error": MARK })),
        (400, json!({ "error": { "code": "content_filter" } })),
    ] {
        let fake = service::start(status, reply.to_string()).await;
        let kind = ProviderKind::OpenaiCompatible;
        let model = service::offer_decider(&inn, kind, &fake.address).await;
        let body = service::decide_body(&model, MARK);
        let request = service::request_to("/api/relay/decide", user, body);
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200);
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        let answer = String::from_utf8(answer.to_vec()).unwrap();
        assert!(fake.last_body().contains(MARK) && !answer.contains(MARK));
        let answered = reply.get("answers").is_some();
        assert_eq!(answer.contains("[0.75,0.25]"), answered, "{answer}");
    }
    pictures(&inn, user).await;
    speech(&inn, user).await;
    for path in ["chat", "decide", "picture", "speak", "voices"] {
        let path = &format!("/api/relay/{path}");
        let body = format!("{{\"model\":\"{MARK}\"}}");
        let broken = service::request_to(path, user, body);
        inn.app.clone().oneshot(broken).await.unwrap();
    }
    for path in ["models", "usage"] {
        let asked = Request::get(format!("/api/relay/{path}?q={MARK}"))
            .header(header::COOKIE, &user.cookie)
            .body(Body::from(MARK))
            .unwrap();
        let response = inn.app.clone().oneshot(asked).await.unwrap();
        assert_eq!(response.status(), 200, "{path}");
    }

    for path in ["/api/health", "/admin/api/health"] {
        let request = Request::builder()
            .uri(format!("{path}?q={MARK}"))
            .header(header::COOKIE, format!("session={MARK}"))
            .header(header::USER_AGENT, MARK)
            .body(Body::from(MARK))
            .unwrap();
        let response = inn.app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), 200, "{path}");
    }
    refused_account_calls(&mut from_afar(Browser::new(&inn))).await;
    real_account_calls(&inn).await;
    library_calls(&inn).await;
    share_calls(&inn).await;
    together_calls(&inn).await;
    refused_admin_calls(&mut from_afar(Browser::admin(&inn))).await;
    let (code, backup) = real_admin_calls(&inn).await;
    let moved = move_to_a_new_server(&code, &backup).await;
    let mut tokens = use_email(&inn).await;
    tokens.push(code);
    let (new, secrets) = set_up_new_servers().await;
    tokens.extend(secrets);

    // The record store, as a signed-in user. Text that skipped the vault must be
    // turned away, and ids must stay out of the log.
    let app = inn.signed_in().await;
    let id = Uuid::new_v4();
    let write = |blob: &[u8]| {
        json!({ "writes": [{
            "id": id, "collection": "message", "parent": null, "base_version": 0,
            "blob": BASE64_STANDARD.encode(blob),
        }]})
        .to_string()
        .into_bytes()
    };
    let sealed = [0x21; SEALED_OVERHEAD + 256];
    let long = MARK.repeat(5000);
    let ids = id.to_string();
    let query = json!({ "collection": "chat", "parent": id, "before": null, "limit": null });
    for (method, path, picture, body, status) in [
        ("GET", "/api/records/changes", MARK, vec![], 200),
        (
            "GET",
            "/api/records/changes?since=zebra-marker-7731",
            MARK,
            vec![],
            400,
        ),
        (
            "POST",
            "/api/records/list",
            MARK,
            json!({ "parent": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/records/list",
            MARK,
            query.to_string().into(),
            200,
        ),
        ("POST", "/api/records/batch", MARK, MARK.into(), 400),
        (
            "POST",
            "/api/records/batch",
            MARK,
            json!({ "writes": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/records/batch",
            MARK,
            write(MARK.as_bytes()),
            400,
        ),
        (
            "POST",
            "/api/records/batch",
            MARK,
            write(long.as_bytes()),
            400,
        ),
        (
            "POST",
            "/api/records/batch",
            MARK,
            write(&long.as_bytes()[..SEALED_OVERHEAD + 256]),
            400,
        ),
        ("POST", "/api/records/batch", MARK, write(&sealed), 204),
        ("POST", "/api/records/batch", MARK, write(&sealed), 409),
        ("PUT", "/api/blobs", MARK, sealed.to_vec(), 400),
        ("PUT", "/api/blobs", &ids, long.clone().into(), 400),
        ("PUT", "/api/blobs", &ids, sealed.to_vec(), 204),
        (
            "POST",
            "/api/blobs/list",
            MARK,
            json!({ "after": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/blobs/list",
            MARK,
            json!({ "after": id }).to_string().into(),
            200,
        ),
        (
            "POST",
            "/api/blobs/get",
            MARK,
            json!({ "id": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/blobs/get",
            MARK,
            json!({ "id": id }).to_string().into(),
            200,
        ),
        (
            "POST",
            "/api/blobs/keep",
            MARK,
            json!({ "record": MARK, "version": 1, "keep": [MARK] })
                .to_string()
                .into(),
            400,
        ),
        (
            "POST",
            "/api/blobs/keep",
            MARK,
            json!({ "record": id, "version": 1, "keep": [id], "note": MARK })
                .to_string()
                .into(),
            204,
        ),
        (
            "POST",
            "/api/blobs/delete",
            MARK,
            json!({ "id": MARK }).to_string().into(),
            400,
        ),
        (
            "POST",
            "/api/blobs/delete",
            MARK,
            json!({ "id": id }).to_string().into(),
            204,
        ),
    ] {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::ORIGIN, ORIGIN)
            .header("x-picture-id", picture)
            .header("x-record-id", &ids)
            .body(Body::from(body))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), status, "{method} {path}");
    }

    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("request"), "the log was not captured");
    assert!(logged.contains("an AI service failed"));
    // Not even that a service refused a chat for its content.
    assert!(!logged.to_lowercase().contains("refused"));
    let marks = [
        MARK,
        EMAIL_MARK,
        PROOF_MARK,
        SERVICE_KEY,
        ADDRESS,
        PUBLIC_MARK,
        &ids,
        &id.simple().to_string(),
    ];
    for mark in marks.into_iter().chain(tokens.iter().map(String::as_str)) {
        common::leaks::assert_absent("the log", logged.as_bytes(), mark);
    }
    common::routes::assert_all_answered(&logged);
    common::entries::assert_all_known(&logged);
    // The code of a new server may be logged, and only once.
    assert!(
        !logged.contains("#setup="),
        "links are only for the terminal"
    );
    let codes: Vec<_> = logged
        .lines()
        .filter(|l| l.contains("setup code: "))
        .collect();
    assert_eq!(codes.len(), 1, "only a code that the server made is logged");
    let code = codes[0].split("setup code: ").nth(1).unwrap().trim();
    assert_eq!(logged.matches(code).count(), 1);

    let data = |inn: &Inn| fs::read_dir(inn.dir.path().join("data")).unwrap();
    for entry in data(&inn).chain(data(&new)).chain(data(&moved)) {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        // An email may be stored. What someone writes may not, and neither may
        // the half of a password that signs in, or a visitor's address.
        // Links from emails are stored only as hashes.
        let marks = [MARK, PROOF_MARK, SERVICE_KEY, ADDRESS];
        for mark in marks.into_iter().chain(tokens.iter().map(String::as_str)) {
            common::leaks::assert_absent(&path.display().to_string(), &bytes, mark);
        }
    }
}

/// Sets up a server with a code of the owner's, and starts one that has to make
/// its own. Returns the first with what must not be found in it or in the log.
async fn set_up_new_servers() -> (Inn, Vec<String>) {
    let code = format!("{MARK} seven brass kettles");
    let new = new_inn(false, |config| {
        config.setup_code = Some(code.clone().into())
    })
    .await;
    let mut page = from_afar(Browser::new(&new));
    assert_eq!(page.get("/admin/api/setup").await.0, 200);
    let begin = "/admin/api/setup/begin";
    let wrong = page.post(begin, json!({ "code": MARK })).await;
    assert_eq!(wrong.0, 401);
    page.setup = Some(MARK.into());
    for step in ["start", "finish"] {
        let path = format!("/admin/api/setup/account/{step}");
        let body = json!({ "email": MARK, "password": MARK, "totp": MARK });
        assert_eq!(page.post(&path, body).await.0, 404);
    }
    bring_back(&mut page, &code).await;
    let email = format!("{EMAIL_MARK}@desk.example");
    let (status, _) = set_up_server(&mut page, &code, &email).await;
    assert_eq!(status, 200);
    new_inn(false, |config| config.setup_code = None).await;
    (new, vec![code, page.setup.unwrap()])
}

/// Hands over something that is not a backup, with a code that is none.
async fn bring_back(page: &mut Browser, code: &str) {
    let begun = page.post("/admin/api/setup/begin", json!({ "code": code }));
    page.setup = Some(begun.await.1["token"].as_str().unwrap().into());
    let restore = "/admin/api/setup/restore";
    let start = json!({ "bytes": MARK.len() });
    let step = |name: &str| format!("{restore}/{name}");
    assert_eq!(page.post(&step("start"), start).await.0, 204);
    for (offset, expected) in [(MARK, 400), ("0", 204)] {
        let piece = step(&format!("piece/{offset}"));
        let sent = page.send_bytes(Method::PUT, &piece, MARK.into()).await;
        assert_eq!(sent.0, expected);
    }
    let open = page.post(&step("open"), json!({ "code": MARK })).await;
    assert!(open.0 >= 400, "{open:?}");
    assert_eq!(page.get(restore).await.0, 200);
    assert_eq!(page.post(&step("use"), json!({})).await.0, 409);
    assert_eq!(page.post(&step("cancel"), json!({})).await.0, 204);
}

/// Brings back a backup that holds everything the calls before it left.
async fn move_to_a_new_server(restore_code: &str, file: &[u8]) -> Inn {
    let new = new_inn(false, |_| {}).await;
    let mut page = from_afar(Browser::new(&new));
    let begun = page.post(
        "/admin/api/setup/begin",
        json!({ "code": common::SETUP_CODE }),
    );
    page.setup = Some(begun.await.1["token"].as_str().unwrap().into());
    let restore = "/admin/api/setup/restore";
    let step = |name: &str| format!("{restore}/{name}");
    let start = json!({ "bytes": file.len(), "note": MARK });
    assert_eq!(page.post(&step("start"), start).await.0, 204);
    for (number, part) in file.chunks(1 << 20).enumerate() {
        let piece = step(&format!("piece/{}", number << 20));
        let sent = page.send_bytes(Method::PUT, &piece, part.to_vec()).await;
        assert_eq!(sent.0, 204);
    }
    let right = json!({ "code": restore_code, "note": MARK });
    assert_eq!(page.post(&step("open"), right).await.0, 202);
    loop {
        let now = page.get(restore).await.1;
        if now["state"] != "checking" {
            assert_eq!(now["state"], "ready", "{now}");
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let used = page.post(&step("use"), json!({ "note": MARK })).await;
    assert_eq!(used.0, 204);
    new
}

/// A browser whose address the proxy reports, so that the server knows it.
fn from_afar(mut browser: Browser) -> Browser {
    browser.address = Some(ADDRESS.into());
    browser
}

/// Every accounts route that reads a body, with the mark in each field.
async fn refused_account_calls(browser: &mut Browser) {
    let marked = json!({
        "ticket": MARK, "credential": { "id": MARK }, "passkey": MARK, "token": MARK, "up_to": MARK, "allowed": MARK, "code": MARK, "invite": MARK, "email": MARK, "proof": MARK, "adult": MARK, "terms": MARK, "agreement": { "adult": MARK, "terms": MARK }, "id": MARK,
        "trust_device": MARK, "keys": MARK,
        "key": { "id": MARK, "vault": MARK, "kind": MARK, "blob": MARK },
        "password": { "kdf": MARK, "salt": MARK, "proof": MARK },
    });
    for path in [
        "/api/auth/invite",
        "/api/auth/join/ask",
        "/api/auth/sign-up",
        "/api/auth/password/hint",
        "/api/auth/password/sign-in",
        "/api/auth/password/change",
        "/api/auth/confirm/password",
        "/api/auth/recovery/change",
        "/api/auth/sessions/end",
        "/api/auth/second-factor",
        "/api/auth/authenticator/finish",
        "/api/auth/passkey/join/start",
        "/api/auth/passkey/join/made",
        "/api/auth/passkey/sign-in",
        "/api/auth/passkeys/add/finish",
        "/api/auth/passkeys/key",
        "/api/auth/passkeys/remove",
        "/api/auth/confirm/passkey",
        "/api/auth/email/start",
        "/api/auth/email/check",
        "/api/auth/email/confirm",
        "/api/auth/reset/request",
        "/api/auth/reset/check",
        "/api/auth/reset/finish",
        "/api/auth/reset/allow",
        "/api/auth/start-fresh",
        "/api/auth/vault/change",
        "/api/auth/vault/prepare",
        "/api/auth/vault/show",
        "/api/auth/terms",
        "/api/auth/notices/read",
    ] {
        let status = browser.post(path, marked.clone()).await.0;
        assert!((400..500).contains(&status), "{path}");
    }
    let status = browser.put("/api/auth/session/key", marked).await.0;
    assert!((400..500).contains(&status));
}

/// Every accounts route used for real. The email and the sign-in half carry
/// marks of their own, and each body carries the content mark in a field that
/// the server does not know.
async fn real_account_calls(inn: &Inn) {
    let email = format!("{EMAIL_MARK}@inn.example");
    let mut proof = PROOF_MARK.as_bytes().to_vec();
    proof.resize(32, 0);
    let proof = BASE64_STANDARD.encode(proof);

    let post = async |browser: &mut Browser, path: &str, mut body: Value| {
        body["note"] = MARK.into();
        let (status, answer) = browser.post(&format!("/api/auth/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
        answer
    };
    let mut browser = from_afar(Browser::new(inn));
    let invite = invites::create(&inn.db, "").await.unwrap();
    post(&mut browser, "invite", json!({ "invite": invite.expose() })).await;
    let mut sign_up = sign_up_body(invite.expose(), &email);
    sign_up["password"]["proof"] = proof.clone().into();
    sign_up["vault_proof"] = proof.clone().into();
    let account = post(&mut browser, "sign-up", sign_up).await;
    let vault: Uuid = account["account"]["vault"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    post(&mut browser, "terms", agreement()).await;
    // Again as a signed-in user, whose bodies are read further.
    refused_account_calls(&mut browser).await;

    post(&mut browser, "password/hint", json!({ "email": email })).await;
    let show = json!({ "vault": vault, "proof": proof });
    post(&mut browser, "vault/show", show).await;
    let sign_in = json!({ "email": email, "proof": proof, "trust_device": true });
    let mut other = from_afar(Browser::new(inn));
    post(&mut other, "password/sign-in", sign_in.clone()).await;
    let answer = browser.get("/api/auth/sessions").await;
    assert_eq!(answer.0, 200);
    let sessions = answer.1;
    let sessions = sessions.as_array().unwrap();
    let elsewhere = sessions.iter().find(|s| s["current"] == false).unwrap();
    post(
        &mut browser,
        "sessions/end",
        json!({ "id": elsewhere["id"] }),
    )
    .await;
    post(&mut browser, "sessions/end-others", json!({})).await;

    let copy = json!({ "key": { "vault": vault, "blob": blob(5, 95) }, "note": MARK });
    assert_eq!(browser.put("/api/auth/session/key", copy).await.0, 204);
    assert_eq!(browser.get("/api/auth/session").await.0, 200);

    post(&mut browser, "confirm/password", json!({ "proof": proof })).await;
    let recovery = json!({ "key": key("recovery", vault, 6) });
    post(&mut browser, "recovery/change", recovery).await;
    let change = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": proof },
        "key": key("password", vault, 6),
    });
    post(&mut browser, "password/change", change).await;

    let start = post(&mut browser, "authenticator/start", json!({})).await;
    let secret = start["secret"].as_str().unwrap();
    let finish = json!({ "ticket": start["ticket"], "code": totp(secret, 0) });
    let on = post(&mut browser, "authenticator/finish", finish).await;
    let answer = post(&mut other, "password/sign-in", sign_in.clone()).await;
    let backup = &on["backup_codes"][0];
    let code = json!({ "ticket": answer["ticket"], "code": backup });
    post(&mut other, "second-factor", code).await;
    post(&mut browser, "authenticator/stop", json!({})).await;
    use_passkeys(&mut browser, vault).await;
    join_with_a_passkey(inn).await;
    post(&mut browser, "sign-out", json!({})).await;

    // A wrong password and a taken email take other paths through the code.
    let mut wrong = sign_in;
    wrong["proof"] = blob(9, 32).into();
    assert_eq!(
        browser.post("/api/auth/password/sign-in", wrong).await.0,
        401
    );
    let invite = invites::create(&inn.db, "").await.unwrap();
    let taken = sign_up_body(invite.expose(), &email);
    assert_eq!(browser.post("/api/auth/sign-up", taken).await.0, 409);
}

/// Every library route, first refused with the content mark and then for real
/// with the mark for published text.
async fn library_calls(inn: &Inn) {
    let mut reader = Browser::new(inn);
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), "reader@inn.example");
    assert_eq!(reader.post("/api/auth/sign-up", body).await.0, 200);

    let marked = json!({ "id": MARK, "name": MARK, "reason": MARK, "update": MARK });
    for path in [
        "item",
        "picture",
        "report",
        "creators/add",
        "creators/rename",
        "creators/delete",
        "withdraw",
        "pictures/discard",
        "publish",
    ] {
        let path = format!("/api/library/{path}");
        assert_eq!(reader.post(&path, marked.clone()).await.0, 400, "{path}");
    }
    let pictures = "/api/library/pictures";
    let bytes = MARK.as_bytes().to_vec();
    assert_eq!(reader.send_bytes(Method::PUT, pictures, bytes).await.0, 400);
    let wrong = format!("/api/library/catalogue?since={MARK}");
    assert_eq!(reader.get(&wrong).await.0, 400);

    let mut uploaded = Vec::new();
    for _ in 0..3 {
        let bytes = BASE64_STANDARD.decode(PICTURE).unwrap();
        let (status, answer) = reader.send_bytes(Method::PUT, pictures, bytes).await;
        assert_eq!(status, 200);
        let answer: Value = serde_json::from_slice(&answer).unwrap();
        uploaded.push(json!({ "id": answer["id"] }));
    }
    let pen = json!({ "name": PUBLIC_MARK });
    let (status, pen) = reader.post("/api/library/creators/add", pen).await;
    assert_eq!(status, 200);
    let mut item = json!({
        "update": null, "creator": pen["id"], "level": "edge", "themes": [PUBLIC_MARK],
        "pictures": [uploaded[0]["id"]], "note": PUBLIC_MARK,
        "story": { "kinds": [], "body": "lorebook", "books": [{
            "name": PUBLIC_MARK, "summary": PUBLIC_MARK, "picture": 0,
            "tags": [PUBLIC_MARK], "look_back": null, "owner": null, "pieces": [],
        }] },
    });
    let (status, published) = reader.post("/api/library/publish", item.clone()).await;
    assert_eq!(status, 200);
    // One more, which waits for the admin with an open report.
    let other = json!({ "name": "badger marker 5512" });
    let (status, other) = reader.post("/api/library/creators/add", other).await;
    assert_eq!(status, 200);
    item["creator"] = other["id"].clone();
    item["pictures"] = json!([uploaded[2]["id"]]);
    // A map this time.
    item["story"] = json!({ "kinds": [], "books": [], "body": { "map": {
        "name": PUBLIC_MARK, "summary": PUBLIC_MARK, "picture": 0, "tags": [PUBLIC_MARK],
        "places": [{ "named": PUBLIC_MARK }], "own": [],
        "maps": [{
            "name": PUBLIC_MARK, "inside": null, "distance": "far", "look": "drawn",
            "theme": { "from": "", "name": PUBLIC_MARK, "colours": [], "forms": [] },
            "floors": [{ "name": PUBLIC_MARK }], "stairs": [],
            "spots": [{ "place": 0, "at": [1, 1], "floor": 0 }], "within": [], "ways": [],
            "shapes": [], "things": [], "sown": [],
        }],
    } } });
    let (status, waiting) = reader.post("/api/library/publish", item.clone()).await;
    assert_eq!(status, 200);
    let report = json!({ "id": waiting["id"], "reason": "other" });
    let status = reader.post("/api/library/report", report).await.0;
    assert_eq!(status, 204);
    item["private_note"] = MARK.into();
    assert_eq!(reader.post("/api/library/publish", item).await.0, 400);

    for path in ["catalogue?since=0", "mine"] {
        assert_eq!(reader.get(&format!("/api/library/{path}")).await.0, 200);
    }
    let id = json!({ "id": published["id"] });
    for (path, body) in [
        ("item", id.clone()),
        ("picture", uploaded[0].clone()),
        ("pictures/discard", uploaded[1].clone()),
        (
            "report",
            json!({ "id": published["id"], "reason": "other" }),
        ),
        (
            "creators/rename",
            json!({ "id": pen["id"], "name": "badger marker 2264" }),
        ),
        ("withdraw", id),
        ("creators/delete", json!({ "id": pen["id"] })),
    ] {
        let (status, _) = reader.post(&format!("/api/library/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
    }
}

/// Every share route, first refused and then for real. The secret, what is made
/// from it and the token all carry the content mark.
async fn share_calls(inn: &Inn) {
    let app = inn.signed_in().await;
    let send = async |method: &str, path: &str, hash: &str, body: Vec<u8>| {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/shares{path}"))
            .header(header::ORIGIN, ORIGIN)
            .header("x-find-hash", hash)
            .body(Body::from(body))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        (status, body.to_vec())
    };
    let marked = json!({ "id": MARK, "find": MARK, "token": MARK }).to_string();
    for path in ["", "/stop", "/open", "/done", "/report"] {
        let body = marked.clone().into_bytes();
        assert_eq!(send("POST", path, MARK, body).await.0, 400, "{path}");
    }

    let mut secret = MARK.as_bytes().to_vec();
    secret.resize(32, 0);
    let mut copy = vec![0; SHARE_OVERHEAD + 256];
    copy[0] = SHARE_FORMAT;
    Hkdf::<Sha256>::new(None, &secret)
        .expand(b"innkeeper/v1/share-check", &mut copy[1..33])
        .unwrap();
    let hash = BASE64_STANDARD.encode(Sha256::digest(&secret));
    let text = MARK.repeat(20).into_bytes();
    assert_eq!(send("POST", "", &hash, text).await.0, 400, "not locked");
    assert_eq!(send("POST", "", &hash, copy.clone()).await.0, 200);
    assert_eq!(send("GET", "", MARK, vec![]).await.0, 200);
    let find = json!({
        "find": BASE64_STANDARD.encode(&secret), "token": BASE64_STANDARD.encode(&secret),
    });
    let find = find.to_string().into_bytes();
    assert_eq!(send("POST", "/open", MARK, find.clone()).await.0, 200);
    assert_eq!(send("POST", "/done", MARK, find).await.0, 200);
    let report = [&secret[..], &copy].concat();
    assert_eq!(send("POST", "/report", MARK, report).await.0, 204);

    copy[40] = 1;
    let hash = BASE64_STANDARD.encode([4; 32]);
    let (_, made) = send("POST", "", &hash, copy).await;
    let made: Value = serde_json::from_slice(&made).unwrap();
    let body = json!({ "id": made["id"], "note": MARK }).to_string();
    assert_eq!(send("POST", "/stop", MARK, body.into()).await.0, 204);
}

/// Every route of a story that several people play, first refused and then for
/// real. Whatever is locked, and what finds a link, carries the content mark.
async fn together_calls(inn: &Inn) {
    let mut people = Vec::new();
    for name in ["host", "guest"] {
        let mut browser = Browser::new(inn);
        browser.background = true;
        let invite = invites::create(&inn.db, "").await.unwrap();
        let body = sign_up_body(invite.expose(), &format!("{name}-{EMAIL_MARK}@inn.example"));
        assert_eq!(browser.post("/api/auth/sign-up", body).await.0, 200);
        people.push(browser);
    }
    let mut guest = people.pop().unwrap();
    let mut host = people.pop().unwrap();

    let marked = json!({
        "story": MARK, "player": MARK, "vault": MARK, "find": MARK, "find_hash": MARK,
        "blob": MARK, "players": MARK, "handed": MARK, "writes": MARK, "id": MARK, "tab": MARK,
        "report": MARK, "key": MARK,
    });
    for path in [
        "start",
        "links",
        "links/new",
        "links/stop",
        "links/open",
        "ask",
        "asks",
        "asks/refuse",
        "let-in",
        "key",
        "take-out",
        "leave",
        "erase",
        "end",
        "changes",
        "write",
        "pictures/get",
        "pictures/delete",
        "news",
        "doing",
        "play",
        "report",
    ] {
        let path = format!("/api/together/{path}");
        assert_eq!(host.post(&path, marked.clone()).await.0, 400, "{path}");
    }

    // In the middle of a locked part of the right size. The database keeps those,
    // and may never hold the text itself, so the real calls carry other bytes.
    let (story, vault) = (Uuid::new_v4(), Uuid::new_v4());
    let (me, you) = (Uuid::new_v4(), Uuid::new_v4());
    let locked = |start: &[u8], length: usize, mark: bool| {
        let mut bytes = vec![7; length];
        bytes[..start.len()].copy_from_slice(start);
        if mark {
            bytes[100..100 + MARK.len()].copy_from_slice(MARK.as_bytes());
        }
        BASE64_STANDARD.encode(bytes)
    };
    let sealed = |vault: Uuid, mark: bool| {
        let start = [&[SEALED_FORMAT][..], vault.as_bytes()].concat();
        locked(&start, SEALED_OVERHEAD + 256, mark)
    };
    let boxed = |purpose: u8| locked(&[BOX_FORMAT, purpose], BOX_OVERHEAD + 256, false);
    let post = async |browser: &mut Browser, path: &str, mut body: Value| {
        body["note"] = MARK.into();
        let (status, answer) = browser.post(&format!("/api/together/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
        answer
    };
    let list = |number: u64, vault: Uuid| json!({ "number": number, "blob": sealed(vault, false) });
    let one = json!({ "story": story });
    let start = json!({
        "story": story, "vault": vault, "player": me, "players": list(1, vault),
    });
    post(&mut host, "start", start).await;
    let mut secret = MARK.as_bytes().to_vec();
    secret.resize(32, 0);
    let hash = BASE64_STANDARD.encode(Sha256::digest(&secret));
    let invite = locked(&[INVITE_FORMAT], INVITE_OVERHEAD + 256, false);
    let mut link = json!({ "story": story, "find_hash": hash, "blob": invite });
    post(&mut host, "links/new", link.clone()).await;
    link["find_hash"] = blob(4, 32).into();
    let spare = post(&mut host, "links/new", link).await["id"].clone();
    post(&mut host, "links", one.clone()).await;
    let stop = json!({ "story": story, "id": spare });
    post(&mut host, "links/stop", stop).await;
    let find = BASE64_STANDARD.encode(&secret);
    post(&mut guest, "links/open", json!({ "find": find })).await;
    let ask = json!({ "find": find, "player": you, "blob": boxed(6) });
    post(&mut guest, "ask", ask.clone()).await;
    post(&mut host, "asks", one.clone()).await;
    let player = json!({ "story": story, "player": you });
    post(&mut host, "asks/refuse", player.clone()).await;
    let again = json!({ "story": story, "find_hash": hash, "blob": invite });
    post(&mut host, "links/new", again).await;
    post(&mut guest, "ask", ask).await;
    let let_in = json!({
        "story": story, "player": you, "replaces": 1, "players": list(2, vault),
        "handed": [{ "player": you, "vault": vault, "blob": boxed(7) }],
    });
    post(&mut host, "let-in", let_in).await;
    for browser in [&mut host, &mut guest] {
        assert_eq!(browser.get("/api/together/stories").await.0, 200);
    }

    let (message, picture) = (Uuid::new_v4(), Uuid::new_v4());
    let write = |id: Uuid, kind: &str, blob: String| {
        json!({
            "id": id, "kind": kind, "only": null, "base_version": 0, "removes": false,
            "blob": blob, "for_host": null,
        })
    };
    let batch = |blob: String| {
        json!({
            "story": story, "vault": vault, "seen": 0, "writes": [write(message, "message", blob)],
        })
    };
    // Refused at the last moment, with the marked part in hand.
    let mut late = batch(sealed(vault, true));
    late["seen"] = 5.into();
    assert_eq!(guest.post("/api/together/write", late).await.0, 409);
    let text = BASE64_STANDARD.encode(MARK.repeat(20));
    assert_eq!(guest.post("/api/together/write", batch(text)).await.0, 400);
    post(&mut guest, "write", batch(sealed(vault, false))).await;
    let changes = json!({ "story": story, "private": false, "since": 0 });
    post(&mut host, "changes", changes).await;

    // The one text of a story that the server ever opens. The same key opens the
    // picture.
    let (id, drawing, key) = (Uuid::new_v4(), Uuid::new_v4(), [5; 32]);
    let place = |collection, id| Place {
        vault,
        collection,
        id,
        parent: None,
        version: 1,
    };
    let picture_blob = lock(&key, &place("together/blob", drawing), MARK.as_bytes());
    let content = json!({
        "text": MARK, "name": MARK, "note": MARK,
        "picture": { "id": drawing, "hash": BASE64_STANDARD.encode(Sha256::digest(&picture_blob)) },
    });
    let message_blob = lock(
        &key,
        &place(MESSAGE_COLLECTION, id),
        &signed(you, 1, &content.to_string()),
    );
    let message_blob = BASE64_STANDARD.encode(message_blob);
    let second = json!({
        "story": story, "vault": vault, "seen": 1,
        "writes": [write(id, "message", message_blob.clone())],
    });
    post(&mut guest, "write", second).await;
    let mut report = json!({
        "report": Uuid::new_v4(), "id": id, "version": 1, "key": BASE64_STANDARD.encode(key),
        "blob": message_blob,
        "picture": {
            "key": BASE64_STANDARD.encode(key), "blob": BASE64_STANDARD.encode(picture_blob),
        },
    });
    post(&mut host, "report", report.clone()).await;
    // Refused with the text in hand.
    report["picture"]["key"] = blob(6, 32).into();
    let answer = host.post("/api/together/report", report).await;
    assert_eq!(answer.0, 400);

    let put = async |browser: &Browser, id: &str, data: Vec<u8>| {
        let request = Request::builder()
            .method(Method::PUT)
            .uri("/api/together/pictures")
            .header(header::ORIGIN, ORIGIN)
            .header(header::COOKIE, browser.cookies())
            .header("x-story-id", story.to_string())
            .header("x-picture-id", id)
            .header("x-record-id", message.to_string())
            .body(Body::from(data))
            .unwrap();
        let response = inn.app.clone().oneshot(request).await.unwrap();
        response.status().as_u16()
    };
    let data = BASE64_STANDARD.decode(sealed(vault, false)).unwrap();
    assert_eq!(put(&guest, MARK, data.clone()).await, 400);
    let id = picture.to_string();
    assert!(put(&guest, &id, MARK.into()).await >= 400);
    assert_eq!(put(&guest, &id, data).await, 204);
    let which = json!({ "story": story, "id": picture });
    post(&mut host, "pictures/get", which.clone()).await;
    post(&mut guest, "pictures/delete", which).await;

    let doing = json!({ "story": story, "what": "writing", "on": true });
    post(&mut guest, "doing", doing).await;
    let tab = Uuid::new_v4();
    let listen = json!({ "story": story, "tab": tab, "unseen": false, "note": MARK });
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/together/news")
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, host.cookies())
        .header("x-innkeeper-background", MARK)
        .body(Body::from(listen.to_string()))
        .unwrap();
    let mut news = inn.app.clone().oneshot(request).await.unwrap();
    assert_eq!(news.status(), 200);
    assert!(news.body_mut().frame().await.is_some());
    let play = json!({ "story": story, "tab": tab, "take": false });
    post(&mut host, "play", play).await;

    post(&mut host, "take-out", player.clone()).await;
    post(&mut guest, "erase", player).await;
    let next = Uuid::new_v4();
    let key = json!({
        "story": story, "vault": next, "replaces": 2, "players": list(3, next),
        "lets_in": null, "handed": [], "seen": 2,
        "closing": [write(Uuid::new_v4(), "closing", sealed(vault, false))],
    });
    post(&mut host, "key", key).await;
    post(&mut host, "end", one).await;
    let leave = json!({ "story": story, "erase": true });
    post(&mut host, "leave", leave).await;
}

/// Every admin route that reads a body, with the mark in each field.
async fn refused_admin_calls(desk: &mut Browser) {
    for route in [
        "setup/start",
        "setup/finish",
        "sign-in",
        "confirm",
        "terms",
        "notices/read",
        "admins/remove",
        "passkey/sign-in",
        "passkeys/add/finish",
        "passkeys/remove",
        "confirm/passkey",
    ] {
        // The second email gets further before it is refused.
        for email in [MARK, "nobody@desk.example"] {
            let body = json!({
                "code": MARK, "email": email, "password": format!("{MARK}-password"),
                "totp": MARK, "up_to": MARK, "ticket": MARK, "credential": { "id": MARK },
                "id": MARK, "adult": MARK, "terms": MARK,
                "agreement": { "adult": MARK, "terms": MARK },
            });
            let path = format!("/admin/api/auth/{route}");
            let status = desk.post(&path, body).await.0;
            assert!((400..500).contains(&status), "{path}");
        }
    }
}

/// Every admin route used for real. The server does see an admin's password,
/// so that is marked too. Answers with a restore code, which must not be found
/// anywhere later.
async fn real_admin_calls(inn: &Inn) -> (String, Vec<u8>) {
    let email = format!("{EMAIL_MARK}@desk.example");
    let password = format!("{PROOF_MARK} in the window");
    let post = async |desk: &mut Browser, path: &str, mut body: Value| {
        body["note"] = MARK.into();
        let (status, answer) = desk.post(&format!("/admin/api/auth/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
        answer
    };
    let code = admin::new_setup_code(&inn.state).await.unwrap();
    let mut desk = from_afar(Browser::admin(inn));
    let start = json!({ "code": code.expose() });
    let start = post(&mut desk, "setup/start", start).await;
    let secret = start["secret"].as_str().unwrap();
    let finish = json!({
        "code": code.expose(), "email": email, "password": password, "totp": totp(secret, 0),
        "agreement": agreement(),
    });
    post(&mut desk, "setup/finish", finish).await;
    post(&mut desk, "terms", agreement()).await;
    refused_admin_calls(&mut desk).await;

    assert_eq!(desk.get("/admin/api/auth/session").await.0, 200);
    let confirm = json!({ "password": password, "totp": totp(secret, 30) });
    post(&mut desk, "confirm", confirm).await;
    post(&mut desk, "notices/read", json!({ "up_to": 0 })).await;
    let mut passkey = SoftPasskey::admin(1);
    let start = post(&mut desk, "passkeys/add/start", json!({})).await;
    let credential = passkey.create(&start["options"]);
    let add = json!({ "ticket": start["ticket"], "credential": credential });
    let path = "/admin/api/auth/passkeys/add/finish";
    refused_passkey(&mut desk, path, &add).await;
    let id = post(&mut desk, "passkeys/add/finish", add).await["id"].clone();
    assert_eq!(desk.get("/admin/api/auth/passkeys").await.0, 200);
    for route in ["passkey/sign-in", "confirm/passkey"] {
        let start = post(&mut desk, &format!("{route}/start"), json!({})).await;
        let credential = passkey.get(&start["options"]);
        let answer = json!({ "ticket": start["ticket"], "credential": credential });
        refused_passkey(&mut desk, &format!("/admin/api/auth/{route}"), &answer).await;
        post(&mut desk, route, answer).await;
    }
    post(&mut desk, "passkeys/remove", json!({ "id": id })).await;
    post(&mut desk, "sign-out", json!({})).await;

    // Codes work once, so let the last one work again.
    sqlx::query("UPDATE admins SET totp_step = 0")
        .execute(&inn.db)
        .await
        .unwrap();
    let mut sign_in = json!({ "email": email, "password": password, "totp": totp(secret, 0) });
    post(&mut desk, "sign-in", sign_in.clone()).await;
    let other = format!("other-{EMAIL_MARK}@desk.example");
    set_up_admin(inn, &mut Browser::admin(inn), &other).await;
    let (status, admins) = desk.get("/admin/api/auth/admins").await;
    assert_eq!(status, 200);
    let mut admins = admins.as_array().unwrap().iter();
    let other = admins.find(|a| a["you"] == false).unwrap();
    post(&mut desk, "admins/remove", json!({ "id": other["id"] })).await;
    // Before the next call, which removes someone.
    decide_reports(&mut desk).await;
    use_people(inn, &mut desk).await;
    use_services(&mut desk).await;
    let backup = use_backups(&mut desk).await;
    let change = json!({ "password": format!("{PROOF_MARK} by the door") });
    post(&mut desk, "password/change", change).await;
    post(&mut desk, "sessions/end-others", json!({})).await;
    sign_in["totp"] = "000000".into();
    let refused = desk.post("/admin/api/auth/sign-in", sign_in).await.0;
    assert_eq!(refused, 401);
    backup
}

/// What people reported in `library_calls` and `share_calls`.
async fn decide_reports(desk: &mut Browser) {
    let marked = json!({
        "id": MARK, "level": MARK, "themes": MARK, "reason": MARK, "from": MARK, "stopped": MARK,
        "revision": MARK, "correction": { "id": MARK }, "report": { "id": MARK },
    });
    for path in [
        "library/item",
        "library/picture",
        "library/dismiss",
        "library/correct",
        "library/take-down",
        "library/highest-level",
        "shares/read",
        "shares/close",
        "together/read",
        "together/picture",
        "together/close",
        "users/stop",
    ] {
        let path = format!("/admin/api/{path}");
        assert_eq!(desk.post(&path, marked.clone()).await.0, 400, "{path}");
    }
    let (status, library) = desk.get("/admin/api/library").await;
    assert_eq!(status, 200);
    let entry = &library["reported"][0]["entry"];
    let (status, shares) = desk.get("/admin/api/shares").await;
    assert_eq!(status, 200);
    let (status, together) = desk.get("/admin/api/together").await;
    assert_eq!(status, 200);
    let report = json!({ "id": together[0]["report"], "note": MARK });
    let one = json!({ "id": together[0]["messages"][0]["id"], "note": MARK });
    let read = json!({ "id": shares[0]["id"], "note": MARK });
    let read = read.to_string().into_bytes();
    let (status, copy) = desk
        .send_bytes(Method::POST, "/admin/api/shares/read", read)
        .await;
    assert_eq!(status, 200);
    assert!(copy.starts_with(MARK.as_bytes()), "the secret comes first");
    for (path, body) in [
        ("library/item", json!({ "id": entry["id"] })),
        ("library/picture", json!({ "id": entry["picture"] })),
        (
            "library/correct",
            json!({ "revision": 1, "note": MARK, "correction": {
                "id": entry["id"], "level": "edge", "themes": ["badger marker 9917"],
            } }),
        ),
        (
            "library/highest-level",
            json!({ "level": "nsfw", "note": MARK }),
        ),
        (
            "library/dismiss",
            json!({ "id": entry["id"], "revision": 1, "note": MARK }),
        ),
        (
            "library/take-down",
            json!({ "revision": 1, "report": { "id": entry["id"], "reason": "other" } }),
        ),
        (
            "shares/close",
            json!({ "id": shares[0]["id"], "note": MARK }),
        ),
        ("together/read", report.clone()),
        ("together/picture", one),
        ("together/close", report),
        (
            "users/stop",
            json!({
                "id": library["reported"][0]["account"], "from": "sharing", "stopped": true,
                "note": MARK,
            }),
        ),
    ] {
        let body = body.to_string().into_bytes();
        let path = format!("/admin/api/{path}");
        let status = desk.send_bytes(Method::POST, &path, body).await.0;
        assert!((200..300).contains(&status), "{path} answered {status}");
    }
}

/// AI services. An admin chose the names and the address, so they may be in the
/// database, but like emails they stay out of the log. A key may be in neither.
async fn use_services(desk: &mut Browser) {
    let list = json!({ "data": [{ "id": EMAIL_MARK }], "note": MARK });
    let fake = service::start(200, list.to_string()).await;
    let settings = json!({
        "name": EMAIL_MARK, "kind": "openai_compatible",
        "base_url": format!("{}/{EMAIL_MARK}", fake.address),
    });
    let model = json!({
        "model": EMAIL_MARK, "name": EMAIL_MARK, "purpose": "chat", "context_tokens": null,
        "explicit_allowed": true, "tools": true, "enabled": true, "picture_setup": null,
    });
    let mut bad = settings.clone();
    bad["base_url"] = format!("ftp://{MARK}").into();
    for (path, body) in [
        ("services", json!({ "settings": bad, "key": SERVICE_KEY })),
        (
            "services",
            json!({ "settings": settings, "key": format!("{SERVICE_KEY} {MARK}") }),
        ),
        ("services/change", json!({ "id": MARK })),
        ("models", json!({ "service": MARK })),
        ("director/time", json!({ "model": MARK })),
        ("services/starting", json!({ "job": MARK, "model": null })),
    ] {
        let status = desk.post(&format!("/admin/api/{path}"), body).await.0;
        assert_eq!(status, 400, "{path}");
    }

    let mut post = async |path: &str, mut body: Value| {
        body["note"] = MARK.into();
        let (status, answer) = desk.post(&format!("/admin/api/{path}"), body).await;
        assert!((200..300).contains(&status), "{path} answered {status}");
        answer
    };
    let id = post(
        "services",
        json!({ "settings": settings, "key": SERVICE_KEY }),
    )
    .await["id"]
        .take();
    let key = json!({ "type": "set", "key": SERVICE_KEY });
    let change = json!({ "id": id, "settings": settings, "key": key });
    post("services/change", change).await;
    let found = post("services/available", json!({ "id": id })).await;
    assert_eq!(found["models"][0]["model"], EMAIL_MARK);
    post("services/usage", json!({ "id": id })).await;
    let mut graph = comfy::workflow();
    graph["7"]["_meta"] = json!({ "title": EMAIL_MARK });
    let parts = post("services/workflow", json!({ "graph": graph.to_string() })).await;
    assert!(parts.to_string().contains(EMAIL_MARK));
    post("director/time", json!({ "model": null })).await;
    post("director/add", json!({})).await;
    let added = post("models", json!({ "service": id, "settings": model })).await;
    let change = json!({ "id": added["id"], "settings": model });
    post("models/change", change).await;
    let begins = json!({ "job": "story", "model": added["id"] });
    post("services/starting", begins).await;
    post("models/remove", json!({ "id": added["id"] })).await;
    post("services/remove", json!({ "id": id })).await;
    assert_eq!(desk.get("/admin/api/services").await.0, 200);
}

/// Invites and users, with marks in the note and in the user's email. The
/// link's secret must not reach the log either.
async fn use_people(inn: &Inn, desk: &mut Browser) {
    let long = json!({ "note": MARK.repeat(4) });
    for (path, body) in [
        ("invites", long),
        ("invites", json!({ "note": [MARK] })),
        ("invites/cancel", json!({ "id": MARK })),
        ("users/switch", json!({ "id": MARK, "off": MARK })),
        ("users/visitor", json!({ "id": MARK, "visitor": MARK })),
        ("joining/save", json!({ "open": MARK, "places": MARK })),
        ("users/remove", json!({ "id": MARK })),
        ("users/remove-codes", json!({ "id": MARK })),
        ("users/reset-link", json!({ "id": MARK })),
        ("allowances/tokens", json!({ "user": MARK, "daily": MARK })),
        ("allowances/tokens/clear", json!({ "id": MARK })),
        (
            "allowances/pictures",
            json!({ "user": MARK, "daily": MARK }),
        ),
        ("allowances/pictures/clear", json!({ "id": MARK })),
    ] {
        let status = desk.post(&format!("/admin/api/{path}"), body).await.0;
        assert_eq!(status, 400, "{path}");
    }
    // Admins read notes, so like emails they may be in the database.
    let body = json!({ "note": EMAIL_MARK });
    assert_eq!(desk.post("/admin/api/invites", body).await.0, 200);
    let (status, open) = desk.get("/admin/api/invites").await;
    assert_eq!(status, 200);
    let cancel = json!({ "id": open[0]["id"], "note": MARK });
    let status = desk.post("/admin/api/invites/cancel", cancel).await.0;
    assert_eq!(status, 204);
    // By address: this one is removed at the end, and others are still needed.
    let used =
        sqlx::query("INSERT INTO authenticators SELECT id, x'00', 0 FROM users WHERE email = ?")
            .bind(format!("{EMAIL_MARK}@inn.example"))
            .execute(&inn.db)
            .await
            .unwrap();
    assert_eq!(used.rows_affected(), 1);
    let (status, users) = desk.get("/admin/api/users").await;
    assert_eq!(status, 200);
    assert!(users.to_string().contains(EMAIL_MARK));
    let users = users.as_array().unwrap();
    let id = &users.iter().find(|u| u["authenticator"] == true).unwrap()["id"];
    let own = json!({ "user": id, "daily": 5, "note": MARK });
    for (path, body) in [
        ("tokens", own.clone()),
        ("tokens/clear", json!({ "id": id })),
        ("pictures", own),
        ("pictures/clear", json!({ "id": id })),
    ] {
        let path = format!("/admin/api/allowances/{path}");
        assert_eq!(desk.post(&path, body).await.0, 204, "{path}");
    }
    assert_eq!(desk.get("/admin/api/allowances").await.0, 200);
    for (path, body) in [
        (
            "visitor",
            json!({ "id": id, "visitor": true, "note": MARK }),
        ),
        (
            "visitor",
            json!({ "id": id, "visitor": false, "note": MARK }),
        ),
        ("switch", json!({ "id": id, "off": true, "note": MARK })),
        ("switch", json!({ "id": id, "off": false, "note": MARK })),
        ("remove-codes", json!({ "id": id, "note": MARK })),
        ("remove", json!({ "id": id, "note": MARK })),
    ] {
        let path = format!("/admin/api/users/{path}");
        assert_eq!(desk.post(&path, body).await.0, 204, "{path}");
    }
}

/// The restore code must stay out of the log and the database like a password.
async fn use_backups(desk: &mut Browser) -> (String, Vec<u8>) {
    let post = async |desk: &mut Browser, path: &str, body: Value| {
        let (status, answer) = desk.post(&format!("/admin/api/backups{path}"), body).await;
        (status, answer)
    };
    for (path, body) in [
        ("/code/confirm", json!({ "code": MARK })),
        ("/settings", json!({ "nightly": MARK })),
    ] {
        assert_eq!(post(desk, path, body).await.0, 400, "{path}");
    }
    assert_eq!(post(desk, "/remove", json!({ "name": MARK })).await.0, 404);
    let missing = desk.get(&format!("/admin/api/backups/{MARK}")).await;
    assert_eq!(missing.0, 404);

    let (status, made) = post(desk, "/code", json!({ "note": MARK })).await;
    assert_eq!(status, 200);
    let code = made["code"].as_str().unwrap().to_owned();
    assert_eq!(post(desk, "/code/confirm", made).await.0, 204);
    let settings = json!({ "nightly": false, "hour": 3, "keep_days": 14, "note": MARK });
    assert_eq!(post(desk, "/settings", settings).await.0, 204);
    assert_eq!(post(desk, "/make", json!({ "note": MARK })).await.0, 202);
    let copy = loop {
        let (status, now) = desk.get("/admin/api/backups").await;
        assert_eq!((status, &now["failed"]), (200, &Value::Null));
        if now["working"] == false {
            break now["copies"][0].clone();
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    let path = format!("/admin/api/backups/{}", copy["name"].as_str().unwrap());
    let (status, file) = desk.send_bytes(Method::GET, &path, vec![]).await;
    assert_eq!(
        (status, file.len() as u64),
        (200, copy["bytes"].as_u64().unwrap())
    );
    assert_eq!(post(desk, "/remove", copy).await.0, 204);
    (code, file)
}

/// Joining with only a passkey.
async fn join_with_a_passkey(inn: &Inn) {
    let mut browser = from_afar(Browser::new(inn));
    let email = format!("{EMAIL_MARK}-only@inn.example");
    let invite = invites::create(&inn.db, "").await.unwrap();
    let mut passkey = SoftPasskey::new(9);
    let join = json!({ "invite": invite.expose(), "email": email });
    let start = account_call(&mut browser, "passkey/join/start", join).await;
    let credential = passkey.create(&start["options"]);
    let made = json!({ "ticket": start["ticket"], "credential": credential });
    refused_passkey(&mut browser, "/api/auth/passkey/join/made", &made).await;
    let ask = account_call(&mut browser, "passkey/join/made", made).await;
    let vault = Uuid::new_v4();
    let mut sign_up = sign_up_body(invite.expose(), &email);
    sign_up["password"] = Value::Null;
    sign_up["keys"] = json!([key("passkey", vault, 2), key("recovery", vault, 3)]);
    sign_up["passkey"] = json!({
        "ticket": ask["ticket"], "credential": passkey.get(&ask["options"]), "note": MARK,
    });
    refused_passkey(&mut browser, "/api/auth/sign-up", &sign_up).await;
    account_call(&mut browser, "sign-up", sign_up).await;
    account_call(&mut browser, "account/delete", json!({})).await;
}

/// Every route that has to do with email used for real, with a mail server that
/// quotes the address when it refuses one. Returns the secrets from the links.
async fn use_email(inn: &Inn) -> Vec<String> {
    let mut mail = Post::open().await;
    let mut desk = Browser::admin(inn);
    let full = format!("full-{EMAIL_MARK}@desk.example");
    set_up_admin(inn, &mut desk, &full).await;
    let mut save = json!({
        "settings": {
            "host": "smtp.post.example", "port": 465, "security": "tls",
            "username": EMAIL_MARK, "sender": "post@inn.example",
        },
        "password": PROOF_MARK, "note": MARK,
    });
    for (field, value) in [("host", "a host with spaces"), ("sender", MARK)] {
        let mut bad = save.clone();
        bad["settings"][field] = value.into();
        assert_eq!(desk.post("/admin/api/mail/save", bad).await.0, 400);
    }
    let bad = json!({ "settings": MARK, "password": MARK });
    assert_eq!(desk.post("/admin/api/mail/save", bad).await.0, 400);
    assert_eq!(desk.post("/admin/api/mail/save", save.clone()).await.0, 204);
    save["settings"] = mail.settings()["settings"].clone();
    save["password"] = Value::Null;
    assert_eq!(desk.post("/admin/api/mail/save", save).await.0, 204);
    assert_eq!(desk.get("/admin/api/mail/settings").await.0, 200);
    let refused = desk.post("/admin/api/mail/test", json!({})).await;
    assert_eq!(refused, (200, json!({ "result": "refused" })));

    let email = format!("{EMAIL_MARK}@post.example");
    let mut browser = from_afar(Browser::new(inn));
    let invite = invites::create(&inn.db, "").await.unwrap();
    let body = sign_up_body(invite.expose(), &email);
    assert_eq!(browser.post("/api/auth/sign-up", body).await.0, 200);
    account_call(&mut browser, "email/start", json!({ "email": email })).await;
    let confirm = mail.next().await.token();
    account_call(&mut browser, "email/check", json!({ "token": confirm })).await;
    account_call(&mut browser, "email/confirm", json!({ "token": confirm })).await;
    account_call(&mut browser, "reset/request", json!({ "email": email })).await;
    let reset = mail.next().await.token();
    account_call(&mut browser, "reset/check", json!({ "token": reset })).await;
    let mut proof = PROOF_MARK.as_bytes().to_vec();
    proof.resize(32, 0);
    let password = json!({ "kdf": 1, "salt": blob(8, 16), "proof": BASE64_STANDARD.encode(proof) });
    let finish = json!({
        "token": reset, "password": password, "code": null, "trust_device": false,
    });
    account_call(&mut browser, "reset/finish", finish).await;
    mail.next().await;
    let vault = Uuid::new_v4();
    let fresh = json!({
        "password": password, "keys": [key("password", vault, 2), key("recovery", vault, 3)],
        "vault_proof": password["proof"],
    });
    account_call(&mut browser, "start-fresh", fresh).await;
    let new = Uuid::new_v4();
    let latest = browser.get("/api/records/changes").await.1["latest"].clone();
    let change = json!({
        "from": vault, "seq": latest, "password": password, "passkeys": [],
        "keys": [key("password", new, 2), key("recovery", new, 3)],
    });
    let ready = json!({ "vault": new, "proof": password["proof"] });
    account_call(&mut browser, "vault/prepare", ready).await;
    account_call(&mut browser, "vault/change", change).await;
    let user = browser.get("/api/auth/session").await.1["user"].clone();
    let make = json!({ "id": user, "note": MARK });
    let (status, made) = desk.post("/admin/api/users/reset-link", make).await;
    assert_eq!(status, 200);
    let made = made["link"].as_str().unwrap();
    let by_admin = made.split_once('#').unwrap().1.to_owned();
    account_call(&mut browser, "reset/check", json!({ "token": by_admin })).await;
    account_call(&mut browser, "reset/allow", json!({ "allowed": false })).await;
    account_call(&mut browser, "notices/read", json!({ "up_to": 0 })).await;
    assert_eq!(browser.get("/api/auth/notices").await.0, 200);
    let (_, joining) = desk.get("/admin/api/joining").await;
    let mut open = joining["settings"].clone();
    open["open"] = true.into();
    open["note"] = MARK.into();
    assert_eq!(desk.post("/admin/api/joining/save", open).await.0, 204);
    assert_eq!(browser.get("/api/auth/join").await.0, 200);
    let mut visitor = from_afar(Browser::new(inn));
    let email = format!("visitor-{EMAIL_MARK}@post.example");
    account_call(&mut visitor, "join/ask", json!({ "email": email })).await;
    let join = mail.link().await;
    account_call(&mut visitor, "invite", json!({ "invite": join })).await;
    account_call(&mut visitor, "sign-up", sign_up_body(&join, &email)).await;
    let removed = desk.post("/admin/api/mail/remove", json!({})).await.0;
    assert_eq!(removed, 204);
    vec![confirm, reset, by_admin, join]
}

/// Sends a passkey's answer with marked text where its data belongs. The library
/// that reads it reports such text to whoever listens.
async fn refused_passkey(browser: &mut Browser, path: &str, body: &Value) {
    for text in [MARK.into(), MARK.repeat(4)] {
        let mut body = body.clone();
        let inside = body.get("credential").is_none();
        let answer = if inside {
            &mut body["passkey"]
        } else {
            &mut body
        };
        answer["credential"] = passkey::broken(&answer["credential"], &text);
        let status = browser.post(path, body).await.0;
        assert!(
            [400, 401, 403].contains(&status),
            "{path} answered {status}"
        );
    }
}

/// Every passkey route used for real, and one answer that still holds the
/// secret which unlocks the vault.
async fn use_passkeys(browser: &mut Browser, vault: Uuid) {
    let mut passkey = SoftPasskey::new(1);
    let start = account_call(browser, "passkeys/add/start", json!({})).await;
    let credential = passkey.create(&start["options"]);
    let add = json!({ "ticket": start["ticket"], "credential": credential });
    refused_passkey(browser, "/api/auth/passkeys/add/finish", &add).await;
    let id = account_call(browser, "passkeys/add/finish", add).await["id"].clone();
    let set = json!({ "passkey": id, "key": key("passkey", vault, 6) });
    account_call(browser, "passkeys/key", set).await;
    assert_eq!(browser.get("/api/auth/passkeys").await.0, 200);

    for route in ["passkey/sign-in", "confirm/passkey"] {
        let start = account_call(browser, &format!("{route}/start"), json!({})).await;
        let mut answer = json!({
            "ticket": start["ticket"], "credential": passkey.get(&start["options"]),
            "trust_device": false,
        });
        let safe = answer.clone();
        answer["credential"]["clientExtensionResults"] =
            json!({ "prf": { "results": { "first": MARK } } });
        let refused = browser.post(&format!("/api/auth/{route}"), answer).await;
        assert_eq!(refused, (400, json!({ "code": "bad_request" })));
        refused_passkey(browser, &format!("/api/auth/{route}"), &safe).await;
        account_call(browser, route, safe).await;
    }
    // The passkey can unlock, so the password may go. A new one lets the passkey go.
    account_call(browser, "password/remove", json!({})).await;
    let change = json!({
        "password": { "kdf": 1, "salt": blob(8, 16), "proof": blob(4, 32) },
        "key": key("password", vault, 6),
    });
    account_call(browser, "password/change", change).await;
    account_call(browser, "passkeys/remove", json!({ "id": id })).await;
}

async fn account_call(browser: &mut Browser, path: &str, mut body: Value) -> Value {
    body["note"] = MARK.into();
    let (status, answer) = browser.post(&format!("/api/auth/{path}"), body).await;
    assert!((200..300).contains(&status), "{path} answered {status}");
    answer
}
