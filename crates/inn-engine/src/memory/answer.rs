//! Reads the AI's answer into the book. An answer is untrusted: it can be cut
//! short, misshapen, or steered by something in the story.

use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt;

use inn_protocol::Stamp;
use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;

use super::book::{Book, Change, Kind, Knowers, MessageRef, Run, Touched, Wording};
use super::json;
use super::question::{self, Answered, Subject};
use super::recall::terms;
use super::refusal::is_refusal;
use super::repeat::says_nothing_new;
use super::request::{Condense, Pending, PieceRef, ends, fingerprint, told_apart};
use super::text::{Haystack, is_unspaced, one_line, short_name, title_key, words};
use crate::lenient::{as_number, as_text, split_commas};

/// Far more than a sensible answer holds.
const LONGEST_ANSWER: usize = 200_000;
const LONGEST_TITLE: usize = 120;
const LONGEST_FACT: usize = 1_200;
const LONGEST_SUMMARY: usize = 4_000;
const MOST_WORDS: usize = 12;
const MOST_ITEMS: usize = 200;
/// How much a text may say of messages that somebody missed before it is kept
/// from them: in all, and out of one such message. A word counts `WORD`. In a
/// language without spaces a pair of letters counts half as much.
///
/// Set by 940 saved pairs of a text and someone who may know it, all from good
/// answers: about 1 in 85 is kept back without need. Of 218 sentences added from
/// a scene that somebody had missed, 198 were noticed.
const WORD: usize = 2;
const MOST_MISSED: usize = 2 * WORD;
const MOST_MISSED_OF_ONE: usize = WORD;

/// Why an answer was not used. The book is unchanged, so the same messages can
/// be asked about again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "AnswerError", export_to = "../engine/types/")]
pub enum AnswerError {
    /// No JSON in it, or none that fits. A refusal looks like this too.
    NotUsable,
    /// It stops halfway.
    CutShort,
    /// It does not say what happened.
    NoSummary,
    /// It says nothing about many of the messages.
    LeavesOut,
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
            Self::LeavesOut => "the answer leaves out many of the messages",
            Self::AlreadyRead => "already read",
            Self::Outdated => "the memories changed in the meantime",
        })
    }
}

impl std::error::Error for AnswerError {}

/// What an answer did. Store the run's record, and nothing else changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, rename = "MemoryOutcome", export_to = "../engine/types/")]
pub struct Outcome {
    pub run: String,
    pub added: usize,
    pub updated: usize,
    /// Changes to locked memories, kept on the run for the user to accept.
    pub held: usize,
    /// Items that made no sense, repeated something known, were about a memory
    /// the user has deleted, or came after far too many others.
    pub skipped: usize,
    /// Characters the AI says know something, although they were not there. They
    /// are not told. The user can change that with [`Book::tell`].
    pub claimed: usize,
    /// To the questions that rode along, as far as it says something about them.
    pub answers: Vec<Answered>,
}

struct Answer {
    scenes: Vec<Map<String, Value>>,
    memories: Vec<Map<String, Value>>,
    /// To the questions, if it came as far as that.
    answers: Option<Value>,
    complete: bool,
    /// It broke off in the answers to the questions, after the memories.
    lost_answers: bool,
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
        let pieces = &told_apart(pieces);
        let mut run = Run {
            messages: pending.messages.clone(),
            passed: pending.passed.clone(),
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
            let texts = answer.scenes.iter().filter_map(text_of);
            let texts: Vec<String> = texts.filter(|text| !refuses(text, pieces)).collect();
            if texts.is_empty() {
                return Err(AnswerError::NoSummary);
            }
            let text = one_line(&texts.join(" "), LONGEST_SUMMARY);
            run.changes.push(summary(
                new_id(),
                text,
                condense.known_by.clone(),
                Vec::new(),
                condense.stamps.clone(),
            ));
            run.level = condense.level;
            run.side = condense.side;
            run.parts = condense.parts.clone();
            run.built_on = condense.built_on.clone();
            outcome.added = 1;
            self.add_run(run);
            return Ok(outcome);
        }

