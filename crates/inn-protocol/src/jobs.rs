//! What the app has AI models do.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::ModelPurpose;

/// People pick a model for each. The admin can say which one to begin with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AiJob {
    /// Writes the replies.
    Story,
    /// Says who is next, and what is worth remembering.
    Director,
    /// Reads along for the memory and the Ledger.
    Background,
    /// Runs the assistant.
    Keeper,
    Pictures,
}

impl AiJob {
    pub const ALL: [Self; 5] = [
        Self::Story,
        Self::Director,
        Self::Background,
        Self::Keeper,
        Self::Pictures,
    ];

    /// Whether a model with this purpose can do it.
    pub fn suits(self, purpose: ModelPurpose) -> bool {
        match self {
            Self::Story | Self::Background | Self::Keeper => purpose == ModelPurpose::Chat,
            Self::Director => matches!(purpose, ModelPurpose::Decisions | ModelPurpose::Chat),
            Self::Pictures => purpose == ModelPurpose::Pictures,
        }
    }
}

/// The admin says which offered model a job begins with, for everyone who has not
/// picked one. It allows no service to read anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetStartingModel {
    pub job: AiJob,
    /// Nothing takes the choice back.
    pub model: Option<Uuid>,
}
