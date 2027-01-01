//! Notices when the story has overtaken a piece of lore, and writes below it what
//! holds now.
//!
//! No AI writes anything for this. What memory has just written down is compared with
//! the lore that is about the same: words find the pairs, a small model says whether
//! the lore is still right, and the memory's own sentence is what is added. The first
//! text stays above it, and the original in the collection stays as it is.
//!
//! In 68 made-up pairs this wording found 21 of 28 changes and 1 where there was none,
//! with our own scene director. Asked about the messages themselves in place of the
//! memories, it was wrong far more often. Change it only with new trials.

use std::collections::{HashMap, HashSet};

use inn_protocol::{
    AnswerOption, Because, BuiltInKind, KindRef, OWN_LIMITS, OwnBy, OwnChange, OwnContent, OwnKind,
    OwnPiece, OwnState, Piece, Private, Question, Reader, Section, Tidying,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use ts_rs::TS;
use uuid::Uuid;

use super::own::{BranchStep, holding_on, print_of};
use super::scene::{Story, usage_in};
use crate::macros::without_notes;
use crate::memory::recall::{COMMON, best_part, each_term};
use crate::private_debug;
use crate::text::estimate_tokens;

const ASK: &str = "How do these two records from the notes of a long story belong together?";
const OPTIONS: [(&str, &str); 3] = [
    (
        "same",
        "Both records say the same thing. One of them is not needed.",
    ),
    (
        "changed",
        "Both are about the same thing, but the story went on, and now only the second is true.",
    ),
    (
        "different",
        "Each record says something that the other does not. Both are needed.",
    ),
];
const CHANGED: usize = 1;
/// Below this, our own scene director was wrong too often.
const SURE: f32 = 0.5;

/// Most pairs at a time, about 130 tokens each.
const MOST: usize = 4;
/// Tokens of the lore in one of them.
const LORE: usize = 90;
/// Words that they must have in common. One is mostly chance.
const LEAST_WORDS: usize = 2;
/// Longer than this, it says more than what has changed.
const LONGEST: usize = 400;
/// What the added lines begin with.
const SINCE: &str = "Since then: ";
/// A piece with more of them needs a person to write it anew.
const MOST_ADDED: usize = 4;

/// Something that memory has just written down.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct NewFact {
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Who knows it, by id. None is everybody.
    pub known_by: Option<Vec<Uuid>>,
    /// The messages that it came from.
    pub because: Vec<Because>,
}

/// One question, whether a piece of lore is still right.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct LorePair {
    /// For a model that only chooses: what the question is about, as JSON, to be sent
    /// as it is.
    #[ts(as = "String")]
    pub state: Private<String>,
    pub question: Question,
    /// The same question for a model that writes, to ride along with a round of memory.
    /// Only for those who know the fact.
    #[ts(as = "String")]
    pub in_words: Private<String>,
    pub fact: NewFact,
    /// Not sent.
    pub piece: Uuid,
    pub section: Uuid,
}

/// What was answered to a [`LorePair`].
#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum PairAnswer {
    /// By a model that only chooses: how likely each option is.
    Likely(Vec<f32>),
    /// To [`LorePair::in_words`].
    Said(#[ts(as = "String")] Private<String>),
}

/// What a new version needs that this crate does not have.
#[derive(Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Writing {
    /// New ones, two for each pair.
    pub ids: Vec<Uuid>,
    /// Milliseconds since 1970.
    #[ts(type = "number")]
    pub now: u64,
    /// The answers come from a model that was measured, so that they may count without
    /// the person's yes.
    pub is_measured: bool,
}

private_debug!(NewFact, LorePair, PairAnswer, Writing);

