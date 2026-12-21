//! What is remembered on one branch, and what still has to be read.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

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
    pub(super) messages: &'a [MessageRef],
    pub(super) sources: &'a [usize],
    pub(super) level: u8,
    pub(super) parts: &'a [String],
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

private_debug!(Branch<'_>, Version<'_>, Remembered<'_>, View<'_>);

impl<'a> Version<'a> {
    /// Ids of the messages it came from.
    pub fn sources(&self) -> impl Iterator<Item = &'a str> {
        let messages = self.messages;
        let sources = self.sources.iter();
        sources.filter_map(|at| Some(messages.get(*at)?.id.as_str()))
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
    /// a fresh reading, or another device read the same messages. Only what the
    /// user touched is kept.
    Stale,
}

pub struct View<'a> {
    pub memories: Vec<Remembered<'a>>,
    pub(super) branch: &'a Branch<'a>,
    /// Runs that belong here, oldest first, and whether they count in full.
    pub(super) runs: Vec<(&'a str, bool)>,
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
        place_condensed(&self.runs, &mut placed);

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
                    level: 0,
                    parts: &[],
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
                if *state == State::Stale && !note.is_some_and(|note| note.keeps(&run.id)) {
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
                    level: run.level,
                    parts: &run.parts,
                    start: start + change.sources.first().copied().unwrap_or(0),
                    end: *end,
                });
            }
        }
        View {
            memories,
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

/// Adds the runs that condensed summaries, if everything they were made from
/// counts here.
fn place_condensed<'a>(runs: &'a [Run], placed: &mut Vec<Placed<'a>>) {
    let mut spans: HashMap<&str, (usize, usize)> = placed
        .iter()
        .filter(|p| p.state == State::Whole)
        .map(|p| (p.run.id.as_str(), (p.start, p.end)))
        .collect();
    let mut condensed: Vec<&Run> = runs.iter().filter(|run| run.level > 0).collect();
    condensed.sort_by(|a, b| (a.level, &a.id).cmp(&(b.level, &b.id)));
    let undone: HashSet<&str> = runs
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
        if run.retired || parts.any(|part| used.contains(part) || undone.contains(part)) {
            continue;
        }
        used.extend(run.parts.iter().map(String::as_str));
        let start = built_on.iter().map(|span| span.0).min().unwrap_or(0);
        let end = built_on.iter().map(|span| span.1).max().unwrap_or(0);
        spans.insert(&run.id, (start, end));
        placed.push(Placed {
            run,
            state: State::Whole,
            start,
            end,
        });
    }
}

/// Summaries of one level that may pile up before the oldest are condensed.
const KEEP_SUMMARIES: usize = 16;
/// Summaries condensed into one.
const CONDENSE: usize = 10;

impl<'a> View<'a> {
    /// The messages to read now, as places on the branch.
    ///
    /// `left_out` is how many of the oldest messages no longer fit in the
    /// prompt. Any of them that nobody has read yet would be forgotten, so they
    /// do not wait for a full round.
    pub fn due(&self, settings: &Settings, left_out: usize) -> Option<Range<usize>> {
        if !settings.on {
            return None;
        }
        let mut start = 0;
        for read in &self.read {
            if read.start > start {
                // A hole, left by an edited message or a run asked for again.
                return Some(start..read.start.min(start + settings.every.max(1)));
            }
            start = read.end;
        }
        let len = self.branch.len();
        let left_out = left_out.min(len);
        let settled = len.saturating_sub(settings.leave).max(left_out);
        let waiting = settled.saturating_sub(start);
        let every = settings.every.max(1);
        (waiting >= every || left_out > start).then(|| start..settled.min(start + every))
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
        self.memories
            .iter()
            .filter(|memory| knows(memory))
            .flat_map(|memory| memory.versions.iter().flat_map(|version| version.parts))
            .map(String::as_str)
            .collect()
    }

    pub fn find(&self, memory: &str) -> Option<&Remembered<'a>> {
        self.memories.iter().find(|known| known.id == memory)
    }
}
