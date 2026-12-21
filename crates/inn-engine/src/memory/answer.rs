//! Reads the AI's answer into the book. An answer is untrusted: it can be cut
//! short, misshapen, or steered by something in the story.

use std::collections::{HashMap, HashSet};
use std::fmt;

use serde::Serialize;
use serde_json::{Map, Value};

use super::book::{Book, Change, Kind, Knowers, Run, Wording};
use super::json;
use super::request::{Condense, Pending, PieceRef};
use super::text::{one_line, short_name, title_key, words};
use crate::lenient::{as_number, as_text, split_commas};

/// Far more than a sensible answer holds.
const LONGEST_ANSWER: usize = 200_000;
const LONGEST_TITLE: usize = 120;
const LONGEST_FACT: usize = 1_200;
const LONGEST_SUMMARY: usize = 4_000;
const MOST_WORDS: usize = 12;

/// Why an answer was not used. The book is unchanged, so the same messages can
/// be asked about again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AnswerError {
    /// No JSON in it, or none that fits. A refusal looks like this too.
    NotUsable,
    /// It stops halfway.
    CutShort,
    /// It does not say what happened.
    NoSummary,
    /// This request was answered before.
    AlreadyRead,
    /// What it condensed was changed or deleted in the meantime.
    Outdated,
}

impl fmt::Display for AnswerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NotUsable => "the answer holds no memories",
            Self::CutShort => "the answer is cut short",
            Self::NoSummary => "the answer holds no summary",
            Self::AlreadyRead => "already read",
            Self::Outdated => "the memories changed in the meantime",
        })
    }
}

impl std::error::Error for AnswerError {}

/// What an answer did. Store the run's record, and nothing else changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Outcome {
    pub run: String,
    pub added: usize,
    pub updated: usize,
    /// Changes to locked memories, kept on the run for the user to accept.
    pub held: usize,
    /// Items that made no sense, repeated something known, or were about a
    /// memory the user has deleted.
    pub skipped: usize,
}

struct Answer {
    scenes: Vec<Map<String, Value>>,
    memories: Vec<Map<String, Value>>,
    complete: bool,
}

impl Book {
    /// Stores an answer. `new_id` makes a fresh record id for each new memory.
    pub fn read_answer(
        &mut self,
        pending: &Pending,
        answer: &str,
        pieces: &[PieceRef],
        mut new_id: impl FnMut() -> String,
    ) -> Result<Outcome, AnswerError> {
        if self.runs.iter().any(|run| run.id == pending.run) {
            return Err(AnswerError::AlreadyRead);
        }
        let mut run = Run {
            messages: pending.messages.clone(),
            ..Run::empty(pending.run.clone())
        };
        let mut outcome = Outcome {
            run: run.id.clone(),
            ..Outcome::default()
        };
        if let Some(condense) = &pending.condense {
            self.check_unchanged(condense)?;
            let answer = parse(answer).ok_or(AnswerError::NotUsable)?;
            if !answer.complete {
                return Err(AnswerError::CutShort);
            }
            let texts: Vec<String> = answer.scenes.iter().filter_map(text_of).collect();
            if texts.is_empty() {
                return Err(AnswerError::NoSummary);
            }
            let text = one_line(&texts.join(" "), LONGEST_SUMMARY);
            run.changes.push(summary(
                new_id(),
                text,
                condense.known_by.clone(),
                Vec::new(),
            ));
            run.level = condense.level;
            run.parts = condense.parts.clone();
            run.built_on = condense.built_on.clone();
            outcome.added = 1;
            self.runs.push(run);
            return Ok(outcome);
        }

        if pending.present.iter().any(Option::is_some) {
            let answer = parse(answer).ok_or(AnswerError::NotUsable)?;
            for scene in &answer.scenes {
                let Some(text) = text_of(scene) else {
                    outcome.skipped += 1;
                    continue;
                };
                let sources = pending.scene_sources(scene);
                let known_by = Knowers::Only(pending.saw_all(&sources));
                let text = one_line(&text, LONGEST_SUMMARY);
                run.changes.push(summary(new_id(), text, known_by, sources));
                outcome.added += 1;
            }
            if !pending.last_try {
                if !answer.complete {
                    return Err(AnswerError::CutShort);
                }
                if run.changes.is_empty() {
                    return Err(AnswerError::NoSummary);
                }
            }
            let known = self.known(pending);
            let mut reader = Reader {
                book: self,
                pending,
                pieces,
                known,
                run: &mut run,
                outcome: &mut outcome,
            };
            for item in &answer.memories {
                if reader.read(item, &mut new_id).is_none() {
                    reader.outcome.skipped += 1;
                }
            }
            if run.changes.is_empty() && run.held.is_empty() {
                return Err(AnswerError::NotUsable);
            }
        }
        self.runs.push(run);
        Ok(outcome)
    }

