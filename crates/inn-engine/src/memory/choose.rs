//! Picks what goes in the next prompt.

use std::collections::{BTreeSet, HashMap};

use inn_protocol::Importance;
use serde::Serialize;
use ts_rs::TS;

use super::book::{Kind, Knowers, Wording};
use super::request::{Limits, PieceRef, names, shorten, when_and_where};
use super::text::{Haystack, one_line, sentences, short_name, words};
use super::view::{Remembered, Version, View};
use crate::private_debug;

/// Who the prompt is for.
#[derive(Clone, Copy)]
pub enum Viewer<'a> {
    /// This character, who is told only what they know.
    Character(&'a str),
    /// A character who turned out to be the same as others, by all ids: their own
    /// first. They know what any of them knew.
    Joined(&'a [String]),
    /// The narrator, alone or beside a cast. It is told everything, with a note
    /// on who knows it.
    Narrator,
}

/// What is going on right now.
#[derive(Clone, Copy)]
pub struct Moment<'a> {
    /// The cast, the persona and the lore of this roleplay.
    pub pieces: &'a [PieceRef],
    /// Ids of the characters present, and of the place if it is a piece.
    pub stage: &'a [String],
    /// The last few messages, without hidden or out of character ones.
    pub recent: &'a str,
    /// The place on the branch of the oldest message that is still in the
    /// prompt word for word. Summaries of later ones would repeat it.
    pub history_from: Option<usize>,
}

/// A memory for the prompt.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, rename = "ChosenMemory", export_to = "../engine/types/")]
pub struct Chosen {
    pub memory: String,
    /// One line.
    pub text: String,
    pub pinned: bool,
}

private_debug!(Viewer<'_>, Moment<'_>, Chosen);

impl Viewer<'_> {
    pub(super) fn knows(&self, version: &Version) -> bool {
        match self {
            Self::Character(who) => version.wording.known_by.include(who),
            Self::Joined(all) => {
                let known_by = &version.wording.known_by;
                // The user has said that they do not know it, whoever else they are.
                let is_not_theirs = all.first().is_some_and(|who| version.is_forgotten_by(who));
                !is_not_theirs && all.iter().any(|who| known_by.include(who))
            }
            Self::Narrator => true,
        }
    }
}

/// One place in a prompt. The number is how much it matters.
type Ranked<'v, 'a> = (u32, &'v Remembered<'a>, &'v Version<'a>);

/// Leaves out what another memory in the same prompt says as well, word for word. The
/// longer of the two takes the better place. Nothing is stored, so both stay on the
/// screen, and somebody who knows only one of them is told that one.
fn without_doubles<'v, 'a>(ranked: Vec<Ranked<'v, 'a>>) -> Vec<Ranked<'v, 'a>> {
    let mut kept: Vec<(Ranked, Option<Said>)> = Vec::new();
    for one in ranked {
        let (_, memory, version) = one;
        let counts = version.kind != Kind::Summary && !version.apart;
        let said = counts.then(|| Said::new(version));
        let is_theirs = memory.pinned || memory.locked;
        if let Some(said) = &said {
            let is_said = |(_, other): &(Ranked, Option<Said>)| {
                other.as_ref().is_some_and(|other| said.is_in(other))
            };
            if !is_theirs && kept.iter().any(is_said) {
                continue;
            }
            let says = |((_, memory, _), other): &&mut (Ranked, Option<Said>)| {
                let is_theirs = memory.pinned || memory.locked;
                !is_theirs && other.as_ref().is_some_and(|other| other.is_in(said))
            };
            if let Some(place) = kept.iter_mut().find(says) {
                *place = (one, Some(said.clone()));
                continue;
            }
        }
        kept.push((one, said));
    }
    kept.into_iter().map(|(ranked, _)| ranked).collect()
}

/// What a memory says, to compare it with another.
#[derive(Clone)]
struct Said {
    title: String,
    about: BTreeSet<String>,
    /// None for everyone.
    known_by: Option<BTreeSet<String>>,
    sentences: Vec<String>,
    /// Where in the story it was learned.
    end: usize,
}

impl Said {
    /// Under another title, this many words have to be the same.
    const ENOUGH: usize = 8;

    fn new(version: &Version) -> Self {
        let wording: &Wording = &version.wording;
        let all = sentences(&wording.text).into_iter().map(words);
        let about = wording.about.iter().map(|name| words(name));
        Self {
            title: words(&wording.title),
            about: about.collect(),
            known_by: match &wording.known_by {
                Knowers::Everyone => None,
                Knowers::Only(ids) => Some(ids.iter().cloned().collect()),
            },
            end: version.end,
            sentences: all.filter(|one| !one.is_empty()).collect(),
        }
    }

