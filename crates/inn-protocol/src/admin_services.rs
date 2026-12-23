//! The AI services an admin offers to everyone, for the admin pages.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{AiJob, ModelPurpose, PictureSetup, Private, ProviderKind, RelayErrorCode};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServiceSettings {
    /// Users see it when they decide whether this service may read a roleplay.
    /// At most 60 characters.
    pub name: String,
    pub kind: ProviderKind,
    /// The part before `/chat/completions`, `/v1/messages` or `/models/…`.
    /// Plain http is accepted only inside the server's own network.
    #[ts(as = "String")]
    pub base_url: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AddService {
    pub settings: ServiceSettings,
    /// Programs on your own computer often need none.
    #[ts(as = "Option<String>")]
    pub key: Option<Private<String>>,
}

/// The server never shows a stored key, so a change says what happens to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ServiceKeyChange {
    /// Refused with `bad_request` when the address or kind changes, or the key
    /// would go to somebody it was not entered for.
    Keep,
    Set {
        #[ts(as = "String")]
        key: Private<String>,
    },
    Remove,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangeService {
    pub id: Uuid,
    pub settings: ServiceSettings,
    pub key: ServiceKeyChange,
}

/// Names a service or a model on one, to remove it or to ask about it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServiceId {
    pub id: Uuid,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServiceInfo {
    pub id: Uuid,
    pub settings: ServiceSettings,
    pub has_key: bool,
    pub models: Vec<ServiceModel>,
    /// How often everyone together asked it, in each of the last finished weeks, the
    /// oldest first and at most four. They begin on Mondays, UTC. Rounded up to tens.
    /// Nothing while there are too few people for that.
    pub weeks: Option<Vec<u32>>,
    /// The same for parts of messages that were read aloud, which `weeks` leaves out.
    pub spoken: Option<Vec<u32>>,
    /// Gone with the next request that works, and when the server restarts.
    pub trouble: Option<ServiceTrouble>,
}

/// Why requests to a service fail until the admin does something about it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServiceTrouble {
    /// Only `out_of_credit`, `bad_credentials` or `not_allowed`.
    pub code: RelayErrorCode,
    /// When it began, in days since 1970, UTC.
    pub day: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServiceModel {
    pub id: Uuid,
    pub settings: ModelSettings,
    /// See [`OfferedModel::starts_as`](crate::OfferedModel::starts_as).
    pub starts_as: Vec<AiJob>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModelSettings {
    /// The service's own name for it. At most 200 characters.
    pub model: String,
    /// The name users see. At most 60 characters.
    pub name: String,
    /// Decides where it can be picked, and which requests it takes.
    pub purpose: ModelPurpose,
    /// How much it can read at once, if known.
    pub context_tokens: Option<u32>,
    /// The service permits explicit content.
    pub explicit_allowed: bool,
    /// It can call tools, which the assistant needs.
    pub tools: bool,
    /// Users see and use only models that are switched on.
    pub enabled: bool,
    /// Only for pictures, where the owner of the program decides.
    pub picture_setup: Option<PictureSetup>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AddModel {
    /// The service it is on.
    pub service: Uuid,
    pub settings: ModelSettings,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangeModel {
    pub id: Uuid,
    pub settings: ModelSettings,
}

/// What a service answers when asked which models it has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum AvailableModels {
    Found { models: Vec<AvailableModel> },
    Failed { code: RelayErrorCode },
}

/// The names come from the service, so show them as text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AvailableModel {
    /// What goes in [`ModelSettings::model`].
    pub model: String,
    pub name: String,
    /// As far as the service says. Most do not.
    pub purpose: ModelPurpose,
    pub context_tokens: Option<u32>,
    /// Whether it can call tools, if the service says.
    pub tools: Option<bool>,
    /// It only copies the text out of pictures, as far as its name shows.
    pub reads_scans: bool,
}
