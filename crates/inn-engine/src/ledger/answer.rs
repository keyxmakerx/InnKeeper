//! Reads the AI's answer. It is untrusted: it can be cut short, misshapen, or
//! steered by something in the story.

use std::collections::{BTreeMap, HashMap};
use std::fmt;

use inn_protocol::{LEDGER_LIMITS, LedgerChange, LedgerLine, LedgerNotes, Private, text::is_line};
use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;
use uuid::Uuid;

use super::Ledger;
use super::page::{Key, Known, LedgerReader, Secrets, learns};
use super::request::Pending;
use crate::lenient::{as_bool, as_number, as_text, split_commas};
use crate::memory::json;
use crate::memory::text::{one_line, words};
use crate::private_debug;

/// Far more than a sensible answer holds.
const LONGEST_ANSWER: usize = 100_000;
const MOST_ITEMS: usize = 60;
/// In one message. Leaves room for the changes that the user writes.
const MOST_NOTED: usize = LEDGER_LIMITS.changes as usize / 2;

/// Why an answer was not used. Nothing has changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum LedgerError {
    /// No list of changes in it. A refusal looks like this too.
    NotUsable,
    /// Every message it is about was edited or left the branch, or no request is
    /// out.
    Outdated,
}

impl fmt::Display for LedgerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NotUsable => "the answer holds no changes",
            Self::Outdated => "the messages changed in the meantime",
        })
    }
}

impl std::error::Error for LedgerError {}

/// Store these notes in this message, in place of those it has.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Noted {
    pub message: Uuid,
    pub notes: LedgerNotes,
}

private_debug!(Noted);

impl Ledger {
    /// Reads the answer to the request that is out. The result names every
    /// message that was read, also those in which nothing changed. Store them all.
    pub fn answer(&mut self, answer: &str) -> Result<Vec<Noted>, LedgerError> {
        let pending = self.waiting.take().ok_or(LedgerError::Outdated)?;
        let items = items(answer).ok_or(LedgerError::NotUsable)?;
        let places: HashMap<Uuid, usize> = self
            .messages
            .iter()
            .enumerate()
            .map(|(at, message)| (message.id, at))
            .collect();
        // Where each message is now, unless it was edited, hidden or taken back, or
        // others count as having been there.
        let sent: Vec<Option<usize>> = pending
            .messages
            .iter()
            .map(|(id, revision)| {
                let at = *places.get(id)?;
                let message = &self.messages[at];
                let is_same = message.revision == *revision
                    && message.witnesses().as_ref() == Some(&pending.there);
                (is_same && message.is_story()).then_some(at)
            })
            .collect();
        let first = sent.iter().flatten().min().copied();
        let first = first.ok_or(LedgerError::Outdated)?;

        let mut found: Vec<(usize, LedgerChange)> = Vec::new();
        for item in items.iter().take(MOST_ITEMS) {
            let number = item.get("message").and_then(as_number);
            let number = number.map_or(sent.len(), |number| number as usize);
            // A change in an edited message may no longer be so.
            let at = number.checked_sub(1).and_then(|n| sent.get(n).copied());
            let Some(at) = at.flatten() else {
                continue;
            };
            let changes = read(item, &pending).unwrap_or_default();
            let there = changes
                .into_iter()
                .filter(|change| self.messages[at].was_there(change.whose));
            found.extend(there.map(|change| (at, change)));
        }
        found.sort_by_key(|(at, _)| *at);

        let mut found = self.useful(found, first, &pending.there);
        Ok(sent
            .into_iter()
            .flatten()
            .map(|at| {
                let message = &mut self.messages[at];
                // The user's own come after, because the last one counts.
                let mut changes = found.remove(&at).unwrap_or_default();
                changes.truncate(MOST_NOTED);
                let by_hand = message.notes.changes.drain(..).filter(|c| c.by_hand);
                changes.extend(by_hand);
                message.notes = LedgerNotes {
                    read: Some(message.revision),
                    changes,
                };
                Noted {
                    message: message.id,
                    notes: message.notes.clone(),
                }
            })
            .collect())
    }

    /// Leaves out what may not change, what would be too much, and what
    /// everybody there knows already.
    fn useful(
        &self,
        found: Vec<(usize, LedgerChange)>,
        first: usize,
        there: &[Uuid],
    ) -> HashMap<usize, Vec<LedgerChange>> {
        let mut by_person: HashMap<Uuid, Vec<(usize, LedgerChange)>> = HashMap::new();
        for (at, change) in found {
            by_person
                .entry(change.whose)
                .or_default()
                .push((at, change));
        }
        let mut useful: HashMap<usize, Vec<LedgerChange>> = HashMap::new();
        for (whose, changes) in by_person {
            let now = self.now(whose);
            let changes: Vec<_> = changes
                .into_iter()
                .filter(|(_, change)| {
                    let key = Key::from(&change.line);
                    let is_held = self.is_locked(whose, &key) && now.has(&key);
                    !is_held && !self.is_removed(whose, &key)
                })
                .collect();
            let mut readers = vec![LedgerReader::Narrator];
            readers.extend(there.iter().copied().map(LedgerReader::Character));
            let (mut views, mut secrets) = self.known(whose, &readers, first);
            for (at, change) in &changes {
                let message = &self.messages[*at];
                if change.now.is_none() {
                    for line in self.ended(whose, &change.line, &views, &secrets) {
                        let mut change = LedgerChange {
                            line,
                            ..change.clone()
                        };
                        let key = Key::from(&change.line);
                        change.secret = secrets.next(&change);
                        let mut is_news = false;
                        for (reader, view) in readers.iter().zip(&mut views) {
                            if learns(*reader, message, whose, change.secret) {
                                is_news |= view.has(&key);
                                view.end(&key);
                            }
                        }
                        if is_news {
                            useful.entry(*at).or_default().push(change);
                        }
                    }
                    continue;
                }
                let key = Key::from(&change.line);
                if views[0].is_full_for(&key) {
                    continue;
                }
                let is_secret = secrets.next(change);
                let mut is_news = false;
                for (reader, view) in readers.iter().zip(&mut views) {
                    if !learns(*reader, message, whose, is_secret) {
                        continue;
                    }
                    let known = view.get(&key);
                    is_news |= known.is_none_or(|known| known.now != change.now);
                    view.apply(*at, change);
                }
                if is_news {
                    useful.entry(*at).or_default().push(LedgerChange {
                        secret: is_secret,
                        ..change.clone()
                    });
                }
            }
        }
        useful
    }
}