    fn check_unchanged(&self, condense: &Condense) -> Result<(), AnswerError> {
        let same = condense.parts.iter().all(|part| {
            let locked = self.note(part).is_some_and(|note| note.locked);
            !locked
                && self.changes().any(|(run, change)| {
                    change.memory == *part && !change.undone && condense.built_on.contains(&run.id)
                })
        });
        same.then_some(()).ok_or(AnswerError::Outdated)
    }

    /// The newest wording of each memory on the branch the request was about,
    /// which may not be the one on screen any more. Only listed ones matter.
    fn known(&self, pending: &Pending) -> HashMap<String, (Kind, Wording)> {
        let mut known = HashMap::new();
        let listed: HashSet<&str> = pending.listed.iter().map(String::as_str).collect();
        let listed = |memory: &str| listed.contains(memory);
        for note in self.notes.iter().filter(|note| listed(&note.memory)) {
            if let Some(written) = &note.written {
                known.insert(note.memory.as_str(), (written.0, &written.1));
            }
        }
        let runs: HashMap<&str, &Run> = self.runs.iter().map(|r| (r.id.as_str(), r)).collect();
        for (id, whole) in &pending.runs {
            let Some(run) = runs.get(id.as_str()) else {
                continue;
            };
            for change in (run.changes.iter()).filter(|c| !c.undone && listed(&c.memory)) {
                let note = self.note(&change.memory);
                if !whole && !note.is_some_and(|note| note.keeps(id)) {
                    continue;
                }
                let edit = note.and_then(|n| n.edits.iter().find(|edit| edit.run == run.id));
                let wording = edit.map_or(&change.wording, |edit| &edit.wording);
                known.insert(change.memory.as_str(), (change.kind, wording));
            }
        }
        // Copied only now, because each has many older wordings.
        let known = known.into_iter();
        known
            .map(|(id, (kind, wording))| (id.to_owned(), (kind, wording.clone())))
            .collect()
    }
}

fn summary(memory: String, text: String, known_by: Knowers, sources: Vec<usize>) -> Change {
    Change {
        memory,
        kind: Kind::Summary,
        wording: Wording {
            title: String::new(),
            text,
            about: Vec::new(),
            pieces: Vec::new(),
            keywords: Vec::new(),
            known_by,
        },
        sources,
        undone: false,
    }
}

impl Pending {
    /// The numbers given, as places in this batch. All of it if none make sense.
    fn sources(&self, numbers: Vec<usize>) -> Vec<usize> {
        let is_sent = |at: &usize| self.present.get(*at).is_some_and(Option::is_some);
        let mut sources: Vec<usize> = numbers
            .into_iter()
            .filter_map(|number| number.checked_sub(1))
            .filter(is_sent)
            .collect();
        sources.sort_unstable();
        sources.dedup();
        if sources.is_empty() {
            sources = (0..self.present.len()).filter(is_sent).collect();
        }
        sources
    }

    fn scene_sources(&self, scene: &Map<String, Value>) -> Vec<usize> {
        let one = |key| scene.get(key).and_then(numbers_in);
        let from = one("from").and_then(|n| n.first().copied());
        let to = one("to").and_then(|n| n.last().copied());
        self.sources(match (from, to) {
            (Some(from), Some(to)) => (from..=to.min(self.present.len())).collect(),
            _ => one("messages").unwrap_or_default(),
        })
    }