/// The pairs worth asking about, the likeliest first. `story` holds the lore as it is on
/// this branch, from [`super::pieces_here`], and `own` every version there is.
///
/// Only lore that everybody may read is compared. What is meant for the narrator or one
/// character could be told of in the answer.
pub fn ask_about_lore(story: &Story, own: &[OwnPiece], facts: &[NewFact]) -> Vec<LorePair> {
    if story.roleplay.tidying == Tidying::Off {
        return Vec::new();
    }
    let common: HashSet<&str> = COMMON.split_whitespace().collect();
    let words = |text: &str| {
        let mut found = HashSet::new();
        each_term(text, &common, |term| {
            found.insert(term.to_owned());
        });
        found
    };
    let facts: Vec<(&NewFact, String, HashSet<String>)> = facts
        .iter()
        .filter(|fact| !fact.because.is_empty())
        .map(|fact| (fact, in_one_line(fact.text.expose())))
        .filter(|(_, line)| !line.is_empty() && line.chars().count() <= LONGEST)
        .map(|(fact, line)| {
            let words = words(&line);
            (fact, line, words)
        })
        .collect();
    if facts.is_empty() {
        return Vec::new();
    }

    let mut found = Vec::new();
    for piece in story.books.iter().flat_map(|book| &book.pieces) {
        let ais = own.iter();
        let ais = ais.filter(|one| one.piece == piece.id && one.by == OwnBy::Ai);
        let ais: Vec<&OwnPiece> = ais.filter(|one| one.short().is_none()).collect();
        // A second change would be made to a text that the first may still alter.
        let waits = ais.iter().any(|one| one.state == OwnState::Waits);
        // What a person made of such a line is theirs. In a version of ours, nobody
        // could tell it from our own.
        let ours = added_to(own, piece.id);
        let mut lines = added_lines(piece);
        if waits || !may_change(story, piece) || lines.any(|line| !ours.contains(line)) {
            continue;
        }
        for section in piece.sections.iter().filter(|one| is_open(one)) {
            let text = section.text.expose();
            let added = text.lines().filter(|line| line.starts_with(SINCE));
            if added.count() >= MOST_ADDED {
                continue;
            }
            let told = without_notes(text);
            if told.trim().is_empty() {
                continue;
            }
            let about = words(&format!("{} {told}", piece.name.expose()));
            for (fact, line, heard) in &facts {
                let shared = heard.intersection(&about).count();
                let was_said = ais.iter().filter_map(|one| one.piece_now());
                let mut was_said = was_said.flat_map(|piece| &piece.sections);
                let now = format!("{SINCE}{line}");
                // Also what the person has taken back: nobody is asked twice.
                let is_known = text.contains(line.as_str())
                    || was_said.any(|one| one.text.expose().contains(&now));
                if shared >= LEAST_WORDS && !is_known {
                    found.push((shared, piece, section, *fact, line));
                }
            }
        }
    }
    // Of equals, the one that stands first.
    found.sort_by_key(|(shared, ..)| std::cmp::Reverse(*shared));
    let mut seen = HashSet::new();
    found.retain(|(_, piece, _, _, line)| seen.insert((piece.id, line.as_str())));
    let pairs = found
        .into_iter()
        .filter_map(|(_, piece, section, fact, line)| {
            let heard = words(line);
            let worth = |part: &str| words(part).intersection(&heard).count() as f64;
            let text = in_one_line(&without_notes(section.text.expose()));
            let text = best_part(&text, LORE, &estimate_tokens, worth)?;
            let lore = format!("{}: {text}", in_one_line(piece.name.expose()));
            let state = json!({ "first record": lore, "second record, written later": line });
            let options = OPTIONS.map(|(name, about)| AnswerOption {
                name: name.to_owned().into(),
                about: Some(about.to_owned().into()),
            });
            Some(LorePair {
            state: state.to_string().into(),
            question: Question {
                ask: ASK.to_owned().into(),
                options: options.into(),
            },
            in_words: format!(
                "Record A: \"{lore}\" Record B, later: \"{line}\" Did what B tells change A, so \
                 that a part of A is wrong now? Plans, lies, tries and additions change \
                 nothing. \"yes\" or \"no\""
            )
            .into(),
            fact: fact.clone(),
            piece: piece.id,
            section: section.id,
        })
        });
    pairs.take(MOST).collect()
}

