//! What is remembered on one branch, and what still has to be read.

use std::borrow::Cow;
use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use inn_protocol::{MemoryMark, Stamp};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::book::{Book, Change, Kind, MessageRef, Note, Run, Wording};
use super::choose::Viewer;
use super::request::{Limits, Message};
use crate::private_debug;

/// The messages from the start of the chat to the one on screen, in order.
pub struct Branch<'a> {
    pub(super) messages: &'a [MessageRef],
    at: HashMap<&'a str, usize>,
}

impl<'a> Branch<'a> {
    pub fn new(messages: &'a [MessageRef]) -> Self {
        let at = messages.iter().enumerate();
        Self {
            messages,
            at: at.map(|(at, message)| (message.id.as_str(), at)).collect(),
        }
    }

    pub fn len(&self) -> usize {
        self.messages.len()
    }

    pub fn is_empty(&self) -> bool {
        self.messages.is_empty()
    }

    pub(super) fn place(&self, message: &str) -> Option<usize> {
        self.at.get(message).copied()
    }

    /// Whether these follow one another on this branch.
    pub(super) fn holds(&self, messages: &[MessageRef]) -> bool {
        messages
            .first()
            .and_then(|first| self.at.get(first.id.as_str()))
            .is_some_and(|at| self.messages[*at..].starts_with(messages))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, rename = "MemorySettings", export_to = "../engine/types/")]
pub struct Settings {
    pub on: bool,
    /// Messages per round.
    pub every: usize,
    /// The newest messages are left alone, because they are the ones most
    /// often regenerated.
    pub leave: usize,
    /// How many of the oldest messages are never read.
    pub begin: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            on: true,
            every: 30,
            leave: 4,
            begin: 0,
        }
    }
}

/// What [`View::due`] needs to know about a message, besides its place.
#[derive(Clone, Copy, Default)]
pub struct Cue<'a> {
    /// Ids of everyone who was there.
    pub present: &'a [String],
    /// It is a hint: the next request carries every message all the same, and a
    /// mark says nothing about who knows something. A message that was read
    /// already is not read again because of one. For that there is
    /// [`super::Book::read_again`].
    pub mark: Option<MemoryMark>,
    /// Nothing in it is for remembering, as with an out of character message.
    pub skipped: bool,
    /// About how long its text is.
    pub tokens: usize,
}

/// One wording of a memory.
#[derive(Clone)]
pub struct Version<'a> {
    pub kind: Kind,
    /// The user's wording if they edited this version.
    /// Known to those the user says.
    pub wording: Cow<'a, Wording>,
    /// `None` for a memory the user wrote.
    pub run: Option<&'a str>,
    /// When, as in [`Run::written`](super::Run::written).
    pub written: Option<u64>,
    pub edited: bool,
    pub undone: bool,
    /// It adds to the older wordings instead of replacing them.
    pub apart: bool,
    /// It was made from an older wording that no longer counts, because a message
    /// was edited or the change undone. So it may be out of date. Having its run
    /// read again settles that.
    pub doubtful: bool,
    /// It was made from an older wording that came from a message which is hidden
    /// or deleted now. Or its messages were changed, and the user's note on it cannot be
    /// read. So nobody is told it and no AI is shown it, until its run
    /// is read again. The screen should say so.
    pub withheld: bool,
    replaces: Option<&'a str>,
    whole: bool,
    /// When and where it begins, and where it ends if that differs.
    pub stamps: &'a [Stamp],
    claimed: &'a [String],
    forgotten: &'a [String],
    pub(super) messages: &'a [MessageRef],
    pub(super) sources: &'a [usize],
    pub(super) level: u8,
    /// Where on the branch it was learned.
    pub(super) start: usize,
    pub(super) end: usize,
}

/// A memory that exists on this branch.
#[derive(Clone)]
pub struct Remembered<'a> {
    pub id: &'a str,
    pub pinned: bool,
    pub locked: bool,
    /// The user's note on it cannot be read, so only the narrator is told it.
    pub unreadable: bool,
    /// One of its wordings is [`Change::lasting`], so it stays so once it is reworded.
    pub(super) lasting: bool,
    /// Oldest first, undone ones included.
    pub versions: Vec<Version<'a>>,
}

