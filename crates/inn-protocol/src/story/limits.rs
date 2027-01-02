//! How large a story may be, and the check that enforces it.

use std::collections::HashSet;
use std::hash::Hash;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::*;
use crate::text::{shows_everything, shows_something};

/// The limits in one place, so that a screen can show the number that the check
/// uses. Texts are counted in Unicode characters.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct StoryLimits {
    pub name: u32,
    pub summary: u32,
    pub title: u32,
    /// A section, an opening, example lines, instructions or a block of a page.
    pub text: u32,
    /// A point in the story or a remembered fact.
    pub point: u32,
    /// A trigger word or a tag.
    pub word: u32,
    /// The time of a time and place. The place may be as long as the name of one.
    pub time: u32,

    pub tags: u32,
    pub sections: u32,
    /// In each list of trigger words.
    pub words: u32,
    pub links: u32,
    pub openings: u32,
    pub starts: u32,
    pub outcomes: u32,
    pub books: u32,
    pub cast: u32,
    pub groups: u32,
    pub blocks: u32,
    /// Characters who may answer in a row. At least 1.
    pub turns: u32,
    /// Messages searched for trigger words.
    pub look_back: u32,
    /// Any other number of messages, such as how long an event lasts.
    pub messages: u32,
    /// The last day of the story for which an event can be planned.
    pub day: u32,
    /// Pieces in one published item.
    pub public_pieces: u32,
    /// Kinds in one published item.
    pub public_kinds: u32,
    /// What a player does not want, and the letters in one.
    pub player_limits: u32,
    pub player_limit: u32,
    pub wishes: u32,
    /// The hints of one wish, and the letters in one.
    pub hints: u32,
    pub hint: u32,
    /// The traits of one section, and the letters in the text of one.
    pub traits: u32,
    pub trait_text: u32,
    /// What others call somebody, and the letters in one.
    pub nicknames: u32,
    pub nickname: u32,
    /// Who and what belongs to one piece, and the letters in what they are to it and in
    /// the line about it.
    pub ties: u32,
    pub tie_what: u32,
    pub tie_line: u32,

    /// All texts of one piece, lorebook or scene together, in bytes of UTF-8.
    /// Leaves room for the rest within the 1 MB a record can hold.
    pub record_bytes: u32,
    /// The same for a whole published item.
    pub public_bytes: u32,
}

pub const STORY_LIMITS: StoryLimits = StoryLimits {
    name: 200,
    summary: 300,
    title: 200,
    text: 100_000,
    point: 2_000,
    word: 500,
    time: 60,

    tags: 100,
    sections: 100,
    words: 200,
    links: 200,
    openings: 200,
    starts: 20,
    outcomes: 20,
    books: 50,
    cast: 500,
    groups: 50,
    blocks: 200,
    turns: 10,
    look_back: 1_000,
    messages: 100_000,
    day: 9_999,
    public_pieces: 1_000,
    public_kinds: 100,
    player_limits: 20,
    player_limit: 200,
    wishes: 50,
    hints: 6,
    hint: 300,
    traits: 12,
    trait_text: 500,
    nicknames: 8,
    nickname: 60,
    ties: 40,
    tie_what: 60,
    tie_line: 200,

    record_bytes: 600_000,
    public_bytes: 4_000_000,
};

/// Which part of a story a problem is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum StoryPart {
    Name,
    Summary,
    Creator,
    Tags,
    Sections,
    Traits,
    Triggers,
    Links,
    Ties,
    Openings,
    Examples,
    Starts,
    Outcomes,
    Books,
    Cast,
    Groups,
    Narrator,
    Page,
    Pieces,
    Kinds,
    Plan,
    Place,
    Stamp,
    Turns,
    Pictures,
    Adjusted,
    Personas,
    Readers,
    Instructions,
    Message,
    Ledger,
    Memory,
    Settings,
    Nudges,
    /// The groups of a roleplay that are in other places.
    Elsewhere,
    Map,
    /// What the player of a persona does not want.
    PlayerLimits,
    /// The secret wishes of a persona, their hints, and what became of those.
    Wishes,
    Own,
    /// What the user set for close moments.
    Close,
}