/// The versions to write, for [`super::add_own`], each a change of its own. `answers` go
/// with `asked`; one that is missing says nothing.
///
/// One counts at once only if the story lets an AI change lore by itself, the model was
/// measured, and everybody in the story knows what has happened: everybody reads the
/// lore. Else it waits for the person's yes.
pub fn lore_since(
    story: &Story,
    own: &[OwnPiece],
    asked: &[LorePair],
    answers: &[Option<PairAnswer>],
    writing: &Writing,
) -> Vec<OwnPiece> {
    let saved = &story.roleplay;
    if saved.tidying == Tidying::Off {
        return Vec::new();
    }
    let steps: Vec<BranchStep> = story
        .branch
        .iter()
        .map(|message| BranchStep {
            id: message.id,
            revision: message.revision,
            hidden: message.hidden,
        })
        .collect();
    let mut written: Vec<OwnPiece> = Vec::new();
    let mut ids = writing.ids.iter().copied();
    for (pair, answer) in asked.iter().zip(answers) {
        if !answer.as_ref().is_some_and(says_changed)
            || written.iter().any(|one| one.piece == pair.piece)
        {
            continue;
        }
        let mut all = story.books.iter();
        let found = all.find_map(|from| {
            let mut pieces = from.pieces.iter();
            Some((from.book.id, pieces.find(|one| one.id == pair.piece)?))
        });
        // It can have changed while the model was asked.
        let Some((book, piece)) = found.filter(|(_, piece)| may_change(story, piece)) else {
            continue;
        };
        // What it is made from holds only as long as the messages behind that do.
        let before = holding_on(&steps, own, piece.id);
        let mut because = pair.fact.because.clone();
        for one in before.iter().flat_map(|before| &before.because) {
            if !because.iter().any(|new| new.message == one.message) {
                because.push(*one);
            }
        }
        if because.len() > OWN_LIMITS.because as usize {
            continue;
        }
        let stands = because.iter().all(|one| {
            let mut steps = steps.iter();
            steps
                .any(|step| step.id == one.message && step.revision == one.revision && !step.hidden)
        });
        let last = steps.iter().rev();
        let mut last = last.filter(|step| because.iter().any(|one| one.message == step.id));
        let (true, Some(from)) = (stands, last.next()) else {
            continue;
        };
        let mut now = piece.clone();
        let section = now.sections.iter_mut();
        let mut section = section.filter(|one| is_open(one));
        let Some(section) = section.find(|one| one.id == pair.section) else {
            continue;
        };
        let line = in_one_line(pair.fact.text.expose());
        section.text = format!("{}\n{SINCE}{line}", section.text.expose().trim_end()).into();
        now.picture = None;
        now.for_story = false;
        now.left_empty = Vec::new();
        now.drafted_from_private = true;
        let (Some(id), Some(change)) = (ids.next(), ids.next()) else {
            break;
        };
        let everybody_knows = unaware(story, &pair.fact).is_empty();
        let counts = saved.tidying == Tidying::ByItself && writing.is_measured && everybody_knows;
        written.push(OwnPiece {
            id,
            piece: piece.id,
            what: OwnKind::Lore,
            book: (book != saved.id).then_some(book),
            now: OwnContent::Piece(Box::new(now)),
            own_picture: false,
            from: Some(from.id),
            turn: 0,
            change,
            written: writing.now,
            by: OwnBy::Ai,
            state: match counts {
                true => OwnState::Holds,
                false => OwnState::Waits,
            },
            did: Some(OwnChange::Updated),
            because,
            original: match before {
                Some(before) => before.original.clone(),
                None => Some(print_of(piece)),
            },
            gone: Vec::new(),
        });
    }
    written
}