        if pending.present.iter().any(Option::is_some) {
            let mut answer = parse(answer).ok_or(AnswerError::NotUsable)?;
            let items = |answer: &Answer| answer.scenes.len() + answer.memories.len();
            let all = items(&answer);
            for list in [&mut answer.scenes, &mut answer.memories] {
                list.truncate(MOST_ITEMS);
                list.retain(|item| !text_of(item).is_some_and(|text| refuses(&text, pieces)));
            }
            // Messages at the end that it does not mention stay unread.
            let end = pending.read_to(&answer)?;
            // What comes from those is written down when they are read. Its numbers would
            // mean nothing here, and so it would count as known to everybody.
            let is_read = |places: Option<Vec<usize>>| {
                let mut places = places.into_iter().flatten();
                places.all(|at| at < end)
            };
            let scenes = &mut answer.scenes;
            scenes.retain(|scene| is_read(pending.named_by_scene(scene)));
            let memories = &mut answer.memories;
            memories.retain(|item| is_read(pending.cited(item.get("messages"))));
            outcome.skipped = all - items(&answer);
            // One that names no messages can be about those too.
            let saw_everything = pending.saw_all(&pending.all_sent());
            let pending = &pending.up_to(end);
            run.messages.clone_from(&pending.messages);
            run.passed.clone_from(&pending.passed);
            let known = self.known(pending);
            let common = pending.common_ground(&known, pieces);
            for scene in &answer.scenes {
                let Some(text) = text_of(scene) else {
                    outcome.skipped += 1;
                    continue;
                };
                let sources = pending.scene_sources(scene);
                let text = one_line(&text, LONGEST_SUMMARY);
                let mut known_by = pending.saw_all(&sources);
                let strays = pending.strays(&terms([text.as_str()]), &common, &sources);
                known_by.retain(|id| !pending.gives_away(&strays, id));
                let known_by = Knowers::Only(known_by);
                let stamps = pending.stamps_at(&sources);
                run.changes
                    .push(summary(new_id(), text, known_by, sources, stamps));
                outcome.added += 1;
            }
            if !pending.last_try {
                let has_all = !pending.asked.is_empty() && answer.lost_answers;
                if !answer.complete && !has_all {
                    return Err(AnswerError::CutShort);
                }
                if run.changes.is_empty() {
                    return Err(AnswerError::NoSummary);
                }
            }
            let mut unseen: Vec<(String, &str)> = known
                .iter()
                .filter(|(id, _)| !pending.listed.iter().any(|listed| listed == *id))
                .map(|(id, (_, wording))| (title_key(&wording.title), *id))
                .filter(|(title, _)| !title.is_empty())
                .collect();
            // Of two with one title, always the same one.
            unseen.sort_unstable();
            unseen.dedup_by(|a, b| a.0 == b.0);
            let unseen = unseen.into_iter().collect();
            let mut reader = Reader {
                book: self,
                pending,
                pieces,
                common,
                saw_everything,
                known,
                unseen,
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
            for change in run.changes.iter_mut().chain(&mut run.held) {
                let (follows, forgotten, all_read) = self.wishes(pending, change);
                if !all_read {
                    ask_who_knows(change);
                }
                if let Knowers::Only(ids) = &mut change.wording.known_by {
                    ids.retain(|id| !forgotten.contains(id));
                }
                change.claimed.retain(|id| !forgotten.contains(id));
                change.forgotten = forgotten;
                change.follows = follows;
            }
            let claims = run.changes.iter().chain(&run.held);
            outcome.claimed = claims.map(|change| change.claimed.len()).sum();
            if let Some(answers) = &answer.answers {
                outcome.answers = pending.read_answers(answers, &run);
            }
        }
        self.add_run(run);
        Ok(outcome)
    }

    /// Those whom the user took off this memory in an earlier reading of the same
    /// messages. The memory has a new id then. It is the one with the same title,
    /// or else any that came from one of its messages: rather too many than one.
    ///
    /// First are the ids of these memories. One that another of them follows
    /// already has no say any more. Last is false if a record that may name more people
    /// cannot be read. Such a memory keeps its say, for when it can.
    fn wishes(&self, pending: &Pending, change: &Change) -> (Vec<String>, Vec<String>, bool) {
        let own = pending.messages.iter().enumerate();
        let own = own.filter(|(at, _)| !pending.passed.contains(at));
        let ids: HashSet<&str> = own.map(|(_, m)| m.id.as_str()).collect();
        let sources = change
            .sources
            .iter()
            .filter_map(|at| pending.messages.get(*at));
        let sources: HashSet<&str> = sources.map(|m| m.id.as_str()).collect();
        let is_summary = change.kind == Kind::Summary;
        let key = title_key(&change.wording.title);
        let mut titled = Vec::new();
        let mut near = Vec::new();
        for run in self.runs.iter().filter(|run| !run.outcome) {
            let has = |m: &MessageRef| ids.contains(m.id.as_str());
            // Most runs fall out with the first look.
            let is_same_round = run.messages.iter().any(has) && run.own().any(has);
            for old in &run.changes {
                if old.memory == change.memory {
                    titled.push(old);
                } else if is_same_round && is_summary == (old.kind == Kind::Summary) {
                    let mut from = old.sources.iter().filter_map(|at| run.messages.get(*at));
                    if !key.is_empty() && title_key(&old.wording.title) == key {
                        titled.push(old);
                    } else if from.any(|m| sources.contains(m.id.as_str())) {
                        near.push(old);
                    }
                }
            }
        }
        let before = if titled.is_empty() { near } else { titled };
        let past: HashSet<&String> = before.iter().flat_map(|old| &old.follows).collect();
        let newest = before.iter().filter(|old| !past.contains(&old.memory));
        let is_unread = newest.clone().any(|old| self.is_unread(&old.memory));
        let orphaned = self.orphaned();
        let all_read = orphaned.is_some() && !is_unread;
        let wishes = newest.flat_map(|old| {
            let noted = self.note(&old.memory).map(|note| &note.forgotten);
            old.forgotten.iter().chain(noted.into_iter().flatten())
        });
        let wishes: BTreeSet<&String> = wishes.chain(orphaned.into_iter().flatten()).collect();
        let follows = before.iter().map(|old| &old.memory);
        let follows = follows.filter(|id| **id != change.memory && !self.is_unread(id));
        let follows: BTreeSet<&String> = follows.collect();
        let owned = |ids: BTreeSet<&String>| ids.into_iter().cloned().collect();
        (owned(follows), owned(wishes), all_read)
    }

