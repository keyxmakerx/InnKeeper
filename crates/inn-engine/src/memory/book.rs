//! What is stored: runs of automatic memory, and the user's own notes on them.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use inn_protocol::Stamp;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::request::Message;
use crate::macros::without_notes;
use crate::private_debug;

/// A message as memory sees it. `revision` must change when the text of the
/// message is edited in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, rename = "MessageRef", export_to = "../engine/types/")]
pub struct MessageRef {
    pub id: String,
    #[serde(default)]
    #[ts(as = "Option<u32>", optional)]
    pub revision: u64,
    /// Never sent to an AI. Hiding a message that was read already has the
    /// others around it read again, without it.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub hidden: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "MemoryKind", export_to = "../engine/types/")]
pub enum Kind {
    Person,
    Relationship,
    Place,
    Item,
    Event,
    /// What happened in a stretch of the story.
    Summary,
}

/// Which characters may be told a memory.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "Knowers", export_to = "../engine/types/")]
pub enum Knowers {
    Everyone,
    /// Ids of characters, and of the user's persona. The narrator knows
    /// everything, so an empty list means the narrator only.
    Only(Vec<String>),
}

impl Knowers {
    pub fn include(&self, who: &str) -> bool {
        match self {
            Self::Everyone => true,
            Self::Only(ids) => ids.iter().any(|id| id == who),
        }
    }

    /// Whether that changed anything. The user means it when they say that everyone
    /// knows something.
    fn take(&mut self, who: &str) -> bool {
        let Self::Only(ids) = self else {
            return false;
        };
        let before = ids.len();
        ids.retain(|id| id != who);
        ids.len() < before
    }

    /// Sorted, as an answer gives them. Returns those who are new.
    fn add_all(&mut self, mut more: Vec<String>) -> Vec<String> {
        let Self::Only(ids) = self else {
            return Vec::new();
        };
        more.retain(|id| !ids.contains(id));
        if !more.is_empty() {
            ids.extend(more.iter().cloned());
            ids.sort_unstable();
        }
        more
    }

