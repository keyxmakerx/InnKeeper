//! Which lore fits the scene, although no word was said that brings it in.
//!
//! Compares the words of the newest messages with those of each piece, inside the
//! browser and without an AI. In 83 made-up scenes this found 23 of 62 pieces that
//! were wanted, and 7 that were not. So it is strict: what it misses is no worse
//! than before, and what it brings in for nothing costs tokens.
//!
//! It gets only what the voice may read and has heard. Another secret must change
//! nothing here, or what comes in would tell of it.

use std::collections::{HashMap, HashSet};

use uuid::Uuid;

use crate::memory::recall::{COMMON, each_term};

/// How much a word counts that is not in the very newest message.
const EARLIER: f64 = 0.7;
/// What a piece must reach. A word that only one piece has, and the story has not
/// used before, counts for about 1.
const ENOUGH: f64 = 1.2;
/// One word in common is mostly chance.
const LEAST_WORDS: usize = 2;
/// Beside a piece that fits much better, another is mostly chance.
const BESIDE_THE_BEST: f64 = 0.5;
/// The most that come in this way at once.
const MOST: usize = 2;
/// How many older messages say which words are ordinary in this story.
pub(super) const OLDER: usize = 200;

/// The usual values of BM25, as in [`crate::memory::View::recall`].
const REPEATS: f64 = 1.2;
const LENGTH: f64 = 0.6;
const LONG: f64 = 3.0;

/// What the scene is about.
pub(super) struct Now<'a> {
    /// The newest first.
    pub newest: &'a [&'a str],
    pub older: &'a [&'a str],
    /// Whoever is in the story is named all the time, so that says nothing.
    pub names: &'a [&'a str],
}

pub(super) struct Near {
    pub id: Uuid,
    pub score: f64,
    words: usize,
}

struct Counted {
    id: Uuid,
    length: f64,
    times: HashMap<String, f64>,
}

/// All that have something in common with the scene, the nearest first. Of equals,
/// the one that stands first in its book.
pub(super) fn nearest(pieces: &[(Uuid, String)], now: &Now) -> Vec<Near> {
    let mut common: HashSet<&str> = COMMON.split_whitespace().collect();
    let names: Vec<String> = now.names.iter().map(|name| name.to_lowercase()).collect();
    let parts = |name: &'_ String| -> Vec<String> {
        let mut parts = Vec::new();
        each_term(name, &HashSet::new(), |term| parts.push(term.to_owned()));
        parts
    };
    let names: HashSet<String> = names.iter().flat_map(parts).collect();

    let mut wanted: Vec<(String, f64)> = Vec::new();
    let mut known: HashSet<String> = HashSet::new();
    for (age, text) in now.newest.iter().enumerate() {
        let weight = if age == 0 { 1.0 } else { EARLIER };
        each_term(text, &common, |term| {
            if !names.contains(term) && known.insert(term.to_owned()) {
                wanted.push((term.to_owned(), weight));
            }
        });
    }
    if wanted.is_empty() || pieces.is_empty() {
        return Vec::new();
    }

    let mut holding: HashMap<&str, f64> = HashMap::new();
    let counted: Vec<Counted> = pieces
        .iter()
        .map(|(id, text)| {
            let (mut length, mut times) = (0.0, HashMap::new());
            each_term(text, &common, |term| {
                length += 1.0;
                if known.contains(term) {
                    *times.entry(term.to_owned()).or_insert(0.0) += 1.0;
                }
            });
            Counted {
                id: *id,
                length,
                times,
            }
        })
        .collect();
    for piece in &counted {
        for term in piece.times.keys() {
            *holding.entry(term.as_str()).or_insert(0.0) += 1.0;
        }
    }

    common.clear();
    let mut used: HashMap<String, f64> = HashMap::new();
    for text in now.older {
        let mut here = HashSet::new();
        each_term(text, &common, |term| {
            if known.contains(term) {
                here.insert(term.to_owned());
            }
        });
        for term in here {
            *used.entry(term).or_insert(0.0) += 1.0;
        }
    }

    let all = pieces.len() as f64;
    let rare = |holding: f64| (1.0 + (all - holding + 0.5) / (holding + 0.5)).ln();
    let messages = now.older.len() as f64 + 1.0;
    // From 1 for a word that is new in the story down to 0 for one in each message.
    let unusual = |term: &str| match now.older.is_empty() {
        true => 1.0,
        false => {
            let used = used.get(term).copied().unwrap_or_default() + 1.0;
            ((messages / used).ln() / messages.ln()).powi(2)
        }
    };
    let worth: Vec<(&str, f64)> = wanted
        .iter()
        .filter_map(|(term, weight)| {
            let rarity = rare(*holding.get(term.as_str())?) / rare(1.0);
            Some((term.as_str(), weight * rarity * unusual(term)))
        })
        .collect();
    let average = counted.iter().map(|piece| piece.length).sum::<f64>() / all;
    let mut near: Vec<Near> = counted
        .iter()
        .filter(|piece| !piece.times.is_empty())
        .map(|piece| {
            let length = f64::min(piece.length / f64::max(average, 1.0), LONG);
            let long = REPEATS * (1.0 - LENGTH + LENGTH * length);
            let hits = worth
                .iter()
                .filter_map(|(term, worth)| Some((worth, piece.times.get(*term)?)));
            Near {
                id: piece.id,
                score: hits
                    .map(|(worth, n)| worth * n * (REPEATS + 1.0) / (n + long))
                    .sum(),
                words: piece.times.len(),
            }
        })
        .collect();
    near.sort_by(|a, b| b.score.total_cmp(&a.score));
    near
}

/// Those that fit well enough to come in, the best first.
pub(super) fn that_fit(pieces: &[(Uuid, String)], now: &Now) -> Vec<Uuid> {
    let near = nearest(pieces, now);
    let best = near.first().map_or(0.0, |best| best.score);
    let least = f64::max(ENOUGH, best * BESIDE_THE_BEST);
    let near = near.iter().take(MOST);
    near.filter(|one| one.score >= least && one.words >= LEAST_WORDS)
        .map(|one| one.id)
        .collect()
}