    /// Lets a batch go that no model would read, so that the ones after it are
    /// read. Its run can be read again later. Only after the last try, and never
    /// because a service could not be reached.
    /// `by` is what [`Run::looked_by`] keeps.
    pub fn skip(&mut self, pending: &Pending, by: &str) -> Touched {
        if !pending.last_try || self.runs.iter().any(|run| run.id == pending.run) {
            return Touched::default();
        }
        self.add_run(Run {
            messages: pending.messages.clone(),
            passed: pending.passed.clone(),
            skipped: true,
            looked_by: Some(by.to_owned()),
            ..Run::empty(pending.run.clone())
        });
        Touched::one(&pending.run)
    }

    fn check_unchanged(&self, condense: &Condense) -> Result<(), AnswerError> {
        let same = condense
            .parts
            .iter()
            .zip(&condense.fingerprints)
            .all(|(part, seen)| {
                !self.is_locked(part)
                    && self.changes().any(|(run, change)| {
                        change.memory == *part
                            && !change.undone
                            && condense.built_on.contains(&run.id)
                            && fingerprint(&self.wording(&run.id, change)) == *seen
                    })
            });
        same.then_some(()).ok_or(AnswerError::Outdated)
    }

    /// The run that worded a memory last, before the messages of this request.
    fn last_run_with(&self, memory: &str, pending: &Pending) -> Option<String> {
        let keeps = |id: &str| self.note(memory).is_some_and(|note| note.keeps(id));
        let runs = pending.runs[..pending.earlier].iter().rev();
        let mut runs = runs.filter(|(id, whole)| *whole || keeps(id));
        let found = runs.find(|(id, _)| {
            let changes = self.run(id).into_iter().flat_map(|run| &run.changes);
            changes.into_iter().any(|c| c.memory == memory && !c.undone)
        });
        found.map(|(id, _)| id.clone())
    }

    /// The newest wording of each fact on the branch the request was about, which
    /// may not be the one on screen any more.
    fn known(&self, pending: &Pending) -> HashMap<&str, (Kind, Cow<'_, Wording>)> {
        let mut known = HashMap::new();
        for note in &self.notes {
            if let Some((kind, wording)) = &note.written {
                known.insert(note.memory.as_str(), (*kind, note.known(wording)));
            }
        }
        let runs: HashMap<&str, &Run> = self.runs.iter().map(|r| (r.id.as_str(), r)).collect();
        for (id, whole) in &pending.runs {
            let Some(run) = runs.get(id.as_str()) else {
                continue;
            };
            for change in &run.changes {
                let kept = *whole || self.note(&change.memory).is_some_and(|note| note.keeps(id));
                if kept && !change.undone && change.kind != Kind::Summary {
                    let wording = self.wording(id, change);
                    known.insert(change.memory.as_str(), (change.kind, wording));
                }
            }
        }
        known
    }
}

/// Nobody is told it until the user says that they know it. The page asks that about
/// everybody who was there.
fn ask_who_knows(change: &mut Change) {
    let known_by = Knowers::Only(Vec::new());
    if let Knowers::Only(ids) = std::mem::replace(&mut change.wording.known_by, known_by) {
        change.claimed.extend(ids);
    }
    change.claimed.sort_unstable();
    change.claimed.dedup();
}

