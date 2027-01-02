//! What the people in one story get to see, and what they send. Each is the
//! content of a record that is locked before it leaves the browser.
//!
//! The host's own records hold everything, also every secret. These types are
//! lists of what goes along, so there is no field for a model, an AI service, a
//! memory, an instruction, an event, a picture's description or a private
//! section. All ids are new ones that lead to nothing in the host's records.

use super::*;
use crate::text::only_what_shows;
use crate::{
    Accent, LedgerChange, MapMade, MapOwnThing, PublicReader, StoryMap, TogetherAuthor, TurnOrder,
};

type Checked = Result<(), StoryProblem>;

/// The story without its cast.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherStory {
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub picture: Option<Uuid>,
    /// The host says that it holds sexual content. Then everyone in it needs a
    /// stated age of 18 or over.
    pub explicit: bool,
    /// The situation, as far as everyone may know it.
    pub sections: Vec<TogetherSection>,
    /// What happened before the story was opened to others, as the host wrote it.
    #[ts(as = "String")]
    pub so_far: Private<String>,
    pub narrator: bool,
    pub order: TurnOrder,
    /// Whether times and places are on screen.
    pub stamps: bool,
    pub ledger: bool,
    /// Everyone's open lines when the story was opened to others.
    pub starts: Vec<LedgerChange>,
    /// Who is on stage now, by the ids of the cast.
    pub stage: Vec<Uuid>,
    /// Who is together in another place. No places, and nobody whom no player's
    /// persona has met.
    pub elsewhere: Vec<Vec<Uuid>>,
    /// Whether the group may split up.
    pub may_split: bool,
}

/// Somebody in the story, as everybody may see them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherCast {
    pub id: Uuid,
    /// A person writes for them, the host or another player.
    pub person: bool,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub age: Option<u32>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub picture: Option<Uuid>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub accent: Option<Accent>,
    pub sections: Vec<TogetherSection>,
}

/// A section that everyone may read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherSection {
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
}

/// A message that the host's browser writes: the characters', the narrator's and
/// the host's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherMessage {
    pub from: TogetherSpeaker,
    /// The name shown on it. Empty for the narrator and the AI beside the story.
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub out_of_character: Option<TogetherReader>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub picture: Option<Uuid>,
    pub written_by: TogetherAuthor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherSpeaker {
    /// The host's. Never one that another person plays.
    Persona(Uuid),
    Character(Uuid),
    Narrator,
    /// The AI that answers out of character.
    Outside,
}

/// For whom a message out of character is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TogetherReader {
    Everyone,
    Narrator,
    /// The AI beside the story.
    Outside,
}

/// What the host's browser works out about a message, whoever wrote it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherNotes {
    /// Who of the cast was there. For a player whose persona was not, the message
    /// is covered. None if nobody knows, so that everyone reads it.
    #[serde(deserialize_with = "Option::deserialize")]
    pub present: Option<Vec<Uuid>>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub stamp: Option<Stamp>,
    /// Never a secret line.
    pub ledger: Vec<LedgerChange>,
}

/// All that a player's browser sends for a message. Who was there, when it was
/// and what it changed is for the host's browser to say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PlayerMessage {
    #[ts(as = "String")]
    pub text: Private<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub out_of_character: Option<TogetherReader>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub picture: Option<Uuid>,
    /// "Go there", which is a part of the message, so that both arrive together.
    #[serde(deserialize_with = "Option::deserialize")]
    pub going: Option<Going>,
}

/// Where a player's persona goes, and with whom. The host's browser checks it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Going {
    pub to: Destination,
    /// Those of the group who come along, by their ids in the shared story.
    pub with: Vec<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Destination {
    /// A place on the player's map, by its id there.
    Place(Uuid),
    /// Any other, as the player has typed it. Nothing says whether the host has one
    /// of that name.
    Named(#[ts(as = "String")] Private<String>),
}

/// The persona that a player brings. For the host alone, whose AI reads the
/// private sections too. Those for no AI stay with the player.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PlayerPersona {
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub age: Option<u32>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub picture: Option<Uuid>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub accent: Option<Accent>,
    pub sections: Vec<PlayerSection>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PlayerSection {
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    pub reader: PublicReader,
}

/// What goes for all maps of the shared story, each of which has a record of its
/// own. Without this one the story has no maps for the players. Somebody's usual place
/// stays with the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherMaps {
    /// Not the host's own number.
    pub seed: u32,
    /// The host has switched on that everybody sees where all others are.
    pub everyone: bool,
}

