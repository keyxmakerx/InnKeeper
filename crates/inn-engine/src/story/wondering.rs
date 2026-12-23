//! What the scene director is asked about the hints of a secret wish: whether this is a
//! moment for one, and what became of the last. It never reads the wish, and when it is
//! asked about the moment it does not read the hint either.

use inn_protocol::{
    AnswerOption, HintNote, HintStep, PersonaKind, Question, SavedMessage, Speaker,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use ts_rs::TS;
use uuid::Uuid;

use super::Audience;
use super::apart::as_seen;
use super::happens::{LONGEST_POINT, NEWEST, shown, told};
use super::scene::Story;
use crate::memory::text::one_line;
use crate::private_debug;

/// Our own small model said right in 26 of 28 made-up scenes whether they were calm.
/// Asked whether it was a good moment for the hint itself, it was right in 12 of 16.
/// Change this, and the question below, only with new trials.
const CALM: &str = "Is the scene calm at the end of the last message?";
const SURE: f32 = 0.5;
/// In this many messages of the user's own, an answer to a hint is looked for.
const ANSWERS_WITHIN: usize = 2;

/// Questions for the scene director, to go with its others. Nothing of them may reach
/// a voice, and they never go with a watched event or the choice of lore.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct AboutHints {
    /// What the questions are about, for a request of their own: JSON, to be sent as
    /// it is. The scene director's other questions have more of the story with them.
    pub state: String,
    pub questions: Vec<Question>,
    /// What each question is for. Not sent.
    pub means: Vec<AboutHint>,
}

private_debug!(AboutHints);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum AboutHint {
    Moment,
    /// What the user made of this hint.
    Became(Uuid),
}

/// What it answered.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct HintsSeen {
    /// Whether this is a moment for the hint that is due. None if it did not say.
    pub is_moment: Option<bool>,
    /// To store with the newest message. Empty if the user did neither.
    pub notes: Vec<HintNote>,
}

/// None if there is nothing to ask. `is_due` says that a hint waits for its moment.
///
/// `story` ends with the newest message. In a story with several people nothing is asked.
pub fn ask_about_hints(story: &Story, is_due: bool) -> Option<AboutHints> {
    let mut personas = story.roleplay.personas.iter();
    if story.user.is_some() || personas.any(|one| one.kind == PersonaKind::Player) {
        return None;
    }
    let newest = story.branch.last()?;
    if newest.hidden || newest.out_of_character.is_some() {
        return None;
    }
    let story = as_seen(story, Audience::Narrator);
    let told = told(&story);
    let mut questions = Vec::new();
    let mut means = Vec::new();
    if let Some((hint, words)) = unanswered(&story, &told) {
        questions.push(what_became(newest, words));
        means.push(AboutHint::Became(hint));
    }
    if is_due {
        questions.push(Question {
            ask: CALM.to_owned().into(),
            options: Vec::new(),
        });
        means.push(AboutHint::Moment);
    }
    if questions.is_empty() {
        return None;
    }
    let visible = told.iter().rev().filter(|message| !message.hidden);
    let mut messages: Vec<_> = visible.take(NEWEST).map(|one| shown(one)).collect();
    messages.reverse();
    Some(AboutHints {
        state: json!({ "messages": messages }).to_string(),
        questions,
        means,
    })
}

/// Anything that is not a likelihood for each option is no answer.
pub fn read_about_hints(asked: &AboutHints, answers: &[Option<Vec<f32>>]) -> HintsSeen {
    let mut seen = HintsSeen::default();
    for (means, answer) in asked.means.iter().zip(answers) {
        let is_likely = |one: &f32| (0.0..=1.0).contains(one);
        let answer = answer.as_deref().filter(|all| all.iter().all(is_likely));
        match (means, answer) {
            (AboutHint::Moment, Some([likely])) => seen.is_moment = Some(*likely >= SURE),
            (AboutHint::Became(hint), Some([taken_up, turned_away, neither])) => {
                // Two of these end the wish, so it has to be sure.
                let what = if *turned_away >= SURE {
                    HintStep::TurnedAway
                } else if taken_up > neither && taken_up > turned_away {
                    HintStep::TakenUp
                } else {
                    continue;
                };
                seen.notes.push(HintNote { hint: *hint, what });
            }
            _ => {}
        }
    }
    seen
}

/// The last hint that was given, if the newest message is one in which the user may have
/// answered it, and nobody has noted what became of it.
fn unanswered<'a>(story: &'a Story, told: &[&SavedMessage]) -> Option<(Uuid, &'a str)> {
    let playing = story.roleplay.playing;
    let own = |message: &SavedMessage| !message.hidden && message.from == Speaker::Persona(playing);
    if !told.last().is_some_and(|newest| own(newest)) {
        return None;
    }
    let at = told.iter().rposition(|message| !message.hints.is_empty())?;
    let note = told[at].hints.last()?;
    let answers = told[at + 1..].iter().filter(|message| own(message));
    if told[at].hidden
        || note.what != HintStep::Given
        || !(1..=ANSWERS_WITHIN).contains(&answers.count())
    {
        return None;
    }
    let mut pieces = story.characters.iter();
    let persona = pieces.find(|piece| piece.id == playing)?;
    let here = &story.roleplay.wishes;
    let wishes = persona.wishes.iter();
    let counts = wishes.filter(|one| here.on && one.on && !here.dropped.contains(&one.id));
    let mut hints = counts.flat_map(|wish| &wish.hints);
    let hint = hints.find(|hint| hint.id == note.hint)?;
    Some((hint.id, hint.text.expose()))
}

fn what_became(newest: &SavedMessage, hint: &str) -> Question {
    let who = one_line(newest.name.expose(), LONGEST_POINT);
    let who = if who.is_empty() { "the user" } else { &who };
    let hint = one_line(hint, LONGEST_POINT);
    let option = |name: &str, about: &str| AnswerOption {
        name: name.to_owned().into(),
        about: Some(format!("{who} {about}").into()),
    };
    Question {
        ask: format!("What does {who} do in the last message about this: {hint}?").into(),
        options: vec![
            option("goes along", "likes it, asks about it or joins in"),
            option("turns it down", "refuses it, dislikes it or stops it"),
            option("neither", "does or says something else"),
        ],
    }
}

#[cfg(test)]
mod tests;
