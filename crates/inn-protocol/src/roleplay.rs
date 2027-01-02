//! A roleplay and its messages, as the user's encrypted records hold them.
//!
//! The engine does not take these types as they are. It gets what one turn needs:
//! the current branch, and the pieces with their sections.
//!
//! Unknown fields are refused, as in [`crate::Piece`]: they mean that the page
//! is older than the record, and saving it would lose them. A new field needs a
//! default, so that older records can still be read.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::{Meter, count, turns, unique, within};
use crate::{
    EventChange, Importance, LedgerNotes, LedgerSettings, LibraryLevel, MapSettings, Narrator,
    Private, STORY_LIMITS, SceneOpening, Section, ServiceRef, Stamp, StoryClose, StoryPart,
    StoryProblem, Tuning, Turns, Usage,
};

mod together;

pub use together::*;

/// What fits in a roleplay, beside [`STORY_LIMITS`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct RoleplayLimits {
    pub personas: u32,
    /// The safety limit of "Let them talk", in replies.
    pub least_talk: u32,
    pub most_talk: u32,
    /// The longest pause before a character answers another, in seconds.
    pub pause: u32,
    /// Messages that memory reads at once.
    pub least_read: u32,
    pub most_read: u32,
    /// Pieces whose settings differ in this roleplay.
    pub adjusted: u32,
    /// People of whom it is not asked again what they wear.
    pub clothes_left: u32,
    /// AI services allowed to read it.
    pub readers: u32,
    /// Changes to events at one message.
    pub events: u32,
    /// Notes about hints at one message, and wishes dropped in one roleplay.
    pub hints: u32,
    pub dropped: u32,
    /// The user's own nudges, and the letters in one.
    pub nudges: u32,
    pub nudge: u32,
    /// Everything in one record, in bytes of JSON. A little less than the server
    /// takes.
    pub record_bytes: u32,
}

pub const ROLEPLAY_LIMITS: RoleplayLimits = RoleplayLimits {
    personas: 50,
    least_talk: 5,
    most_talk: 100,
    pause: 15,
    least_read: 10,
    most_read: 100,
    adjusted: 2_000,
    clothes_left: 100,
    readers: 100,
    events: 500,
    hints: 20,
    dropped: 1_000,
    nudges: 30,
    nudge: 200,
    record_bytes: 1_000_000,
};

