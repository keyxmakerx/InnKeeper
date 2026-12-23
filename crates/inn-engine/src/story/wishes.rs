//! What a player does not want, and what they would like to happen without having
//! asked for it.
//!
//! The limits go to every AI that writes. A wish goes to none. Its hints are given one
//! at a time, from faint to plain, each to one voice for one reply. What became of them
//! is stored with the messages, so the same functions give the right answer on any
//! branch and after any rewind.

use std::cmp::Reverse;
use std::collections::HashSet;
use std::ops::RangeInclusive;

use inn_protocol::{
    Firmness, HintNote, HintStep, PersonaKind, Piece, PlayerLimit, Present, Private, SavedMessage,
    SavedRoleplay, Speaker, Wish, WishHint,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::apart::as_seen;
use super::{Audience, Story};
use crate::memory::recall::{COMMON, each_term};
use crate::players::plain_name;
use crate::random::Random;

/// How many messages pass before the next hint. For the talking tests to change.
const FIRST: RangeInclusive<usize> = 6..=10;
const AFTER_TAKEN_UP: RangeInclusive<usize> = 4..=8;
const OTHERWISE: RangeInclusive<usize> = 12..=20;
/// So many of the player's own messages can show that they went along.
const ANSWERS: usize = 2;
/// So many messages before a hint say which words are ordinary in the story by then.
const ORDINARY: usize = 40;
/// After so many the wish is dropped in this story.
const TURNED_AWAY: usize = 2;

/// A hint that one voice may be given for one reply. It is for no other request, and
/// the screen covers it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct DueHint {
    pub wish: Uuid,
    pub hint: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// Whether it is the last one, which is the offer itself.
    pub offers: bool,
}

/// How a wish stands in one story. Only for the user's screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum WishState {
    /// None of its hints has been given.
    Waits,
    OnItsWay,
    /// The last hint has been given.
    Done,
    /// The user said "Not this", or turned away twice.
    Dropped,
}

/// What the user does not want, from all of their own personas in the story, so that
/// playing another one loses nothing. What another person does not want is not known
/// here.
pub(crate) fn limits_in(story: &Story) -> Vec<PlayerLimit> {
    let own = |piece: &&Piece| {
        let mut personas = story.roleplay.personas.iter();
        personas.any(|one| one.id == piece.id && one.kind != PersonaKind::Player)
    };
    let limits = story.characters.iter().filter(own);
    let mut all: Vec<PlayerLimit> = Vec::new();
    for limit in limits.flat_map(|piece| &piece.limits) {
        let is_same = |other: &PlayerLimit| {
            other.firmness == limit.firmness
                && other.text.expose().trim() == limit.text.expose().trim()
        };
        if !limit.text.expose().trim().is_empty() && !all.iter().any(is_same) {
            all.push(limit.clone());
        }
    }
    all
}

/// Those that must not happen first.
pub(crate) fn limits_as_lines(limits: &[PlayerLimit]) -> String {
    let lines = |wanted: Firmness, words: &str| -> Vec<String> {
        let these = limits.iter().filter(|limit| limit.firmness == wanted);
        let texts = these.map(|limit| plain_name(limit.text.expose()));
        texts.map(|text| format!("- {words}: {text}")).collect()
    };
    let mut all = lines(Firmness::Never, "Never, and not even hinted at");
    all.extend(lines(
        Firmness::RatherNot,
        "Better not, so steer away from it",
    ));
    all.join("\n")
}

/// The hint for the reply that `voice` is about to write. None if none is due yet, or
/// if this voice is not with whom the user plays.
///
/// Never ask in a story that others play in or are invited to, because the engine
/// cannot tell the second, and not while the user only listens. Never for a reply that
/// is written again: see [`hint_again`].
/// Set it as `hint` of the scene, and store [`HintStep::Given`] with the reply.
pub fn hint_due(story: &Story, voice: Audience) -> Option<DueHint> {
    let personas = &story.roleplay.personas;
    let is_a_persona = |id: Uuid| personas.iter().any(|one| one.id == id);
    if voice == Audience::Outside || matches!(voice, Audience::Character(id) if is_a_persona(id)) {
        return None;
    }
    let story = &*as_seen(story, voice);
    let way = Way::of(story)?;
    // They have gone away from whoever speaks now.
    if !way
        .told()
        .next_back()
        .is_some_and(|(_, one)| way.heard(one))
    {
        return None;
    }
    let passed = |after: usize| {
        let since = way.told().filter(|(at, _)| *at >= after);
        since.filter(|(_, one)| way.heard(one)).count()
    };
    let last = way.given.last().copied();
    let (count, pause) = match last {
        None => (passed(0), FIRST),
        Some((at, hint)) => {
            // Another wish does not follow at once.
            let goes_on = way.wish_of(hint).is_some_and(|wish| {
                way.state(wish) == WishState::OnItsWay && way.outcome(at, hint) == TAKEN_UP
            });
            let pause = if goes_on { AFTER_TAKEN_UP } else { OTHERWISE };
            (passed(at + 1), pause)
        }
    };
    let salt = last.map(|(_, hint)| hint.to_string()).unwrap_or_default();
    let spread = pause.end() - pause.start() + 1;
    let more = Random::from_text(story.roleplay.seed, &salt).below(spread);
    if count < pause.start() + more {
        return None;
    }
    let open = way.wishes().filter(|wish| {
        let state = way.state(wish);
        wish.on && matches!(state, WishState::Waits | WishState::OnItsWay)
    });
    // One at a time: what has begun goes on.
    let wish = open.min_by_key(|wish| Reverse(way.begun(wish)))?;
    way.due(wish, way.next(wish)?)
}

