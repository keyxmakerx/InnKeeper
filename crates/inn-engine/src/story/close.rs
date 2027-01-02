//! What the user set for close moments, in their menus and in one story.
//!
//! Nothing of it goes along unless everybody is stated to be an adult, whom the user plays
//! too, in a story for adults in which nobody else plays or has played. In doubt nothing
//! does. Whether the moment has come is told by the messages alone, so a reload, a rewind and
//! another version of a reply change nothing.

use std::ops::RangeInclusive;

use inn_protocol::{
    CloseChoices, CloseField, CloseMenu, CloseMenus, CloseWhen, FirstMove, LibraryLevel,
    PersonaKind, Present, SavedMessage, Speaker, ThemeUse,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::{Audience, Story};
use crate::players::{plain_name, plain_speaker};
use crate::random::Random;
use crate::talk::{Ears, LASTS, declines, is_clear_stop, tells_of_closeness};
use crate::{Roleplay, private_debug};

/// So many lines go along with one reply, with the theme.
const SENT: usize = inn_protocol::CLOSE_LIMITS.sent as usize;
/// How many quiet messages come before a first move.
const EITHER: RangeInclusive<usize> = 6..=10;
const MOSTLY_THEM: RangeInclusive<usize> = 3..=6;

/// What is set for one voice. It never holds a word that is meant for another.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct CloseHere {
    /// Of the story, its menu and the one below it, whichever says something first.
    pub choices: CloseChoices,
    pub lines: Vec<CloseLine>,
    /// Without those that the user still has to be asked about.
    pub themes: Vec<HereTheme>,
    /// Enough has been said since anybody was close, and nobody has said no since. Whether
    /// the reply fits is for [`crate::build_prompt`] to see.
    pub may_begin_now: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct CloseLine {
    /// "Pet name", or whom it is about.
    pub name: String,
    pub text: String,
    pub when: CloseWhen,
    pub every_time: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct HereTheme {
    pub text: String,
    pub often: bool,
}

private_debug!(CloseHere, CloseLine, HereTheme);

impl CloseLine {
    pub(crate) fn told(&self) -> String {
        match self.name.is_empty() {
            true => self.text.clone(),
            false => format!("{}: {}", self.name, self.text),
        }
    }
}

impl CloseHere {
    fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// What goes along with the reply that comes after `turn` others of this voice. All but
    /// those for every time take turns, and rest in between: sent each time, a pet name
    /// stood in nearly every reply.
    pub(crate) fn lines_for(&self, when: CloseWhen, turn: usize) -> Vec<&CloseLine> {
        let fits = |line: &&CloseLine| line.when == when || line.when == CloseWhen::Any;
        let (always, others): (Vec<_>, Vec<_>) = self
            .lines
            .iter()
            .filter(fits)
            .partition(|line| line.every_time);
        if always.len() >= SENT {
            return in_turn(&always, SENT, always.len(), turn);
        }
        let free = SENT - always.len();
        let many = free.min(others.len().div_ceil(2));
        let mut all = always;
        all.extend(in_turn(&others, many, others.len().max(2 * many), turn));
        all
    }

    /// Now and then one, only while it is close.
    pub(crate) fn theme_for(&self, turn: usize) -> Option<&str> {
        let pick = |often: bool, every: usize, at: usize| {
            let these: Vec<&HereTheme> = self
                .themes
                .iter()
                .filter(|one| one.often == often)
                .collect();
            let is_due = !these.is_empty() && turn % every == at;
            is_due.then(|| these[turn / every % these.len()].text.as_str())
        };
        pick(true, 2, 1).or_else(|| pick(false, 4, 2))
    }
}

/// `many` of them from where the turn before ended. Of `places` more than there are, the
/// last ones stand empty.
fn in_turn<'a, T>(all: &[&'a T], many: usize, places: usize, turn: usize) -> Vec<&'a T> {
    let places = places.max(1);
    let at = |step: usize| (turn * many + step) % places;
    (0..many)
        .filter_map(|step| all.get(at(step)).copied())
        .collect()
}