/// A place that one of the personas has heard of. Each player's browser shows it only
/// if their own persona has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TogetherPlace {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    /// Whoever has only heard of it gets to know its name and nothing else.
    pub hidden: bool,
    /// Empty for a hidden one, as on the host's own map.
    #[ts(as = "String")]
    pub summary: Private<String>,
    /// This, the picture and the colour of a hidden one only once a persona was there.
    pub sections: Vec<TogetherSection>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub picture: Option<Uuid>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub accent: Option<Accent>,
    /// What else the story has called it, in messages that the players have.
    #[ts(as = "Vec<String>")]
    pub also: Vec<Private<String>>,
    /// Others of these that it is linked with.
    pub links: Vec<Uuid>,
}

fn section(meter: &mut Meter, title: &Private<String>, text: &Private<String>) -> Checked {
    let part = StoryPart::Sections;
    meter.text(part, title, STORY_LIMITS.title)?;
    meter.text(part, text, STORY_LIMITS.text)
}

fn sections(meter: &mut Meter, sections: &[TogetherSection]) -> Checked {
    count(StoryPart::Sections, sections.len(), STORY_LIMITS.sections)?;
    let mut all = sections.iter();
    all.try_for_each(|one| section(meter, &one.title, &one.text))
}

/// Everyone in the story opens these, so a secret among them is a fault.
fn no_secret(changes: &[LedgerChange]) -> Checked {
    let part = StoryPart::Ledger;
    match changes.iter().any(LedgerChange::is_secret) {
        true => Err(StoryProblem::Unused { part }),
        false => Ok(()),
    }
}

/// Text from somebody else must hold nothing that cannot be seen.
fn meter() -> Meter {
    Meter::public(STORY_LIMITS.record_bytes)
}

// Both the browser that sends one of these and the one that gets it call `check`.

impl TogetherStory {
    pub fn check(&self) -> Checked {
        let mut meter = meter();
        meter.heading(&self.name, &self.summary, &[])?;
        sections(&mut meter, &self.sections)?;
        meter.text(StoryPart::Message, &self.so_far, STORY_LIMITS.text)?;
        no_secret(&self.starts)?;
        let starts = self.starts.clone();
        LedgerSettings {
            starts,
            ..LedgerSettings::default()
        }
        .check()?;
        count(StoryPart::Cast, self.stage.len(), STORY_LIMITS.cast)?;
        let part = StoryPart::Elsewhere;
        count(part, self.elsewhere.len(), ROLEPLAY_LIMITS.personas)?;
        for group in &self.elsewhere {
            count(part, group.len(), STORY_LIMITS.cast)?;
        }
        let all = self.stage.iter().chain(self.elsewhere.iter().flatten());
        unique(StoryPart::Cast, all)
    }
}

impl TogetherCast {
    /// `explicit` is the story's.
    pub fn check(&self, explicit: bool) -> Checked {
        let mut meter = meter();
        meter.heading(&self.name, &self.summary, &[])?;
        sections(&mut meter, &self.sections)?;
        adult(explicit, self.age)
    }
}

impl TogetherMessage {
    pub fn check(&self) -> Checked {
        let missing = |part| Err(StoryProblem::Missing { part });
        // That voice is nobody in the story.
        if self.from == TogetherSpeaker::Outside && self.out_of_character.is_none() {
            return missing(StoryPart::Message);
        }
        let named = matches!(
            self.from,
            TogetherSpeaker::Persona(_) | TogetherSpeaker::Character(_)
        );
        if !named && !self.name.expose().is_empty() {
            let part = StoryPart::Name;
            return Err(StoryProblem::Unused { part });
        }
        let mut meter = meter();
        meter.text(StoryPart::Name, &self.name, STORY_LIMITS.name)?;
        meter.text(StoryPart::Message, &self.text, STORY_LIMITS.text)
    }
}