/// Why a story cannot be saved or published. Never quotes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum StoryProblem {
    /// A text in this part has more characters than it may.
    TooLong { part: StoryPart, most: u32 },
    /// This part has more entries than it may.
    TooMany { part: StoryPart, most: u32 },
    /// Everything together is too large.
    TooBig { most: u32 },
    /// It has no name, or none that a reader can see.
    NoName,
    /// A line break where only one line fits.
    NotOneLine { part: StoryPart },
    /// Nothing in a published item uses this.
    Unused { part: StoryPart },
    /// A published text holds characters that a reader would not see.
    Hidden { part: StoryPart },
    /// A number out of its range.
    OutOfRange { part: StoryPart },
    /// Two things share an id or a number.
    Repeated { part: StoryPart },
    /// It names something that is not in the same item.
    Missing { part: StoryPart },
    /// An explicit item must state the age of everyone in it.
    AgeNeeded,
    /// An explicit item may state no age under 18.
    Underage,
}

type Checked = Result<(), StoryProblem>;

/// Checks each part and adds up the size.
pub(crate) struct Meter {
    bytes: usize,
    most: u32,
    public: bool,
}

impl Meter {
    pub fn new(most: u32) -> Self {
        Self {
            bytes: 0,
            most,
            public: false,
        }
    }

    /// For what others will read.
    pub fn public(most: u32) -> Self {
        Self {
            public: true,
            ..Self::new(most)
        }
    }

    fn add(&mut self, bytes: usize) -> Checked {
        self.bytes += bytes;
        if self.bytes > self.most as usize {
            return Err(StoryProblem::TooBig { most: self.most });
        }
        Ok(())
    }

    pub fn text(&mut self, part: StoryPart, text: &Private<String>, most: u32) -> Checked {
        let text = text.expose();
        // Counting is slow for a long text, and rarely needed.
        if text.len() > most as usize && text.chars().count() > most as usize {
            return Err(StoryProblem::TooLong { part, most });
        }
        if self.public && !shows_everything(text) {
            return Err(StoryProblem::Hidden { part });
        }
        self.add(text.len())
    }

    /// The parts that everything with a page in a library shares.
    pub fn heading(
        &mut self,
        name: &Private<String>,
        summary: &Private<String>,
        tags: &[Private<String>],
    ) -> Checked {
        if !shows_something(name.expose()) {
            return Err(StoryProblem::NoName);
        }
        self.text(StoryPart::Name, name, STORY_LIMITS.name)?;
        self.text(StoryPart::Summary, summary, STORY_LIMITS.summary)?;
        self.words(StoryPart::Tags, tags, STORY_LIMITS.tags)
    }

    fn words(&mut self, part: StoryPart, words: &[Private<String>], most: u32) -> Checked {
        count(part, words.len(), most)?;
        words
            .iter()
            .try_for_each(|word| self.text(part, word, STORY_LIMITS.word))
    }

    pub fn scene_openings(&mut self, openings: &[SceneOpening]) -> Checked {
        count(StoryPart::Openings, openings.len(), STORY_LIMITS.openings)?;
        unique(StoryPart::Openings, openings.iter().map(|o| &o.id))?;
        for opening in openings {
            self.titled(StoryPart::Openings, &opening.title, &opening.text)?;
            self.stamp(opening.stamp.as_ref())?;
            count(StoryPart::Cast, opening.stage.len(), STORY_LIMITS.cast)?;
        }
        Ok(())
    }

    pub fn note(&mut self, note: Option<&AuthorNote>) -> Checked {
        let part = StoryPart::Instructions;
        let Some(AuthorNote { text, below }) = note else {
            return Ok(());
        };
        within(part, *below, 0, STORY_LIMITS.messages)?;
        self.text(part, text, STORY_LIMITS.text)
    }

    pub fn stamp(&mut self, stamp: Option<&Stamp>) -> Checked {
        let part = StoryPart::Stamp;
        let Some(Stamp { time, place }) = stamp else {
            return Ok(());
        };
        for (text, most) in [(time, STORY_LIMITS.time), (place, STORY_LIMITS.name)] {
            if text.expose().contains(['\n', '\r']) {
                return Err(StoryProblem::NotOneLine { part });
            }
            self.text(part, text, most)?;
        }
        Ok(())
    }