/// Whether a change that rests on what memory wrote down still may stand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct LoreCheck {
    pub change: Uuid,
    /// The memory was deleted, taken back or corrected since, so the change has to be
    /// taken back as well.
    pub is_gone: bool,
    /// Who is in the story and does not know it, by id. While there is anybody, it may
    /// only wait for a yes, and the yes has to make them know the memory.
    pub unaware: Vec<Uuid>,
    /// The places among the facts of those that somebody does not know.
    pub untold: Vec<usize>,
}

/// Looks again at everything that [`lore_since`] added and that rests on this branch.
/// `facts` is all that memory holds now, and never only a part of it. Ask before every
/// prompt: somebody can have joined the story, or the person deleted the memory, and
/// everybody is sent the lore.
///
/// This is for the list of what was changed. What may be read goes by
/// [`lore_that_stands`].
pub fn check_lore(story: &Story, own: &[OwnPiece], facts: &[NewFact]) -> Vec<LoreCheck> {
    let is_here = |one: &Because| {
        let mut branch = story.branch.iter();
        branch.any(|message| {
            message.id == one.message && message.revision == one.revision && !message.hidden
        })
    };
    let lines: Vec<(String, &NewFact)> = facts
        .iter()
        .map(|fact| (in_one_line(fact.text.expose()), fact))
        .collect();
    let ours = own.iter().filter(|one| {
        is_update(one) && one.state != OwnState::Undone && one.because.iter().all(is_here)
    });
    let checked = ours.filter_map(|one| {
        // A line that an earlier change brought is looked at with that one. Otherwise a
        // change that only stands above it would go with its memory. One that says nothing
        // new at all brings what an earlier one had again, also after a no to that.
        let before = own
            .iter()
            .filter(|other| other.piece == one.piece && other.turn < one.turn && is_update(other));
        let before: Vec<&Piece> = before.filter_map(|other| other.piece_now()).collect();
        let had: HashSet<&str> = before.iter().copied().flat_map(text_lines).collect();
        let says_new = text_lines(one.piece_now()?).any(|line| !had.contains(line));
        let before: HashSet<&str> = before.into_iter().flat_map(added_lines).collect();
        let all: Vec<&str> = added_lines(one.piece_now()?).collect();
        let its_own = all.iter().copied().filter(|line| !before.contains(line));
        let its_own: Vec<&str> = its_own.collect();
        let added = if its_own.is_empty() && !says_new {
            all
        } else {
            its_own
        };
        let mut check = LoreCheck {
            change: one.change,
            is_gone: false,
            unaware: Vec::new(),
            untold: Vec::new(),
        };
        for line in added {
            // Of two that say the same, the one that more people know.
            let same = lines.iter().enumerate();
            let same = same.filter(|(_, (text, _))| text == line);
            let same = same.map(|(at, (_, fact))| (at, unaware(story, fact)));
            match same.min_by_key(|(_, unaware)| unaware.len()) {
                Some((_, unaware)) if unaware.is_empty() => {}
                Some((at, unaware)) => {
                    check.untold.push(at);
                    check.unaware.extend(unaware);
                }
                None => check.is_gone = true,
            }
        }
        check.unaware.sort_unstable();
        check.unaware.dedup();
        Some(check)
    });
    checked.collect()
}

