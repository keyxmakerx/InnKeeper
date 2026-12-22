//! Lets the small AI that directs a scene pick lore that fits it, from a short list
//! of what [`super::near`] found, also where that is not sure enough by itself.
//!
//! One answer serves every voice, so the request holds only messages that everybody
//! who is there has heard, and only what everybody may read. Nobody waits for it: it
//! is asked after a message, and counts from the next reply on.
//!
//! In 83 made-up scenes this wording found 52 of 62 pieces that were wanted and 2
//! that were not, and 33 when the scene had gone on by one message since. Change it
//! only with new trials.

use std::collections::HashSet;

use inn_protocol::{AnswerOption, Piece, Question, Usage};
use serde::{Deserialize, Serialize};
use serde_json::json;
use ts_rs::TS;
use uuid::Uuid;

use super::Audience;
use super::apart::as_seen;
use super::near::nearest;
use super::scene::{Story, Telling, with_plain_players, words_of};
use crate::lore::{PieceScan, come_in};
use crate::memory::recall::{COMMON, NEWEST, best_part, each_term};
use crate::text::estimate_tokens;
use crate::turns::direct::{NARRATOR, end_of, own_name};
use crate::work::Work;
use crate::{LorePiece, Macros, Presence, private_debug};

const ASK: &str =
    "Which background knowledge matters for what happens or is talked about in the last message?";
const NONE: &str = "none of these";
const NONE_ABOUT: &str = "Nothing in the list has to do with what happens in the messages";

/// More to choose from finds hardly more.
const MOST_IN_LIST: usize = 8;
/// Tokens of the list, of each piece in it, and of the messages.
const LIST: usize = 600;
const EACH: usize = 90;
const MESSAGES: usize = 300;
/// What it finds less likely than this was as often wrong as right.
const SURE: f32 = 0.25;
const MOST_CHOSEN: usize = 2;
/// More messages than the scene director's other questions have room for.
const SHOWN_BY_OTHERS: usize = 60;

/// One request to a model that only chooses.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct LoreQuestion {
    /// What the question is about: JSON, to be sent as it is.
    pub state: String,
    pub question: Question,
    /// What the options mean, without the last one, which is none of them. Not sent.
    pub pieces: Vec<Uuid>,
    /// The message that it was asked about. Not sent.
    pub about: Uuid,
    /// The messages in it. Not sent.
    pub shows: Vec<Uuid>,
    /// The messages that count as shown if it goes into one request with the scene
    /// director's other questions. None if it may not: if somebody who is there has
    /// missed one of them, or if one of those there is a spoiler. The answer could tell
    /// of it. Not sent.
    pub joins: Option<Vec<Uuid>>,
}

private_debug!(LoreQuestion);

