//! What events do when a message is added. No AI takes part, unless the user wants a
//! described point watched for: then the scene director is asked whether the story has
//! come to it.

use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::HashMap;

use inn_protocol::{EventChange, EventState, Piece, Question, SavedMessage, Start, Triggers};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;
use uuid::Uuid;

use super::Audience;
use super::apart::{as_seen, on_stage};
use super::clock::{Clock, StoryTime, clocks};
use super::events::{EventTurn, Moment, Reached, advance_events, event_states, may_start};
use super::scene::{Story, scene_for, untold};
use crate::lore::calls_in;
use crate::macros::without_notes;
use crate::memory::text::one_line;
use crate::random::Random;
use crate::talk::{Closeness, closeness, is_close};
use crate::turns::direct::NARRATOR;
use crate::work::Work;
use crate::{Macros, private_debug};

/// With these words our own small model found 9 of 9 points that made-up scenes had
/// come to, and none of 9 that they only spoke of. Change them only with new trials.
const ASK: &str = "Has this happened by the end of the last message: ";
const SURE: f32 = 0.4;
/// More would crowd out who speaks next.
const MOST_WATCHED: usize = 3;
/// The messages that go with them when nothing else is asked.
pub(super) const NEWEST: usize = 3;
const EACH_MESSAGE: usize = 1200;
pub(super) const LONGEST_POINT: usize = 200;

/// The points that the user wants watched for, as questions for the scene director
/// to go with its others. They hold what only the narrator knows, so nothing of them
/// may reach a voice.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Watched {
    /// What the questions are about, for a request of their own: JSON, to be sent as
    /// it is. The scene director's other questions have more of the story with them.
    pub state: String,
    pub questions: Vec<Question>,
    /// What a yes means, one for each question. Not sent.
    pub means: Vec<Reached>,
}

private_debug!(Watched);

/// The changes to store with the newest message of `story`, after those that it has.
/// None of them if that message is no part of the story.
///
/// `story` ends with the message on its own branch, so another version of a reply, or
/// going back, counts from there. While a group is apart, only what this group has
/// heard counts, or an event would tell one place what was said in the other. The
/// story's `turn_seed` decides what is left to chance.
pub fn what_events_do(story: &Story, found: &[Reached]) -> Vec<EventChange> {
    let newest = story.branch.last().map(|message| message.id);
    let whole = story;
    let story = as_seen(story, Audience::Narrator);
    let told = told(&story);
    let is_told = |id| {
        told.last()
            .is_some_and(|last| last.id == id && !last.hidden)
    };
    let events = events(&story);
    if events.is_empty() || !newest.is_some_and(is_told) {
        return Vec::new();
    }
    let events: Vec<&Piece> = events.iter().map(Cow::as_ref).collect();
    let branch: Vec<&[EventChange]> = told.iter().map(|one| one.events.as_slice()).collect();

    let lines: Vec<String> = told
        .iter()
        .filter(|message| !message.hidden)
        .map(|message| format!("{}: {}", message.name.expose(), message.text.expose()))
        .collect();
    let mut persona = story.characters.iter();
    let persona = persona.find(|piece| piece.id == story.roleplay.playing);
    let macros = Macros {
        char: String::new(),
        user: persona.map_or_else(String::new, |piece| piece.name.expose().clone()),
        turn_seed: story.turn_seed,
        chat_seed: story.roleplay.seed,
    };
    let work = Work::new();
    let appears = |words: &Triggers| calls_in(words, &macros, &lines, &work);
    let mut random = Random::new(story.turn_seed);
    let turn = EventTurn {
        events: &events,
        branch: &branch,
        times: &times(&told),
        found,
        seed: story.roleplay.seed,
        present: &on_stage(&story.roleplay).collect::<Vec<_>>(),
        untold: &untold(whole),
    };
    // Only looked at where something is due, because it takes the whole scene.
    let moment = || {
        let Some(scene) = scene_for(whole, Audience::Narrator) else {
            return Moment::Calm;
        };
        match closeness(&scene, Audience::Narrator) {
            Closeness::Refused | Closeness::Less | Closeness::Stopped => Moment::Refused,
            Closeness::Tender => Moment::Close,
            Closeness::None if is_close(&scene) => Moment::Close,
            Closeness::None => Moment::Calm,
        }
    };
    advance_events(&turn, &appears, &mut || random.fraction() * 100.0, &moment)
}

/// How each event stands at the end of the branch, for the user's screen. One that is
/// missing has not started.
pub fn where_events_stand(story: &Story) -> HashMap<Uuid, EventState> {
    let story = as_seen(story, Audience::Narrator);
    event_states(told(&story).iter().map(|one| one.events.as_slice()))
}

/// How long the story is by the count of its events, for one that is to come "some time"
/// from now: only what this group has heard, and nothing out of character.
pub fn length_for_events(story: &Story) -> usize {
    told(&as_seen(story, Audience::Narrator)).len()
}