/// The user's own word for a clear stop. It is only looked for on this device, so it counts
/// in every story of theirs, whatever the level and the ages, but not with others.
pub(crate) fn stop_word(story: &Story) -> Option<String> {
    let word = story.close.as_ref()?.word.expose().trim();
    let is_shared = has(story, |kind| kind == PersonaKind::Player) || story.user.is_some();
    (!word.is_empty() && !is_shared).then(|| word.to_owned())
}

/// Whether the user said that word, anywhere, since they last came close. It is for the user
/// and not for somebody in the story, so it counts beside the story, hidden, and for whoever
/// did not hear it. `story` is the whole one.
pub(crate) fn is_ended_by_word(story: &Story, scene: &Roleplay, voice: Audience) -> bool {
    scene.stop_word.is_some() && Since::of(story, scene, voice).was_told_word
}

fn has(story: &Story, kind: impl Fn(PersonaKind) -> bool) -> bool {
    story.roleplay.personas.iter().any(|one| kind(one.kind))
}

/// The menus that count in this story, the nearer one first. None where nothing may be sent.
fn menus_of<'a>(story: &'a Story, scene: &Roleplay) -> Option<Vec<&'a CloseMenu>> {
    let menus: &CloseMenus = story.close.as_ref()?;
    let is_alone = !has(story, |kind| {
        matches!(kind, PersonaKind::Player | PersonaKind::Left)
    }) && story.user.is_none()
        && scene.asked_by.is_none();
    if !is_alone || !scene.grown || scene.minors {
        return None;
    }
    match story.roleplay.level? {
        LibraryLevel::Sfw => None,
        LibraryLevel::Nsfw => Some(vec![&menus.nsfw]),
        LibraryLevel::Edge => Some(vec![&menus.edge, &menus.nsfw]),
    }
}

fn choices_of(story: &Story, menus: &[&CloseMenu]) -> CloseChoices {
    let is_edge = story.roleplay.level == Some(LibraryLevel::Edge);
    let mut all = [&story.roleplay.close.choices]
        .into_iter()
        .chain(menus.iter().map(|menu| &menu.choices))
        .fold(CloseChoices::default(), |near, far| CloseChoices {
            first_move: near.first_move.or(far.first_move),
            pace: near.pace.or(far.pace),
            detail: near.detail.or(far.detail),
            afterwards: near.afterwards.or(far.afterwards),
            leads: near.leads.or(far.leads),
            checks_in: near.checks_in.or(far.checks_in),
        });
    if !is_edge {
        (all.leads, all.checks_in) = (None, None);
    }
    all
}

