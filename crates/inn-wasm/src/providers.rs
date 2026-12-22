//! Bindings for `inn-providers`. Values cross as JSON text. One that does not
//! read as what it should be throws the string `bad_input`.

use inn_protocol::{
    ChatMessage, ChatParams, Decided, ProviderKind, Question, SETTINGS, ToolDefinition,
};
use inn_providers::{
    Caller, Chat, Decisions, Service, chat_call, choices_fit, decide_call, decision_fits, failure,
    models_call, parse_models, read_choices, read_decisions,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use wasm_bindgen::prelude::*;

/// A `ChatRequest` without the model and reader, which the service names.
#[derive(Deserialize)]
struct OwnedChat {
    messages: Vec<ChatMessage>,
    #[serde(default)]
    params: ChatParams,
    #[serde(default)]
    tools: Vec<ToolDefinition>,
    #[serde(default)]
    repeats: u32,
    #[serde(default)]
    choices: Vec<u8>,
}

fn read<T: DeserializeOwned>(json: &str) -> Result<T, JsValue> {
    // The error of the parser would quote the input.
    serde_json::from_str(json).map_err(|_| JsValue::from_str("bad_input"))
}

fn write(value: &impl Serialize) -> Result<String, JsValue> {
    serde_json::to_string(value).map_err(|_| JsValue::from_str("bad_input"))
}

#[wasm_bindgen(js_name = chatCall)]
pub fn chat(service: &str, chat: &str) -> Result<String, JsValue> {
    let (service, chat): (Service, OwnedChat) = (read(service)?, read(chat)?);
    if !choices_fit(&chat.choices) {
        return Err(JsValue::from_str("bad_input"));
    }
    let chat = Chat {
        messages: &chat.messages,
        params: &chat.params,
        tools: &chat.tools,
        repeats: chat.repeats,
        choices: &chat.choices,
    };
    write(&chat_call(&service, &chat, Caller::Browser))
}

#[wasm_bindgen(js_name = modelsCall)]
pub fn models(service: &str) -> Result<String, JsValue> {
    write(&models_call(&read(service)?, Caller::Browser))
}

/// The models as JSON, or nothing if this is not a list of models.
#[wasm_bindgen(js_name = readModels)]
pub fn read_models(service: &str, body: &[u8]) -> Result<Option<String>, JsValue> {
    let kind: ProviderKind = read::<Service>(service)?.kind;
    parse_models(kind, body).as_ref().map(write).transpose()
}

/// The table that settings screens are drawn from, a list of `Setting`.
#[wasm_bindgen(js_name = settingsTable)]
pub fn settings_table() -> Result<String, JsValue> {
    write(&SETTINGS)
}

/// Which settings the model uses, a list of `SettingAnswer`.
#[wasm_bindgen(js_name = serviceAccepts)]
pub fn accepts(service: &str) -> Result<String, JsValue> {
    write(&read::<Service>(service)?.accepts())
}

/// What a reply to a chat with `choices` picked: a JSON list with a number from
/// 1, or `null`, for each question.
#[wasm_bindgen(js_name = readChoices)]
pub fn read_choices_from(choices: &[u8], reply: &str) -> Result<String, JsValue> {
    write(&read_choices(choices, reply))
}

/// `questions` as in a `DecideRequest`.
#[wasm_bindgen(js_name = decideCall)]
pub fn decide(service: &str, state: &str, questions: &str) -> Result<String, JsValue> {
    let (service, questions): (Service, Vec<Question>) = (read(service)?, read(questions)?);
    if !decision_fits(state, &questions) || service.kind != ProviderKind::OpenaiCompatible {
        return Err(JsValue::from_str("bad_input"));
    }
    write(&decide_call(&service, state, &questions, Caller::Browser))
}

/// The answers as a `Decided`, or nothing if this is something else.
#[wasm_bindgen(js_name = readDecisions)]
pub fn read_decisions_from(questions: &str, body: &[u8]) -> Result<Option<String>, JsValue> {
    let read = read_decisions(&read::<Vec<Question>>(questions)?, body);
    let decided = read.map(|Decisions { answers, .. }| Decided::Answered { answers });
    decided.as_ref().map(write).transpose()
}

/// The `error` event for a refused request.
#[wasm_bindgen(js_name = readFailure)]
pub fn read_failure(status: u16, body: &[u8]) -> Result<String, JsValue> {
    write(&failure(status, body))
}

/// Reads one streamed reply. Each call returns a JSON list of events.
#[wasm_bindgen]
pub struct StreamReader(inn_providers::ReplyParser);

#[wasm_bindgen]
impl StreamReader {
    #[wasm_bindgen(constructor)]
    pub fn new(service: &str) -> Result<Self, JsValue> {
        Ok(Self(inn_providers::ReplyParser::new(&read(service)?)))
    }

    pub fn push(&mut self, bytes: &[u8]) -> Result<String, JsValue> {
        write(&self.0.push(bytes))
    }

    /// How many milliseconds the service may now stay silent before it counts as
    /// failed.
    pub fn patience(&self) -> u32 {
        self.0.patience().as_millis().try_into().unwrap_or(u32::MAX)
    }

    /// The connection closed.
    pub fn finish(&mut self) -> Result<String, JsValue> {
        write(&self.0.finish())
    }
}