fn summary(
    memory: String,
    text: String,
    known_by: Knowers,
    sources: Vec<usize>,
    stamps: Vec<Stamp>,
) -> Change {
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
        apart: false,
        undone: false,
        replaces: None,
        claimed: Vec::new(),
        forgotten: Vec::new(),
        follows: Vec::new(),
        stamps,
        lasting: false,
    }
}

impl Pending {
    fn is_sent(&self, at: usize) -> bool {
        self.present.get(at).is_some_and(Option::is_some)
    }

    /// The messages an item names, as places in this batch. `None` if it names
    /// none that make sense.
    fn cited(&self, value: Option<&Value>) -> Option<Vec<usize>> {
        let mut numbers = BTreeSet::new();
        numbers_in(value?, self.present.len(), &mut numbers);
        let places = numbers.into_iter().map(|number| number - 1);
        let places: Vec<usize> = places.filter(|at| self.is_sent(*at)).collect();
        (!places.is_empty()).then_some(places)
    }

    fn read_answers(&self, answers: &Value, run: &Run) -> Vec<Answered> {
        let cited = |value: &Value| {
            let places = self.cited(Some(value)).unwrap_or_default().into_iter();
            let ids = places.filter_map(|at| Some(self.messages.get(at)?.id.clone()));
            ids.collect()
        };
        let mut read = question::read(&self.asked, answers, cited);
        // What it said of two memories no longer holds if it changed one of them too.
        let changed = |id: &String| run.changes.iter().any(|change| change.memory == *id);
        read.retain(|answered| {
            !self.asked.iter().any(|asked| {
                asked.id == answered.id
                    && matches!(&asked.about, Subject::SameMemory(one, other)
                        if changed(one) || changed(other))
            })
        });
        read
    }

    fn all_sent(&self) -> Vec<usize> {
        let places = 0..self.present.len();
        places.filter(|at| self.is_sent(*at)).collect()
    }

    /// The same request for the first messages only.
    fn up_to(&self, end: usize) -> Self {
        let mut short = self.clone();
        short.messages.truncate(end);
        short.passed.retain(|at| *at < end);
        short.present.truncate(end);
        short.speakers.truncate(end);
        short.stamps.truncate(end);
        // `said` stays whole: a text can also hold something from after the end.
        short
    }

    /// How many of the messages the answer covers, from the first one on.
    fn read_to(&self, answer: &Answer) -> Result<usize, AnswerError> {
        let len = self.messages.len();
        let mut covered = BTreeSet::new();
        for scene in answer
            .scenes
            .iter()
            .filter(|scene| text_of(scene).is_some())
        {
            match self.named_by_scene(scene) {
                Some(places) => covered.extend(places),
                None => return Ok(len),
            }
        }
        let cited = answer.memories.iter();
        let cited = cited.filter_map(|item| self.cited(item.get("messages")));
        let last = cited.flatten().chain(covered.iter().copied()).max();
        let Some(last) = last.filter(|_| !covered.is_empty()) else {
            return Ok(len);
        };
        let unsent = (last + 1..len).take_while(|at| !self.is_sent(*at)).count();
        let end = last + 1 + unsent;
        let sent = self.all_sent();
        let left_out = |end: usize| {
            let left_out = sent
                .iter()
                .filter(|at| **at < end && !covered.contains(*at));
            left_out.count()
        };
        let most = (sent.len() / 5).max(2);
        let many = left_out(end) > most;
        // So little at a time would take far too many requests.
        let own = |end: usize| end - self.passed.iter().filter(|at| **at < end).count();
        let is_short = own(end) * 2 < own(len);
        if (many || is_short) && !self.last_try {
            return Err(AnswerError::LeavesOut);
        }
        if many {
            // No other try comes after it, so it is taken up to where it begins to leave
            // out much. The rest joins the next round. If that is right at the beginning
            // it is taken as it is, or the same would be asked without an end.
            let scenes = answer
                .scenes
                .iter()
                .filter_map(|scene| self.named_by_scene(scene));
            let scenes: Vec<Vec<usize>> = scenes.collect();
            let is_between = |end: usize| {
                let mut scenes = scenes.iter();
                scenes.all(|places| {
                    places.iter().all(|at| *at < end) || places.iter().all(|at| *at >= end)
                })
            };
            let ends = covered
                .iter()
                .map(|at| at + 1)
                .filter(|end| is_between(*end));
            let last = ends.filter(|end| left_out(*end) <= most).max();
            return Ok(last.unwrap_or(end));
        }
        Ok(end)
    }

