//! Several people in one story. The host opens a story of theirs, and players
//! join it by links that work once.
//!
//! Everything people write is locked before it leaves their browser. The server
//! knows who is in a story, who wrote what kind of record, and when. It never
//! gets a key, not even a public one. Days are seconds since 1970, rounded down
//! to the day.
//!
//! A player goes by an id made for this one story. Players never learn each
//! other's account, or that they have met in another story.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Destination, Going, Private};

/// The most people in one story, the host included.
pub const MAX_PLAYERS: usize = 6;

/// The first byte of what an invite link opens, which is the format.
pub const INVITE_FORMAT: u8 = 0x42;
/// How many bytes that format adds to the padded content.
pub const INVITE_OVERHEAD: usize = 61;
/// The first byte of what is locked for one person. The second says for what.
pub const BOX_FORMAT: u8 = 0x43;
pub const BOX_OVERHEAD: usize = 95;
pub const BOX_ASK: u8 = 6;
pub const BOX_KEY: u8 = 7;
pub const BOX_RECORD: u8 = 1;

/// What a record of a shared story is. The server needs it to decide who may
/// write it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherKind {
    /// Everybody writes their own, and the host those of the characters.
    Message,
    /// A player's persona, for the host alone. Written by that player.
    Persona,
    /// A player asks the host's browser for something, such as another reply.
    Wish,
    /// A player's signed yes to an AI service and to what the story holds, for the
    /// host alone.
    Yes,
    /// The story itself, its scene and its settings. This and all that follow
    /// are the host's to write.
    Story,
    /// One of the cast, as everybody may see it.
    Cast,
    /// Lines of the Ledger.
    Ledger,
    /// What the host adds to a message, such as who was there.
    Notes,
    /// Says what counts of all that was locked with the key before.
    Closing,
}

/// Where a shared story stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherState {
    Open,
    /// Somebody left, a backup came back, or the host's account is switched off.
    /// Nothing new is taken until the host has made a new key.
    WaitsForHost,
    /// It can only be read, and only until `last_day`.
    Ended,
}

/// A key of the story, locked for one player and signed by the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HandedKey {
    pub player: Uuid,
    /// The vault that the key belongs to. Each new key has a new one.
    pub vault: Uuid,
    /// Base64.
    pub blob: String,
}

/// Who plays, locked with the story's key and signed by the host. The server
/// cannot add anybody to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlayerList {
    /// The time in milliseconds, and always higher than the last one.
    #[ts(type = "number")]
    pub number: u64,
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
    /// Who is still in it. Somebody can have left since the list was made.
    pub still_in: Vec<Uuid>,
    /// Every key that was handed to this player. They get no record that was locked
    /// with another one.
    pub handed: Vec<HandedKey>,
    /// Once it has ended: the last day on which it can be read.
    #[ts(type = "number | null")]
    pub last_day: Option<i64>,
}

/// A story that somebody is no longer in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LeftStory {
    pub story: Uuid,
    pub player: Uuid,
    /// The last day on which they can delete what they wrote.
    #[ts(type = "number")]
    pub last_day: i64,
}

/// Everything about shared stories that belongs to the person asking.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherList {
    pub stories: Vec<TogetherInfo>,
    /// The ids under which they still wait to be let in.
    pub asked: Vec<Uuid>,
    pub left: Vec<LeftStory>,
}

/// Names a shared story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherId {
    pub story: Uuid,
}

/// Names a player of a shared story, or somebody who asks to be one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherPlayer {
    pub story: Uuid,
    pub player: Uuid,
}

/// Leaves a shared story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LeaveTogether {
    pub story: Uuid,
    /// Also deletes what they wrote in it.
    pub erase: bool,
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

/// A link as the host sees it. It leaves the list after its last day, or once
/// somebody was let in with it.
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

/// Stops a link, and refuses whoever has asked with it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StopJoinLink {
    pub story: Uuid,
    pub id: Uuid,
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
    /// Random, made in the browser for this story only.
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

