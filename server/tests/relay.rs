//! Global AI services, end to end against pretend ones.

#[allow(dead_code)]
mod common;

use std::{convert::Infallible, time::Duration};

use axum::{
    Router,
    body::{Body, Bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use common::{
    Inn, ORIGIN, User, inn,
    service::{self, Fake, chat_body, offer, offer_at, request},
    user,
};
use futures_util::{StreamExt, stream};
use http_body_util::BodyExt;
use inn_protocol::{
    ChatEvent, ErrorCode, FinishReason, ModelPurpose, OfferedModel, ProviderKind, RelayErrorCode,
};
use innkeeper_server::{
    error::ApiError,
    relay::{
        available_models,
        services::{self, KeyChange},
        usage,
    },
};
use serde_json::{Value, json};
use tokio::{
    sync::oneshot,
    time::{Instant, timeout},
};
use tower::ServiceExt;
use uuid::Uuid;

const REPLY: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"Come\"}}]}\n\n\
    data: {\"choices\":[{\"delta\":{\"content\":\" in\"},\"finish_reason\":\"stop\"}]}\n\n\
    data: {\"choices\":[],\"usage\":{\"prompt_tokens\":30,\"completion_tokens\":12}}\n\n\
    data: [DONE]\n\n";

async fn send(inn: &Inn, request: Request<Body>) -> Response {
    inn.app.clone().oneshot(request).await.unwrap()
}

async fn chat(inn: &Inn, user: &User, model: &OfferedModel) -> Vec<ChatEvent> {
    let response = send(inn, request(user, chat_body(model, "Any rooms?"))).await;
    read(response).await
}

async fn read(response: Response) -> Vec<ChatEvent> {
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/event-stream"
    );
    let body = response.into_body().collect().await.unwrap().to_bytes();
    std::str::from_utf8(&body)
        .unwrap()
        .split_terminator("\n\n")
        .filter_map(|event| event.strip_prefix("data: "))
        .map(|event| serde_json::from_str(event).unwrap())
        .collect()
}

fn done(text: &str, input_tokens: u32, output_tokens: u32) -> Vec<ChatEvent> {
    vec![
        ChatEvent::Delta {
            text: text.to_owned().into(),
        },
        ChatEvent::Usage {
            input_tokens,
            output_tokens,
        },
        ChatEvent::Done {
            reason: FinishReason::Stop,
            half_call: false,
        },
    ]
}

fn failed(events: Vec<ChatEvent>) -> (RelayErrorCode, Option<String>) {
    match events.into_iter().next_back() {
        Some(ChatEvent::Error { code, detail }) => (code, detail.map(|d| d.into_inner())),
        other => panic!("not an error: {other:?}"),
    }
}

/// Tokens in and out, over all days.
async fn spent(inn: &Inn, user: &User) -> Option<(i64, i64)> {
    sqlx::query_as("SELECT input_tokens, output_tokens FROM token_usage WHERE user_id = ?")
        .bind(user.id)
        .fetch_optional(&inn.state.db)
        .await
        .unwrap()
}

/// The count is written just after the reply ends.
async fn spent_soon(inn: &Inn, user: &User) -> (i64, i64) {
    for _ in 0..100 {
        if let Some(spent) = spent(inn, user).await {
            return spent;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("nothing was counted");
}

#[tokio::test]
async fn replies_stream_from_all_three_kinds_of_service() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let claude = "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":30,\"output_tokens\":1}}}\n\n\
        data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Come in\"}}\n\n\
        data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":12}}\n\n\
        data: {\"type\":\"message_stop\"}\n\n";
    let gemini = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Come in\"}]},\"finishReason\":\"STOP\"}],\
        \"usageMetadata\":{\"promptTokenCount\":30,\"candidatesTokenCount\":12}}\n\n";
    for (kind, reply, path, key_header, key) in [
        (
            ProviderKind::OpenaiCompatible,
            REPLY,
            "/chat/completions",
            "authorization",
            "Bearer sk-test",
        ),
        (
            ProviderKind::Anthropic,
            claude,
            "/v1/messages",
            "x-api-key",
            "sk-test",
        ),
        (
            ProviderKind::Gemini,
            gemini,
            "/models/small:streamGenerateContent",
            "x-goog-api-key",
            "sk-test",
        ),
    ] {
        let user = &user(&inn).await;
        let fake = service::start(200, reply.into()).await;
        let model = offer_at(&inn, kind, &fake.address, "sk-test").await;
        assert_eq!(chat(&inn, user, &model).await, done("Come in", 30, 12));
        assert_eq!(spent_soon(&inn, user).await, (30, 12));

        let (uri, headers, body) = fake.received().pop().unwrap();
        assert_eq!(uri.path(), path);
        assert_eq!(headers[key_header], key);
        assert!(body.contains("Any rooms?"));
        // Nothing tells the service who is asking.
        assert!(!body.contains(&user.id.to_string()));
        for name in [
            "origin",
            "referer",
            "cookie",
            "user-agent",
            "x-forwarded-for",
        ] {
            assert!(!headers.contains_key(name), "{name}");
        }
    }
}

#[tokio::test]
async fn only_signed_in_users_reach_a_service() {
    let inn = inn(false).await;
    let fake = service::start(200, REPLY.into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    for request in [
        Request::get("/api/relay/models").body(Body::empty()),
        Request::post("/api/relay/chat")
            .header(header::ORIGIN, ORIGIN)
            .body(Body::from(chat_body(&model, "hello"))),
    ] {
        let response = send(&inn, request.unwrap()).await;
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
    assert!(fake.received().is_empty());
}

#[tokio::test]
async fn users_see_the_models_that_are_on_and_nothing_else() {
    let inn = inn(false).await;
    let fake = service::start(200, REPLY.into()).await;
    let shown = offer(&inn, &fake, "sk-test").await;
    let hidden = offer(&inn, &fake, "sk-test").await;
    let mut off = service::model("hidden");
    off.enabled = false;
    let mut db = inn.db.acquire().await.unwrap();
    services::update_model(&mut db, hidden.id, off)
        .await
        .unwrap();

    let user = &user(&inn).await;
    let list = Request::get("/api/relay/models")
        .header(header::COOKIE, &user.cookie)
        .body(Body::empty())
        .unwrap();
    let body = send(&inn, list).await.into_body();
    let body = body.collect().await.unwrap().to_bytes();
    let models: Vec<OfferedModel> = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        models,
        [OfferedModel {
            id: shown.id,
            reader: shown.reader,
            service_name: "Home server".into(),
            local: true,
            name: "The small".into(),
            purpose: ModelPurpose::Chat,
            context_tokens: Some(8192),
            explicit_allowed: true,
            accepts: shown.accepts.clone(),
            starts_as: Vec::new(),
        }]
    );
    let body = std::str::from_utf8(&body).unwrap();
    for private in ["sk-test", "127.0.0.1"] {
        assert!(!body.contains(private), "{private}");
    }

    let unknown = OfferedModel {
        id: Uuid::new_v4(),
        ..shown
    };
    for model in [hidden, unknown] {
        let response = send(&inn, request(user, chat_body(&model, "hello"))).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
    let broken = send(&inn, request(user, "{".into())).await;
    assert_eq!(broken.status(), StatusCode::BAD_REQUEST);
    let nobody = Uuid::nil();
    let one = json!({ "model": nobody, "reader": nobody, "messages": [], "choices": [1] });
    let one = send(&inn, request(user, one.to_string())).await;
    assert_eq!(one.status(), StatusCode::BAD_REQUEST);
    let huge = send(&inn, request(user, "x".repeat(9 * 1024 * 1024))).await;
    assert_eq!(huge.status(), StatusCode::PAYLOAD_TOO_LARGE);
    let mut lost = request(user, String::new());
    *lost.body_mut() = Body::from_stream(stream::iter([
        Ok(Bytes::from_static(b"{")),
        Err(std::io::Error::other("lost")),
    ]));
    assert_eq!(send(&inn, lost).await.status(), StatusCode::BAD_REQUEST);
    assert!(fake.received().is_empty());
}

#[tokio::test]
async fn a_refusal_shows_nothing_of_the_admin_s_account() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    for (status, message, code, expected) in [
        (
            400,
            "prompt is too long: 9 > 8",
            "",
            RelayErrorCode::ContextTooLong,
        ),
        (400, "Flagged", "refusal", RelayErrorCode::Refused),
        (
            401,
            "Incorrect key: sk-t***st",
            "",
            RelayErrorCode::BadCredentials,
        ),
        (
            429,
            "Limit reached in organization org-9",
            "",
            RelayErrorCode::RateLimited,
        ),
        (
            429,
            "Organization org-9 has $0.13 left",
            "insufficient_quota",
            RelayErrorCode::OutOfCredit,
        ),
        (
            502,
            "dial tcp 10.0.0.5: refused",
            "",
            RelayErrorCode::ServiceFailed,
        ),
    ] {
        let error = json!({ "error": { "message": message, "code": code } });
        // Refused at once, or in the middle of a reply that began well.
        for (status, body) in [
            (status, error.to_string()),
            (200, format!("data: {error}\n\n")),
        ] {
            let fake = service::start(status, body).await;
            let model = offer(&inn, &fake, "sk-test").await;
            let (code, detail) = failed(chat(&inn, user, &model).await);
            assert_eq!(detail, None, "{message}");
            if status != 200 {
                assert_eq!(code, expected, "{message}");
            }
        }
    }
}

#[tokio::test]
async fn refused_requests_cost_nothing() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let fake = service::start(400, "{}".into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    failed(chat(&inn, user, &model).await);
    assert_eq!(spent(&inn, user).await, None);
}

#[tokio::test]
async fn one_user_cannot_fill_the_memory() {
    let inn = inn(false).await;
    let fake = service::start(200, REPLY.into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    let ada = &user(&inn).await;

    // Free JSON takes many times its size once it is read.
    let zeros = format!("[{}0]", "0,".repeat(300_000));
    let body = |messages: &str, tools: &str, params: &str| {
        let (id, reader) = (model.id, model.reader);
        format!(
            "{{\"model\":\"{id}\",\"reader\":\"{reader}\",\"messages\":{messages},\
             \"tools\":{tools},\"params\":{params}}}"
        )
    };
    let tool = format!("[{{\"name\":\"a\",\"description\":\"\",\"parameters\":{zeros}}}]");
    let call = format!(
        "[{{\"role\":\"assistant\",\"content\":\"\",\"tool_calls\":\
         [{{\"id\":\"1\",\"name\":\"a\",\"arguments\":\"{zeros}\"}}]}}]"
    );
    let many = format!(
        "[{}]",
        vec![r#"{"role":"user","content":"a"}"#; 20_001].join(",")
    );
    let stop = format!("{{\"stop\":[{}]}}", vec![r#""a""#; 5_000].join(","));
    for body in [
        body("[]", &tool, "{}"),
        body(&call, "[]", "{}"),
        body(&many, "[]", "{}"),
        body("[]", "[]", &stop),
    ] {
        let response = send(&inn, request(ada, body)).await;
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }
    assert!(fake.received().is_empty());

    // Uploads that never finish hold a place each.
    let ben = &user(&inn).await;
    let mut waiting = tokio::task::JoinSet::new();
    for _ in 0..5 {
        let mut request = request(ben, String::new());
        *request.body_mut() = Body::from_stream(stream::pending::<Result<Bytes, Infallible>>());
        waiting.spawn(inn.app.clone().oneshot(request));
    }
    let first = timeout(Duration::from_secs(5), waiting.join_next()).await;
    let response = first.expect("none was refused").unwrap().unwrap().unwrap();
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(waiting.len(), 4);

    // A reply that runs holds none, or the third would wait for the first.
    let cleo = &user(&inn).await;
    let router = Router::new().fallback(std::future::pending::<Response>);
    let silent = service::serve(router).await;
    let silent = offer_at(&inn, ProviderKind::OpenaiCompatible, &silent, "sk-test").await;
    let ask = || send(&inn, request(cleo, chat_body(&silent, "Any rooms?")));
    let mut replies = Vec::new();
    for _ in 0..4 {
        let reply = timeout(Duration::from_secs(5), ask()).await;
        replies.push(reply.expect("it waited for another"));
        assert_eq!(replies.last().unwrap().status(), StatusCode::OK);
    }
}

#[tokio::test]
async fn tool_calls_pass_through() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let reply = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"2\",\
        \"function\":{\"name\":\"search\",\"arguments\":\"{}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n\
        data: [DONE]\n\n";
    let fake = service::start(200, reply.into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    let body = json!({
        "model": model.id,
        "reader": model.reader,
        "messages": [
            { "role": "user", "content": "Find the tea." },
            { "role": "assistant", "content": "", "tool_calls": [
                { "id": "1", "name": "search", "arguments": "{\"text\":\"tea\"}" },
            ]},
            { "role": "tool", "content": "Nothing.", "tool_call_id": "1" },
        ],
        "tools": [{
            "name": "search",
            "description": "Finds cards.",
            "parameters": { "type": "object" },
        }],
    });
    let events = read(send(&inn, request(user, body.to_string())).await).await;
    assert!(matches!(&events[0], ChatEvent::ToolCall(call) if call.name == "search"));
    let reason = FinishReason::ToolCalls;
    assert_eq!(
        events[1],
        ChatEvent::Done {
            reason,
            half_call: false
        }
    );
    let sent: Value = serde_json::from_str(&fake.last_body()).unwrap();
    assert_eq!(sent["tools"][0]["function"]["name"], "search");
    assert_eq!(sent["messages"][2]["tool_call_id"], "1");
}

#[tokio::test]
async fn whole_tool_calls_pass_through_before_the_connection_breaks() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let call = |index: u8, arguments: &str| {
        let call = json!({
            "index": index,
            "id": index.to_string(),
            "function": { "name": "draft", "arguments": arguments },
        });
        let piece = json!({ "choices": [{ "delta": { "tool_calls": [call] } }] });
        format!("data: {piece}\n\n")
    };
    let reply = call(0, "{}") + &call(1, "{}") + &call(2, "{\"name\":\"Ma");
    let fake = service::start(200, reply).await;
    let model = offer(&inn, &fake, "sk-test").await;
    let events = chat(&inn, user, &model).await;
    let [ChatEvent::ToolCall(one), ChatEvent::ToolCall(two), end] = &events[..] else {
        panic!("{events:?}");
    };
    assert_eq!((one.id.as_str(), two.id.as_str()), ("0", "1"));
    let (code, detail) = (RelayErrorCode::Interrupted, None);
    assert_eq!(end, &ChatEvent::Error { code, detail });
}

#[tokio::test]
async fn a_redirect_is_not_followed() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    let elsewhere = service::start(200, REPLY.into()).await;
    let fake = service::start(307, elsewhere.address.clone()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    let (code, _) = failed(chat(&inn, user, &model).await);
    assert_eq!(code, RelayErrorCode::ServiceFailed);
    assert_eq!(fake.received().len(), 1);
    assert!(elsewhere.received().is_empty());
}

#[tokio::test]
async fn a_service_that_is_off_is_unreachable() {
    let inn = inn(false).await;
    let user = &user(&inn).await;
    // Port 9 is reserved for discarding, and nothing listens on it here.
    let kind = ProviderKind::OpenaiCompatible;
    let model = offer_at(&inn, kind, "http://127.0.0.1:9", "sk-test").await;
    let expected = (RelayErrorCode::Unreachable, None);
    assert_eq!(failed(chat(&inn, user, &model).await), expected);
}

/// Tells when it is dropped.
struct Alarm(Option<oneshot::Sender<()>>);

impl Drop for Alarm {
    fn drop(&mut self) {
        let _ = self.0.take().unwrap().send(());
    }
}

/// A service that writes one word every 10 ms and never stops.
async fn endless() -> (Fake, oneshot::Receiver<()>) {
    let (sender, stopped) = oneshot::channel();
    let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(Alarm(Some(sender)))));
    let router = Router::new().fallback(move || {
        let alarm = slot.lock().unwrap().take().unwrap();
        async move {
            Body::from_stream(stream::unfold(alarm, |alarm| async {
                tokio::time::sleep(Duration::from_millis(10)).await;
                let word = "data: {\"choices\":[{\"delta\":{\"content\":\"rain \"}}]}\n\n";
                Some((
                    Ok::<_, Infallible>(Bytes::from_static(word.as_bytes())),
                    alarm,
                ))
            }))
        }
    });
    let mut fake = service::start(200, String::new()).await;
    fake.address = service::serve(router).await;
    (fake, stopped)
}

#[tokio::test]
async fn a_service_that_falls_silent_has_failed() {
    const WORD: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"rain\"}}]}\n\n";
    const THOUGHT: &str = "data: {\"choices\":[{\"delta\":{\"reasoning\":\"Rain?\"}}]}\n\n";
    const ALIVE: &str = ": still here\n\n";
    // One is whole, because the next one has begun.
    const CALLS: &str = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[\
        {\"index\":0,\"id\":\"1\",\"function\":{\"name\":\"draft\",\"arguments\":\"{}\"}},\
        {\"index\":1,\"id\":\"2\",\"function\":{\"name\":\"draft\",\"arguments\":\"{\"}}]}}]}\n\n";
    // What it sends, how long it waits before each piece, and when it is given up.
    for (pieces, pause, given_up) in [
        (vec![], 0, 300),
        (vec![WORD], 0, 60),
        (vec![THOUGHT], 0, 60),
        (vec![THOUGHT, CALLS], 0, 60),
        (vec![ALIVE, ALIVE], 200, 2 * 200 + 300),
        (vec![WORD, ALIVE, THOUGHT], 50, 3 * 50 + 60),
    ] {
        let inn = inn(false).await;
        let user = &user(&inn).await;
        let script = pieces.clone();
        let router = Router::new().fallback(move || async move {
            let sent = stream::iter(script).then(move |piece| async move {
                tokio::time::sleep(Duration::from_secs(pause)).await;
                Ok::<_, Infallible>(piece)
            });
            Body::from_stream(sent.chain(stream::pending()))
        });
        let address = service::serve(router).await;
        let model = offer_at(&inn, ProviderKind::OpenaiCompatible, &address, "sk-test").await;
        let response = send(&inn, request(user, chat_body(&model, "Any rooms?"))).await;

        // From here on the clock jumps ahead whenever everyone waits.
        tokio::time::pause();
        let start = Instant::now();
        let mut body = response.into_body().into_data_stream();
        let error = b"data: {\"type\":\"error\",\"code\":\"silent\",\"detail\":null}\n\n";
        let mut all = Vec::new();
        while !all.ends_with(error) {
            all.extend(body.next().await.unwrap().unwrap());
        }
        // Not at the end of the body: the count is written before that, and the
        // clock runs wild while the database works.
        let took = start.elapsed().as_secs();
        tokio::time::resume();
        assert!(
            (given_up - 1..given_up + 3).contains(&took),
            "{pieces:?}: {took}"
        );
        let calls = String::from_utf8(all).unwrap().matches("tool_call").count();
        assert_eq!(calls, usize::from(pieces.contains(&CALLS)), "{pieces:?}");
    }
}

#[tokio::test]
async fn closing_the_page_stops_the_service_and_still_counts() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let (fake, stopped) = endless().await;
    let model = offer(&inn, &fake, "sk-test").await;
    let response = send(&inn, request(user, chat_body(&model, "Any rooms?"))).await;
    let mut body = response.into_body().into_data_stream();

    // Words arrive in groups, not one at a time.
    body.next().await.unwrap().unwrap();
    let piece = body.next().await.unwrap().unwrap();
    let piece = std::str::from_utf8(&piece).unwrap();
    assert_eq!(piece.matches("data: ").count(), 1, "{piece}");
    assert!(piece.matches("rain").count() > 2, "{piece}");

    drop(body);
    timeout(Duration::from_secs(5), stopped)
        .await
        .expect("the service was left running")
        .unwrap();
    let (input, output) = spent_soon(&inn, user).await;
    assert!(input > 0 && output > 0);
}

#[tokio::test]
async fn closing_the_page_early_does_not_hide_what_the_service_counted() {
    let inn = inn(false).await;
    service::count_everyone(&inn).await;
    let user = &user(&inn).await;
    let router = Router::new().fallback(async || {
        let start = "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":50000}}}\n\n\
            data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Come in\"}}\n\n\
            data: {\"type\":\"message_delta\",\"delta\":{},\"usage\":{\"output_tokens\":9000}}\n\n";
        let start = stream::iter([Ok::<_, Infallible>(start)]);
        Body::from_stream(start.chain(stream::pending()))
    });
    let address = service::serve(router).await;
    let model = offer_at(&inn, ProviderKind::Anthropic, &address, "sk-test").await;
    let response = send(&inn, request(user, chat_body(&model, "Any rooms?"))).await;
    let mut body = response.into_body().into_data_stream();
    body.next().await.unwrap().unwrap();
    drop(body);
    assert_eq!(spent_soon(&inn, user).await, (50_000, 9_000));
}

#[tokio::test]
async fn a_spent_allowance_stops_the_next_request() {
    let inn = inn(false).await;
    let db = &inn.state.db;
    let change = async || db.acquire().await.unwrap();
    let (ada, ben) = (&user(&inn).await, &user(&inn).await);
    let fake = service::start(200, REPLY.into()).await;
    let model = offer(&inn, &fake, "sk-test").await;
    let status = async |user| {
        let response = send(&inn, request(user, chat_body(&model, "hello"))).await;
        let status = response.status();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        if status == StatusCode::TOO_MANY_REQUESTS {
            assert_eq!(&body[..], br#"{"code":"allowance_spent"}"#);
        }
        status
    };

    usage::set_allowance(&mut *change().await, None, Some(42))
        .await
        .unwrap();
    usage::set_allowance(&mut *change().await, Some(ben.id), None)
        .await
        .unwrap();
    assert_eq!(status(ada).await, StatusCode::OK);
    spent_soon(&inn, ada).await;
    assert_eq!(status(ben).await, StatusCode::OK);
    assert_eq!(status(ada).await, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(status(ben).await, StatusCode::OK);
    usage::set_allowance(&mut *change().await, None, Some(43))
        .await
        .unwrap();
    assert_eq!(status(ada).await, StatusCode::OK);
    usage::clear_allowance(&mut *change().await, ben.id)
        .await
        .unwrap();
    // What Ben used without a limit was never written down, so it does not count.
    assert_eq!(status(ben).await, StatusCode::OK);
    spent_soon(&inn, ben).await;
    usage::set_allowance(&mut *change().await, None, Some(42))
        .await
        .unwrap();
    assert_eq!(status(ben).await, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn a_key_stays_with_the_address_it_was_entered_for() {
    let inn = inn(false).await;
    let (db, secret) = (&inn.state.db, &inn.state.secret);
    let user = &user(&inn).await;
    let kind = ProviderKind::OpenaiCompatible;
    let (home, away) = (
        service::start(200, REPLY.into()).await,
        service::start(200, REPLY.into()).await,
    );
    let model = offer(&inn, &home, "sk-test").await;
    let listed = services::list(db).await.unwrap();
    let id = listed[0].id;
    assert!(listed[0].has_key);
    assert!(!format!("{listed:?}").contains("sk-test"));

    let update = async |address: &str, key| {
        let settings = service::settings(kind, address);
        let mut db = db.acquire().await.unwrap();
        services::update(&mut db, secret, id, settings, key).await
    };
    let refused = Err(ApiError(ErrorCode::BadRequest));
    assert_eq!(update(&home.address, KeyChange::Keep).await, Ok(()));
    assert_eq!(update(&away.address, KeyChange::Keep).await, refused);

    // Not even by changing the database.
    let point_at = async |address: &str| {
        sqlx::query("UPDATE services SET base_url = ?")
            .bind(address.to_owned())
            .execute(db)
            .await
            .unwrap();
    };
    point_at(&away.address).await;
    let response = send(&inn, request(user, chat_body(&model, "hello"))).await;
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert!(away.received().is_empty());
    point_at(&home.address).await;

    let new_key = || KeyChange::Set("sk-new".to_owned().into());
    let offered = async || services::offered(db, secret).await.unwrap().remove(0);
    // A new key asks nobody again.
    assert_eq!(update(&home.address, new_key()).await, Ok(()));
    assert_eq!(offered().await, model);

    // A new path does, because it can lead to another company.
    let path = format!("{}/v1", home.address);
    assert_eq!(update(&path, new_key()).await, Ok(()));
    assert_ne!(offered().await.reader, model.reader);

    // So does another computer: who agreed to the old one did not agree to this.
    assert_eq!(update(&away.address, new_key()).await, Ok(()));
    let response = send(&inn, request(user, chat_body(&model, "hello"))).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert!(away.received().is_empty());
    let moved = offered().await;
    assert_eq!(moved.id, model.id);
    chat(&inn, user, &moved).await;
    assert_eq!(away.received()[0].1["authorization"], "Bearer sk-new");

    assert_eq!(update(&home.address, KeyChange::Remove).await, Ok(()));
    assert!(!services::list(db).await.unwrap()[0].has_key);
    assert_eq!(update(&away.address, KeyChange::Keep).await, Ok(()));

    let mut change = db.acquire().await.unwrap();
    let twice = services::add_model(&mut change, id, service::model("small")).await;
    assert_eq!(twice, Err(ApiError(ErrorCode::Conflict)));
    services::remove(&mut change, id).await.unwrap();
    assert!(services::list_models(db).await.unwrap().is_empty());
}

#[tokio::test]
async fn an_admin_can_ask_a_service_for_its_models() {
    let inn = inn(false).await;
    // It answers everything the same way, so nothing says that it keeps no record.
    let fake = service::start(200, "[]".into()).await;
    let kind = ProviderKind::Automatic1111;
    service::offer_for(&inn, ModelPurpose::Pictures, kind, &fake.address).await;
    let id = services::list(&inn.state.db).await.unwrap()[0].id;
    let models = available_models(&inn.state, id).await.unwrap();
    assert_eq!(models, Err(RelayErrorCode::KeepsRecord));
    for (status, body, expected) in [
        (200, "{\"data\":[{\"id\":\"small\"}]}", Ok(1)),
        (200, "<html>", Err(RelayErrorCode::ServiceFailed)),
        (401, "{}", Err(RelayErrorCode::BadCredentials)),
    ] {
        let fake = service::start(status, body.into()).await;
        offer(&inn, &fake, "sk-test").await;
        let all = services::list(&inn.state.db).await.unwrap();
        let service = all.iter().find(|s| s.base_url == fake.address).unwrap();
        let models = available_models(&inn.state, service.id).await.unwrap();
        assert_eq!(models.map(|models| models.len()), expected);
    }
}
