use std::collections::HashMap;

use inn_protocol::{
    ChatMessage, ChatParams, ChatRole, ModelPurpose, Private, ProviderKind,
    ReasoningEffort as Effort,
    SettingKey::{self, *},
    ToolCall, ToolDefinition,
};
use serde_json::{Value, json};

use crate::{Caller, HttpCall, Method, Service, choices, tools};

/// Anthropic requires a limit. This one leaves room for hidden thinking, which
/// counts towards it.
const ANTHROPIC_MAX_TOKENS: u32 = 16_000;

/// Anthropic and Gemini want the user to speak first and last. A roleplay often
/// opens with the character's greeting, and "continue" ends on its reply.
const OPENING: &str = "Begin.";
const CONTINUE: &str =
    "Continue your last message from exactly where it stops. Do not repeat any of it.";

/// What to ask, whoever is asked.
#[derive(Debug, Clone, Copy)]
pub struct Chat<'a> {
    pub messages: &'a [ChatMessage],
    pub params: &'a ChatParams,
    pub tools: &'a [ToolDefinition],
    /// See [`ChatRequest::repeats`](inn_protocol::ChatRequest::repeats).
    pub repeats: u32,
    /// See [`ChatRequest::choices`](inn_protocol::ChatRequest::choices).
    pub choices: &'a [u8],
}

/// The request for one streamed reply. `None` if the service may not have it, see
/// [`Service::takes`].
pub fn chat_call(service: &Service, chat: &Chat, caller: Caller) -> Option<HttpCall> {
    if !service.takes(ModelPurpose::Chat) {
        return None;
    }
    let (path, body) = match service.kind {
        // The last two take no chats, and were sent away above.
        ProviderKind::OpenaiCompatible | ProviderKind::Automatic1111 | ProviderKind::Comfyui => {
            ("/chat/completions".to_owned(), openai(service, chat))
        }
        ProviderKind::Anthropic => ("/v1/messages".to_owned(), anthropic(service, chat)),
        ProviderKind::Gemini => (
            format!(
                "/models/{}:streamGenerateContent?alt=sse",
                path_segment(service.model.expose())
            ),
            gemini(service, chat),
        ),
    };
    let mut headers = service.headers(caller);
    headers.push(("content-type", "application/json".to_owned().into()));
    Some(HttpCall {
        method: Method::Post,
        url: service.url(&path),
        headers,
        body: Some(Private::new(body.to_string())),
    })
}