/// What `voice` is told of it. `scene` is theirs, and `story` the whole one, as it is
/// stored: whoever missed a no does not begin either.
pub(crate) fn close_here(story: &Story, scene: &Roleplay, voice: Audience) -> Option<CloseHere> {
    let menus = menus_of(story, scene)?;
    let choices = choices_of(story, &menus);
    let saved = &story.roleplay;
    // Whoever plays everybody is the voice of each, and then a name says whose it is.
    let stage: Vec<(Uuid, String)> = (scene.cast.iter())
        .filter(|member| match voice {
            Audience::Character(id) => member.id == id && !member.player,
            Audience::Narrator => scene.one_voice() && member.on_stage() && !member.player,
            Audience::Outside => false,
        })
        .map(|member| (member.id, plain_speaker(member.name())))
        .collect();
    if stage.is_empty() {
        return None;
    }
    // Also after a no that stands beside the story, is hidden, or that this voice missed.
    let since = Since::of(story, scene, voice);
    if since.is_over_by_a_no() {
        return None;
    }
    let is_several = voice == Audience::Narrator;
    let named = |id: Uuid| {
        stage
            .iter()
            .find(|(one, _)| *one == id)
            .map(|(_, name)| name)
    };

    let person = |one: &inn_protocol::ClosePerson| {
        let line = CloseLine {
            name: named(one.piece)?.clone(),
            text: plain_name(one.text.expose()),
            when: CloseWhen::WhileClose,
            every_time: true,
        };
        (!line.text.is_empty()).then_some(line)
    };
    let field = |one: &CloseField| {
        let whose = match one.who {
            Some(id) => Some(named(id)?),
            None => None,
        };
        let name = plain_speaker(one.name.expose());
        let line = CloseLine {
            name: match whose.filter(|_| is_several) {
                Some(whose) if name.is_empty() => whose.clone(),
                Some(whose) => format!("{name} ({whose})"),
                None => name,
            },
            text: plain_name(one.text.expose()),
            when: one.when,
            every_time: one.every_time,
        };
        (!line.text.is_empty()).then_some(line)
    };
    let mut lines: Vec<CloseLine> = saved.close.people.iter().filter_map(person).collect();
    lines.extend((menus.iter().flat_map(|menu| &menu.fields)).filter_map(field));

    let themes = themes_of(story).filter_map(|(theme, text)| {
        let often = match theme.how {
            ThemeUse::Often => true,
            ThemeUse::Sometimes => false,
            ThemeUse::AskFirst if answer_to(story, theme.id) == Some(true) => false,
            ThemeUse::AskFirst => return None,
        };
        Some(HereTheme { text, often })
    });

    // Alone with one of them, and only the person says who.
    let here: Vec<Uuid> = (scene.cast.iter().filter(|one| one.on_stage()))
        .map(|one| one.id)
        .collect();
    let begins = match (
        &here[..],
        stage.iter().any(|(id, _)| here.first() == Some(id)),
    ) {
        ([only], true) => {
            let mut people = saved.close.people.iter();
            let own = people
                .find(|one| one.piece == *only)
                .and_then(|one| one.may_begin);
            let asked = choices.first_move.filter(|who| *who != FirstMove::OnlyMe);
            match own {
                Some(true) => Some(asked.unwrap_or(FirstMove::Either)),
                Some(false) => None,
                None => asked,
            }
        }
        _ => None,
    };
    let here = CloseHere {
        choices,
        lines,
        themes: themes.collect(),
        may_begin_now: begins.is_some_and(|who| is_time_to_begin(story, &since, who)),
    };
    (!here.is_empty()).then_some(here)
}

/// Those of Edge, with their text if there is one.
fn themes_of(story: &Story) -> impl Iterator<Item = (&inn_protocol::CloseTheme, String)> {
    let is_edge = story.roleplay.level == Some(LibraryLevel::Edge);
    let menus = story.close.iter().filter(move |_| is_edge);
    let themes = menus.flat_map(|menus| &menus.edge.themes);
    themes
        .map(|theme| (theme, plain_name(theme.text.expose())))
        .filter(|(_, text)| !text.is_empty())
}

fn answer_to(story: &Story, theme: Uuid) -> Option<bool> {
    let mut answers = story.roleplay.close.themes.iter();
    answers.find(|one| one.id == theme).map(|one| one.yes)
}

/// What the messages say about the last time that the two were close.
struct Since {
    /// Messages that this voice has heard since the newest word of it, or since the story
    /// began.
    quiet: usize,
    /// The user's message that came close last.
    came_close: Option<Uuid>,
    /// Somebody was allowed to begin since then.
    has_begun: bool,
    /// A clear stop since then, and how long ago any other no was.
    was_stopped: bool,
    was_told_word: bool,
    declined: Option<usize>,
}

