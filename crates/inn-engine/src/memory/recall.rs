//! Finds old messages that bear on the moment, to be sent word for word.
//!
//! Summaries and memories keep what the AI thought would matter. The colour of
//! a door or the price of a ferry is lost to them, though it is still in the
//! chat. This looks it up there. It compares words, inside the browser, and asks
//! no AI, so it costs nothing but its room in the prompt.
//!
//! Words are weighed as in BM25: a rare one counts for more than a common one,
//! and a match in a short message for more than one in a long message. A message
//! is also found by the words of the memories that came from it, which often
//! say the same thing differently.
//!
//! A question gets a search of its own, because in a longer message the words
//! around it would drown it.
//!
//! The browser can also say how close messages are in meaning, see [`Likeness`].
//! These get half the room. Who asks for a whole talk ("that fight we had")
//! means no single line of it, but the summary of that talk is close. So its
//! likeness counts for the messages it came from too, and one stretch of the
//! story is given without gaps.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::book::Kind;
use super::choose::Viewer;
use super::request::{Limits, Message};
use super::text::{is_unspaced, sentences};
use super::view::{Version, View};
use crate::{Passage, estimate_tokens, private_debug};

/// The newest messages say what to look for. If the very newest is not the
/// user's, there is a second search for what the user wrote last among these.
pub(crate) const NEWEST: usize = 4;
/// How much a word counts that is only in the ones before the very newest. They
/// help to tell what is meant, but they are not what is being talked about.
pub(crate) const EARLIER: f64 = 0.1;
/// A message that fits this much worse than the best one is left out, even if
/// there is room.
const WEAKEST: f64 = 0.4;
/// How well the best one must fit at the least, as a part of what a word counts
/// for that is in a single old message. In a chat of 600 messages, one word that
/// a tenth of them share is just enough.
const LEAST: f64 = 0.35;
/// Tokens of one message. Of a longer one, the part that fits best is given.
const LONGEST: usize = 220;
/// Tokens for the name that is put in front.
const NAME: usize = 8;
/// Tokens of one piece of a message. A single sentence can be longer.
const PIECE: usize = 45;
/// The same for a summary, which is found best as a whole. The model reads no
/// more at once.
const WHOLE: usize = 220;
/// Messages in a stretch of the story that is given without gaps.
const STRETCH: usize = 10;
/// Tokens there must be for such a stretch. With less, what is found by itself
/// is worth more.
const STRETCH_NEEDS: usize = 2_000;
/// How many of the best of each search say where that stretch is.
const SIGNS: usize = 20;
/// How much is looked for by meaning at once. The last of it counts.
const ASKED: usize = 8;
/// A question in any of the scripts that have a sign for it.
const ASKS: [char; 3] = ['?', '？', '؟'];

/// The usual values of BM25: how soon a repeated word stops counting for more,
/// and how much a long message is held back.
const REPEATS: f64 = 1.2;
const LENGTH: f64 = 0.6;
/// A message counts as at most this many times as long as the average, so that
/// what is said once in a very long one can still be found.
const LONG: f64 = 3.0;

/// Words that say nothing about what a message is about.
pub(crate) const COMMON: &str = "a about an and any anything are as at be been but by can could did do does \
    ever exactly for from had has have he her him his how i if in into is it its just know me my \
    no not now of off on or our out recall remember she should so something tell that the their \
    them then there these they thing think this those to up us was we were what when where which \
    who why will with would yes you your";

/// Words that English cannot do without, and that other languages hardly have.
const ENGLISH: &str = "and from have her his of that the they this what with you your";
/// They make up a tenth to a fifth of the words of an English story, and up to
/// a fiftieth elsewhere.
const ENOUGH_ENGLISH: f64 = 0.06;
/// The newest messages tell which language a story is in.
const TELLING: usize = 20;

/// What the browser compares by meaning: a message or a summary, in pieces.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Comparable {
    /// Says which text it is, and changes with it. So what was found out about an
    /// older wording never counts for a newer one.
    pub key: String,
    pub pieces: Vec<String>,
}

private_debug!(Comparable);

impl Comparable {
    fn new(id: &str, text: &str, most: usize) -> Self {
        Self {
            key: key(id, text),
            pieces: pieces(text, most),
        }
    }
}