    fn add(&mut self, who: &str) {
        if !self.include(who)
            && let Self::Only(ids) = self
        {
            ids.push(who.to_owned());
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, rename = "Wording", export_to = "../engine/types/")]
pub struct Wording {
    pub title: String,
    pub text: String,
    /// Names of the people, places and things it is about.
    #[serde(default)]
    pub about: Vec<String>,
    /// Ids of the pieces it is about, so that a new name does not lose it.
    #[serde(default)]
    pub pieces: Vec<String>,
    #[serde(default)]
    pub keywords: Vec<String>,
    pub known_by: Knowers,
}

/// One memory as one run worded it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Change {
    pub memory: String,
    pub kind: Kind,
    pub wording: Wording,
    /// The messages it came from, as places in the run's `messages`.
    #[serde(default)]
    pub sources: Vec<usize>,
    /// Written without sight of the older wordings, because someone in the
    /// scene may not know them. It adds to them instead of replacing them.
    #[serde(default)]
    pub apart: bool,
    #[serde(default)]
    pub undone: bool,
    /// The run with the wording that this one was made from.
    #[serde(default)]
    pub replaces: Option<String>,
    /// Ids of those the AI says know this although they were not there. It gives
    /// them nothing until the user agrees, with [`Book::tell`].
    #[serde(default)]
    pub claimed: Vec<String>,
    /// Ids of those whom the user took off the memory that this one follows, such as
    /// before its messages were read again. They are not in the wording either.
    #[serde(default)]
    pub forgotten: Vec<String>,
    /// The memories of earlier readings that `forgotten` was taken from. This one
    /// speaks for them from then on, so that a later yes of the user holds.
    #[serde(default)]
    pub follows: Vec<String>,
    /// When and where it begins, and where it ends if that differs. This is how
    /// the messages were stamped when they were read.
    #[serde(default)]
    pub stamps: Vec<Stamp>,
    /// It is told as long as there is any room, as a secret that has come out. Unlike a
    /// pin, which is the user's own, it holds only where this run does.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lasting: bool,
}

/// That one memory says the same as another, or is no longer true because of it. Both
/// keep their words, so it can be undone. Stored in the run that found it, and so it
/// counts only on branches with that run, or in the note on `memory` if the user said
/// so.
///
/// Nothing writes these yet.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Link {
    /// The one that is no longer told.
    pub memory: String,
    /// The one that is told in its place.
    pub other: String,
    pub is: LinkKind,
    pub by: LinkedBy,
    pub state: LinkState,
    /// When, as in [`Run::written`].
    #[serde(default)]
    pub written: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkKind {
    TheSame,
    NoLongerTrue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkedBy {
    Ai,
    User,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    /// The only one that changes what is told.
    Holds,
    /// A suggestion that the user has not answered.
    Waits,
    /// The user said no, or took it back. It is never suggested again.
    Undone,
}

/// Everything one answer from the AI added. Stored as a single record, so a tab
/// that closes halfway leaves either all of it or nothing.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Run {
    pub id: String,
    /// When it was written, by the user's clock, in milliseconds since 1970. None in
    /// one from before this was noted. Only for showing: nothing is ordered by it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written: Option<u64>,
    /// The messages that were read, in order. Empty for a run that condensed
    /// older summaries.
    #[serde(default)]
    pub messages: Vec<MessageRef>,
    /// Those of `messages`, by place, that it went past without reading them, because
    /// they were heard in another group. Another run reads them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub passed: Vec<usize>,
    pub changes: Vec<Change>,
    /// Changes to locked memories, waiting for the user.
    #[serde(default)]
    pub held: Vec<Change>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<Link>,
    /// Zero for messages, one for a summary of summaries, and so on.
    #[serde(default)]
    pub level: u8,
    /// The summaries this one stands in for.
    #[serde(default)]
    pub parts: Vec<String>,
    /// It condenses for characters who missed part of the story, beside the
    /// summaries of the whole story.
    #[serde(default)]
    pub side: bool,
    /// The runs those summaries came from.
    #[serde(default)]
    pub built_on: Vec<String>,
    /// The outcome of an event, at the one message where it happened. It does
    /// not mean that the message was read.
    #[serde(default)]
    pub outcome: bool,
    /// No model would read these messages, so nothing is remembered from them.
    /// They count as read until the user asks for a fresh reading.
    #[serde(default)]
    pub skipped: bool,
    /// By whom these messages were read once more in vain, or skipped: a word of the
    /// app's own that is another one for another model. Nobody has the same one try
    /// again by itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub looked_by: Option<String>,
    /// The user asked for these messages to be read again.
    #[serde(default)]
    pub retired: bool,
}

/// What the user did to one memory. Its record id is the memory's id.
///
/// It refuses fields that it does not know, because one of them could take the memory
/// from somebody: see [`Book::set_unreadable`].
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Note {
    pub memory: String,
    pub pinned: bool,
    pub locked: bool,
    /// A memory the user wrote. It belongs to every branch.
    pub written: Option<(Kind, Wording)>,
    pub edits: Vec<Edit>,
    /// Ids of those who are never told it, in any wording that there is or will be.
    /// Unlike an edit, it does not make the memory outlive its messages.
    pub forgotten: Vec<String>,
    /// Those whom the user told one wording.
    pub told: Vec<Told>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<Link>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Told {
    pub run: String,
    pub who: String,
}

impl Link {
    fn names(&self, memory: &str) -> bool {
        self.memory == memory || self.other == memory
    }
}

impl Run {
    /// The messages that it read.
    pub(super) fn own(&self) -> impl Iterator<Item = &MessageRef> {
        let messages = self.messages.iter().enumerate();
        let own = messages.filter(|(at, _)| !self.passed.contains(at));
        own.map(|(_, message)| message)
    }

    pub(super) fn empty(id: String) -> Self {
        Self {
            id,
            written: None,
            messages: Vec::new(),
            passed: Vec::new(),
            changes: Vec::new(),
            held: Vec::new(),
            links: Vec::new(),
            level: 0,
            parts: Vec::new(),
            side: false,
            built_on: Vec::new(),
            outcome: false,
            skipped: false,
            looked_by: None,
            retired: false,
        }
    }
}

impl Note {
    /// Whether the user did something to this memory that must outlive a fresh
    /// reading of the messages behind `run`.
    pub(super) fn keeps(&self, run: &str) -> bool {
        self.pinned || self.locked || self.edits.iter().any(|edit| edit.run == run)
    }

    /// What the user makes of a wording from `run`.
    pub(super) fn wording<'a>(&'a self, run: &str, wording: &'a Wording) -> Cow<'a, Wording> {
        let edit = self.edits.iter().find(|edit| edit.run == run);
        let mut wording = self.known(edit.map_or(wording, |edit| &edit.wording));
        for told in self.told.iter().filter(|told| told.run == run) {
            if !wording.known_by.include(&told.who) {
                wording.to_mut().known_by.add(&told.who);
            }
        }
        wording
    }

    /// The same for one the user wrote.
    pub(super) fn known<'a>(&self, wording: &'a Wording) -> Cow<'a, Wording> {
        let mut wording = Cow::Borrowed(wording);
        if self.forgotten.iter().any(|id| wording.known_by.include(id)) {
            let known_by = &mut wording.to_mut().known_by;
            match known_by {
                Knowers::Only(ids) => ids.retain(|id| !self.forgotten.contains(id)),
                // Who the others are is not known here, so nobody is told.
                Knowers::Everyone => *known_by = Knowers::Only(Vec::new()),
            }
        }
        wording
    }
}

