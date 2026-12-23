//! Works out what is true now, for one reader.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use inn_protocol::{
    Kept, LEDGER_LIMITS, LedgerChange, LedgerLine, LedgerNotes, LedgerNumber, LedgerRuns,
    LedgerValue, Private, Stamp, StoryPart, StoryProblem, Worn,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::answer::Noted;
use super::{Ledger, LedgerMessage, goes_on_from};
use crate::memory::text::{one_line, words};
use crate::private_debug;

/// Through whose eyes a page is seen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum LedgerReader {
    /// A character or the persona.
    Character(Uuid),
    /// Knows everything. Also for the user's own screen.
    Narrator,
}

/// What a reader knows of someone.
#[derive(Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct LedgerPage {
    /// Doing first, then where they are heading, then clothing, then the others by name, and the feeling last.
    pub lines: Vec<PageLine>,
    /// The position of the last message at which the reader saw them. For the
    /// narrator, the last at which they were there.
    pub last_seen: Option<usize>,
    /// Where and when that was, as far as the reader knows.
    pub place: Option<Stamp>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct PageLine {
    pub line: LedgerLine,
    /// A number reads "30 of 50" here.
    pub now: String,
    pub number: Option<LedgerNumber>,
    /// The position of the message that it comes from.
    pub at: usize,
    pub secret: bool,
    pub by_hand: bool,
    pub locked: bool,
    /// The two were apart since then, so it may have changed.
    pub last_seen: bool,
    /// Whether the AI wrote it since the user last looked.
    pub fresh: Option<LedgerFresh>,
    /// What it said when the user last looked, for one that is changed.
    pub was: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum LedgerFresh {
    New,
    Changed,
}

private_debug!(LedgerPage, PageLine);

/// A line, whatever the case of its name. The order is that of the page.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(super) enum Key {
    Doing,
    Heading,
    /// Stands for every piece.
    Clothing,
    Piece(String),
    Other(String),
    Feeling,
}

impl From<&LedgerLine> for Key {
    fn from(line: &LedgerLine) -> Self {
        let name = |name: &Private<String>| {
            let plain = words(name.expose());
            if plain.is_empty() {
                name.expose().to_lowercase()
            } else {
                plain
            }
        };
        match line {
            LedgerLine::Doing => Self::Doing,
            LedgerLine::Heading => Self::Heading,
            LedgerLine::Clothing => Self::Clothing,
            LedgerLine::Piece(piece) => Self::Piece(name(piece)),
            LedgerLine::Other(other) => Self::Other(name(other)),
            LedgerLine::Feeling => Self::Feeling,
        }
    }
}

impl Key {
    /// Whether a rule about `self` also goes for `other`.
    pub fn covers(&self, other: &Self) -> bool {
        self == other || *self == Self::Clothing && matches!(other, Self::Piece(_))
    }
}

/// What a line says, with the sums done.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Now<'a> {
    Words(&'a str),
    Number(LedgerNumber),
}

impl fmt::Display for Now<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Words(words) => f.write_str(words),
            Self::Number(LedgerNumber { now, most }) => write!(f, "{now} of {most}"),
        }
    }
}

impl From<Now<'_>> for LedgerValue {
    fn from(now: Now) -> Self {
        match now {
            Now::Words(words) => words.into(),
            Now::Number(number) => Self::Number(number),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Entry<'a> {
    /// The position of the message that it comes from.
    pub at: usize,
    pub change: &'a LedgerChange,
    pub now: Now<'a>,
    /// It holds since before the first message.
    pub from_start: bool,
}

impl Entry<'_> {
    /// Whoever is there when somebody is can see it, unless it is secret.
    pub fn is_seen_on_meeting(&self) -> bool {
        self.from_start || self.number().is_some()
    }

    pub fn number(&self) -> Option<LedgerNumber> {
        match self.now {
            Now::Number(number) => Some(number),
            Now::Words(_) => None,
        }
    }
}

/// The lines that one reader knows of one character.
#[derive(Clone, Default)]
pub(super) struct Known<'a>(BTreeMap<Key, Entry<'a>>);

/// The lines of one character that are secret, or were when they ended.
#[derive(Clone, Default)]
pub(super) struct Secrets(BTreeSet<Key>);