/// Lets somebody in who has asked, with keys that the story has already. For "from
/// here on" use [`NewTogetherKey`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LetIn {
    pub story: Uuid,
    pub player: Uuid,
    /// The number of the list that `players` follows. If another one came between
    /// them, it is a `conflict`.
    #[ts(type = "number")]
    pub replaces: u64,
    pub players: PlayerList,
    /// The present key, and those before it that they may have. For this player.
    pub handed: Vec<HandedKey>,
}

/// Gives the story a new key, and opens it again if it waited for that. Can let
/// somebody in at the same moment, who then gets nothing from before.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewTogetherKey {
    pub story: Uuid,
    pub vault: Uuid,
    #[ts(type = "number")]
    pub replaces: u64,
    pub players: PlayerList,
    /// Somebody who has asked to join.
    pub lets_in: Option<Uuid>,
    /// The new key, once for everybody who is in it from now on, except the host. A
    /// `conflict` if somebody has left meanwhile.
    pub handed: Vec<HandedKey>,
    /// As in [`TogetherBatch`]: the closing has to know the newest message.
    #[ts(type = "number")]
    pub seen: u64,
    /// New records of the kind `closing`, locked with the key before this one, so
    /// that whoever comes in now gets nothing of them.
    pub closing: Vec<TogetherWrite>,
}

/// One locked record of a shared story. The signature is inside the lock.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherRecord {
    pub id: Uuid,
    pub kind: TogetherKind,
    /// The player who wrote it, as the server says. The signature has to agree.
    pub author: Uuid,
    /// Only this player and the host get it, and nobody else learns that it exists.
    pub only: Option<Uuid>,
    /// Starts at 1 and rises by one with each write to this record.
    pub version: u32,
    /// The vault it was first written for. None for a record for one player.
    pub vault: Option<Uuid>,
    /// For a message: the first of its vault has 1, the next one 2, and so on. It
    /// never changes. 0 for everything else.
    #[ts(type = "number")]
    pub place: u64,
    /// Rises with every change. Records for one player have a count of their own.
    /// Somebody who came in later has lower numbers, so that they do not see how
    /// much there was before. A gap says nothing: something may have changed again.
    #[ts(type = "number")]
    pub seq: u64,
    /// Its content is gone for good, and `blob` says who took it away.
    pub removed: bool,
    /// Base64 of the SHA-256 of `blob`, or of the last one there was.
    pub hash: String,
    /// Base64. Absent if its author has deleted all that they wrote. The host's
    /// browser then has to sign that by removing it.
    pub blob: Option<String>,
}

/// Create, replace or remove one record. Only its author can replace it. The host
/// can remove anybody's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherWrite {
    pub id: Uuid,
    pub kind: TogetherKind,
    pub only: Option<Uuid>,
    /// The version being replaced, or 0 to create. A mismatch is a conflict.
    pub base_version: u32,
    /// `blob` is a signed removal, locked with the key that the record had. It has
    /// no content, so it has the smallest size there is. Takes the record's pictures
    /// along, and nothing can be written in its place.
    pub removes: bool,
    /// Base64. For a record for one player: locked for that player.
    pub blob: String,
    /// The same, locked for the host. For a record for one player, and only then.
    pub for_host: Option<String>,
}

/// Applied together or not at all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherBatch {
    pub story: Uuid,
    /// The vault that everything here is locked for, except removals. If the story
    /// has another one by now or waits for it, the answer is `story_closed`. A batch
    /// that only removes is taken until the story ends.
    pub vault: Uuid,
    /// The `place` of the newest message in this vault that the browser has, or 0. If the batch
    /// has a new message and there is a newer one, it is a `conflict`: fetch, put
    /// the message after that one and send it again under the same id. After three
    /// times the next place is kept free for a moment. Other changes do not count.
    #[ts(type = "number")]
    pub seen: u64,
    pub writes: Vec<TogetherWrite>,
}