private_debug!(Branch<'_>, Cue<'_>, Version<'_>, Remembered<'_>, View<'_>);

impl<'a> Version<'a> {
    /// Ids of the messages it came from.
    pub fn sources(&self) -> impl Iterator<Item = &'a str> {
        let messages = self.messages;
        let sources = self.sources.iter();
        sources.filter_map(|at| Some(messages.get(*at)?.id.as_str()))
    }

    /// Whether it counts: neither undone nor withheld.
    pub(super) fn stands(&self) -> bool {
        !self.undone && !self.withheld
    }

    pub(super) fn is_forgotten_by(&self, who: &str) -> bool {
        self.forgotten.iter().any(|id| id == who)
    }

    /// Ids of those the AI says know this, although they were not there. The
    /// user can agree or not with [`Book::tell`]. The AI only gives names, so
    /// one may belong to a place or a thing. Offer only characters.
    pub fn claimed(&self) -> impl Iterator<Item = &'a str> {
        let known_by = &self.wording.known_by;
        // The user has said no already.
        let open = self.claimed.iter();
        let open = open.filter(|who| !self.forgotten.contains(who));
        let claimed = open.map(String::as_str);
        claimed.filter(|who| !known_by.include(who))
    }
}

impl<'a> Remembered<'a> {
    /// Whether it is told before what only fits the moment.
    pub(super) fn comes_first(&self) -> bool {
        self.pinned || self.lasting
    }

    /// The newest wording that counts. `None` if every version was undone or is
    /// withheld.
    pub fn current(&self) -> Option<&Version<'a>> {
        self.versions.iter().rev().find(|version| version.stands())
    }

    /// The wordings to tell someone, oldest first: the newest they know, and
    /// any before it that it only adds to.
    pub(super) fn told(&self, knows: impl Fn(&Version<'a>) -> bool) -> Vec<&Version<'a>> {
        const MOST: usize = 5;
        let mut told: Vec<&Version> = Vec::new();
        for version in self.versions.iter().rev() {
            if !version.stands() || !knows(version) {
                continue;
            }
            let repeats = |newer: &&Version| newer.wording.text == version.wording.text;
            if !told.last().is_some_and(repeats) {
                told.push(version);
            }
            if !version.apart || told.len() == MOST {
                break;
            }
        }
        told.reverse();
        told
    }

    /// The newest wording this character knows. Someone who missed a change
    /// still believes the older version.
    pub fn known_to(&self, who: &str) -> Option<&Version<'a>> {
        self.versions
            .iter()
            .rev()
            .find(|version| version.stands() && version.wording.known_by.include(who))
    }
}

/// How a run relates to a branch.
#[derive(Clone, Copy, PartialEq)]
enum State {
    /// Its messages are all here, unchanged.
    Whole,
    /// It belongs here, but a message was edited or deleted, the user asked for
    /// a fresh reading, or another device read the same messages. The same goes
    /// for a condensed summary when one it was made from is stale. Only
    /// what the user touched is kept.
    Stale,
    /// A condensed summary whose source was undone. Only the user's own words
    /// are kept.
    Undone,
}

pub struct View<'a> {
    pub memories: Vec<Remembered<'a>>,
    pub(super) branch: &'a Branch<'a>,
    /// Runs that belong here, oldest first, and whether they count in full.
    pub(super) runs: Vec<(&'a str, bool)>,
    /// Where each of the runs ends.
    ends: Vec<usize>,
    /// What each condensed summary was made from, also for those not shown.
    parts: HashMap<&'a str, &'a [String]>,
    /// The condensed ones that were made for a character who missed part of the
    /// story.
    sides: HashSet<&'a str>,
    /// For each message of the branch, whether it was read already.
    read: Vec<bool>,
    /// Those whom somebody plays or has played. Each group has at least one, and which
    /// of them heard a message says whose it is. See [`Book::view_of_all`].
    personas: HashSet<&'a str>,
    /// The messages that are left out for a group. See [`Book::view_of_group`].
    pub(super) left_out: HashSet<&'a str>,
    /// For each summary, which groups are not told it now. Two that differ in that are
    /// never condensed into one. Empty for a story that is not split.
    classes: HashMap<&'a str, Vec<bool>>,
}

struct Placed<'a> {
    run: &'a Run,
    state: State,
    start: usize,
    end: usize,
}

impl Placed<'_> {
    /// Whether its messages count as read because of it.
    fn reads(&self) -> bool {
        self.state == State::Whole && !self.run.outcome
    }

    /// Whether one of the messages that it read is among those marked.
    fn is_marked(&self, read: &[bool]) -> bool {
        let mut there = read[self.start..self.end].iter().enumerate();
        there.any(|(at, read)| *read && !self.run.passed.contains(&at))
    }

    /// Marks the messages that it read.
    fn mark(&self, read: &mut [bool]) {
        let there = read[self.start..self.end].iter_mut().enumerate();
        for (at, read) in there {
            *read |= !self.run.passed.contains(&at);
        }
    }
}

