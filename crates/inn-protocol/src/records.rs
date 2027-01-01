use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

/// The kinds of encrypted record. The server sees the kind and nothing else
/// about what a record holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Collection {
    Character,
    Chat,
    Message,
    Persona,
    Lorebook,
    /// One piece of a lorebook, which is always its parent.
    Lore,
    Preset,
    /// A user's own AI service, including its address and key.
    Provider,
    Settings,
    Memory,
    /// A map of a story or a scene, which is always its parent.
    Map,
    /// A character, persona or piece of lore as it is in one story, which is always
    /// its parent.
    Own,
    Scene,
    /// A kind of piece that the user made.
    Kind,
    /// A private share the user made or received.
    Share,
    /// A place in a story with several people, with the keys to it.
    Together,
}

impl Collection {
    /// Whether a record of this kind may sit below `parent`, or on its own.
    pub fn fits_below(self, parent: Option<Self>) -> bool {
        match self {
            Self::Message | Self::Memory => matches!(parent, None | Some(Self::Chat)),
            Self::Map => matches!(parent, Some(Self::Chat | Self::Scene)),
            Self::Own => parent == Some(Self::Chat),
            Self::Lore => parent == Some(Self::Lorebook),
            _ => parent.is_none(),
        }
    }

    /// Whether records of this kind may have a parent at all.
    pub fn can_have_parent(self) -> bool {
        matches!(
            self,
            Self::Message | Self::Memory | Self::Map | Self::Own | Self::Lore
        )
    }
}

/// The first byte of everything the vault seals, which is the format.
pub const SEALED_FORMAT: u8 = 0x21;
/// How many bytes the vault adds to the padded content.
pub const SEALED_OVERHEAD: usize = 133;

/// One encrypted record as the server stores it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Record {
    pub id: Uuid,
    pub collection: Collection,
    /// Groups records for paging. A message's parent is its chat.
    pub parent: Option<Uuid>,
    /// Starts at 1 and rises by one with each write to this record.
    pub version: u32,
    /// Rises with every change this user makes. Drives sync.
    #[ts(type = "number")]
    pub seq: u64,
    /// Base64 ciphertext. Absent once the record is deleted.
    pub blob: Option<String>,
}

/// Create, replace or delete one record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecordWrite {
    pub id: Uuid,
    pub collection: Collection,
    pub parent: Option<Uuid>,
    /// The version being replaced, or 0 to create. A mismatch is a conflict.
    pub base_version: u32,
    /// Base64 ciphertext, or none to delete.
    pub blob: Option<String>,
}

/// Applied together or not at all. `vault_unproven`: show the key of the vault that
/// locks what this replaces or deletes, or something below it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecordBatch {
    pub writes: Vec<RecordWrite>,
}

/// Asks for the records in one place, newest first. Sent as a body, because
/// proxies write addresses into their logs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecordQuery {
    pub collection: Collection,
    /// None asks for records that have no parent.
    pub parent: Option<Uuid>,
    /// Continue from the `next` of an earlier page.
    #[ts(type = "number | null")]
    pub before: Option<u64>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecordPage {
    pub records: Vec<Record>,
    /// Pass back as `since` or `before` to continue. None at the end.
    #[ts(type = "number | null")]
    pub next: Option<u64>,
    /// This user's highest `seq`. If it is lower than one the browser has seen,
    /// the server was restored from an older backup.
    #[ts(type = "number")]
    pub latest: u64,
}

/// Deletes the pictures of a record that it no longer uses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KeepPictures {
    pub record: Uuid,
    /// The version in which only `keep` are used. Refused if it is not the newest.
    pub version: u32,
    /// Pictures of other records may be in here. At most 1000.
    pub keep: Vec<Uuid>,
}

/// Names one picture, to fetch or delete it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PictureId {
    pub id: Uuid,
}

/// Asks for the pictures a person has, to put them into their own copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PictureQuery {
    /// `next` of the page before. None begins at the start.
    pub after: Option<Uuid>,
}

/// Pictures in no particular order, without their contents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PicturePage {
    pub pictures: Vec<PictureInfo>,
    /// None on the last page.
    pub next: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PictureInfo {
    pub id: Uuid,
    /// The record it belongs to and is deleted with.
    pub record: Uuid,
}