    /// Those who were there for all of these messages.
    fn saw_all(&self, sources: &[usize]) -> Vec<String> {
        let mut seen = sources.iter().filter_map(|at| self.present[*at].as_ref());
        let mut ids = seen.next().cloned().unwrap_or_default();
        for present in seen {
            ids.retain(|id| present.contains(id));
        }
        ids
    }

    fn was_there(&self, id: &str) -> bool {
        let mut present = self.present.iter().flatten();
        present.any(|ids| ids.iter().any(|known| known == id))
    }
}

struct Reader<'a> {
    book: &'a Book,
    pending: &'a Pending,
    pieces: &'a [PieceRef],
    known: HashMap<String, (Kind, Wording)>,
    run: &'a mut Run,
    outcome: &'a mut Outcome,
}

impl Reader<'_> {
    /// `None` if the item is of no use.
    fn read(
        &mut self,
        item: &Map<String, Value>,
        new_id: &mut impl FnMut() -> String,
    ) -> Option<()> {
        let text = one_line(&text_of(item)?, LONGEST_FACT);
        let title = item.get("title").or_else(|| item.get("name"));
        let title = title.and_then(as_text).unwrap_or_default();
        let title = one_line(&title, LONGEST_TITLE);

        let named = item.get("ref").or_else(|| item.get("id"));
        let named = named.and_then(as_text).and_then(|name| self.listed(&name));
        if named.is_some_and(|id| !self.known.contains_key(id)) {
            // Deleted or undone while the AI was answering.
            return None;
        }
        // A title that belongs to another memory outranks a mixed up ref.
        let target = self.titled(&title).or(named).map(str::to_owned);
        let before = target.as_ref().and_then(|id| self.known.get(id)).cloned();

        let sources = item.get("messages").and_then(numbers_in);
        let sources = self.pending.sources(sources.unwrap_or_default());
        let old = before.as_ref().map(|(_, wording)| wording);
        let mut known_by = self.known_by(item.get("known_by"), &sources);
        if let Some(old) = old
            && words(&old.text) == words(&text)
        {
            known_by = match (&old.known_by, known_by) {
                (Knowers::Only(old), Knowers::Only(new))
                    if new.iter().any(|id| !old.contains(id)) =>
                {
                    let mut ids = old.clone();
                    ids.extend(new.into_iter().filter(|id| !old.contains(id)));
                    Knowers::Only(ids)
                }
                _ => return None,
            };
        }

        let about = name_list(item.get("about"));
        let title = match (&before, title.is_empty()) {
            (Some((_, old)), true) => old.title.clone(),
            (None, true) => text.split(' ').take(6).collect::<Vec<_>>().join(" "),
            _ => title,
        };
        let mut pieces: Vec<String> = Vec::new();
        for name in about.iter().chain([&title]) {
            pieces.extend(self.piece(name).filter(|id| !pieces.contains(id)));
        }
        let kind = item.get("kind").and_then(as_text).and_then(|k| kind_of(&k));
        let change = Change {
            memory: String::new(),
            kind: kind
                .or(before.as_ref().map(|(kind, _)| *kind))
                .unwrap_or(Kind::Event),
            wording: Wording {
                title,
                text,
                about,
                pieces,
                keywords: name_list(item.get("keywords")),
                known_by,
            },
            sources,
            undone: false,
        };
        self.store(target, change, new_id)
    }

    fn store(
        &mut self,
        target: Option<String>,
        mut change: Change,
        new_id: &mut impl FnMut() -> String,
    ) -> Option<()> {
        // The same thing twice in one answer: add to it rather than replace it,
        // unless different people know it.
        let key = title_key(&change.wording.title);
        let twice = |other: &&mut Change| match &target {
            Some(id) => other.memory == *id,
            None => other.kind != Kind::Summary && title_key(&other.wording.title) == key,
        };
        let mut so_far = self.run.changes.iter_mut().chain(&mut self.run.held);
        let twice = so_far.find(twice);
        let mut target = target;
        if let Some(other) = twice {
            if other.wording.known_by == change.wording.known_by {
                if words(&other.wording.text).contains(&words(&change.wording.text)) {
                    return None;
                }
                let joined = format!("{} {}", other.wording.text, change.wording.text);
                other.wording.text = one_line(&joined, 2 * LONGEST_FACT);
                other.sources.extend(change.sources);
                other.sources.sort_unstable();
                other.sources.dedup();
                return Some(());
            }
            target = None;
        }

        let Some(id) = target else {
            change.memory = new_id();
            self.run.changes.push(change);
            self.outcome.added += 1;
            return Some(());
        };
        change.memory = id;
        if (self.book.note(&change.memory)).is_some_and(|note| note.locked) {
            self.run.held.push(change);
            self.outcome.held += 1;
        } else {
            self.run.changes.push(change);
            self.outcome.updated += 1;
        }
        Some(())
    }

    /// The memory behind a ref such as "m3" or "[m3]".
    fn listed(&self, name: &str) -> Option<&str> {
        let number = name.trim_matches(|c: char| !c.is_ascii_digit());
        let at = number.parse::<usize>().ok()?.checked_sub(1)?;
        self.pending.listed.get(at).map(String::as_str)
    }

    /// A listed memory with this title. One that was not listed is left alone:
    /// the AI did not see it, so its text cannot replace it.
    fn titled(&self, title: &str) -> Option<&str> {
        let key = title_key(title);
        if key.is_empty() {
            return None;
        }
        self.pending
            .listed
            .iter()
            .find(|id| {
                let known = self.known.get(*id);
                known.is_some_and(|(_, wording)| title_key(&wording.title) == key)
            })
            .map(String::as_str)
    }

    fn known_by(&self, given: Option<&Value>, sources: &[usize]) -> Knowers {
        let mut ids: Vec<String> = Vec::new();
        for name in name_list(given) {
            let found = match words(&name).as_str() {
                "everyone" | "everybody" | "all" | "all present" | "everyone present" => {
                    self.pending.saw_all(sources)
                }
                // Someone who was never there cannot have learned it, whatever
                // the AI says, even if they knew how things were before.
                _ => (self.piece(&name).into_iter())
                    .filter(|id| self.pending.was_there(id))
                    .collect(),
            };
            for id in found {
                if !ids.contains(&id) {
                    ids.push(id);
                }
            }
        }
        if ids.is_empty() {
            ids = self.pending.saw_all(sources);
        }
        ids.sort_unstable();
        Knowers::Only(ids)
    }

    /// The one piece with this name. Between two, the one who was there.
    fn piece(&self, name: &str) -> Option<String> {
        let name = words(name);
        if name.is_empty() {
            return None;
        }
        let full = |piece: &&PieceRef| {
            words(&piece.name) == name || piece.other_names.iter().any(|o| words(o) == name)
        };
        let short = |piece: &&PieceRef| short_name(&piece.name).as_ref() == Some(&name);
        let mut found: Vec<_> = self.pieces.iter().filter(full).collect();
        if found.is_empty() {
            found = self.pieces.iter().filter(short).collect();
        }
        if found.len() > 1 {
            found.retain(|piece| self.pending.was_there(&piece.id));
        }
        match found.as_slice() {
            [one] => Some(one.id.clone()),
            _ => None,
        }
    }
}

