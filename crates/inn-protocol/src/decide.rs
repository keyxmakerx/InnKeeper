//! Questions with fixed answers, for the small AI that directs a scene.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Private, RelayErrorCode};

/// What a model is for. One service can have models of each kind.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ModelPurpose {
    /// Writes replies.
    #[default]
    Chat,
    /// Writes nothing. Says how likely each answer to a question is.
    Decisions,
    /// Makes pictures from a description.
    Pictures,
    /// Reads text aloud.
    Speech,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AnswerOption {
    /// Such as a character's name. Different from all others in its question.
    #[ts(as = "String")]
    pub name: Private<String>,
    /// What tells it apart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(as = "Option<String>", optional)]
    pub about: Option<Private<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Question {
    #[ts(as = "String")]
    pub ask: Private<String>,
    /// 2 to 64 of them, or none for a question with yes or no.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<AnswerOption>>", optional)]
    pub options: Vec<AnswerOption>,
}

/// `POST /api/relay/decide`, for a model with [`ModelPurpose::Decisions`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DecideRequest {
    /// See [`ChatRequest::model`](crate::ChatRequest::model).
    pub model: Uuid,
    /// See [`ChatRequest::reader`](crate::ChatRequest::reader).
    pub reader: Uuid,
    /// What the questions are about: plain text, or a JSON object as text. The
    /// model sees its parts in the order they have here. At most 16 levels of
    /// brackets.
    #[ts(as = "String")]
    pub state: Private<String>,
    /// 1 to 16. Each is answered by itself.
    pub questions: Vec<Question>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum Decided {
    /// One entry for each question, `null` where the model gave no valid answer.
    /// It holds how likely each option is, from 0 to 1 and in their order. For
    /// yes or no it holds one number: how likely yes is.
    Answered {
        answers: Vec<Option<Vec<f32>>>,
    },
    Failed {
        code: RelayErrorCode,
    },
}