/// How close one [`Comparable`] is to what is looked for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Likeness {
    pub key: String,
    /// For each text that is looked for, how close each of its pieces is, from
    /// -1 to 1.
    pub close: Vec<Vec<f64>>,
}

fn key(id: &str, text: &str) -> String {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    format!("{id} {:x}", hasher.finish())
}

struct Found {
    at: usize,
    text: String,
    length: f64,
    /// How often each word that is looked for is in it. Sorted, because adding
    /// up in another order can change the last digit, and with it which of two
    /// near equals comes first.
    times: BTreeMap<String, f64>,
}

pub(super) fn common_words() -> HashSet<&'static str> {
    COMMON.split_whitespace().collect()
}

impl Message {
    /// What this reader may be given of it.
    fn read_by(&self, viewer: Viewer) -> Option<String> {
        let may_read = match viewer {
            Viewer::Narrator => true,
            Viewer::Character(who) => self.witnessed_by(who),
            Viewer::Joined(all) => all.iter().any(|who| self.witnessed_by(who)),
        };
        self.story().filter(|_| may_read)
    }
}

/// The newest messages this reader may be given, for [`super::Moment`].
pub(super) fn newest(chat: &[Message], viewer: Viewer, left_out: &[&str]) -> String {
    let chat = chat.iter().rev();
    let chat = chat.filter(|message| !left_out.contains(&message.at.id.as_str()));
    let read = chat.filter_map(|message| message.read_by(viewer));
    let mut newest: Vec<String> = read.take(NEWEST).collect();
    newest.reverse();
    newest.join("\n")
}

pub(crate) fn asks_something(text: &str) -> bool {
    text.contains(ASKS)
}

/// Whether an answer may need what was said long ago. More lenient than a question mark,
/// because many write without one: "whats her name again". If in doubt it does, which costs
/// a few tokens and nothing else. English only without the mark.
pub(crate) fn may_look_back(text: &str) -> bool {
    const BEGINS: [&str; 20] = [
        "what", "whats", "who", "whos", "whose", "where", "wheres", "when", "why", "how", "hows",
        "which", "did", "didnt", "do", "does", "was", "were", "have", "has",
    ];
    const ANYWHERE: [&str; 11] = [
        "remember",
        "remembers",
        "remind",
        "again",
        "earlier",
        "yesterday",
        "forgot",
        "forget",
        "promised",
        "told",
        "said",
    ];
    asks_something(text)
        || text.split(['.', '!', ',', ';', '\n']).any(|part| {
            let words: Vec<String> = part
                .split_whitespace()
                .map(|word| {
                    word.to_lowercase()
                        .replace(|c: char| !c.is_alphanumeric(), "")
                })
                .collect();
            words
                .first()
                .is_some_and(|word| BEGINS.contains(&word.as_str()))
                || words.iter().any(|word| ANYWHERE.contains(&word.as_str()))
        })
}

/// The sentences that ask something, if there are any beside others.
fn questions(text: &str) -> Vec<&str> {
    let asks = |sentence: &&str| asks_something(sentence);
    text.lines()
        .flat_map(sentences)
        .filter(asks)
        .map(str::trim)
        .collect()
}

/// A text in parts of a few sentences, each of at most so many tokens.
fn pieces(text: &str, most: usize) -> Vec<String> {
    let mut pieces: Vec<String> = Vec::new();
    let mut used = 0;
    for sentence in text.lines().flat_map(sentences) {
        let sentence = sentence.trim();
        let cost = estimate_tokens(sentence);
        match pieces.last_mut().filter(|_| used + cost <= most) {
            Some(piece) => {
                piece.push(' ');
                piece.push_str(sentence);
                used += cost;
            }
            None => {
                pieces.push(sentence.to_owned());
                used = cost;
            }
        }
    }
    pieces
}

/// What the newest messages are about, as this reader may read it.
struct Talk {
    /// Newest first, with whether an AI wrote it.
    newest: Vec<(bool, String)>,
    /// The place of what the user wrote last among the very newest.
    by_user: Option<usize>,
}

impl Talk {
    fn new(view: &View, chat: &[Message], viewer: Viewer, history_from: usize) -> Self {
        let newest = chat.iter().skip(history_from).rev();
        let newest: Vec<(bool, String)> = newest
            .filter_map(|message| Some((message.by_ai, view.read(message, viewer)?)))
            .take(2 * NEWEST)
            .collect();
        let by_user = newest.iter().take(NEWEST).position(|(by_ai, _)| !by_ai);
        Self { newest, by_user }
    }