impl Book {
    pub fn view<'a>(&'a self, branch: &'a Branch<'a>) -> View<'a> {
        let mut placed = place(&self.runs, branch);
        let mut read = vec![false; branch.len()];
        for p in placed.iter().filter(|p| p.reads()) {
            p.mark(&mut read);
        }
        self.place_condensed(&mut placed);

        let notes: HashMap<&str, &Note> =
            self.notes.iter().map(|n| (n.memory.as_str(), n)).collect();
        let mut memories: Vec<Remembered> = Vec::new();
        let mut at: HashMap<&str, usize> = HashMap::new();
        for note in &self.notes {
            let Some((kind, wording)) = &note.written else {
                continue;
            };
            at.insert(&note.memory, memories.len());
            memories.push(Remembered {
                id: &note.memory,
                pinned: note.pinned,
                locked: note.locked,
                unreadable: false,
                lasting: false,
                versions: vec![Version {
                    kind: *kind,
                    wording: note.known(wording),
                    run: None,
                    written: None,
                    messages: &[],
                    sources: &[],
                    edited: false,
                    undone: false,
                    apart: false,
                    doubtful: false,
                    withheld: false,
                    replaces: None,
                    whole: true,
                    stamps: &[],
                    claimed: &[],
                    forgotten: &[],
                    level: 0,
                    start: 0,
                    end: 0,
                }],
            });
        }
        for Placed {
            run,
            state,
            start,
            end,
        } in &placed
        {
            for change in &run.changes {
                let note = notes.get(change.memory.as_str());
                let unreadable = self.is_unread(&change.memory);
                let edit = note.and_then(|n| n.edits.iter().find(|edit| edit.run == run.id));
                let kept = match state {
                    State::Whole => true,
                    // On the screen only, where the user can delete it.
                    _ if unreadable => true,
                    State::Stale => note.is_some_and(|note| note.keeps(&run.id)),
                    State::Undone => edit.is_some(),
                };
                if !kept {
                    continue;
                }
                let index = *at.entry(&change.memory).or_insert_with(|| {
                    memories.push(Remembered {
                        id: &change.memory,
                        pinned: note.is_some_and(|n| n.pinned),
                        locked: note.is_some_and(|n| n.locked),
                        unreadable,
                        lasting: false,
                        versions: Vec::new(),
                    });
                    memories.len() - 1
                });
                memories[index].lasting |=
                    change.lasting && !change.undone && *state == State::Whole;
                memories[index].versions.push(Version {
                    kind: change.kind,
                    wording: self.wording(&run.id, change),
                    run: Some(&run.id),
                    written: run.written,
                    messages: &run.messages,
                    sources: &change.sources,
                    edited: edit.is_some(),
                    undone: change.undone,
                    apart: change.apart,
                    doubtful: false,
                    withheld: false,
                    replaces: change.replaces.as_deref(),
                    whole: *state == State::Whole,
                    stamps: &change.stamps,
                    claimed: if unreadable { &[] } else { &change.claimed },
                    forgotten: note.map_or(&[], |note| &note.forgotten),
                    level: run.level,
                    start: start + change.sources.first().copied().unwrap_or(0),
                    end: *end,
                });
            }
        }
        for memory in &mut memories {
            let note = notes.get(memory.id);
            for version in &mut memory.versions {
                if memory.unreadable && !version.whole {
                    version.withheld = true;
                    continue;
                }
                let Some(run) = version.run.filter(|_| !version.apart) else {
                    continue;
                };
                // What the user holds on to stays. The screen offers to delete it.
                version.withheld = !note.is_some_and(|note| note.keeps(run))
                    && self.comes_from_hidden(memory.id, version.replaces, branch);
            }
            for at in 0..memory.versions.len() {
                let Some(source) = memory.versions[at].replaces else {
                    continue;
                };
                // Oldest first, so the source is settled already.
                let mut before = memory.versions[..at].iter();
                let stands = before.any(|version| {
                    let counts = version.whole && !version.undone && !version.doubtful;
                    version.run == Some(source) && counts
                });
                memory.versions[at].doubtful = !stands;
            }
        }
        let parts = placed
            .iter()
            .filter(|p| p.run.level > 0)
            .flat_map(|p| p.run.changes.iter().map(|change| (change, p.run)))
            .map(|(change, run)| (change.memory.as_str(), run.parts.as_slice()))
            .collect();
        let sides = placed.iter().filter(|p| p.run.side);
        let sides = sides.flat_map(|p| p.run.changes.iter().map(|c| c.memory.as_str()));
        View {
            memories,
            sides: sides.collect(),
            parts,
            ends: placed.iter().map(|p| p.end).collect(),
            branch,
            runs: placed
                .iter()
                .map(|p| (p.run.id.as_str(), p.state == State::Whole))
                .collect(),
            read,
            personas: HashSet::new(),
            left_out: HashSet::new(),
            classes: HashMap::new(),
        }
    }
}