impl Secrets {
    /// Whether this change is secret. Call it for each one in order.
    ///
    /// The name of a piece or of any other line can be the secret, so such a line
    /// stays secret until the user writes it openly. The names "Doing" and
    /// "Heading to" tell nothing, so there each value counts for itself.
    pub fn next(&mut self, change: &LedgerChange) -> bool {
        let key = Key::from(&change.line);
        let opens = change.by_hand && change.now.is_some() && !change.is_secret();
        let stays = matches!(key, Key::Piece(_) | Key::Other(_)) && self.has(&key) && !opens;
        let is_secret = change.is_secret() || stays;
        // When the AI ends an open line in secret, its name is known already. An end
        // by the user can be all that is left of a secret line.
        if is_secret && (change.now.is_some() || change.by_hand) {
            self.0.insert(key);
        } else if !is_secret {
            self.0.remove(&key);
        }
        is_secret
    }

    pub fn has(&self, key: &Key) -> bool {
        self.0.contains(key)
    }
}

/// Whether this reader learns of a change in this message.
pub(super) fn learns(
    reader: LedgerReader,
    message: &LedgerMessage,
    whose: Uuid,
    is_secret: bool,
) -> bool {
    match reader {
        LedgerReader::Narrator => true,
        LedgerReader::Character(id) => id == whose || !is_secret && message.was_there(id),
    }
}

impl<'a> Known<'a> {
    pub fn apply(&mut self, at: usize, change: &'a LedgerChange) {
        let key = Key::from(&change.line);
        let now = match &change.now {
            Some(LedgerValue::Words(words)) => Now::Words(words.expose()),
            Some(LedgerValue::Number(number)) => Now::Number(*number),
            Some(LedgerValue::Step(step)) => {
                // Whoever does not know the number learns nothing from the step.
                let Some(LedgerNumber { now, most }) = self.get(&key).and_then(Entry::number)
                else {
                    return;
                };
                let now = now.saturating_add_signed(step.by).min(most);
                Now::Number(LedgerNumber { now, most })
            }
            None => return self.end(&key),
        };
        let from_start = false;
        self.0.insert(
            key,
            Entry {
                at,
                change,
                now,
                from_start,
            },
        );
    }

    /// What `whose` brought into the story. `at` is the first message that they
    /// were there for.
    fn start(&mut self, at: usize, change: &'a LedgerChange) {
        self.apply(at, change);
        if let Some(entry) = self.0.get_mut(&Key::from(&change.line)) {
            entry.from_start = true;
        }
    }

    /// Whoever meets somebody sees what they brought along.
    fn meet(&mut self, at: usize, truth: &Known<'a>, secrets: &Secrets) {
        for (key, entry) in &truth.0 {
            if entry.from_start && !secrets.has(key) && !self.0.contains_key(key) {
                self.0.insert(key.clone(), Entry { at, ..*entry });
            }
        }
    }

    /// An open number is seen by whoever is there, as a wound is. So nobody goes on
    /// counting from a number that changed while they were away.
    fn see_numbers(&mut self, at: usize, truth: &Known<'a>, secrets: &Secrets) {
        for (key, entry) in &truth.0 {
            if entry.number().is_some() && !secrets.has(key) {
                self.0.insert(key.clone(), Entry { at, ..*entry });
            }
        }
    }

    pub fn end(&mut self, key: &Key) {
        self.0.retain(|known, _| !key.covers(known));
    }

    pub fn get(&self, key: &Key) -> Option<&Entry<'a>> {
        self.0.get(key)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&Key, &Entry<'a>)> {
        self.0.iter()
    }

    /// Whether anything stands on the page that a rule about `key` is for.
    pub fn has(&self, key: &Key) -> bool {
        self.0.keys().any(|known| key.covers(known))
    }

    /// Whether one more line would be too many.
    pub fn is_full_for(&self, key: &Key) -> bool {
        if self.0.contains_key(key) {
            return false;
        }
        let pieces = self.0.keys().filter(|k| matches!(k, Key::Piece(_)));
        let pieces = pieces.count();
        let is_piece = matches!(key, Key::Piece(_));
        if is_piece && pieces > 0 {
            return pieces >= LEDGER_LIMITS.pieces as usize;
        }
        // "Doing" is always there, even when nothing is known.
        let others = self.0.keys().filter(|k| **k != Key::Doing).count() - pieces;
        let lines = 1 + others + usize::from(pieces > 0);
        *key != Key::Doing && lines >= LEDGER_LIMITS.lines as usize
    }
}

impl LedgerMessage {
    /// Changes that still count.
    pub(super) fn changes(&self) -> impl Iterator<Item = &LedgerChange> {
        let changes = self.notes.changes.iter();
        changes.filter(|change| self.counts(change))
    }

    /// Whether this change of the message still counts.
    pub(super) fn counts(&self, change: &LedgerChange) -> bool {
        let is_read = self.notes.read == Some(self.revision);
        self.is_story() && (is_read || change.by_hand)
    }
}

