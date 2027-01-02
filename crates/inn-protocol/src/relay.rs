use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Accepts, AiJob, ModelPurpose, Private, ReasoningEffort};

/// The request formats InnKeeper can speak.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ProviderKind {
    /// OpenRouter, Ollama, llama.cpp, KoboldCpp, LM Studio, vLLM and others.
    OpenaiCompatible,
    Anthropic,
    Gemini,
    /// Pictures only: AUTOMATIC1111, and stable-diffusion.cpp or KoboldCpp, which
    /// speak its format too.
    Automatic1111,
    /// Pictures only, with a [`Workflow`](crate::Workflow).
    Comfyui,
}

impl ProviderKind {
    /// Whether it has models for this. Nothing else is ever sent to it.
    pub fn serves(self, purpose: ModelPurpose) -> bool {
        match self {
            Self::OpenaiCompatible => true,
            Self::Anthropic => purpose == ModelPurpose::Chat,
            Self::Gemini => matches!(purpose, ModelPurpose::Chat | ModelPurpose::Pictures),
            Self::Automatic1111 | Self::Comfyui => purpose == ModelPurpose::Pictures,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ChatRole {
    System,
    User,
    Assistant,
    /// Carries what a tool answered.
    Tool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChatMessage {
    pub role: ChatRole,
    #[ts(as = "String")]
    pub content: Private<String>,
    /// On an assistant message: the tools it asked for. Each call needs one
    /// answer, in a `tool` message right after this one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<ToolCall>>", optional)]
    pub tool_calls: Vec<ToolCall>,
    /// On a `tool` message: the call it answers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tool_call_id: Option<String>,
}

impl ChatMessage {
    pub fn new(role: ChatRole, content: impl Into<String>) -> Self {
        Self {
            role,
            content: Private::new(content.into()),
            tool_calls: Vec::new(),
            tool_call_id: None,
        }
    }
}

/// Something the model may ask the browser to do. The server and the service
/// never run one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ToolDefinition {
    /// Letters, digits, `_` and `-`, at most 64.
    pub name: String,
    /// Tells the model what it does and when to use it.
    pub description: String,
    /// A JSON Schema of type `object`.
    #[ts(type = "Record<string, unknown>")]
    pub parameters: serde_json::Value,
}

/// A model's request to use a tool. The arguments come from the model, so check
/// them before acting on them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ToolCall {
    /// Tells calls apart within one conversation step.
    pub id: String,
    pub name: String,
    /// A JSON object, as text.
    #[ts(as = "String")]
    pub arguments: Private<String>,
    /// The service's own note about this call. Send it back unchanged: some
    /// models refuse to go on without it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(as = "Option<String>", optional)]
    pub state: Option<Private<String>>,
}

/// See [`SETTINGS`](crate::SETTINGS) for what each one means. Settings left out
/// are not sent, so the service's own defaults apply. So are settings that the
/// model does not use.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, optional_fields = nullable)]
pub struct ChatParams {
    pub max_tokens: Option<u32>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub top_k: Option<u32>,
    pub min_p: Option<f32>,
    pub repetition_penalty: Option<f32>,
    pub frequency_penalty: Option<f32>,
    pub presence_penalty: Option<f32>,
    pub reasoning_effort: Option<ReasoningEffort>,
    /// Not to think before the answer. Left out for models that are not known to
    /// take it, and if `reasoning_effort` is set.
    #[ts(as = "Option<bool>", optional)]
    pub no_thoughts: bool,
    #[ts(as = "Option<Vec<String>>", optional)]
    pub stop: Vec<Private<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChatRequest {
    /// A model the admin offers. A user's own services never come through the
    /// server: the browser calls them itself.
    pub model: Uuid,
    /// The [`OfferedModel::reader`] the user agreed to. If the model has moved
    /// to another service since, the answer is `conflict` and nothing is sent.
    pub reader: Uuid,
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub params: ChatParams,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<ToolDefinition>>", optional)]
    pub tools: Vec<ToolDefinition>,
    /// How many messages, from the first, will likely come back unchanged next
    /// turn. A service that can keep a repeated opening ready for a few minutes
    /// is asked to, which makes long roleplays cheaper. 0 asks for nothing.
    #[serde(default)]
    #[ts(as = "Option<u32>", optional)]
    pub repeats: u32,
    /// Holds the reply to short answers instead of free text: up to 16 questions,
    /// each with this many answers to pick from, 2 to 64. The messages must
    /// number the answers from 1, and ask for them the way the format does:
    /// `{"a":"2","b":"1"}`, one letter for each question. Not every model keeps
    /// to it, so read the reply with `readChoices`.
    ///
    /// Numbers and never names: Anthropic keeps this part for a day.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<u8>>", optional)]
    pub choices: Vec<u8>,
}

/// A model the admin offers to everyone. `GET /api/relay/models` answers a list
/// of these. The address of the service and the key are not included.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OfferedModel {
    /// What goes in [`ChatRequest::model`].
    pub id: Uuid,
    /// Stands for the service that reads the text. The same for all models on
    /// one service, and new when the admin changes its address.
    pub reader: Uuid,
    /// The admin's name for that service, such as "OpenRouter".
    pub service_name: String,
    /// It runs on this server's own network. Worked out from the address, not
    /// claimed by the admin.
    pub local: bool,
    pub name: String,
    pub purpose: ModelPurpose,
    /// How much it can read at once, if known.
    pub context_tokens: Option<u32>,
    /// The admin says the service permits explicit content.
    pub explicit_allowed: bool,
    /// Which settings it uses, and whether it can call tools.
    pub accepts: Accepts,
    /// What it does for everyone who has not picked a model for it. The app says that
    /// this comes from the admin, and still asks before it reads a story.
    pub starts_as: Vec<AiJob>,
}

/// One event in a streamed reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ChatEvent {
    Delta {
        #[ts(as = "String")]
        text: Private<String>,
    },
    /// Thinking text from models that expose it, kept apart from the reply.
    Reasoning {
        #[ts(as = "String")]
        text: Private<String>,
    },
    /// Complete, never in parts. Comes as soon as it is whole, so the reply can
    /// still end with an error. Forget the call if that is `refused`.
    ToolCall(ToolCall),
    Usage {
        input_tokens: u32,
        output_tokens: u32,
    },
    Done {
        reason: FinishReason,
        /// It broke off in the middle of a tool call, which was left out. Without
        /// that nobody can tell it from a reply that was all thinking.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[ts(optional, as = "Option<bool>")]
        half_call: bool,
    },
    Error {
        code: RelayErrorCode,
        /// The service's own words, which can quote the prompt. For the screen
        /// of the person whose key it is. Global services never send any: their
        /// words can describe the admin's account.
        #[ts(as = "Option<String>")]
        detail: Option<Private<String>>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FinishReason {
    Stop,
    Length,
    /// The model waits for the answers to its tool calls.
    ToolCalls,
    /// After tool calls: another one came that made no sense and was left out.
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RelayErrorCode {
    Unreachable,
    TimedOut,
    /// Nothing came from the service for too long.
    Silent,
    /// The connection to the service broke off before the reply was complete.
    Interrupted,
    BadCredentials,
    /// The service wants money first: the account has no credit, has reached a limit
    /// on money, or its plan has ended or does not include this model.
    OutOfCredit,
    /// The key is known, but may not do this. Often the plan leaves the model out.
    NotAllowed,
    RateLimited,
    ContextTooLong,
    /// The service's content rules do not allow this chat or its reply. Part of
    /// the reply can have come before.
    Refused,
    /// The model cannot call tools.
    NoTools,
    /// This picture program writes descriptions to its disk, and its owner can
    /// switch that off. Nothing was sent.
    KeepsRecord,
    /// This ComfyUI cannot delete one job by its id, so the description would stay.
    /// Nothing was sent, unless it gave its version wrongly.
    TooOld,
    ServiceFailed,
}

/// An AI service that may read a roleplay. The browser decides which kind it is
/// from where the service came from, never from what the server says. Otherwise
/// the server could offer a model under the name of a user's own service.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ServiceRef {
    /// The id of the user's own record for it. Another address gets another id.
    Own(Uuid),
    /// [`OfferedModel::reader`].
    Global(Uuid),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_output_of_a_request_holds_nothing_private() {
        let call = ToolCall {
            id: "1".into(),
            name: "search".into(),
            arguments: "{\"text\":\"MARKER\"}".to_string().into(),
            state: Some("MARKER".to_string().into()),
        };
        assert!(!format!("{:?}", ChatEvent::ToolCall(call.clone())).contains("MARKER"));

        let request = ChatRequest {
            model: Uuid::nil(),
            reader: Uuid::nil(),
            messages: vec![ChatMessage {
                tool_calls: vec![call.clone()],
                ..ChatMessage::new(ChatRole::Assistant, "MARKER hello")
            }],
            tools: Vec::new(),
            repeats: 0,
            choices: Vec::new(),
            params: ChatParams {
                stop: vec!["MARKER".to_string().into()],
                ..ChatParams::default()
            },
        };
        assert!(!format!("{request:?}").contains("MARKER"));

        let error = ChatEvent::Error {
            code: RelayErrorCode::ServiceFailed,
            detail: Some("MARKER".to_string().into()),
        };
        assert!(!format!("{error:?}").contains("MARKER"));
    }

    #[test]
    fn plain_messages_and_tool_calls_have_a_simple_shape() {
        let message: ChatMessage =
            serde_json::from_str(r#"{"role":"user","content":"hello"}"#).unwrap();
        assert_eq!(message, ChatMessage::new(ChatRole::User, "hello"));
        assert_eq!(
            serde_json::to_string(&message).unwrap(),
            r#"{"role":"user","content":"hello"}"#
        );
        let event = ChatEvent::ToolCall(ToolCall {
            id: "1".into(),
            name: "search".into(),
            arguments: "{}".to_string().into(),
            state: None,
        });
        assert_eq!(
            serde_json::to_string(&event).unwrap(),
            r#"{"type":"tool_call","id":"1","name":"search","arguments":"{}"}"#
        );
    }

    #[test]
    fn a_service_says_whose_it_is() {
        let id = Uuid::nil();
        for (service, name) in [
            (ServiceRef::Own(id), "own"),
            (ServiceRef::Global(id), "global"),
        ] {
            let json = serde_json::to_value(service).unwrap();
            assert_eq!(json, serde_json::json!({ name: id }));
            assert_eq!(serde_json::from_value::<ServiceRef>(json).unwrap(), service);
        }
    }
}