    /// The questions of the user's last message, or else of the very newest one.
    fn questions(&self) -> Vec<&str> {
        let places = [self.by_user, Some(0)];
        let texts = places.into_iter().flatten();
        let texts = texts.filter_map(|at| Some(questions(&self.newest.get(at)?.1)));
        texts
            .into_iter()
            .find(|found| !found.is_empty())
            .unwrap_or_default()
    }

    /// What to look for by meaning: each question, or else each part of the
    /// newest message and the user's last one.
    fn asks(&self) -> Vec<String> {
        let questions = self.questions();
        if !questions.is_empty() {
            return questions.into_iter().map(str::to_owned).collect();
        }
        let user = self.by_user.filter(|at| *at > 0);
        let places = [Some(0), user].into_iter().flatten();
        let texts = places.filter_map(|at| self.newest.get(at));
        texts.flat_map(|(_, text)| pieces(text, PIECE)).collect()
    }

    /// The words to look for, each with how much it counts, for each search.
    fn searches(&self, common: &HashSet<&str>) -> Vec<HashMap<String, f64>> {
        let mut searches: Vec<HashMap<String, f64>> = Vec::new();
        let questions = self.questions();
        if !questions.is_empty() {
            let mut wanted = HashMap::new();
            for question in questions {
                each_term(question, common, |term| {
                    wanted.insert(term.to_owned(), 1.0);
                });
            }
            searches.push(wanted);
        }
        // Once another character has answered, their words are the newest, and
        // what the user wrote would hardly count. So it gets a search of its own.
        for from in [Some(0), self.by_user.filter(|at| *at > 0)]
            .into_iter()
            .flatten()
        {
            let mut wanted = HashMap::new();
            for (age, (_, text)) in self.newest.iter().skip(from).take(NEWEST).enumerate() {
                let weight = if age == 0 { 1.0 } else { EARLIER };
                each_term(text, common, |term| {
                    wanted.entry(term.to_owned()).or_insert(weight);
                });
            }
            searches.push(wanted);
        }
        searches
    }
}

/// Puts passages together until the room is full.
struct Picked<'a> {
    chat: &'a [Message],
    viewer: Viewer<'a>,
    count: &'a dyn Fn(&str) -> usize,
    left: usize,
    passages: Vec<Passage>,
}

impl Picked<'_> {
    /// Takes these messages, best first, as long as more than `spare` tokens are
    /// left. `worth` says which part of a long one is given.
    fn take<'t>(
        &mut self,
        ranked: impl IntoIterator<Item = (usize, &'t str)>,
        spare: usize,
        worth: impl Fn(usize, &str) -> f64,
    ) {
        for (at, text) in ranked {
            if self.passages.iter().any(|passage| passage.at == at) {
                continue;
            }
            // For a narrator the prompt adds the names of all who heard it.
            let heard_by = match self.viewer {
                Viewer::Narrator => NAME * self.chat[at].witnesses().count(),
                Viewer::Character(_) | Viewer::Joined(_) => 0,
            };
            let room = self.left.saturating_sub(spare + heard_by).min(LONGEST);
            let part = best_part(text, room, self.count, |text| worth(at, text));
            let Some(text) = part else {
                continue;
            };
            // Beside the text there is a name and a line break.
            let cost = (self.count)(&text) + NAME + heard_by;
            self.left = self.left.saturating_sub(cost);
            self.passages.push(Passage {
                at,
                id: self.chat[at].at.id.clone(),
                revision: self.chat[at].at.revision,
                text,
            });
        }
    }
}