/// What somebody learned of where another is heading.
pub(crate) struct HeadingNote<'a> {
    /// The position of the message that says so.
    pub at: usize,
    pub whose: Uuid,
    /// None if it ended.
    pub to: Option<&'a str>,
}

impl Ledger {
    pub(crate) fn messages(&self) -> &[LedgerMessage] {
        &self.messages
    }

    /// All that this reader has learned of who is heading where, oldest first.
    /// Empty while the Ledger is off.
    pub(crate) fn headings(&self, reader: LedgerReader) -> Vec<HeadingNote<'_>> {
        let mut notes: Vec<HeadingNote> = Vec::new();
        if self.settings.runs == LedgerRuns::Off {
            return notes;
        }
        for (at, message) in self.messages.iter().enumerate() {
            for change in self.taken_at(at) {
                notes.retain(|note| {
                    change.line != LedgerLine::Heading || note.whose != change.whose
                });
            }
            let headings = message.changes();
            let headings = headings.filter(|change| change.line == LedgerLine::Heading);
            for change in headings.filter(|one| !self.is_removed(one.whose, &Key::Heading)) {
                let whose = change.whose;
                let is_secret = change.is_secret();
                if learns(reader, message, whose, is_secret) {
                    let to = match &change.now {
                        Some(LedgerValue::Words(words)) => Some(words.expose().as_str()),
                        _ => None,
                    };
                    notes.push(HeadingNote { at, whose, to });
                } else if change.by_hand && is_secret {
                    // The user takes it from everyone who had read it.
                    notes.retain(|note| note.whose != whose);
                }
            }
        }
        notes
    }

    fn taken_at(&self, at: usize) -> impl Iterator<Item = &LedgerChange> {
        let taken = self.taken.iter().filter(move |(place, _)| *place == at);
        taken.map(|(_, change)| change)
    }

    /// What each reader knows of `whose` before the message at `end`, without the
    /// lines that the user removed.
    pub(super) fn known(
        &self,
        whose: Uuid,
        readers: &[LedgerReader],
        end: usize,
    ) -> (Vec<Known<'_>>, Secrets) {
        let (mut views, secrets) = self.known_ever(whose, readers, end);
        for view in &mut views {
            view.0.retain(|key, _| !self.is_removed(whose, key));
        }
        (views, secrets)
    }

    /// The same with the lines that the user removed.
    pub(super) fn known_ever(
        &self,
        whose: Uuid,
        readers: &[LedgerReader],
        end: usize,
    ) -> (Vec<Known<'_>>, Secrets) {
        let mut views = vec![Known::default(); readers.len()];
        let mut secrets = Secrets::default();
        let mut truth = Known::default();
        let were_there = |message: &LedgerMessage| message.is_story() && message.was_there(whose);
        let first = self.messages.iter().position(were_there).unwrap_or(0);
        for change in self.settings.starts.iter().filter(|one| one.whose == whose) {
            secrets.next(change);
            truth.start(first, change);
            for (reader, view) in readers.iter().zip(&mut views) {
                let knows = match reader {
                    LedgerReader::Narrator => true,
                    LedgerReader::Character(id) => *id == whose,
                };
                if knows {
                    view.start(first, change);
                }
            }
        }
        for (at, message) in self.messages[..end].iter().enumerate() {
            for change in self.taken_at(at).filter(|change| change.whose == whose) {
                secrets.next(change);
                let key = Key::from(&change.line);
                truth.end(&key);
                views.iter_mut().for_each(|view| view.end(&key));
            }
            let meets = |reader: &LedgerReader| {
                let there = matches!(reader, LedgerReader::Character(id) if message.was_there(*id));
                there && were_there(message)
            };
            for (reader, view) in readers.iter().zip(&mut views) {
                if meets(reader) {
                    view.meet(at, &truth, &secrets);
                }
            }
            for change in message.changes().filter(|change| change.whose == whose) {
                let is_secret = secrets.next(change);
                truth.apply(at, change);
                for (reader, view) in readers.iter().zip(&mut views) {
                    if learns(*reader, message, whose, is_secret) {
                        view.apply(at, change);
                    } else if change.by_hand && is_secret {
                        // The user takes it from everyone who had seen it.
                        view.end(&Key::from(&change.line));
                    }
                }
            }
            for (reader, view) in readers.iter().zip(&mut views) {
                if meets(reader) {
                    view.see_numbers(at, &truth, &secrets);
                }
            }
        }
        (views, secrets)
    }

    /// All that is true of `whose` now.
    pub(super) fn now(&self, whose: Uuid) -> Known<'_> {
        let narrator = [LedgerReader::Narrator];
        let (mut views, _) = self.known(whose, &narrator, self.messages.len());
        views.pop().unwrap_or_default()
    }

    fn is_kept(&self, whose: Uuid, key: &Key, how: Kept) -> bool {
        let kept = self.settings.kept.iter();
        let mut kept = kept.filter(|kept| kept.whose == whose && kept.how == how);
        kept.any(|kept| Key::from(&kept.line).covers(key))
    }

    pub(super) fn is_removed(&self, whose: Uuid, key: &Key) -> bool {
        self.is_kept(whose, key, Kept::Removed)
    }

    pub(super) fn is_locked(&self, whose: Uuid, key: &Key) -> bool {
        self.is_kept(whose, key, Kept::Locked)
    }

    /// The page of `whose` as `reader` knows it.
    pub fn page(&self, whose: Uuid, reader: LedgerReader) -> LedgerPage {
        let sees = |message: &LedgerMessage| {
            message.was_there(whose)
                && match reader {
                    LedgerReader::Narrator => true,
                    LedgerReader::Character(id) => message.was_there(id),
                }
        };
        let story = || {
            let messages = self.messages.iter().enumerate();
            messages.filter(|(_, message)| message.is_story())
        };
        let last_seen = story().rev().find(|(_, m)| sees(m)).map(|(at, _)| at);
        // From here on the reader has not lost sight of them.
        let together = story().rev().take_while(|(_, m)| sees(m)).last();
        let together = together.map_or(self.messages.len(), |(at, _)| at);
        let before = |at: &usize| goes_on_from(&self.messages, *at);
        let mut scene = std::iter::successors(last_seen, before);
        let place = scene.find_map(|at| {
            let message = &self.messages[at];
            let reads = match reader {
                LedgerReader::Narrator => true,
                LedgerReader::Character(id) => message.was_there(id),
            };
            message.stamp.as_ref().filter(|_| reads)
        });
        let own = match reader {
            LedgerReader::Narrator => true,
            LedgerReader::Character(id) => id == whose,
        };
        let (known, secrets) = self.known(whose, &[reader], self.messages.len());
        let known = known.iter().flat_map(Known::iter);
        // None if that message is not on this branch.
        let looked = self.settings.seen.and_then(|seen| {
            let at = self.messages.iter().position(|m| m.id == seen)?;
            self.known(whose, &[reader], at + 1).0.pop()
        });
        let fresh = |key: &Key, entry: &Entry| {
            // The user knows what they wrote.
            let looked = looked.as_ref().filter(|_| !entry.change.by_hand)?;
            match looked.get(key) {
                None => Some((LedgerFresh::New, None)),
                Some(old) if old.now == entry.now => None,
                Some(old) => Some((LedgerFresh::Changed, Some(old.now.to_string()))),
            }
        };
        let lines = known.map(|(key, entry)| PageLine {
            line: entry.change.line.clone(),
            now: entry.now.to_string(),
            number: entry.number(),
            at: entry.at,
            secret: own && secrets.has(key),
            by_hand: entry.change.by_hand,
            locked: self.is_locked(whose, key),
            last_seen: !own && entry.at < together,
            fresh: fresh(key, entry).map(|(fresh, _)| fresh),
            was: fresh(key, entry).and_then(|(_, was)| was),
        });
        LedgerPage {
            lines: lines.collect(),
            last_seen,
            place: place.cloned(),
        }
    }

    /// The user puts an outfit on somebody. What else they wear comes off, but
    /// not what is secret, since nobody sees it. Store the notes it returns in the
    /// messages they name.
    pub fn wear(&mut self, whose: Uuid, outfit: &[Worn]) -> Result<Vec<Noted>, StoryProblem> {
        let narrator = [LedgerReader::Narrator];
        let (views, secrets) = self.known(whose, &narrator, self.messages.len());
        let wanted: BTreeSet<Key> = outfit
            .iter()
            .map(|worn| Key::from(&LedgerLine::Piece(worn.name.clone())))
            .collect();
        let known = views.iter().flat_map(Known::iter);
        let off: Vec<LedgerLine> = known
            .filter(|(key, _)| matches!(key, Key::Piece(_)))
            .filter(|(key, _)| !secrets.has(key) && !wanted.contains(key))
            .map(|(_, entry)| entry.change.line.clone())
            .collect();
        let off = off.into_iter().map(|line| (line, None));
        let on = outfit.iter().map(|worn| {
            let state = LedgerValue::Words(worn.state.clone());
            (LedgerLine::Piece(worn.name.clone()), Some(state))
        });
        // All of it or nothing.
        let before = self.messages.clone();
        let mut noted: Vec<Noted> = Vec::new();
        for (line, now) in off.chain(on) {
            match self.write(whose, &line, now, None) {
                Ok(written) => {
                    noted.retain(|old| written.iter().all(|new| new.message != old.message));
                    noted.extend(written);
                }
                Err(problem) => {
                    self.messages = before;
                    return Err(problem);
                }
            }
        }
        Ok(noted)
    }

    /// The user writes, corrects or ends a line. Store the notes it returns in
    /// the messages they name. Empty if there is no message to hold it.
    ///
    /// It goes to the newest message that the character was there for. Those who
    /// were there too know of it.
    ///
    /// Without `secret` the line stays as secret as it is, also one that ended and
    /// has the same name. If it is true, everyone else loses what they knew of the
    /// line, and it stays so when the newest message is written again. If it is
    /// false, a secret line is opened to them, so pass it only when the user says
    /// so.
    ///
    /// A removed line stays off the page until the app takes it out of the
    /// settings.
    pub fn write(
        &mut self,
        whose: Uuid,
        line: &LedgerLine,
        now: Option<LedgerValue>,
        secret: Option<bool>,
    ) -> Result<Vec<Noted>, StoryProblem> {
        let clean = |text: &str| Private::new(one_line(text, usize::MAX));
        let line = match line {
            LedgerLine::Piece(name) => LedgerLine::Piece(clean(name.expose())),
            LedgerLine::Other(name) => LedgerLine::Other(clean(name.expose())),
            other => other.clone(),
        };
        let key = Key::from(&line);
        let now = now.map(|now| match now {
            LedgerValue::Words(words) => LedgerValue::Words(clean(words.expose())),
            number => number,
        });
        let narrator = [LedgerReader::Narrator];
        let (views, secrets) = self.known(whose, &narrator, self.messages.len());
        let everything = views.into_iter().next().unwrap_or_default();
        let secret = secret.unwrap_or_else(|| secrets.has(&key));
        if now.is_some() && everything.is_full_for(&key) {
            let most = match key {
                Key::Piece(_) if everything.has(&Key::Clothing) => LEDGER_LIMITS.pieces,
                _ => LEDGER_LIMITS.lines,
            };
            let part = StoryPart::Ledger;
            return Err(StoryProblem::TooMany { part, most });
        }
        let find = |fits: &dyn Fn(&LedgerMessage) -> bool| {
            let story = |message: &LedgerMessage| message.is_story() && fits(message);
            self.messages.iter().rposition(story)
        };
        // Those at any other message did not see them.
        let there = find(&|message| message.was_there(whose));
        let secret = secret || there.is_none() || line == LedgerLine::Feeling;
        let Some(at) = there.or_else(|| find(&|_| true)) else {
            return Ok(Vec::new());
        };
        let change = LedgerChange {
            whose,
            line,
            now,
            secret,
            by_hand: true,
        };
        let mut changes = Vec::new();
        // A line becomes secret where it was written, not only in the newest message,
        // which the user may have written again. Others can still hold an older
        // value even if the AI made it secret since.
        let old = everything.get(&key).filter(|old| {
            let is_done = old.change.by_hand && old.change.is_secret() || key == Key::Feeling;
            secret && change.now.is_some() && !is_done
        });
        if let Some(old) = old.filter(|old| old.at != at) {
            changes.push((
                old.at,
                LedgerChange {
                    whose,
                    line: old.change.line.clone(),
                    // The sum, because a step counts from what is no longer seen.
                    now: Some(old.now.into()),
                    secret,
                    by_hand: true,
                },
            ));
        }
        if changes.iter().all(|(_, old)| old.now != change.now) {
            changes.push((at, change));
        }
        let mut noted = Vec::new();
        for (at, change) in changes {
            let message = &self.messages[at];
            let mut notes: LedgerNotes = message.notes.clone();
            notes.changes.retain(|old| {
                let is_own = old.by_hand && old.whose == whose;
                !(is_own && key == Key::from(&old.line))
            });
            notes.changes.push(change);
            notes.check()?;
            noted.push((
                at,
                Noted {
                    message: message.id,
                    notes,
                },
            ));
        }
        Ok(noted
            .into_iter()
            .map(|(at, noted)| {
                self.messages[at].notes = noted.notes.clone();
                noted
            })
            .collect())
    }
}