/// None if there is nothing to choose from, if the story has this switched off, or if
/// somebody who is there has not heard the newest message.
pub fn ask_which_lore(story: &Story) -> Option<LoreQuestion> {
    let story = as_seen(story, Audience::Narrator);
    let story = &*with_plain_players(&story);
    let saved = &story.roleplay;
    if !saved.lore_fits {
        return None;
    }
    let stage = saved.cast.iter();
    let stage = stage.filter(|member| member.place == Presence::Stage);
    let there: Vec<Uuid> = stage
        .map(|member| member.piece)
        .chain([saved.playing])
        .collect();
    let (telling, open, gap) = Telling::for_everybody(story, &there);
    let newest = open.first()?;

    let may_fit = telling.may_fit();
    let texts: Vec<(Uuid, String)> = may_fit
        .iter()
        .map(|(piece, text)| (piece.id, text.clone()))
        .collect();
    let names = telling.names();
    let near = nearest(&texts, &telling.now(&names));

    // What its words bring in needs no choosing.
    let lines: Vec<String> = open
        .iter()
        .rev()
        .take(NEWEST)
        .map(|one| one.said())
        .collect();
    let macros = Macros {
        char: String::new(),
        user: String::new(),
        turn_seed: 0,
        chat_seed: 0,
    };
    let pieces: Vec<LorePiece> = may_fit
        .iter()
        .map(|(piece, _)| LorePiece {
            id: piece.id,
            title: String::new(),
            texts: Vec::new(),
            usage: Usage {
                words: words_of(piece, telling.usage(piece)),
                ..telling.usage(piece).clone()
            },
            importance: piece.importance,
            links: Vec::new(),
            char: None,
            spot: None,
            now: false,
            fits: None,
        })
        .collect();
    let scan = PieceScan {
        pieces: &pieces,
        links: &[],
        lines: &lines,
        place: "",
        budget: 0,
        macros: &macros,
    };
    let called = come_in(&scan, &Work::new());
    let is_called = |id: Uuid| {
        let at = pieces.iter().position(|piece| piece.id == id);
        at.is_some_and(|at| called[at])
    };

    let common = COMMON.split_whitespace().collect();
    let mut heard = HashSet::new();
    for text in open.iter().take(NEWEST) {
        each_term(text.text, &common, |term| {
            heard.insert(term.to_owned());
        });
    }
    let mut taken = vec![NONE.to_owned()];
    let mut left = LIST;
    let mut options = Vec::new();
    let mut ids = Vec::new();
    let near = near.iter().filter(|one| !is_called(one.id));
    for one in near.take(MOST_IN_LIST) {
        let (piece, _) = may_fit.iter().find(|(piece, _)| piece.id == one.id)?;
        let about = telling.in_short(piece);
        let worth = |text: &str| {
            let mut hits = 0.0;
            each_term(text, &common, |term| {
                hits += f64::from(u8::from(heard.contains(term)));
            });
            hits
        };
        let Some(about) = best_part(&about, EACH, &estimate_tokens, worth) else {
            continue;
        };
        let cost = estimate_tokens(&about) + estimate_tokens(piece.name.expose()) + 4;
        let Some(rest) = left.checked_sub(cost) else {
            break;
        };
        left = rest;
        options.push(AnswerOption {
            name: own_name(piece.name.expose(), &mut taken).into(),
            about: Some(about.into()),
        });
        ids.push(piece.id);
    }
    if ids.is_empty() {
        return None;
    }
    options.push(AnswerOption {
        name: NONE.to_owned().into(),
        about: Some(NONE_ABOUT.to_owned().into()),
    });

    let mut left = MESSAGES;
    let mut messages = Vec::new();
    let mut shows = Vec::new();
    for one in open.iter().take(NEWEST) {
        // The narrator's messages have no name.
        let speaker = match one.name.trim() {
            "" => NARRATOR,
            name => name,
        };
        let around = estimate_tokens(speaker) + 10;
        let whole = one.text.split_whitespace().collect::<Vec<_>>().join(" ");
        let text = match messages.is_empty() {
            true => end_of(whole, left.saturating_sub(around)),
            false => whole,
        };
        let cost = around + estimate_tokens(&text);
        if cost > left && !messages.is_empty() {
            break;
        }
        left = left.saturating_sub(cost);
        messages.push(json!({ "speaker": speaker, "text": text }));
        shows.push(one.id);
    }
    messages.reverse();
    let is_there = |piece: &&Piece| there.contains(&piece.id);
    let a_secret_is_there = || {
        let mut people = story.characters.iter().filter(is_there);
        people.any(|piece| piece.spoiler)
    };
    let all_heard = gap.is_none_or(|gap| gap >= SHOWN_BY_OTHERS);
    let by_others = open.iter().take(SHOWN_BY_OTHERS).map(|one| one.id);
    let joins = (all_heard && !a_secret_is_there()).then(|| by_others.collect());
    Some(LoreQuestion {
        state: json!({ "messages": messages }).to_string(),
        question: Question {
            ask: ASK.to_owned().into(),
            options,
        },
        pieces: ids,
        about: newest.id,
        shows,
        joins,
    })
}

/// For [`crate::story::ChosenLore`], the likeliest first. Anything that is not a likelihood for
/// each option chooses nothing.
pub fn read_which_lore(question: &LoreQuestion, answer: Option<&[f32]>) -> Vec<Uuid> {
    let is_sound = |answer: &&[f32]| {
        answer.len() == question.pieces.len() + 1
            && answer.iter().all(|likely| (0.0..=1.0).contains(likely))
    };
    let Some(answer) = answer.filter(is_sound) else {
        return Vec::new();
    };
    let mut chosen: Vec<(Uuid, f32)> = question
        .pieces
        .iter()
        .copied()
        .zip(answer.iter().copied())
        .collect();
    chosen.retain(|(_, likely)| *likely >= SURE);
    chosen.sort_by(|(_, a), (_, b)| b.total_cmp(a));
    chosen.truncate(MOST_CHOSEN);
    chosen.into_iter().map(|(id, _)| id).collect()
}

#[cfg(test)]
mod tests;