impl View<'_> {
    /// What this reader may be given of a message, and nothing that only the other
    /// groups heard.
    fn read(&self, message: &Message, viewer: Viewer) -> Option<String> {
        let is_told = !self.left_out.contains(message.at.id.as_str());
        message.read_by(viewer).filter(|_| is_told)
    }

    /// What [`View::recall`] looks for by meaning.
    pub fn asks(&self, chat: &[Message], viewer: Viewer) -> Vec<String> {
        let mut asks = Talk::new(self, chat, viewer, 0).asks();
        asks.drain(..asks.len().saturating_sub(ASKED));
        asks
    }

    /// The old messages that fit the moment best, oldest first, so that where
    /// two differ the later one is what holds now.
    ///
    /// `chat` is the whole branch. `history_from` is the place of the oldest
    /// message that is still in the prompt word for word: only those before it
    /// are looked at. A character is given only messages they were there for.
    /// Hidden and out of character ones are given to nobody and are not used to
    /// decide what to look for.
    ///
    /// `alike` says what is close in meaning to [`View::asks`]. It may name any text:
    /// what this reader may not read or does not know is left out here.
    pub fn recall(
        &self,
        chat: &[Message],
        viewer: Viewer,
        history_from: usize,
        alike: &[Likeness],
        limits: Limits,
    ) -> Vec<Passage> {
        let common = common_words();
        let talk = Talk::new(self, chat, viewer, history_from);
        let searches = talk.searches(&common);

        let retold = self.retold(viewer);
        let mut found = Vec::new();
        let mut holding: HashMap<String, f64> = HashMap::new();
        let (mut messages, mut words) = (0.0, 0.0);
        for (at, message) in chat.iter().enumerate().take(history_from) {
            let Some(text) = self.read(message, viewer) else {
                continue;
            };
            let (mut length, mut times) = (0.0, BTreeMap::new());
            let others = retold.get(&at).into_iter().flatten().copied();
            for text in others.chain([text.as_str()]) {
                each_term(text, &common, |term| {
                    length += 1.0;
                    if searches.iter().any(|wanted| wanted.contains_key(term)) {
                        *times.entry(term.to_owned()).or_insert(0.0) += 1.0;
                    }
                });
            }
            messages += 1.0;
            words += length;
            for term in times.keys() {
                *holding.entry(term.clone()).or_insert(0.0) += 1.0;
            }
            found.push(Found {
                at,
                text,
                length,
                times,
            });
        }

        let rare = |holding: f64| (1.0 + (messages - holding + 0.5) / (holding + 0.5)).ln();
        let worth = |wanted: &HashMap<String, f64>, term: &str| {
            let holding = holding.get(term).copied().unwrap_or(0.0);
            rare(holding) * wanted.get(term).copied().unwrap_or(0.0)
        };
        let average = f64::max(words / f64::max(messages, 1.0), 1.0);
        let score = |wanted: &HashMap<String, f64>, message: &Found| -> f64 {
            let length = f64::min(message.length / average, LONG);
            let long = REPEATS * (1.0 - LENGTH + LENGTH * length);
            let times = message.times.iter();
            times
                .map(|(term, n)| worth(wanted, term) * n * (REPEATS + 1.0) / (n + long))
                .sum()
        };
        // The best of each search, best first.
        let ranked: Vec<Vec<&Found>> = searches
            .iter()
            .map(|wanted| {
                let some = found.iter().filter(|message| !message.times.is_empty());
                let mut scored: Vec<(f64, &Found)> = some
                    .map(|message| (score(wanted, message), message))
                    .collect();
                // Of equals, the newer one.
                scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1.at.cmp(&a.1.at)));
                let best = scored.first().map_or(0.0, |(best, _)| *best);
                let least = f64::max(best * WEAKEST, rare(1.0) * LEAST);
                let good = scored.into_iter().take_while(|(score, _)| *score >= least);
                good.map(|(_, message)| message).collect()
            })
            .collect();
        let alike = self.alike(chat, viewer, &found, alike);
        let close: HashMap<usize, &str> = (alike.iter())
            .map(|(message, piece)| (message.at, piece.as_str()))
            .collect();
        let is_close = |at: usize, text: &str| {
            let is_close = close.get(&at).is_some_and(|piece| piece.contains(text));
            f64::from(u8::from(is_close))
        };

        let mut picked = Picked {
            chat,
            viewer,
            count: limits.count,
            left: limits.tokens,
            passages: Vec::new(),
        };
        let by_words = |picked: &mut Picked, search: usize, spare: usize| {
            let ranked = ranked[search]
                .iter()
                .map(|found| (found.at, found.text.as_str()));
            picked.take(ranked, spare, |_, text| {
                let mut terms = BTreeSet::new();
                each_term(text, &common, |term| {
                    terms.insert(term.to_owned());
                });
                let worths = terms.iter().map(|term| worth(&searches[search], term));
                worths.sum()
            });
        };
        // Who asks for a whole talk is given a stretch of it first.
        let is_asked = !talk.questions().is_empty() && limits.tokens >= STRETCH_NEEDS;
        let mut for_stretch = 0;
        if is_asked && !alike.is_empty() {
            for_stretch = limits.tokens / 3;
            let by_words = ranked[0].iter().take(SIGNS).copied().collect();
            let by_meaning = alike.iter().take(SIGNS).map(|(found, _)| *found).collect();
            let stretch = stretch(&found, &[by_words, by_meaning]).into_iter();
            let stretch = stretch.map(|found| (found.at, found.text.as_str()));
            picked.take(stretch, limits.tokens - for_stretch, is_close);
        }
        // Then half of the room for meaning and half for words, with an equal
        // share for each search. What one does not need goes to the others.
        let rest = limits.tokens - for_stretch;
        let for_words = if alike.is_empty() { rest } else { rest / 2 };
        for search in 0..searches.len() {
            let given = for_stretch + for_words * (search + 1) / searches.len();
            by_words(&mut picked, search, limits.tokens - given);
        }
        let by_meaning = alike.iter().map(|(found, _)| (found.at, &*found.text));
        picked.take(by_meaning, 0, is_close);
        for search in 0..searches.len() {
            by_words(&mut picked, search, 0);
        }
        let mut passages = picked.passages;
        passages.sort_by_key(|passage| passage.at);
        passages
    }

    /// The messages that are close in meaning, closest first, each with the part
    /// that is.
    fn alike<'f>(
        &self,
        chat: &[Message],
        viewer: Viewer,
        found: &'f [Found],
        alike: &[Likeness],
    ) -> Vec<(&'f Found, String)> {
        let alike: HashMap<&str, &Likeness> =
            alike.iter().map(|one| (one.key.as_str(), one)).collect();
        let lines: Vec<Option<&Likeness>> = (found.iter())
            .map(|message| key(&chat[message.at].at.id, &message.text))
            .map(|key| alike.get(key.as_str()).copied())
            .collect();
        let summaries: Vec<(&Likeness, HashSet<usize>)> = self
            .summaries()
            .filter(|(_, version)| viewer.knows(version))
            .filter_map(|(memory, version)| {
                let found = alike.get(key(memory, &version.wording.text).as_str())?;
                let sources = version.sources().filter_map(|id| self.branch.place(id));
                Some((*found, sources.collect()))
            })
            .collect();

        let asks = alike.values().map(|one| one.close.len()).max().unwrap_or(0);
        let mut best: Vec<Option<(f64, usize)>> = vec![None; found.len()];
        for ask in 0..asks {
            let of_lines = standing_out(lines.iter().map(|one| closest((*one)?, ask)));
            let of_summaries = standing_out(summaries.iter().map(|(one, _)| closest(one, ask)));
            for (at, line) in of_lines.into_iter().enumerate() {
                let Some((mut fits, piece)) = line else {
                    continue;
                };
                let theirs = summaries.iter().zip(&of_summaries);
                fits += theirs
                    .filter(|((_, sources), _)| sources.contains(&found[at].at))
                    .filter_map(|(_, summary)| Some((*summary)?.0))
                    .fold(0.0, f64::max);
                if best[at].is_none_or(|(most, _)| fits > most) {
                    best[at] = Some((fits, piece));
                }
            }
        }
        let mut best: Vec<(f64, &Found, String)> = (found.iter().zip(best))
            .filter_map(|(message, best)| {
                let (fits, piece) = best?;
                let piece = pieces(&message.text, PIECE).into_iter().nth(piece)?;
                Some((fits, message, piece))
            })
            .collect();
        best.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1.at.cmp(&a.1.at)));
        best.into_iter()
            .map(|(_, message, piece)| (message, piece))
            .collect()
    }

    /// Every summary of one round that counts. One that joins others is about too
    /// many messages to lead to any.
    fn summaries(&self) -> impl Iterator<Item = (&str, &Version<'_>)> {
        self.memories.iter().flat_map(|memory| {
            let versions = memory.versions.iter();
            let first_hand = versions.filter(|version| {
                version.kind == Kind::Summary && version.level == 0 && version.stands()
            });
            first_hand.map(|version| (memory.id, version))
        })
    }

    /// Everything that can be compared by meaning. Not for a prompt: it says
    /// nothing about who may read it. Nothing at all if the story is not in
    /// English, because the model knows no other language, and what it would find
    /// takes room from what words find.
    pub(super) fn comparable(&self, chat: &[Message]) -> Vec<Comparable> {
        let newest = chat.iter().rev().filter_map(Message::story);
        if !is_english(newest.take(TELLING)) {
            return Vec::new();
        }
        let story =
            |message: &Message| Some(Comparable::new(&message.at.id, &message.story()?, PIECE));
        let messages = chat.iter().filter_map(story);
        let summaries = (self.summaries())
            .map(|(memory, version)| Comparable::new(memory, &version.wording.text, WHOLE));
        messages.chain(summaries).collect()
    }

    /// What the memories that this reader knows say about the messages they came
    /// from, by place on the branch. Used to find messages and never shown.
    fn retold(&self, viewer: Viewer) -> HashMap<usize, Vec<&str>> {
        let mut retold: HashMap<usize, Vec<&str>> = HashMap::new();
        for version in self.memories.iter().flat_map(|memory| &memory.versions) {
            let wording = &version.wording;
            if !version.stands() || !viewer.knows(version) || version.kind == Kind::Summary {
                continue;
            }
            for at in version.sources().filter_map(|id| self.branch.place(id)) {
                let retold = retold.entry(at).or_default();
                retold.extend([wording.title.as_str(), wording.text.as_str()]);
                retold.extend(wording.keywords.iter().map(String::as_str));
            }
        }
        retold
    }
}