/// The hint for a reply that is written again, from the notes of the one that it takes
/// the place of. That uses up no other, and one that had none gets none.
pub fn hint_again(story: &Story, notes: &[HintNote]) -> Option<DueHint> {
    let way = Way::of(story)?;
    let given = notes.iter().find(|note| note.what == HintStep::Given)?;
    let wish = way.wish_of(given.hint)?;
    let stays = wish.on && way.state(wish) != WishState::Dropped;
    let hint = hints(wish).find(|hint| hint.id == given.hint)?;
    way.due(wish, hint).filter(|_| stays)
}

/// The hint of which it is not known yet whether the player took it up, if they have
/// just written one of the messages that can show it. Ask the scene director, and store
/// what it says with that message.
pub fn hint_watched(story: &Story) -> Option<DueHint> {
    let way = Way::of(story)?;
    let (at, given) = way.given.last().copied()?;
    let (newest, message) = way.told().next_back()?;
    let is_open = way.noted(at, given).is_none();
    let answers = way.answers(at);
    let shows = way.is_own(message) && newest > at && answers.count() <= ANSWERS;
    let wish = way.wish_of(given).filter(|_| is_open && shows)?;
    let hint = hints(wish).find(|hint| hint.id == given)?;
    way.due(wish, hint)
}

/// How each wish of this persona stands in the story, in their order.
pub fn where_wishes_stand(
    persona: &Piece,
    roleplay: &SavedRoleplay,
    branch: &[SavedMessage],
) -> Vec<(Uuid, WishState)> {
    let way = Way::new(persona, roleplay, branch);
    let stand = way.wishes().map(|wish| (wish.id, way.state(wish)));
    stand.collect()
}

const TAKEN_UP: Option<HintStep> = Some(HintStep::TakenUp);

fn hints(wish: &Wish) -> impl DoubleEndedIterator<Item = &WishHint> + Clone {
    let has_text = |hint: &&WishHint| !hint.text.expose().trim().is_empty();
    wish.hints.iter().filter(has_text)
}

/// The wishes of whom the user plays, on one branch.
struct Way<'a> {
    persona: &'a Piece,
    roleplay: &'a SavedRoleplay,
    branch: &'a [SavedMessage],
    /// Every hint that was given, by its place in the branch. Those of a wish that is
    /// gone count for the pause.
    given: Vec<(usize, Uuid)>,
}

impl<'a> Way<'a> {
    fn new(persona: &'a Piece, roleplay: &'a SavedRoleplay, branch: &'a [SavedMessage]) -> Self {
        let notes = branch.iter().enumerate().flat_map(|(at, message)| {
            let given = message.hints.iter();
            let given = given.filter(|note| note.what == HintStep::Given);
            given.map(move |note| (at, note.hint))
        });
        Self {
            persona,
            roleplay,
            branch,
            given: notes.collect(),
        }
    }

    /// None where wishes do not count at all.
    fn of(story: &'a Story) -> Option<Self> {
        let saved = &story.roleplay;
        let is_shared = saved
            .personas
            .iter()
            .any(|one| one.kind == PersonaKind::Player);
        if !saved.wishes.on || is_shared || story.user.is_some() {
            return None;
        }
        let mut pieces = story.characters.iter();
        let persona = pieces.find(|piece| piece.id == saved.playing)?;
        Some(Self::new(persona, saved, &story.branch))
    }