/// The user's wording in place of the one from `run`. It comes and goes with
/// that run when the branch changes.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    pub run: String,
    pub wording: Wording,
}

/// One encrypted record in the `memory` collection, below its chat.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Record {
    Run(Run),
    Note(Note),
}

impl Record {
    pub fn id(&self) -> &str {
        match self {
            Self::Run(run) => &run.id,
            Self::Note(note) => &note.memory,
        }
    }
}

/// What an event led to.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fact {
    /// The memory it changes, if the event has happened before.
    #[serde(default)]
    pub memory: Option<String>,
    pub kind: Kind,
    pub wording: Wording,
    /// As [`Change::lasting`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lasting: bool,
}

impl Fact {
    /// What an event led to. `present` holds the ids of everyone on stage at the
    /// message where it ended. It has no title, because the name of an event
    /// can give away the twist.
    pub fn of_event(
        event: Uuid,
        outcome: &inn_protocol::Outcome<Uuid>,
        present: &[String],
        memory: Option<String>,
        lasting: bool,
    ) -> Self {
        Self {
            memory,
            lasting,
            kind: Kind::Event,
            wording: Wording {
                title: String::new(),
                text: without_notes(crate::story::remembered(outcome))
                    .trim()
                    .to_owned(),
                about: Vec::new(),
                pieces: vec![event.to_string()],
                keywords: Vec::new(),
                known_by: Knowers::Only(if outcome.unnoticed {
                    Vec::new()
                } else {
                    present.to_vec()
                }),
            },
        }
    }
}

private_debug!(
    Fact, Knowers, Wording, Change, Link, Run, Note, Edit, Told, Record
);

/// Record ids the app has to store again or delete.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, rename = "MemoryTouched", export_to = "../engine/types/")]
pub struct Touched {
    pub saved: Vec<String>,
    pub deleted: Vec<String>,
}

impl Touched {
    pub(super) fn one(id: &str) -> Self {
        Self {
            saved: vec![id.to_owned()],
            deleted: Vec::new(),
        }
    }
}

/// All memory of one roleplay, on every branch.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Book {
    pub(super) runs: Vec<Run>,
    pub(super) notes: Vec<Note>,
    /// The ids of records that are stored and cannot be read. True for one that is
    /// known to be a note.
    unread: BTreeMap<String, bool>,
    now: Option<u64>,
    /// What [`Self::tell_everybody`] added. Never stored by itself.
    told: Vec<ToldAll>,
}

/// Whom [`Book::tell_everybody`] told one change of a run.
#[derive(Clone, PartialEq, Eq)]
struct ToldAll {
    run: String,
    memory: String,
    who: Vec<String>,
    /// Those of them of whom the AI had claimed it.
    claimed: Vec<String>,
}

private_debug!(Book);

impl Book {
    /// The order of the records does not matter.
    pub fn from_records(records: impl IntoIterator<Item = Record>) -> Self {
        let mut book = Self::default();
        for record in records {
            match record {
                Record::Run(run) => book.runs.push(run),
                Record::Note(note) => book.notes.push(note),
            }
        }
        book
    }

    /// The time for what is written from here on, in milliseconds since 1970. There is
    /// no clock here.
    pub fn set_time(&mut self, now: u64) {
        self.now = Some(now);
    }

    pub(super) fn add_run(&mut self, run: Run) {
        self.runs.push(Run {
            written: self.now,
            ..run
        });
    }

    /// Takes in a record that another device or tab stored.
    pub fn put(&mut self, record: Record) {
        self.take_out(record.id());
        match record {
            Record::Run(run) => self.runs.push(run),
            Record::Note(note) => self.notes.push(note),
        }
    }

    /// Takes out a record that another device or tab deleted.
    pub fn take_out(&mut self, id: &str) {
        self.unread.remove(id);
        self.runs.retain(|run| run.id != id);
        self.notes.retain(|note| note.memory != id);
    }