fn is_english(texts: impl Iterator<Item = String>) -> bool {
    let telling: HashSet<&str> = ENGLISH.split_whitespace().collect();
    let (mut all, mut english) = (0.0, 0.0);
    for text in texts {
        let text = text.to_lowercase();
        let words = text.split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '’');
        for word in words.filter(|word| !word.is_empty()) {
            all += 1.0;
            english += f64::from(u8::from(telling.contains(word)));
        }
    }
    english >= f64::max(all * ENOUGH_ENGLISH, 1.0)
}

/// The closest piece of one text to one thing that is looked for.
fn closest(likeness: &Likeness, ask: usize) -> Option<(f64, usize)> {
    let pieces = likeness.close.get(ask)?.iter().copied().zip(0..);
    pieces.max_by(|a, b| a.0.total_cmp(&b.0).then(b.1.cmp(&a.1)))
}

/// How far each one stands out from the others. Bare likenesses cannot be
/// compared: to a vague question everything is a little alike.
fn standing_out(
    likenesses: impl Iterator<Item = Option<(f64, usize)>>,
) -> Vec<Option<(f64, usize)>> {
    let likenesses: Vec<_> = likenesses.collect();
    let values = || likenesses.iter().flatten().map(|(value, _)| value);
    let count = f64::max(values().count() as f64, 1.0);
    let mean = values().sum::<f64>() / count;
    let spread = (values().map(|value| (value - mean).powi(2)).sum::<f64>() / count).sqrt();
    let stands_out = |value: f64| (value - mean) / f64::max(spread, 1e-6);
    let each = likenesses.iter();
    each.map(|one| one.map(|(value, piece)| (stands_out(value), piece)))
        .collect()
}