/// One roleplay. A record of the kind `chat`. Its messages are records below it.
///
/// Characters, personas and lorebooks are named by id, so a change to one shows
/// up in every roleplay that has no version of its own, an
/// [`OwnPiece`](crate::OwnPiece). What came from a scene is copied, because the scene may
/// be changed or deleted.
///
/// Never publish or share this. It names AI services and private records.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SavedRoleplay {
    /// The same as the id of the record that holds it.
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    /// From the scene, for the story's page. Never sent to an AI.
    #[serde(default)]
    #[ts(as = "String")]
    pub summary: Private<String>,
    /// An encrypted picture that belongs to this record.
    #[serde(default)]
    pub picture: Option<Uuid>,
    /// The scene it was started from, which may be gone.
    #[serde(default)]
    pub scene: Option<Uuid>,
    /// The situation. A section for "this character" is the narrator's here.
    #[serde(default)]
    pub sections: Vec<Section>,
    /// From the scene, so that the story can start afresh when that is gone. An AI
    /// gets only the one that the user picks, as the first message. Skip a speaker
    /// or somebody on stage who has left the cast: without a speaker, the narrator
    /// says it.
    #[serde(default)]
    pub openings: Vec<SceneOpening>,
    /// Everyone in it, on stage or not. "Turn by turn" follows this order.
    #[serde(default)]
    pub cast: Vec<RoleplayMember>,
    /// Lets members share settings, such as a model.
    #[serde(default)]
    pub groups: Vec<RoleplayGroup>,
    /// Lore also comes in when it fits the scene, although nothing calls for it.
    #[serde(default = "yes")]
    pub lore_fits: bool,
    /// Whoever writes a reply thinks about it first. Nobody sees the thoughts, and
    /// they are kept nowhere.
    #[serde(default)]
    pub think_first: bool,
    #[serde(default)]
    pub books: Vec<Uuid>,
    /// Settings of characters and lore that differ here from the piece's own.
    #[serde(default)]
    pub adjusted: Vec<AdjustedPiece>,
    /// Everyone a person has played here, never empty. Taking one out would
    /// leave their messages without an owner, so they stay in the list.
    pub personas: Vec<RoleplayPersona>,
    /// The one of them who writes the user's next message.
    pub playing: Uuid,
    /// The other groups, while the people are not all in one place. Those on stage
    /// and the persona whom the user plays are the group that is not in here.
    #[serde(default)]
    pub elsewhere: Vec<Elsewhere>,
    /// Whether the group may split up at all.
    #[serde(default = "yes")]
    pub may_split: bool,
    #[serde(default)]
    pub narrator: Narrator,
    #[serde(default)]
    pub narrator_voice: VoiceSettings,
    /// For the AI that answers out of character. Its length is not used.
    #[serde(default)]
    pub outside_voice: VoiceSettings,
    /// For every voice that has no setting of its own.
    #[serde(default)]
    pub voice: VoiceSettings,
    /// Writes memories and does other work in the background. None means the
    /// roleplay's own.
    #[serde(default)]
    pub background_model: Option<ModelRef>,
    /// The AI services that the user has allowed to read this roleplay. Ask before
    /// any other gets a word of it. This holds only because a service with another
    /// address has another id.
    #[serde(default)]
    pub readers: Vec<ServiceRef>,
    #[serde(default)]
    pub turns: Turns,
    #[serde(default)]
    pub talk: Talk,
    #[serde(default)]
    pub director: SceneDirector,
    /// The user's own, for pressing by hand.
    #[serde(default)]
    #[ts(as = "Vec<String>")]
    pub nudges: Vec<Private<String>>,
    /// What becomes of the persona's secret wishes here.
    #[serde(default)]
    pub wishes: WishUse,
    #[serde(default)]
    pub ledger: LedgerSettings,
    #[serde(default)]
    pub memory: MemoryUse,
    /// Whether an AI may join, bring up to date and shorten what is known here.
    #[serde(default)]
    pub tidying: Tidying,
    /// The maps are in records of their own.
    #[serde(default)]
    pub map: MapSettings,
    #[serde(default)]
    pub stamps: Stamps,
    /// How openly it is told, chosen by the user for this story alone. None follows
    /// how openly they write. It is about no AI service and is never shared.
    #[serde(default)]
    pub level: Option<LibraryLevel>,
    /// Whether the narrator makes room for what the user enjoys, which is in a record
    /// of its own. None counts as yes. It is never shared.
    #[serde(default)]
    pub taste: Option<bool>,
    /// Whether a voice answers in a line or two while people talk. None means what
    /// the app does by itself.
    #[serde(default)]
    pub short_lines: Option<bool>,
    /// Whether the story passes over a stretch in which nothing happens. None means
    /// what the app does by itself.
    #[serde(default)]
    pub skip_dull: Option<bool>,
    /// Whether an AI reads the traits of the pieces. None means what the app does by
    /// itself.
    #[serde(default)]
    pub traits: Option<bool>,
    /// Whether a voice is told how the mood that the Ledger notes shows. None means what
    /// the app does by itself.
    #[serde(default)]
    pub moods: Option<bool>,
    /// Of whom the user does not want to be asked again about their clothes. The assistant
    /// offers to note what they wear while the Ledger says nothing of it, and to save it as
    /// an outfit while they have none. No AI is told, and it is never shared.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Uuid>>", optional)]
    pub clothes_left: Vec<Uuid>,
    /// What differs here from the user's menus for close moments. It is never shared.
    #[serde(default, skip_serializing_if = "StoryClose::is_empty")]
    #[ts(as = "Option<StoryClose>", optional)]
    pub close: StoryClose,
    /// The colours of the page, set by hand. None takes them from the story's picture.
    /// Only for whoever plays, and never shared.
    #[serde(default)]
    pub colours: Option<StoryColours>,
    /// The user's own main instructions, in place of the app's. Empty means the
    /// app's.
    #[serde(default)]
    #[ts(as = "String")]
    pub instructions: Private<String>,
    /// The user's own last word, placed after the messages.
    #[serde(default)]
    #[ts(as = "String")]
    pub closing: Private<String>,
    /// Stands among the newest messages.
    #[serde(default)]
    pub note: Option<AuthorNote>,
    /// Chosen when it begins and never changed. Decides the random picks in text
    /// that opens every prompt.
    pub seed: u32,
    /// The last message of the branch on screen. The branch is the way from there
    /// to the first message. None while there are no messages.
    #[serde(default)]
    pub newest: Option<Uuid>,
    /// See [`Piece::drafted_from_private`](crate::Piece::drafted_from_private).
    /// For the texts of this record alone. Comes along from a scene.
    #[serde(default)]
    pub drafted_from_private: bool,
    /// See [`Piece::drafted_from_outside`](crate::Piece::drafted_from_outside).
    #[serde(default)]
    pub drafted_from_outside: bool,
}

