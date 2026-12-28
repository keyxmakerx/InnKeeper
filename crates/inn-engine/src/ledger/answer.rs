//! Reads the AI's answer. It is untrusted: it can be cut short, misshapen, or
//! steered by something in the story.

use std::collections::{BTreeMap, HashMap};
use std::fmt;

use inn_protocol::{
    LEDGER_LIMITS, LedgerChange, LedgerLine, LedgerNotes, LedgerNumber, LedgerStep, LedgerValue,
    Private, text::is_line,
};
use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;
use uuid::Uuid;

use super::form::{Form, without_secret};
use super::page::{Key, Known, LedgerReader, Secrets, learns};
use super::request::Pending;
use super::{Ledger, LedgerPerson};
use crate::lenient::{as_bool, as_number, as_text, split_commas};
use crate::memory::json;
use crate::memory::text::{Haystack, one_line, short_name, words};
use crate::{nickname, private_debug};

/// Far more than a sensible answer holds.
const LONGEST_ANSWER: usize = 100_000;
const MOST_ITEMS: usize = 60;
/// In words. Longer ones that an AI gives are no names.
const LONGEST_LINE_NAME: usize = 3;
/// In one message. Leaves room for the changes that the user writes.
const MOST_NOTED: usize = LEDGER_LIMITS.changes as usize / 2;

/// Why an answer was not used. Nothing has changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum LedgerError {
    /// No form in it. A refusal looks like this too.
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
        let mut forms = forms(answer, &pending);
        // Some models say what changed all the same.
        let items = match forms.is_empty() {
            true => items(answer).ok_or(LedgerError::NotUsable)?,
            false => more(&forms, &pending),
        };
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

        let counts: Vec<usize> = sent.iter().flatten().copied().collect();
        let mut found = self.compare(&mut forms, &pending, &counts);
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
                .filter_map(|(at, mut change)| {
                    let key = Key::from(&change.line);
                    let is_held = self.is_locked(whose, &key) && now.has(&key);
                    if is_held || self.is_removed(whose, &key) {
                        return None;
                    }
                    if let LedgerLine::Other(name) = &change.line
                        && !self.is_users(whose, &key)
                    {
                        // A name that long is a piece of the message.
                        if words(name.expose()).split(' ').count() > LONGEST_LINE_NAME {
                            return None;
                        }
                        if is_over(name.expose(), change.now.as_ref()) {
                            change.now = None;
                        }
                    }
                    Some((at, change))
                })
                .collect();
            let mut readers = vec![LedgerReader::Narrator];
            readers.extend(there.iter().copied().map(LedgerReader::Character));
            let (mut views, mut secrets) = self.known(whose, &readers, first);
            let changes = as_steps(changes, &views[0], &secrets);
            for (at, change) in &changes {
                let message = &self.messages[*at];
                let key = Key::from(&change.line);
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
                if views[0].is_full_for(&key) {
                    continue;
                }
                let is_secret = secrets.next(change);
                let mut is_news = false;
                for (reader, view) in readers.iter().zip(&mut views) {
                    if !learns(*reader, message, whose, is_secret) {
                        continue;
                    }
                    let before = view.get(&key).map(|known| known.now);
                    view.apply(*at, change);
                    is_news |= before != view.get(&key).map(|known| known.now);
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
    /// Whether the user ever wrote this line or keeps it in some way.
    pub(super) fn is_users(&self, whose: Uuid, key: &Key) -> bool {
        let noted = self.messages.iter().flat_map(|one| &one.notes.changes);
        let by_hand = noted.filter(|change| change.by_hand);
        let mut theirs = by_hand.chain(&self.settings.starts);
        self.is_locked(whose, key)
            || theirs.any(|one| one.whose == whose && Key::from(&one.line) == *key)
    }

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
            .filter(|(key, _)| matches!(key, Key::Piece(_)))
            .filter(|(key, _)| !self.is_locked(whose, key) && !secrets.has(key))
            .map(|(key, entry)| (key, &entry.change.line))
            .collect();
        pieces.into_values().cloned().collect()
    }
}

/// Whether it says that something such as a wound is no more.
fn is_over(name: &str, now: Option<&LedgerValue>) -> bool {
    let Some(LedgerValue::Words(now)) = now else {
        return false;
    };
    // A broken arm still is one, and a broken curse is none.
    let is_magic = ["curse", "spell"]
        .iter()
        .any(|one| words(name).contains(one));
    says_over(now.expose()) || is_magic && words(now.expose()) == "broken"
}

fn says_over(now: &str) -> bool {
    const OVER: [&str; 7] = [
        "gone",
        "lifted",
        "healed",
        "fully healed",
        "recovered",
        "fully recovered",
        "as good as new",
    ];
    OVER.contains(&words(now).as_str())
}