/// The part of the story that most of these point at, from its best message
/// outwards. `found` is only what the reader may read, so the stretch is too.
fn stretch<'f>(found: &'f [Found], signs: &[Vec<&Found>]) -> Vec<&'f Found> {
    let places: HashMap<usize, usize> = found.iter().map(|one| one.at).zip(0..).collect();
    let mut points = vec![0.0; found.len()];
    for (rank, one) in signs.iter().flat_map(|signs| signs.iter().enumerate()) {
        points[places[&one.at]] += 1.0 / (rank as f64 + 5.0);
    }
    let end = |from: usize| usize::min(from + STRETCH, points.len());
    let sum = |from: usize| points[from..end(from)].iter().sum::<f64>();
    // Of equals, the newer one.
    let Some(from) = (0..points.len()).max_by(|a, b| sum(*a).total_cmp(&sum(*b))) else {
        return Vec::new();
    };
    let best = (from..end(from)).max_by(|a, b| points[*a].total_cmp(&points[*b]));
    let best = best.unwrap_or(from);
    let later = (1..STRETCH).map(|by| best.checked_add(by));
    let earlier = (1..STRETCH).map(|by| best.checked_sub(by));
    let around = later
        .zip(earlier)
        .flat_map(|(later, earlier)| [later, earlier]);
    let places = std::iter::once(best).chain(around.flatten());
    places.filter_map(|at| found.get(at)).collect()
}