    /// A stored record cannot be read: it is damaged, or from a newer version. In place
    /// of what it last said, the memory with this id is told to nobody but the narrator,
    /// because the user may have taken it from somebody there. It cannot be changed, only
    /// deleted, so that nothing is written over the record. Until [`Book::put`] or
    /// [`Book::take_out`].
    ///
    /// It can be a run as well. Its messages are read again then, and whoever was taken
    /// off a memory of it is not told what comes of that.
    pub fn set_unreadable(&mut self, id: String, is_note: bool) {
        self.take_out(&id);
        self.unread.insert(id, is_note);
    }

    /// Whether the user's note on this memory cannot be read.
    pub(super) fn is_unread(&self, memory: &str) -> bool {
        self.unread.contains_key(memory)
    }

    fn has_unread(&self, run: &str) -> bool {
        let changes = self.run(run).into_iter();
        let mut changes = changes.flat_map(|run| run.changes.iter().chain(&run.held));
        changes.any(|change| self.is_unread(&change.memory))
    }

    /// Whom the user took off memories that are not here, while a run that may hold them
    /// cannot be read. None if such a note may be among what cannot be read.
    pub(super) fn orphaned(&self) -> Option<BTreeSet<&String>> {
        if self.unread.is_empty() {
            return Some(BTreeSet::new());
        }
        let changes = self.changes().map(|(_, change)| change.memory.as_str());
        let known: HashSet<&str> = changes.collect();
        let lost = self
            .unread
            .iter()
            .filter(|(id, _)| !known.contains(id.as_str()));
        let (notes, runs): (Vec<_>, Vec<_>) = lost.partition(|(_, is_note)| **is_note);
        if runs.is_empty() {
            return Some(BTreeSet::new());
        }
        let orphans = self.notes.iter();
        let orphans =
            orphans.filter(|note| note.written.is_none() && !known.contains(&*note.memory));
        let forgotten = orphans.flat_map(|note| &note.forgotten);
        (notes.is_empty() && runs.len() == 1).then(|| forgotten.collect())
    }

    /// The record with this id, to store after a change.
    pub fn record(&self, id: &str) -> Option<Record> {
        let run = self.runs.iter().find(|run| run.id == id);
        run.cloned().map(Record::Run).or_else(|| {
            let note = self.note(id)?;
            Some(Record::Note(note.clone()))
        })
    }

    pub(super) fn run(&self, id: &str) -> Option<&Run> {
        self.runs.iter().find(|run| run.id == id)
    }

    pub(super) fn note(&self, memory: &str) -> Option<&Note> {
        self.notes.iter().find(|note| note.memory == memory)
    }

    pub(super) fn changes(&self) -> impl Iterator<Item = (&Run, &Change)> {
        self.runs
            .iter()
            .flat_map(|run| run.changes.iter().map(move |change| (run, change)))
    }

    /// Whether only the user may change it. That can stand in a note that cannot be read.
    pub(super) fn is_locked(&self, memory: &str) -> bool {
        self.is_unread(memory) || self.note(memory).is_some_and(|note| note.locked)
    }

    fn exists(&self, memory: &str) -> bool {
        self.note(memory).is_some_and(|note| note.written.is_some())
            || self.changes().any(|(_, change)| change.memory == memory)
    }

    fn change_note(&mut self, memory: &str, change: impl FnOnce(&mut Note)) -> Touched {
        if !self.exists(memory) || self.is_unread(memory) {
            return Touched::default();
        }
        let at = self.notes.iter().position(|note| note.memory == memory);
        let at = at.unwrap_or_else(|| {
            self.notes.push(Note {
                memory: memory.to_owned(),
                ..Note::default()
            });
            self.notes.len() - 1
        });
        change(&mut self.notes[at]);
        Touched::one(memory)
    }

    /// Adds a memory in the user's own words, locked like any edited one.
    pub fn write(&mut self, id: String, kind: Kind, wording: Wording) -> Touched {
        let touched = Touched::one(&id);
        self.notes.push(Note {
            memory: id,
            locked: true,
            written: Some((kind, wording)),
            ..Note::default()
        });
        touched
    }

    /// Remembers the outcome of an event at the message where it happened, and
    /// so only on branches that hold that message.
    pub fn add_outcome(
        &mut self,
        run: String,
        at: MessageRef,
        facts: Vec<Fact>,
        mut new_id: impl FnMut() -> String,
    ) -> Touched {
        let touched = Touched::one(&run);
        let mut changes = Vec::new();
        let mut held = Vec::new();
        for fact in facts {
            let known = fact.memory.filter(|memory| self.exists(memory));
            let is_locked = known.as_ref().is_some_and(|memory| self.is_locked(memory));
            let list = if is_locked { &mut held } else { &mut changes };
            list.push(Change {
                memory: known.unwrap_or_else(&mut new_id),
                kind: fact.kind,
                wording: fact.wording,
                sources: vec![0],
                apart: false,
                undone: false,
                replaces: None,
                claimed: Vec::new(),
                forgotten: Vec::new(),
                follows: Vec::new(),
                stamps: Vec::new(),
                lasting: fact.lasting,
            });
        }
        self.add_run(Run {
            messages: vec![at],
            changes,
            held,
            outcome: true,
            ..Run::empty(run)
        });
        touched
    }

