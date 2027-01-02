//! Characters, lore, events and scenes.
//!
//! A character and a piece of lore are the same type, a [`Piece`], so every
//! feature works on both. All of this is private and lives inside encrypted
//! records. The one exception is a [`PublicStory`], which a user publishes.
//!
//! Unknown fields are refused everywhere in this module. In a published item
//! they could carry something the user never saw. In a private one they mean
//! that the page is older than the record, and saving it would lose them.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use ts_rs::TS;
use uuid::Uuid;

use crate::{AuthorNote, LedgerStart, LibraryLevel, Private};

mod limits;
mod public;
mod share;

pub use limits::*;
pub use public::*;
pub use share::*;

/// A character, or anything else a story can refer to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Piece {
    /// The same as the id of the record that holds it.
    pub id: Uuid,
    pub kind: KindRef,
    #[ts(as = "String")]
    pub name: Private<String>,
    /// One line that sums it up. Every model in the scene may read it, so it
    /// holds no secrets. For a [`spoiler`](Self::spoiler), only the narrator
    /// and the "when it fits" request do.
    #[serde(default)]
    #[ts(as = "String")]
    pub summary: Private<String>,
    /// An encrypted picture that belongs to this record.
    #[serde(default)]
    pub picture: Option<Uuid>,
    /// Colours the name and what it says. None means the app picks one.
    #[serde(default)]
    pub accent: Option<Accent>,
    #[serde(default)]
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    /// Who made it, as they wish to be named.
    #[serde(default)]
    #[ts(as = "String")]
    pub creator: Private<String>,
    /// In years, for anything that has one.
    #[serde(default)]
    pub age: Option<u32>,
    /// What others call them beside their name. Whoever may know the person may know
    /// these too, so a name that is a secret belongs in a section.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub nicknames: Vec<Private<String>>,
    #[serde(default)]
    pub sections: Vec<Section>,
    #[serde(default)]
    pub importance: Importance,
    #[serde(default)]
    pub usage: Usage,
    /// Where its sections stand, unless one says otherwise.
    #[serde(default)]
    pub place: PromptPlace,
    /// Other pieces this one leads to. When this one is used, those with
    /// [`Usage::when_linked`] are used too. It goes one step and no further.
    #[serde(default)]
    pub links: Vec<Uuid>,
    /// Who and what belongs to them. Not the same as [`links`](Self::links), which only
    /// decide what else comes along.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tie>>", optional)]
    pub ties: Vec<Tie>,
    /// Hidden from the person playing until they choose to look.
    #[serde(default)]
    pub spoiler: bool,
    /// Present on anyone who can speak for themselves.
    #[serde(default)]
    pub voice: Option<Voice>,
    /// The assistant drafted some of it after reading something private, which
    /// may show in the text. Nothing that leaves the user's own records carries
    /// this. Only the user switches it off, after reading all of the text.
    #[serde(default)]
    pub drafted_from_private: bool,
    /// The assistant drafted some of it while its conversation held text that somebody
    /// else may have written. A conversation that reads this counts it as such text too.
    /// It goes as [`Piece::drafted_from_private`] goes, and leaves as little.
    #[serde(default)]
    pub drafted_from_outside: bool,
    /// Made for a story or a scene, or came along with one, so it stands with those that
    /// use it and not among one's templates. Which ones they are is never written here,
    /// but looked up in what uses it. Nothing that leaves the user's own records carries
    /// this, and no AI is told.
    #[serde(default)]
    pub for_story: bool,
    /// It came with the app, so the user and the app wrote all of it, unless it is marked
    /// with `drafted_from_outside`. Only the app's own copy of a ready-made story sets it,
    /// and whatever comes from outside loses it, because a file can say anything. It says
    /// nothing of who made it or what may be published. It leaves as little as the others.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub shipped: bool,
    /// Parts that the user wants to stay empty, so that the assistant does not offer to
    /// fill them again. It goes as [`Piece::for_story`] goes, and leaves as little.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<EmptyPart>>", optional)]
    pub left_empty: Vec<EmptyPart>,
    /// Milliseconds since 1970, by the clock of the browser in which it was made, copied
    /// or brought in, so that two of the same name can be told apart. None on whatever is
    /// older than this field, and on lore. Nothing that leaves the user's own records
    /// carries this, and no AI that plays a story is told.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number", optional)]
    pub made: Option<u64>,
    /// Present on events.
    #[serde(default)]
    pub plan: Option<Plan<Uuid>>,
    /// Of a persona: what their player does not want. Every AI that writes in a story
    /// of theirs is told. Never part of a share, a publication or an exported file.
    #[serde(default)]
    pub limits: Vec<PlayerLimit>,
    /// Of a persona: what their player would like to happen, in the order in which it
    /// may. See [`Wish`] for who may read it.
    #[serde(default)]
    pub wishes: Vec<Wish>,
    /// What an imported file held that has no field here, for exporting it
    /// again. Never sent to an AI and never published.
    #[serde(default)]
    #[ts(type = "Record<string, unknown>")]
    pub kept: Private<Map<String, Value>>,
}

