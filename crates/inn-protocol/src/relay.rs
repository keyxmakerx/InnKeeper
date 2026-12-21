use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Private;

/// The request formats InnKeeper can speak.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ProviderKind {
    /// OpenRouter, Ollama, llama.cpp, KoboldCpp, LM Studio, vLLM and others.
    OpenaiCompatible,
    Anthropic,
    Gemini,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ChatRole {
    System,
    User,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChatMessage {
    pub role: ChatRole,
    #[ts(as = "String")]
    pub content: Private<String>,
}

/// Settings left out are not sent, so the service's own defaults apply.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export)]
pub struct ChatParams {
    pub max_tokens: Option<u32>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    #[ts(as = "Vec<String>")]
    pub stop: Vec<Private<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChatRequest {
    /// A model the admin offers. A user's own services never come through the
    /// server: the browser calls them itself.
    pub model: Uuid,
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub params: ChatParams,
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
    Usage {
        input_tokens: u32,
        output_tokens: u32,
    },
    Done {
        reason: FinishReason,
    },
    Error {
        code: RelayErrorCode,
        /// The service's own words. For the user's screen only: it can quote
        /// the prompt.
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
    /// The service declined to answer.
    Refused,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RelayErrorCode {
    Unreachable,
    TimedOut,
    BadCredentials,
    RateLimited,
    ContextTooLong,
    ServiceFailed,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_output_of_a_request_holds_nothing_private() {
        let request = ChatRequest {
            model: Uuid::nil(),
            messages: vec![ChatMessage {
                role: ChatRole::User,
                content: "MARKER hello".to_string().into(),
            }],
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
}
