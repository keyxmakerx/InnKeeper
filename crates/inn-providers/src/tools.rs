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
    if service.is_at("openrouter.ai") {
        // They came in parts, each with the call that followed it.
        let notes: Vec<Value> = calls
            .iter()
            .filter_map(|call| unpack_state(service.model.expose(), call))
            .flat_map(|notes| match notes {
                Value::Array(notes) => notes,
                other => vec![other],
            })
            .collect();
        if !notes.is_empty() {
            message["reasoning_details"] = notes.into();
        }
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

/// Calls whose arguments are still arriving, and those that are whole and not
/// passed on yet.
#[derive(Default)]
pub(crate) struct Pending {
    open: Vec<Open>,
    whole: Vec<ToolCall>,
    /// How many have begun.
    count: usize,
    bytes: usize,
}

struct Open {
    index: u64,
    /// Counted from the first call of the reply.
    place: usize,
    call: ToolCall,
}

impl Pending {
    /// Adds a piece. Pieces with the same `index` belong together, unless a new
    /// id shows that a server counts every call as the first. Says whether it is
    /// more of a call that had begun.
    pub fn add(&mut self, index: u64, id: &str, name: &str, arguments: &str) -> bool {
        self.bytes += id.len() + name.len() + arguments.len();
        let known = self.open.iter().rposition(|open| {
            open.index == index && (id.is_empty() || open.call.id.is_empty() || open.call.id == id)
        });
        let place = known.unwrap_or_else(|| {
            // Some servers send an empty piece after the end of each call.
            if id.is_empty() && name.is_empty() && arguments.trim().is_empty() {
                return self.open.len();
            }
            self.pass_last();
            let call = ToolCall {
                id: String::new(),
                name: String::new(),
                arguments: String::new().into(),
                state: None,
            };
            self.open.push(Open {
                index,
                place: self.count,
                call,
            });
            self.count += 1;
            self.open.len() - 1
        });
        let Some(Open { call, .. }) = self.open.get_mut(place) else {
            return false;
        };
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
        known.is_some() && !arguments.is_empty()
    }

    /// A call that arrived in one piece, as Gemini's do.
    pub fn add_whole(&mut self, id: &str, name: &str, arguments: &Value) {
        let index = self.count as u64;
        let arguments = arguments.as_object().map(|_| arguments.to_string());
        self.add(index, id, name, arguments.as_deref().unwrap_or("{}"));
    }

    pub fn note(&mut self, state: Private<String>) {
        if let Some(Open { call, .. }) = self.open.last_mut() {
            self.bytes += state.expose().len();
            call.state = Some(state);
        }
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }

    /// The service says that nothing more comes for this call.
    pub fn close(&mut self, index: u64) {
        if let Some(at) = self.open.iter().rposition(|open| open.index == index) {
            let open = &mut self.open[at];
            or_none(&mut open.call);
            if is_whole(&open.call) {
                let open = self.open.remove(at);
                self.whole.push(named(open));
            }
        }
    }

    /// The last one is finished once the next begins. One that is not whole by then
    /// may still get the rest.
    fn pass_last(&mut self) {
        if let Some(last) = self.open.pop_if(|last| is_whole(&last.call)) {
            self.whole.push(named(last));
        }
    }

    /// Those that are whole and have not been taken yet.
    pub fn take(&mut self) -> Vec<ToolCall> {
        std::mem::take(&mut self.whole)
    }

    /// Nothing more comes. Leaves only what is whole, and says whether something
    /// was not. `is_cut` tells that the end came too early.
    pub fn end(&mut self, is_cut: bool) -> bool {
        let mut has_half = false;
        for mut open in std::mem::take(&mut self.open) {
            if !is_cut {
                or_none(&mut open.call);
            }
            if is_whole(&open.call) {
                self.whole.push(named(open));
            } else {
                has_half = true;
            }
        }
        has_half
    }
}

/// A call without any arguments is a whole one.
fn or_none(call: &mut ToolCall) {
    if call.arguments.expose().trim().is_empty() {
        call.arguments = "{}".to_owned().into();
    }
}

fn is_whole(call: &ToolCall) -> bool {
    !call.name.is_empty()
        && serde_json::from_str::<Value>(call.arguments.expose()).is_ok_and(|all| all.is_object())
}

/// Some servers give no id, and the answer to the call has to name one.
fn named(
    Open {
        place, mut call, ..
    }: Open,
) -> ToolCall {
    if call.id.is_empty() {
        call.id = format!("call_{place}");
    }
    call
}

/// OpenRouter wants its reasoning notes back with the calls that followed them.
pub(crate) fn keeps_reasoning(service: &Service) -> bool {
    service.kind == ProviderKind::OpenaiCompatible && service.is_at("openrouter.ai")
}