impl Since {
    /// Every message counts for a no, heard by this voice or not, hidden ones and those
    /// beside the story too.
    fn of(story: &Story, scene: &Roleplay, voice: Audience) -> Self {
        let names = story
            .characters
            .iter()
            .map(|piece| piece.name.expose().as_str());
        let ears = Ears::new(
            names,
            scene.stop_word.as_deref(),
            scene.grown && !scene.minors,
        );
        let mut since = Self {
            quiet: 0,
            came_close: None,
            has_begun: false,
            was_stopped: false,
            was_told_word: false,
            declined: None,
        };
        // More quiet than this changes nothing. In a long story what the others said before
        // is not read again for each reply.
        let enough = LASTS + EITHER.end() + 1;
        let mut heard = 0;
        let mut newest_word = None;
        let mut others: Vec<(usize, &str)> = Vec::new();
        for message in story.branch.iter().rev() {
            since.has_begun |= message.first_move;
            let text = message.text.expose();
            if text.trim().is_empty() {
                continue;
            }
            let is_told = !message.hidden && message.out_of_character.is_none();
            let is_heard = is_told && has_heard(message, voice);
            if matches!(message.from, Speaker::Persona(_)) {
                since.was_told_word |= ears.hears_own_word(text);
                since.was_stopped |= is_clear_stop(text, &ears);
                // After a stop only the word of their own can still change something.
                if since.was_stopped && (since.was_told_word || scene.stop_word.is_none()) {
                    break;
                }
                // Whether it is a no takes longest to tell, so only where it can count.
                let is_close = is_heard && tells_of_closeness(text);
                let is_no = is_told
                    && (is_close || heard < LASTS)
                    && (is_clear_stop(text, &ears) || declines(text, &ears));
                if is_no {
                    since.declined.get_or_insert(heard);
                } else if is_close {
                    since.came_close = Some(message.id);
                    newest_word.get_or_insert(heard);
                    break;
                } else if is_told && since.declined.is_none() {
                    others.push((heard, text));
                }
            } else if is_heard
                && newest_word.is_none()
                && heard < enough
                && tells_of_closeness(text)
            {
                newest_word = Some(heard);
            }
            heard += usize::from(is_heard);
        }
        since.quiet = newest_word.unwrap_or(heard);
        // One before the newest no is not asked about, and a long quiet story has none that counts.
        if !since.was_stopped && (since.came_close.is_some() || since.has_begun) {
            let mut others = others.iter();
            let no = others.find(|(_, text)| declines(text, &ears));
            since.declined = no.map(|(ago, _)| *ago).or(since.declined);
        }
        since
    }

    /// Long ago and with nobody close, "I'm tired" was about something else.
    fn is_over_by_a_no(&self) -> bool {
        let is_about_it = |ago| self.came_close.is_some() || self.has_begun || ago < LASTS;
        self.was_stopped || self.declined.is_some_and(is_about_it)
    }
}

fn has_heard(message: &SavedMessage, voice: Audience) -> bool {
    match (&message.present, voice) {
        (Present::Known(ids), Audience::Character(id)) => ids.contains(&id),
        _ => true,
    }
}

/// Once for each time that the user came close, and once before the first. Ignored or turned
/// down, nobody begins again until they do.
fn is_time_to_begin(story: &Story, since: &Since, who: FirstMove) -> bool {
    if since.has_begun {
        return false;
    }
    let pause = match who {
        FirstMove::MostlyThem => MOSTLY_THEM,
        FirstMove::Either | FirstMove::OnlyMe => EITHER,
    };
    let salt = since
        .came_close
        .map(|id| id.to_string())
        .unwrap_or_default();
    let spread = pause.end() - pause.start() + 1;
    let more = Random::from_text(story.roleplay.seed, &salt).below(spread);
    // Until then the scene may still be close, see `closeness`.
    let rest = since.came_close.map_or(0, |_| LASTS);
    since.quiet >= rest + pause.start() + more
}

/// The theme that the user should be asked about now, for the page and never for an AI. One
/// at a time, once they have come close in this story, and never while it is close or after a
/// no.
pub fn close_asks(story: &Story) -> Option<Uuid> {
    let open = || themes_of(story).filter(|(theme, _)| theme.how == ThemeUse::AskFirst);
    let (asked, _) = open().find(|(theme, _)| answer_to(story, theme.id).is_none())?;
    let scene = super::scene_for(story, Audience::Narrator)?;
    menus_of(story, &scene)?;
    let since = Since::of(story, &scene, Audience::Narrator);
    let is_calm =
        crate::talk::closeness(&scene, Audience::Narrator) == crate::talk::Closeness::None;
    (is_calm && since.came_close.is_some() && !since.is_over_by_a_no()).then_some(asked.id)
}

#[cfg(test)]
mod tests;