    /// Rewords a memory and locks it. `run` is the run of the version on
    /// screen, or `None` for one the user wrote. A condensed summary that was
    /// made from it is dropped, unless that one is in the user's words, and
    /// made afresh from the new wording.
    pub fn edit(&mut self, memory: &str, run: Option<&str>, wording: Wording) -> Touched {
        let version_exists = match run {
            Some(run) => self
                .changes()
                .any(|(from, change)| from.id == run && change.memory == memory),
            None => self.note(memory).is_some_and(|note| note.written.is_some()),
        };
        if !version_exists || self.is_unread(memory) {
            return Touched::default();
        }
        let mut touched = self.drop_made_from(memory, true);
        let noted = self.change_note(memory, |note| {
            note.locked = true;
            match run {
                None => {
                    if let Some((_, written)) = &mut note.written {
                        *written = wording;
                    }
                }
                Some(run) => {
                    note.edits.retain(|edit| edit.run != run);
                    note.edits.push(Edit {
                        run: run.to_owned(),
                        wording,
                    });
                }
            }
        });
        touched.saved.extend(noted.saved);
        touched
    }

    /// Goes back to the automatic wording. The memory stays locked.
    pub fn drop_edit(&mut self, memory: &str, run: &str) -> Touched {
        let edits = self.note(memory).map(|note| &note.edits);
        if !edits.is_some_and(|edits| edits.iter().any(|edit| edit.run == run)) {
            return Touched::default();
        }
        let mut touched = self.drop_made_from(memory, true);
        let noted = self.change_note(memory, |note| note.edits.retain(|edit| edit.run != run));
        touched.saved.extend(noted.saved);
        touched
    }

    pub fn pin(&mut self, memory: &str, pinned: bool) -> Touched {
        self.change_note(memory, |note| note.pinned = pinned)
    }

    /// Unlocking lets automatic memory update it again.
    pub fn lock(&mut self, memory: &str, locked: bool) -> Touched {
        self.change_note(memory, |note| note.locked = locked)
    }

    /// Removes a memory and every wording of it, on all branches, along with
    /// condensed summaries that were made from it.
    ///
    /// The messages stay, and so do other memories and scene summaries that
    /// mention the same thing. A message can still be shown word for word to those
    /// who were there, by [`View::recall`](super::View::recall), so deleting a
    /// memory does not make a character forget. Hiding the messages it came from
    /// does, and a screen should offer that and not promise more.
    pub fn delete(&mut self, memory: &str) -> Touched {
        let mut touched = self.drop_made_from(memory, false);
        self.remove(memory, &mut touched);
        // A condensed summary that was itself deleted leaves an empty run.
        self.runs.retain(|run| {
            let empty = run.level > 0 && run.changes.is_empty();
            if empty {
                touched.deleted.push(run.id.clone());
            }
            !empty
        });
        let deleted = &touched.deleted;
        touched.saved.retain(|id| !deleted.contains(id));
        touched
    }

    /// Drops the condensed summaries made from a memory, and those made from
    /// them in turn. One that is kept in the user's words takes over what the
    /// dropped ones below it stood for.
    fn drop_made_from(&mut self, memory: &str, keep_edited: bool) -> Touched {
        let mut touched = Touched::default();
        let mut sources = vec![(memory.to_owned(), None)];
        while let Some((source, dropped)) = sources.pop() {
            let made: Vec<Run> = self
                .runs
                .extract_if(.., |run| {
                    let mut changes = run.changes.iter();
                    let edited = changes.any(|change| {
                        let mut notes = self.notes.iter();
                        // Such an edit can stand in a note that cannot be read.
                        self.unread.contains_key(&change.memory)
                            || notes
                                .any(|note| note.memory == change.memory && !note.edits.is_empty())
                    });
                    run.parts.contains(&source) && !(keep_edited && edited)
                })
                .collect();
            if let Some(dropped) = &dropped {
                self.take_over(&source, dropped, &mut touched);
            }
            for run in made {
                touched.deleted.push(run.id.clone());
                for change in &run.changes {
                    self.remove(&change.memory, &mut touched);
                    sources.push((change.memory.clone(), Some(run.clone())));
                }
            }
        }
        touched
    }