/// What somebody else, or a place, is to the piece that holds this. The other one may hold
/// a tie of their own that says something else, or none: he can be her brother without
/// knowing it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Tie {
    pub id: Uuid,
    /// None for somebody without a page, and for whoever is played.
    pub to: Option<Uuid>,
    /// What the other was called when this was written, for when nothing has the id in
    /// `to` any more. `{{user}}` is whoever is played.
    #[ts(as = "String")]
    pub name: Private<String>,
    /// In a word or two, such as "sister" or "lives here".
    #[ts(as = "String")]
    pub what: Private<String>,
    /// One line about it. May be empty.
    #[ts(as = "String")]
    pub line: Private<String>,
    /// Which models may be sent it, as with a section.
    pub reader: Reader,
}

/// A part of a character that can be empty.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EmptyPart {
    Line,
    Age,
    Profile,
    Personality,
    Appearance,
    Background,
    WayOfTalking,
    Examples,
    /// A tie to somebody.
    Ties,
    /// A tie to where they live.
    Home,
}

/// Something that a player would like to happen without having asked for it.
///
/// No AI that writes, remembers or directs gets it, and nothing says that there is
/// one. Only the request that drafts hints from it holds it, after the user has said
/// yes to that. It is never part of a share, a publication, an exported file or a
/// story with several players.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Wish {
    pub id: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Off means that it waits, and the next one has its turn.
    #[serde(default = "yes")]
    pub on: bool,
    /// The hints stay covered on the screen until the user looks, because an AI
    /// drafted them.
    #[serde(default)]
    pub covered: bool,
    /// From faint to plain. The last one is the offer itself. Each is given once in a
    /// story.
    #[serde(default)]
    pub hints: Vec<WishHint>,
}

/// One small thing that can happen. One voice gets it, for one reply, and not why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct WishHint {
    pub id: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
}

fn yes() -> bool {
    true
}

/// Something that a player does not want in a story.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PlayerLimit {
    pub id: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Never left out of the data, so that a firm limit cannot turn into a wish.
    pub firmness: Firmness,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Firmness {
    /// It must not happen.
    Never,
    /// They would rather not have it.
    RatherNot,
}

/// One titled part of a piece. Changing one never touches another.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Section {
    /// Stays the same when the section is renamed or moved.
    pub id: Uuid,
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Never left out of the data, so that a missing value cannot open it up.
    pub reader: Reader,
    /// The assistant may not change it.
    #[serde(default)]
    pub locked: bool,
    /// None means the piece's own.
    #[serde(default)]
    pub place: Option<PromptPlace>,
    /// How strongly a trait shows in what they say and do. None sends the text as it
    /// is. Counts only for a piece with a voice.
    #[serde(default)]
    pub shows: Option<Shows>,
    /// Read by whoever reads the section, after its text.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Trait>>", optional)]
    pub traits: Vec<Trait>,
}

/// One side of somebody. From a template or not, the words are the person's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Trait {
    #[ts(as = "String")]
    pub name: Private<String>,
    /// How it shows, in a sentence or two.
    #[ts(as = "String")]
    pub text: Private<String>,
}

impl Section {
    /// The text and the traits below it, as an AI and other people read them.
    pub fn whole(&self) -> Cow<'_, str> {
        with_traits(self.text.expose(), &self.traits)
    }
}