impl Book {
    /// What one group is told, without what comes from messages that it did not hear:
    /// [`crate::story::left_out`]. A wording stays out if any of its messages does, or
    /// any of those behind a wording that it was made from. The one before it counts
    /// then.
    pub fn view_of_group<'a>(&'a self, branch: &'a Branch<'a>, left_out: &[&'a str]) -> View<'a> {
        let mut view = self.view(branch);
        if left_out.is_empty() {
            return view;
        }
        view.left_out = left_out.iter().copied().collect();
        let left_out = &view.left_out;
        for memory in &mut view.memories {
            let id = memory.id;
            memory.versions.retain(|version| {
                let run = version.run.and_then(|run| self.run(run));
                !run.is_some_and(|run| self.is_left_out(id, run, left_out))
            });
        }
        view.memories.retain(|memory| !memory.versions.is_empty());
        view
    }

    /// The same as [`Book::view`], for reading a story that can be split and condensing
    /// its summaries. `personas` are all of the roleplay, and `groups` is what
    /// [`crate::story::left_out_of_each`] gives.
    pub fn view_of_all<'a>(
        &'a self,
        branch: &'a Branch<'a>,
        personas: &'a [String],
        groups: &[HashSet<&str>],
    ) -> View<'a> {
        let mut view = self.view(branch);
        view.personas = personas.iter().map(String::as_str).collect();
        if !groups.is_empty() {
            let summaries = view.memories.iter().filter_map(|memory| {
                let run = memory.current().filter(|one| one.kind == Kind::Summary)?;
                let run = self.run(run.run?)?;
                let class = groups
                    .iter()
                    .map(|out| self.is_left_out(memory.id, run, out));
                Some((memory.id, class.collect()))
            });
            view.classes = summaries.collect();
        }
        view
    }

    /// Whether anything behind this wording is among these messages.
    fn is_left_out(&self, memory: &str, run: &Run, left_out: &HashSet<&str>) -> bool {
        let change = run.changes.iter().find(|change| change.memory == memory);
        change.is_some_and(|change| self.is_behind(change, run, left_out))
    }

    /// The same for a change that this run made or holds back.
    pub(super) fn is_behind(&self, change: &Change, run: &Run, messages: &HashSet<&str>) -> bool {
        let is_one = |id: &str| messages.contains(id);
        if run.level == 0 {
            let mut own = change.sources.iter().filter_map(|at| run.messages.get(*at));
            let before = change.replaces.as_deref().filter(|_| !change.apart);
            return own.any(|message| is_one(&message.id))
                || self.comes_from(&change.memory, before, is_one);
        }
        // The level goes down with each step, also in a damaged record.
        let below = run.built_on.iter().filter_map(|id| self.run(id));
        let mut below = below.filter(|below| below.level < run.level);
        below.any(|below| {
            let parts = below.changes.iter().map(|change| &change.memory);
            let mut parts = parts.filter(|part| run.parts.contains(part));
            parts.any(|part| self.is_left_out(part, below, messages))
        })
    }

    fn comes_from_hidden(&self, memory: &str, run: Option<&str>, branch: &Branch) -> bool {
        self.comes_from(memory, run, |id| {
            let at = branch.at.get(id);
            at.is_some_and(|at| branch.messages[*at].hidden)
        })
    }

    /// Whether the wording from `run`, or one before it that it was made from, came
    /// from one of these messages.
    fn comes_from(&self, memory: &str, run: Option<&str>, is_one: impl Fn(&str) -> bool) -> bool {
        let mut next = run;
        // More steps than runs would be a circle, from a damaged record.
        for _ in 0..=self.runs.len() {
            let Some(run) = next.and_then(|id| self.run(id)) else {
                return false;
            };
            let Some(change) = run.changes.iter().find(|c| c.memory == memory) else {
                return false;
            };
            let mut messages = change.sources.iter().filter_map(|at| run.messages.get(*at));
            if messages.any(|message| is_one(&message.id)) {
                return true;
            }
            // One that only adds to those before it was not made from them.
            next = change.replaces.as_deref().filter(|_| !change.apart);
        }
        false
    }
}