impl Ledger {
    /// The lines that an AI ends with this one. The end of all clothing is the end
    /// of each piece, except those that are locked or that it cannot know of.
    fn ended(
        &self,
        whose: Uuid,
        line: &LedgerLine,
        views: &[Known],
        secrets: &Secrets,
    ) -> Vec<LedgerLine> {
        if *line != LedgerLine::Clothing {
            return vec![line.clone()];
        }
        let known = views.iter().flat_map(Known::iter);
        let pieces: BTreeMap<&Key, &LedgerLine> = known
            .filter(|(key, ..)| matches!(key, Key::Piece(_)))
            .filter(|(key, ..)| !self.is_locked(whose, key) && !secrets.has(key))
            .map(|(key, _, change)| (key, &change.line))
            .collect();
        pieces.into_values().cloned().collect()
    }
}

/// The items of the first list of changes. None if there is no such list.
fn items(answer: &str) -> Option<Vec<Map<String, Value>>> {
    let objects = |list: Vec<Value>| {
        let objects = list.into_iter().filter_map(|item| match item {
            Value::Object(item) => Some(item),
            _ => None,
        });
        objects.collect::<Vec<_>>()
    };
    if answer.len() > LONGEST_ANSWER {
        return None;
    }
    json::find(answer).into_iter().find_map(|found| {
        let is_whole = found.complete;
        let items = match found.value {
            Value::Object(mut answer) => match answer.remove("changes")? {
                Value::Array(list) => objects(list),
                _ => return None,
            },
            // Some models leave out the object around the list.
            Value::Array(list) => {
                let items = objects(list);
                items
                    .iter()
                    .any(|item| item.contains_key("who"))
                    .then_some(items)?
            }
            _ => return None,
        };
        // One that stops halfway still counts for what it holds.
        (is_whole || !items.is_empty()).then_some(items)
    })
}

/// None if the item makes no sense or does not fit.
fn read(item: &Map<String, Value>, pending: &Pending) -> Option<Vec<LedgerChange>> {
    let whose = who(&as_text(item.get("who")?)?, pending)?;
    let name = one_line(&as_text(item.get("line")?)?, usize::MAX);
    let piece = item.get("piece").and_then(as_text);
    let now = match item.get("now")? {
        Value::Null => None,
        now => Some(one_line(&as_text(now)?, usize::MAX)),
    };
    let now = now.filter(|now| {
        let ends = ["", "none", "null", "ended", "nothing"];
        !ends.contains(&words(now).as_str())
    });
    let named = |text: &str| {
        let text = one_line(text, usize::MAX);
        let most = LEDGER_LIMITS.name as usize;
        is_line(&text, 1, most).then(|| Private::new(text))
    };
    let most = LEDGER_LIMITS.value as usize;
    if now.as_ref().is_some_and(|now| !is_line(now, 1, most)) {
        return None;
    }
    let secret = item.get("secret").and_then(as_bool).unwrap_or(false);
    let change = |line: LedgerLine, now: Option<String>| LedgerChange {
        whose,
        secret,
        line,
        now: now.map(Private::new),
        by_hand: false,
    };
    let line = match words(&name).as_str() {
        "doing" => LedgerLine::Doing,
        "feeling" => LedgerLine::Feeling,
        // The page takes it from the messages.
        "place" | "location" | "where" => return None,
        "clothing" | "clothes" | "wearing" => match (piece, &now) {
            (Some(piece), _) => LedgerLine::Piece(named(&piece)?),
            (None, None) => LedgerLine::Clothing,
            // "a red dress, boots" without saying which piece.
            (None, Some(all)) => {
                let pieces = split_commas(all).into_iter();
                let pieces = pieces.filter_map(|piece| named(&piece));
                let worn = || Some("worn".to_owned());
                let pieces = pieces.map(|piece| change(LedgerLine::Piece(piece), worn()));
                return Some(pieces.collect());
            }
        },
        _ => LedgerLine::Other(named(&name)?),
    };
    Some(vec![change(line, now)])
}

/// The person behind a code or a name that only one of them has.
fn who(named: &str, pending: &Pending) -> Option<Uuid> {
    let named = words(named);
    let number = named
        .strip_prefix('p')
        .and_then(|n| n.parse::<usize>().ok());
    if let Some(number) = number {
        return Some(pending.people.get(number.checked_sub(1)?)?.id);
    }
    let mut people = pending.people.iter().filter(|person| {
        let names = std::iter::once(&person.name).chain(&person.other_names);
        !named.is_empty() && names.into_iter().any(|name| words(name) == named)
    });
    let person = people.next()?;
    people.next().is_none().then_some(person.id)
}