/// The best JSON in the answer: the one with the most items, and the last of
/// equals, because a model that thinks aloud corrects itself.
fn parse(answer: &str) -> Option<Answer> {
    let end = answer.char_indices().map(|(at, _)| at);
    let end = end.take_while(|at| *at < LONGEST_ANSWER).last()?;
    let last = answer[end..].chars().next().map_or(0, char::len_utf8);
    let cut = end + last < answer.len();
    let answer = &answer[..end + last];
    // Thinking may hold drafts.
    let answer = answer
        .rfind("</think>")
        .map_or(answer, |at| &answer[at + "</think>".len()..]);
    json::find(answer)
        .into_iter()
        .filter_map(|found| {
            let complete = found.complete && !cut;
            let mut answer = Answer {
                scenes: Vec::new(),
                memories: Vec::new(),
                complete,
            };
            match unwrap(found.value) {
                Value::Object(mut root) => {
                    answer.scenes = objects(root.remove("scenes").or(root.remove("summary")));
                    answer.memories = objects(root.remove("memories"));
                }
                // Only the inner list.
                list => {
                    let items = objects(Some(list));
                    let is_scene = |item: &Map<String, Value>| item.contains_key("from");
                    (answer.scenes, answer.memories) = items.into_iter().partition(is_scene);
                }
            }
            (!answer.scenes.is_empty() || !answer.memories.is_empty()).then_some(answer)
        })
        .max_by_key(|answer| answer.scenes.len() + answer.memories.len())
}

