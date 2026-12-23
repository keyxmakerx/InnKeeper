//! Reading a message aloud, with the voices of a speech service.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Private, RelayErrorCode};

/// One part of a message, spoken by one voice.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Utterance {
    /// Up to 2,000 letters.
    #[ts(as = "String")]
    pub text: Private<String>,
    /// The service's own name for it, such as `af_heart`. At a service that mixes
    /// voices it can be two, joined with `+`.
    #[ts(as = "String")]
    pub voice: Private<String>,
    /// From 0.5 to 2. 1 is how the voice speaks by itself.
    pub speed: f32,
}

/// `POST /api/relay/speak`, for a model with
/// [`ModelPurpose::Speech`](crate::ModelPurpose::Speech).
///
/// The answer is a 1, the length of the sound as four bytes with the largest
/// first, and the sound. Or it is a 2, and then a [`SpeechFailed`] as JSON.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SpeakRequest {
    /// See [`ChatRequest::model`](crate::ChatRequest::model).
    pub model: Uuid,
    /// See [`ChatRequest::reader`](crate::ChatRequest::reader).
    pub reader: Uuid,
    pub utterance: Utterance,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SpeechFailed {
    pub code: RelayErrorCode,
}

/// `POST /api/relay/voices`. Nothing of a story is in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VoicesRequest {
    pub model: Uuid,
    pub reader: Uuid,
}

/// What a model can speak with. The names come from the service, so show them as
/// text. Many services do not say, and then the list is empty.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Voices {
    pub voices: Vec<SpeakingVoice>,
    /// Two voices can be joined with `+` into a new one.
    pub mixes: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SpeakingVoice {
    /// What goes in [`Utterance::voice`].
    pub id: String,
    pub name: String,
    /// Such as `en-GB`, if the service says.
    pub language: Option<String>,
}