fn yes() -> bool {
    true
}

/// Colours that somebody picked for the page of a story. How light each one is comes from
/// the look, so that words stay readable. A page takes the nearest value that it can show.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct StoryColours {
    /// The hue of the room, in degrees.
    pub room: u16,
    /// The hue of what lights it: buttons, links and marks.
    pub light: u16,
    /// How strong they are, in percent.
    pub strength: u16,
}

/// How a roleplay treats the secret wishes of whom the user plays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct WishUse {
    pub on: bool,
    /// The wishes that the user said "Not this" to here, by id.
    pub dropped: Vec<Uuid>,
}

impl Default for WishUse {
    fn default() -> Self {
        Self {
            on: true,
            dropped: Vec::new(),
        }
    }
}

/// What became of a hint at one message. Kept with the message, so that rewinding and
/// branching undo it. It says which hint and never what it is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct HintNote {
    pub hint: Uuid,
    pub what: HintStep,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum HintStep {
    /// The voice that wrote this message was given it.
    Given,
    /// The player went along with it in this message.
    TakenUp,
    /// The player steered away from it in this message.
    TurnedAway,
}

/// What an AI may change in what a roleplay knows. Never the originals, and
/// characters only after a tap, whatever is chosen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Tidying {
    /// Lore, lines of the Ledger and memories. Each time it says so, and can be
    /// taken back.
    #[default]
    ByItself,
    AskFirst,
    Off,
}

/// People who are together in another place than those on stage. A message belongs
/// to whoever was present, so nothing else is stored of a group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Elsewhere {
    pub id: Uuid,
    /// At least one persona, and whoever is with them.
    pub people: Vec<Uuid>,
}

/// A character in a roleplay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RoleplayMember {
    /// May also name a persona who stays in the story while the user plays
    /// another.
    pub piece: Uuid,
    #[serde(default)]
    pub place: Presence,
    /// Speaks only when the user picks them.
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub group: Option<Uuid>,
    #[serde(default)]
    pub voice: VoiceSettings,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RoleplayGroup {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[serde(default)]
    pub voice: VoiceSettings,
}

/// Where a member is, seen from the current scene.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Presence {
    /// In the scene. Only these take turns.
    Stage,
    /// Could walk in. Gets one line in the prompt.
    Nearby,
    /// Not mentioned in the prompt, unless somebody just spoke of them.
    #[default]
    Away,
}

/// Everything else about a piece is the same wherever it is used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct AdjustedPiece {
    pub piece: Uuid,
    /// None means the piece's own.
    #[serde(default)]
    pub importance: Option<Importance>,
    /// None means the piece's own.
    #[serde(default)]
    pub usage: Option<Usage>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RoleplayPersona {
    /// The id of the record.
    pub id: Uuid,
    pub kind: PersonaKind,
}

