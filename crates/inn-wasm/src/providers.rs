//! Bindings for `inn-providers`. Values cross as JSON text. One that does not
//! read as what it should be throws the string `bad_input`. Text that a service may
//! not have, because it would not hear the wish to keep nothing, throws `keeps_text`.

use inn_protocol::{
    ChatMessage, ChatParams, Decided, ModelPurpose, Picture, PictureSetup, ProviderKind, Question,
    RelayErrorCode, SETTINGS, ToolDefinition, Utterance,
};
use inn_providers::{
    Caller, Chance, Chat, ComfyJob, Decisions, Heard, Service, chat_call, check_version,
    choices_fit, decide_call, decision_fits, failure, is_sound, keeps_record, models_call,
    parse_models, picture_call, picture_fits, picture_words, read_choices, read_decisions,
    read_picture, read_usage, read_voices, read_workflow, record_call, setup_fits, speech_call,
    speech_fits, usage_call, voices_call, workflow_writes,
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

/// Why there is no request for this service.
fn no_call(service: &Service, purpose: ModelPurpose) -> JsValue {
    JsValue::from_str(if service.kind.serves(purpose) {
        "keeps_text"
    } else {
        "bad_input"
    })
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
    let call = chat_call(&service, &chat, Caller::Browser);
    write(&call.ok_or_else(|| no_call(&service, ModelPurpose::Chat))?)
}

/// Throws `wrong_language` for a service that nothing may be sent to in this one.
#[wasm_bindgen(js_name = modelsCall)]
pub fn models(service: &str) -> Result<String, JsValue> {
    let service: Service = read(service)?;
    if !service.listens() {
        return Err(JsValue::from_str("wrong_language"));
    }
    write(&models_call(&service, Caller::Browser))
}

/// Throws the code as a string.
fn failed(code: RelayErrorCode) -> JsValue {
    let code = serde_json::to_value(code).unwrap_or_default();
    JsValue::from_str(code.as_str().unwrap_or("service_failed"))
}

/// The models as JSON, or nothing if this is not a list of models. Throws `too_old`
/// for a ComfyUI that we cannot use.
#[wasm_bindgen(js_name = readModels)]
pub fn read_models(service: &str, body: &[u8]) -> Result<Option<String>, JsValue> {
    let service: Service = read(service)?;
    if service.kind == ProviderKind::Comfyui {
        check_version(body).map_err(failed)?;
    }
    parse_models(&service, body).as_ref().map(write).transpose()
}

/// Asks how much of the account was used. Nothing if the service does not say.
#[wasm_bindgen(js_name = usageCall)]
pub fn usage(service: &str) -> Result<Option<String>, JsValue> {
    usage_call(&read(service)?, Caller::Browser)
        .as_ref()
        .map(write)
        .transpose()
}

/// A `ServiceUsage`, or nothing if this is something else.
#[wasm_bindgen(js_name = readUsage)]
pub fn read_service_usage(service: &str, body: &[u8]) -> Result<Option<String>, JsValue> {
    read_usage(&read(service)?, body)
        .as_ref()
        .map(write)
        .transpose()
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
    if !decision_fits(state, &questions) {
        return Err(JsValue::from_str("bad_input"));
    }
    let call = decide_call(&service, state, &questions, Caller::Browser);
    write(&call.ok_or_else(|| no_call(&service, ModelPurpose::Decisions))?)
}

/// The answers as a `Decided`, or nothing if this is something else.
#[wasm_bindgen(js_name = readDecisions)]
pub fn read_decisions_from(questions: &str, body: &[u8]) -> Result<Option<String>, JsValue> {
    let read = read_decisions(&read::<Vec<Question>>(questions)?, body);
    let decided = read.map(|Decisions { answers, .. }| Decided::Answered { answers });
    decided.as_ref().map(write).transpose()
}

/// The service, with how it makes pictures if the user has set that.
#[derive(Deserialize)]
struct PictureService {
    #[serde(flatten)]
    service: Service,
    #[serde(default)]
    picture_setup: Option<PictureSetup>,
}

/// `picture` as in a `PictureRequest`.
#[wasm_bindgen(js_name = pictureCall)]
pub fn make_picture(service: &str, picture: &str) -> Result<String, JsValue> {
    let (from, picture): (PictureService, Picture) = (read(service)?, read(picture)?);
    let setup = from.picture_setup.unwrap_or_default();
    if !picture_fits(&picture) || !setup_fits(&setup) {
        return Err(JsValue::from_str("bad_input"));
    }
    let call = picture_call(&from.service, &setup, &picture, Caller::Browser);
    write(&call.ok_or_else(|| no_call(&from.service, ModelPurpose::Pictures))?)
}

/// The file in the answer without anything that is not picture, such as the
/// description that some programs hide in it. Nothing if it is no picture, or one
/// that would fill the page's memory. Throws `refused` if the service declined.
#[wasm_bindgen(js_name = readPicture)]
pub fn read_picture_from(service: &str, body: Vec<u8>) -> Result<Option<Vec<u8>>, JsValue> {
    match read_picture(read::<Service>(service)?.kind, body) {
        Ok(file) => Ok(inn_picture::clean(&file)),
        Err(code @ RelayErrorCode::Refused) => Err(failed(code)),
        Err(_) => Ok(None),
    }
}

/// What is added to every description, to show beside it.
#[wasm_bindgen(js_name = pictureWords)]
pub fn words_for_pictures(intimate: bool) -> String {
    picture_words(intimate).to_owned()
}

/// `utterance` as in a `SpeakRequest`.
#[wasm_bindgen(js_name = speechCall)]
pub fn speak(service: &str, utterance: &str) -> Result<String, JsValue> {
    let (service, utterance): (Service, Utterance) = (read(service)?, read(utterance)?);
    if !speech_fits(&utterance) {
        return Err(JsValue::from_str("bad_input"));
    }
    let call = speech_call(&service, &utterance, Caller::Browser);
    write(&call.ok_or_else(|| no_call(&service, ModelPurpose::Speech))?)
}

/// Whether an answer begins like a sound.
#[wasm_bindgen(js_name = isSound)]
pub fn begins_like_a_sound(file: &[u8]) -> bool {
    is_sound(file)
}

/// Asks which voices a model has. Nothing if it cannot be asked.
#[wasm_bindgen(js_name = voicesCall)]
pub fn ask_for_voices(service: &str) -> Result<Option<String>, JsValue> {
    let call = voices_call(&read(service)?, Caller::Browser);
    call.as_ref().map(write).transpose()
}

/// A `Voices`, empty if the service did not say.
#[wasm_bindgen(js_name = readVoices)]
pub fn read_voices_from(body: &[u8]) -> Result<String, JsValue> {
    write(&read_voices(body))
}

/// Asks a program whether it writes descriptions down. Nothing if there is
/// nothing to ask.
#[wasm_bindgen(js_name = recordCall)]
pub fn ask_for_record(service: &str) -> Result<Option<String>, JsValue> {
    let call = record_call(&read(service)?, Caller::Browser);
    call.as_ref().map(write).transpose()
}

#[wasm_bindgen(js_name = keepsRecord)]
pub fn record_is_kept(status: u16, body: &[u8]) -> bool {
    keeps_record(status, body)
}

/// Finds the places in a pasted workflow for ComfyUI. Nothing if it is none.
#[wasm_bindgen(js_name = readWorkflow)]
pub fn read_pasted_workflow(graph: &str) -> Result<Option<String>, JsValue> {
    read_workflow(graph).as_ref().map(write).transpose()
}

/// Whether the service has a workflow that seems to save the picture on the way.
#[wasm_bindgen(js_name = workflowWrites)]
pub fn workflow_saves(service: &str) -> Result<bool, JsValue> {
    let setup = read::<PictureService>(service)?.picture_setup;
    Ok(setup.as_ref().is_some_and(workflow_writes))
}

/// One picture from ComfyUI. See `ComfyJob` for the order of things.
#[wasm_bindgen]
pub struct PictureJob(ComfyJob);

#[wasm_bindgen]
impl PictureJob {
    /// `job` and `client` are new random ids, and `seed` a random number.
    #[wasm_bindgen(constructor)]
    pub fn new(
        service: &str,
        picture: &str,
        job: &str,
        client: &str,
        seed: u32,
    ) -> Result<Self, JsValue> {
        let bad = || JsValue::from_str("bad_input");
        let (from, picture): (PictureService, Picture) = (read(service)?, read(picture)?);
        let setup = from.picture_setup.unwrap_or_default();
        if !picture_fits(&picture) || !setup_fits(&setup) {
            return Err(bad());
        }
        let chance = Chance {
            job: job.parse().map_err(|_| bad())?,
            client: client.parse().map_err(|_| bad())?,
            seed,
        };
        ComfyJob::new(&from.service, &setup, &picture, chance, Caller::Browser)
            .map(Self)
            .ok_or_else(bad)
    }

    pub fn socket(&self) -> Result<String, JsValue> {
        write(&self.0.socket())
    }

    pub fn start(&self) -> Result<String, JsValue> {
        write(&self.0.start())
    }

    /// Whether the answer to `start` names our job. If not, `stop` and `forget` have
    /// changed.
    pub fn started(&mut self, answer: &[u8]) -> bool {
        self.0.started(answer)
    }

    /// Each is one request.
    pub fn stop(&self) -> Result<Vec<String>, JsValue> {
        self.0.stop().iter().map(write).collect()
    }

    pub fn forget(&self) -> Result<Vec<String>, JsValue> {
        self.0.forget().iter().map(write).collect()
    }

    pub fn again(&self) -> Result<Vec<String>, JsValue> {
        self.0.again().iter().map(write).collect()
    }

    /// What a text message says about the job: 0 nothing, 1 that it runs, 2 that
    /// it is over.
    pub fn hear(&mut self, message: &str) -> u8 {
        match self.0.hear(message) {
            Heard::Nothing => 0,
            Heard::Began | Heard::Sending => 1,
            Heard::Over => 2,
        }
    }

    /// The picture without anything else, if this message holds it.
    pub fn see(&self, message: &[u8]) -> Option<Vec<u8>> {
        self.0.see(message).and_then(inn_picture::clean)
    }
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

    /// Nobody waits any longer. Gives the tool calls that were whole by then, and an
    /// error that says more only if the service has refused.
    #[wasm_bindgen(js_name = hangUp)]
    pub fn hang_up(&mut self) -> Result<String, JsValue> {
        write(&self.0.hang_up(RelayErrorCode::Silent))
    }

    /// The connection closed.
    pub fn finish(&mut self) -> Result<String, JsValue> {
        write(&self.0.finish())
    }
}