    /// Has the runs made from the summary `memory` of `dropped` stand for its
    /// parts instead.
    fn take_over(&mut self, memory: &str, dropped: &Run, touched: &mut Touched) {
        let swap = |list: &mut Vec<String>, old: &str, new: &[String]| {
            if let Some(at) = list.iter().position(|id| id == old) {
                list.splice(at..=at, new.iter().cloned());
                let mut seen = HashSet::new();
                list.retain(|id| seen.insert(id.clone()));
            }
        };
        for run in &mut self.runs {
            if run.parts.iter().any(|part| part == memory) {
                swap(&mut run.parts, memory, &dropped.parts);
                swap(&mut run.built_on, &dropped.id, &dropped.built_on);
                touched.saved.push(run.id.clone());
            }
        }
    }

    fn remove(&mut self, memory: &str, touched: &mut Touched) {
        for run in &mut self.runs {
            let count = |run: &Run| run.changes.len() + run.held.len() + run.links.len();
            let before = count(run);
            run.changes.retain(|change| change.memory != memory);
            run.held.retain(|change| change.memory != memory);
            run.links.retain(|link| !link.names(memory));
            if count(run) != before {
                touched.saved.push(run.id.clone());
            }
        }
        if self.unread.remove(memory).is_some() || self.note(memory).is_some() {
            self.notes.retain(|note| note.memory != memory);
            touched.deleted.push(memory.to_owned());
        }
        for note in &mut self.notes {
            let before = note.links.len();
            note.links.retain(|link| !link.names(memory));
            if note.links.len() != before {
                touched.saved.push(note.memory.clone());
            }
        }
    }

    /// The wording that counts for a change: the user's, if they edited it, and
    /// known to those the user says. To nobody if that cannot be read.
    pub(super) fn wording<'a>(&'a self, run: &str, change: &'a Change) -> Cow<'a, Wording> {
        if self.is_unread(&change.memory) {
            let known_by = Knowers::Only(Vec::new());
            return Cow::Owned(Wording {
                known_by,
                ..change.wording.clone()
            });
        }
        self.note(&change.memory)
            .map_or(Cow::Borrowed(&change.wording), |note| {
                note.wording(run, &change.wording)
            })
    }

    /// The user says who knows a memory. No holds for every wording of it, and
    /// yes for the one from `run`. Neither locks it, nor lets it outlive its
    /// messages as [`edit`](Self::edit) does.
    ///
    /// Someone who was there can still be shown the message itself, by
    /// [`View::recall`](super::View::recall).
    pub fn set_knows(
        &mut self,
        memory: &str,
        run: Option<&str>,
        who: &str,
        knows: bool,
    ) -> Touched {
        if !self.exists(memory) || self.is_unread(memory) {
            return Touched::default();
        }
        // Who knows a condensed summary follows from its parts.
        let mut touched = self.drop_made_from(memory, true);
        if knows {
            for run in &mut self.runs {
                let changes = run.changes.iter_mut().chain(&mut run.held);
                let changes = changes.filter(|change| change.memory == memory);
                for change in changes.filter(|c| c.forgotten.iter().any(|id| id == who)) {
                    change.forgotten.retain(|id| id != who);
                    touched.saved.push(run.id.clone());
                }
            }
        }
        if knows && let Some(run) = run {
            touched
                .saved
                .extend(self.tell(memory, run, who, true).saved);
        }
        let noted = self.change_note(memory, |note| {
            note.forgotten.retain(|id| id != who);
            note.told
                .retain(|told| told.who != who || knows && run.is_some_and(|run| told.run != run));
            match (knows, run, &mut note.written) {
                (false, ..) => note.forgotten.push(who.to_owned()),
                (true, Some(run), _) => note.told.push(Told {
                    run: run.to_owned(),
                    who: who.to_owned(),
                }),
                (true, None, Some((_, wording))) => wording.known_by.add(who),
                (true, None, None) => {}
            }
        });
        touched.saved.extend(noted.saved);
        touched.saved.sort_unstable();
        touched.saved.dedup();
        touched
    }

    fn change_run(&mut self, run: &str, change: impl FnOnce(&mut Run)) -> Touched {
        match self.runs.iter_mut().find(|known| known.id == run) {
            Some(known) => {
                change(known);
                Touched::one(run)
            }
            None => Touched::default(),
        }
    }