/// The sentences around the one that fits best, as many as there is room for.
/// `None` if not even that one fits.
pub(crate) fn best_part(
    text: &str,
    room: usize,
    count: &dyn Fn(&str) -> usize,
    worth: impl Fn(&str) -> f64,
) -> Option<String> {
    if count(text) <= room {
        return Some(text.to_owned());
    }
    let parts = sentences(text);
    let costs: Vec<usize> = parts.iter().map(|part| count(part) + 1).collect();
    let worths: Vec<f64> = parts.iter().map(|part| worth(part)).collect();
    let best = (0..parts.len()).max_by(|a, b| worths[*a].total_cmp(&worths[*b]).then(b.cmp(a)))?;
    let (mut from, mut to) = (best, best + 1);
    // Room for the marks that show something was cut.
    let mut used = costs[best] + 4;
    if used > room {
        return None;
    }
    loop {
        let earlier = (from > 0 && used + costs[from - 1] <= room).then(|| from - 1);
        let later = (to < parts.len() && used + costs[to] <= room).then_some(to);
        match (earlier, later) {
            (Some(at), Some(other)) if worths[at] > worths[other] => {
                used += costs[at];
                from = at;
            }
            (_, Some(at)) => {
                used += costs[at];
                to = at + 1;
            }
            (Some(at), None) => {
                used += costs[at];
                from = at;
            }
            (None, None) => break,
        }
    }
    let start = if from > 0 { "[...] " } else { "" };
    let end = if to < parts.len() { " [...]" } else { "" };
    Some(format!("{start}{}{end}", parts[from..to].join(" ")))
}

/// Calls `each` with every word that says something, without its ending. In a
/// script that puts no spaces between words, that is every pair of neighbours.
pub(crate) fn each_term(text: &str, common: &HashSet<&str>, mut each: impl FnMut(&str)) {
    let lower = text.to_lowercase();
    for word in lower.split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '’') {
        let word = word.trim_matches(['\'', '’']);
        let word = word
            .strip_suffix("'s")
            .or(word.strip_suffix("’s"))
            .unwrap_or(word);
        if word.is_empty() || common.contains(word) {
            continue;
        }
        if word.chars().any(is_unspaced) {
            let letters: Vec<char> = word.chars().collect();
            if let [one] = letters.as_slice() {
                each(one.encode_utf8(&mut [0; 4]));
            }
            for pair in letters.windows(2) {
                each(&pair.iter().collect::<String>());
            }
            continue;
        }
        each(root(word));
    }
}

/// The words that say something, without their endings.
pub(crate) fn terms<'a>(texts: impl IntoIterator<Item = &'a str>) -> BTreeSet<String> {
    let common = common_words();
    let mut terms = BTreeSet::new();
    for text in texts {
        each_term(text, &common, |term| {
            terms.insert(term.to_owned());
        });
    }
    terms
}

/// Takes off common English endings, so that "promised" finds "promise". Both
/// sides are cut the same way, so it does no harm that the rest may be no word.
pub(super) fn root(word: &str) -> &str {
    let ending = ["ing", "ed", "es", "ly", "s", "e"];
    let shorter = ending.iter().filter_map(|ending| word.strip_suffix(ending));
    let mut shorter = shorter.filter(|root| root.chars().count() >= 3);
    shorter.next().unwrap_or(word)
}

#[cfg(test)]
mod tests {
    use super::may_look_back;

    #[test]
    fn a_question_needs_no_mark_to_look_back() {
        for text in [
            "whats her name again",
            "ok. where did i leave the horse",
            "Who was it?",
            "you promised me an axe",
        ] {
            assert!(may_look_back(text), "{text}");
        }
        for text in [
            "ok. i sit down",
            "Good night.",
            "i go up on the wall with aldric",
        ] {
            assert!(!may_look_back(text), "{text}");
        }
    }
}