/// Places the runs that read messages, oldest first.
fn place<'a>(runs: &'a [Run], branch: &Branch) -> Vec<Placed<'a>> {
    let mut placed: Vec<Placed> = runs
        .iter()
        .filter(|run| run.level == 0)
        .filter_map(|run| {
            // A message has one parent, so the last one being here means the
            // chat did not fork before it.
            let end = branch.at.get(run.messages.last()?.id.as_str())? + 1;
            let start = run
                .messages
                .iter()
                .find_map(|message| branch.at.get(message.id.as_str()))?;
            let there = branch.messages.get(*start..end).unwrap_or_default();
            // What it went past may be reworded.
            let is_same = |(at, (now, then)): (usize, (&MessageRef, &MessageRef))| {
                now == then || now.id == then.id && run.passed.contains(&at)
            };
            let mut both = there.iter().zip(&run.messages).enumerate();
            // An outcome stands even if the message is reworded.
            let same = run.outcome
                || there == run.messages
                || there.len() == run.messages.len() && both.all(is_same);
            Some(Placed {
                run,
                state: if same && !run.retired {
                    State::Whole
                } else {
                    State::Stale
                },
                start: *start,
                end,
            })
        })
        .collect();
    // Every device must settle an overlap the same way. The run that ends first
    // wins, which keeps the most runs.
    placed.sort_by(|a, b| (a.end, &a.run.id).cmp(&(b.end, &b.run.id)));
    let mut read = vec![false; branch.len()];
    for p in placed.iter_mut().filter(|p| p.reads()) {
        if p.is_marked(&read) {
            p.state = State::Stale;
        } else {
            p.mark(&mut read);
        }
    }
    placed
}

impl Book {
    /// Adds the runs that condensed summaries, if everything they were made from
    /// belongs here.
    fn place_condensed<'a>(&'a self, placed: &mut Vec<Placed<'a>>) {
        let mut spans: HashMap<&str, (usize, usize, State)> = placed
            .iter()
            .map(|p| (p.run.id.as_str(), (p.start, p.end, p.state)))
            .collect();
        let mut condensed: Vec<&Run> = self.runs.iter().filter(|run| run.level > 0).collect();
        condensed.sort_by(|a, b| (a.level, &a.id).cmp(&(b.level, &b.id)));
        let undone: HashSet<&str> = self
            .runs
            .iter()
            .flat_map(|run| &run.changes)
            .filter(|change| change.undone)
            .map(|change| change.memory.as_str())
            .collect();
        let mut used: HashSet<&str> = HashSet::new();
        // These may share scenes with others, but two devices can make the same.
        let mut sides: HashSet<&[String]> = HashSet::new();
        for run in condensed {
            let built_on: Option<Vec<_>> = run
                .built_on
                .iter()
                .map(|id| spans.get(id.as_str()).copied())
                .collect();
            let Some(built_on) = built_on.filter(|spans| !spans.is_empty()) else {
                continue;
            };
            let mut parts = run.parts.iter().map(String::as_str);
            let was_undone = parts.clone().any(|part| undone.contains(part))
                || built_on.iter().any(|span| span.2 == State::Undone);
            let state = if was_undone {
                // What the user reworded counts for those above it, too.
                let mut changes = run.changes.iter();
                let edited = changes.any(|change| {
                    let note = self.note(&change.memory);
                    note.is_some_and(|note| note.edits.iter().any(|edit| edit.run == run.id))
                });
                if edited { State::Stale } else { State::Undone }
            } else if run.retired
                || built_on.iter().any(|span| span.2 == State::Stale)
                || !run.side && parts.any(|part| used.contains(part))
                || run.side && !sides.insert(run.parts.as_slice())
            {
                State::Stale
            } else {
                if !run.side {
                    used.extend(run.parts.iter().map(String::as_str));
                }
                State::Whole
            };
            let start = built_on.iter().map(|span| span.0).min().unwrap_or(0);
            let end = built_on.iter().map(|span| span.1).max().unwrap_or(0);
            spans.insert(&run.id, (start, end, state));
            placed.push(Placed {
                run,
                state,
                start,
                end,
            });
        }
    }
}

/// The messages of one round.
struct Batch {
    /// Their places on the branch, at least one.
    own: Vec<usize>,
    end: End,
}

#[derive(Clone, Copy, PartialEq)]
enum End {
    /// More can still come.
    Open,
    /// These people met others there, or parted.
    Closed,
    /// What comes next was read already: a hole, left by an edited message or a run
    /// asked for again.
    Hole,
}

/// Summaries that can be condensed into one: their level, and which groups are not told
/// them now.
type Pile<'v> = (u8, &'v [bool]);

/// Messages between two rounds, at the least, when a mark brings one forward.
const MARK_WAITS: usize = 10;
/// Tokens of story in each message of a round, on average, or the round waits until it
/// has twice as many messages. The instructions cost the same for short ones.
const WORTH_READING: usize = 50;

/// Summaries of one level that may pile up before the oldest are condensed.
const KEEP_SUMMARIES: usize = 16;
/// Summaries condensed into one.
const CONDENSE: usize = 10;
/// The newest ones that a character keeps as they are, at the least.
const KEEP_THEIRS: usize = 3;
/// Tokens beside the text of a summary: its place in the story and its time.
const AROUND: usize = 20;

/// Half a round.
fn half(every: usize) -> usize {
    every.div_ceil(2).max(MARK_WAITS)
}

