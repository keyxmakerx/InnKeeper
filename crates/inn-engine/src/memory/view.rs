//! What is remembered on one branch, and what still has to be read.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use inn_protocol::Stamp;
use serde::{Deserialize, Serialize};

use super::book::{Book, Kind, MessageRef, Note, Run, Wording};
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub on: bool,
    /// Messages per round.
    pub every: usize,
    /// The newest messages are left alone, because they are the ones most
    /// often regenerated.
    pub leave: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            on: true,
            every: 30,
            leave: 4,
        }
    }
}

/// Why a message is worth remembering, chosen by the user or by the small AI
/// that directs the scene. It is a hint: the next request carries every message
/// all the same, and a mark says nothing about who knows something.
///
/// Store it with the version of the message it was made on, so that an edit or
/// a rewind removes it. A message that was read already is not read again
/// because of a mark. For that there is [`Book::read_again`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mark {
    Promise,
    Decision,
    SecretOut,
    Hurt,
    Feelings,
    Item,
    /// The scene has come to rest, which makes this a good message to end a
    /// round on. It does not start one.
    Rest,
    /// The user gave no reason, or it is one from a newer version of the app.
    #[serde(other)]
    Other,
}

/// What [`View::due`] needs to know about a message, besides its place.
#[derive(Clone, Copy, Default)]
pub struct Cue<'a> {
    /// Ids of everyone who was there.
    pub present: &'a [String],
    pub mark: Option<Mark>,
    /// Nothing in it is for remembering, as with an out of character message.
    pub skipped: bool,
}

/// One wording of a memory.
#[derive(Clone)]
pub struct Version<'a> {
    pub kind: Kind,
    /// The user's wording if they edited this version.
    pub wording: &'a Wording,
    /// `None` for a memory the user wrote.
    pub run: Option<&'a str>,
    pub edited: bool,
    pub undone: bool,
    /// It adds to the older wordings instead of replacing them.
    pub apart: bool,
    /// When and where it begins, and where it ends if that differs.
    pub stamps: &'a [Stamp],
    claimed: &'a [String],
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

    /// Ids of those the AI says know this, although they were not there. The
    /// user can agree or not with [`Book::tell`]. The AI only gives names, so
    /// one may belong to a place or a thing. Offer only characters.
    pub fn claimed(&self) -> impl Iterator<Item = &'a str> {
        let known_by = &self.wording.known_by;
        let claimed = self.claimed.iter().map(String::as_str);
        claimed.filter(|who| !known_by.include(who))
    }
}