    /// Not if this is the newer one: between the two it may have been otherwise. Whole
    /// sentences only: "the lantern is lit" is also in "Nobody thinks that the
    /// lantern is lit". Without a name on both sides, "It is broken" could be anything.
    fn is_in(&self, other: &Self) -> bool {
        let count = |text: &String| text.split(' ').count();
        self.end <= other.end
            && self.known_by == other.known_by
            && self.about == other.about
            && (self.title == other.title
                || !self.about.is_empty()
                    && self.sentences.iter().map(count).sum::<usize>() >= Self::ENOUGH)
            && !self.sentences.is_empty()
            && self
                .sentences
                .iter()
                .all(|one| other.sentences.contains(one))
    }
}

impl<'a> View<'a> {
    /// The memories that matter now, most important first, so that a prompt
    /// with too little room can drop from the end. Pinned ones lead.
    ///
    /// `limits` is about what the prompt has for memories. When they do not fit,
    /// those about minor pieces are shortened first, and then those left out
    /// that find no more room.
    pub fn choose(&self, viewer: Viewer, moment: &Moment, limits: Limits) -> Vec<Chosen> {
        let replaced = self.hidden(viewer, false);
        let mut ranked: Vec<_> = self
            .rank(moment, |memory| {
                seen_by(memory, viewer)
                    .filter(|_| memory.pinned || !replaced.contains(memory.id))
                    .filter(|version| {
                        let repeats = version.kind == Kind::Summary
                            && moment
                                .history_from
                                .is_some_and(|from| version.start >= from);
                        // One the user wrote has no place in the story.
                        memory.pinned || version.run.is_none() || !repeats
                    })
            })
            .into_iter()
            .filter(|(score, memory, _)| *score > 0 || memory.pinned)
            .collect();
        ranked.sort_by_key(|(_, memory, _)| !memory.pinned);
        let ranked = without_doubles(ranked);
        // Importance decides the order, so summaries say where they belong.
        let mut parts: Vec<_> = ranked
            .iter()
            .filter(|(_, _, version)| version.kind == Kind::Summary)
            .map(|(_, memory, version)| (version.start, memory.id))
            .collect();
        parts.sort_unstable();
        let importance = by_id(moment.pieces);
        let mut minor = Vec::new();
        let mut chosen: Vec<Chosen> = ranked
            .into_iter()
            .map(|(_, memory, version)| {
                let theirs = memory.pinned || memory.locked || version.kind == Kind::Summary;
                minor.push(!theirs && matters(version, &importance) < Importance::Standard);
                let mut text = line(memory, version, viewer, moment.pieces);
                let part = (version.start, memory.id);
                if let Ok(at) = parts.binary_search(&part)
                    && version.kind == Kind::Summary
                {
                    let mut when = when_and_where(version.stamps);
                    if !when.is_empty() {
                        when = format!(" ({when})");
                    }
                    text = format!("Story part {} of {}{when}: {text}", at + 1, parts.len());
                }
                Chosen {
                    memory: memory.id.to_owned(),
                    text,
                    pinned: memory.pinned,
                }
            })
            .collect();

        let mut costs: Vec<usize> = chosen.iter().map(|c| (limits.count)(&c.text) + 2).collect();
        if costs.iter().sum::<usize>() > limits.tokens {
            for at in (0..chosen.len()).filter(|at| minor[*at]) {
                chosen[at].text = first_sentence(&chosen[at].text);
                costs[at] = (limits.count)(&chosen[at].text) + 2;
            }
        }
        let mut left = limits.tokens;
        let mut fitting = Vec::new();
        for (mut chosen, mut cost) in chosen.into_iter().zip(costs) {
            // A pinned one that is larger than all the room must not vanish, and
            // must not push out everything else.
            let most = limits.tokens / 2;
            if chosen.pinned && cost > limits.tokens {
                chosen.text = shorten(&chosen.text, most.saturating_sub(2), limits.count);
                cost = (limits.count)(&chosen.text) + 2;
            }
            if cost <= left {
                left -= cost;
                fitting.push(chosen);
            }
        }
        fitting
    }

    /// Scores what `pick` lets through, best first. Zero means that nothing
    /// ties it to the moment.
    pub(super) fn rank<'v>(
        &'v self,
        moment: &Moment,
        pick: impl Fn(&'v Remembered<'a>) -> Option<&'v Version<'a>>,
    ) -> Vec<(u32, &'v Remembered<'a>, &'v Version<'a>)> {
        let recent = Haystack::new(moment.recent);
        let named: Vec<&str> = moment
            .pieces
            .iter()
            .filter(|piece| is_named(piece, &recent))
            .map(|piece| piece.id.as_str())
            .collect();
        let mut ranked: Vec<_> = self
            .memories
            .iter()
            .filter_map(|memory| Some((0, memory, pick(memory)?)))
            .collect();
        // Newest first, which also settles ties below.
        ranked.sort_by(|a, b| (b.2.end, b.2.start, a.1.id).cmp(&(a.2.end, a.2.start, b.1.id)));
        let importance = by_id(moment.pieces);
        let mut newer_summaries = 0;
        for (score, _, version) in &mut ranked {
            *score = if version.kind == Kind::Summary {
                match version.level {
                    0 => {
                        newer_summaries += 1;
                        90_u32.saturating_sub(20 * (newer_summaries - 1)).max(30)
                    }
                    level => 45 + u32::from(level.min(3)),
                }
            } else {
                // Importance shifts what already fits the moment. By itself it
                // does not make a memory fit.
                let score = fact_score(version, moment.stage, &named, &recent);
                score * (2 + matters(version, &importance) as u32) / 4
            };
        }
        ranked.sort_by_key(|(score, ..)| std::cmp::Reverse(*score));
        ranked
    }
}