/// Asks for what changed after `since`, oldest change first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherQuery {
    pub story: Uuid,
    /// False: what everybody gets. True: the records for one player, which count
    /// on their own. The host gets those of all players.
    pub private: bool,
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
    /// The highest `seq` of what was asked for. Some may be missing before it: they
    /// were locked with a key that this player never got.
    #[ts(type = "number")]
    pub latest: u64,
}

/// Names a picture in a shared story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherPicture {
    pub story: Uuid,
    pub id: Uuid,
}

/// Opens the request over which news arrives. Send it as made by the page itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListenTogether {
    pub story: Uuid,
    /// Random, for this one tab.
    pub tab: Uuid,
    /// Nobody is told that this tab is here. The host cannot play in it.
    pub unseen: bool,
}

/// What comes over the open request, one JSON object in each line, whenever any
/// of it changes. Empty lines keep it open. Kept in memory only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TogetherNews {
    /// The highest `seq` of all that this player gets, except records for one player.
    #[ts(type = "number")]
    pub latest: u64,
    /// The highest `seq` among the records for one player.
    #[ts(type = "number")]
    pub private: u64,
    pub state: TogetherState,
    /// The number of the list of players.
    #[ts(type = "number")]
    pub players: u64,
    /// How many ask to be let in. Always 0 for everybody but the host.
    pub asks: u32,
    pub here: Vec<Uuid>,
    pub writing: Vec<Uuid>,
    /// The host's side is at work. Never says on what.
    pub goes_on: bool,
    /// For the host: the tab that plays. None for everybody else.
    pub plays: Option<Uuid>,
}

/// Says what somebody is doing, or that they stopped. Runs out by itself after 10
/// seconds, so say it again in between.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NowDoing {
    pub story: Uuid,
    pub what: Doing,
    pub on: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Doing {
    Writing,
    /// The host's browser lets the story go on.
    Playing,
}

/// Makes this tab the one of the host's that plays, for as long as its request
/// for news is open. A `conflict` if another one does and `take` is false.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlayHere {
    pub story: Uuid,
    pub tab: Uuid,
    pub take: bool,
}

/// Reports one message. From here on the server can read this one, until the admin
/// closes the report. Whoever has left the story can still report what they have.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportMessage {
    /// Made at random by the page, the same for all that are reported together.
    pub report: Uuid,
    pub id: Uuid,
    pub version: u32,
    /// The message's own key, 32 bytes in base64. It opens nothing else.
    #[ts(as = "String")]
    pub key: Private<String>,
    /// Base64, exactly as the server gave it out.
    pub blob: String,
    /// The picture that the message names, if it is to be reported too.
    pub picture: Option<ReportPicture>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportPicture {
    /// The picture's own key, 32 bytes in base64.
    #[ts(as = "String")]
    pub key: Private<String>,
    /// Base64.
    pub blob: String,
}

/// For the admin: messages that somebody reported together.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportedMessages {
    pub report: Uuid,
    /// The day of the report.
    #[ts(type = "number")]
    pub day: i64,
    /// In the order in which they were reported.
    pub messages: Vec<ReportedMessage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportedMessage {
    pub id: Uuid,
    /// Whose session sent it. Null if they have deleted their account since.
    pub account: Option<Uuid>,
    /// The admin has stopped this account from sharing.
    pub stopped: bool,
    #[ts(type = "number")]
    pub sent_day: i64,
    pub picture: bool,
    /// A picture was reported with it, and could not be kept.
    pub picture_left_out: bool,
}