    pub fn triggers(&mut self, triggers: &Triggers) -> Checked {
        look_back(triggers.look_back)?;
        for words in [&triggers.any, &triggers.also] {
            self.words(StoryPart::Triggers, words, STORY_LIMITS.words)?;
        }
        Ok(())
    }

    pub fn usage(&mut self, usage: &Usage) -> Checked {
        percent(StoryPart::Triggers, usage.chance)?;
        self.triggers(&usage.words)
    }

    pub fn plan<Id: Eq + Hash>(&mut self, plan: &Plan<Id>) -> Checked {
        count(StoryPart::Starts, plan.starts.len(), STORY_LIMITS.starts)?;
        for start in &plan.starts {
            match start {
                Start::Words(triggers) => self.triggers(triggers)?,
                Start::Chance { percent: chance } => percent(StoryPart::Starts, *chance)?,
                Start::Reached { point, .. } => {
                    self.text(StoryPart::Starts, point, STORY_LIMITS.point)?;
                }
                Start::AfterMessages { messages: after } => {
                    messages(StoryPart::Starts, *after)?;
                }
                Start::Sometime { since, from, until } => {
                    let part = StoryPart::Starts;
                    messages(part, *since)?;
                    within(part, *from, 1, STORY_LIMITS.messages)?;
                    within(part, *until, *from, STORY_LIMITS.messages)?;
                }
                Start::AfterEvent { .. } => {}
                Start::AtTime { day, time } => {
                    let part = StoryPart::Starts;
                    match day {
                        Some(day) => within(part, u32::from(*day), 1, STORY_LIMITS.day)?,
                        None if time.is_none() => return Err(StoryProblem::OutOfRange { part }),
                        None => {}
                    }
                    if let Some(TimeOfDay::Clock { hour, minute }) = time {
                        within(part, u32::from(*hour), 0, 23)?;
                        within(part, u32::from(*minute), 0, 59)?;
                    }
                }
            }
        }
        let lasts = plan.lasts.unwrap_or(1);
        within(StoryPart::Plan, lasts, 1, STORY_LIMITS.messages)?;
        if let Again::AfterPause { messages: pause } = plan.again {
            messages(StoryPart::Plan, pause)?;
        }
        let outcomes = &plan.outcomes;
        count(StoryPart::Outcomes, outcomes.len(), STORY_LIMITS.outcomes)?;
        unique(StoryPart::Outcomes, outcomes.iter().map(|o| &o.id))?;
        for outcome in outcomes {
            for text in [&outcome.point, &outcome.fact] {
                self.text(StoryPart::Outcomes, text, STORY_LIMITS.point)?;
            }
        }
        Ok(())
    }

    pub fn page<Id>(&mut self, page: &Page<Id>) -> Checked {
        count(StoryPart::Page, page.blocks.len(), STORY_LIMITS.blocks)?;
        for block in &page.blocks {
            match block {
                Block::Heading { text, .. } => {
                    self.text(StoryPart::Page, text, STORY_LIMITS.title)?;
                }
                Block::Text { text, .. } => {
                    self.text(StoryPart::Page, text, STORY_LIMITS.text)?;
                }
                Block::Picture { description, .. } => {
                    self.text(StoryPart::Page, description, STORY_LIMITS.point)?;
                }
                Block::Divider => {}
            }
        }
        Ok(())
    }

    /// A titled text, such as a section or an opening.
    pub fn titled(
        &mut self,
        part: StoryPart,
        title: &Private<String>,
        text: &Private<String>,
    ) -> Checked {
        self.text(part, title, STORY_LIMITS.title)?;
        self.text(part, text, STORY_LIMITS.text)
    }

    pub fn sections(&mut self, sections: &[Section]) -> Checked {
        count(StoryPart::Sections, sections.len(), STORY_LIMITS.sections)?;
        unique(StoryPart::Sections, sections.iter().map(|s| &s.id))?;
        sections.iter().try_for_each(|s| {
            place(s.place.unwrap_or_default())?;
            self.titled(StoryPart::Sections, &s.title, &s.text)?;
            self.traits(&s.traits)
        })
    }