    /// Answers the question whether `who` knows a memory, which the AI claimed
    /// and the messages do not show. Yes tells them this wording of it, and no
    /// forgets the claim.
    pub fn tell(&mut self, memory: &str, run: &str, who: &str, knows: bool) -> Touched {
        if self.is_unread(memory) {
            return Touched::default();
        }
        let runs = self.runs.iter_mut().filter(|known| known.id == run);
        let mut changes = runs.flat_map(|run| &mut run.changes);
        let claim = changes.find(|change| {
            change.memory == memory && change.claimed.iter().any(|claimed| claimed == who)
        });
        let Some(change) = claim else {
            return Touched::default();
        };
        if knows {
            for note in self.notes.iter_mut().filter(|note| note.memory == memory) {
                note.forgotten.retain(|id| id != who);
            }
            let mut notes = self.notes.iter_mut().filter(|note| note.memory == memory);
            let mut edits = notes.by_ref().flat_map(|note| &mut note.edits);
            if let Some(edit) = edits.find(|edit| edit.run == run) {
                // Not the wording under it, which the user did not agree to. The
                // claim stays there, in case they go back to it.
                edit.wording.known_by.add(who);
                return Touched::one(memory);
            }
            change.wording.known_by.add(who);
        }
        change.claimed.retain(|claimed| claimed != who);
        Touched::one(run)
    }

    /// Undoes one automatic change, or puts it back. The wording before it
    /// counts again.
    pub fn undo(&mut self, memory: &str, run: &str, undone: bool) -> Touched {
        if self.is_unread(memory) {
            return Touched::default();
        }
        self.change_run(run, |run| {
            for change in &mut run.changes {
                if change.memory == memory {
                    change.undone = undone;
                }
            }
        })
    }

    /// Undoes everything one run did, or puts it back. Its messages are not
    /// read again.
    pub fn undo_run(&mut self, run: &str, undone: bool) -> Touched {
        if self.has_unread(run) {
            return Touched::default();
        }
        self.change_run(run, |run| {
            for change in &mut run.changes {
                change.undone = undone;
            }
        })
    }

    pub(super) fn set_retired(&mut self, run: &str, retired: bool) {
        self.change_run(run, |run| run.retired = retired);
    }

    /// Notes who read the messages of a run once more. See [`Run::looked_by`].
    pub fn looked(&mut self, run: &str, by: &str) -> Touched {
        self.change_run(run, |run| run.looked_by = Some(by.to_owned()))
    }

    /// Has the messages of a run read afresh. What the user edited, pinned or
    /// locked stays.
    pub fn read_again(&mut self, run: &str) -> Touched {
        if self.has_unread(run) {
            return Touched::default();
        }
        self.change_run(run, |run| run.retired = true)
    }

    /// Takes somebody off everything that comes from these messages, as in
    /// [`Book::view_of_group`] and for good. What the user has told them is taken back
    /// too, because they did so while this person counted as having been there.
    pub(super) fn unheard(&mut self, who: &str, messages: &HashSet<&str>) -> Touched {
        let mut wordings: HashSet<(String, String)> = HashSet::new();
        for run in &self.runs {
            for change in run.changes.iter().chain(&run.held) {
                if self.is_behind(change, run, messages) {
                    wordings.insert((change.memory.clone(), run.id.clone()));
                }
            }
        }
        let mut touched = Touched::default();
        for run in &mut self.runs {
            let mut is_changed = false;
            for change in run.changes.iter_mut().chain(&mut run.held) {
                if wordings.contains(&(change.memory.clone(), run.id.clone())) {
                    is_changed |= change.wording.known_by.take(who);
                }
            }
            if is_changed {
                touched.saved.push(run.id.clone());
            }
        }
        for note in &mut self.notes {
            let is_one = |run: &str| wordings.contains(&(note.memory.clone(), run.to_owned()));
            let told = note.told.len();
            note.told
                .retain(|told| told.who != who || !is_one(&told.run));
            let mut is_changed = note.told.len() < told;
            for edit in note.edits.iter_mut().filter(|edit| is_one(&edit.run)) {
                is_changed |= edit.wording.known_by.take(who);
            }
            if is_changed {
                touched.saved.push(note.memory.clone());
            }
        }
        touched
    }

    /// Takes back what [`Self::tell_everybody`] did. Another branch, or a record that comes
    /// later, can say that somebody does not know it.
    pub(super) fn untell_everybody(&mut self) {
        for told in std::mem::take(&mut self.told) {
            let runs = self.runs.iter_mut().filter(|run| run.id == told.run);
            let changes = runs.flat_map(|run| run.changes.iter_mut().chain(&mut run.held));
            for change in changes.filter(|change| change.memory == told.memory) {
                if let Knowers::Only(ids) = &mut change.wording.known_by {
                    ids.retain(|id| !told.who.contains(id));
                }
                change.claimed.extend(told.claimed.iter().cloned());
                change.claimed.sort_unstable();
                change.claimed.dedup();
            }
        }
    }