impl TogetherNotes {
    pub fn check(&self) -> Checked {
        let present = self.present.as_deref().unwrap_or_default();
        let most = STORY_LIMITS.cast + ROLEPLAY_LIMITS.personas;
        count(StoryPart::Cast, present.len(), most)?;
        meter().stamp(self.stamp.as_ref())?;
        no_secret(&self.ledger)?;
        let changes = self.ledger.clone();
        LedgerNotes {
            read: None,
            changes,
        }
        .check()
    }
}

impl TogetherPlace {
    pub fn check(&self) -> Checked {
        let mut meter = meter();
        meter.heading(&self.name, &self.summary, &[])?;
        sections(&mut meter, &self.sections)?;
        let part = StoryPart::Triggers;
        count(part, self.also.len(), STORY_LIMITS.words)?;
        let mut also = self.also.iter();
        also.try_for_each(|word| meter.text(part, word, STORY_LIMITS.word))?;
        count(StoryPart::Links, self.links.len(), STORY_LIMITS.links)?;
        unique(StoryPart::Links, self.links.iter())
    }
}

/// A map of a shared story is an ordinary [`StoryMap`], and some of it is never for
/// the players.
pub fn check_shared_map(map: &StoryMap) -> Checked {
    map.check()?;
    let part = StoryPart::Map;
    let is_own_picture = |own: &MapOwnThing| matches!(own.made, MapMade::Picture(_));
    let is_clean = map.markers.is_empty()
        && map.brushes.is_empty()
        && map.thought_of.is_empty()
        && map.plain_left.is_empty()
        && map.theme.name.expose().is_empty()
        && map.floors.iter().all(|floor| floor.picture.is_none())
        && !map.own.iter().any(is_own_picture);
    match is_clean {
        true => Ok(()),
        false => Err(StoryProblem::Unused { part }),
    }
}

impl PlayerMessage {
    pub fn check(&self) -> Checked {
        let part = StoryPart::Message;
        let says = self.picture.is_some() || crate::text::shows_something(self.text.expose());
        if !says && self.going.is_none() {
            return Err(StoryProblem::Missing { part });
        }
        let mut meter = meter();
        if let Some(going) = &self.going {
            let part = StoryPart::Elsewhere;
            // Nobody goes anywhere outside the story.
            if self.out_of_character.is_some() {
                return Err(StoryProblem::Unused { part });
            }
            count(part, going.with.len(), STORY_LIMITS.cast)?;
            unique(part, going.with.iter())?;
            if let Destination::Named(name) = &going.to {
                if !crate::text::shows_something(name.expose()) {
                    return Err(StoryProblem::Missing { part });
                }
                meter.text(StoryPart::Place, name, STORY_LIMITS.name)?;
            }
        }
        meter.text(part, &self.text, STORY_LIMITS.text)
    }
}

impl PlayerPersona {
    /// `explicit` is the story's.
    pub fn check(&self, explicit: bool) -> Checked {
        let mut meter = meter();
        meter.heading(&self.name, &self.summary, &[])?;
        let part = StoryPart::Sections;
        count(part, self.sections.len(), STORY_LIMITS.sections)?;
        for one in &self.sections {
            section(&mut meter, &one.title, &one.text)?;
        }
        adult(explicit, self.age)
    }
}

fn adult(explicit: bool, age: Option<u32>) -> Checked {
    match age {
        _ if !explicit => Ok(()),
        Some(18..) => Ok(()),
        Some(_) => Err(StoryProblem::Underage),
        None => Err(StoryProblem::AgeNeeded),
    }
}

/// The text without what nobody can see, which `check` refuses.
pub fn seen(text: &Private<String>) -> Private<String> {
    only_what_shows(&text.expose().replace("\r\n", "\n")).into()
}