    fn wishes(&self) -> impl Iterator<Item = &'a Wish> {
        let persona = self.persona;
        let has_hints = |wish: &&Wish| hints(wish).next().is_some();
        persona.wishes.iter().filter(has_hints)
    }

    fn wish_of(&self, hint: Uuid) -> Option<&'a Wish> {
        self.wishes()
            .find(|wish| wish.hints.iter().any(|one| one.id == hint))
    }

    /// The messages of the story, with their places in the branch.
    fn told(&self) -> impl DoubleEndedIterator<Item = (usize, &'a SavedMessage)> {
        let told = |message: &SavedMessage| {
            let is_empty = message.text.expose().trim().is_empty();
            !message.hidden && message.out_of_character.is_none() && !is_empty
        };
        let all = self.branch.iter().enumerate();
        all.filter(move |(_, message)| told(message))
    }

    fn is_own(&self, message: &SavedMessage) -> bool {
        message.from == Speaker::Persona(self.persona.id)
    }

    fn heard(&self, message: &SavedMessage) -> bool {
        self.is_own(message)
            || match &message.present {
                Present::Known(ids) => ids.contains(&self.persona.id),
                Present::Unknown => true,
            }
    }

    /// The player's first messages after this place.
    fn answers(&self, at: usize) -> impl Iterator<Item = &'a SavedMessage> {
        let after = self.told().filter(move |(place, _)| *place > at);
        after
            .map(|(_, message)| message)
            .filter(|message| self.is_own(message))
    }

    /// What was noted of a hint that was given at this place.
    fn noted(&self, at: usize, hint: Uuid) -> Option<HintStep> {
        let notes = self.branch[at..].iter().flat_map(|one| &one.hints);
        let mut notes = notes.filter(|note| note.hint == hint && note.what != HintStep::Given);
        notes.next_back().map(|note| note.what)
    }

    /// What became of it. Without a scene director, words that the reply and the
    /// player's next messages share say that they went along. Nothing says that they
    /// turned away.
    fn outcome(&self, at: usize, hint: Uuid) -> Option<HintStep> {
        self.noted(at, hint).or_else(|| {
            let telling = self.telling(at);
            let mut answers = self.answers(at).take(ANSWERS);
            let shares = |answer: &SavedMessage| {
                let mut found = false;
                each_term(answer.text.expose(), &HashSet::new(), |term| {
                    found |= telling.contains(term);
                });
                found
            };
            answers.any(shares).then_some(HintStep::TakenUp)
        })
    }

    /// The words of this message that are new in the story.
    fn telling(&self, at: usize) -> HashSet<String> {
        let common: HashSet<&str> = COMMON.split_whitespace().collect();
        let mut new = HashSet::new();
        each_term(self.branch[at].text.expose(), &common, |term| {
            new.insert(term.to_owned());
        });
        let before = self.told().filter(|(place, _)| *place < at);
        for (_, message) in before.rev().take(ORDINARY) {
            for text in [&message.text, &message.name] {
                each_term(text.expose(), &common, |term| {
                    new.remove(term);
                });
            }
        }
        let names = [&self.persona.name, &self.branch[at].name];
        for name in names {
            each_term(name.expose(), &common, |term| {
                new.remove(term);
            });
        }
        new
    }

    /// The place of its first hint. None if it has not begun.
    fn begun(&self, wish: &Wish) -> Option<usize> {
        let mut given = self.given.iter();
        let is_its = |hint: Uuid| wish.hints.iter().any(|one| one.id == hint);
        given.find(|(_, hint)| is_its(*hint)).map(|(at, _)| *at)
    }

    /// The hint after the plainest one that was given.
    fn next(&self, wish: &'a Wish) -> Option<&'a WishHint> {
        let was_given = |hint: &WishHint| self.given.iter().any(|(_, id)| *id == hint.id);
        let after = wish
            .hints
            .iter()
            .rposition(was_given)
            .map_or(0, |at| at + 1);
        let mut left = wish.hints[after..].iter();
        left.find(|hint| !hint.text.expose().trim().is_empty())
    }

    fn state(&self, wish: &'a Wish) -> WishState {
        let turned = self.given.iter().filter(|(at, hint)| {
            wish.hints.iter().any(|one| one.id == *hint)
                && self.noted(*at, *hint) == Some(HintStep::TurnedAway)
        });
        if self.roleplay.wishes.dropped.contains(&wish.id) || turned.count() >= TURNED_AWAY {
            WishState::Dropped
        } else if self.begun(wish).is_none() {
            WishState::Waits
        } else if self.next(wish).is_some() {
            WishState::OnItsWay
        } else {
            WishState::Done
        }
    }

    fn due(&self, wish: &Wish, hint: &WishHint) -> Option<DueHint> {
        Some(DueHint {
            wish: wish.id,
            hint: hint.id,
            text: hint.text.clone(),
            offers: hints(wish).next_back()?.id == hint.id,
        })
    }
}

#[cfg(test)]
mod tests;