/// Which kind of record a persona is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PersonaKind {
    Persona,
    /// The user plays one of the characters.
    Character,
    /// Another person plays them, in a story with several people. No AI ever writes
    /// for them. They stay in the list after they have left, so that it is known
    /// for good whose words their messages are.
    Player,
    /// Another person played them, in a story that is the user's alone by now. They
    /// may be played by the user, who makes them a `Character` by it, or by an AI.
    /// Until then, what happened without the user's own stays covered.
    Left,
}

/// What can be set for one voice. None means the next setting that applies: the
/// member's, the group's, the roleplay's, then the user's own.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct VoiceSettings {
    pub model: Option<ModelRef>,
    pub length: Option<ReplyLength>,
    /// Temperature and the like. Each one by itself, and after the roleplay's come
    /// the user's own for the model that writes.
    pub settings: Tuning,
}

/// A model the user has chosen in InnKeeper. Never taken from an imported card
/// or a library item: only the user decides where text goes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ModelRef {
    /// Who reads the text.
    pub service: ServiceRef,
    /// As the service or InnKeeper names it. The user may have typed it.
    #[ts(as = "String")]
    pub model: Private<String>,
}

/// How long a reply should be.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ReplyLength {
    #[default]
    FitsTheMoment,
    /// One to three sentences.
    Short,
    /// One or two paragraphs.
    Medium,
    /// Three to five paragraphs.
    Long,
}

/// How characters talk among themselves, beside [`Turns`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Talk {
    /// The most replies of "Let them talk", from 5 to 100.
    pub limit: u32,
    /// Seconds before a character answers another, from 0 to 15.
    pub pause: u32,
}

impl Default for Talk {
    fn default() -> Self {
        Self {
            limit: 30,
            pause: 3,
        }
    }
}

/// The small AI that may watch over a scene. It only picks from lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct SceneDirector {
    /// None means that there is none. One more service that reads the roleplay.
    pub model: Option<ModelRef>,
    /// Whether it may add one of the [`Nudge`]s to a reply.
    pub nudges: bool,
    /// Whether it marks what is worth remembering.
    pub marks: bool,
}

impl Default for SceneDirector {
    fn default() -> Self {
        Self {
            model: None,
            nudges: true,
            marks: true,
        }
    }
}

/// A push for one reply, in words of ours. The user can press one too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Nudge {
    RaiseTension,
    SlowDown,
    KeepItShort,
    TakeYourTime,
    SurprisingTurn,
    LetItEnd,
}

/// Whether the story keeps track of its time and place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Stamps {
    /// On screen, above each message.
    #[default]
    Shown,
    /// Only in the prompt.
    Background,
    Off,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct AuthorNote {
    #[ts(as = "String")]
    pub text: Private<String>,
    /// How many messages stand below it.
    pub below: u32,
}

/// A picture that goes with a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MessagePicture {
    /// An encrypted picture that belongs to this record.
    pub picture: Uuid,
    /// What it shows, for the user and for reading it aloud. It may tell more than
    /// some characters know, so it never goes into a prompt.
    #[serde(default)]
    #[ts(as = "String")]
    pub description: Private<String>,
}

