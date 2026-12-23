//! What is remembered on one branch, and what still has to be read.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use inn_protocol::{MemoryMark, Stamp};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::book::{Book, Kind, MessageRef, Note, Run, Wording};
use super::choose::Viewer;
use super::request::Limits;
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
    pub edited: bool,
    pub undone: bool,
    /// It adds to the older wordings instead of replacing them.
    pub apart: bool,
    /// It was made from an older wording that no longer counts, because a message
    /// was edited or the change undone. So it may be out of date. Having its run
    /// read again settles that.
    pub doubtful: bool,
    /// It was made from an older wording that came from a message which is hidden
    /// or deleted now. So nobody is told it and no AI is shown it, until its run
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
                    wording: note.known(wording),
                    run: None,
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
                    wording: note.map_or(Cow::Borrowed(&change.wording), |note| {
                        note.wording(&run.id, &change.wording)
                    }),
                    run: Some(&run.id),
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
                    claimed: &change.claimed,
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
        }
    }
}

impl Book {
    /// Whether the wording from `run`, or one before it that it was made from,
    /// came from a message that is hidden or deleted now.
    fn comes_from_hidden(&self, memory: &str, run: Option<&str>, branch: &Branch) -> bool {
        let mut next = run;
        // More steps than runs would be a circle, from a damaged record.
        for _ in 0..=self.runs.len() {
            let Some(run) = next.and_then(|id| self.run(id)) else {
                return false;
            };
            let Some(change) = run.changes.iter().find(|c| c.memory == memory) else {
                return false;
            };
            let messages = change.sources.iter().filter_map(|at| run.messages.get(*at));
            let mut places = messages.filter_map(|m| branch.at.get(m.id.as_str()));
            if places.any(|at| branch.messages[*at].hidden) {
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

/// Messages between two rounds, at the least, when a mark brings one forward.
const MARK_WAITS: usize = 10;

/// Summaries of one level that may pile up before the oldest are condensed.
const KEEP_SUMMARIES: usize = 16;
/// Summaries condensed into one.
const CONDENSE: usize = 10;
/// The newest ones that a character keeps as they are, at the least.
const KEEP_THEIRS: usize = 3;
/// Tokens beside the text of a summary: its place in the story and its time.
const AROUND: usize = 20;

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
        let mut start = settings.begin;
        for read in self.read.iter().filter(|read| read.end > settings.begin) {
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
                let calls = cue.mark.is_some_and(|mark| mark != MemoryMark::Rest);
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
            if at + 1 >= least && cue.mark == Some(MemoryMark::Rest) {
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

    /// The summaries this reader is told that may be condensed, by level.
    fn to_condense(&self, viewer: Viewer) -> BTreeMap<u8, Vec<(usize, &'a str)>> {
        // Undone ones count too, or they would be made again at once.
        let hidden = self.hidden(viewer, true);
        let mut levels: BTreeMap<u8, Vec<(usize, &'a str)>> = BTreeMap::new();
        for memory in &self.memories {
            let Some(version) = memory.current() else {
                continue;
            };
            // A summary the user wrote or holds on to is theirs to keep.
            let theirs = memory.pinned || memory.locked || version.run.is_none();
            let is_told = !hidden.contains(memory.id) && viewer.knows(version);
            if version.kind == Kind::Summary && !theirs && is_told {
                let level = levels.entry(version.level).or_default();
                level.push((version.start, memory.id));
            }
        }
        levels
    }

    /// Summaries this reader is not told because another one stands in for them.
    ///
    /// Those of the whole story come first. One that was made for a character
    /// who missed part of it is told only where it overlaps with none of them,
    /// and never to the narrator, who has the whole story. `undone` counts the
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
        let mut covered = HashSet::new();
        for (memory, _) in condensed {
            let below = self.below(memory.id);
            let scenes = below.iter().filter(|id| !self.parts.contains_key(**id));
            let scenes: Vec<&str> = scenes.copied().collect();
            let is_side = self.sides.contains(memory.id);
            let overlaps = scenes.iter().any(|scene| covered.contains(scene));
            if hidden.contains(memory.id)
                || is_side && (overlaps || matches!(viewer, Viewer::Narrator))
            {
                hidden.insert(memory.id);
                continue;
            }
            covered.extend(scenes);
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