/// Turns what was said about numbers into steps, and leaves out what cannot be one.
fn as_steps(
    changes: Vec<(usize, LedgerChange)>,
    truth: &Known,
    secrets: &Secrets,
) -> Vec<(usize, LedgerChange)> {
    let numbers = truth.iter();
    let mut numbers: BTreeMap<Key, LedgerNumber> = numbers
        .filter_map(|(key, entry)| Some((key.clone(), entry.number()?)))
        .collect();
    let steps = changes.into_iter().filter_map(|(at, mut change)| {
        let key = Key::from(&change.line);
        let Some(number) = numbers.get_mut(&key) else {
            // Only the user begins a number.
            let is_step = matches!(change.now, Some(LedgerValue::Step(_)));
            return (!is_step).then_some((at, change));
        };
        // Nor does an AI end one. What it was not shown, it cannot set.
        let by = step_to(change.now.as_ref()?, *number, !secrets.has(&key))?;
        number.now = number.now.saturating_add_signed(by).min(number.most);
        change.now = Some(LedgerValue::Step(LedgerStep { by }));
        Some((at, change))
    });
    steps.collect()
}

/// How much more or less a number becomes. An AI asked for a step can give the
/// new number instead. None if it is neither, or stays the same.
fn step_to(now: &LedgerValue, number: LedgerNumber, is_seen: bool) -> Option<i32> {
    let by = match now {
        LedgerValue::Step(step) => step.by,
        LedgerValue::Words(words) if is_seen => {
            let words = words.expose();
            let signed = words.starts_with(['+', '-', '\u{2212}']);
            // "20", "20/50" or "20 of 50".
            let digits: String = words.chars().take_while(char::is_ascii_digit).collect();
            let rest = words[digits.len()..].trim_start();
            if signed {
                signed_number(words)?
            } else if rest.is_empty() || rest.starts_with('/') || rest.starts_with("of ") {
                let now = digits.parse::<u32>().ok()?.min(number.most);
                now as i32 - number.now as i32
            } else {
                return None;
            }
        }
        _ => return None,
    };
    let most = LEDGER_LIMITS.number as i32;
    (by != 0).then_some(by.clamp(-most, most))
}

/// Such as "-10" or "+5", also with the sign that word processors write.
fn signed_number(text: &str) -> Option<i32> {
    text.trim().replace('\u{2212}', "-").parse().ok()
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
    // The request lists a piece as "Clothing, apron".
    let after = |text: &str| Some(one_line(text.trim_start().strip_prefix(',')?, usize::MAX));
    let listed = name.get(..8).filter(|start| words(start) == "clothing");
    let listed = listed.and_then(|_| after(&name[8..]));
    let name = if listed.is_some() {
        "Clothing".to_owned()
    } else {
        name
    };
    let piece = item.get("piece").and_then(as_text).or(listed);
    let by = item.get("by").and_then(as_text);
    let by = by.and_then(|by| signed_number(&by));
    if let Some(by) = by {
        // Whether there is such a number is seen later.
        let line = LedgerLine::Other(name_of(&name)?);
        let most = LEDGER_LIMITS.number as i32;
        let by = by.clamp(-most, most);
        let change = LedgerChange {
            whose,
            line,
            now: Some(LedgerValue::Step(LedgerStep { by })),
            secret: item.get("secret").and_then(as_bool).unwrap_or(false),
            by_hand: false,
        };
        return (by != 0).then(|| vec![change]);
    }
    let now = match item.get("now")? {
        Value::Null => None,
        now => Some(one_line(&as_text(now)?, usize::MAX)),
    };
    let now = now.filter(|now| {
        let ends = ["", "none", "null", "ended", "nothing"];
        !ends.contains(&words(now).as_str())
    });
    let most = LEDGER_LIMITS.value as usize;
    let is_clothing = matches!(words(&name).as_str(), "clothing" | "clothes" | "wearing");
    let now = match (&piece, now) {
        // "Carries", the piece "silver key" and "hidden in sleeve".
        (Some(piece), Some(now)) if !is_clothing && !says_over(&now) => {
            let is_named = words(&now).contains(&words(piece));
            let both = one_line(&format!("{piece}, {now}"), usize::MAX);
            Some(if is_named || !is_line(&both, 1, most) {
                now
            } else {
                both
            })
        }
        (_, now) => now,
    };
    if now.as_ref().is_some_and(|now| !is_line(now, 1, most)) {
        return None;
    }
    let secret = item.get("secret").and_then(as_bool).unwrap_or(false);
    let change = |line: LedgerLine, now: Option<String>| LedgerChange {
        whose,
        secret,
        line,
        now: now.map(|now| LedgerValue::Words(now.into())),
        by_hand: false,
    };
    let line = match words(&name).as_str() {
        "doing" => LedgerLine::Doing,
        // Small models use words of their own.
        "heading to" | "heading" | "heading for" | "going to" | "on the way to" | "destination" => {
            LedgerLine::Heading
        }
        "feeling" => LedgerLine::Feeling,
        // The page takes it from the messages.
        "place" | "location" | "where" => return None,
        "clothing" | "clothes" | "wearing" => match (piece, &now) {
            (Some(piece), _) => LedgerLine::Piece(name_of(&piece)?),
            (None, None) => LedgerLine::Clothing,
            // "a red dress, boots" without saying which piece.
            (None, Some(all)) => {
                let pieces = split_commas(all).into_iter();
                let pieces = pieces.filter_map(|piece| name_of(&piece));
                let worn = || Some("worn".to_owned());
                let pieces = pieces.map(|piece| change(LedgerLine::Piece(piece), worn()));
                return Some(pieces.collect());
            }
        },
        _ => LedgerLine::Other(name_of(&name)?),
    };
    Some(vec![change(line, now)])
}