/// One message. A record of the kind `message` below its roleplay.
///
/// Messages form a tree. Those with the same [`after`](Self::after) are versions
/// of the same moment: another try at a reply, or the first message of another
/// branch. The older [`written`](Self::written) comes first.
///
/// Deleting one message keeps the record, so that the branch stays whole. Call
/// [`empty`](Self::empty) on it and on every other version of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SavedMessage {
    /// The same as the id of the record that holds it.
    pub id: Uuid,
    /// The message before it. None opens the roleplay. Never left out of the
    /// data, because without it the rest of the branch would be lost.
    #[serde(deserialize_with = "Option::deserialize")]
    pub after: Option<Uuid>,
    /// Milliseconds since 1970, by the clock of the browser that wrote it.
    #[ts(type = "number")]
    pub written: u64,
    pub from: Speaker,
    /// The name shown on it, which stays when the piece is renamed. Empty for the
    /// narrator and the voice outside the story.
    #[serde(default)]
    #[ts(as = "String")]
    pub name: Private<String>,
    /// As shown: without the lines that carry the stamp and the next speaker.
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Goes up by one each time the text is edited in place, so that anything
    /// made from the old text can be spotted.
    #[serde(default)]
    pub revision: u32,
    /// Shown to the user but never sent to an AI. Never left out of the data, or
    /// it would be sent.
    pub hidden: bool,
    /// Never left out of the data, because the wrong guess would tell a secret.
    pub present: Present,
    /// Where and when the story is as of this message. None if that did not
    /// change here.
    #[serde(default)]
    pub stamp: Option<MessageStamp>,
    /// Set if it is not part of the story. Never left out of the data, or
    /// everyone would read it as story.
    #[serde(deserialize_with = "Option::deserialize")]
    pub out_of_character: Option<OutOfCharacter>,
    /// What events did here.
    #[serde(default)]
    pub events: Vec<EventChange>,
    /// What became of hints here. Never shown beside the message.
    #[serde(default)]
    pub hints: Vec<HintNote>,
    /// Whoever wrote it was allowed to make the first move in it. What became of that is
    /// read from the messages after it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub first_move: bool,
    /// What it changed on the characters' pages.
    #[serde(default)]
    pub ledger: LedgerNotes,
    /// Worth remembering. An edit of the text removes it.
    #[serde(default)]
    pub mark: Option<MemoryMark>,
    /// What wrote it. None if a person did, or if it is an opening or an import.
    #[serde(default)]
    pub model: Option<ModelRef>,
    #[serde(default)]
    pub ended: ReplyEnd,
    /// The opening it was made from, by the opening's id.
    #[serde(default)]
    pub opening: Option<Uuid>,
    /// The first reply of a "Let them talk" or of a tap on a portrait. A stretch
    /// of replies begins here or after a person's message, whichever is newer.
    #[serde(default)]
    pub begins_stretch: bool,
    #[serde(default)]
    pub picture: Option<MessagePicture>,
}

/// Who wrote a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Speaker {
    /// A person, as this one of the roleplay's personas.
    Persona(Uuid),
    /// The AI, as this member of the cast.
    Character(Uuid),
    Narrator,
    /// The AI that answers out of character. It is nobody in the story, and what
    /// it writes is never story.
    Outside,
}

/// Who was there when a message was written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Present {
    /// The ids of the persona and of the cast on stage, and of whoever the
    /// message brings on stage. Moving somebody later does not change it.
    Known(Vec<Uuid>),
    /// Every character reads the message, also one who joins later. Only for
    /// messages from an imported chat.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MessageStamp {
    pub stamp: Stamp,
    /// The user wrote it, so nothing but the user may change it.
    #[serde(default)]
    pub by_hand: bool,
}

/// A message between the user and an AI, outside the story.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct OutOfCharacter {
    pub reader: MessageReader,
    /// Stays in the prompt after the message has scrolled out of it. Counts only
    /// on a person's own messages.
    #[serde(default)]
    pub standing: bool,
}

/// Which models may read a message that is out of character.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MessageReader {
    Everyone,
    /// This voice and the one outside the story, which reads them all. If it is
    /// not in the roleplay, only the latter.
    Only(Audience),
}

/// One voice whose model reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Audience {
    Character(Uuid),
    Narrator,
    /// The AI that answers out of character.
    Outside,
}

/// How automatic memory reads a roleplay. What is remembered is in records of
/// its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct MemoryUse {
    /// Off, nothing more is read. What is remembered already is still told.
    pub on: bool,
    /// How many messages are read at once. Each time costs a request.
    pub every: u32,
    /// How far memory had read when the user last looked at it: the id of a
    /// message. What came from later ones is marked. None marks nothing.
    pub seen: Option<Uuid>,
    /// It begins after the messages of a chat that was brought in from a file.
    /// Reading those too can take many requests, so the user decides it.
    pub skips_imported: bool,
    /// Old messages are found by their meaning too, not only by their words. A
    /// small model in the browser does it, and each device downloads that once.
    pub by_meaning: bool,
    /// After an event that came some time, a request asks by itself what is different for
    /// good. None until the user touches the switch: then it does so with a model over the
    /// internet, and with one at home only by hand.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub asks_after: Option<bool>,
}