    pub fn nicknames(&mut self, all: &[Private<String>]) -> Checked {
        count(StoryPart::Name, all.len(), STORY_LIMITS.nicknames)?;
        all.iter()
            .try_for_each(|one| self.text(StoryPart::Name, one, STORY_LIMITS.nickname))
    }

    pub fn tie(
        &mut self,
        name: &Private<String>,
        what: &Private<String>,
        line: &Private<String>,
    ) -> Checked {
        let part = StoryPart::Ties;
        for (text, most) in [
            (name, STORY_LIMITS.name),
            (what, STORY_LIMITS.tie_what),
            (line, STORY_LIMITS.tie_line),
        ] {
            self.text(part, text, most)?;
            // Each stands in one line of a prompt.
            if text.expose().contains(['\n', '\r']) {
                return Err(StoryProblem::NotOneLine { part });
            }
        }
        Ok(())
    }

    pub fn traits(&mut self, traits: &[Trait]) -> Checked {
        count(StoryPart::Traits, traits.len(), STORY_LIMITS.traits)?;
        traits.iter().try_for_each(|one| {
            self.text(StoryPart::Traits, &one.name, STORY_LIMITS.title)?;
            self.text(StoryPart::Traits, &one.text, STORY_LIMITS.trait_text)
        })
    }

    /// The length of the JSON, so that a large import cannot make a record that
    /// the server refuses.
    fn kept(&mut self, kept: &Private<Map<String, Value>>) -> Checked {
        if kept.expose().is_empty() {
            return Ok(());
        }
        self.json(kept)
    }

    fn json(&mut self, value: &impl Serialize) -> Checked {
        self.add(serde_json::to_string(value).map_or(usize::MAX / 2, |json| json.len()))
    }
}

pub(crate) fn count(part: StoryPart, len: usize, most: u32) -> Checked {
    if len > most as usize {
        return Err(StoryProblem::TooMany { part, most });
    }
    Ok(())
}

pub(crate) fn within(part: StoryPart, value: u32, least: u32, most: u32) -> Checked {
    if !(least..=most).contains(&value) {
        return Err(StoryProblem::OutOfRange { part });
    }
    Ok(())
}

fn messages(part: StoryPart, value: u32) -> Checked {
    within(part, value, 0, STORY_LIMITS.messages)
}

pub(super) fn place(place: PromptPlace) -> Checked {
    match place {
        PromptPlace::AmongMessages { below } => messages(StoryPart::Place, below),
        _ => Ok(()),
    }
}

pub(super) fn look_back(value: Option<u32>) -> Checked {
    let value = value.unwrap_or_default();
    within(StoryPart::Triggers, value, 0, STORY_LIMITS.look_back)
}

pub(crate) fn turns(turns: Turns) -> Checked {
    within(StoryPart::Turns, turns.most, 1, STORY_LIMITS.turns)
}

pub(super) fn percent(part: StoryPart, value: u8) -> Checked {
    if value > 100 {
        return Err(StoryProblem::OutOfRange { part });
    }
    Ok(())
}

pub(crate) fn unique<Id: Eq + Hash>(part: StoryPart, ids: impl Iterator<Item = Id>) -> Checked {
    let mut seen = HashSet::new();
    for id in ids {
        if !seen.insert(id) {
            return Err(StoryProblem::Repeated { part });
        }
    }
    Ok(())
}