/// The traits as lines below a text.
pub fn with_traits<'a>(text: &'a str, traits: &[Trait]) -> Cow<'a, str> {
    let lines = traits.iter().filter_map(|one| {
        let (name, text) = (one.name.expose().trim(), one.text.expose().trim());
        let name = name.trim_end_matches('.');
        match (name.is_empty(), text.is_empty()) {
            (true, true) => None,
            (true, false) => Some(format!("- {text}")),
            (false, true) => Some(format!("- {name}.")),
            (false, false) => Some(format!("- {name}. {text}")),
        }
    });
    let lines: Vec<String> = lines.collect();
    if lines.is_empty() {
        return Cow::Borrowed(text);
    }
    let text = text.trim_end();
    let between = if text.is_empty() { "" } else { "\n" };
    Cow::Owned(format!("{text}{between}{}", lines.join("\n")))
}

/// So that a short temper does not become the whole character.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Shows {
    /// Now and then, when something brings it out.
    Hint,
    Noticeable,
    Strong,
}

/// Which models may be sent a section.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Reader {
    /// Whoever speaks in the scene.
    Everyone,
    /// The character it belongs to, and the narrator.
    Character,
    Narrator,
    /// No AI at all: a note for people.
    Nobody,
}

/// Where text stands in a prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum PromptPlace {
    /// With the character it describes. For lore, wherever suits best.
    #[default]
    Auto,
    /// With the instructions, where rules belong.
    Instructions,
    BeforeCharacters,
    AfterCharacters,
    /// With the description of the situation.
    Scenario,
    /// Among the messages, with this many below it.
    AmongMessages {
        below: u32,
    },
    /// The last thing the model reads.
    End,
}

/// How much a piece matters, from least to most.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize, TS,
)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Importance {
    Minor,
    Supporting,
    #[default]
    Standard,
    Important,
    Critical,
}

/// When a piece is used. Any one of the ways is enough.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Usage {
    /// Off means never, whatever the rest says.
    pub enabled: bool,
    pub always: bool,
    pub words: Triggers,
    /// Not used any more: [`SavedRoleplay::lore_fits`](crate::SavedRoleplay::lore_fits)
    /// decides for the whole story. Kept so that older pieces still open.
    pub when_it_fits: bool,
    /// When a piece that links to it is used.
    pub when_linked: bool,
    /// Out of 100. Below that it is left to chance each time.
    pub chance: u8,
    /// Lower goes earlier among pieces in the same place.
    pub order: i32,
}

impl Default for Usage {
    fn default() -> Self {
        Self {
            enabled: true,
            always: false,
            words: Triggers::default(),
            when_it_fits: false,
            when_linked: false,
            chance: 100,
            order: 100,
        }
    }
}

/// Words that bring something in. With no `any`, they never do.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Triggers {
    /// One of these has to appear.
    #[ts(as = "Vec<String>")]
    pub any: Vec<Private<String>>,
    /// A second list that narrows the first. Ignored while empty.
    #[ts(as = "Vec<String>")]
    pub also: Vec<Private<String>>,
    pub also_rule: AlsoRule,
    pub exact_case: bool,
    pub whole_words: bool,
    /// The words are regular expressions.
    pub patterns: bool,
    /// How many of the newest messages are searched. None means the lorebook's
    /// own number, or the app's.
    pub look_back: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AlsoRule {
    #[default]
    Any,
    All,
    NotAll,
    None,
}

/// How much a character tends to say at a time. How long a reply is still
/// depends on the moment, unless the user chose a fixed length.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Wordiness {
    FewWords,
    #[default]
    Usual,
    Talkative,
}

/// What lets a piece speak and take turns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Voice {
    /// Used in place of the name in prompts, unless empty.
    #[ts(as = "String")]
    pub called: Private<String>,
    pub openings: Vec<Opening>,
    /// Lines that show how they talk.
    #[ts(as = "String")]
    pub examples: Private<String>,
    /// How often they speak up unasked, out of 100.
    pub talkativeness: u8,
    /// How long they speak when they do.
    pub wordiness: Wordiness,
    /// The user may play as them.
    pub playable: bool,
    /// Lorebooks that come along with them.
    pub books: Vec<Uuid>,
    /// Their page of the Ledger in a new story, and their outfits. Not published.
    pub ledger: LedgerStart,
}

impl Default for Voice {
    fn default() -> Self {
        Self {
            called: Private::default(),
            openings: Vec::new(),
            examples: Private::default(),
            talkativeness: 50,
            wordiness: Wordiness::default(),
            playable: false,
            books: Vec::new(),
            ledger: LedgerStart::default(),
        }
    }
}