impl Default for MemoryUse {
    fn default() -> Self {
        Self {
            on: true,
            every: 30,
            seen: None,
            skips_imported: false,
            by_meaning: true,
            asks_after: None,
        }
    }
}

/// Why a message is worth remembering.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MemoryMark {
    Promise,
    Decision,
    SecretOut,
    Hurt,
    Feelings,
    Item,
    /// Someone came or left for good.
    Parting,
    /// Something lasting about who somebody is, such as their past or family.
    Past,
    /// The scene has come to rest.
    Rest,
    /// The user gave no reason.
    Other,
}

/// How the writing of a reply came to its end. A reply of which nothing arrived,
/// or that the service marked as a refusal, is never stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ReplyEnd {
    /// Also for everything that no AI wrote.
    #[default]
    Complete,
    /// It reached the safety limit, so the screen offers to finish it.
    TooLong,
    /// The user stopped it or wrote before it was done.
    Interrupted,
    /// The service failed on the way, or the page was closed.
    Broken,
}

/// A long list of ids and settings can fill a record without much text.
pub(crate) fn fits(record: &impl Serialize) -> Result<(), StoryProblem> {
    let most = ROLEPLAY_LIMITS.record_bytes;
    let bytes = serde_json::to_vec(record).map_or(usize::MAX, |json| json.len());
    if bytes > most as usize {
        return Err(StoryProblem::TooBig { most });
    }
    Ok(())
}

impl SavedRoleplay {
    /// Nobody is in two places, and no group is without a persona.
    fn check_groups(&self) -> Result<(), StoryProblem> {
        let part = StoryPart::Elsewhere;
        count(part, self.elsewhere.len(), ROLEPLAY_LIMITS.personas)?;
        unique(part, self.elsewhere.iter().map(|group| group.id))?;
        let apart = || self.elsewhere.iter().flat_map(|group| &group.people);
        // Somebody of the cast who is said to be on stage too is elsewhere, and whoever
        // has left the cast is nobody. Both can happen when the changes of two devices
        // are put together.
        unique(part, apart().chain([&self.playing]))?;
        let is_persona = |id: &Uuid| self.personas.iter().any(|one| one.id == *id);
        let has_persona = |group: &Elsewhere| group.people.iter().any(is_persona);
        match self.elsewhere.iter().all(has_persona) {
            true => Ok(()),
            false => Err(StoryProblem::Missing { part }),
        }
    }

