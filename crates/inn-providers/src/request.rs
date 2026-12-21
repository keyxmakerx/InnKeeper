use inn_protocol::{ChatMessage, ChatParams, ChatRole, Private, ProviderKind};
use serde_json::{Value, json};

use crate::{Caller, HttpCall, Method, Service};

/// Anthropic requires a limit. This one leaves room for hidden thinking, which
/// counts towards it.
const ANTHROPIC_MAX_TOKENS: u32 = 16_000;

/// Anthropic and Gemini want the user to speak first and last. A roleplay often
/// opens with the character's greeting, and "continue" ends on its reply.
const OPENING: &str = "Begin.";
const CONTINUE: &str =
    "Continue your last message from exactly where it stops. Do not repeat any of it.";

/// The request for one streamed reply.
pub fn chat_call(
    service: &Service,
    messages: &[ChatMessage],
    params: &ChatParams,
    caller: Caller,
) -> HttpCall {
    let (path, body) = match service.kind {
        ProviderKind::OpenaiCompatible => (
            "/chat/completions".to_owned(),
            openai(service, messages, params),
        ),
        ProviderKind::Anthropic => (
            "/v1/messages".to_owned(),
            anthropic(service, messages, params),
        ),
        ProviderKind::Gemini => (
            format!(
                "/models/{}:streamGenerateContent?alt=sse",
                path_segment(service.model.expose())
            ),
            gemini(messages, params),
        ),
    };
    let mut headers = service.headers(caller);
    headers.push(("content-type", "application/json".to_owned().into()));
    HttpCall {
        method: Method::Post,
        url: service.url(&path),
        headers,
        body: Some(Private::new(body.to_string())),
    }
}

