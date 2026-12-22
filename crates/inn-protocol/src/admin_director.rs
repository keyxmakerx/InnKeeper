//! The small AI that directs scenes, for the admin pages.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::RelayErrorCode;

/// `POST /director/time`: how long does one choice take?
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimeDirector {
    /// A model with [`ModelPurpose::Decisions`](crate::ModelPurpose::Decisions).
    /// None: the container that comes with InnKeeper, offered already or not.
    pub model: Option<Uuid>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum DirectorTime {
    Chose { milliseconds: u32 },
    Failed { code: RelayErrorCode },
}
