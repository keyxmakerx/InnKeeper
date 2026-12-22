use std::collections::HashMap;

use inn_protocol::{
    ChatMessage, ChatParams, ChatRole, Private, ProviderKind, ToolCall, ToolDefinition,
};
use serde_json::{Value, json};

use crate::{Caller, HttpCall, Method, Service, tools};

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
    tools: &[ToolDefinition],
    caller: Caller,
) -> HttpCall {
    let (path, body) = match service.kind {
        ProviderKind::OpenaiCompatible => (
            "/chat/completions".to_owned(),
            openai(service, messages, params, tools),
        ),
        ProviderKind::Anthropic => (
            "/v1/messages".to_owned(),
            anthropic(service, messages, params, tools),
        ),
        ProviderKind::Gemini => (
            format!(
                "/models/{}:streamGenerateContent?alt=sse",
                path_segment(service.model.expose())
            ),
            gemini(service, messages, params, tools),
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

fn openai(
    service: &Service,
    messages: &[ChatMessage],
    params: &ChatParams,
    tools: &[ToolDefinition],
) -> Value {
    let openai = service.is_at("api.openai.com");
    let openrouter = service.is_at("openrouter.ai");
    let messages: Vec<Value> = spoken(messages)
        .map(|message| {
            let text = message.content.expose();
            let role = match message.role {
                ChatRole::System => "system",
                ChatRole::User => "user",
                ChatRole::Assistant if !message.tool_calls.is_empty() => {
                    return tools::openai_calls(service, text, &message.tool_calls);
                }
                ChatRole::Assistant => "assistant",
                ChatRole::Tool => {
                    let id = &message.tool_call_id;
                    return json!({ "role": "tool", "tool_call_id": id, "content": text });
                }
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
    if !tools.is_empty() {
        let list = tools.iter().map(|tool| {
            json!({
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.parameters,
                },
            })
        });
        body["tools"] = list.collect();
    }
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

fn anthropic(
    service: &Service,
    messages: &[ChatMessage],
    params: &ChatParams,
    tools: &[ToolDefinition],
) -> Value {
    let (system, turns) = alternate(messages);
    let messages: Vec<Value> = turns
        .into_iter()
        .map(|turn| {
            let role = if turn.user { "user" } else { "assistant" };
            // Plain text is most of a chat, and needs no list around it.
            if let [Block::Text(text)] = &turn.blocks[..] {
                return json!({ "role": role, "content": text });
            }
            let blocks = turn.blocks.iter().map(|block| match block {
                Block::Text(text) => json!({ "type": "text", "text": text }),
                Block::Call(call) => tools::anthropic_call(call),
                Block::Result(call, text) => tools::anthropic_result(call, text),
            });
            json!({ "role": role, "content": blocks.collect::<Value>() })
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
    if !tools.is_empty() {
        let list = tools.iter().map(|tool| {
            json!({
                "name": tool.name,
                "description": tool.description,
                "input_schema": tool.parameters,
            })
        });
        body["tools"] = list.collect();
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

fn gemini(
    service: &Service,
    messages: &[ChatMessage],
    params: &ChatParams,
    tools: &[ToolDefinition],
) -> Value {
    let (system, turns) = alternate(messages);
    let contents: Vec<Value> = turns
        .into_iter()
        .map(|turn| {
            let role = if turn.user { "user" } else { "model" };
            let mut first = true;
            let parts = turn.blocks.iter().map(|block| match block {
                Block::Text(text) => json!({ "text": text }),
                Block::Call(call) => tools::gemini_call(service, call, std::mem::take(&mut first)),
                Block::Result(call, text) => tools::gemini_result(call, text),
            });
            json!({ "role": role, "parts": parts.collect::<Value>() })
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
    if !tools.is_empty() {
        let list = tools.iter().map(|tool| {
            json!({
                "name": tool.name,
                "description": tool.description,
                "parametersJsonSchema": tool.parameters,
            })
        });
        body["tools"] = json!([{ "functionDeclarations": list.collect::<Value>() }]);
    }
    body
}

/// Services refuse empty messages. A tool may well answer nothing, though.
fn spoken(messages: &[ChatMessage]) -> impl Iterator<Item = &ChatMessage> {
    messages.iter().filter(|message| {
        message.role == ChatRole::Tool
            || !message.tool_calls.is_empty()
            || !message.content.expose().trim().is_empty()
    })
}

struct Turn<'a> {
    user: bool,
    /// How many of the first blocks are answers of tools.
    results: usize,
    blocks: Vec<Block<'a>>,
}

enum Block<'a> {
    Text(String),
    Call(&'a ToolCall),
    /// What a tool answered, with the call that asked.
    Result(&'a ToolCall, &'a str),
}

/// Splits off the opening instructions and merges the rest into turns that
/// alternate, starting and ending with the user. Instructions further down have
/// no place of their own in these formats, so they join the user's side where
/// they stand. So do the answers of tools, which come first in their turn.
fn alternate(messages: &[ChatMessage]) -> (String, Vec<Turn<'_>>) {
    let mut system = String::new();
    let mut turns: Vec<Turn> = Vec::new();
    let mut calls: HashMap<&str, &ToolCall> = HashMap::new();
    for message in spoken(messages) {
        let text = message.content.expose();
        if message.role == ChatRole::System && turns.is_empty() {
            append(&mut system, text);
            continue;
        }
        let user = message.role != ChatRole::Assistant;
        if turns.is_empty() && !user {
            turns.push(Turn {
                user: true,
                results: 0,
                blocks: vec![Block::Text(OPENING.to_owned())],
            });
        }
        if turns.last().is_none_or(|turn| turn.user != user) {
            turns.push(Turn {
                user,
                results: 0,
                blocks: Vec::new(),
            });
        }
        let Some(Turn {
            blocks, results, ..
        }) = turns.last_mut()
        else {
            continue;
        };
        if message.role == ChatRole::Tool {
            // An id may come back in a later step, so the newest call counts.
            let id = message.tool_call_id.as_deref().unwrap_or_default();
            if let Some(call) = calls.get(id) {
                blocks.insert(*results, Block::Result(call, text));
                *results += 1;
            }
            continue;
        }
        if !text.trim().is_empty() {
            match blocks.last_mut() {
                Some(Block::Text(so_far)) => append(so_far, text),
                _ => blocks.push(Block::Text(text.to_owned())),
            }
        }
        if message.role == ChatRole::Assistant {
            blocks.extend(message.tool_calls.iter().map(Block::Call));
            calls.extend(
                message
                    .tool_calls
                    .iter()
                    .map(|call| (call.id.as_str(), call)),
            );
        }
    }
    // An answer without its call leaves nothing behind.
    turns.retain(|turn| !turn.blocks.is_empty());
    let closing = match turns.last() {
        None => Some(OPENING),
        Some(turn) if !turn.user => Some(CONTINUE),
        Some(_) => None,
    };
    if let Some(text) = closing {
        turns.push(Turn {
            user: true,
            results: 0,
            blocks: vec![Block::Text(text.to_owned())],
        });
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
        ChatMessage::new(role, text)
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
        let call = chat_call(&local, &scene(), &params(), &[], Caller::Browser);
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
        let sent = body(&chat_call(
            &openai,
            &scene(),
            &params(),
            &[],
            Caller::Server,
        ));
        assert_eq!(sent["store"], false);
        assert_eq!(sent["max_completion_tokens"], 300);
        for refused in ["max_tokens", "temperature", "top_p", "stop", "provider"] {
            assert_eq!(sent.get(refused), None, "{refused}");
        }

        let mut router = service(ProviderKind::OpenaiCompatible, OPENROUTER, "a/b");
        let call = chat_call(&router, &scene(), &params(), &[], Caller::Server);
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
        let sent = body(&chat_call(
            &router,
            &scene(),
            &params(),
            &[],
            Caller::Browser,
        ));
        assert_eq!(sent.get("provider"), None);

        let gemini = service(ProviderKind::Gemini, GOOGLE, "gemini-3.8-flash");
        let sent = body(&chat_call(
            &gemini,
            &scene(),
            &params(),
            &[],
            Caller::Server,
        ));
        assert_eq!(sent["store"], false);
    }

    #[test]
    fn anthropic_requests_alternate_and_start_with_the_user() {
        let claude = service(ProviderKind::Anthropic, CLAUDE, "claude-haiku-4-5");
        let call = chat_call(&claude, &scene(), &params(), &[], Caller::Browser);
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
        let call = chat_call(
            &newer,
            &scene(),
            &ChatParams::default(),
            &[],
            Caller::Server,
        );
        assert_eq!(header(&call, direct), None);
        assert_eq!(body(&call)["max_tokens"], 16_000);
        let sent = body(&chat_call(&newer, &scene(), &params(), &[], Caller::Server));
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
            &[],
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
            &[],
            Caller::Server,
        ));
        assert_eq!(sent["messages"][0]["content"], OPENING);
    }

    #[test]
    fn gemini_requests_keep_the_key_out_of_the_address() {
        let gemini = service(ProviderKind::Gemini, GOOGLE, "models/gemini-3.8-flash");
        let call = chat_call(&gemini, &scene(), &params(), &[], Caller::Browser);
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
        let call = chat_call(&odd, &scene(), &params(), &[], Caller::Server);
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
            let call = chat_call(&local, &scene(), &params(), &[], Caller::Browser);
            assert_eq!(header(&call, "authorization"), None);
        }
    }

    fn call(id: &str, state: Option<Private<String>>) -> ToolCall {
        ToolCall {
            id: id.into(),
            name: "search".into(),
            arguments: r#"{"text":"tea"}"#.to_owned().into(),
            state,
        }
    }

    fn answer(id: &str, text: &str) -> ChatMessage {
        ChatMessage {
            tool_call_id: Some(id.into()),
            ..say(ChatRole::Tool, text)
        }
    }

    /// One step with two calls, answered.
    fn errand(state: Option<Private<String>>) -> Vec<ChatMessage> {
        vec![
            say(ChatRole::User, "Find the tea."),
            ChatMessage {
                tool_calls: vec![call("a:1", state), call("b", None)],
                ..say(ChatRole::Assistant, "")
            },
            say(ChatRole::System, "Be brief."),
            answer("a:1", "Two cards."),
            answer("b", ""),
            answer("lost", "Nobody asked."),
        ]
    }

    fn search() -> ToolDefinition {
        ToolDefinition {
            name: "search".into(),
            description: "Finds cards.".into(),
            parameters: json!({
                "type": "object",
                "properties": { "text": { "type": "string" } },
                "required": ["text"],
            }),
        }
    }

    fn errand_body(service: &Service, state: Option<Private<String>>) -> Value {
        body(&chat_call(
            service,
            &errand(state),
            &ChatParams::default(),
            &[search()],
            Caller::Browser,
        ))
    }

    #[test]
    fn tools_in_the_openai_format() {
        let details = json!([{ "type": "reasoning.encrypted", "data": "xyz" }]);
        let state = tools::pack_state("a/b", details.clone());
        let router = service(ProviderKind::OpenaiCompatible, OPENROUTER, "a/b");
        let sent = errand_body(&router, Some(state.clone()));
        let function = json!({ "name": "search", "arguments": r#"{"text":"tea"}"# });
        assert_eq!(
            sent["messages"][1],
            json!({
                "role": "assistant",
                "content": null,
                "tool_calls": [
                    { "id": "a:1", "type": "function", "function": function },
                    { "id": "b", "type": "function", "function": function },
                ],
                "reasoning_details": details,
            })
        );
        assert_eq!(
            sent["messages"][3],
            json!({ "role": "tool", "tool_call_id": "a:1", "content": "Two cards." })
        );
        assert_eq!(
            sent["tools"],
            json!([{
                "type": "function",
                "function": {
                    "name": "search",
                    "description": "Finds cards.",
                    "parameters": search().parameters,
                },
            }])
        );
        // Another model, or another service, gets no foreign notes.
        for (url, model) in [(OPENROUTER, "c/d"), (LOCAL, "a/b")] {
            let other = service(ProviderKind::OpenaiCompatible, url, model);
            let sent = errand_body(&other, Some(state.clone()));
            assert_eq!(sent["messages"][1].get("reasoning_details"), None);
        }
    }

    #[test]
    fn tools_in_the_anthropic_format() {
        let claude = service(ProviderKind::Anthropic, CLAUDE, "claude-opus-5-6");
        let sent = errand_body(&claude, None);
        let input = json!({ "text": "tea" });
        assert_eq!(
            sent["messages"],
            json!([
                { "role": "user", "content": "Find the tea." },
                { "role": "assistant", "content": [
                    { "type": "tool_use", "id": "a_1", "name": "search", "input": input },
                    { "type": "tool_use", "id": "b", "name": "search", "input": input },
                ]},
                { "role": "user", "content": [
                    { "type": "tool_result", "tool_use_id": "a_1", "content": "Two cards." },
                    { "type": "tool_result", "tool_use_id": "b", "content": "" },
                    { "type": "text", "text": "Be brief." },
                ]},
            ])
        );
        assert_eq!(sent["tools"][0]["input_schema"], search().parameters);
    }

    #[test]
    fn tools_in_the_gemini_format() {
        let gemini = service(ProviderKind::Gemini, GOOGLE, "gemini-3.8-flash");
        let own = tools::pack_state("gemini-3.8-flash", json!("signed"));
        let foreign = tools::pack_state("gemini-2.5-pro", json!("signed"));
        for (state, signature) in [
            (Some(own), "signed"),
            (Some(foreign), "skip_thought_signature_validator"),
            (None, "skip_thought_signature_validator"),
        ] {
            let sent = errand_body(&gemini, state);
            let args = json!({ "text": "tea" });
            assert_eq!(
                sent["contents"][1]["parts"],
                json!([
                    {
                        "functionCall": { "id": "a:1", "name": "search", "args": args },
                        "thoughtSignature": signature,
                    },
                    { "functionCall": { "id": "b", "name": "search", "args": args } },
                ])
            );
            assert_eq!(
                sent["contents"][2]["parts"][0],
                json!({ "functionResponse": {
                    "id": "a:1",
                    "name": "search",
                    "response": { "output": "Two cards." },
                }})
            );
            assert_eq!(
                sent["tools"][0]["functionDeclarations"][0]["parametersJsonSchema"],
                search().parameters
            );
        }
    }
}