/// A first message to choose from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Opening {
    pub id: Uuid,
    /// May be empty.
    #[serde(default)]
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Meant only for roleplays with several characters.
    #[serde(default)]
    pub group: bool,
    /// When and where it begins.
    #[serde(default)]
    pub stamp: Option<Stamp>,
}

/// Where and when the story is. Everyone on stage is told, so it holds no
/// secrets.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Stamp {
    /// One line, such as "Day 3, evening". May be empty.
    #[ts(as = "String")]
    pub time: Private<String>,
    /// One line, such as "The bakery". May be empty.
    #[ts(as = "String")]
    pub place: Private<String>,
}

/// When an event starts and ends. The user can always do either by hand.
///
/// `Id` is how it names other pieces: a record id in private data, a number in
/// a published item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(
    default,
    deny_unknown_fields,
    bound(deserialize = "Id: Deserialize<'de>")
)]
#[ts(export)]
pub struct Plan<Id> {
    /// Any one of these starts it. None means only by hand.
    pub starts: Vec<Start<Id>>,
    /// Ends after this many messages.
    pub lasts: Option<u32>,
    pub outcomes: Vec<Outcome<Id>>,
    pub again: Again,
    /// A secret that comes out as it begins. Left out where there is none, so that
    /// every other event stays as it was.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reveals: Option<Reveals<Id>>,
}

/// A section that only somebody and the narrator read. When the event begins, everybody
/// who is there learns it, and the section keeps its reader. The event begins by itself
/// only while that somebody is in the scene.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Reveals<Id> {
    /// Whose secret it is.
    pub piece: Id,
    /// In a published item its place among the sections of that piece, from 0.
    pub section: Id,
}