    fn scene_sources(&self, scene: &Map<String, Value>) -> Vec<usize> {
        self.named_by_scene(scene)
            .unwrap_or_else(|| self.all_sent())
    }

    /// `None` if it does not say which messages it is about.
    fn named_by_scene(&self, scene: &Map<String, Value>) -> Option<Vec<usize>> {
        let one = |key| self.cited(scene.get(key));
        let from = one("from").and_then(|places| places.first().copied());
        let to = one("to").and_then(|places| places.last().copied());
        match (from, to) {
            (Some(from), Some(to)) if from <= to => {
                Some((from..=to).filter(|at| self.is_sent(*at)).collect())
            }
            _ => one("messages"),
        }
    }

    fn was_at(&self, id: &str, at: usize) -> bool {
        let present = self.present.get(at).into_iter().flatten().flatten();
        present.into_iter().any(|known| known == id)
    }

    /// Those who were there for all of these messages.
    fn saw_all(&self, sources: &[usize]) -> Vec<String> {
        let first = sources.first().and_then(|at| self.present[*at].clone());
        let mut ids = first.unwrap_or_default();
        ids.retain(|id| sources.iter().all(|at| self.was_at(id, *at)));
        ids
    }

    /// Who wrote these messages, if it is one person.
    fn only_speaker(&self, sources: &[usize]) -> Option<&str> {
        let mut speakers = sources.iter().map(|at| self.speakers.get(*at)?.as_deref());
        let first = speakers.next()??;
        speakers.all(|other| other == Some(first)).then_some(first)
    }

    fn stamps_at(&self, sources: &[usize]) -> Vec<Stamp> {
        let stamps = sources
            .iter()
            .filter_map(|at| self.stamps.get(*at)?.clone());
        ends(stamps.collect())
    }

