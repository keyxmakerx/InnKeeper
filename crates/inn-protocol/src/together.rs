//! Several people in one story. The host opens a story of theirs, and players
//! join it by links that work once.
//!
//! Everything people write is locked before it leaves their browser. The server
//! knows who is in a story, who wrote what kind of record, and when. It never
//! knows a key. Days are seconds since 1970, rounded down to the day.
//!
//! A player goes by an id made for this one story. Players never learn each
//! other's account, or that they have met in another story.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Private;

/// The most people in one story, the host included.
pub const MAX_PLAYERS: usize = 6;

/// What a record of a shared story is. The server needs it to decide who may
/// write it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherKind {
    /// Everybody writes their own, and the host those of the characters.
    Message,
    /// What everybody may know of a player's persona. Written by that player.
    Persona,
    /// A player asks the host's browser for something, such as another reply.
    Wish,
    /// The story itself, its scene and its settings. This and all that follow
    /// are the host's to write.
    Story,
    /// One of the cast, as everybody may see it.
    Cast,
    /// An open line of the Ledger.
    Ledger,
    /// What the host's browser worked out about a message: who was there, when it
    /// was and what it changed.
    Notes,
    /// A player's yes to the AI services that read the story, for the host alone.
    Yes,
    /// What a vault held when the host made a new key. Nothing else counts there.
    Closing,
}

/// Where a shared story stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherState {
    Open,
    /// Somebody left, or a backup came back. Nothing new is taken until the host
    /// has made a new key.
    WaitsForHost,
    /// It can only be read, and only until `last_day`.
    Ended,
}

/// The public halves of a player's keys, for this story only. Base64.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlayerKeys {
    pub signing: String,
    pub receiving: String,
}

/// The story's key, locked for one player and signed by the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HandedKey {
    pub player: Uuid,
    /// The vault that the key belongs to. Each new key has a new one.
    pub vault: Uuid,
    /// Base64.
    pub blob: String,
}

/// Who plays, signed by the host. The server cannot add anybody to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlayerList {
    /// Only ever rises.
    pub number: u32,
    /// Base64.
    pub blob: String,
}

/// Opens one's own story to others.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StartTogether {
    /// Random, made in the browser. Not the id of the story in one's own records.
    pub story: Uuid,
    pub vault: Uuid,
    /// The host as a player.
    pub player: Uuid,
    pub keys: PlayerKeys,
    pub players: PlayerList,
}

/// A shared story as one of its players sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherInfo {
    pub story: Uuid,
    /// Who the person asking is in it.
    pub player: Uuid,
    pub host: Uuid,
    pub state: TogetherState,
    /// The vault that new records have to name.
    pub vault: Uuid,
    pub players: PlayerList,
    /// Every key that was handed to this player, so that older messages open too.
    pub handed: Vec<HandedKey>,
    /// Once it has ended: the last day on which it can be read.
    #[ts(type = "number | null")]
    pub last_day: Option<i64>,
}

/// Names a shared story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherId {
    pub story: Uuid,
}

/// Names a player of a shared story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherPlayer {
    pub story: Uuid,
    pub player: Uuid,
}

/// Invites one person.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewJoinLink {
    pub story: Uuid,
    /// Base64 of the hash of the value that finds the link.
    #[ts(as = "String")]
    pub find_hash: Private<String>,
    /// What the link opens: the story's name, what it holds and who reads it.
    /// Base64.
    pub blob: String,
}

/// A link as the host sees it. It leaves the list after its last day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct JoinLinkInfo {
    /// For stopping it. The link does not contain it.
    pub id: Uuid,
    #[ts(type = "number")]
    pub last_day: i64,
    /// Somebody has asked to join with it, so nobody else can.
    pub used: bool,
}

/// Looks at what a link opens, before asking to join.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OpenJoinLink {
    /// Base64 of 32 bytes, made from the secret in the link.
    #[ts(as = "String")]
    pub find: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct JoinLinkContent {
    pub blob: String,
}

/// Asks the host to be let in. Uses up the link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AskToJoin {
    #[ts(as = "String")]
    pub find: Private<String>,
    /// Random, made in the browser.
    pub player: Uuid,
    /// The name, the public keys and what they agreed to, locked with a value from
    /// the link. Base64.
    pub blob: String,
}

/// Somebody who waits to be let in, for the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct JoinAsk {
    /// The link they came with, which tells the host's browser what opens `blob`.
    pub link: Uuid,
    pub player: Uuid,
    pub blob: String,
}

/// Lets somebody in who has asked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LetIn {
    pub story: Uuid,
    pub player: Uuid,
    pub keys: PlayerKeys,
    pub players: PlayerList,
    /// Every key of the story that they may have.
    pub handed: Vec<HandedKey>,
}

/// Opens the story again after somebody left, with a new key for everybody who
/// is still there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewTogetherKey {
    pub story: Uuid,
    pub vault: Uuid,
    pub players: PlayerList,
    pub handed: Vec<HandedKey>,
}

/// One locked and signed record of a shared story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherRecord {
    pub id: Uuid,
    pub kind: TogetherKind,
    /// The player who wrote it. The signature inside has to say the same.
    pub author: Uuid,
    /// Only this player and the host get it. It is locked for them alone, too.
    pub only: Option<Uuid>,
    /// Starts at 1 and rises by one with each write to this record.
    pub version: u32,
    /// Rises with every change in the story.
    #[ts(type = "number")]
    pub seq: u64,
    /// Base64. Absent once the record is deleted.
    pub blob: Option<String>,
}

/// Create, replace or delete one record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherWrite {
    pub id: Uuid,
    pub kind: TogetherKind,
    pub only: Option<Uuid>,
    /// The version being replaced, or 0 to create. A mismatch is a conflict.
    pub base_version: u32,
    /// Base64, or none to delete.
    pub blob: Option<String>,
}

/// Applied together or not at all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherBatch {
    pub story: Uuid,
    /// The `seq` of the newest message that the browser has. If the batch has a
    /// new message and there is a newer one, it is a `conflict`: fetch, put the
    /// message after that one and send again. Other changes do not count, so that
    /// nobody has to write again because of a line in the Ledger.
    #[ts(type = "number")]
    pub seen: u64,
    pub writes: Vec<TogetherWrite>,
}

/// Asks for what changed after `since`, oldest change first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherQuery {
    pub story: Uuid,
    #[ts(type = "number")]
    pub since: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherPage {
    pub records: Vec<TogetherRecord>,
    /// Pass it as `since` to go on. None on the last page.
    #[ts(type = "number | null")]
    pub next: Option<u64>,
    /// The highest `seq` in the story.
    #[ts(type = "number")]
    pub latest: u64,
}

/// What comes over the open request, whenever any of it changes. Kept in memory
/// only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherNews {
    #[ts(type = "number")]
    pub latest: u64,
    pub state: TogetherState,
    /// The number of the list of players.
    pub players: u32,
    /// How many ask to be let in. Always 0 for everybody but the host.
    pub asks: u32,
    pub here: Vec<Uuid>,
    pub writing: Vec<Uuid>,
}

/// Says that one is writing, or no longer. Runs out by itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NowWriting {
    pub story: Uuid,
    pub writing: bool,
}