impl Piece {
    /// Call before saving.
    pub fn check(&self) -> Checked {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.heading(&self.name, &self.summary, &self.tags)?;
        meter.text(StoryPart::Creator, &self.creator, STORY_LIMITS.name)?;
        meter.nicknames(&self.nicknames)?;
        // Each part once.
        let is_twice = |at: usize| self.left_empty[..at].contains(&self.left_empty[at]);
        if (0..self.left_empty.len()).any(is_twice) {
            return Err(StoryProblem::Repeated {
                part: StoryPart::Sections,
            });
        }
        meter.sections(&self.sections)?;
        meter.usage(&self.usage)?;
        place(self.place)?;
        count(StoryPart::Links, self.links.len(), STORY_LIMITS.links)?;
        count(StoryPart::Ties, self.ties.len(), STORY_LIMITS.ties)?;
        unique(StoryPart::Ties, self.ties.iter().map(|tie| tie.id))?;
        for tie in &self.ties {
            meter.tie(&tie.name, &tie.what, &tie.line)?;
        }
        if let Some(voice) = &self.voice {
            meter.text(StoryPart::Name, &voice.called, STORY_LIMITS.name)?;
            meter.text(StoryPart::Examples, &voice.examples, STORY_LIMITS.text)?;
            percent(StoryPart::Openings, voice.talkativeness)?;
            count(StoryPart::Books, voice.books.len(), STORY_LIMITS.books)?;
            voice.ledger.check()?;
            meter.json(&voice.ledger)?;
            let openings = &voice.openings;
            count(StoryPart::Openings, openings.len(), STORY_LIMITS.openings)?;
            unique(StoryPart::Openings, openings.iter().map(|o| &o.id))?;
            for opening in openings {
                meter.titled(StoryPart::Openings, &opening.title, &opening.text)?;
                meter.stamp(opening.stamp.as_ref())?;
            }
        }
        if let Some(plan) = &self.plan {
            meter.plan(plan)?;
        }
        let part = StoryPart::PlayerLimits;
        count(part, self.limits.len(), STORY_LIMITS.player_limits)?;
        unique(part, self.limits.iter().map(|limit| limit.id))?;
        for limit in &self.limits {
            meter.text(part, &limit.text, STORY_LIMITS.player_limit)?;
        }
        count(StoryPart::Wishes, self.wishes.len(), STORY_LIMITS.wishes)?;
        unique(StoryPart::Wishes, self.wishes.iter().map(|w| w.id))?;
        // What is noted in a story names the hint alone.
        let hints = || self.wishes.iter().flat_map(|wish| &wish.hints);
        unique(StoryPart::Wishes, hints().map(|hint| hint.id))?;
        for wish in &self.wishes {
            meter.text(StoryPart::Wishes, &wish.text, STORY_LIMITS.point)?;
            count(StoryPart::Wishes, wish.hints.len(), STORY_LIMITS.hints)?;
        }
        for hint in hints() {
            meter.text(StoryPart::Wishes, &hint.text, STORY_LIMITS.hint)?;
        }
        meter.kept(&self.kept)
    }
}

impl Kind {
    pub fn check(&self) -> Checked {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.heading(&self.name, &Private::default(), &[])?;
        meter.usage(&self.starts_with.usage)?;
        place(self.starts_with.place)?;
        let sections = &self.starts_with.sections;
        count(StoryPart::Sections, sections.len(), STORY_LIMITS.sections)?;
        sections
            .iter()
            .try_for_each(|s| meter.text(StoryPart::Sections, &s.title, STORY_LIMITS.title))
    }
}

impl Book {
    pub fn check(&self) -> Checked {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.heading(&self.name, &self.summary, &self.tags)?;
        meter.text(StoryPart::Creator, &self.creator, STORY_LIMITS.name)?;
        look_back(self.look_back)?;
        meter.kept(&self.kept)
    }
}

impl Scene {
    pub fn check(&self) -> Checked {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.heading(&self.name, &self.summary, &self.tags)?;
        meter.text(StoryPart::Creator, &self.creator, STORY_LIMITS.name)?;
        meter.sections(&self.sections)?;
        count(StoryPart::Cast, self.cast.len(), STORY_LIMITS.cast)?;
        unique(StoryPart::Cast, self.cast.iter().map(|m| &m.piece))?;
        count(StoryPart::Groups, self.groups.len(), STORY_LIMITS.groups)?;
        unique(StoryPart::Groups, self.groups.iter().map(|g| &g.id))?;
        for group in &self.groups {
            meter.text(StoryPart::Groups, &group.name, STORY_LIMITS.title)?;
        }
        count(StoryPart::Books, self.books.len(), STORY_LIMITS.books)?;
        turns(self.turns)?;
        let instructions = &self.narrator.instructions;
        meter.text(StoryPart::Narrator, instructions, STORY_LIMITS.text)?;
        meter.scene_openings(&self.openings)?;
        meter.note(self.note.as_ref())?;
        meter.page(&self.page)
    }
}