    /// Words that everyone in these messages knows: the names of pieces, and the
    /// memories and questions the AI was shown, which all of them may know. Not the other
    /// names,
    /// because who somebody really is can be the secret.
    fn common_ground(
        &self,
        known: &HashMap<&str, (Kind, Cow<'_, Wording>)>,
        pieces: &[PieceRef],
    ) -> BTreeSet<String> {
        let names = pieces.iter().map(|piece| piece.name.as_str());
        let listed = self.listed.iter().filter_map(|id| known.get(id.as_str()));
        let listed = listed.flat_map(|(_, wording)| [wording.title.as_str(), &wording.text]);
        let questions = self.asked.iter().filter_map(|asked| match &asked.about {
            Subject::Other { text, .. } => Some(text.as_str()),
            Subject::SameMemory(..) => None,
        });
        terms(names.chain(listed).chain(questions))
    }

    /// The words of a text that are in none of its own messages but in others of
    /// this request, by the place of each of those. The AI is told to keep to the
    /// messages it names, and a small one does not always.
    fn strays(
        &self,
        text: &BTreeSet<String>,
        common: &BTreeSet<String>,
        sources: &[usize],
    ) -> Vec<(BTreeSet<String>, usize)> {
        let own = sources.iter().filter_map(|at| self.said.get(*at));
        let own: BTreeSet<&String> = own.flatten().chain(common).collect();
        let foreign: BTreeSet<&String> = text.iter().filter(|term| !own.contains(term)).collect();
        let others = self.said.iter().enumerate();
        let others = others.filter(|(at, _)| !sources.contains(at));
        others
            .map(|(at, said)| {
                let found = foreign.iter().filter(|term| said.contains(**term));
                (found.map(|term| (*term).clone()).collect(), at)
            })
            .filter(|(found, _): &(BTreeSet<String>, usize)| !found.is_empty())
            .collect()
    }

    /// Whether these words tell someone what they were not there for.
    fn gives_away(&self, strays: &[(BTreeSet<String>, usize)], id: &str) -> bool {
        let (seen, missed): (Vec<_>, Vec<_>) =
            strays.iter().partition(|(_, at)| self.was_at(id, *at));
        let heard: BTreeSet<&String> = seen.iter().flat_map(|(words, _)| words).collect();
        let weigh = |words: &BTreeSet<&String>| -> usize {
            let new = words.difference(&heard);
            new.map(|word| {
                if word.chars().any(is_unspaced) {
                    1
                } else {
                    WORD
                }
            })
            .sum()
        };
        let all = missed.iter().flat_map(|(words, _)| words).collect();
        let of_one = |(words, _): &&(BTreeSet<String>, usize)| {
            weigh(&words.iter().collect()) > MOST_MISSED_OF_ONE
        };
        weigh(&all) > MOST_MISSED || missed.iter().copied().any(|one| of_one(&one))
    }

    fn was_there(&self, id: &str) -> bool {
        (0..self.present.len()).any(|at| self.was_at(id, at))
    }
}

struct Reader<'a> {
    book: &'a Book,
    pending: &'a Pending,
    pieces: &'a [PieceRef],
    /// See [`Pending::common_ground`].
    common: BTreeSet<String>,
    /// Those who were there for all that the AI was sent, also after what counts as read.
    saw_everything: Vec<String>,
    known: HashMap<&'a str, (Kind, Cow<'a, Wording>)>,
    /// Those the AI did not see, by title.
    unseen: HashMap<String, &'a str>,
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
        let about = name_list(item.get("about"));
        // A title that belongs to another memory outranks a mixed up ref. A ref
        // with another title counts only if it can be the same thing renamed.
        let by_title = self.titled(&title);
        let renamed = |id: &&str| title.is_empty() || self.may_be_renamed(id, &title, &text);
        let seen = by_title.or(named.filter(renamed)).map(str::to_owned);
        let unseen = || self.unseen.get(&title_key(&title)).copied();
        // Two promises can both be called "A promise". Then the new one is added
        // to the other, so that neither is lost.
        let twins = by_title.is_some()
            && by_title != named
            && by_title.is_some_and(|id| !self.is_same_thing(id, &about, &text));
        let apart = seen.is_none() || twins;
        let target = seen.or_else(|| unseen().map(str::to_owned));
        let before = target.as_deref().and_then(|id| self.known.get(id));
        let before = before.map(|(kind, wording)| (*kind, &**wording));
        let apart = apart && before.is_some();

        let cited = self.pending.cited(item.get("messages"));
        let mut saw = match &cited {
            Some(sources) => self.pending.saw_all(sources),
            None => self.saw_everything.clone(),
        };
        let sources = cited.unwrap_or_else(|| self.pending.all_sent());
        let strays = terms([title.as_str(), &text]);
        let strays = self.pending.strays(&strays, &self.common, &sources);
        saw.retain(|id| !self.pending.gives_away(&strays, id));
        let (mut known_by, claimed) = self.known_by(item.get("known_by"), &sources, saw);
        if let Some((_, old)) = before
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

        let title = match (before, title.is_empty()) {
            (Some((_, old)), true) => old.title.clone(),
            (None, true) => text.split(' ').take(6).collect::<Vec<_>>().join(" "),
            _ => title,
        };
        let mut pieces: Vec<String> = Vec::new();
        for name in about.iter().chain([&title]) {
            pieces.extend(self.piece(name).filter(|id| !pieces.contains(id)));
        }
        let kind = item.get("kind").and_then(as_text).and_then(|k| kind_of(&k));
        let stamps = self.pending.stamps_at(&sources);
        let change = Change {
            memory: String::new(),
            kind: kind.or(before.map(|(kind, _)| kind)).unwrap_or(Kind::Event),
            wording: Wording {
                title,
                text,
                about,
                pieces,
                keywords: name_list(item.get("keywords")),
                known_by,
            },
            sources,
            apart,
            undone: false,
            // Set below, where the memory is settled.
            replaces: None,
            claimed,
            forgotten: Vec::new(),
            follows: Vec::new(),
            stamps,
            lasting: false,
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
            let is_repeated = words(&other.wording.text).contains(&words(&change.wording.text));
            // Those who know only one of the two would learn the other.
            let known_by = match (&other.wording.known_by, &change.wording.known_by) {
                (one, new) if one == new => Some(one.clone()),
                (Knowers::Only(one), Knowers::Only(new)) => {
                    let (both, more): (Vec<_>, Vec<_>) =
                        new.iter().cloned().partition(|id| one.contains(id));
                    if is_repeated && more.is_empty() {
                        return None;
                    }
                    let is_same = says_the_same(&other.wording, &change.wording);
                    (is_same && !is_repeated && !both.is_empty()).then_some(Knowers::Only(both))
                }
                _ => None,
            };
            if let Some(known_by) = known_by {
                if is_repeated {
                    return None;
                }
                other.wording.known_by = known_by;
                let joined = format!("{} {}", other.wording.text, change.wording.text);
                other.wording.text = one_line(&joined, 2 * LONGEST_FACT);
                other.sources.extend(change.sources);
                other.sources.sort_unstable();
                other.sources.dedup();
                other.stamps = self.pending.stamps_at(&other.sources);
                other.claimed.extend(change.claimed);
                other.claimed.sort_unstable();
                other.claimed.dedup();
                return Some(());
            }
            target = None;
        }

        let Some(id) = target else {
            if self.is_listed_already(&change.wording) {
                return None;
            }
            change.memory = new_id();
            self.run.changes.push(change);
            self.outcome.added += 1;
            return Some(());
        };
        change.replaces = self.book.last_run_with(&id, self.pending);
        change.memory = id;
        if self.book.is_locked(&change.memory) {
            self.run.held.push(change);
            self.outcome.held += 1;
        } else {
            self.run.changes.push(change);
            self.outcome.updated += 1;
        }
        Some(())
    }

    /// Whether one memory that the request showed says all of it about the same, and all who would know
    /// this one know that one. It has another title, or it would not be new.
    fn is_listed_already(&self, new: &Wording) -> bool {
        let listed = self.pending.listed.iter();
        let listed = listed.filter_map(|id| self.known.get(id.as_str()));
        let listed: Vec<&Wording> = listed.map(|(_, wording)| &**wording).collect();
        let texts = listed.iter().map(|old| old.text.as_str());
        let texts = texts.collect::<Vec<_>>().join(" ");
        let names = || {
            let names = self.pieces.iter();
            names.flat_map(|piece| std::iter::once(&piece.name).chain(&piece.other_names))
        };
        listed.iter().any(|old| {
            let is_known = match (&old.known_by, &new.known_by) {
                (Knowers::Everyone, _) => true,
                (Knowers::Only(old), Knowers::Only(new)) => new.iter().all(|id| old.contains(id)),
                (Knowers::Only(_), Knowers::Everyone) => false,
            };
            let is_about = |name: &String| {
                old.about.iter().any(|old| words(old) == words(name))
                    || Haystack::new(&old.text).has(name)
            };
            is_known
                && new.about.iter().all(is_about)
                && says_nothing_new(&new.text, &old.text, names().map(String::as_str), &texts)
        })
    }

    /// Whether a memory can have become this one under a new title: apart from
    /// names, they have words in common.
    fn may_be_renamed(&self, memory: &str, title: &str, text: &str) -> bool {
        let Some((_, old)) = self.known.get(memory) else {
            return false;
        };
        let names = self.pieces.iter().flat_map(|piece| {
            let others = piece.other_names.iter();
            others.chain([&piece.name]).map(String::as_str)
        });
        let names = terms(names.chain(old.about.iter().map(String::as_str)));
        let old = terms([old.title.as_str(), &old.text]);
        overlaps(&(&old - &names), &(&terms([title, text]) - &names))
    }

    /// Whether two facts with the same title are about the same thing: the same
    /// names, or words in common beside the title.
    fn is_same_thing(&self, memory: &str, about: &[String], text: &str) -> bool {
        let Some((_, old)) = self.known.get(memory) else {
            return false;
        };
        let keys = |names: &[String]| -> BTreeSet<String> {
            let keys = names.iter().filter_map(|name| {
                let piece = self.piece(name);
                piece.or_else(|| Some(title_key(name)))
            });
            keys.collect()
        };
        let title = terms([old.title.as_str()]);
        let names = terms(old.about.iter().chain(about).map(String::as_str));
        let known = &title | &names;
        // Without names on both sides there is nothing to tell them apart by.
        old.about.is_empty()
            || about.is_empty()
            || keys(&old.about) == keys(about)
            || overlaps(
                &(&terms([old.text.as_str()]) - &known),
                &(&terms([text]) - &known),
            )
    }

    /// The memory behind a ref such as "m3" or "[m3]".
    fn listed(&self, name: &str) -> Option<&str> {
        let number = name.trim_matches(|c: char| !c.is_ascii_digit());
        let at = number.parse::<usize>().ok()?.checked_sub(1)?;
        self.pending.listed.get(at).map(String::as_str)
    }

    /// A listed memory with this title.
    fn titled(&self, title: &str) -> Option<&str> {
        let key = title_key(title);
        if key.is_empty() {
            return None;
        }
        let mut listed = self.pending.listed.iter().map(String::as_str);
        listed.find(|id| {
            let known = self.known.get(id);
            known.is_some_and(|(_, wording)| title_key(&wording.title) == key)
        })
    }

    /// Those who know an item: `ids`, who were there for all of its messages, and
    /// for the others that its text gives away, cut
    /// down to the names the AI gives, if any. A claim about someone else does
    /// not count and is not replaced by others, so it can leave the narrator
    /// only. A mistake here forgets something. It does not give away a secret.
    ///
    /// An empty list says that nobody noticed. Only without a list is it everybody.
    ///
    /// Whoever wrote all of its messages knows it, also if the AI leaves them out:
    /// small models often name only the others. With a message of someone else
    /// among them it can be about what that one hid, so then the AI is followed.
    ///
    /// Second are the ids of those others, so that the user can decide.
    fn known_by(
        &self,
        given: Option<&Value>,
        sources: &[usize],
        mut ids: Vec<String>,
    ) -> (Knowers, Vec<String>) {
        const ALL: [&str; 5] = [
            "everyone",
            "everybody",
            "all",
            "all present",
            "everyone present",
        ];
        let mut claimed = Vec::new();
        let names = name_list(given);
        if given.is_some() && !names.iter().any(|name| ALL.contains(&words(name).as_str())) {
            let named: Vec<String> = names.iter().filter_map(|name| self.piece(name)).collect();
            let speaker = self.pending.only_speaker(sources);
            let speaker = speaker.filter(|id| ids.iter().any(|known| known == id));
            let (mut known, others): (Vec<_>, _) =
                named.into_iter().partition(|id| ids.contains(id));
            known.extend(speaker.map(str::to_owned));
            (ids, claimed) = (known, others);
            claimed.sort_unstable();
            claimed.dedup();
        }
        ids.sort_unstable();
        ids.dedup();
        (Knowers::Only(ids), claimed)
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
        // Two who share one are told apart by nothing, so it is nobody's.
        if found.is_empty() {
            let is_called = |piece: &&PieceRef| piece.nicknames.iter().any(|n| words(n) == name);
            found = self.pieces.iter().filter(is_called).collect();
            if found.len() > 1 {
                return None;
            }
        }
        if found.len() > 1 {
            found.retain(|piece| self.pending.was_there(&piece.id));
        }
        // What a player calls themself does not make another's name unclear.
        if found.len() > 1 {
            found.retain(|piece| !piece.by_player || words(&piece.name) == name);
        }
        match found.as_slice() {
            [one] => Some(one.id.clone()),
            _ => None,
        }
    }
}

