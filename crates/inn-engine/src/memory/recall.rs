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
//! A question gets a search of its own. In a longer message the words around it
//! would drown it.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use super::book::Kind;
use super::choose::Viewer;
use super::request::{Limits, Message};
use super::text::{is_unspaced, sentences};
use super::view::View;
use crate::Passage;

/// The newest messages say what to look for. If the very newest is not the
/// user's, there is another search for what the user wrote last among these.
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

/// The signs that end a question, in the scripts that have one.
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

/// The sentences that ask something.
fn questions(text: &str) -> Vec<&str> {
    let parts = text.lines().flat_map(sentences);
    parts.filter(|part| part.contains(ASKS)).collect()
}

impl Message {
    /// What this reader may be given of it.
    fn read_by(&self, viewer: Viewer) -> Option<String> {
        let may_read = match viewer {
            Viewer::Narrator => true,
            Viewer::Character(who) => self.witnessed_by(who),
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

impl View<'_> {
    /// The old messages that fit the moment best, oldest first, so that where
    /// two differ the later one is what holds now.
    ///
    /// `chat` is the whole branch. `history_from` is the place of the oldest
    /// message that is still in the prompt word for word: only those before it
    /// are looked at. A character is given only messages they were there for.
    /// Hidden and out of character ones are given to nobody and are not used to
    /// decide what to look for.
    pub fn recall(
        &self,
        chat: &[Message],
        viewer: Viewer,
        history_from: usize,
        limits: Limits,
    ) -> Vec<Passage> {
        let common = common_words();
        let read = |message: &Message| {
            let is_told = !self.left_out.contains(message.at.id.as_str());
            message.read_by(viewer).filter(|_| is_told)
        };

        let newest = chat.iter().skip(history_from).rev();
        let newest: Vec<(bool, String)> = newest
            .filter_map(|message| Some((message.by_ai, read(message)?)))
            .take(2 * NEWEST)
            .collect();
        // Once another character has answered, their words are the newest, and
        // what the user asked would hardly count. So it gets a search of its own.
        let by_user = newest.iter().take(NEWEST).position(|(by_ai, _)| !by_ai);
        let mut searches: Vec<HashMap<String, f64>> = Vec::new();
        // The user's questions, or else those of whoever spoke last.
        let asked = [by_user, Some(0)]
            .into_iter()
            .flatten()
            .filter_map(|at| Some(questions(&newest.get(at)?.1)))
            .find(|asked| !asked.is_empty());
        if let Some(asked) = asked {
            let mut wanted = HashMap::new();
            for question in asked {
                each_term(question, &common, |term| {
                    wanted.insert(term.to_owned(), 1.0);
                });
            }
            searches.push(wanted);
        }
        for from in [Some(0), by_user.filter(|at| *at > 0)]
            .into_iter()
            .flatten()
        {
            let mut wanted = HashMap::new();
            for (age, (_, text)) in newest.iter().skip(from).take(NEWEST).enumerate() {
                let weight = if age == 0 { 1.0 } else { EARLIER };
                each_term(text, &common, |term| {
                    wanted.entry(term.to_owned()).or_insert(weight);
                });
            }
            searches.push(wanted);
        }

        let retold = self.retold(viewer);
        let mut found = Vec::new();
        let mut holding: HashMap<String, f64> = HashMap::new();
        let (mut messages, mut words) = (0.0, 0.0);
        for (at, message) in chat.iter().enumerate().take(history_from) {
            let Some(text) = read(message) else {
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
            if !times.is_empty() {
                found.push(Found {
                    at,
                    text,
                    length,
                    times,
                });
            }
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
                let mut scored: Vec<(f64, &Found)> = found
                    .iter()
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

        let mut left = limits.tokens;
        let mut passages: Vec<Passage> = Vec::new();
        let mut pick = |search: usize, spare: usize| {
            for message in &ranked[search] {
                if passages.iter().any(|passage| passage.at == message.at) {
                    continue;
                }
                // For a narrator the prompt adds the names of all who heard it.
                let heard_by = match viewer {
                    Viewer::Narrator => NAME * chat[message.at].witnesses().count(),
                    Viewer::Character(_) => 0,
                };
                let room = left.saturating_sub(spare + heard_by).min(LONGEST);
                let part = best_part(&message.text, room, limits.count, |text| {
                    let mut terms = BTreeSet::new();
                    each_term(text, &common, |term| {
                        terms.insert(term.to_owned());
                    });
                    let worths = terms.iter().map(|term| worth(&searches[search], term));
                    worths.sum()
                });
                let Some(text) = part else {
                    continue;
                };
                // Beside the text there is a name and a line break.
                left = left.saturating_sub((limits.count)(&text) + NAME + heard_by);
                passages.push(Passage {
                    at: message.at,
                    id: chat[message.at].at.id.clone(),
                    revision: chat[message.at].at.revision,
                    text,
                });
            }
        };
        // The same room for each. What one does not need goes to the others.
        for search in 0..searches.len() {
            let used = limits.tokens * (search + 1) / searches.len();
            pick(search, limits.tokens - used);
        }
        for search in 0..searches.len() {
            pick(search, 0);
        }
        passages.sort_by_key(|passage| passage.at);
        passages
    }

    /// What the memories that this reader knows say about the messages they came
    /// from, by place on the branch. Used to find messages and never shown.
    fn retold(&self, viewer: Viewer) -> HashMap<usize, Vec<&str>> {
        let mut retold: HashMap<usize, Vec<&str>> = HashMap::new();
        for version in self.memories.iter().flat_map(|memory| &memory.versions) {
            let wording = &version.wording;
            let knows = match viewer {
                Viewer::Narrator => true,
                Viewer::Character(who) => wording.known_by.include(who),
            };
            if !version.stands() || !knows || version.kind == Kind::Summary {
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