impl<'a> View<'a> {
    /// The messages to read now, as places on the branch.
    ///
    /// `left_out` is how many of the oldest messages no longer fit in the
    /// prompt. Any of them that nobody has read yet would be forgotten, so they
    /// do not wait for a full round. A marked message does not either, once ten
    /// messages are waiting, and neither does a scene that has come to rest, once half
    /// a round is. A round of short messages waits for up to twice as many.
    ///
    /// While the group is at several places, each of them is read by itself, as often as
    /// a story that is not split. [`View::ask`] goes past what belongs to the others.
    ///
    /// `cue` gives the message at a place on the branch.
    pub fn due<'c>(
        &self,
        settings: &Settings,
        left_out: usize,
        cue: impl Fn(usize) -> Cue<'c>,
    ) -> Option<Range<usize>> {
        if !settings.on {
            return None;
        }
        let every = settings.every.max(1);
        let len = self.branch.len();
        let left_out = left_out.min(len);
        let settled = len.saturating_sub(settings.leave).max(left_out);
        // Each is looked at many times.
        let cues: Vec<OnceCell<Cue>> = vec![OnceCell::new(); len];
        let cue = |at: usize| *cues[at].get_or_init(|| cue(at));
        // Messages of the groups that were looked at, and who heard these. Nothing that
        // comes after a meeting is read before what led to it.
        let mut looked = self.read.clone();
        // What is older is only read if the user asks for it.
        looked[..settings.begin.min(len)].fill(true);
        let mut before: HashSet<&str> = HashSet::new();
        let mut start = looked.iter().position(|looked| !looked)?;
        loop {
            let batch = self.batch(start, settled, every, &before, &cue);
            let own = batch.own.len();
            let is_marked = || {
                batch.own.iter().any(|at| {
                    let cue = cue(*at);
                    let calls = cue.mark.is_some_and(|mark| mark != MemoryMark::Rest);
                    calls && !self.is_skipped(*at, &cue)
                })
            };
            let is_due = batch.end == End::Hole
                || self.is_full(&batch.own, every, &cue)
                || left_out > start
                || self.rests_at(&batch.own, every, &cue).is_some()
                || (own >= MARK_WAITS && is_marked())
                || (batch.end == End::Closed && settled.saturating_sub(start) >= every);
            if is_due {
                return Some(self.end_well(&batch.own, every, cue));
            }
            for at in batch.own {
                looked[at] = true;
                if !self.is_skipped(at, &cue(at)) {
                    before.extend(self.heard_by(&cue(at)));
                }
            }
            loop {
                let next = (start + 1..settled).find(|at| !looked[*at])?;
                start = next;
                let one = cue(start);
                if self.is_blank(start, &one) {
                    // It belongs to those before it.
                } else if self.heard_by(&one).any(|id| before.contains(id)) {
                    before.extend(self.heard_by(&one));
                } else {
                    break;
                }
                looked[start] = true;
            }
        }
    }

    /// The messages from `start` on that one round reads: as many as fill it, all of
    /// which some of the same people heard. It goes past what only others heard, as
    /// while a group is at several places, and ends where these part or meet.
    fn batch<'c>(
        &self,
        start: usize,
        settled: usize,
        every: usize,
        before: &HashSet<&'c str>,
        cue: &impl Fn(usize) -> Cue<'c>,
    ) -> Batch {
        let mut own: Vec<usize> = Vec::new();
        let mut passed = before.clone();
        let mut end = End::Open;
        for at in start..settled {
            if self.is_full(&own, every, cue) {
                break;
            }
            let one = cue(at);
            let heard = |other: &&usize| !self.is_blank(**other, &cue(**other));
            if self.is_blank(at, &one) {
                if !self.read[at] {
                    own.push(at);
                } else if !self.is_skipped(at, &one) && !own.iter().any(|at| heard(&at)) {
                    end = End::Hole;
                    break;
                }
                // Otherwise another group's round has read it.
                continue;
            }
            let apart = |other: &&usize| !self.meet(&one, &cue(**other));
            let theirs = own.iter().filter(heard);
            let is_apart = theirs.clone().next().is_some() && theirs.clone().all(|at| apart(&at));
            if is_apart {
                passed.extend(self.heard_by(&one));
                continue;
            }
            if self.read[at] {
                end = End::Hole;
                break;
            }
            if self.heard_by(&one).any(|id| passed.contains(id)) {
                end = End::Closed;
                break;
            }
            // The first one that these did not hear: there the group parted.
            if let Some(parted) = theirs.clone().find(apart).copied() {
                let first = theirs.clone().next() == Some(&parted);
                if !first {
                    own.retain(|at| *at < parted);
                }
                end = End::Closed;
                break;
            }
            own.push(at);
        }
        Batch { own, end }
    }

    /// For each of these messages, whether a request that begins with the first one
    /// reads it, by the same rule.
    pub(super) fn of_one_group(&self, messages: &[Message]) -> Vec<bool> {
        let first = messages.first().and_then(|m| self.branch.place(&m.at.id));
        let first = first.unwrap_or(0);
        // Asked for once more on purpose. What is due always has one that is not read.
        let is_again = self
            .read
            .iter()
            .skip(first)
            .take(messages.len())
            .all(|read| *read);
        let mut heard: Vec<Cue> = Vec::new();
        let own = messages.iter().enumerate().map(|(at, message)| {
            let one = message.cue();
            if self.is_blank(first + at, &one) {
                // Another group's round can have read it.
                return is_again || !self.read[first + at];
            }
            let is_own = heard.iter().all(|other| self.meet(&one, other));
            if is_own {
                heard.push(one);
            }
            is_own
        });
        own.collect()
    }

    fn is_full<'c>(&self, own: &[usize], every: usize, cue: &impl Fn(usize) -> Cue<'c>) -> bool {
        if own.len() < every {
            return false;
        }
        let read = own.iter().map(|at| (*at, cue(*at)));
        let read = read.filter(|(at, cue)| !self.is_skipped(*at, cue));
        let story: usize = read.map(|(_, cue)| cue.tokens).sum();
        story >= every * WORTH_READING || own.len() >= 2 * every
    }

    /// How many of these come before the scene is at rest, that one included, if that is
    /// at least half a round. Never so few that marks could call for rounds more often.
    fn rests_at<'c>(
        &self,
        own: &[usize],
        every: usize,
        cue: &impl Fn(usize) -> Cue<'c>,
    ) -> Option<usize> {
        let mut late = own.iter().enumerate().skip(half(every) - 1);
        let rest = late.find(|(_, at)| {
            let cue = cue(**at);
            cue.mark == Some(MemoryMark::Rest) && !self.is_skipped(**at, &cue)
        });
        rest.map(|(count, _)| count + 1)
    }

    /// Ends a batch early where the scene comes to rest or the people present
    /// change, once it is at least half full. Then the AI has fewer private
    /// parts to keep apart.
    fn end_well<'c>(
        &self,
        batch: &[usize],
        every: usize,
        cue: impl Fn(usize) -> Cue<'c>,
    ) -> Range<usize> {
        let up_to = |count: usize| batch[0]..batch[count - 1] + 1;
        let rest = self.rests_at(batch, every, &cue).unwrap_or(batch.len());
        let mut before: Option<HashSet<&str>> = None;
        for (count, at) in batch[..rest].iter().enumerate() {
            let cue = cue(*at);
            if self.is_skipped(*at, &cue) {
                continue;
            }
            let present: HashSet<&str> = cue.present.iter().map(String::as_str).collect();
            if count >= half(every) && before.is_some_and(|before| before != present) {
                return up_to(count);
            }
            before = Some(present);
        }
        up_to(rest)
    }

    /// Nothing in it is read, or no persona is known to have heard it. So it belongs
    /// to no group, as in [`crate::story::as_group`].
    fn is_blank(&self, at: usize, cue: &Cue) -> bool {
        self.is_skipped(at, cue) || self.heard_by(cue).next().is_none()
    }

    /// The personas who heard it.
    fn heard_by<'c>(&self, cue: &Cue<'c>) -> impl Iterator<Item = &'c str> {
        let present = cue.present.iter().map(String::as_str);
        present.filter(|id| self.personas.contains(id))
    }

    /// Whether a persona heard both.
    fn meet(&self, one: &Cue, other: &Cue) -> bool {
        self.heard_by(one)
            .any(|id| other.present.iter().any(|other| other == id))
    }

    fn is_skipped(&self, at: usize, cue: &Cue) -> bool {
        cue.skipped || self.branch.messages.get(at).is_none_or(|m| m.hidden)
    }

    /// The oldest summaries, when there are enough to condense into one. Give
    /// them to [`View::ask_to_condense`].
    pub fn condense_due(&self) -> Option<Vec<&'a str>> {
        let levels = self.to_condense(Viewer::Narrator);
        oldest(levels.into_values().find(|l| l.len() >= KEEP_SUMMARIES)?)
    }

    /// The same for a character who missed part of the story. The condensed
    /// summaries of the whole story are known only to those who were there for
    /// all of it, so with a changing cast a character would lose the beginning.
    /// Due when the summaries they know no longer fit the room for memories.
    pub fn condense_due_for(&self, who: &str, room: Limits) -> Option<Vec<&'a str>> {
        let viewer = Viewer::Character(who);
        let hidden = self.hidden(viewer, false);
        let known = self.memories.iter().filter(|m| !hidden.contains(m.id));
        let known = known.filter_map(|memory| memory.known_to(who));
        let known = known.filter(|version| version.kind == Kind::Summary);
        let cost = known.map(|version| (room.count)(&version.wording.text) + AROUND);
        if cost.sum::<usize>() <= room.tokens {
            return None;
        }
        let levels = self.to_condense(viewer);
        let enough = CONDENSE + KEEP_THEIRS;
        oldest(levels.into_values().find(|level| level.len() >= enough)?)
    }

    /// The summaries this reader is told that may be condensed, by level and by the
    /// groups that they are for.
    fn to_condense(&self, viewer: Viewer) -> BTreeMap<Pile<'_>, Vec<(usize, &'a str)>> {
        // Undone ones count too, or they would be made again at once.
        let hidden = self.hidden(viewer, true);
        let mut levels: BTreeMap<_, Vec<(usize, &'a str)>> = BTreeMap::new();
        for memory in &self.memories {
            let Some(version) = memory.current() else {
                continue;
            };
            // A summary the user wrote or holds on to is theirs to keep.
            let theirs =
                memory.pinned || memory.locked || memory.unreadable || version.run.is_none();
            let is_told = !hidden.contains(memory.id) && viewer.knows(version);
            if version.kind == Kind::Summary && !theirs && is_told {
                let class = self.classes.get(memory.id).map_or(&[][..], Vec::as_slice);
                let level = levels.entry((version.level, class)).or_default();
                level.push((version.start, memory.id));
            }
        }
        levels
    }

    /// Summaries this reader is not told because another one stands in for them.
    ///
    /// Those of the whole story come first. One that was made for a character
    /// who missed part of it is told only where it overlaps with none of them but its
    /// own parts, and never to the narrator, who has the whole story. `undone` counts the
    /// ones that were undone as if they were told.
    pub(super) fn hidden(&self, viewer: Viewer, undone: bool) -> HashSet<&'a str> {
        let is_told = |memory: &&Remembered| {
            let mut versions = memory.versions.iter();
            versions.any(|version| (undone || !version.undone) && viewer.knows(version))
        };
        let condensed = self.memories.iter().filter(is_told);
        let mut condensed: Vec<_> = condensed
            .filter_map(|memory| {
                let level = memory.versions.first()?.level;
                (level > 0).then_some((memory, level))
            })
            .collect();
        // Every device must settle an overlap the same way.
        condensed.sort_by_key(|(memory, level)| {
            let edited = memory.versions.iter().any(|version| version.edited);
            let start = memory.versions.first().map_or(0, |version| version.start);
            let side = self.sides.contains(memory.id);
            (side, !edited, std::cmp::Reverse(*level), start, memory.id)
        });
        let mut hidden = HashSet::new();
        // Each scene that is told in short, and by which summary.
        let mut covered: HashMap<&str, &str> = HashMap::new();
        for (memory, _) in condensed {
            let below = self.below(memory.id);
            let scenes = below.iter().filter(|id| !self.parts.contains_key(**id));
            let scenes: Vec<&str> = scenes.copied().collect();
            let is_side = self.sides.contains(memory.id);
            let mut by = scenes.iter().filter_map(|scene| covered.get(scene));
            let overlaps = by.any(|other| !below.contains(other));
            if hidden.contains(memory.id)
                || is_side && (overlaps || matches!(viewer, Viewer::Narrator))
            {
                hidden.insert(memory.id);
                continue;
            }
            covered.extend(scenes.into_iter().map(|scene| (scene, memory.id)));
            hidden.extend(below);
        }
        hidden
    }

    /// Everything a condensed summary was made from, down to the scenes, also
    /// through ones that are no longer shown themselves.
    fn below(&self, memory: &str) -> HashSet<&'a str> {
        let mut below = HashSet::new();
        let mut above = vec![memory];
        while let Some(memory) = above.pop() {
            for part in self.parts.get(memory).copied().unwrap_or_default() {
                if below.insert(part.as_str()) {
                    above.push(part);
                }
            }
        }
        below
    }

    /// Whether a condensed summary was made for a character who missed part of
    /// the story.
    pub(super) fn is_side(&self, memory: &str) -> bool {
        self.sides.contains(memory)
    }

    /// How many of the runs come before this message.
    pub(super) fn runs_before(&self, message: &MessageRef) -> usize {
        let at = self.branch.place(&message.id).unwrap_or(0);
        self.ends.iter().take_while(|end| **end <= at).count()
    }

    pub fn find(&self, memory: &str) -> Option<&Remembered<'a>> {
        self.memories.iter().find(|known| known.id == memory)
    }
}

fn oldest(mut level: Vec<(usize, &str)>) -> Option<Vec<&str>> {
    level.sort_unstable();
    level.truncate(CONDENSE);
    Some(level.into_iter().map(|(_, id)| id).collect())
}