impl<Id> Default for Plan<Id> {
    fn default() -> Self {
        Self {
            starts: Vec::new(),
            lasts: None,
            outcomes: Vec::new(),
            again: Again::default(),
            reveals: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum Start<Id> {
    /// Once the roleplay is this many messages long.
    AfterMessages { messages: u32 },
    /// When the newest messages hold these words.
    Words(Triggers),
    /// Rolled once for each new message, out of 100.
    Chance { percent: u8 },
    /// When another event ends, with this outcome or, if none is named, any.
    AfterEvent { event: Id, outcome: Option<Id> },
    /// When the story reaches this point. The scene director is asked about it
    /// with its other questions, so without one only the user can start it.
    Reached {
        #[ts(as = "String")]
        point: Private<String>,
        /// Off means that no request asks about it. Always off in anything that
        /// came from outside until the user turns it on.
        #[serde(default)]
        watched: bool,
    },
    /// When the story comes to this time, or skips past it. Read from the stamps, so
    /// no AI is asked. At least one of the two is given.
    AtTime {
        /// The day of the story, from 1. None is every day.
        #[serde(default)]
        day: Option<u16>,
        /// None is any time of that day.
        #[serde(default)]
        time: Option<TimeOfDay>,
    },
    /// Some time, and nobody is told when. The story's seed picks a length of the story
    /// from `since + from` to `since + until`, and from there on it waits for a moment that
    /// fits. It starts once at most, whatever [`Again`] says.
    Sometime {
        /// How many messages the story had when this was wished for. In anything published
        /// it is 0, the beginning of the new story.
        #[serde(default)]
        since: u32,
        /// At least 1.
        from: u32,
        /// At least `from`.
        until: u32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum TimeOfDay {
    Part(DayPart),
    /// On a clock with 24 hours.
    Clock {
        hour: u8,
        minute: u8,
    },
}

/// A time of day in the story.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum DayPart {
    EarlyMorning,
    Morning,
    Noon,
    Afternoon,
    Evening,
    /// Until the next early morning.
    Night,
}

/// One way an event can end.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Outcome<Id> {
    pub id: Id,
    /// What happens in the story. The user picks it by hand, or the scene
    /// director notices it.
    #[ts(as = "String")]
    pub point: Private<String>,
    /// As in [`Start::Reached`].
    #[serde(default)]
    pub watched: bool,
    /// What is remembered afterwards. Empty means `point`.
    #[serde(default)]
    #[ts(as = "String")]
    pub fact: Private<String>,
    /// Nobody in the story notices, so only the narrator remembers it.
    /// Otherwise everyone present does.
    #[serde(default)]
    pub unnoticed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum Again {
    #[default]
    Never,
    /// Can start again once this many messages have passed since it ended.
    AfterPause { messages: u32 },
}

/// Something that happened to an event. Stored with the message where it
/// happened, so that rewinding and branching undo it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct EventChange {
    pub event: Uuid,
    pub change: EventStep,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum EventStep {
    Started,
    /// Left to chance at this message, and it did not start. Kept so that
    /// opening the roleplay again does not roll again.
    Missed,
    Ended {
        /// None if it ran out of time or was ended by hand.
        outcome: Option<Uuid>,
    },
}

/// How an event stands at one point of one branch. Worked out from the
/// [`EventChange`]s on the way there, and never stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum EventState {
    #[default]
    NotStarted,
    Running {
        /// Messages since it started.
        messages: u32,
    },
    Ended {
        messages: u32,
        outcome: Option<Uuid>,
    },
}

/// What sort of thing a piece is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum KindRef {
    BuiltIn(BuiltInKind),
    /// The id of a [`Kind`] the user made. If it is gone, show it as `other`.
    Own(Uuid),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum BuiltInKind {
    Person,
    Place,
    Faction,
    Thing,
    Event,
    Rule,
    Plot,
    Other,
}

/// How pieces of one sort look, and what a new one starts with. The engine
/// decides nothing by kind.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Kind {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    pub accent: Accent,
    pub icon: Icon,
    /// Its pieces are people, so in explicit published items they need an age.
    /// Never left out of the data, because the wrong guess would be unsafe.
    pub people: bool,
    #[serde(default)]
    pub starts_with: KindStart,
}

/// What a new piece of a kind starts with.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct KindStart {
    pub sections: Vec<SectionStart>,
    pub importance: Importance,
    pub usage: Usage,
    pub place: PromptPlace,
    pub voice: bool,
    pub plan: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SectionStart {
    #[ts(as = "String")]
    pub title: Private<String>,
    pub reader: Reader,
    /// Means nothing until somebody has written a text.
    #[serde(default)]
    pub shows: Option<Shows>,
}

/// Colours a user can choose from. The theme decides the exact shades, so that
/// they stay readable in light and dark.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Accent {
    #[default]
    Gray,
    Red,
    Orange,
    Gold,
    Green,
    Teal,
    Blue,
    Purple,
    Pink,
}

/// Icons a user can choose from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Icon {
    Person,
    Place,
    Banner,
    Box,
    Hourglass,
    Scroll,
    Thread,
    Dot,
    Heart,
    Star,
    Moon,
    Flame,
    Leaf,
    Paw,
    Crown,
    Sword,
    Shield,
    Key,
    Coin,
    Book,
    Eye,
    Skull,
}

/// A lorebook. Its pieces are records of their own that sit below it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Book {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub summary: Private<String>,
    #[serde(default)]
    pub picture: Option<Uuid>,
    #[serde(default)]
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    #[serde(default)]
    #[ts(as = "String")]
    pub creator: Private<String>,
    /// How many of the newest messages are searched for trigger words.
    #[serde(default)]
    pub look_back: Option<u32>,
    /// See [`Piece::drafted_from_private`].
    #[serde(default)]
    pub drafted_from_private: bool,
    /// See [`Piece::drafted_from_outside`].
    #[serde(default)]
    pub drafted_from_outside: bool,
    /// See [`Piece::for_story`].
    #[serde(default)]
    pub for_story: bool,
    /// See [`Piece::shipped`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub shipped: bool,
    /// See [`Piece::kept`].
    #[serde(default)]
    #[ts(type = "Record<string, unknown>")]
    pub kept: Private<Map<String, Value>>,
}