/// The name of a line or a piece, if it fits.
pub(super) fn name_of(text: &str) -> Option<Private<String>> {
    let text = one_line(text, usize::MAX);
    let most = LEDGER_LIMITS.name as usize;
    is_line(&text, 1, most).then(|| Private::new(text))
}

/// The person with this name in the request, or with a name that only one of them has.
fn who(named: &str, pending: &Pending) -> Option<Uuid> {
    let named = words(named);
    if named.is_empty() {
        return None;
    }
    let mut own = pending.people.iter().zip(&pending.names);
    if let Some((person, _)) = own.find(|(_, name)| words(name) == named) {
        return Some(person.id);
    }
    let mut people = pending.people.iter().filter(|person| {
        let mut names = std::iter::once(&person.name).chain(&person.other_names);
        names.any(|name| words(name) == named)
    });
    if let Some(person) = people.next() {
        return people.next().is_none().then_some(person.id);
    }
    let short = |person: &&LedgerPerson| short_name(&person.name).as_ref() == Some(&named);
    let mut people = pending.people.iter().filter(short);
    if let Some(person) = people.next() {
        return people.next().is_none().then_some(person.id);
    }
    let called = |person: &&LedgerPerson| person.nicknames.iter().any(|n| words(n) == named);
    let mut people = pending.people.iter().filter(called);
    let person = people.next()?;
    people.next().is_none().then_some(person.id)
}

/// Whether a message speaks of them, also by their first name.
pub(super) fn is_named(person: &LedgerPerson, text: &str) -> bool {
    // Two who share a nickname may both be meant, so both are looked at.
    if nickname::has_one_of(text, &person.nicknames) {
        return true;
    }
    let text = Haystack::new(text);
    let mut names = std::iter::once(&person.name).chain(&person.other_names);
    names.any(|name| text.has(name) || short_name(name).is_some_and(|name| text.has(&name)))
}

/// The forms in the best JSON of the answer: the one about the most people.
fn forms(answer: &str, pending: &Pending) -> Vec<Form> {
    const FIELDS: [&str; 6] = ["doing", "heading", "wears", "carries", "hidden", "hurt"];
    if answer.len() > LONGEST_ANSWER {
        return Vec::new();
    }
    let all = json::find(answer).into_iter().map(|found| {
        let Value::Object(root) = found.value else {
            return Vec::new();
        };
        let mut forms: Vec<Form> = Vec::new();
        for (name, form) in root {
            // Where it broke off, a list can end too early.
            if found.broke_in.as_ref() == Some(&name) {
                continue;
            }
            if let (Some(whose), Value::Object(fields)) = (who(&name, pending), form)
                && FIELDS.iter().any(|field| fields.contains_key(*field))
                && forms.iter().all(|other| other.whose != whose)
            {
                forms.push(Form { whose, fields });
            }
        }
        forms
    });
    all.max_by_key(Vec::len).unwrap_or_default()
}

/// The other lines of the forms, in the shape of an entry in a list of changes.
fn more(forms: &[Form], pending: &Pending) -> Vec<Map<String, Value>> {
    let all = forms.iter().filter_map(|form| {
        let own = pending.people.iter().zip(&pending.names);
        let mut own = own.filter(|(person, _)| person.id == form.whose);
        let name = own.next()?.1;
        Some(form.more()?.into_iter().map(move |(line, now)| {
            let entry = [("who", name.as_str().into()), ("line", line.into())];
            let (now, secret) = match now {
                Value::String(now) => {
                    let (now, secret) = without_secret(&now);
                    (now.into(), secret)
                }
                now => (now, false),
            };
            let entry = entry
                .into_iter()
                .chain([("now", now), ("secret", secret.into())]);
            entry.map(|(key, value)| (key.to_owned(), value)).collect()
        }))
    });
    all.flatten().collect()
}