fn by_id(pieces: &[PieceRef]) -> HashMap<&str, Importance> {
    let pieces = pieces.iter();
    pieces
        .map(|piece| (piece.id.as_str(), piece.importance))
        .collect()
}

/// The importance of the most important piece a memory is about.
fn matters(version: &Version, importance: &HashMap<&str, Importance>) -> Importance {
    let pieces = version.wording.pieces.iter();
    let known = pieces.filter_map(|id| importance.get(id.as_str()).copied());
    known.max().unwrap_or_default()
}

/// Up to the end of the first sentence that is not just an abbreviation.
fn first_sentence(text: &str) -> String {
    const SHORTEST: usize = 40;
    let mut ends = text.char_indices().filter(|(at, c)| {
        let after = &text[at + c.len_utf8()..];
        matches!(c, '。' | '！' | '？')
            || (*at >= SHORTEST && matches!(c, '.' | '!' | '?') && after.starts_with(' '))
    });
    match ends.next() {
        Some((at, c)) => text[..at + c.len_utf8()].to_owned(),
        None => text.to_owned(),
    }
}

fn seen_by<'v, 'a>(memory: &'v Remembered<'a>, viewer: Viewer) -> Option<&'v Version<'a>> {
    match viewer {
        Viewer::Character(who) => memory.known_to(who),
        Viewer::Joined(_) => {
            let mut versions = memory.versions.iter().rev();
            versions.find(|version| version.stands() && viewer.knows(version))
        }
        Viewer::Narrator => memory.current(),
    }
}

fn is_named(piece: &PieceRef, text: &Haystack) -> bool {
    text.has(&piece.name)
        || piece.other_names.iter().any(|name| text.has(name))
        || short_name(&piece.name).is_some_and(|name| text.has(&name))
}

fn fact_score(version: &Version, stage: &[String], named: &[&str], recent: &Haystack) -> u32 {
    let wording = &version.wording;
    let present = wording.pieces.iter().filter(|id| stage.contains(id));
    let mentioned = wording.pieces.iter().any(|id| named.contains(&id.as_str()));
    let subject = recent.has(&wording.title) || (wording.about.iter()).any(|name| recent.has(name));
    let keywords = wording.keywords.iter().filter(|word| recent.has(word));
    let mut score = 25 * present.count().min(2) as u32
        + 20 * keywords.count().min(3) as u32
        + if subject || mentioned { 50 } else { 0 };
    // A bond matters most when both sides are in the scene.
    let together = wording.pieces.len() > 1 && wording.pieces.iter().all(|id| stage.contains(id));
    if version.kind == Kind::Relationship && together {
        score += 20;
    }
    // These can matter without naming anyone in the scene.
    if version.run.is_none() || version.edited {
        score.max(10)
    } else if version.kind == Kind::Event {
        score.max(5)
    } else {
        score
    }
}

/// The text of a memory for one reader, with what each wording added.
pub(super) fn told_text(memory: &Remembered, knows: impl Fn(&Version) -> bool) -> String {
    let told = memory.told(knows).into_iter();
    told.map(|version| one_line(&version.wording.text, usize::MAX))
        .collect::<Vec<_>>()
        .join(" Later: ")
}

fn line(memory: &Remembered, version: &Version, viewer: Viewer, pieces: &[PieceRef]) -> String {
    let wording = &version.wording;
    let text = told_text(memory, |version| viewer.knows(version));
    let mut line = String::new();
    // A title that says nothing new is left out.
    let repeats = words(&text).starts_with(&words(&wording.title));
    if version.kind != Kind::Summary && !repeats {
        line = one_line(&wording.title, usize::MAX) + ": ";
    }
    line += &text;
    // A fact may have changed since. The time says how old it is.
    let time = version
        .stamps
        .last()
        .map_or("", |stamp| stamp.time.expose());
    if version.kind != Kind::Summary && !time.is_empty() {
        line += &format!(" (as of {time})");
    }
    if let (Viewer::Narrator, Knowers::Only(ids)) = (viewer, &wording.known_by) {
        let known_by = names(ids, pieces);
        if ids.is_empty() {
            line += " (no character knows this)";
        } else if version.kind != Kind::Summary && !known_by.is_empty() {
            line += &format!(" (known to {})", known_by.join(", "));
        }
    }
    line
}