/// A ready-made starting point for a roleplay. Rules, events and other lore
/// come from its lorebooks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Scene {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub summary: Private<String>,
    #[serde(default)]
    pub picture: Option<Uuid>,
    #[serde(default)]
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    #[serde(default)]
    #[ts(as = "String")]
    pub creator: Private<String>,
    /// The situation. A section for "this character" is the narrator's here,
    /// because a scene is nobody's.
    #[serde(default)]
    pub sections: Vec<Section>,
    #[serde(default)]
    pub cast: Vec<CastMember>,
    /// Lets cast members share settings, such as a model.
    #[serde(default)]
    pub groups: Vec<CastGroup>,
    #[serde(default)]
    pub books: Vec<Uuid>,
    #[serde(default)]
    pub narrator: Narrator,
    #[serde(default)]
    pub turns: Turns,
    #[serde(default)]
    pub openings: Vec<SceneOpening>,
    #[serde(default)]
    pub page: Page<Uuid>,
    /// How openly a story that begins here is told, see [`SavedRoleplay::level`]. The
    /// story takes it over once. It says something about whoever chose it, so it is
    /// never shared, published or exported, and no AI sets it.
    #[serde(default)]
    pub level: Option<LibraryLevel>,
    /// The user's own words to every AI of a story that begins here, see
    /// [`SavedRoleplay::note`]. The story takes it over once. It tells an AI what to do,
    /// so it is never shared, published or exported, and none is taken from outside.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional = nullable)]
    pub note: Option<AuthorNote>,
    /// See [`Piece::drafted_from_private`].
    #[serde(default)]
    pub drafted_from_private: bool,
    /// See [`Piece::drafted_from_outside`].
    #[serde(default)]
    pub drafted_from_outside: bool,
    /// See [`Piece::shipped`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub shipped: bool,
    /// See [`Piece::made`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number", optional)]
    pub made: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct CastMember {
    pub piece: Uuid,
    /// None means the piece's own.
    #[serde(default)]
    pub importance: Option<Importance>,
    #[serde(default)]
    pub group: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct CastGroup {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Narrator {
    pub style: NarratorStyle,
    /// Added to the app's own instructions for narrators.
    #[ts(as = "String")]
    pub instructions: Private<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum NarratorStyle {
    /// Only characters speak.
    None,
    /// One more voice beside the characters.
    BesideCast { speaks: NarratorTurn },
    /// Writes everyone except the user.
    #[default]
    VoicesEveryone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum NarratorTurn {
    /// For a new scene, a running event, or when nobody present can answer.
    #[default]
    WhenNeeded,
    FirstEachRound,
    LastEachRound,
    WhenAsked,
}

/// Which characters answer the user, and in what order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct Turns {
    pub order: TurnOrder,
    /// The most who speak before the user's next turn, from 1 to 10, because the
    /// user pays for each reply. `List` has as many as there are speakers, up to
    /// 30.
    pub most: u32,
    /// Whoever spoke last may speak again straight away.
    pub repeat: bool,
}

impl Default for Turns {
    fn default() -> Self {
        Self {
            order: TurnOrder::default(),
            most: 3,
            repeat: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TurnOrder {
    /// Those named in the last message, then others by how talkative they are.
    #[default]
    Natural,
    /// Everyone on stage once, in the order of the cast, and then the user.
    List,
    /// Everyone once for each message of the user's, in random order.
    Pooled,
    /// Nobody, until the user picks.
    Manual,
}

/// One way into a scene.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SceneOpening {
    pub id: Uuid,
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// The cast member who says it. None means the narrator.
    #[serde(default)]
    pub speaker: Option<Uuid>,
    /// The cast members who are present when it begins.
    #[serde(default)]
    pub stage: Vec<Uuid>,
    /// When and where it begins.
    #[serde(default)]
    pub stamp: Option<Stamp>,
}

/// What presents a scene to someone choosing one. Never HTML.
///
/// `Id` is how it names pictures, as in [`Plan`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(
    default,
    deny_unknown_fields,
    bound(deserialize = "Id: Deserialize<'de>")
)]
#[ts(export)]
pub struct Page<Id> {
    pub accent: Accent,
    pub blocks: Vec<Block<Id>>,
}

impl<Id> Default for Page<Id> {
    fn default() -> Self {
        Self {
            accent: Accent::default(),
            blocks: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum Block<Id> {
    Heading {
        #[ts(as = "String")]
        text: Private<String>,
        /// None means the page's own.
        accent: Option<Accent>,
    },
    /// Shown with the same limited formatting as messages. Emphasised words
    /// take the accent colour.
    Text {
        #[ts(as = "String")]
        text: Private<String>,
        accent: Option<Accent>,
    },
    Divider,
    Picture {
        picture: Id,
        /// Read out to people who cannot see it.
        #[ts(as = "String")]
        description: Private<String>,
    },
}

#[cfg(test)]
mod tests;
