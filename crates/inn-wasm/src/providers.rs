//! Bindings for `inn-providers`. Values cross as JSON text. One that does not
//! read as what it should be throws the string `bad_input`.

use inn_protocol::{ChatMessage, ChatParams, ProviderKind, ToolDefinition};
use inn_providers::{Caller, Service, chat_call, failure, models_call, parse_models};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use wasm_bindgen::prelude::*;

/// A `ChatRequest` without the model, which the service names.
#[derive(Deserialize)]
struct Chat {
    messages: Vec<ChatMessage>,
    #[serde(default)]
    params: ChatParams,
    #[serde(default)]
    tools: Vec<ToolDefinition>,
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
    let (service, chat): (Service, Chat) = (read(service)?, read(chat)?);
    write(&chat_call(
        &service,
        &chat.messages,
        &chat.params,
        &chat.tools,
        Caller::Browser,
    ))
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

/// Which settings the model takes.
#[wasm_bindgen(js_name = serviceAccepts)]
pub fn accepts(service: &str) -> Result<String, JsValue> {
    write(&read::<Service>(service)?.accepts())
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

    /// The connection closed.
    pub fn finish(&mut self) -> Result<String, JsValue> {
        write(&self.0.finish())
    }
}