fn openai(service: &Service, chat: &Chat) -> Value {
    let Chat { params, tools, .. } = *chat;
    let openai = service.is_at("api.openai.com");
    let openrouter = service.is_at("openrouter.ai");
    let messages: Vec<Value> = spoken(chat.messages)
        .map(|(_, message)| {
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
    if !chat.choices.is_empty() {
        body["response_format"] = json!({
            "type": "json_schema",
            "json_schema": {
                "name": "answers",
                "strict": true,
                "schema": choices::schema(chat.choices),
            },
        });
    }
    if openai {
        body["store"] = json!(false);
    }
    if let Some(routing) = service.routing() {
        body["provider"] = routing;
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
    let mut set = Setter {
        service,
        params,
        body: &mut body,
    };
    set.number(Temperature, "temperature", params.temperature);
    set.number(TopP, "top_p", params.top_p);
    set.count(TopK, "top_k", params.top_k);
    set.number(MinP, "min_p", params.min_p);
    set.number(
        RepetitionPenalty,
        "repetition_penalty",
        params.repetition_penalty,
    );
    if !openrouter {
        // The name that llama.cpp and LM Studio know it by.
        set.number(
            RepetitionPenalty,
            "repeat_penalty",
            params.repetition_penalty,
        );
    }
    set.number(
        FrequencyPenalty,
        "frequency_penalty",
        params.frequency_penalty,
    );
    set.number(PresencePenalty, "presence_penalty", params.presence_penalty);
    if let Some(effort) = set.effort() {
        if openrouter {
            set.body["reasoning"] = json!({ "effort": effort });
        } else {
            set.body["reasoning_effort"] = json!(effort);
        }
    } else if params.no_thoughts && service.can_skip_thinking() {
        if openrouter {
            set.body["reasoning"] = json!({ "effort": "none" });
        } else if service.is_at("deepseek.com") {
            set.body["thinking"] = json!({ "type": "disabled" });
        } else {
            set.body["reasoning_effort"] = json!("none");
        }
    }
    set.stop("stop", if openai || openrouter { 4 } else { usize::MAX });
    body
}

fn anthropic(service: &Service, chat: &Chat) -> Value {
    let Chat { params, tools, .. } = *chat;
    let (system, turns) = alternate(chat.messages, chat.repeats);
    let messages: Vec<Value> = turns
        .into_iter()
        .map(|turn| {
            let role = if turn.user { "user" } else { "assistant" };
            // Plain text is most of a chat, and needs no list around it.
            if let ([Block::Text(text)], None) = (&turn.blocks[..], turn.repeats_to) {
                return json!({ "role": role, "content": text });
            }
            let blocks = turn.blocks.iter().enumerate().map(|(place, block)| {
                let block = match block {
                    Block::Text(text) => json!({ "type": "text", "text": text }),
                    Block::Call(call) => tools::anthropic_call(call),
                    Block::Result(call, text) => tools::anthropic_result(call, text),
                };
                keep_ready(block, turn.repeats_to == Some(place))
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
    if let Some(place) = system.repeats_to {
        let blocks = system.blocks.iter().enumerate();
        let blocks = blocks.map(|(at, text)| {
            let block = json!({ "type": "text", "text": text });
            keep_ready(block, at == place)
        });
        body["system"] = blocks.collect();
    } else if !system.blocks.is_empty() {
        body["system"] = json!(system.blocks.concat());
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
    let mut set = Setter {
        service,
        params,
        body: &mut body,
    };
    // The range stops at 1, and Claude 4.5 refuses the first two together.
    if params.temperature.is_some() {
        let temperature = params.temperature.map(|t| t.min(1.0));
        set.number(Temperature, "temperature", temperature);
    } else {
        set.number(TopP, "top_p", params.top_p);
    }
    set.count(TopK, "top_k", params.top_k);
    if let Some(effort) = set.effort() {
        set.body["output_config"] = json!({ "effort": effort });
    }
    if !chat.choices.is_empty() {
        let schema = choices::schema(chat.choices);
        set.body["output_config"]["format"] = json!({ "type": "json_schema", "schema": schema });
    }
    set.stop("stop_sequences", usize::MAX);
    body
}

fn gemini(service: &Service, chat: &Chat) -> Value {
    let Chat { params, tools, .. } = *chat;
    let (system, turns) = alternate(chat.messages, 0);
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
    if !chat.choices.is_empty() {
        config["responseMimeType"] = json!("application/json");
        config["responseJsonSchema"] = choices::schema(chat.choices);
    }
    let mut set = Setter {
        service,
        params,
        body: &mut config,
    };
    set.number(Temperature, "temperature", params.temperature);
    set.number(TopP, "topP", params.top_p);
    set.count(TopK, "topK", params.top_k);
    set.number(
        FrequencyPenalty,
        "frequencyPenalty",
        params.frequency_penalty,
    );
    set.number(PresencePenalty, "presencePenalty", params.presence_penalty);
    if let Some(effort) = set.effort() {
        set.body["thinkingConfig"] = json!({ "thinkingLevel": effort });
    }
    set.stop("stopSequences", 5);
    let mut body = json!({
        "contents": contents,
        "generationConfig": config,
        // Overrides a project that has request logging switched on.
        "store": false,
    });
    if !system.blocks.is_empty() {
        body["systemInstruction"] = json!({ "parts": [{ "text": system.blocks.concat() }] });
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

/// Asks Anthropic to keep everything up to this block ready for five minutes. It
/// stores a hash of it, and no other time is ever asked for.
fn keep_ready(mut block: Value, wanted: bool) -> Value {
    if wanted {
        block["cache_control"] = json!({ "type": "ephemeral" });
    }
    block
}

/// Messages with their place in the list. Services refuse empty ones. A tool may
/// well answer nothing, though.
fn spoken(messages: &[ChatMessage]) -> impl Iterator<Item = (usize, &ChatMessage)> {
    messages.iter().enumerate().filter(|(_, message)| {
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
    /// The block with which the repeated opening ends, if it ends in this turn.
    repeats_to: Option<usize>,
}

#[derive(Default)]
struct System {
    /// To be read as one text.
    blocks: Vec<String>,
    /// The last block that belongs to the repeated opening.
    repeats_to: Option<usize>,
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
///
/// Every message keeps a block of its own. Joined, an old message would read
/// differently once another follows it, and the opening would not repeat.
fn alternate(messages: &[ChatMessage], repeats: u32) -> (System, Vec<Turn<'_>>) {
    let mut system = System::default();
    let mut repeats_to = None;
    let mut turns: Vec<Turn> = Vec::new();
    let mut calls: HashMap<&str, &ToolCall> = HashMap::new();
    for (place, message) in spoken(messages) {
        let repeated = place < repeats as usize;
        let text = message.content.expose();
        if message.role == ChatRole::System && turns.is_empty() {
            system.blocks.push(after(!system.blocks.is_empty(), text));
            if repeated {
                system.repeats_to = Some(system.blocks.len() - 1);
            }
            continue;
        }
        let user = message.role != ChatRole::Assistant;
        if turns.is_empty() && !user {
            turns.push(Turn {
                user: true,
                results: 0,
                repeats_to: None,
                blocks: vec![Block::Text(OPENING.to_owned())],
            });
        }
        if turns.last().is_none_or(|turn| turn.user != user) {
            turns.push(Turn {
                user,
                results: 0,
                repeats_to: None,
                blocks: Vec::new(),
            });
        }
        let turn_place = turns.len() - 1;
        let Turn {
            blocks, results, ..
        } = &mut turns[turn_place];
        if message.role == ChatRole::Tool {
            // An id may come back in a later step, so the newest call counts.
            let id = message.tool_call_id.as_deref().unwrap_or_default();
            if let Some(call) = calls.get(id) {
                blocks.insert(*results, Block::Result(call, text));
                *results += 1;
            }
        } else if !text.trim().is_empty() {
            let follows = matches!(blocks.last(), Some(Block::Text(_)));
            blocks.push(Block::Text(after(follows, text)));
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
        if repeated && !blocks.is_empty() {
            repeats_to = Some((turn_place, blocks.len() - 1));
        }
    }
    if let Some((turn, block)) = repeats_to {
        turns[turn].repeats_to = Some(block);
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
            repeats_to: None,
            blocks: vec![Block::Text(text.to_owned())],
        });
    }
    (system, turns)
}

/// Blocks of text in a row are read as one, so the blank line goes in here.
fn after(other_text: bool, text: &str) -> String {
    let gap = if other_text { "\n\n" } else { "" };
    format!("{gap}{text}")
}

/// Writes settings into a request, except those the model does not use.
struct Setter<'a> {
    service: &'a Service,
    params: &'a ChatParams,
    body: &'a mut Value,
}

impl Setter<'_> {
    fn number(&mut self, key: SettingKey, name: &str, value: Option<f32>) {
        if let Some(value) = value.and_then(|value| key.clamp(value))
            && self.service.uses(key)
        {
            // Straight to f64, 0.7 would be sent as 0.699999988079071.
            self.body[name] = json!((f64::from(value) * 1000.0).round() / 1000.0);
        }
    }

    fn count(&mut self, key: SettingKey, name: &str, value: Option<u32>) {
        if let Some(value) = value
            && self.service.uses(key)
        {
            self.body[name] = json!(value);
        }
    }

    fn effort(&self) -> Option<Effort> {
        let effort = self.params.reasoning_effort;
        effort.filter(|_| self.service.uses(ReasoningEffort))
    }

    fn stop(&mut self, name: &str, most: usize) {
        if !self.service.uses(Stop) {
            return;
        }
        let words = self.params.stop.iter().map(Private::expose);
        let words: Vec<&String> = words
            .filter(|text| !text.trim().is_empty())
            .take(most)
            .collect();
        if !words.is_empty() {
            self.body[name] = json!(words);
        }
    }
}

/// A model name is typed by a person, so it must not be able to change the
/// address around it.
pub(crate) fn path_segment(model: &str) -> String {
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

    /// The real one takes a `Chat`.
    fn chat_call(
        service: &Service,
        messages: &[ChatMessage],
        params: &ChatParams,
        tools: &[ToolDefinition],
        caller: Caller,
    ) -> HttpCall {
        let chat = Chat {
            messages,
            params,
            tools,
            repeats: 0,
            choices: &[],
        };
        super::chat_call(service, &chat, caller).unwrap()
    }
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
            ..ChatParams::default()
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
    fn answers_can_be_held_to_a_list() {
        let schema = json!({
            "type": "object",
            "properties": {
                "a": { "type": "string", "enum": ["1", "2", "3"] },
                "b": { "type": "string", "enum": ["1", "2"] },
            },
            "required": ["a", "b"],
            "additionalProperties": false,
        });
        let sent = |kind, url, model, choices: &[u8]| {
            let params = ChatParams {
                reasoning_effort: Some(Effort::Low),
                ..ChatParams::default()
            };
            let chat = Chat {
                messages: &scene(),
                params: &params,
                tools: &[],
                repeats: 0,
                choices,
            };
            let service = service(kind, url, model);
            body(&super::chat_call(&service, &chat, Caller::Browser).unwrap())
        };
        let both = &[3, 2];
        let openai = sent(ProviderKind::OpenaiCompatible, LOCAL, "small", both);
        assert_eq!(
            openai["response_format"],
            json!({
                "type": "json_schema",
                "json_schema": { "name": "answers", "strict": true, "schema": schema },
            })
        );
        let claude = sent(ProviderKind::Anthropic, CLAUDE, "claude-opus-5-6", both);
        assert_eq!(
            claude["output_config"],
            json!({ "effort": "low", "format": { "type": "json_schema", "schema": schema } })
        );
        let gemini = sent(ProviderKind::Gemini, GOOGLE, "gemini-3.8-flash", both);
        let config = &gemini["generationConfig"];
        assert_eq!(config["responseMimeType"], "application/json");
        assert_eq!(config["responseJsonSchema"], schema);

        let free = sent(ProviderKind::OpenaiCompatible, LOCAL, "small", &[]);
        assert!(free.get("response_format").is_none());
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
    fn only_a_model_that_can_stop_thinking_is_told_to() {
        const REDPILL: &str = "https://api.redpill.ai/v1";
        const FLASH: &str = "phala/deepseek-v4.1-flash-1214-uncensored";
        let sent = |url, model, reasoning_effort| {
            let params = ChatParams {
                no_thoughts: true,
                reasoning_effort,
                ..ChatParams::default()
            };
            let service = service(ProviderKind::OpenaiCompatible, url, model);
            let sent = body(&chat_call(&service, &scene(), &params, &[], Caller::Server));
            ["reasoning_effort", "reasoning", "thinking"].map(|name| sent[name].clone())
        };
        let nothing = Value::Null;
        let none = [json!("none"), nothing.clone(), nothing.clone()];
        assert_eq!(sent(REDPILL, FLASH, None), none);
        assert_eq!(sent(REDPILL, "phala/qwen4-35b-a3b-uncensored", None), none);
        assert_eq!(
            sent(REDPILL, FLASH, Some(Effort::Low)),
            [json!("low"), nothing.clone(), nothing.clone()]
        );
        assert_eq!(
            sent(OPENROUTER, "deepseek/deepseek-v4-pro", None)[1],
            json!({ "effort": "none" })
        );
        assert_eq!(
            sent("https://api.deepseek.com", "deepseek-v4-pro", None),
            [
                nothing.clone(),
                nothing.clone(),
                json!({ "type": "disabled" })
            ]
        );
        for (url, model) in [(REDPILL, "phala/glm-5.3-uncensored"), (LOCAL, "llama")] {
            assert!(sent(url, model, None).iter().all(Value::is_null), "{model}");
        }
    }

    #[test]
    fn every_setting_goes_out_under_the_name_each_service_knows() {
        let params = ChatParams {
            max_tokens: Some(300),
            temperature: Some(9.0),
            top_p: Some(0.7),
            top_k: Some(40),
            min_p: Some(0.05),
            repetition_penalty: Some(1.1),
            frequency_penalty: Some(0.5),
            presence_penalty: Some(0.25),
            reasoning_effort: Some(Effort::Low),
            no_thoughts: true,
            stop: vec!["a".to_owned().into()],
        };
        let settings = |kind, url, model, noise: &[&str]| {
            let service = service(kind, url, model);
            let mut sent = body(&chat_call(&service, &scene(), &params, &[], Caller::Server));
            for name in [&["model", "messages", "stream"], noise].concat() {
                assert!(sent.as_object_mut().unwrap().remove(name).is_some());
            }
            sent
        };
        let usage = ["stream_options"];
        let kind = ProviderKind::OpenaiCompatible;
        assert_eq!(
            settings(kind, LOCAL, "llama", &usage),
            json!({
                "max_tokens": 300, "temperature": 2.0, "top_p": 0.7, "top_k": 40, "min_p": 0.05,
                "repetition_penalty": 1.1, "repeat_penalty": 1.1,
                "frequency_penalty": 0.5, "presence_penalty": 0.25,
                "reasoning_effort": "low", "stop": ["a"],
            })
        );
        assert_eq!(
            settings(kind, OPENROUTER, "a/b", &["stream_options", "provider"]),
            json!({
                "max_tokens": 300, "temperature": 2.0, "top_p": 0.7, "top_k": 40, "min_p": 0.05,
                "repetition_penalty": 1.1, "frequency_penalty": 0.5, "presence_penalty": 0.25,
                "reasoning": { "effort": "low" }, "stop": ["a"],
            })
        );
        assert_eq!(
            settings(kind, OPENAI, "gpt-6-luna", &["stream_options", "store"]),
            json!({ "max_completion_tokens": 300, "reasoning_effort": "low" })
        );
        let kind = ProviderKind::Anthropic;
        assert_eq!(
            settings(kind, CLAUDE, "claude-opus-4-6", &["system"]),
            json!({
                "max_tokens": 300, "temperature": 1.0, "top_k": 40,
                "output_config": { "effort": "low" }, "stop_sequences": ["a"],
            })
        );
        let gemini = |model| {
            let service = service(ProviderKind::Gemini, GOOGLE, model);
            let call = chat_call(&service, &scene(), &params, &[], Caller::Server);
            body(&call)["generationConfig"].take()
        };
        assert_eq!(
            gemini("gemini-3.1-pro"),
            json!({
                "maxOutputTokens": 300, "temperature": 2.0, "topP": 0.7, "topK": 40,
                "frequencyPenalty": 0.5, "presencePenalty": 0.25,
                "thinkingConfig": { "thinkingLevel": "low" }, "stopSequences": ["a"],
            })
        );
        assert_eq!(
            gemini("gemini-3.8-flash"),
            json!({
                "maxOutputTokens": 300,
                "thinkingConfig": { "thinkingLevel": "low" }, "stopSequences": ["a"],
            })
        );
    }

    /// The request to Claude for the first `count` messages.
    fn repeating(messages: &[ChatMessage], repeats: u32) -> Value {
        let claude = service(ProviderKind::Anthropic, CLAUDE, "claude-opus-5-6");
        let chat = Chat {
            messages,
            params: &ChatParams::default(),
            tools: &[],
            repeats,
            choices: &[],
        };
        body(&super::chat_call(&claude, &chat, Caller::Server).unwrap())
    }

    #[test]
    fn the_repeated_opening_is_marked() {
        let mark = json!({ "type": "ephemeral" });
        // Two instructions, a greeting, a question, an empty reply, a remark.
        let sent = repeating(&scene(), 4);
        assert_eq!(
            sent["system"],
            json!([
                { "type": "text", "text": "You are Wren." },
                { "type": "text", "text": "\n\nThe inn is warm.", "cache_control": mark },
            ])
        );
        assert_eq!(
            sent["messages"],
            json!([
                { "role": "user", "content": "Begin." },
                { "role": "assistant", "content": "Welcome in!" },
                { "role": "user", "content": [
                    { "type": "text", "text": "Any rooms?", "cache_control": mark },
                    { "type": "text", "text": "\n\nIt starts to rain." },
                ]},
            ])
        );
        // Instructions that change every turn stay outside.
        let sent = repeating(&scene(), 1);
        assert_eq!(sent["system"][0]["cache_control"], mark);
        assert_eq!(sent["system"][1].get("cache_control"), None);
        assert!(!sent["messages"].to_string().contains("cache_control"));
        // Nothing repeats, so nothing is kept, which would cost extra.
        assert!(!repeating(&scene(), 0).to_string().contains("cache_control"));
        // A number that is too large marks the end.
        let sent = repeating(&scene(), u32::MAX);
        assert_eq!(sent["messages"][2]["content"][1]["cache_control"], mark);
        let errand = repeating(&errand(None), 2);
        assert_eq!(errand["messages"][1]["content"][1]["cache_control"], mark);
    }

    /// The text of all blocks in order, up to and including the last mark.
    fn opening(sent: &Value) -> Vec<String> {
        let mut blocks = Vec::new();
        let mut end = 0;
        let mut add = |role: &str, content: &Value| {
            let whole = json!([{ "type": "text", "text": content }]);
            for block in content.as_array().or(whole.as_array()).unwrap() {
                let mut block = block.clone();
                let marked = block.as_object_mut().unwrap().remove("cache_control");
                blocks.push(format!("{role} {block}"));
                if marked.is_some() {
                    end = blocks.len();
                }
            }
        };
        add("system", &sent["system"]);
        for message in sent["messages"].as_array().unwrap() {
            add(message["role"].as_str().unwrap(), &message["content"]);
        }
        blocks.truncate(end);
        blocks
    }

    #[test]
    fn the_opening_stays_the_same_as_the_chat_grows() {
        let mut messages = scene();
        let mut before: Vec<String> = Vec::new();
        for turn in 0..4 {
            let now = opening(&repeating(&messages, messages.len() as u32));
            assert!(now.starts_with(&before), "turn {turn}: {now:#?}");
            assert!(now.len() > before.len());
            before = now;
            messages.push(say(ChatRole::User, "And breakfast?"));
            messages.push(say(ChatRole::System, "A cat walks in."));
            messages.push(say(ChatRole::Assistant, "Bread and honey."));
            messages.push(say(ChatRole::User, "Good."));
        }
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

        for (url, on, off) in [
            (
                "https://api.redpill.ai/v1",
                json!({ "aci_verified": true, "zdr": true }),
                json!({ "aci_verified": true }),
            ),
            (
                "https://api.nano-gpt.com/api/v1",
                json!({ "zdr": true }),
                Value::Null,
            ),
        ] {
            for caller in [Caller::Server, Caller::Browser] {
                let mut service = service(ProviderKind::OpenaiCompatible, url, "a/b");
                let sent = body(&chat_call(&service, &scene(), &params(), &[], caller));
                assert_eq!(sent["provider"], on, "{url}");
                service.no_retention = false;
                let sent = body(&chat_call(&service, &scene(), &params(), &[], caller));
                assert_eq!(sent["provider"], off, "{url}");
            }
        }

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
                    { "role": "user", "content": [
                        { "type": "text", "text": "Any rooms?" },
                        { "type": "text", "text": "\n\nIt starts to rain." },
                    ]},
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
                        "parts": [{ "text": "Any rooms?" }, { "text": "\n\nIt starts to rain." }]
                    },
                ],
                "generationConfig": {
                    "maxOutputTokens": 300,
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