fn openai(service: &Service, messages: &[ChatMessage], params: &ChatParams) -> Value {
    let openai = service.is_at("api.openai.com");
    let openrouter = service.is_at("openrouter.ai");
    let messages: Vec<Value> = spoken(messages)
        .map(|(role, text)| {
            let role = match role {
                ChatRole::System => "system",
                ChatRole::User => "user",
                ChatRole::Assistant => "assistant",
            };
            json!({ "role": role, "content": text })
        })
        .collect();
    let mut body = json!({
        "model": service.model.expose(),
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    if openai {
        body["store"] = json!(false);
    }
    if openrouter && service.no_retention {
        body["provider"] = json!({ "zdr": true, "data_collection": "deny" });
    }
    if let Some(limit) = params.max_tokens {
        // OpenAI's newer models refuse the old name. Most others know only it.
        let name = if openai {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        body[name] = json!(limit);
    }
    let accepts = service.accepts();
    if accepts.sampling {
        set(&mut body, "temperature", params.temperature);
        set(&mut body, "top_p", params.top_p);
    }
    if accepts.stop {
        let most = if openai || openrouter { 4 } else { usize::MAX };
        set_stop(&mut body, "stop", params, most);
    }
    body
}

fn anthropic(service: &Service, messages: &[ChatMessage], params: &ChatParams) -> Value {
    let (system, turns) = alternate(messages);
    let messages: Vec<Value> = turns
        .into_iter()
        .map(|(user, text)| {
            let role = if user { "user" } else { "assistant" };
            json!({ "role": role, "content": text })
        })
        .collect();
    let mut body = json!({
        "model": service.model.expose(),
        "max_tokens": params.max_tokens.unwrap_or(ANTHROPIC_MAX_TOKENS),
        "messages": messages,
        "stream": true,
    });
    if !system.is_empty() {
        body["system"] = json!(system);
    }
    if service.accepts().sampling {
        // The range stops at 1, and Claude 4.5 refuses both settings together.
        if params.temperature.is_some() {
            let temperature = params.temperature.map(|t| t.clamp(0.0, 1.0));
            set(&mut body, "temperature", temperature);
        } else {
            set(&mut body, "top_p", params.top_p);
        }
    }
    set_stop(&mut body, "stop_sequences", params, usize::MAX);
    body
}

fn gemini(messages: &[ChatMessage], params: &ChatParams) -> Value {
    let (system, turns) = alternate(messages);
    let contents: Vec<Value> = turns
        .into_iter()
        .map(|(user, text)| {
            let role = if user { "user" } else { "model" };
            json!({ "role": role, "parts": [{ "text": text }] })
        })
        .collect();
    let mut config = json!({});
    if let Some(limit) = params.max_tokens {
        config["maxOutputTokens"] = json!(limit);
    }
    set(&mut config, "temperature", params.temperature);
    set(&mut config, "topP", params.top_p);
    set_stop(&mut config, "stopSequences", params, 5);
    let mut body = json!({
        "contents": contents,
        "generationConfig": config,
        // Overrides a project that has request logging switched on.
        "store": false,
    });
    if !system.is_empty() {
        body["systemInstruction"] = json!({ "parts": [{ "text": system }] });
    }
    body
}

/// Services refuse empty messages.
fn spoken(messages: &[ChatMessage]) -> impl Iterator<Item = (ChatRole, &str)> {
    messages
        .iter()
        .map(|message| (message.role, message.content.expose().as_str()))
        .filter(|(_, text)| !text.trim().is_empty())
}

/// Splits off the opening instructions and merges the rest into turns that
/// alternate, starting and ending with the user (`true`). Instructions further
/// down have no place of their own in these formats, so they join the user's
/// side where they stand.
fn alternate(messages: &[ChatMessage]) -> (String, Vec<(bool, String)>) {
    let mut system = String::new();
    let mut turns: Vec<(bool, String)> = Vec::new();
    for (role, text) in spoken(messages) {
        if role == ChatRole::System && turns.is_empty() {
            append(&mut system, text);
            continue;
        }
        let user = role != ChatRole::Assistant;
        if turns.is_empty() && !user {
            turns.push((true, OPENING.to_owned()));
        }
        match turns.last_mut() {
            Some((last, so_far)) if *last == user => append(so_far, text),
            _ => turns.push((user, text.to_owned())),
        }
    }
    match turns.last() {
        None => turns.push((true, OPENING.to_owned())),
        Some((false, _)) => turns.push((true, CONTINUE.to_owned())),
        Some(_) => {}
    }
    (system, turns)
}

fn append(so_far: &mut String, text: &str) {
    if !so_far.is_empty() {
        so_far.push_str("\n\n");
    }
    so_far.push_str(text);
}

fn set(body: &mut Value, name: &str, value: Option<f32>) {
    if let Some(value) = value.filter(|value| value.is_finite()) {
        // Straight to f64, 0.7 would be sent as 0.699999988079071.
        body[name] = json!((f64::from(value) * 1000.0).round() / 1000.0);
    }
}

fn set_stop(body: &mut Value, name: &str, params: &ChatParams, most: usize) {
    let stop: Vec<&String> = params
        .stop
        .iter()
        .map(Private::expose)
        .filter(|text| !text.trim().is_empty())
        .take(most)
        .collect();
    if !stop.is_empty() {
        body[name] = json!(stop);
    }
}

/// A model name is typed by a person, so it must not be able to change the
/// address around it.
fn path_segment(model: &str) -> String {
    let model = model.strip_prefix("models/").unwrap_or(model);
    model
        .bytes()
        .map(|byte| match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'.' | b'_' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::service;

    const OPENAI: &str = "https://api.openai.com/v1";
    const OPENROUTER: &str = "https://openrouter.ai/api/v1/";
    const LOCAL: &str = "http://localhost:11434/v1";
    const CLAUDE: &str = "https://api.anthropic.com";
    const GOOGLE: &str = "https://generativelanguage.googleapis.com/v1beta";

    fn say(role: ChatRole, text: &str) -> ChatMessage {
        ChatMessage {
            role,
            content: text.to_owned().into(),
        }
    }

    fn scene() -> Vec<ChatMessage> {
        vec![
            say(ChatRole::System, "You are Wren."),
            say(ChatRole::System, "The inn is warm."),
            say(ChatRole::Assistant, "Welcome in!"),
            say(ChatRole::User, "Any rooms?"),
            say(ChatRole::Assistant, "  "),
            say(ChatRole::System, "It starts to rain."),
        ]
    }

    fn params() -> ChatParams {
        ChatParams {
            max_tokens: Some(300),
            temperature: Some(1.3),
            top_p: Some(0.7),
            stop: ["\n", "a", "b", "c", "d", "e", "f"]
                .map(|text| text.to_owned().into())
                .into(),
        }
    }

    fn body(call: &HttpCall) -> Value {
        serde_json::from_str(call.body.as_ref().unwrap().expose()).unwrap()
    }

    fn header<'a>(call: &'a HttpCall, name: &str) -> Option<&'a str> {
        let found = call.headers.iter().find(|(key, _)| *key == name);
        found.map(|(_, value)| value.expose().as_str())
    }

    #[test]
    fn openai_compatible_requests_keep_every_message_in_place() {
        let local = service(ProviderKind::OpenaiCompatible, LOCAL, "llama");
        let call = chat_call(&local, &scene(), &params(), Caller::Browser);
        assert_eq!(
            call.url.expose(),
            "http://localhost:11434/v1/chat/completions"
        );
        assert_eq!(header(&call, "authorization"), Some("Bearer sk-test"));
        assert_eq!(
            body(&call),
            json!({
                "model": "llama",
                "messages": [
                    { "role": "system", "content": "You are Wren." },
                    { "role": "system", "content": "The inn is warm." },
                    { "role": "assistant", "content": "Welcome in!" },
                    { "role": "user", "content": "Any rooms?" },
                    { "role": "system", "content": "It starts to rain." },
                ],
                "stream": true,
                "stream_options": { "include_usage": true },
                "max_tokens": 300,
                "temperature": 1.3,
                "top_p": 0.7,
                "stop": ["a", "b", "c", "d", "e", "f"],
            })
        );
    }

    #[test]
    fn privacy_switches_are_on_where_they_exist() {
        let openai = service(ProviderKind::OpenaiCompatible, OPENAI, "gpt-6-luna");
        let sent = body(&chat_call(&openai, &scene(), &params(), Caller::Server));
        assert_eq!(sent["store"], false);
        assert_eq!(sent["max_completion_tokens"], 300);
        for refused in ["max_tokens", "temperature", "top_p", "stop", "provider"] {
            assert_eq!(sent.get(refused), None, "{refused}");
        }

        let mut router = service(ProviderKind::OpenaiCompatible, OPENROUTER, "a/b");
        let call = chat_call(&router, &scene(), &params(), Caller::Server);
        assert_eq!(
            call.url.expose(),
            "https://openrouter.ai/api/v1/chat/completions"
        );
        let sent = body(&call);
        assert_eq!(
            sent["provider"],
            json!({ "zdr": true, "data_collection": "deny" })
        );
        assert_eq!(sent["stop"], json!(["a", "b", "c", "d"]));
        router.no_retention = false;
        let sent = body(&chat_call(&router, &scene(), &params(), Caller::Browser));
        assert_eq!(sent.get("provider"), None);

        let gemini = service(ProviderKind::Gemini, GOOGLE, "gemini-3.8-flash");
        let sent = body(&chat_call(&gemini, &scene(), &params(), Caller::Server));
        assert_eq!(sent["store"], false);
    }

    #[test]
    fn anthropic_requests_alternate_and_start_with_the_user() {
        let claude = service(ProviderKind::Anthropic, CLAUDE, "claude-haiku-4-5");
        let call = chat_call(&claude, &scene(), &params(), Caller::Browser);
        assert_eq!(call.url.expose(), "https://api.anthropic.com/v1/messages");
        assert_eq!(header(&call, "x-api-key"), Some("sk-test"));
        assert_eq!(header(&call, "anthropic-version"), Some("2023-06-01"));
        let direct = "anthropic-dangerous-direct-browser-access";
        assert_eq!(header(&call, direct), Some("true"));
        assert_eq!(
            body(&call),
            json!({
                "model": "claude-haiku-4-5",
                "max_tokens": 300,
                "system": "You are Wren.\n\nThe inn is warm.",
                "messages": [
                    { "role": "user", "content": "Begin." },
                    { "role": "assistant", "content": "Welcome in!" },
                    { "role": "user", "content": "Any rooms?\n\nIt starts to rain." },
                ],
                "stream": true,
                "temperature": 1.0,
                "stop_sequences": ["a", "b", "c", "d", "e", "f"],
            })
        );

        let newer = service(ProviderKind::Anthropic, CLAUDE, "claude-opus-5-6");
        let call = chat_call(&newer, &scene(), &ChatParams::default(), Caller::Server);
        assert_eq!(header(&call, direct), None);
        assert_eq!(body(&call)["max_tokens"], 16_000);
        let sent = body(&chat_call(&newer, &scene(), &params(), Caller::Server));
        assert_eq!(sent.get("temperature"), None);
        assert_eq!(sent.get("top_p"), None);
    }

    #[test]
    fn continuing_a_reply_ends_with_a_request_from_the_user() {
        let mut messages = scene();
        messages.push(say(ChatRole::Assistant, "Rain again, and"));
        let claude = service(ProviderKind::Anthropic, CLAUDE, "claude-opus-5-6");
        let sent = body(&chat_call(
            &claude,
            &messages,
            &ChatParams::default(),
            Caller::Server,
        ));
        let last = sent["messages"].as_array().unwrap().last().unwrap();
        assert_eq!(last["role"], "user");
        assert_eq!(last["content"], CONTINUE);
        // A request with nothing but instructions still has a turn to answer.
        let sent = body(&chat_call(
            &claude,
            &messages[..1],
            &ChatParams::default(),
            Caller::Server,
        ));
        assert_eq!(sent["messages"][0]["content"], OPENING);
    }

    #[test]
    fn gemini_requests_keep_the_key_out_of_the_address() {
        let gemini = service(ProviderKind::Gemini, GOOGLE, "models/gemini-3.8-flash");
        let call = chat_call(&gemini, &scene(), &params(), Caller::Browser);
        assert_eq!(
            call.url.expose(),
            &format!("{GOOGLE}/models/gemini-3.8-flash:streamGenerateContent?alt=sse")
        );
        assert_eq!(header(&call, "x-goog-api-key"), Some("sk-test"));
        assert_eq!(
            body(&call),
            json!({
                "systemInstruction": {
                    "parts": [{ "text": "You are Wren.\n\nThe inn is warm." }]
                },
                "contents": [
                    { "role": "user", "parts": [{ "text": "Begin." }] },
                    { "role": "model", "parts": [{ "text": "Welcome in!" }] },
                    {
                        "role": "user",
                        "parts": [{ "text": "Any rooms?\n\nIt starts to rain." }]
                    },
                ],
                "generationConfig": {
                    "maxOutputTokens": 300,
                    "temperature": 1.3,
                    "topP": 0.7,
                    "stopSequences": ["a", "b", "c", "d", "e"],
                },
                "store": false,
            })
        );
    }

    #[test]
    fn a_model_name_cannot_change_the_address() {
        let odd = service(ProviderKind::Gemini, GOOGLE, "../x?key=1#é");
        let call = chat_call(&odd, &scene(), &params(), Caller::Server);
        assert_eq!(
            call.url.expose(),
            &format!("{GOOGLE}/models/..%2Fx%3Fkey%3D1%23%C3%A9:streamGenerateContent?alt=sse")
        );
    }

    #[test]
    fn a_service_without_a_key_gets_no_key_header() {
        let mut local = service(ProviderKind::OpenaiCompatible, LOCAL, "llama");
        for key in [None, Some(" ".to_owned().into())] {
            local.key = key;
            let call = chat_call(&local, &scene(), &params(), Caller::Browser);
            assert_eq!(header(&call, "authorization"), None);
        }
    }
}