impl<'a> Remembered<'a> {
    /// The newest wording. `None` if every version was undone.
    pub fn current(&self) -> Option<&Version<'a>> {
        self.versions.iter().rev().find(|version| !version.undone)
    }

    /// The wordings to tell someone, oldest first: the newest they know, and
    /// any before it that it only adds to.
    pub(super) fn told(&self, knows: impl Fn(&Version<'a>) -> bool) -> Vec<&Version<'a>> {
        const MOST: usize = 5;
        let mut told: Vec<&Version> = Vec::new();
        for version in self.versions.iter().rev() {
            if version.undone || !knows(version) {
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
            .find(|version| !version.undone && version.wording.known_by.include(who))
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
    /// What each condensed summary was made from, also for those not shown.
    parts: HashMap<&'a str, &'a [String]>,
    /// Parts of the branch already read, in order.
    read: Vec<Range<usize>>,
}

struct Placed<'a> {
    run: &'a Run,
    state: State,
    start: usize,
    end: usize,
}

impl Book {
    pub fn view<'a>(&'a self, branch: &'a Branch<'a>) -> View<'a> {
        let mut placed = place(&self.runs, branch);
        let read = placed
            .iter()
            .filter(|p| p.state == State::Whole && !p.run.outcome)
            .map(|p| p.start..p.end)
            .collect();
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
                versions: vec![Version {
                    kind: *kind,
                    wording,
                    run: None,
                    messages: &[],
                    sources: &[],
                    edited: false,
                    undone: false,
                    apart: false,
                    stamps: &[],
                    claimed: &[],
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
                let edit = note.and_then(|n| n.edits.iter().find(|edit| edit.run == run.id));
                let kept = match state {
                    State::Whole => true,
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
                        versions: Vec::new(),
                    });
                    memories.len() - 1
                });
                memories[index].versions.push(Version {
                    kind: change.kind,
                    wording: edit.map_or(&change.wording, |edit| &edit.wording),
                    run: Some(&run.id),
                    messages: &run.messages,
                    sources: &change.sources,
                    edited: edit.is_some(),
                    undone: change.undone,
                    apart: change.apart,
                    stamps: &change.stamps,
                    claimed: &change.claimed,
                    level: run.level,
                    start: start + change.sources.first().copied().unwrap_or(0),
                    end: *end,
                });
            }
        }
        let parts = placed
            .iter()
            .filter(|p| p.run.level > 0)
            .flat_map(|p| p.run.changes.iter().map(|change| (change, p.run)))
            .map(|(change, run)| (change.memory.as_str(), run.parts.as_slice()))
            .collect();
        View {
            memories,
            parts,
            branch,
            runs: placed
                .iter()
                .map(|p| (p.run.id.as_str(), p.state == State::Whole))
                .collect(),
            read,
        }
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
            // An outcome stands even if the message is reworded.
            let same =
                run.outcome || branch.messages.get(*start..end) == Some(run.messages.as_slice());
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
    let mut read_to = 0;
    for p in &mut placed {
        if p.state == State::Whole && !p.run.outcome {
            if p.start < read_to {
                p.state = State::Stale;
            } else {
                read_to = p.end;
            }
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
                || parts.any(|part| used.contains(part))
            {
                State::Stale
            } else {
                used.extend(run.parts.iter().map(String::as_str));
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

/// Messages between two rounds, at the least, when a mark brings one forward.
const MARK_WAITS: usize = 10;

/// Summaries of one level that may pile up before the oldest are condensed.
const KEEP_SUMMARIES: usize = 16;
/// Summaries condensed into one.
const CONDENSE: usize = 10;

impl<'a> View<'a> {
    /// The messages to read now, as places on the branch.
    ///
    /// `left_out` is how many of the oldest messages no longer fit in the
    /// prompt. Any of them that nobody has read yet would be forgotten, so they
    /// do not wait for a full round. A marked message does not either, once ten
    /// messages are waiting.
    ///
    /// `cue` gives the message at a place on the branch. It is asked only about
    /// unread ones.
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
        let mut start = 0;
        for read in &self.read {
            if read.start > start {
                // A hole, left by an edited message or a run asked for again.
                let hole = start..read.start.min(start + every);
                return Some(self.end_well(hole, every, cue));
            }
            start = read.end;
        }
        let len = self.branch.len();
        let left_out = left_out.min(len);
        let settled = len.saturating_sub(settings.leave).max(left_out);
        let waiting = settled.saturating_sub(start);
        let batch = start..settled.min(start + every);
        let is_marked = || {
            batch.clone().any(|at| {
                let cue = cue(at);
                let calls = cue.mark.is_some_and(|mark| mark != Mark::Rest);
                calls && !self.is_skipped(at, &cue)
            })
        };
        let is_due = waiting >= every || left_out > start || (waiting >= MARK_WAITS && is_marked());
        is_due.then(|| self.end_well(batch, every, cue))
    }

    /// Ends a batch early where the scene comes to rest or the people present
    /// change, once it is at least half full. Then the AI has fewer private
    /// parts to keep apart.
    fn end_well<'c>(
        &self,
        batch: Range<usize>,
        every: usize,
        cue: impl Fn(usize) -> Cue<'c>,
    ) -> Range<usize> {
        // Never so early that marks could call for rounds more often.
        let least = batch.start + every.div_ceil(2).max(MARK_WAITS);
        let mut before: Option<HashSet<&str>> = None;
        for at in batch.clone() {
            let cue = cue(at);
            if self.is_skipped(at, &cue) {
                continue;
            }
            let present: HashSet<&str> = cue.present.iter().map(String::as_str).collect();
            if at >= least && before.is_some_and(|before| before != present) {
                return batch.start..at;
            }
            if at + 1 >= least && cue.mark == Some(Mark::Rest) {
                return batch.start..at + 1;
            }
            before = Some(present);
        }
        batch
    }

    fn is_skipped(&self, at: usize, cue: &Cue) -> bool {
        cue.skipped || self.branch.messages.get(at).is_none_or(|m| m.hidden)
    }

    /// The oldest summaries, when there are enough to condense into one. Give
    /// them to [`View::ask_to_condense`].
    pub fn condense_due(&self) -> Option<Vec<&'a str>> {
        // Undone ones count too, or they would be made again at once.
        let hidden = self.replaced(|_| true);
        let mut levels: Vec<Vec<(usize, &'a str)>> = Vec::new();
        for memory in &self.memories {
            let Some(version) = memory.current() else {
                continue;
            };
            // A summary the user wrote or holds on to is theirs to keep.
            let theirs = memory.pinned || memory.locked || version.run.is_none();
            if version.kind != Kind::Summary || theirs || hidden.contains(memory.id) {
                continue;
            }
            let level = usize::from(version.level);
            if levels.len() <= level {
                levels.resize(level + 1, Vec::new());
            }
            levels[level].push((version.start, memory.id));
        }
        let mut full = levels
            .into_iter()
            .find(|level| level.len() >= KEEP_SUMMARIES)?;
        full.sort_unstable();
        full.truncate(CONDENSE);
        Some(full.into_iter().map(|(_, id)| id).collect())
    }

    /// Summaries that a condensed one stands in for, for a reader who knows
    /// that condensed one.
    pub(super) fn replaced(&self, knows: impl Fn(&Remembered<'a>) -> bool) -> HashSet<&'a str> {
        let known = self.memories.iter().filter(|memory| knows(memory));
        let mut above: Vec<&'a str> = known.map(|memory| memory.id).collect();
        let mut replaced = HashSet::new();
        // Down through ones that are no longer shown themselves.
        while let Some(memory) = above.pop() {
            for part in self.parts.get(memory).copied().unwrap_or_default() {
                if replaced.insert(part.as_str()) {
                    above.push(part);
                }
            }
        }
        replaced
    }

    pub fn find(&self, memory: &str) -> Option<&Remembered<'a>> {
        self.memories.iter().find(|known| known.id == memory)
    }
}