/// What stands in a reported message. All of it is what its sender said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportedContent {
    pub id: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// The name shown on it, such as the persona's.
    #[ts(as = "Option<String>")]
    pub name: Option<Private<String>>,
    pub written_by: Option<TogetherAuthor>,
    /// The place that a player typed in to go to. Others read it.
    #[ts(as = "Option<String>")]
    pub going_to: Option<Private<String>>,
    /// No browser of ours shows a message like this. `text` is then all that stood
    /// in it, as it was sent.
    pub unreadable: bool,
    /// It names another player than the one whose session sent it. Trust the
    /// account.
    pub names_another: bool,
}

/// What a message of a shared story says to everybody, apart from what the engine
/// needs. Browsers and the server read it with [`read_message`] alone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageText {
    pub text: Private<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<Private<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written_by: Option<TogetherAuthor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picture: Option<ShownPicture>,
    #[serde(default)]
    pub going: Option<Going>,
}

impl MessageText {
    /// The words of a player's own in "Go there". None for a place of the host's.
    pub fn going_to(&self) -> Option<&Private<String>> {
        match &self.going.as_ref()?.to {
            Destination::Named(name) => Some(name),
            Destination::Place(_) => None,
        }
    }
}

/// A picture as a message names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShownPicture {
    pub id: Uuid,
    /// Of the locked picture: SHA-256 in base64.
    pub hash: Private<String>,
}

/// Reads the content of a message, or says that it cannot be read. A browser shows
/// nothing of a message that this refuses. `JSON.parse` alone would take some of
/// them, such as one with two texts, and then show what a report does not.
pub fn read_message(content: &[u8]) -> Option<MessageText> {
    serde_json::from_slice(content).ok()
}

/// Who chose the words of a host's message, as the host's browser says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherAuthor {
    Person,
    Ai,
    /// An AI, and then the host changed it.
    AiChanged,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Everything here but the first few passes `JSON.parse`, or could be shown.
    #[test]
    fn a_message_is_read_in_one_way_only() {
        let hash = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";
        let id = Uuid::nil();
        let picture =
            format!(r#"{{"text":"","picture":{{"id":"{id}","hash":"{hash}"}},"from":"narrator"}}"#);
        for good in [
            r#"{"text":"Hello."}"#,
            r#"{"text":"\ud83d\ude42","name":null,"picture":null,"notes":{"a":1}}"#,
            r#"{"text":"Hi","name":"Wren","written_by":"ai_changed"}"#,
            &picture,
            r#"{"text":"","going":{"to":{"named":"The quay"},"with":[]}}"#,
            r#"{"text":"","going":null}"#,
        ] {
            assert!(read_message(good.as_bytes()).is_some(), "{good}");
        }
        for odd in [
            "null",
            "{}",
            r#""Hello.""#,
            r#"{"text":5}"#,
            r#"{"text":"Hi","text":"Something else"}"#,
            r#"{"text":"Hello.\ud83d"}"#,
            r#"{"text":"Hi","name":5}"#,
            r#"{"text":"Hi","written_by":"robot"}"#,
            r#"{"text":"Hi","picture":{}}"#,
            r#"{"text":"Hi","going":"The quay"}"#,
            r#"{"text":"Hi","going":{"to":{"named":"The quay"}}}"#,
            r#"{"text":"Hi","going":{"to":{"named":"The quay"},"with":[],"note":"Hm"}}"#,
            r#"{"text":"Hi","going":{"to":{"named":"The quay","named":"Hm"},"with":[]}}"#,
            r#"{"text":"Hi","going":{"to":{"named":"Hm"},"to":{"named":"Hm"},"with":[]}}"#,
            r#"{"text":"Hi","going":null,"going":{"to":{"named":"Hm"},"with":[]}}"#,
            r#"{"text":"Hi","going":{"to":{"named":"The quay\ud83d"},"with":[]}}"#,
            r#"{"text":"Hi","picture":"00000000-0000-0000-0000-000000000000"}"#,
        ] {
            assert!(read_message(odd.as_bytes()).is_none(), "{odd}");
        }
        assert!(read_message(b"{\"text\":\"\xff\"}").is_none());
    }
}