    /// Call before saving.
    pub fn check(&self) -> Result<(), StoryProblem> {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.heading(&self.name, &self.summary, &[])?;
        meter.sections(&self.sections)?;
        meter.scene_openings(&self.openings)?;

        count(StoryPart::Cast, self.cast.len(), STORY_LIMITS.cast)?;
        unique(StoryPart::Cast, self.cast.iter().map(|m| m.piece))?;
        count(StoryPart::Groups, self.groups.len(), STORY_LIMITS.groups)?;
        unique(StoryPart::Groups, self.groups.iter().map(|g| g.id))?;
        for group in &self.groups {
            meter.text(StoryPart::Groups, &group.name, STORY_LIMITS.title)?;
        }
        count(StoryPart::Books, self.books.len(), STORY_LIMITS.books)?;

        let part = StoryPart::Adjusted;
        count(part, self.adjusted.len(), ROLEPLAY_LIMITS.adjusted)?;
        unique(part, self.adjusted.iter().map(|a| a.piece))?;
        for usage in self.adjusted.iter().filter_map(|a| a.usage.as_ref()) {
            meter.usage(usage)?;
        }

        let part = StoryPart::Personas;
        count(part, self.personas.len(), ROLEPLAY_LIMITS.personas)?;
        unique(part, self.personas.iter().map(|p| p.id))?;
        // Another person's is never the user's to play.
        let is_own = |p: &RoleplayPersona| p.id == self.playing && p.kind != PersonaKind::Player;
        if !self.personas.iter().any(is_own) {
            return Err(StoryProblem::Missing { part });
        }

        self.check_groups()?;
        let part = StoryPart::Ledger;
        count(part, self.clothes_left.len(), ROLEPLAY_LIMITS.clothes_left)?;
        unique(part, self.clothes_left.iter())?;
        self.close.check(&mut meter)?;

        let voices = [&self.voice, &self.narrator_voice, &self.outside_voice];
        let groups = self.groups.iter().map(|group| &group.voice);
        let cast = self.cast.iter().map(|member| &member.voice);
        for voice in voices.into_iter().chain(groups).chain(cast) {
            voice.settings.check()?;
        }

        let readers = self.readers.len();
        count(StoryPart::Readers, readers, ROLEPLAY_LIMITS.readers)?;
        turns(self.turns)?;
        let limits = ROLEPLAY_LIMITS;
        let talk = self.talk;
        within(
            StoryPart::Turns,
            talk.limit,
            limits.least_talk,
            limits.most_talk,
        )?;
        within(StoryPart::Turns, talk.pause, 0, limits.pause)?;

        let nudges = self.nudges.len();
        count(StoryPart::Nudges, nudges, ROLEPLAY_LIMITS.nudges)?;
        for nudge in &self.nudges {
            meter.text(StoryPart::Nudges, nudge, ROLEPLAY_LIMITS.nudge)?;
        }

        let dropped = &self.wishes.dropped;
        count(StoryPart::Wishes, dropped.len(), ROLEPLAY_LIMITS.dropped)?;
        self.ledger.check()?;
        self.map.check()?;
        within(
            StoryPart::Memory,
            self.memory.every,
            limits.least_read,
            limits.most_read,
        )?;
        let narrator = &self.narrator.instructions;
        meter.text(StoryPart::Narrator, narrator, STORY_LIMITS.text)?;
        let part = StoryPart::Instructions;
        for text in [&self.instructions, &self.closing] {
            meter.text(part, text, STORY_LIMITS.text)?;
        }
        meter.note(self.note.as_ref())?;
        fits(self)
    }
}

impl SavedMessage {
    /// Whether a person wrote it. An AI may only have helped them.
    pub fn by_a_person(&self) -> bool {
        matches!(self.from, Speaker::Persona(_))
    }

    /// Deletes what it says and leaves its place in the tree. What events and hints
    /// did here stays, because later messages build on it. So does `first_move`: without
    /// it the next one could come at once, as if nobody had begun here.
    pub fn empty(&mut self) {
        self.name = Private::default();
        self.text = Private::default();
        self.revision = self.revision.saturating_add(1);
        self.hidden = true;
        self.present = Present::Known(Vec::new());
        self.stamp = None;
        self.mark = None;
        self.ledger = LedgerNotes::default();
        self.model = None;
        self.ended = ReplyEnd::Complete;
        self.opening = None;
        self.picture = None;
    }

    /// Call before saving.
    pub fn check(&self) -> Result<(), StoryProblem> {
        // That voice reads every secret, so what it writes must not become story.
        if self.from == Speaker::Outside && self.out_of_character.is_none() {
            let part = StoryPart::Message;
            return Err(StoryProblem::Missing { part });
        }
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.text(StoryPart::Name, &self.name, STORY_LIMITS.name)?;
        meter.text(StoryPart::Message, &self.text, STORY_LIMITS.text)?;
        if let Some(picture) = &self.picture {
            meter.text(StoryPart::Pictures, &picture.description, STORY_LIMITS.text)?;
        }
        meter.stamp(self.stamp.as_ref().map(|s| &s.stamp))?;
        if let Present::Known(ids) = &self.present {
            let most = STORY_LIMITS.cast + ROLEPLAY_LIMITS.personas;
            count(StoryPart::Cast, ids.len(), most)?;
        }
        self.ledger.check()?;
        count(StoryPart::Plan, self.events.len(), ROLEPLAY_LIMITS.events)?;
        count(StoryPart::Wishes, self.hints.len(), ROLEPLAY_LIMITS.hints)?;
        fits(self)
    }
}

#[cfg(test)]
mod tests;