/// Whether two texts under one title repeat each other: at least half the words of
/// the shorter one are in the other, beside the title and the names.
fn says_the_same(one: &Wording, other: &Wording) -> bool {
    let known = [&one.title, &other.title].into_iter();
    let known = terms(
        known
            .chain(&one.about)
            .chain(&other.about)
            .map(String::as_str),
    );
    let one = &terms([one.text.as_str()]) - &known;
    let other = &terms([other.text.as_str()]) - &known;
    let shared = one.intersection(&other).count();
    shared > 0 && shared * 2 >= one.len().min(other.len())
}

/// Whether at least a fifth of the shorter one is in the other.
fn overlaps(one: &BTreeSet<String>, other: &BTreeSet<String>) -> bool {
    let shared = one.intersection(other).count();
    shared > 0 && shared * 5 >= one.len().min(other.len())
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
                answers: None,
                complete,
                lost_answers: false,
            };
            let broke_in_answers = !cut && found.broke_in.as_deref() == Some("answers");
            match unwrap(found.value) {
                Value::Object(mut root) => {
                    answer.lost_answers = broke_in_answers && root.contains_key("memories");
                    answer.scenes = scenes(root.remove("scenes").or(root.remove("summary")));
                    answer.memories = objects(root.remove("memories"));
                    answer.answers = root.remove("answers");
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

/// Beside objects, a bare string is a piece of something damaged, and everybody would be
/// told it.
fn scenes(mut value: Option<Value>) -> Vec<Map<String, Value>> {
    if let Some(Value::Array(items)) = &mut value
        && items.iter().any(Value::is_object)
    {
        items.retain(Value::is_object);
    }
    objects(value)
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

fn refuses(text: &str, pieces: &[PieceRef]) -> bool {
    let names = pieces
        .iter()
        .flat_map(|piece| std::iter::once(&piece.name).chain(&piece.other_names));
    is_refusal(text, names.map(String::as_str))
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

/// Collects message numbers up to `most`, written as 3, "3", [3, 4], "3-5" or
/// "3, 5".
fn numbers_in(value: &Value, most: usize, into: &mut BTreeSet<usize>) {
    match value {
        Value::Array(items) => {
            for item in items {
                if into.len() < most {
                    numbers_in(item, most, into);
                }
            }
        }
        Value::String(text) => {
            for part in text.split(',') {
                if into.len() == most {
                    break;
                }
                let mut ends = part
                    .split(|c: char| !c.is_ascii_digit())
                    .filter_map(|n| n.parse::<usize>().ok());
                if let Some(from) = ends.next() {
                    let to = ends.next().unwrap_or(from).min(most);
                    into.extend(from.max(1)..=to);
                }
            }
        }
        other => {
            let number = as_number(other).filter(|n| (1.0..=most as f64).contains(n));
            into.extend(number.map(|n| n as usize));
        }
    }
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
