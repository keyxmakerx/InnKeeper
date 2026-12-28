//! The Ledger: what is true of each character right now, who knows it, and what
//! of it belongs in the next prompt.
//!
//! This module writes the request to the AI and reads the answer. It never calls
//! a model. The app keeps one [`Ledger`] for the open roleplay and tells it the
//! messages of the branch on screen. After a round:
//!
//! 1. [`Ledger::due`] says which messages should be read, if any.
//! 2. [`Ledger::ask`] writes the request. The app sends it.
//! 3. [`Ledger::answer`] gives the changes to store in those messages, or changes
//!    nothing and says why.
//! 4. Back to 1, until nothing is due.
//!
//! [`Ledger::tell`] writes the lines for a prompt.
//!
//! A page is worked out from the messages each time, so going back or switching
//! branch takes changes back.
//!
//! # Secrets
//!
//! A reader learns a change only from a message that they were there for, and
//! nobody but the narrator learns one that is secret. A line that was secret once
//! stays so until the user opens it, also when it ends, because its name can be
//! the secret. Hidden and out of character messages count for nothing. A request holds only
//! messages at which the same people were present, and of the pages only what
//! all of them know, so the answer cannot pass on anything else. A piece of clothing or
//! a carried thing that some of them do not know of can still change once the messages
//! name it. The request then has only their word for it, and nobody learns more than
//! what became of it.

mod answer;
mod form;
mod group;
mod open;
mod page;
mod passing;
mod request;
mod tell;

#[cfg(test)]
mod tests;

use inn_protocol::{
    Importance, LedgerChange, LedgerNotes, LedgerSettings, SavedMessage, Speaker, Stamp,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

pub use answer::{LedgerError, Noted};
pub(crate) use open::{open_notes, open_starts, own_notes};
pub use page::{LedgerFresh, LedgerPage, LedgerReader, PageLine};
pub use request::{LedgerDue, LedgerRequest};

use crate::map::LedgerMap;
use crate::memory::text::{one_line, without_asides};
use crate::{Present, players, private_debug};
use request::Pending;

/// In characters, in a request and in a prompt.
const LONGEST_NAME: usize = 80;

/// A character or the persona, as they may be named to an AI.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct LedgerPerson {
    pub id: Uuid,
    pub name: String,
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub other_names: Vec<String>,
    /// What others call them. Only to find out who is meant: no request tells it.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub nicknames: Vec<String>,
    /// As set for this roleplay.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub importance: Importance,
    /// Another person plays them. Then what they write, and their name, can pose
    /// as nobody else in a request.
    #[serde(default)]
    pub by_player: bool,
}

impl LedgerPerson {
    /// How a request and a prompt call them.
    pub(crate) fn label(&self) -> String {
        one_line(&self.name, LONGEST_NAME)
    }
}

