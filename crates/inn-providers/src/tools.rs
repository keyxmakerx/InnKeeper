//! Tool calls: what the three formats need beyond the text.

use inn_protocol::{Private, ProviderKind, ToolCall};
use serde_json::{Value, json};

use crate::Service;

/// Google accepts this in place of a signature, for calls that another model
/// made. Gemini 3 refuses a call without either.
const NO_SIGNATURE: &str = "skip_thought_signature_validator";

/// Notes that a service wants back are worth nothing to another model, and can
/// make it refuse the request. So each says whose it is.
pub(crate) fn pack_state(model: &str, value: Value) -> Private<String> {
    json!({ "model": model, "value": value }).to_string().into()
}

fn unpack_state(model: &str, call: &ToolCall) -> Option<Value> {
    let mut state: Value = serde_json::from_str(call.state.as_ref()?.expose()).ok()?;
    (state["model"] == model).then(|| state["value"].take())
}

/// An assistant message with calls, in OpenAI's format.
pub(crate) fn openai_calls(service: &Service, text: &str, calls: &[ToolCall]) -> Value {
    let list: Vec<Value> = calls
        .iter()
        .map(|call| {
            json!({
                "id": call.id,
                "type": "function",
                "function": { "name": call.name, "arguments": arguments(call).to_string() },
            })
        })
        .collect();
    let mut message = json!({ "role": "assistant", "content": text, "tool_calls": list });
    if text.is_empty() {
        message["content"] = Value::Null;
    }
    if service.is_at("openrouter.ai")
        && let Some(details) = calls
            .iter()
            .find_map(|call| unpack_state(service.model.expose(), call))
    {
        message["reasoning_details"] = details;
    }
    message
}

pub(crate) fn anthropic_call(call: &ToolCall) -> Value {
    json!({
        "type": "tool_use",
        "id": anthropic_id(&call.id),
        "name": call.name,
        "input": arguments(call),
    })
}

pub(crate) fn anthropic_result(call: &ToolCall, text: &str) -> Value {
    json!({ "type": "tool_result", "tool_use_id": anthropic_id(&call.id), "content": text })
}

/// `first` marks the first call of a message, which is the one that is signed.
pub(crate) fn gemini_call(service: &Service, call: &ToolCall, first: bool) -> Value {
    let mut part = json!({
        "functionCall": { "id": call.id, "name": call.name, "args": arguments(call) },
    });
    let signature = unpack_state(service.model.expose(), call);
    if let Some(signature) = signature.or_else(|| first.then(|| json!(NO_SIGNATURE))) {
        part["thoughtSignature"] = signature;
    }
    part
}

pub(crate) fn gemini_result(call: &ToolCall, text: &str) -> Value {
    json!({
        "functionResponse": {
            "id": call.id,
            "name": call.name,
            "response": { "output": text },
        },
    })
}

fn arguments(call: &ToolCall) -> Value {
    serde_json::from_str(call.arguments.expose())
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

/// Anthropic allows fewer characters in an id than others use.
fn anthropic_id(id: &str) -> String {
    id.chars()
        .map(|c| match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '_' | '-' => c,
            _ => '_',
        })
        .collect()
}

/// Calls whose arguments are still arriving.
#[derive(Default)]
pub(crate) struct Pending {
    calls: Vec<(u64, ToolCall)>,
    bytes: usize,
}

impl Pending {
    /// Adds a piece. Pieces with the same `index` belong together, unless a new
    /// id shows that a server counts every call as the first.
    pub fn add(&mut self, index: u64, id: &str, name: &str, arguments: &str) {
        self.bytes += id.len() + name.len() + arguments.len();
        let known = self.calls.iter().rposition(|(known, call)| {
            *known == index && (id.is_empty() || call.id.is_empty() || call.id == id)
        });
        let place = known.unwrap_or_else(|| {
            let call = ToolCall {
                id: String::new(),
                name: String::new(),
                arguments: String::new().into(),
                state: None,
            };
            self.calls.push((index, call));
            self.calls.len() - 1
        });
        let call = &mut self.calls[place].1;
        if call.id.is_empty() {
            call.id = id.to_owned();
        }
        if call.name.is_empty() {
            call.name = name.to_owned();
        }
        if !arguments.is_empty() {
            let mut so_far = std::mem::take(&mut call.arguments).into_inner();
            so_far.push_str(arguments);
            call.arguments = so_far.into();
        }
    }

    /// A call that arrived in one piece, as Gemini's do.
    pub fn add_whole(&mut self, id: &str, name: &str, arguments: &Value) {
        let index = self.calls.len() as u64;
        let arguments = arguments.as_object().map(|_| arguments.to_string());
        self.add(index, id, name, arguments.as_deref().unwrap_or("{}"));
    }

    pub fn note(&mut self, state: Private<String>) {
        if let Some((_, call)) = self.calls.last_mut() {
            self.bytes += state.expose().len();
            call.state = Some(state);
        }
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }

    pub fn is_empty(&self) -> bool {
        self.calls.is_empty()
    }

    /// The finished calls, or `None` if one of them makes no sense.
    pub fn finish(&mut self) -> Option<Vec<ToolCall>> {
        std::mem::take(&mut self.calls)
            .into_iter()
            .enumerate()
            .map(|(place, (_, mut call))| {
                if call.arguments.expose().trim().is_empty() {
                    call.arguments = "{}".to_owned().into();
                }
                checked(place, call)
            })
            .collect()
    }

    /// Those that were finished before the reply ran out of room.
    pub fn finished(&mut self) -> Vec<ToolCall> {
        std::mem::take(&mut self.calls)
            .into_iter()
            .enumerate()
            .filter_map(|(place, (_, call))| checked(place, call))
            .collect()
    }
}

/// None if it is no whole call.
fn checked(place: usize, mut call: ToolCall) -> Option<ToolCall> {
    if call.id.is_empty() {
        call.id = format!("call_{place}");
    }
    let arguments = serde_json::from_str::<Value>(call.arguments.expose()).ok()?;
    (arguments.is_object() && !call.name.is_empty()).then_some(call)
}

/// OpenRouter wants its reasoning notes back with the calls that followed them.
pub(crate) fn keeps_reasoning(service: &Service) -> bool {
    service.kind == ProviderKind::OpenaiCompatible && service.is_at("openrouter.ai")
}