/// When the story is after its last message, for the user's screen. None if no message
/// said that in words that can be read.
pub fn time_in_story(story: &Story) -> Option<StoryTime> {
    let story = as_seen(story, Audience::Narrator);
    let times = times(&told(&story));
    times.last()?.0.map(|clock| clock.time())
}

/// And whether the user set it by hand.
fn times(told: &[&SavedMessage]) -> Vec<(Option<Clock>, bool)> {
    let stamps = || told.iter().map(|message| message.stamp.as_ref());
    let clocks = clocks(stamps().map(|stamp| stamp.map(|one| &one.stamp)));
    let by_hand = stamps().map(|stamp| stamp.is_some_and(|one| one.by_hand));
    clocks.into_iter().zip(by_hand).collect()
}

/// None if nothing is watched for that could come now. `most` is how many questions
/// there is room for.
pub fn watch_for(story: &Story, most: usize) -> Option<Watched> {
    let story = as_seen(story, Audience::Narrator);
    let states = event_states(told(&story).iter().map(|one| one.events.as_slice()));
    let mut events = events(&story);
    events.sort_by_key(|piece| Reverse(piece.importance));
    let newest = told(&story);
    let newest = newest.iter().rev().filter(|message| !message.hidden);
    let mut messages: Vec<_> = newest.take(NEWEST).map(|message| shown(message)).collect();
    messages.reverse();
    let mut watched = Watched {
        state: json!({ "messages": messages }).to_string(),
        questions: Vec::new(),
        means: Vec::new(),
    };
    let mut add = |point: &str, reached| {
        let point = one_line(&without_notes(point), LONGEST_POINT);
        if !point.is_empty() && watched.questions.len() < most.min(MOST_WATCHED) {
            watched.questions.push(Question {
                ask: format!("{ASK}{point}?").into(),
                options: Vec::new(),
            });
            watched.means.push(reached);
        }
    };
    // One that is switched off while it runs is not asked about either.
    for piece in events.iter().filter(|piece| piece.usage.enabled) {
        let Some(plan) = &piece.plan else {
            continue;
        };
        let event = piece.id;
        let state = states.get(&event).copied().unwrap_or_default();
        if matches!(state, EventState::Running { .. }) {
            for outcome in plan.outcomes.iter().filter(|outcome| outcome.watched) {
                let outcome_id = outcome.id;
                add(
                    outcome.point.expose(),
                    Reached::Outcome {
                        event,
                        outcome: outcome_id,
                    },
                );
            }
        } else if may_start(plan, state) {
            for start in &plan.starts {
                if let Start::Reached {
                    point,
                    watched: true,
                } = start
                {
                    add(point.expose(), Reached::Start { event });
                }
            }
        }
    }
    (!watched.questions.is_empty()).then_some(watched)
}

/// For [`what_events_do`]. Anything that is not a likelihood is no answer.
pub fn read_the_watched(watched: &Watched, answers: &[Option<Vec<f32>>]) -> Vec<Reached> {
    let answers = watched.means.iter().zip(answers);
    let yes = answers.filter(|(_, answer)| {
        let answer = answer.as_deref();
        matches!(answer, Some([likely]) if (SURE..=1.0).contains(likely))
    });
    yes.map(|(reached, _)| *reached).collect()
}

/// One message, or the end of a long one, where the newest things happen.
pub(super) fn shown(message: &SavedMessage) -> Value {
    let name = one_line(message.name.expose(), LONGEST_POINT);
    let text: Vec<&str> = message.text.expose().split_whitespace().collect();
    let text = text.join(" ");
    let skipped = text.chars().count().saturating_sub(EACH_MESSAGE);
    let end: String = text.chars().skip(skipped).collect();
    json!({
        "speaker": if name.is_empty() { NARRATOR } else { name.as_str() },
        "text": end,
    })
}

/// The branch without what was said out of character.
pub(super) fn told(story: &Story) -> Vec<&SavedMessage> {
    let branch = story.branch.iter();
    branch
        .filter(|message| message.out_of_character.is_none())
        .collect()
}

/// Every event of the story, as it is used here.
fn events(story: &Story) -> Vec<Cow<'_, Piece>> {
    let pieces = story.books.iter().flat_map(|book| &book.pieces);
    let pieces = pieces.chain(&story.characters);
    let pieces = pieces.filter(|piece| piece.plan.is_some());
    pieces
        .map(|piece| {
            let mut adjusted = story.roleplay.adjusted.iter();
            let adjusted = adjusted.find(|one| one.piece == piece.id);
            match adjusted.and_then(|one| one.usage.clone()) {
                Some(usage) => Cow::Owned(Piece {
                    usage,
                    ..piece.clone()
                }),
                None => Cow::Borrowed(piece),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests;