    /// Until beta 7, what was read of a chat from a file was known to nobody, or to the one
    /// who spoke. It is known to everybody there now, without another reading. In memory
    /// only, until the run is stored for another reason. `chat` is the branch as
    /// [`super::Keeper`] fills it in.
    ///
    /// A fact that named nobody stays as it is: it can be one that nobody knows.
    ///
    /// Each look takes back what the one before added, as after a change of the branch.
    /// What was stored in between stays, and the user can take it back.
    pub(super) fn tell_everybody(&mut self, chat: &[Message]) {
        self.untell_everybody();
        if !chat.iter().any(|message| message.everybody) {
            return;
        }
        let chat: HashMap<&str, &Message> = chat.iter().map(|m| (m.at.id.as_str(), m)).collect();
        // The memories that are known to more people because of it, or were already.
        let mut open: HashSet<String> = HashSet::new();
        for run in self
            .runs
            .iter_mut()
            .filter(|run| run.level == 0 && !run.outcome)
        {
            let messages = run.own().map(|one| chat.get(one.id.as_str()).copied());
            let Some(messages) = messages.collect::<Option<Vec<&Message>>>() else {
                continue;
            };
            let Some(first) = messages.iter().find(|message| message.everybody) else {
                continue;
            };
            // Whoever was there for all of it, so that no text can tell them of the rest.
            let there = first.present.iter();
            let there = there.filter(|id| messages.iter().all(|one| one.witnessed_by(id)));
            let there: Vec<&String> = there.collect();
            for change in run.changes.iter_mut().chain(&mut run.held) {
                let is_summary = change.kind == Kind::Summary;
                let new = there.iter().filter(|id| {
                    (is_summary || change.claimed.contains(id)) && !change.forgotten.contains(id)
                });
                let new: Vec<String> = new.map(|id| (*id).clone()).collect();
                let (claimed, left) = std::mem::take(&mut change.claimed)
                    .into_iter()
                    .partition(|id| new.contains(id));
                change.claimed = left;
                let who = change.wording.known_by.add_all(new);
                self.told.push(ToldAll {
                    run: run.id.clone(),
                    memory: change.memory.clone(),
                    who,
                    claimed,
                });
                if is_summary {
                    open.insert(change.memory.clone());
                }
            }
        }
        // Who knows a condensed summary follows from its parts.
        let mut levels: Vec<(u8, usize)> = self.runs.iter().map(|run| run.level).zip(0..).collect();
        levels.retain(|(level, _)| *level > 0);
        levels.sort_unstable();
        for (_, at) in levels {
            let parts = &self.runs[at].parts;
            if !parts.iter().any(|part| open.contains(part)) {
                continue;
            }
            // One of them may say that somebody does not know it.
            if parts.iter().any(|part| self.is_unread(part)) {
                continue;
            }
            let knows = |part: &String, who: &String| {
                let mut wordings = self.runs.iter().flat_map(|run| {
                    let changes = run.changes.iter().filter(|change| change.memory == *part);
                    changes.map(|change| self.wording(&run.id, change))
                });
                wordings.any(|wording| wording.known_by.include(who))
            };
            let everybody = chat.values().find(|message| message.everybody);
            let there = everybody.into_iter().flat_map(|message| &message.present);
            let there = there.filter(|who| parts.iter().all(|part| knows(part, who)));
            let there: Vec<String> = there.cloned().collect();
            let run = &mut self.runs[at];
            for change in &mut run.changes {
                self.told.push(ToldAll {
                    run: run.id.clone(),
                    memory: change.memory.clone(),
                    who: change.wording.known_by.add_all(there.clone()),
                    claimed: Vec::new(),
                });
                open.insert(change.memory.clone());
            }
        }
    }

    /// Applies a change that was held back from a locked memory.
    pub fn accept_held(&mut self, run: &str, memory: &str) -> Touched {
        if self.is_unread(memory) {
            return Touched::default();
        }
        self.change_run(run, |run| {
            if let Some(at) = run.held.iter().position(|held| held.memory == memory) {
                let held = run.held.remove(at);
                run.changes.push(held);
            }
        })
    }

    pub fn dismiss_held(&mut self, run: &str, memory: &str) -> Touched {
        if self.is_unread(memory) {
            return Touched::default();
        }
        self.change_run(run, |run| run.held.retain(|held| held.memory != memory))
    }
}