/// The object inside, for an answer such as {"result": {"scenes": ...}}.
fn unwrap(value: Value) -> Value {
    let fits = |value: &Value| value.get("scenes").or(value.get("memories")).is_some();
    match value {
        Value::Object(root) if !root.contains_key("scenes") && !root.contains_key("memories") => {
            let inner = root.values().find(|value| fits(value)).cloned();
            inner.unwrap_or(Value::Object(root))
        }
        other => other,
    }
}

fn objects(value: Option<Value>) -> Vec<Map<String, Value>> {
    let as_object = |value| match value {
        Value::Object(item) => Some(item),
        Value::String(text) => Some(Map::from_iter([("text".to_owned(), text.into())])),
        _ => None,
    };
    match value {
        Some(Value::Array(items)) => items.into_iter().filter_map(as_object).collect(),
        Some(one) => as_object(one).into_iter().collect(),
        None => Vec::new(),
    }
}

fn text_of(item: &Map<String, Value>) -> Option<String> {
    let text = ["text", "summary", "content"]
        .iter()
        .find_map(|key| item.get(*key)?.as_str())?;
    // Left over from the example in the request.
    (!words(text).is_empty()).then(|| text.to_owned())
}

fn name_list(value: Option<&Value>) -> Vec<String> {
    let names = match value {
        Some(Value::Array(items)) => items.iter().filter_map(as_text).collect(),
        Some(Value::String(text)) => split_commas(text),
        _ => Vec::new(),
    };
    let names = names.iter().map(|name| one_line(name, LONGEST_TITLE));
    let names = names.filter(|name| !words(name).is_empty());
    names.take(MOST_WORDS).collect()
}

/// Message numbers, as 3, "3", [3, 4], "3-5" or "3, 5".
fn numbers_in(value: &Value) -> Option<Vec<usize>> {
    const HIGHEST: usize = 10_000;
    let numbers = match value {
        Value::Array(items) => items.iter().filter_map(numbers_in).flatten().collect(),
        Value::String(text) => text
            .split(',')
            .filter_map(|part| {
                let mut ends = part
                    .split(|c: char| !c.is_ascii_digit())
                    .filter_map(|n| n.parse::<usize>().ok());
                let from = ends.next()?;
                let to = ends.next().unwrap_or(from).min(HIGHEST);
                Some(from..=to)
            })
            .flatten()
            .collect(),
        other => as_number(other)
            .filter(|n| (1.0..HIGHEST as f64).contains(n))
            .map(|n| vec![n as usize])
            .unwrap_or_default(),
    };
    Some(numbers).filter(|numbers: &Vec<usize>| !numbers.is_empty())
}

fn kind_of(name: &str) -> Option<Kind> {
    Some(match words(name).as_str() {
        "person" | "people" | "character" => Kind::Person,
        "relationship" | "relation" => Kind::Relationship,
        "place" | "location" => Kind::Place,
        "item" | "object" | "thing" => Kind::Item,
        "event" => Kind::Event,
        _ => return None,
    })
}
