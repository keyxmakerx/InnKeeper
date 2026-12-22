//! What an admin does about published items and reported shares.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Correction, LibraryLevel, Report, ReportedItem, WithdrawnItem};

/// What waits for an admin in the library, and its one setting.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LibraryDesk {
    /// Most reported first.
    pub reported: Vec<ReportedItem>,
    /// Newest first.
    pub withdrawn: Vec<WithdrawnItem>,
    pub highest_level: LibraryLevel,
}

/// A published item as the admin read it. Every decision about one names the
/// revision, and is refused as a conflict if its creator has changed it since.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ItemRead {
    pub id: Uuid,
    pub revision: u32,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CorrectItem {
    pub revision: u32,
    pub correction: Correction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TakeItemDown {
    pub revision: u32,
    /// What it is, and why it goes.
    pub report: Report,
}

/// The highest level that new and updated items may have.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HighestLevel {
    pub level: LibraryLevel,
}

/// Names the report of a share or of messages, or one reported message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportId {
    pub id: Uuid,
}

/// Keeps an account from something, or allows it again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StopUser {
    pub id: Uuid,
    pub from: StopFrom,
    pub stopped: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum StopFrom {
    /// Sending private links and inviting to shared stories. Links that nobody has
    /// used yet are deleted.
    Sharing,
    /// Publishing in the library. What is already there stays.
    Publishing,
}