/// Every version there is, without the lines from a memory that may not be read here: the
/// memory is gone, somebody in the story does not know it, or the person has undone the
/// change. Work out the pieces of a story from these. `facts` is as for [`check_lore`].
///
/// A person's own version was made from the whole text, so such a line can stand there
/// too. Where they changed its words, it is theirs and stays.
pub fn lore_that_stands(story: &Story, own: &[OwnPiece], facts: &[NewFact]) -> Vec<OwnPiece> {
    let known: HashSet<String> = facts
        .iter()
        .filter(|fact| unaware(story, fact).is_empty())
        .map(|fact| in_one_line(fact.text.expose()))
        .collect();
    let mut out: HashMap<Uuid, HashSet<&str>> = HashMap::new();
    for one in own.iter().filter(|one| is_update(one)) {
        let lines = out.entry(one.piece).or_default();
        lines.extend(one.piece_now().into_iter().flat_map(added_lines));
    }
    for (piece, lines) in &mut out {
        let counting = own.iter().filter(|one| one.piece == *piece);
        let counting = counting.filter(|one| is_update(one) && one.state != OwnState::Undone);
        let counting = counting.filter_map(|one| one.piece_now());
        let counting: HashSet<&str> = counting.flat_map(added_lines).collect();
        lines.retain(|line| !(known.contains(*line) && counting.contains(line)));
    }
    let mut stands = own.to_vec();
    for one in &mut stands {
        let Some(lines) = out.get(&one.piece).filter(|lines| !lines.is_empty()) else {
            continue;
        };
        let OwnContent::Piece(piece) = &mut one.now else {
            continue;
        };
        for section in &mut piece.sections {
            let text = section.text.expose();
            let is_out = |line: &str| added_line(line).is_some_and(|line| lines.contains(line));
            if text.lines().any(is_out) {
                let left: Vec<&str> = text.lines().filter(|line| !is_out(line)).collect();
                section.text = left.join("\n").into();
            }
        }
    }
    stands
}

/// Written by [`lore_since`].
pub(super) fn is_update(one: &OwnPiece) -> bool {
    one.by == OwnBy::Ai && one.did == Some(OwnChange::Updated)
}

/// The lines from memories in a piece, without what they begin with.
pub(super) fn added_lines(piece: &Piece) -> impl Iterator<Item = &str> {
    let sections = piece.sections.iter();
    sections.flat_map(|one| one.text.expose().lines().filter_map(added_line))
}

fn text_lines(piece: &Piece) -> impl Iterator<Item = &str> {
    let sections = piece.sections.iter();
    sections.flat_map(|one| one.text.expose().lines().map(str::trim))
}

fn added_line(line: &str) -> Option<&str> {
    line.trim().strip_prefix(SINCE).map(str::trim)
}

/// All that we have ever added to this piece here.
fn added_to(own: &[OwnPiece], piece: Uuid) -> HashSet<&str> {
    let ours = own
        .iter()
        .filter(|one| one.piece == piece && is_update(one));
    let ours = ours.filter_map(|one| one.piece_now());
    ours.flat_map(added_lines).collect()
}

/// Who is in the story, on stage or not, and does not know this.
fn unaware(story: &Story, fact: &NewFact) -> Vec<Uuid> {
    let Some(known) = &fact.known_by else {
        return Vec::new();
    };
    let saved = &story.roleplay;
    let cast = saved.cast.iter().map(|member| member.piece);
    let all = cast.chain(saved.personas.iter().map(|one| one.id));
    all.filter(|id| !known.contains(id)).collect()
}

/// An event has its own way to go on, and a secret is not for everybody.
fn may_change(story: &Story, piece: &Piece) -> bool {
    let is_event = piece.kind == KindRef::BuiltIn(BuiltInKind::Event);
    usage_in(&story.roleplay, piece).enabled && !piece.spoiler && piece.plan.is_none() && !is_event
}

fn is_open(section: &Section) -> bool {
    section.reader == Reader::Everyone
        && !section.locked
        && !section.text.expose().trim().is_empty()
}

fn says_changed(answer: &PairAnswer) -> bool {
    match answer {
        PairAnswer::Likely(likely) => {
            let is_sound =
                likely.len() == OPTIONS.len() && likely.iter().all(|one| (0.0..=1.0).contains(one));
            is_sound && likely[CHANGED] >= SURE
        }
        PairAnswer::Said(said) => {
            let said = said.expose().to_lowercase();
            // Some models write down what they think before it.
            let said = said.rsplit("</think>").next().unwrap_or_default();
            let mut words = said.split(|c: char| !c.is_alphanumeric());
            words.find(|word| !word.is_empty()) == Some("yes")
        }
    }
}

fn in_one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests;