/// With names by which an AI can tell them apart, as in a prompt.
fn told_apart(people: &[LedgerPerson]) -> Vec<LedgerPerson> {
    let named = |by_player: bool| {
        let people = people.iter().filter(move |one| one.by_player == by_player);
        people.map(|one| (one.id, one.name.as_str()))
    };
    let names = players::told_apart(named(true), named(false).map(|(_, name)| name));
    let own = people.iter().map(|one| {
        let mut own = one.clone();
        if let Some(name) = names.get(&one.id).filter(|_| one.by_player)
            && *name != one.name
        {
            own.other_names
                .push(std::mem::replace(&mut own.name, name.clone()));
        }
        own
    });
    own.collect()
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct LedgerMessage {
    pub id: Uuid,
    pub revision: u32,
    /// None for the narrator.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub speaker: Option<Uuid>,
    pub text: String,
    /// An AI wrote it. What stands in `((double brackets))` in a message of the
    /// user's is out of character and left out. In a reply it is ordinary text.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub by_ai: bool,
    /// Also for a deleted one, whose text is empty. It is never sent and changes nothing.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub hidden: bool,
    /// The same goes for this one.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub out_of_character: bool,
    pub present: Present,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub stamp: Option<Stamp>,
    /// As stored in the message.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub notes: LedgerNotes,
}

private_debug!(LedgerPerson, LedgerMessage, Ledger);

impl From<&SavedMessage> for LedgerMessage {
    fn from(saved: &SavedMessage) -> Self {
        let speaker = match saved.from {
            Speaker::Persona(id) | Speaker::Character(id) => Some(id),
            Speaker::Narrator | Speaker::Outside => None,
        };
        Self {
            id: saved.id,
            revision: saved.revision,
            speaker,
            text: saved.text.expose().clone(),
            by_ai: !matches!(saved.from, Speaker::Persona(_)),
            hidden: saved.hidden,
            out_of_character: saved.out_of_character.is_some() || saved.from == Speaker::Outside,
            present: saved.present.clone(),
            stamp: saved.stamp.as_ref().map(|stamp| stamp.stamp.clone()),
            notes: saved.ledger.clone(),
        }
    }
}

impl LedgerMessage {
    pub(crate) fn is_story(&self) -> bool {
        !self.hidden && !self.out_of_character && !self.text.trim().is_empty()
    }

    /// What an AI may read of it, on one line.
    pub(crate) fn story(&self) -> Option<String> {
        let mut text = one_line(&self.text, usize::MAX);
        if !self.by_ai {
            text = without_asides(&text);
        }
        (self.is_story() && !text.is_empty()).then_some(text)
    }

    pub(crate) fn was_there(&self, who: Uuid) -> bool {
        self.speaker == Some(who)
            || match &self.present {
                Present::Known(ids) => ids.contains(&who),
                Present::Unknown => true,
            }
    }

    /// Whether somebody was there for both.
    pub(crate) fn meets(&self, other: &Self) -> bool {
        let Present::Known(ids) = &self.present else {
            return true;
        };
        let mut there = ids.iter().copied().chain(self.speaker);
        there.any(|id| other.was_there(id))
    }

    /// Everyone who was there, in a fixed order. None if that is not known.
    fn witnesses(&self) -> Option<Vec<Uuid>> {
        let Present::Known(ids) = &self.present else {
            return None;
        };
        let mut ids: Vec<Uuid> = ids.iter().copied().chain(self.speaker).collect();
        ids.sort_unstable();
        ids.dedup();
        Some(ids)
    }
}

/// The pages of one open roleplay.
#[derive(Default)]
pub struct Ledger {
    settings: LedgerSettings,
    messages: Vec<LedgerMessage>,
    /// For who is on the way, in a prompt. None if the story has no map.
    map: Option<LedgerMap>,
    /// Lines that the user made secret in messages that this group does not have, by
    /// position. Only in what [`Ledger::of_group`] gives.
    taken: Vec<(usize, LedgerChange)>,
    /// The request that is out. It never leaves here.
    waiting: Option<Pending>,
}

/// The position of the message whose time and place still held when the one at `at` was
/// written: the newest before it at which one of the same people was. While the story
/// is at several places, the one just before it can be from another.
pub(crate) fn goes_on_from(messages: &[LedgerMessage], at: usize) -> Option<usize> {
    let before = messages[..at].iter().enumerate();
    let mut before = before.rev().filter(|(_, one)| one.is_story()).peekable();
    let newest = before.peek().map(|(at, _)| *at);
    let same = before.find(|(_, one)| one.meets(&messages[at]));
    same.map(|(at, _)| at).or(newest)
}

impl Ledger {
    pub fn new(settings: LedgerSettings) -> Self {
        Self {
            settings,
            ..Self::default()
        }
    }

    pub fn set_settings(&mut self, settings: LedgerSettings) {
        self.settings = settings;
    }

    /// Without it a prompt says "Heading to" and not how far they are.
    pub fn set_map(&mut self, map: Option<LedgerMap>) {
        self.map = map;
    }

    /// Replaces everything from position `from` in the branch on. Call it when a
    /// message is added, edited, hidden or deleted, and when the branch changes.
    pub fn set_chat(&mut self, from: usize, messages: Vec<LedgerMessage>) {
        self.messages.truncate(from);
        self.messages.extend(messages);
    }
}
