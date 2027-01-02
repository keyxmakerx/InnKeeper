//! Who speaks next, and who might walk in.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

use inn_protocol::{Importance, NarratorTurn, Nudge, STORY_LIMITS, TurnOrder, Turns};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::lore::{LoreSource, mentions};
use crate::nickname;
use crate::prompt::outside_quotes;
use crate::random::Random;
use crate::text::find_word;
use crate::work::Work;
use crate::{Member, Roleplay, Speaker};

mod ask;
mod back;
pub(crate) mod direct;
mod ordinary;
pub(crate) mod passing;

pub(crate) use ask::{MOST_QUIET, quiet_for_a_while};
pub use ask::{NextQuestion, ask_who_is_next, read_who_is_next};
pub(crate) use back::asks_back;
pub use direct::{Direction, DirectorQuestion, Gone, ask_the_director, read_the_director};
pub use ordinary::{Form, as_a_form, read_the_form};
pub(crate) use passing::it_passes;

/// The limits that a user can set for "Let them talk".
const SHORTEST_TALK: u32 = 5;
const LONGEST_TALK: u32 = 100;
/// The most replies in a strict round.
const LONGEST_ROUND: u32 = 30;
/// Models like to end a scene that has just begun, or to turn back to the user, so
/// in "Let them talk" their word that it is over counts from this reply on.
const REST_COUNTS_FROM: u32 = 3;
/// How many earlier replies a new one is compared with.
const COMPARED: usize = 6;
/// One speaker says that it is over and the other always names somebody, so two
/// signs hardly ever stand in a row. The second may come so many replies later.
const REST_LASTS: u32 = 3;
/// So many replies in a row by the same two leave the others out.
const HELD: usize = 6;
/// After so many replies of others, or one and a half for everybody in a larger group,
/// somebody has been quiet for too long, whomever the model names.
const TOO_QUIET: usize = 8;
/// Whoever spoke in the last so many messages before the user's is part of the talk.
const LATELY: usize = 12;
/// And so many turns are free before the next one of them comes.
const TURNS_BETWEEN: usize = 2;

/// The replies since the user last wrote, or since they said "Let them talk".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Stretch {
    /// How many there are so far.
    pub replies: u32,
    /// The safety limit for "Let them talk", from 5 to 100. 1 for the single
    /// reply of someone the user tapped. None after a message of the user's,
    /// where `Turns.most` counts.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub talk: Option<u32>,
    /// How the reply before the newest one [came out](came_out). Models say too
    /// often that it is over, so in "Let them talk" one sign alone does not end it.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub waited: Option<Over>,
    /// The number, from 1, of the last reply before the newest one that came out as
    /// [`Over::Rest`]. One more sign of rest soon after it ends the talk, unless this
    /// one came before the third reply.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub rested: Option<u32>,
    /// The nudge that the scene director gave the newest reply. It gives none twice
    /// in a row, so that a scene does not only ever get tenser.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub nudged: Option<Nudge>,
}

/// That a reply is the last one, by the model's word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Over {
    /// It waits for the user.
    User,
    /// The scene has come to rest.
    Rest,
}

/// How close "Let them talk" is to its limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Left {
    /// How many replies may follow this one.
    pub after: u32,
    pub limit: u32,
}

impl Left {
    /// Whether this is one of the replies that should bring the scene to a
    /// close: the last fifth, from 2 to 5 of them.
    pub(crate) fn is_near_the_end(self) -> bool {
        self.after < (self.limit / 5).clamp(2, 5)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum NextTurn {
    Speak {
        speaker: Speaker,
        /// Whether another reply may follow whose speaker the model can help to
        /// choose. Goes into the roleplay's `more_to_come`.
        more: bool,
        /// Only in "Let them talk". Goes into the roleplay's `left`.
        left: Option<Left>,
    },
    Stop(StopReason),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum StopReason {
    /// The number is reached.
    Number,
    /// Somebody spoke to the user, or waits for them.
    User,
    /// Somebody spoke to this persona, or waits for them. If it is the user's, who
    /// plays another now, offer to answer as this one. If another person plays them,
    /// that one is asked.
    StandsBy(Uuid),
    /// The model said that the scene has come to rest.
    Rest,
    /// The last reply says almost the same as one just before it.
    Repeats,
    /// Everyone who should answer has.
    Everyone,
    /// Nobody on stage can speak, whomever the user picked is not there, or the
    /// user picks every speaker.
    NoSpeaker,
    /// The model wrote nothing, however often it was asked. Offer to try again or
    /// to use another model.
    NoWords,
}

/// Who speaks now, or why nobody does. Call it again after every reply, with
/// what [`crate::ReplyReader`] found at its end, or what [`read_who_is_next`]
/// made of the answer to [`ask_who_is_next`].
///
/// Whom the user chose goes before everything but the number. To give just the
/// one reply they asked for, begin a stretch with `talk` at 1.
pub fn next_turn(scene: &Roleplay, turns: Turns, stretch: Stretch, said: Option<&str>) -> NextTurn {
    decide(scene, turns, stretch, said, None)
}

/// Who tries now, when a reply came back without any words. Never store such a
/// reply and never count it in `stretch.replies`. Not for a reply that the
/// service refused to write.
///
/// `failed` holds who wrote the empty ones since the last reply with words, the
/// oldest first. Everything else is as it was for [`next_turn`].
///
/// The same one tries again without being asked who is next, then somebody else,
/// once. So at most three requests bring nothing.
pub fn after_empty(
    scene: &Roleplay,
    turns: Turns,
    stretch: Stretch,
    said: Option<&str>,
    failed: &[Speaker],
) -> NextTurn {
    match *failed {
        [] => next_turn(scene, turns, stretch, said),
        [speaker] => match next_turn(scene, turns, stretch, said) {
            NextTurn::Speak { left, .. } => NextTurn::Speak {
                speaker,
                more: false,
                left,
            },
            stop => stop,
        },
        [first, second] if first == second && scene.chosen.is_none() => {
            match decide(scene, turns, stretch, said, Some(first)) {
                NextTurn::Stop(_) => NextTurn::Stop(StopReason::NoWords),
                speak => speak,
            }
        }
        _ => NextTurn::Stop(StopReason::NoWords),
    }
}

/// What `said` means for [`Stretch::waited`], once one more reply has come. Give
/// it what [`next_turn`] got. None if it goes on.
pub fn came_out(scene: &Roleplay, said: &str) -> Option<Over> {
    let name = said.trim().to_lowercase();
    match name.as_str() {
        "user" | ask::WAITS => Some(Over::User),
        "nobody" | ask::RESTS => Some(Over::Rest),
        _ => {
            (scene.is_the_user(&name) || scene.stands_by_as(&name).is_some()).then_some(Over::User)
        }
    }
}

/// Whether this new reply says almost the same as one just before it, or opens
/// with a long stretch of one, word for word. In "Let them talk", ask the same speaker once more, with [`Roleplay::again`] set, and store
/// what comes then in its place, unless that has no words. A second repeat stands,
/// and [`next_turn`] stops if it is almost the same as a whole. The reply is not
/// in `scene` yet.
pub fn says_it_again(scene: &Roleplay, reply: &str) -> bool {
    repeats(scene, reply, 0) || opens_with_another(scene, reply)
}

/// Whether a reply begins with a long stretch of an earlier one, whatever comes
/// after it. Quotation marks and other signs do not count.
fn opens_with_another(scene: &Roleplay, reply: &str) -> bool {
    /// Letters. Somebody may well quote a sentence.
    const LONG: usize = 150;
    let opening: String = letters(reply).take(LONG).collect();
    opening.chars().count() == LONG
        && earlier_replies(scene, 0)
            .any(|line| letters(&line.text).collect::<String>().contains(&opening))
}

/// Whether a reply has anything to show, once our own lines are out.
pub fn has_words(reply: &str) -> bool {
    !reply
        .trim_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '_' | '`' | '"'))
        .is_empty()
}

/// `without` cannot speak now, though they were next. So nothing that would end
/// the stretch is looked at again.
fn decide(
    scene: &Roleplay,
    turns: Turns,
    stretch: Stretch,
    said: Option<&str>,
    without: Option<Speaker>,
) -> NextTurn {
    let most = match stretch.talk {
        Some(0 | 1) => 1,
        Some(most) => most.clamp(SHORTEST_TALK, LONGEST_TALK),
        None => turns.most.clamp(1, STORY_LIMITS.turns),
    };
    let choice = Choice::new(scene, turns, stretch, without);
    // Without "Let them talk", a strict round is as long as it takes.
    let round = choice.strict && stretch.talk.is_none();
    let most = if round { LONGEST_ROUND } else { most };
    // A narrator who set the scene first has not answered the user.
    let only_told = choice.only_the_narrator_spoke();
    let most = most + u32::from(only_told && stretch.talk.is_none() && most == 1);
    let speak = |speaker| NextTurn::Speak {
        speaker,
        more: stretch.replies + 1 < most && choice.asks_after(speaker),
        left: stretch.talk.filter(|_| most > 1).map(|_| Left {
            after: most.saturating_sub(stretch.replies + 1),
            limit: most,
        }),
    };
    if stretch.replies > 0 {
        if round && choice.rounds() > 0 {
            return NextTurn::Stop(StopReason::Everyone);
        }
        if stretch.replies >= most {
            return NextTurn::Stop(StopReason::Number);
        }
    }
    if let Some(chosen) = scene.chosen {
        return match chosen {
            Speaker::User => NextTurn::Stop(StopReason::User),
            Speaker::Outside => NextTurn::Stop(StopReason::NoSpeaker),
            // The prompt says whom it is about.
            // The screen says that they are asked.
            Speaker::Character(id) if scene.players().any(|member| member.id == id) => {
                NextTurn::Stop(StopReason::StandsBy(id))
            }
            _ if scene.one_voice() => speak(Speaker::Narrator),
            Speaker::Narrator if scene.beside().is_some() => speak(chosen),
            Speaker::Character(id) if scene.is_on_stage(id) => speak(chosen),
            _ => NextTurn::Stop(StopReason::NoSpeaker),
        };
    }
    let nobody = choice.ready.is_empty() && !scene.one_voice() && !choice.narrates();
    if turns.order == TurnOrder::Manual || nobody {
        return NextTurn::Stop(StopReason::NoSpeaker);
    }

    let mut called = None;
    // In a strict round, everyone speaks once whatever is said.
    let first_round = choice.strict && choice.rounds() == 0;
    let goes_on = stretch.replies > 0 && without.is_none();
    if goes_on && !first_round && ends_in_a_repeat(scene) {
        return NextTurn::Stop(StopReason::Repeats);
    }
    if goes_on && choice.listens() {
        let too_soon = stretch.talk.is_some()
            && stretch.replies < REST_COUNTS_FROM
            && scene.others_to_talk_to();
        let said_so = said.and_then(|name| choice.understand(name));
        let asked = choice.asked().filter(|_| stretch.talk.is_none());
        match said_so {
            // Whoever is asked something answers, whatever the line says.
            _ if let Some(Asked::Member(speaker)) = asked => called = Some(speaker),
            _ if asked.is_none()
                && let Some(speaker) = choice.left_of_the_rest() =>
            {
                called = Some(speaker);
            }
            Some(Said::Next(_)) | None if let Some(Asked::User(whom)) = asked => {
                return NextTurn::Stop(whom);
            }
            None | Some(Said::Next(_))
                if asked == Some(Asked::Openly)
                    && !choice.others_are_named()
                    && !matches!(said_so, Some(Said::Next(next)) if choice.turned_to(next)) =>
            {
                return NextTurn::Stop(StopReason::User);
            }
            Some(Said::Over(_, _)) if too_soon || only_told => {}
            Some(Said::Over(over, sure)) if sure || choice.is_borne_out(over) => {
                return NextTurn::Stop(match over {
                    Over::User => waits_for(scene, said.unwrap_or_default()),
                    Over::Rest => StopReason::Rest,
                });
            }
            Some(Said::Over(_, _)) => {}
            Some(Said::Next(_)) if choice.strict => {}
            Some(Said::Next(speaker)) => called = Some(speaker),
            // "Let them talk" has a better way to find out: `ask_who_is_next`.
            None if stretch.talk.is_some() => {}
            None if only_told => {}
            None if let Some(asked) = asks_the_user(scene) => return NextTurn::Stop(asked),
            None if choice.all_named_have_answered() => {
                let last = scene.beside() == Some(NarratorTurn::LastEachRound);
                if last && choice.times(Speaker::Narrator) == 0 {
                    return speak(Speaker::Narrator);
                }
                return NextTurn::Stop(StopReason::Everyone);
            }
            None => {}
        }
    }
    // Whoever the scene director picks to answer the user, unless they had no words.
    if without.is_none()
        && choice.is_open()
        && let Some(Said::Next(speaker)) = said.and_then(|name| choice.understand(name))
        && choice.can_answer(speaker)
    {
        called = Some(speaker);
    }
    // Nor does whatever the narrator tells first take the word from whom the user asked.
    if only_told && let Some(asked) = choice.asked_by_the_user() {
        called = Some(asked);
    }
    let can = |speaker: &Speaker| Some(*speaker) != without;
    let next = choice
        .narrators_place(most)
        .filter(can)
        .or_else(|| choice.overdue().filter(can))
        .or(called)
        .or_else(|| choice.narrator_needed().filter(can))
        .or_else(|| choice.usual().filter(can));
    match next {
        Some(speaker) => speak(speaker),
        None => NextTurn::Stop(StopReason::Everyone),
    }
}

enum Said {
    /// And whether two signs say so already.
    Over(Over, bool),
    Next(Speaker),
}

/// Whom the last thing said in the newest reply asks something.
#[derive(Clone, Copy, PartialEq)]
enum Asked {
    Member(Speaker),
    /// The user, or somebody of theirs who stands by.
    User(StopReason),
    /// Nobody by name, in a reply to the user's message.
    Openly,
}

struct Choice<'a> {
    scene: &'a Roleplay,
    turns: Turns,
    stretch: Stretch,
    /// Everyone speaks once in each round, in order.
    strict: bool,
    /// Members on stage who are not muted, in the order of the cast. A strict
    /// round without a message of the user's goes on after whoever spoke last.
    ready: Vec<&'a Member>,
    /// Those who speak in each round, in order: `ready`, and a narrator who has
    /// a fixed place in it.
    round: Vec<Speaker>,
    last_speaker: Option<Speaker>,
    /// Who spoke in this stretch, the newest first.
    spoken: Vec<Speaker>,
    /// What the newest reply was told in "Let them talk".
    newest: Option<Left>,
}

impl<'a> Choice<'a> {
    fn new(scene: &'a Roleplay, turns: Turns, stretch: Stretch, without: Option<Speaker>) -> Self {
        let strict = turns.order == TurnOrder::List && !scene.one_voice();
        let ready: Vec<&Member> = scene
            .who_can_speak()
            .filter(|member| Some(from(member)) != without)
            .collect();
        // Everyone in the cast, so that the place of somebody who has left since
        // still counts.
        let mut round: Vec<Speaker> = scene
            .cast
            .iter()
            .map(|member| Speaker::Character(member.id))
            .collect();
        match scene.beside() {
            Some(NarratorTurn::FirstEachRound) => round.insert(0, Speaker::Narrator),
            Some(NarratorTurn::LastEachRound) => round.push(Speaker::Narrator),
            _ => {}
        }
        let mut before = scene.story().rev().skip(stretch.replies as usize);
        if let Some((_, line)) = before.next().filter(|_| strict) {
            let begin = round.iter().position(|speaker| *speaker == line.from);
            round.rotate_left(begin.map_or(0, |at| at + 1));
        }
        let speaks = |speaker: &Speaker| match speaker {
            Speaker::Character(id) => ready.iter().any(|member| member.id == *id),
            other => Some(*other) != without,
        };
        round.retain(speaks);
        let newest = stretch.talk.map(|limit| {
            let limit = limit.clamp(SHORTEST_TALK, LONGEST_TALK);
            Left {
                after: limit.saturating_sub(stretch.replies),
                limit,
            }
        });
        Self {
            scene,
            turns,
            stretch,
            newest,
            strict,
            round,
            ready,
            last_speaker: scene.story().next_back().map(|(_, line)| {
                // Whoever the user has just written for does not answer that.
                let own = scene.cast.iter().find(|member| line.is_by(member.id));
                own.map_or(line.from, from)
            }),
            spoken: scene
                .story()
                .rev()
                .take(stretch.replies as usize)
                .map(|(_, line)| line.from)
                .collect(),
        }
    }

    fn times(&self, speaker: Speaker) -> usize {
        self.spoken.iter().filter(|from| **from == speaker).count()
    }

    /// How often everyone has spoken in this stretch.
    fn rounds(&self) -> usize {
        let times = self.round.iter().map(|speaker| self.times(*speaker));
        times.min().unwrap_or_default()
    }

    /// Whether nobody but a narrator beside the cast has answered the user's
    /// message, although somebody is there whom it concerns.
    fn only_the_narrator_spoke(&self) -> bool {
        let mut story = self.scene.story().rev();
        let message = story.nth(self.stretch.replies as usize);
        self.stretch.replies > 0
            && message.is_some_and(|(_, line)| line.from == Speaker::User)
            && !self.scene.one_voice()
            && (self.ready.len() == 1 || !self.talk().is_empty())
            && self.spoken.iter().all(|from| *from == Speaker::Narrator)
    }

    /// Whom the message that this stretch answers names or means, if they have heard it.
    fn asked_by_the_user(&self) -> Option<Speaker> {
        if self.strict {
            return None;
        }
        let mut story = self.scene.story().rev();
        let (_, message) = story.nth(self.stretch.replies as usize)?;
        let mut heard = self.ready.clone();
        heard.retain(|member| message.from == Speaker::User && message.known_to(member.id));
        let named = self.named_by_the_user().into_iter();
        let mut named = named.filter_map(|id| heard.iter().find(|member| member.id == id));
        let asked = named.next().copied().or_else(|| self.meant(&heard));
        asked.map(from)
    }

    /// Whom the user's message names. With "the rest of you" that is everybody but those it
    /// names and whoever has just talked with them.
    fn named_by_the_user(&self) -> Vec<Uuid> {
        let mut story = self.scene.story().rev().skip(self.stretch.replies as usize);
        let message = story.next().map(|(_, line)| line);
        let Some(message) = message.filter(|line| line.from == Speaker::User) else {
            return Vec::new();
        };
        let named = named_in(&message.text, &self.scene.cast);
        if !turns_to_the_rest(&message.text) {
            return named;
        }
        let mut before = story.map(|(_, line)| line.from);
        let talked = before.find(|from| matches!(from, Speaker::Character(_)));
        let others = self.ready.iter().filter(|member| {
            !named.contains(&member.id)
                && Some(from(member)) != talked
                && message.known_to(member.id)
        });
        let others: Vec<Uuid> = others.map(|member| member.id).collect();
        if others.is_empty() { named } else { others }
    }

    /// Of those whom the user meant with "the rest of you", the next one who has not
    /// answered. Then the word of a model that it is over comes too soon.
    fn left_of_the_rest(&self) -> Option<Speaker> {
        let mut story = self.scene.story().rev();
        let (_, message) = story.nth(self.stretch.replies as usize)?;
        if self.strict || self.stretch.talk.is_some() || !turns_to_the_rest(&message.text) {
            return None;
        }
        let rest = self.named_by_the_user().into_iter().map(Speaker::Character);
        let may_speak = self.may_speak();
        rest.filter(|one| !self.spoken.contains(one))
            .find(|one| may_speak.iter().any(|member| from(member) == *one))
    }

    /// Whether this order lets a narrator beside the cast speak unasked.
    fn narrates(&self) -> bool {
        let speaks = self.scene.beside();
        speaks.is_some_and(|speaks| speaks != NarratorTurn::WhenAsked)
    }

    /// The narrator, if this reply is the place the user gave them in each
    /// round. Orders without rounds of their own have one in each stretch.
    fn narrators_place(&self, most: u32) -> Option<Speaker> {
        // The only reply belongs to a character.
        if self.strict || (most == 1 && !self.ready.is_empty()) {
            return None;
        }
        let first = self.stretch.replies == 0;
        let last = self.stretch.replies + 1 == most;
        let others = self.ready.iter().map(|m| Speaker::Character(m.id));
        let own = self.times(Speaker::Narrator);
        let pooled = self.turns.order == TurnOrder::Pooled;
        let all_have = pooled && others.clone().all(|other| self.times(other) > own);
        let begins = pooled
            && self.stretch.talk.is_some()
            && others.clone().all(|other| self.times(other) == own);
        let here = match self.scene.beside()? {
            NarratorTurn::FirstEachRound => first || begins,
            NarratorTurn::LastEachRound => last || all_have,
            NarratorTurn::WhenNeeded | NarratorTurn::WhenAsked => false,
        };
        (here && self.last_speaker != Some(Speaker::Narrator)).then_some(Speaker::Narrator)
    }

    /// The narrator, for a new scene, an event that has begun, or when nobody else
    /// can answer.
    fn narrator_needed(&self) -> Option<Speaker> {
        if !self.narrates() {
            return None;
        }
        let goes_on = self.stretch.replies == 0 || self.stretch.talk.is_some();
        let when_needed = self.scene.beside() == Some(NarratorTurn::WhenNeeded);
        let alone = self.ready.is_empty() || (when_needed && self.others().is_empty());
        let needed = (alone && goes_on)
            || (when_needed
                && (self.scene.is_new_scene()
                    || self.the_user_only_does()
                    || (self.stretch.replies == 0 && it_passes(self.scene))
                    || self.scene.somebody_came()
                    || self.scene.event_waits));
        let again = self.last_speaker == Some(Speaker::Narrator) && !self.ready.is_empty();
        (needed && !again).then_some(Speaker::Narrator)
    }

    /// Whether the user has done something and spoken to nobody, as in "I go to the
    /// window". Then it is for the narrator to say what they find. It is a guess, so
    /// not again within a few messages, not while they are busy with somebody, and not
    /// after a question: whoever is asked and nods has answered. Many write what they
    /// say without quotation marks, and that is no doing.
    fn the_user_only_does(&self) -> bool {
        const FREE: usize = 5;
        let mut story = self.scene.story().rev().map(|(_, line)| line);
        let Some(message) = story.next().filter(|line| line.from == Speaker::User) else {
            return false;
        };
        if self.stretch.replies > 0 || story.take(FREE).any(|line| line.from == Speaker::Narrator) {
            return false;
        }
        let text = message.text.trim().to_lowercase();
        let text = text.as_str();
        let speaks = text.contains(SPEAKS);
        let before = || self.scene.story().rev().skip(1).map(|(_, line)| line);
        if before()
            .next()
            .is_some_and(|line| last_question(&line.text).is_some())
        {
            return false;
        }
        let in_quotes = quotes_what_they_say(self.scene);
        let does = text.starts_with('*') || (in_quotes && find_word(text, "i").is_some());
        does && !speaks && !with_somebody(text, &self.scene.cast)
    }

    /// Whether what the last reply says about going on counts now. In a strict
    /// order it does only when it closes a round.
    fn listens(&self) -> bool {
        let closed_a_round = || {
            let last = self.spoken.first();
            let last = last.filter(|speaker| self.round.contains(speaker));
            last.is_some_and(|last| self.times(*last) == self.rounds())
        };
        !self.strict || closed_a_round()
    }

    /// Whether to ask the model of this speaker who comes next.
    fn asks_after(&self, speaker: Speaker) -> bool {
        let rounds = self.rounds();
        let closes_a_round = || {
            let mut round = self.round.iter();
            round.all(|other| (*other == speaker) == (self.times(*other) == rounds))
        };
        match self.turns.order {
            _ if self.scene.one_voice() => true,
            TurnOrder::Manual => false,
            TurnOrder::List => self.stretch.talk.is_some() && closes_a_round(),
            TurnOrder::Natural | TurnOrder::Pooled => true,
        }
    }

    /// Whether there is a second sign for what the last reply said, or none is
    /// needed.
    fn is_borne_out(&self, over: Over) -> bool {
        if self.stretch.talk.is_none()
            || self.stretch.waited == Some(over)
            || !self.scene.others_to_talk_to()
        {
            return true;
        }
        match over {
            Over::User => asks_the_user(self.scene).is_some(),
            Over::Rest => {
                // Earlier ones are often said while a scene gets going.
                let rested = self.stretch.rested.filter(|n| *n >= REST_COUNTS_FROM);
                let since = rested.and_then(|n| self.stretch.replies.checked_sub(n));
                since.is_some_and(|before| (1..=REST_LASTS).contains(&before))
                    // The last ones were asked to bring the scene to a close.
                    || self.newest.is_some_and(Left::is_near_the_end)
            }
        }
    }

    /// Those who can answer whoever spoke last. Nobody answers themselves unless
    /// that is allowed.
    fn others(&self) -> Vec<&'a Member> {
        let mut others = self.ready.clone();
        others.retain(|member| {
            self.turns.repeat || Some(Speaker::Character(member.id)) != self.last_speaker
        });
        others
    }

    /// Those who may speak now. Someone who is alone goes on alone if the user
    /// lets them talk.
    fn may_speak(&self) -> Vec<&'a Member> {
        let others = self.others();
        let alone = others.is_empty() && (self.stretch.replies == 0 || self.stretch.talk.is_some());
        if alone { self.ready.clone() } else { others }
    }

    /// Whether only chance would say who answers the user's message: nobody is named or
    /// meant, nobody spoke to them in the narrator's words, nothing calls for the narrator,
    /// and several have heard it, of whom not just one talks with them. Then the scene
    /// director may say who it is. Not with others who play, because their people cannot be
    /// picked, and the message may be for them.
    fn is_open(&self) -> bool {
        let mut story = self.scene.story().rev().map(|(_, line)| line.from);
        if story.next() != Some(Speaker::User)
            || self.stretch.replies > 0
            || self.stretch.talk.is_some()
            || self.turns.order != TurnOrder::Natural
            || self.scene.chosen.is_some()
            || self.scene.one_voice()
            || self.scene.named_players().next().is_some()
        {
            return false;
        }
        let may_speak = self.may_speak();
        let (heard, talk) = (self.heard(&may_speak), self.talk());
        let talks = heard.iter().filter(|member| talk.contains(&member.id));
        heard.len() > 1
            && talks.count() != 1
            && self.narrators_place(self.turns.most.max(1)).is_none()
            && self.narrator_needed().is_none()
            && self.called_for(&may_speak).is_none()
            && self.meant(&may_speak).is_none()
            && self.spoke_to_the_user(&may_speak).is_none()
    }

    /// Whether they know the newest message.
    fn can_answer(&self, speaker: Speaker) -> bool {
        let heard = self.heard(&self.ready);
        speaker == Speaker::Narrator || heard.into_iter().any(|member| from(member) == speaker)
    }

    /// Whoever joins with the newest message has not heard it, and could not answer it.
    fn heard(&self, members: &[&'a Member]) -> Vec<&'a Member> {
        let mut heard = members.to_vec();
        if let Some((_, last)) = self.scene.story().next_back() {
            heard.retain(|member| last.known_to(member.id));
        }
        heard
    }

    /// Whether a model may name the narrator as the next one.
    fn may_call_narrator(&self) -> bool {
        let twice = self.last_speaker == Some(Speaker::Narrator) && !self.ready.is_empty();
        self.scene.beside() == Some(NarratorTurn::WhenNeeded) && !twice
    }

    /// What the model's own line means. None if it names nobody who can speak.
    fn understand(&self, name: &str) -> Option<Said> {
        let name = name.trim().to_lowercase();
        let is = |other: &str| name == other.trim().to_lowercase();
        if let Some(over) = came_out(self.scene, &name) {
            let sure = [ask::WAITS, ask::RESTS].contains(&name.as_str());
            return Some(Said::Over(over, sure));
        }
        if name == "narrator" && (self.scene.one_voice() || self.may_call_narrator()) {
            return Some(Said::Next(Speaker::Narrator));
        }
        if self.scene.one_voice() {
            return None;
        }
        let mut named = self.may_speak().into_iter().filter(|member| {
            is(member.name()) || is(&member.card.name) || is(&member.id.to_string())
        });
        match (named.next(), named.next()) {
            (Some(member), None) => Some(Said::Next(Speaker::Character(member.id))),
            _ => None,
        }
    }

    /// The next one by the order the user set. None if everyone who should
    /// answer has.
    fn usual(&self) -> Option<Speaker> {
        if self.scene.one_voice() {
            // One reply to each message, unless the narrator says it goes on.
            let goes_on = self.stretch.replies == 0 || self.stretch.talk.is_some();
            return goes_on.then_some(Speaker::Narrator);
        }
        // A new round begins only while the user lets them talk.
        let over = self.rounds() > 0 && self.stretch.talk.is_none();
        let may_speak = self.may_speak();
        let mut random = Random::new(self.scene.turn_seed);
        let member = match self.turns.order {
            TurnOrder::Manual => None,
            TurnOrder::Natural => self
                .called_for(&may_speak)
                .or_else(|| self.meant(&may_speak))
                .or_else(|| self.spoke_to_the_user(&may_speak))
                .or_else(|| self.of_the_talk(&may_speak, &mut random)),
            TurnOrder::List | TurnOrder::Pooled if over => None,
            TurnOrder::List => {
                let twice = |speaker: &Speaker| {
                    let twice = !self.turns.repeat && Some(*speaker) == self.last_speaker;
                    twice && self.round.len() > 1
                };
                let round = self.round.iter().copied();
                // The first of those who have spoken least.
                return round
                    .filter(|speaker| !twice(speaker))
                    .min_by_key(|speaker| self.times(*speaker));
            }
            TurnOrder::Pooled => {
                let times = |member: &Member| self.times(Speaker::Character(member.id));
                let fewest = may_speak.iter().map(|member| times(member)).min()?;
                // Everyone has spoken, and only the narrator is left.
                let once = self.ready.iter().all(|member| times(member) > 0);
                if once && self.stretch.talk.is_none() {
                    return None;
                }
                let mut left = may_speak;
                left.retain(|member| times(member) == fewest);
                Some(left[random.below(left.len())])
            }
        }?;
        Some(Speaker::Character(member.id))
    }

    /// In "Let them talk", somebody who has been quiet for so long that a few others keep
    /// the scene to themselves. In a group of eight, models named the same three again and
    /// again, and one never spoke. Not while somebody else has just been asked something.
    ///
    /// Several are often due at once. One after the other, always in the same order, they
    /// read like a roll call. So it is any of them, and then the others have two turns.
    fn overdue(&self) -> Option<Speaker> {
        if self.stretch.talk.is_none()
            || self.stretch.replies == 0
            || self.turns.order != TurnOrder::Natural
            || self.scene.one_voice()
        {
            return None;
        }
        let long = quiet_from(self.ready.len());
        let lines = self.scene.story().rev();
        let lines = lines.filter(|(_, line)| matches!(line.from, Speaker::Character(_)));
        let lines = lines.map(|(_, line)| line.from).take(long + TURNS_BETWEEN);
        let lately: Vec<Speaker> = lines.collect();
        let was_quiet = |who: Speaker, before: &[Speaker]| {
            before.len() >= long && !before[..long].contains(&who)
        };
        let just_came =
            (0..TURNS_BETWEEN.min(lately.len())).any(|n| was_quiet(lately[n], &lately[n + 1..]));
        let mut quiet = self.ready.clone();
        quiet.retain(|member| {
            let may = member.importance != Importance::Minor && member.card.talkativeness() > 0.0;
            may && was_quiet(from(member), &lately)
        });
        if just_came || quiet.is_empty() {
            return None;
        }
        let (_, last) = self.scene.story().next_back()?;
        let names_another = || {
            let mut named = named_in(&last.text, &self.scene.cast).into_iter();
            named.any(|id| !last.is_by(id))
        };
        let is_asked = last
            .text
            .trim_end_matches(['"', '*', '”', '«', ' ', '\n'])
            .ends_with('?')
            && names_another();
        let mut random = Random::new(self.scene.turn_seed);
        (!is_asked).then(|| from(quiet[random.below(quiet.len())]))
    }

    /// Who said the last thing in the narrator's words that the user answers, as in
    /// every opening: whoever is named beside the last quotation.
    fn spoke_to_the_user(&self, members: &[&'a Member]) -> Option<&'a Member> {
        if self.stretch.replies > 0 {
            return None;
        }
        let mut story = self.scene.story().rev().map(|(_, line)| line);
        story.next().filter(|line| line.from == Speaker::User)?;
        let told = story.next().filter(|line| line.from == Speaker::Narrator)?;
        let text = &told.text;
        let end = text.rfind(QUOTES)?;
        let quote = text[..end].rfind(QUOTES)?;
        let after = text[end..].lines().next().unwrap_or_default();
        let named = |text: &str| -> Vec<Uuid> {
            let mut named = named_in(text, &self.scene.cast);
            named.retain(|id| self.ready.iter().any(|member| member.id == *id));
            named
        };
        // "Sit," says Marta. Or else: Marta looks up. "Sit."
        let speaker = named(after).first().copied().or_else(|| {
            let before = text[..quote].lines().rev();
            let mut outside = before.map(|line| named(&outside_quotes(line)));
            outside.find_map(|named| named.last().copied())
        })?;
        members.iter().copied().find(|member| member.id == speaker)
    }

    /// Whether the newest reply names them: Ilse looks at Teodor. "What do we do?"
    fn turned_to(&self, next: Speaker) -> bool {
        let reply = self.scene.story().next_back();
        let named = reply.map_or_else(Vec::new, |(_, line)| named_in(&line.text, &self.scene.cast));
        named.into_iter().any(|id| Speaker::Character(id) == next)
    }

    /// Whether the user's message named somebody who has not answered yet.
    fn others_are_named(&self) -> bool {
        let named = self.named_by_the_user();
        self.ready
            .iter()
            .any(|member| named.contains(&member.id) && !self.spoken.contains(&from(member)))
    }

    /// Whether the newest reply ends in a question, and for whom it is. What somebody
    /// does while they wait may still follow.
    fn asked(&self) -> Option<Asked> {
        if self.strict || self.scene.one_voice() {
            return None;
        }
        let mut story = self.scene.story().rev().map(|(_, line)| line);
        let reply = story.next()?;
        if !matches!(reply.from, Speaker::Character(_)) {
            return None;
        }
        let question = last_question(&reply.text)?.to_lowercase();
        let is_called = |member: &&Member| {
            let name = member.name().trim().to_lowercase();
            let mut names = std::iter::once(name.as_str()).chain(name_words(&name));
            names.any(|name| calls(&question, name))
        };
        let others = self.others();
        let mut called = others.iter().copied().filter(|one| !reply.is_by(one.id));
        if let Some(member) = called.find(is_called) {
            return Some(Asked::Member(from(member)));
        }
        if let Some(whom) = asks_the_user(self.scene) {
            return Some(Asked::User(whom));
        }
        let answers_the_user = story.next().is_some_and(|line| line.from == Speaker::User);
        answers_the_user.then_some(Asked::Openly)
    }

    /// The first one named who has not spoken since. Looks at the replies of
    /// this stretch and at the message that they answer. Two who have kept the
    /// conversation to themselves do not bring in each other.
    fn called_for(&self, may_speak: &[&'a Member]) -> Option<&'a Member> {
        let quiet = self.scene.left_out();
        let may_speak: Vec<&Member> = may_speak
            .iter()
            .copied()
            .filter(|member| quiet.is_empty() || quiet.iter().any(|other| other.id == member.id))
            .collect();
        let mut since: Vec<Uuid> = Vec::new();
        let lines = self.stretch.replies as usize + 1;
        for (_, line) in self.scene.story().rev().take(lines) {
            let named = match line.from {
                Speaker::User => self.named_by_the_user(),
                _ => named_in(&line.text, &self.scene.cast),
            };
            let named = named
                .into_iter()
                .filter(|id| !since.contains(id))
                .find_map(|id| may_speak.iter().find(|member| member.id == id));
            if let Some(member) = named {
                return Some(member);
            }
            if let Speaker::Character(id) = line.from {
                since.push(id);
            }
        }
        None
    }

    /// Whom the user's message means without a name, as in "the man with the
    /// chessboard": the only one whose short line, or what can be seen of them now,
    /// holds the same words. One word is enough only where something is asked, or
    /// taking a coat would call whoever wears one.
    fn meant(&self, members: &[&'a Member]) -> Option<&'a Member> {
        if self.stretch.talk.is_some() || self.spoken.iter().any(|from| *from != Speaker::Narrator)
        {
            return None;
        }
        let mut story = self.scene.story().rev();
        let (_, message) = story.nth(self.stretch.replies as usize)?;
        if message.from != Speaker::User {
            return None;
        }
        let said = telling_words(&message.text);
        let least = if message.text.contains(['?', '\u{ff1f}']) {
            1
        } else {
            2
        };
        let seen = self.scene.ledger.as_deref().unwrap_or_default();
        let hits = |member: &Member| {
            let name = member.name();
            let seen = seen.iter().filter_map(|line| {
                let more = line.strip_prefix(name)?;
                more.starts_with([':', '.']).then_some(more)
            });
            let about: String = seen
                .chain(member.brief.as_deref())
                .collect::<Vec<_>>()
                .join("\n");
            let about = telling_words(&about);
            said.iter()
                .filter(|word| about.iter().any(|other| is_like(word, other)))
                .count()
        };
        let mut fitting = self.ready.iter().filter(|member| hits(member) > 0);
        let one = fitting.next().filter(|member| hits(member) >= least)?;
        let only = fitting.next().is_none();
        members
            .iter()
            .copied()
            .find(|member| only && member.id == one.id)
    }

    /// Who answers the user when nobody is named. That is somebody who is part of the
    /// talk: whoever is only there does not speak up because they have been quiet.
    /// Without a talk so far, it is anybody.
    fn of_the_talk(&self, members: &[&'a Member], random: &mut Random) -> Option<&'a Member> {
        if self.stretch.talk.is_some() {
            return self.by_talkativeness(members, random);
        }
        let heard = self.heard(members);
        let members = if heard.is_empty() { members } else { &heard };
        let talk = self.talk();
        // Where nobody has talked yet, anybody may begin.
        let before = self.scene.story().rev().skip(self.stretch.replies as usize);
        let begins = !before
            .take(1 + LATELY)
            .any(|(_, line)| self.ready.iter().any(|member| from(member) == line.from));
        if begins {
            return self.by_talkativeness(members, random);
        }
        // The one who spoke last is the likeliest.
        let likely = |member: &&'a Member| {
            let at = talk.iter().position(|id| *id == member.id);
            at.map_or(0.0, |at| {
                member.card.talkativeness() * matters(member) * (talk.len() - at) as f64
            })
        };
        let weights: Vec<f64> = members.iter().map(likely).collect();
        match draw(&weights, random) {
            Some(at) => Some(members[at]),
            // Somebody has to begin, also right after the only one who talks.
            None if self.stretch.replies == 0 => self.by_talkativeness(members, random),
            None => None,
        }
    }

    /// Those who are part of what goes on: whoever spoke lately, the newest first, and
    /// then whomever the user's message or a reply to it names.
    fn talk(&self) -> Vec<Uuid> {
        let replies = self.stretch.replies as usize;
        let mut talk: Vec<Uuid> = Vec::new();
        let mut add = |id: Uuid| {
            if self.ready.iter().any(|member| member.id == id) && !talk.contains(&id) {
                talk.push(id);
            }
        };
        let story = || self.scene.story().rev().map(|(_, line)| line);
        for line in story().take(replies + 1 + LATELY) {
            if let Speaker::Character(id) = line.from {
                add(id);
            }
        }
        for line in story().take(replies + 1) {
            named_in(&line.text, &self.scene.cast)
                .into_iter()
                .for_each(&mut add);
        }
        talk
    }

    /// Draws one. Whoever has been quiet for longer or matters more is likelier.
    fn by_talkativeness(&self, members: &[&'a Member], random: &mut Random) -> Option<&'a Member> {
        let weights: Vec<f64> = members
            .iter()
            .map(|member| {
                let story = self.scene.story().rev();
                let mut replies = story.filter(|(_, line)| line.from != Speaker::User);
                let since = replies.position(|(_, line)| line.from == from(member));
                let longest = self.ready.len();
                let quiet = since.map_or(longest, |since| (since + 1).min(longest));
                member.card.talkativeness() * quiet as f64 * matters(member)
            })
            .collect();
        match draw(&weights, random) {
            Some(at) => Some(members[at]),
            None if members.is_empty() => None,
            None => Some(members[random.below(members.len())]),
        }
    }

    /// Whether the user's message named someone who can speak, and all of those
    /// have.
    fn all_named_have_answered(&self) -> bool {
        let mut named = self.named_by_the_user();
        named.retain(|id| self.ready.iter().any(|member| member.id == *id));
        self.turns.order == TurnOrder::Natural
            && !named.is_empty()
            && named
                .iter()
                .all(|id| self.spoken.contains(&Speaker::Character(*id)))
    }
}

/// See [`TOO_QUIET`].
fn quiet_from(ready: usize) -> usize {
    TOO_QUIET.max(ready + ready / 2)
}

fn matters(member: &Member) -> f64 {
    match member.importance {
        Importance::Minor => 0.5,
        Importance::Supporting => 0.75,
        Importance::Standard => 1.0,
        Importance::Important => 1.25,
        Importance::Critical => 1.5,
    }
}

/// The words that can tell one person from another, each once.
fn telling_words(text: &str) -> Vec<String> {
    /// Common ones with four letters or more. In another language more words count.
    const COMMON: [&str; 40] = [
        "about", "again", "back", "been", "before", "could", "down", "eyes", "from", "good",
        "hand", "hands", "have", "here", "into", "just", "like", "look", "looks", "much", "never",
        "only", "over", "says", "some", "than", "that", "their", "them", "then", "there", "they",
        "this", "very", "what", "when", "where", "will", "with", "your",
    ];
    let text = text.to_lowercase();
    let mut words: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.chars().count() >= 4 && !COMMON.contains(word))
        .map(str::to_owned)
        .collect();
    words.sort();
    words.dedup();
    words
}

/// The same word, or one that begins the other, such as "chess" and "chessboard".
fn is_like(one: &str, other: &str) -> bool {
    let long = |word: &str| word.chars().count() >= 5;
    one == other || (long(one) && other.starts_with(one)) || (long(other) && one.starts_with(other))
}

/// None if all weigh nothing.
fn draw(weights: &[f64], random: &mut Random) -> Option<usize> {
    let mut left = random.fraction() * weights.iter().sum::<f64>();
    weights.iter().position(|weight| {
        left -= weight;
        left < 0.0
    })
}

fn from(member: &Member) -> Speaker {
    Speaker::Character(member.id)
}

impl Roleplay {
    /// Whether this is the name of whoever is played.
    fn is_the_user(&self, name: &str) -> bool {
        name.trim().to_lowercase() == self.persona.name.trim().to_lowercase()
    }

    /// The persona standing by who has this name.
    fn stands_by_as(&self, name: &str) -> Option<&Member> {
        let name = name.trim().to_lowercase();
        self.standing_by().find(|member| {
            [member.name(), &member.card.name]
                .map(|own| own.trim().to_lowercase())
                .contains(&name)
        })
    }

    /// Members on stage who may take turns.
    pub(crate) fn who_can_speak(&self) -> impl Iterator<Item = &Member> {
        let stage = self.cast.iter().filter(|member| member.on_stage());
        stage.filter(|member| !member.muted && !member.player)
    }

    /// Whether the characters can talk without the user.
    pub(crate) fn others_to_talk_to(&self) -> bool {
        self.who_can_speak().nth(1).is_some()
    }

    /// Those who could speak but have not while two others kept the conversation
    /// to themselves, the longest quiet first. Empty if nobody does that.
    pub(crate) fn left_out(&self) -> Vec<&Member> {
        let lines = self.story().rev().map(|(_, line)| line.from);
        let held: Vec<Speaker> = lines
            .take_while(|from| *from != Speaker::User)
            .filter(|from| matches!(from, Speaker::Character(_)))
            .take(HELD)
            .collect();
        let mut holding: Vec<Speaker> = Vec::new();
        for &from in &held {
            if !holding.contains(&from) {
                holding.push(from);
            }
        }
        if holding.len() > 2 || held.len() < HELD {
            return Vec::new();
        }
        let mut quiet: Vec<&Member> = self
            .who_can_speak()
            .filter(|member| !holding.contains(&from(member)))
            .collect();
        quiet.sort_by_key(|member| {
            let mut story = self.story().rev();
            let since = story.position(|(_, line)| line.from == from(member));
            Reverse(since.unwrap_or(usize::MAX))
        });
        quiet
    }
}

/// What a message holds in which somebody speaks or asks.
const SPEAKS: [char; 9] = ['"', '“', '”', '„', '«', '»', '「', '?', '？'];

/// Whether the user sets what they say in quotation marks. Without them nobody can
/// tell it from what they do.
fn quotes_what_they_say(scene: &Roleplay) -> bool {
    let mut before = scene.story().rev().skip(1).map(|(_, line)| line);
    before.any(|line| line.from == Speaker::User && line.text.contains(QUOTES))
}

/// Whether what the user does, in small letters, has to do with somebody.
fn with_somebody(text: &str, cast: &[Member]) -> bool {
    const SOMEBODY: [&str; 9] = [
        "you", "your", "he", "him", "his", "she", "her", "they", "them",
    ];
    SOMEBODY.iter().any(|word| find_word(text, word).is_some()) || !named_in(text, cast).is_empty()
}

/// "What about the rest of you?" speaks to all who have not been spoken to.
fn turns_to_the_rest(text: &str) -> bool {
    const REST: [&str; 6] = [
        "the rest of you",
        "you others",
        "what about everyone else",
        "what about everybody else",
        "how about everyone else",
        "how about everybody else",
    ];
    let text = text.to_lowercase();
    REST.iter().any(|words| find_word(&text, words).is_some())
}

const QUOTES: [char; 6] = ['"', '\u{201c}', '\u{201d}', '\u{201e}', '\u{ab}', '\u{bb}'];

/// The question that is the last thing somebody says.
fn last_question(text: &str) -> Option<&str> {
    let at = text.rfind(['?', '\u{ff1f}', '\u{61f}'])?;
    let (before, rest) = text.split_at(at);
    let rest = rest.trim_start_matches(['?', '\u{ff1f}', '\u{61f}', '!', '.', '*', '_', ')']);
    let told = rest.trim_start_matches(QUOTES);
    // Only after a quote that ends here can it be told and not said.
    if told.contains(QUOTES) || (told.len() == rest.len() && !told.trim().is_empty()) {
        return None;
    }
    let begins = |c: char| QUOTES.contains(&c) || matches!(c, '.' | '!' | '?' | '\n');
    Some(before.rsplit(begins).next().unwrap_or(before))
}

/// Whether somebody is spoken to by this name: "Teodor, is it?", "Is it, Teodor?"
fn calls(question: &str, name: &str) -> bool {
    let Some(at) = find_word(question, name) else {
        return false;
    };
    let before = question[..at].trim_end();
    let after = question[at + name.len()..].trim_start();
    (before.is_empty() && (after.is_empty() || after.starts_with(',')))
        || (before.ends_with(',') && (after.is_empty() || after.starts_with(',')))
}

/// Whom of the user's own the last question of the last paragraph is for: they
/// are named up to there, and nobody else on stage is.
fn asks_the_user(scene: &Roleplay) -> Option<StopReason> {
    let (_, line) = scene.story().next_back()?;
    let last = line.text.trim().lines().next_back().unwrap_or_default();
    let end = last.rfind(['?', '\u{ff1f}', '\u{61f}'])?;
    let question = last[..end].to_lowercase();
    let standing_by = |id: Uuid| scene.standing_by().any(|member| member.id == id);
    let someone_else = named_in(last, &scene.cast)
        .into_iter()
        .any(|id| !line.is_by(id) && scene.is_on_stage(id) && !standing_by(id));
    if someone_else {
        return None;
    }
    let others = scene.standing_by().filter(|member| !line.is_by(member.id));
    let played: Vec<(StopReason, String)> =
        std::iter::once((StopReason::User, scene.persona.name.trim().to_lowercase()))
            .chain(others.map(|member| {
                let name = member.name().trim().to_lowercase();
                (StopReason::StandsBy(member.id), name)
            }))
            .collect();
    // A family name that two of them share is neither's.
    let shared = |word: &str| {
        let with = |name: &String| name_words(name).any(|other| other == word);
        played.iter().filter(|(_, name)| with(name)).count() > 1
    };
    let named = |name: &str| {
        std::iter::once(name)
            .chain(name_words(name).filter(|word| !shared(word)))
            .any(|name| find_word(&question, name).is_some())
    };
    played
        .iter()
        .find_map(|(whom, name)| named(name).then_some(*whom))
}

/// For whom the story waits, once it is clear that it does. `said` is what
/// [`next_turn`] got.
fn waits_for(scene: &Roleplay, said: &str) -> StopReason {
    let named = scene.stands_by_as(said);
    let asked = || match scene.is_the_user(said) {
        true => None,
        false => asks_the_user(scene),
    };
    named
        .map(|member| StopReason::StandsBy(member.id))
        .or_else(asked)
        .unwrap_or(StopReason::User)
}

fn ends_in_a_repeat(scene: &Roleplay) -> bool {
    let mut replies = scene.story().rev();
    let newest = replies.find(|(_, line)| line.from != Speaker::User);
    newest.is_some_and(|(_, line)| repeats(scene, &line.text, 1))
}

/// Whether this says almost the same as a reply just before it. `skip` leaves out
/// the newest ones.
fn repeats(scene: &Roleplay, reply: &str, skip: usize) -> bool {
    let reply = pieces(reply);
    // "Yes." twice is a conversation.
    const TOO_SHORT: usize = 12;
    let mut earlier = earlier_replies(scene, skip);
    reply.len() >= TOO_SHORT
        && earlier.any(|line| {
            let earlier = pieces(&line.text);
            let shared = reply.intersection(&earlier).count();
            shared * 2 * 100 >= (reply.len() + earlier.len()) * 85
        })
}

/// The newest first.
fn earlier_replies(scene: &Roleplay, skip: usize) -> impl Iterator<Item = &crate::Line> {
    let replies = scene.story().rev().map(|(_, line)| line);
    let replies = replies.filter(|line| line.from != Speaker::User);
    replies.skip(skip).take(COMPARED)
}

/// Small letters and digits, without spaces and signs.
fn letters(text: &str) -> impl Iterator<Item = char> {
    let small = text.chars().flat_map(char::to_lowercase);
    small.filter(|c| c.is_alphanumeric())
}

/// Every three letters in a row, which works in scripts without spaces too.
fn pieces(text: &str) -> HashSet<[char; 3]> {
    let letters: Vec<char> = letters(text).collect();
    letters.windows(3).map(|w| [w[0], w[1], w[2]]).collect()
}

/// Words of a name that can stand for all of it.
pub(crate) fn name_words(name: &str) -> impl Iterator<Item = &str> {
    /// In any case, as in "The Ferryman".
    const NEVER: [&str; 8] = ["the", "and", "for", "his", "her", "der", "die", "das"];
    /// Only as they stand here, because Van, Del and Les are first names too.
    const SMALL: [&str; 6] = ["von", "van", "del", "les", "los", "las"];
    name.split_whitespace()
        .map(|word| word.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|word| {
            let is_common = SMALL.contains(word) || NEVER.contains(&word.to_lowercase().as_str());
            word.chars().count() > 2 && !is_common
        })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Arrival {
    pub id: Uuid,
    pub reason: ArrivalReason,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum ArrivalReason {
    /// The user speaks to them, as in "Morning, Rona."
    SpokenTo,
    Named,
    /// A key in the character's own lorebook came up.
    Lore,
}

/// Whom of these the user speaks to in a message, by a name that stands by itself.
fn spoken_to(text: &str, named: &[Uuid], cast: &[Member]) -> Vec<Uuid> {
    let calls = nickname::calls_in(text);
    let is_called = |member: &Member| {
        let names = [member.card.name.as_str(), member.name()];
        let names = names
            .into_iter()
            .chain(member.nicknames.iter().map(String::as_str));
        let words: Vec<String> = names
            .flat_map(str::split_whitespace)
            .map(str::to_lowercase)
            .collect();
        nickname::is_called_unmarked(text, &words)
            || calls.iter().any(|call| {
                call.split_whitespace()
                    .all(|word| words.contains(&word.to_lowercase()))
                    && named_in(call, cast).contains(&member.id)
            })
    };
    let called = cast.iter().filter(|member| named.contains(&member.id));
    called
        .filter(|member| is_called(member))
        .map(|member| member.id)
        .collect()
}

/// Members off stage whom the last message calls for, those named first. For a
/// story of pieces, call [`crate::arrivals_in`], which knows their lore. Lore
/// keys are often everyday words, so that reason suits an offer better than an
/// automatic entrance.
pub fn arrivals(scene: &Roleplay) -> Vec<Arrival> {
    let Some((_, line)) = scene.story().next_back() else {
        return Vec::new();
    };
    let named = named_in(&line.text, &scene.cast);
    let spoken_to = match line.from {
        Speaker::User => spoken_to(&line.text, &named, &scene.cast),
        _ => Vec::new(),
    };
    let away = |id: &Uuid| {
        scene.cast.iter().any(|member| {
            member.id == *id && !member.on_stage() && !member.persona && !member.player
        })
    };
    let work = Work::new();
    let by_lore = scene
        .cast
        .iter()
        .filter(|member| !member.on_stage() && !member.persona && !member.player)
        .filter(|member| !named.contains(&member.id))
        .filter(|member| {
            member.card.character_book.as_ref().is_some_and(|book| {
                let macros = scene.macros(member.name());
                mentions(&LoreSource { book, macros }, &line.text, &work)
            })
        })
        .map(|member| Arrival {
            id: member.id,
            reason: ArrivalReason::Lore,
        });
    named
        .iter()
        .copied()
        .filter(away)
        .map(|id| Arrival {
            id,
            reason: if spoken_to.contains(&id) {
                ArrivalReason::SpokenTo
            } else {
                ArrivalReason::Named
            },
        })
        .chain(by_lore)
        .collect()
}

/// Members named in a message, in the order they are named.
///
/// A full name or nickname always counts. One word of a longer name counts if
/// nobody else in the cast shares it, so "Captain" alone calls no one when
/// there are two captains.
pub(crate) fn named_in(text: &str, cast: &[Member]) -> Vec<Uuid> {
    let nicknames: Vec<(Uuid, &[String])> = cast
        .iter()
        .filter(|member| !member.nicknames.is_empty())
        .map(|member| (member.id, member.nicknames.as_slice()))
        .collect();
    let as_written = text;
    let text = text.to_lowercase();
    let names: Vec<[String; 2]> = cast
        .iter()
        .map(|member| [&member.card.name, member.name()].map(|name| name.trim().to_lowercase()))
        .collect();
    let words = |names: &[String; 2]| -> Vec<String> {
        let mut words: Vec<String> = names
            .iter()
            .flat_map(|name| name_words(name))
            .map(str::to_owned)
            .collect();
        words.sort();
        words.dedup();
        words
    };
    let mut uses: HashMap<String, usize> = HashMap::new();
    for word in names.iter().flat_map(words) {
        *uses.entry(word).or_default() += 1;
    }

    let mut found: Vec<(usize, Uuid)> = cast
        .iter()
        .zip(&names)
        .filter_map(|(member, names)| {
            let own = words(names).into_iter().filter(|word| uses[word] == 1);
            names
                .iter()
                .cloned()
                .chain(own)
                .filter_map(|name| find_word(&text, &name))
                .min()
                .map(|at| (at, member.id))
        })
        .collect();
    if !nicknames.is_empty() {
        let names: Vec<String> = names.iter().flat_map(words).collect();
        found.extend(nickname::called(as_written, &nicknames, &names));
    }
    found.sort_by_key(|(at, _)| *at);
    let mut ids: Vec<Uuid> = Vec::new();
    for (_, id) in found {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

#[cfg(test)]
mod tests {
    use inn_protocol::NarratorStyle;

    use super::*;
    use crate::testing::{line, member, scene};
    use crate::{Presence, Present};

    fn turns(order: TurnOrder, most: u32) -> Turns {
        Turns {
            order,
            most,
            repeat: false,
        }
    }

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    /// Who speaks, one after another, when no model says who is next.
    fn run(scene: &Roleplay, turns: Turns, talk: Option<u32>) -> (Vec<u128>, StopReason) {
        let mut scene = scene.clone();
        let mut spoken = Vec::new();
        loop {
            let stretch = Stretch {
                replies: spoken.len() as u32,
                talk,
                waited: None,
                rested: None,
                nudged: None,
            };
            match next_turn(&scene, turns, stretch, None) {
                NextTurn::Stop(reason) => return (spoken, reason),
                NextTurn::Speak { speaker, .. } => {
                    scene.branch.push(line(speaker, "Hm."));
                    scene.turn_seed += 1;
                    spoken.push(match speaker {
                        Speaker::Character(id) => id.as_u128(),
                        _ => 0,
                    });
                }
            }
        }
    }

    fn after(scene: &Roleplay, reply: &str, said: Option<&str>) -> NextTurn {
        let mut scene = scene.clone();
        scene.branch.push(line(Speaker::Character(id(1)), reply));
        let stretch = Stretch {
            replies: 1,
            talk: None,
            waited: None,
            rested: None,
            nudged: None,
        };
        next_turn(&scene, turns(TurnOrder::Natural, 9), stretch, said)
    }

    fn speaks(n: u128) -> NextTurn {
        NextTurn::Speak {
            speaker: Speaker::Character(id(n)),
            more: true,
            left: None,
        }
    }

    #[test]
    fn named_characters_answer_first_in_the_order_named() {
        let mut scene = scene(&["Ilse Marrow", "Teodor", "Captain Osric", "Captain Wren"]);
        let text = "Teodor, ask Ilse. Mindful of the catilse, captain!";
        scene.branch = vec![line(Speaker::User, text)];
        let (spoken, reason) = run(&scene, turns(TurnOrder::Natural, 3), None);
        // Everyone who was asked has answered, so nobody else joins in.
        assert_eq!((spoken, reason), (vec![2, 1], StopReason::Everyone));
        // Those who cannot speak are not waited for.
        scene.cast[0].muted = true;
        let (spoken, reason) = run(&scene, turns(TurnOrder::Natural, 3), None);
        assert_eq!((spoken, reason), (vec![2], StopReason::Everyone));
        let (spoken, _) = run(&scene, turns(TurnOrder::Natural, 3), Some(5));
        assert_eq!(spoken.len(), 5);
    }

    #[test]
    fn the_talkative_speak_more_often() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric"]);
        for (member, share) in scene.cast.iter_mut().zip([0.0, 1.0, 0.2]) {
            let extensions = &mut member.card.extensions;
            extensions.insert("talkativeness".into(), share.into());
        }
        scene.branch = vec![line(Speaker::User, "Hello?")];
        let first: Vec<u128> = (0..200)
            .map(|seed| {
                scene.turn_seed = seed;
                run(&scene, turns(TurnOrder::Natural, 1), None).0[0]
            })
            .collect();
        let count = |n| first.iter().filter(|id| **id == n).count();
        assert_eq!(count(1), 0);
        assert!(count(2) > 2 * count(3) && count(3) > 0);
        // Nobody talkative: still one of them.
        for member in &mut scene.cast {
            let extensions = &mut member.card.extensions;
            extensions.insert("talkativeness".into(), 0.into());
        }
        assert_eq!(run(&scene, turns(TurnOrder::Natural, 1), None).0.len(), 1);
    }

    #[test]
    fn only_members_on_stage_who_are_not_muted_speak() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric"]);
        scene.cast[0].place = Presence::Away;
        scene.cast[1].muted = true;
        scene.branch = vec![line(Speaker::User, "Ilse? Teodor?")];
        for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Pooled] {
            assert_eq!(run(&scene, turns(order, 9), None).0, [3]);
        }
        let none = (Vec::new(), StopReason::NoSpeaker);
        assert_eq!(run(&scene, turns(TurnOrder::Manual, 9), Some(9)), none);
        scene.cast[2].place = Presence::Away;
        assert_eq!(run(&scene, turns(TurnOrder::List, 9), None), none);
    }

    #[test]
    fn list_and_pooled_give_each_one_reply_per_user_message() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric"]);
        scene.branch = vec![
            line(Speaker::Character(id(3)), "Earlier."),
            line(Speaker::User, "Hello."),
        ];
        let everyone = StopReason::Everyone;
        let list = turns(TurnOrder::List, 9);
        assert_eq!(run(&scene, list, None), (vec![1, 2, 3], everyone));
        let (mut pooled, reason) = run(&scene, turns(TurnOrder::Pooled, 9), None);
        pooled.sort_unstable();
        assert_eq!((pooled, reason), (vec![1, 2, 3], everyone));
        // Let them talk, and the rounds go on.
        let talk = run(&scene, list, Some(5));
        assert_eq!(talk, (vec![1, 2, 3, 1, 2], StopReason::Number));
    }

    #[test]
    fn nobody_answers_themselves_unless_alone_or_allowed() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.branch = vec![line(Speaker::Character(id(1)), "Ilse is my name.")];
        let list = turns(TurnOrder::List, 9);
        assert_eq!(run(&scene, list, Some(5)).0, [2, 1, 2, 1, 2]);
        let repeat = Turns {
            repeat: true,
            ..list
        };
        assert_eq!(run(&scene, repeat, Some(5)).0, [2, 1, 2, 1, 2]);
        scene.cast.pop();
        assert_eq!(run(&scene, list, Some(5)).0, [1; 5]);
        // One reply to the user, in every order.
        for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Pooled] {
            let one = (vec![1], StopReason::Everyone);
            assert_eq!(run(&scene, turns(order, 9), None), one);
        }
    }

    #[test]
    fn a_stretch_never_runs_past_its_number() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.branch = vec![line(Speaker::User, "Hello.")];
        let natural = |most| turns(TurnOrder::Natural, most);
        for (most, talk, length) in [
            (1, None, 1),
            (0, None, 1),
            (u32::MAX, None, 10),
            (3, Some(10), 10),
            (3, Some(0), 1),
            (3, Some(3), 5),
            (3, Some(u32::MAX), 100),
        ] {
            assert_eq!(run(&scene, natural(most), talk).0.len(), length);
        }
        // Not even when the model names somebody.
        let stretch = Stretch {
            replies: 3,
            talk: None,
            waited: None,
            rested: None,
            nudged: None,
        };
        let next = next_turn(&scene, natural(3), stretch, Some("Teodor"));
        assert_eq!(next, NextTurn::Stop(StopReason::Number));
        let last = Stretch {
            replies: 2,
            talk: None,
            waited: None,
            rested: None,
            nudged: None,
        };
        let next = next_turn(&scene, natural(3), last, Some("Teodor"));
        assert!(matches!(next, NextTurn::Speak { more: false, .. }));
    }

    #[test]
    fn a_narrator_who_voices_everyone_says_when_to_go_on() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.narrator.style = NarratorStyle::VoicesEveryone;
        let list = turns(TurnOrder::List, 3);
        assert_eq!(run(&scene, list, None).0, [0]);
        assert_eq!(run(&scene, list, Some(5)).0, [0; 5]);
        let go_on = NextTurn::Speak {
            speaker: Speaker::Narrator,
            more: true,
            left: None,
        };
        assert_eq!(after(&scene, "Hm.", Some("Narrator")), go_on);
        let stop = NextTurn::Stop(StopReason::Everyone);
        assert_eq!(after(&scene, "Hm.", Some("Ilse")), stop);
    }

    #[test]
    fn the_model_may_say_who_is_next() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric", "Wren"]);
        scene.cast[3].place = Presence::Away;
        assert_eq!(after(&scene, "Hm.", Some(" osric ")), speaks(3));
        for (said, reason) in [
            ("user", StopReason::User),
            ("Sam", StopReason::User),
            ("Nobody", StopReason::Rest),
        ] {
            assert_eq!(after(&scene, "Hm.", Some(said)), NextTurn::Stop(reason));
        }
        // Away, unknown, or whoever just spoke: as if it had said nothing.
        for said in ["Wren", "Mara", "Ilse", ""] {
            let next = after(&scene, "Hm, Teodor.", Some(said));
            assert_eq!(next, speaks(2), "{said}");
        }
        scene.cast[2].card.name = "Teodor".into();
        assert_eq!(after(&scene, "Hm.", Some(" osric ")), speaks(3));
    }

    /// Three heard the user, two of them talk, and nothing says who answers.
    fn anybody() -> Roleplay {
        let mut scene = beside(&["Ilse", "Teodor", "Osric"], NarratorTurn::WhenNeeded);
        scene.branch = vec![
            line(Speaker::Character(id(2)), "What a night."),
            line(Speaker::Character(id(1)), "Shut the door."),
            line(Speaker::User, "Would anybody sail out in this?"),
        ];
        scene
    }

    fn first(scene: &Roleplay, turns: Turns, said: Option<&str>) -> Speaker {
        match next_turn(scene, turns, Stretch::default(), said) {
            NextTurn::Speak { speaker, .. } => speaker,
            NextTurn::Stop(reason) => panic!("{reason:?}"),
        }
    }

    #[test]
    fn a_director_says_who_answers_the_user_where_only_chance_would() {
        let scene = anybody();
        let natural = turns(TurnOrder::Natural, 3);
        for n in 1..=3 {
            let said = id(n).to_string();
            let speaker = first(&scene, natural, Some(&said));
            assert_eq!(speaker, Speaker::Character(id(n)));
        }
        let narrator = first(&scene, natural, Some("narrator"));
        assert_eq!(narrator, Speaker::Narrator);
        // Nobody else may be waited for, and the user is not left without an answer.
        for said in ["user", "nobody", "Mara", ""] {
            let speaker = first(&scene, natural, Some(said));
            assert_eq!(speaker, first(&scene, natural, None), "{said}");
        }
    }

    #[test]
    fn a_director_does_not_change_who_answers_where_the_rules_know() {
        let osric = id(3).to_string();
        let natural = turns(TurnOrder::Natural, 3);
        let mut named = anybody();
        named.branch[2].text = "Teodor, would you sail out in this?".into();
        let mut meant = anybody();
        meant.cast[1].brief = Some("A captain with an eyepatch.".into());
        meant.branch[2].text = "Captain, will this pass before morning?".into();
        let mut told = anybody();
        told.branch[1] = line(Speaker::Narrator, "Ilse looks up. \"Shut the door.\"");
        // The others are only there.
        let mut with_one = anybody();
        with_one.branch[0].from = Speaker::Character(id(1));
        let mut chosen = anybody();
        chosen.chosen = Some(Speaker::Character(id(2)));
        let mut played = anybody();
        played.cast[0].player = true;
        for scene in [&named, &meant, &told, &with_one, &chosen, &played] {
            let speaker = first(scene, natural, Some(&osric));
            assert_eq!(speaker, first(scene, natural, None));
        }
        for order in [TurnOrder::List, TurnOrder::Pooled] {
            let speaker = first(&anybody(), turns(order, 3), Some(&osric));
            assert_eq!(speaker, first(&anybody(), turns(order, 3), None));
        }
    }

    #[test]
    fn a_director_cannot_have_somebody_answer_who_did_not_hear_it() {
        let natural = turns(TurnOrder::Natural, 3);
        let osric = id(3).to_string();
        let without_osric = |change: &dyn Fn(&mut Roleplay)| {
            let mut scene = anybody();
            change(&mut scene);
            for seed in 0..20 {
                scene.turn_seed = seed;
                let speaker = first(&scene, natural, Some(&osric));
                assert_ne!(speaker, Speaker::Character(id(3)));
            }
        };
        without_osric(&|scene| scene.cast[2].place = Presence::Away);
        without_osric(&|scene| scene.cast[2].muted = true);
        without_osric(&|scene| scene.branch[2].present = Present::Known(vec![id(1), id(2)]));
    }

    #[test]
    fn whoever_a_director_picks_and_has_no_words_twice_leaves_it_to_another() {
        let scene = anybody();
        let natural = turns(TurnOrder::Natural, 3);
        let osric = Speaker::Character(id(3));
        let said = id(3).to_string();
        let next = |failed: &[Speaker]| {
            let stretch = Stretch::default();
            match after_empty(&scene, natural, stretch, Some(&said), failed) {
                NextTurn::Speak { speaker, .. } => speaker,
                NextTurn::Stop(reason) => panic!("{reason:?}"),
            }
        };
        assert_eq!(next(&[]), osric);
        assert_eq!(next(&[osric]), osric);
        assert_ne!(next(&[osric, osric]), osric);
    }

    #[test]
    fn a_strict_round_gives_everyone_one_turn() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric", "Wren", "Mara"]);
        scene.branch = vec![line(Speaker::User, "Mara? Wren?")];
        let list = turns(TurnOrder::List, 2);
        let everyone = (vec![1, 2, 3, 4, 5], StopReason::Everyone);
        assert_eq!(run(&scene, list, None), everyone);
        // Whatever a reply says, and the model is not asked who is next.
        scene.branch.push(line(Speaker::Character(id(1)), "Sam?"));
        for said in ["user", "nobody", "Mara"] {
            let stretch = Stretch {
                replies: 1,
                talk: None,
                waited: None,
                rested: None,
                nudged: None,
            };
            let next = next_turn(&scene, list, stretch, Some(said));
            let teodor = NextTurn::Speak {
                speaker: Speaker::Character(id(2)),
                more: false,
                left: None,
            };
            assert_eq!(next, teodor);
        }
        // "Let them talk" goes on after whoever spoke last, up to its number.
        let talk = run(&scene, list, Some(7));
        assert_eq!(talk, (vec![2, 3, 4, 5, 1, 2, 3], StopReason::Number));
    }

    #[test]
    fn letting_them_talk_ends_by_itself() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.branch = [1, 2, 1, 2]
            .map(|n| line(Speaker::Character(id(n)), "Hm."))
            .to_vec();
        let next = |order, replies, said| {
            let stretch = Stretch {
                replies,
                talk: Some(30),
                waited: None,
                rested: None,
                nudged: None,
            };
            next_turn(&scene, turns(order, 3), stretch, said)
        };
        let rest = NextTurn::Stop(StopReason::Rest);
        for order in [TurnOrder::Natural, TurnOrder::Pooled] {
            for replies in [1, 2] {
                let next = next(order, replies, Some("nobody"));
                assert!(matches!(next, NextTurn::Speak { more: true, .. }));
            }
            assert!(matches!(
                next(order, 3, Some("nobody")),
                NextTurn::Speak { .. }
            ));
            assert_eq!(next(order, 3, Some(ask::RESTS)), rest);
            // Asked for a close, the first word counts.
            assert_eq!(next(order, 26, Some("nobody")), rest);
            let user = |replies| next(order, replies, Some("user"));
            assert!(matches!(user(2), NextTurn::Speak { .. }));
            // One reply that turns to the user is not enough.
            assert!(matches!(user(3), NextTurn::Speak { more: true, .. }));
            let sure = next(order, 3, Some(ask::WAITS));
            assert_eq!(sure, NextTurn::Stop(StopReason::User));
        }
        // In a strict order, only at the end of a round. The model is asked in
        // the reply that closes it.
        let list = TurnOrder::List;
        let asked = |next| match next {
            NextTurn::Speak { more, .. } => Some(more),
            NextTurn::Stop(_) => None,
        };
        assert_eq!(asked(next(list, 0, None)), Some(false));
        assert_eq!(asked(next(list, 1, Some("user"))), Some(true));
        assert_eq!(asked(next(list, 2, Some("Teodor"))), Some(false));
        assert_eq!(asked(next(list, 3, Some("nobody"))), Some(true));
        assert_eq!(next(list, 4, Some(ask::RESTS)), rest);
        assert!(matches!(
            next(list, 2, Some("user")),
            NextTurn::Speak { .. }
        ));
        assert_eq!(
            next(list, 4, Some(ask::WAITS)),
            NextTurn::Stop(StopReason::User)
        );
        // Nobody else is there to talk to.
        scene.cast[1].muted = true;
        let stretch = Stretch {
            replies: 1,
            talk: Some(30),
            waited: None,
            rested: None,
            nudged: None,
        };
        let next = next_turn(&scene, turns(TurnOrder::Natural, 3), stretch, Some("user"));
        assert_eq!(next, NextTurn::Stop(StopReason::User));
    }

    #[test]
    fn a_talk_that_is_over_ends_though_one_of_two_goes_on() {
        // They are off to bed. One leaves the line out and is asked, the other
        // always names somebody.
        let mut scene = scene(&["Ilse", "Teodor"]);
        let say = |n: u128, text: &str| line(Speaker::Character(id(n)), text);
        let ends = |scene: &mut Roleplay, over: Over, said_at: &[u32]| {
            scene.branch.clear();
            let mut stretch = Stretch {
                talk: Some(30),
                ..Stretch::default()
            };
            let mut before = None;
            for (n, text) in (1..).zip(["One", "Two", "Three", "Four", "Five", "Six", "Seven"]) {
                let speaker = u128::from(2 - n % 2);
                scene.branch.push(say(speaker, text));
                stretch.replies = n;
                stretch.waited = before;
                if before == Some(Over::Rest) {
                    stretch.rested = Some(n - 1);
                }
                let said = match (said_at.contains(&n), over) {
                    (true, Over::Rest) => "nobody",
                    (true, Over::User) => "user",
                    (false, _) if speaker == 1 => "Teodor",
                    (false, _) => "Ilse",
                };
                let next = next_turn(scene, turns(TurnOrder::Natural, 3), stretch, Some(said));
                if let NextTurn::Stop(_) = next {
                    return Some(n);
                }
                before = came_out(scene, said);
            }
            None
        };
        assert_eq!(ends(&mut scene, Over::Rest, &[3, 5]), Some(5));
        assert_eq!(ends(&mut scene, Over::Rest, &[3, 6]), Some(6));
        assert_eq!(ends(&mut scene, Over::Rest, &[3, 7]), None);
        assert_eq!(ends(&mut scene, Over::Rest, &[5]), None);
        // One before the third reply is no sign for a later one.
        assert_eq!(ends(&mut scene, Over::Rest, &[1, 2, 4]), None);
        assert_eq!(ends(&mut scene, Over::Rest, &[2, 4, 6]), Some(6));
        // Two in a row still are.
        assert_eq!(ends(&mut scene, Over::Rest, &[2, 3]), Some(3));
        // Turning to the user still has to come twice in a row.
        assert_eq!(ends(&mut scene, Over::User, &[3, 5]), None);
        assert_eq!(ends(&mut scene, Over::User, &[3, 4]), Some(4));
    }

    #[test]
    fn turning_to_the_user_needs_a_second_sign() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let say = |n: u128, text: &str| line(Speaker::Character(id(n)), text);
        scene.branch = vec![say(1, "Hm."), say(2, "Hm."), say(1, "Rain again.")];
        let mut stretch = Stretch {
            replies: 3,
            talk: Some(30),
            waited: None,
            rested: None,
            nudged: None,
        };
        let natural = turns(TurnOrder::Natural, 3);
        let ask = |scene: &Roleplay, stretch, said| {
            ask_who_is_next(scene, natural, stretch, said).is_some()
        };
        let stop = NextTurn::Stop(StopReason::User);
        assert_eq!(came_out(&scene, " sam "), Some(Over::User));
        assert_eq!(came_out(&scene, "Nobody"), Some(Over::Rest));
        assert_eq!(came_out(&scene, "Teodor"), None);
        // Without one, the small question decides, and nothing else is asked.
        assert!(ask(&scene, stretch, Some("user")) && ask(&scene, stretch, None));
        assert!(!ask(&scene, stretch, Some("Teodor")) && ask(&scene, stretch, Some("nobody")));
        assert_ne!(next_turn(&scene, natural, stretch, Some("user")), stop);
        // The reply before it said so too.
        stretch.waited = Some(Over::User);
        assert!(!ask(&scene, stretch, Some("user")) && ask(&scene, stretch, Some("nobody")));
        assert_eq!(next_turn(&scene, natural, stretch, Some("user")), stop);
        let rest = NextTurn::Stop(StopReason::Rest);
        assert_ne!(next_turn(&scene, natural, stretch, Some("nobody")), rest);
        assert_ne!(next_turn(&scene, natural, stretch, Some("Teodor")), stop);
        stretch.waited = Some(Over::Rest);
        assert!(!ask(&scene, stretch, Some("nobody")));
        assert_eq!(next_turn(&scene, natural, stretch, Some("nobody")), rest);
        stretch.waited = None;
        // The question counts as one sign, so it ends the talk only if the line
        // said the same.
        let answered = |line, over| {
            let asked = ask_who_is_next(&scene, natural, stretch, line).unwrap();
            let mut choices = asked.choices.iter();
            let said = choices.find(|choice| came_out(&scene, choice) == Some(over));
            next_turn(&scene, natural, stretch, said.map(String::as_str))
        };
        for line in [None, Some("user"), Some("nobody")] {
            for (over, end) in [(Over::User, stop), (Over::Rest, rest)] {
                let agrees = line.and_then(|line| came_out(&scene, line)) == Some(over);
                assert_eq!(answered(line, over) == end, agrees, "{line:?} {over:?}");
            }
        }
        // Or it asks them something.
        scene.branch[2].text = "What do you think, Sam?".into();
        assert!(!ask(&scene, stretch, Some("user")));
        assert_eq!(next_turn(&scene, natural, stretch, Some("user")), stop);
        scene.branch[2].text = "What do you think, Teodor? Sam?".into();
        assert!(ask(&scene, stretch, Some("user")));
        // Before the third reply it does not count at all.
        stretch.replies = 2;
        stretch.waited = Some(Over::User);
        assert!(!ask(&scene, stretch, Some("user")));
        assert_ne!(next_turn(&scene, natural, stretch, Some("user")), stop);
        // After an ordinary message it counts at once.
        let stretch = Stretch {
            replies: 1,
            talk: None,
            waited: None,
            rested: None,
            nudged: None,
        };
        assert_eq!(next_turn(&scene, natural, stretch, Some("user")), stop);
    }

    #[test]
    fn a_reply_without_words_is_tried_twice_and_then_by_another() {
        let who = |next| match next {
            NextTurn::Speak { speaker, more, .. } => Some((speaker, more)),
            NextTurn::Stop(reason) => {
                assert_eq!(reason, StopReason::NoWords);
                None
            }
        };
        let (one, two) = (Speaker::Character(id(1)), Speaker::Character(id(2)));
        for order in [TurnOrder::Natural, TurnOrder::Pooled, TurnOrder::List] {
            let mut scene = scene(&["Ilse", "Teodor"]);
            scene.branch = vec![line(Speaker::User, "Ilse?")];
            for talk in [None, Some(30)] {
                let stretch = Stretch {
                    replies: 0,
                    talk,
                    waited: None,
                    rested: None,
                    nudged: None,
                };
                let said = Some("Ilse");
                let after = |scene: &Roleplay, failed: &[Speaker]| {
                    who(after_empty(scene, turns(order, 3), stretch, said, failed))
                };
                // Not asked who is next again.
                assert_eq!(after(&scene, &[one]), Some((one, false)));
                assert_eq!(after(&scene, &[one, one]).unwrap().0, two);
                assert_eq!(after(&scene, &[one, one, two]), None);
                let mut chosen = scene.clone();
                chosen.chosen = Some(one);
                assert_eq!(after(&chosen, &[one]), Some((one, false)));
                assert_eq!(after(&chosen, &[one, one]), None);
                let mut alone = scene.clone();
                alone.cast[1].muted = true;
                assert_eq!(after(&alone, &[one, one]), None);
                alone.narrator.style = NarratorStyle::VoicesEveryone;
                let narrator = Speaker::Narrator;
                assert_eq!(after(&alone, &[narrator]), Some((narrator, false)));
                assert_eq!(after(&alone, &[narrator, narrator]), None);
            }
        }
        for (reply, words) in [
            ("Hm.", true),
            ("...", true),
            ("", false),
            ("\n** *\"", false),
        ] {
            assert_eq!(has_words(reply), words, "{reply}");
        }
    }

    #[test]
    fn a_repeat_gets_one_more_try() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let (one, two) = (Speaker::Character(id(1)), Speaker::Character(id(2)));
        let same = "The breeze tugs at the edges of the grass.";
        scene.branch = vec![line(one, same), line(two, "It does.")];
        assert!(says_it_again(&scene, same));
        assert!(!says_it_again(&scene, "It does.") && !says_it_again(&scene, "Rain again."));
        // Then it stands, and the talk is over.
        scene.branch.push(line(one, same));
        let stretch = Stretch {
            replies: 3,
            talk: Some(30),
            waited: None,
            rested: None,
            nudged: None,
        };
        let next = next_turn(&scene, turns(TurnOrder::Natural, 3), stretch, None);
        assert_eq!(next, NextTurn::Stop(StopReason::Repeats));
    }

    #[test]
    fn a_reply_that_opens_with_another_ones_words_gets_one_more_try() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let long = "The lamp on the pier went out again last night, and nobody in the harbour \
            can say why. I walked down there with a lantern and a can of oil. The wick was dry, \
            the glass was clean, and there were wet footprints on every step.";
        scene.branch = vec![line(Speaker::Character(id(1)), long)];
        let own = "He folds the letter. Then he says that he saw the same prints a week ago, \
            by the old mill, and that they led into the water and did not come back out. "
            .repeat(2);
        let quoted = format!("\u{201c}{long}\u{201d} {own}");
        assert!(says_it_again(&scene, &quoted));
        // The words come later, or are only a sentence.
        assert!(!says_it_again(&scene, &format!("{own} {long}")));
        assert!(!says_it_again(
            &scene,
            &format!("\"{}\" {own}", &long[..75])
        ));
        // It does not end the talk, for there is more in it.
        scene.branch.push(line(Speaker::Character(id(2)), &quoted));
        assert!(!ends_in_a_repeat(&scene));
    }

    #[test]
    fn two_cannot_keep_the_conversation_by_naming_each_other() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric", "Wren"]);
        scene.cast[3].muted = true;
        let hm = |n: u128| {
            let other = ["Teodor", "Ilse"][n as usize - 1];
            line(Speaker::Character(id(n)), &format!("Hm, {other}."))
        };
        scene.branch = [1, 2, 1, 2, 1].map(hm).to_vec();
        let who = |scene: &Roleplay, seed, said| {
            let mut scene = scene.clone();
            scene.turn_seed = seed;
            let stretch = Stretch {
                replies: scene.branch.len() as u32,
                talk: Some(30),
                waited: None,
                rested: None,
                nudged: None,
            };
            match next_turn(&scene, turns(TurnOrder::Natural, 3), stretch, said) {
                NextTurn::Speak { speaker, .. } => speaker,
                stop => panic!("{stop:?}"),
            }
        };
        let is = |n| Speaker::Character(id(n));
        // Five replies are not enough for that.
        assert!(scene.left_out().is_empty());
        assert!((0..50).all(|seed| who(&scene, seed, None) == is(2)));
        scene.branch.push(hm(2));
        let left_out: Vec<Uuid> = scene.left_out().iter().map(|m| m.id).collect();
        assert_eq!(left_out, [id(3)]);
        let osric = (0..200).filter(|seed| who(&scene, *seed, None) == is(3));
        assert!((100..190).contains(&osric.count()));
        // The model's own line still counts, and so does the name of the third.
        assert!((0..50).all(|seed| who(&scene, seed, Some("Ilse")) == is(1)));
        scene.branch[5].text = "Hm, Ilse. Osric?".into();
        assert!((0..50).all(|seed| who(&scene, seed, None) == is(3)));
        // Not after a message of the user's.
        scene.branch[2].from = Speaker::User;
        assert!(scene.left_out().is_empty());
    }

    #[test]
    fn nobody_in_a_large_group_stays_quiet_because_models_name_the_same_few() {
        let names = ["Ada", "Bo", "Cleo", "Dag", "Enno", "Fay", "Gus", "Hal"];
        let mut scene = scene(&names);
        scene.cast[6].muted = true;
        scene.cast[7].importance = Importance::Minor;
        let next = |scene: &Roleplay, replies, talk, said| {
            let stretch = Stretch {
                replies,
                talk,
                ..Stretch::default()
            };
            next_turn(scene, turns(TurnOrder::Natural, 30), stretch, said)
        };
        let mut spoke = Vec::new();
        for n in 0..60 {
            scene.turn_seed = n;
            // The model only ever names the first three.
            let said = (n > 0).then(|| names[(n as usize + 1) % 3]);
            let NextTurn::Speak { speaker, .. } = next(&scene, n, Some(100), said) else {
                panic!("{n}");
            };
            let Speaker::Character(who) = speaker else {
                panic!("{speaker:?}");
            };
            spoke.push(who);
            let text = format!("Number {n}, said {} words later.", n * 7);
            scene.branch.push(line(speaker, &text));
        }
        let times = |n: u128| spoke.iter().filter(|who| **who == id(n)).count();
        assert!(
            (4..=6).all(|n| times(n) >= 2),
            "{:?}",
            (1..=8).map(times).collect::<Vec<_>>()
        );
        assert_eq!((times(7), times(8)), (0, 0));
        assert!((1..=3).all(|n| times(n) >= 6));
        // Never one after the other, and not always in the same order.
        let quiet: Vec<usize> = (0..60).filter(|n| spoke[*n] > id(3)).collect();
        assert!(quiet.windows(2).all(|two| two[1] - two[0] > 2), "{quiet:?}");
        let order: Vec<Uuid> = quiet.iter().map(|n| spoke[*n]).collect();
        assert!(!order.chunks(3).all(|three| order.starts_with(three)));

        // Whoever has just been asked something answers it.
        let mut quiet = scene.clone();
        quiet.branch.retain(|line| !line.is_by(id(4)));
        let last = quiet.branch.last_mut().unwrap();
        *last = line(Speaker::Character(id(1)), "\"And what do you say, Bo?\"");
        let speaker = |scene: &Roleplay, talk| match next(scene, 2, talk, Some("Bo")) {
            NextTurn::Speak { speaker, .. } => speaker,
            stop => panic!("{stop:?}"),
        };
        assert_eq!(speaker(&quiet, Some(100)), Speaker::Character(id(2)));
        quiet.branch.last_mut().unwrap().text = "Bo laughs.".into();
        assert_eq!(speaker(&quiet, Some(100)), Speaker::Character(id(4)));
        // After a message of the user's the model's word counts.
        assert_eq!(speaker(&quiet, None), Speaker::Character(id(2)));
    }

    #[test]
    fn the_last_fifth_is_near_the_end() {
        let near = |limit| {
            let all = (0..limit).map(|after| Left { after, limit });
            all.filter(|left| left.is_near_the_end()).count()
        };
        assert_eq!([5, 12, 15, 30, 100].map(near), [2, 2, 3, 5, 5]);
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.branch = vec![line(Speaker::Character(id(1)), "Hm.")];
        for (talk, expected) in [
            (None, None),
            (Some(1), None),
            (
                Some(30),
                Some(Left {
                    after: 29,
                    limit: 30,
                }),
            ),
        ] {
            let stretch = Stretch {
                replies: 0,
                talk,
                waited: None,
                rested: None,
                nudged: None,
            };
            let next = next_turn(&scene, turns(TurnOrder::Natural, 3), stretch, None);
            assert!(matches!(next, NextTurn::Speak { left, .. } if left == expected));
        }
    }

    fn beside(names: &[&str], speaks: NarratorTurn) -> Roleplay {
        let mut scene = scene(names);
        scene.narrator.style = NarratorStyle::BesideCast { speaks };
        scene.branch = vec![line(Speaker::User, "Hello.")];
        scene
    }

    #[test]
    fn a_narrator_beside_a_cast_has_a_place_in_each_round() {
        use NarratorTurn::{FirstEachRound, LastEachRound, WhenAsked};
        let everyone = StopReason::Everyone;
        let list = turns(TurnOrder::List, 2);
        for (speaks, order) in [
            (FirstEachRound, vec![0, 1, 2]),
            (LastEachRound, vec![1, 2, 0]),
            (WhenAsked, vec![1, 2]),
        ] {
            let mut scene = beside(&["Ilse", "Teodor"], speaks);
            assert_eq!(run(&scene, list, None), (order.clone(), everyone));
            let (mut pooled, reason) = run(&scene, turns(TurnOrder::Pooled, 9), None);
            assert_eq!(
                pooled.iter().position(|n| *n == 0),
                order.iter().position(|n| *n == 0)
            );
            pooled.sort_unstable();
            assert_eq!((pooled.len(), reason), (order.len(), everyone));
            // The stretch of a free order is one round.
            let natural = run(&scene, turns(TurnOrder::Natural, 3), None).0;
            let place = natural.iter().position(|n| *n == 0);
            let expected = match speaks {
                FirstEachRound => Some(0),
                LastEachRound => Some(2),
                _ => None,
            };
            assert_eq!((natural.len(), place), (3, expected));
            // The only reply is a character's.
            assert_ne!(run(&scene, turns(TurnOrder::Natural, 1), None).0, [0]);
            // Nobody else is there.
            for member in &mut scene.cast {
                member.place = Presence::Away;
            }
            let alone = run(&scene, turns(TurnOrder::Natural, 3), None);
            let expected = match speaks {
                WhenAsked => (vec![], StopReason::NoSpeaker),
                _ => (vec![0], everyone),
            };
            assert_eq!(alone, expected);
        }
        let first = beside(&["Ilse", "Teodor"], FirstEachRound);
        let talk = run(&first, list, Some(7));
        assert_eq!(talk.0, [0, 1, 2, 0, 1, 2, 0]);
        let pooled = run(&first, turns(TurnOrder::Pooled, 9), Some(6)).0;
        assert_eq!((pooled[0], pooled[3]), (0, 0));
    }

    #[test]
    fn a_narrator_has_the_last_word_and_does_not_hide_who_was_quiet() {
        let mut scene = beside(&["Ilse", "Teodor", "Osric"], NarratorTurn::LastEachRound);
        scene.branch = vec![line(Speaker::User, "Teodor, did you hear that?")];
        let natural = turns(TurnOrder::Natural, 5);
        let spoken = (vec![2, 0], StopReason::Everyone);
        assert_eq!(run(&scene, natural, None), spoken);

        scene.branch = [1, 2, 0, 1, 2, 1, 2]
            .map(|n| match n {
                0 => line(Speaker::Narrator, "Rain."),
                n => line(Speaker::Character(id(n)), "Hm."),
            })
            .to_vec();
        assert_eq!(scene.left_out().len(), 1);
    }

    #[test]
    fn a_narrator_speaks_when_needed() {
        let natural = turns(TurnOrder::Natural, 3);
        let mut scene = beside(&["Ilse", "Teodor"], NarratorTurn::WhenNeeded);
        assert!(!run(&scene, natural, None).0.contains(&0), "not needed");
        let at = |place: &str| {
            Some(inn_protocol::Stamp {
                time: "Night".to_owned().into(),
                place: place.to_owned().into(),
            })
        };
        // A new place, but not the same one in other words.
        scene
            .branch
            .insert(0, line(Speaker::Character(id(1)), "Hm."));
        scene.branch[0].stamp = at("The kitchen");
        for (place, new) in [
            ("Old kitchen, by the fire", false),
            ("kitchen", false),
            ("The quay", true),
        ] {
            scene.branch[1].stamp = at(place);
            for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Pooled] {
                let spoken = run(&scene, turns(order, 9), None).0;
                assert_eq!(spoken[0] == 0, new, "{place}");
                assert!(!spoken[1..].contains(&0), "once");
            }
        }
        // An empty chat, and somebody who is alone.
        scene.branch.clear();
        assert_eq!(run(&scene, natural, None).0[0], 0);
        scene.cast.pop();
        scene.branch = vec![line(Speaker::User, "Hello.")];
        assert_eq!(run(&scene, natural, None).0, [1]);
        assert_eq!(run(&scene, natural, Some(5)).0, [1, 0, 1, 0, 1]);
        // By hand, in every order.
        scene.chosen = Some(Speaker::Narrator);
        for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Manual] {
            let next = next_turn(&scene, turns(order, 3), Stretch::default(), None);
            assert!(matches!(
                next,
                NextTurn::Speak {
                    speaker: Speaker::Narrator,
                    ..
                }
            ));
        }
        scene.narrator.style = NarratorStyle::None;
        let next = next_turn(&scene, natural, Stretch::default(), None);
        assert_eq!(next, NextTurn::Stop(StopReason::NoSpeaker));
    }

    /// An event was due just when the user asked Teodor something. The narrator told it,
    /// and named somebody else first.
    #[test]
    fn whoever_the_user_asked_answers_after_the_narrator() {
        let mut scene = beside(&["Ilse", "Teodor", "Wren"], NarratorTurn::WhenNeeded);
        scene.branch = vec![
            line(Speaker::Character(id(1)), "After you."),
            line(Speaker::User, "And you, Teodor? Do we get out tomorrow?"),
        ];
        scene.event_waits = true;
        let natural = turns(TurnOrder::Natural, 3);
        let begun = Stretch::default();
        let next = next_turn(&scene, natural, begun, None);
        assert!(matches!(
            next,
            NextTurn::Speak {
                speaker: Speaker::Narrator,
                ..
            }
        ));
        scene.event_waits = false;
        let told = "The lamp goes out. Ilse drops the ladle, and Wren points.";
        scene.branch.push(line(Speaker::Narrator, told));
        let one = Stretch {
            replies: 1,
            ..begun
        };
        let who =
            |scene: &Roleplay, turns, stretch, said| match next_turn(scene, turns, stretch, said) {
                NextTurn::Speak { speaker, .. } => Some(speaker),
                NextTurn::Stop(_) => None,
            };
        let teodor = Some(Speaker::Character(id(2)));
        for order in [TurnOrder::Natural, TurnOrder::Pooled] {
            for most in [1, 3] {
                for said in [
                    None,
                    Some("user"),
                    Some("nobody"),
                    Some("Wren"),
                    Some("narrator"),
                ] {
                    assert_eq!(
                        who(&scene, turns(order, most), one, said),
                        teodor,
                        "{order:?} {most} {said:?}"
                    );
                }
            }
        }
        let talk = Stretch {
            talk: Some(10),
            ..one
        };
        assert_eq!(who(&scene, natural, talk, Some("Wren")), teodor);
        // In a strict order everyone has their turn, and a pick of the user's goes first.
        let ilse = Some(Speaker::Character(id(1)));
        assert_ne!(who(&scene, turns(TurnOrder::List, 3), one, None), teodor);
        scene.chosen = ilse;
        assert_eq!(who(&scene, natural, one, None), ilse);
        scene.chosen = None;
        // Whoever has not heard it cannot answer it.
        scene.branch[1].present = Present::Known(vec![id(1), id(3)]);
        assert_ne!(who(&scene, natural, one, Some("user")), teodor);
        scene.branch[1].present = Present::Unknown;
        // Nobody was asked, so the model's word counts.
        scene.branch[1].text = "Do we get out tomorrow?".into();
        assert_eq!(
            who(&scene, natural, one, Some("Wren")),
            Some(Speaker::Character(id(3)))
        );
    }

    #[test]
    fn the_rest_of_you_are_all_the_others() {
        let mut scene = beside(
            &["Ilse", "Teodor", "Wren", "Bram"],
            NarratorTurn::WhenNeeded,
        );
        scene.branch = vec![
            line(Speaker::User, "Ilse, are you coming?"),
            line(Speaker::Character(id(1)), "Of course."),
            line(Speaker::User, "Good. What about the rest of you?"),
        ];
        let play = |scene: &mut Roleplay, order, most, said: Option<&str>| {
            let mut spoke = Vec::new();
            for replies in 0..6 {
                let stretch = Stretch {
                    replies,
                    ..Stretch::default()
                };
                match next_turn(scene, turns(order, most), stretch, said) {
                    NextTurn::Speak { speaker, .. } => {
                        spoke.push(speaker);
                        scene
                            .branch
                            .push(line(speaker, &format!("So am I, {replies} times.")));
                    }
                    NextTurn::Stop(_) => break,
                }
            }
            scene.branch.truncate(3);
            spoke
        };
        let all = [2, 3, 4].map(|n| Speaker::Character(id(n)));
        for said in [None, Some("user"), Some("nobody"), Some("Bram")] {
            assert_eq!(
                play(&mut scene, TurnOrder::Natural, 5, said),
                all,
                "{said:?}"
            );
        }
        // The number that the user has set still counts.
        assert_eq!(
            play(&mut scene, TurnOrder::Natural, 2, Some("user")),
            all[..2]
        );
        // Whoever is named in it has been spoken to, and who has not heard it says nothing.
        scene.branch[2].text = "Thank you, Wren. And the rest of you?".into();
        scene.branch[1].from = Speaker::Character(id(3));
        for line in &mut scene.branch {
            line.present = Present::Known(vec![id(1), id(3), id(4)]);
        }
        // The narrator first says who has come in.
        let two = [
            Speaker::Narrator,
            Speaker::Character(id(1)),
            Speaker::Character(id(4)),
        ];
        assert_eq!(play(&mut scene, TurnOrder::Natural, 5, Some("user")), two);
        // Somebody asks the user something, so it is their turn.
        scene.branch[2].present = Present::Unknown;
        scene
            .branch
            .push(line(Speaker::Character(id(1)), "Why do you ask?"));
        let one = Stretch {
            replies: 1,
            ..Stretch::default()
        };
        let next = next_turn(&scene, turns(TurnOrder::Natural, 5), one, Some("user"));
        assert_eq!(next, NextTurn::Stop(StopReason::User));
        assert!(!turns_to_the_rest("I rest. Where is everyone else?"));
    }

    #[test]
    fn a_narrator_does_not_answer_the_user_alone() {
        let mut scene = beside(&["Ilse", "Teodor"], NarratorTurn::WhenNeeded);
        scene.branch = vec![
            line(Speaker::Character(id(1)), "After you."),
            line(Speaker::User, "I step onto the quay."),
            line(
                Speaker::Narrator,
                "Fog lies on the water. What do you do, Mara?",
            ),
        ];
        scene.persona.name = "Mara".into();
        let one = Stretch {
            replies: 1,
            talk: None,
            waited: None,
            rested: None,
            nudged: None,
        };
        let character = |next| {
            matches!(
                next,
                NextTurn::Speak {
                    speaker: Speaker::Character(_),
                    ..
                }
            )
        };
        for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Pooled] {
            for most in [1, 3] {
                for said in [None, Some("user"), Some("Mara"), Some("narrator")] {
                    let next = next_turn(&scene, turns(order, most), one, said);
                    assert!(character(next), "{order:?} {most} {said:?} {next:?}");
                }
            }
        }
        // Once somebody has, the user is next again.
        let natural = turns(TurnOrder::Natural, 3);
        let two = Stretch { replies: 2, ..one };
        scene
            .branch
            .push(line(Speaker::Character(id(1)), "Evening."));
        let next = next_turn(&scene, natural, two, Some("user"));
        assert_eq!(next, NextTurn::Stop(StopReason::User));
        scene.branch.pop();
        // Nobody has talked yet and nobody is named, so it can wait for the user.
        let first = scene.branch.remove(0);
        let next = next_turn(&scene, natural, one, Some("user"));
        assert_eq!(next, NextTurn::Stop(StopReason::User));
        scene.branch[0].text = "Teodor, look.".into();
        assert!(character(next_turn(&scene, natural, one, Some("user"))));
        scene.branch[0].text = "I step onto the quay.".into();
        scene.branch.insert(0, first);
        // By hand, when only the narrator was wanted, and at the very beginning.
        let next = next_turn(&scene, turns(TurnOrder::Manual, 3), one, None);
        assert_eq!(next, NextTurn::Stop(StopReason::NoSpeaker));
        let asked = Stretch {
            talk: Some(1),
            ..one
        };
        let next = next_turn(&scene, natural, asked, None);
        assert!(matches!(next, NextTurn::Stop(_)), "{next:?}");
        scene.branch.remove(1);
        let next = next_turn(&scene, natural, one, Some("user"));
        assert_eq!(next, NextTurn::Stop(StopReason::User));
    }

    #[test]
    fn the_man_with_the_chessboard_answers_for_himself() {
        let mut scene = scene(&["Marta", "Osric", "Pim"]);
        let briefs = [
            "Runs the inn. Warm kitchen, a brown coat.",
            "Sells salt.",
            "A courier with a sealed parcel.",
        ];
        for (member, brief) in scene.cast.iter_mut().zip(briefs) {
            member.brief = Some(brief.into());
        }
        scene.ledger = Some(vec!["Osric: playing chess alone; wearing a hat.".into()]);
        scene.branch = vec![
            line(Speaker::Character(id(1)), "Evening."),
            line(Speaker::User, ""),
        ];
        let natural = turns(TurnOrder::Natural, 1);
        for (text, answers) in [
            (
                "I look over at the man with the chessboard. And who are you?",
                2,
            ),
            ("What is in that parcel?", 3),
            ("I hand over the sealed parcel.", 3),
            // Nobody is meant, and Marta has just spoken.
            ("I take off my hat.", 1),
            ("What a night, isn't it?", 1),
            ("Is that parcel for the kitchen?", 1),
        ] {
            scene.branch[1].text = text.into();
            assert_eq!(run(&scene, natural, None).0, [answers], "{text}");
        }
        // Osric's line is not Os's.
        scene.cast[2].card.name = "Os".into();
        scene.branch[1].text = "Who is winning at chess?".into();
        assert_eq!(run(&scene, natural, None).0, [2]);
    }

    #[test]
    fn the_narrator_says_what_somebody_finds_who_only_does_something() {
        let mut scene = beside(&["Ilse", "Teodor"], NarratorTurn::WhenNeeded);
        let natural = turns(TurnOrder::Natural, 3);
        let first = |scene: &Roleplay| run(scene, natural, None).0[0];
        let talk = |before: &str, last: &str, text: &str| {
            vec![
                line(Speaker::User, before),
                line(Speaker::Character(id(1)), last),
                line(Speaker::User, text),
            ]
        };
        for (before, last, text, narrator) in [
            // Without quotation marks nobody can tell it from talk, except in asterisks.
            ("Hello.", "A long day.", "I know. I'm tired too.", false),
            ("Hello.", "Evening.", "*opens the old chest*", true),
            // Whoever is asked and nods has answered.
            ("\"Hello.\"", "\"Hungry?\" She waits.", "I nod.", false),
            ("\"Hello.\"", "What happened?", "*shrugs*", false),
        ] {
            scene.branch = talk(before, last, text);
            assert_eq!(first(&scene) == 0, narrator, "{text}");
        }
        scene.branch = talk("\"Hello.\"", "Evening.", "");
        for (text, narrator) in [
            ("I go to the window and watch the snow.", true),
            ("*opens the old chest*", true),
            ("I kiss her.", false),
            ("I sit down beside Teodor.", false),
            ("I shrug. \"No idea.\"", false),
            ("Shall I open it?", false),
            ("No idea.", false),
        ] {
            scene.branch[2].text = text.into();
            assert_eq!(first(&scene) == 0, narrator, "{text}");
        }
        // Then somebody else answers too, and the narrator is not first again at once.
        scene.branch[2].text = "I go to the window.".into();
        assert!(run(&scene, natural, None).0.contains(&1));
        scene
            .branch
            .insert(1, line(Speaker::Narrator, "Snow falls."));
        assert_ne!(first(&scene), 0);
    }

    #[test]
    fn whoever_spoke_last_in_an_opening_answers() {
        let mut scene = beside(&["Ilse Marr", "Teodor", "Osric"], NarratorTurn::WhenNeeded);
        for opening in [
            "Teodor waves. Osric sleeps.\n\n\"You are late. Hungry?\" says Ilse, and nods at Teodor.",
            "\"Hm,\" says Osric.\n\nIlse turns round. \"Hungry?\"",
            "Ilse turns round.\n\n\"Teodor said you would come. Hungry?\"",
        ] {
            scene.branch = vec![
                line(Speaker::Narrator, opening),
                line(Speaker::User, "A bit, yes."),
            ];
            for seed in 0..20 {
                scene.turn_seed = seed;
                let first = run(&scene, turns(TurnOrder::Natural, 3), None).0[0];
                assert_eq!(first, 1, "{opening}");
            }
        }
    }

    #[test]
    fn whoever_is_asked_something_answers() {
        let mut scene = beside(&["Ilse", "Teodor"], NarratorTurn::WhenNeeded);
        let user = NextTurn::Stop(StopReason::User);
        scene.branch = vec![
            line(Speaker::Character(id(2)), "Evening."),
            line(Speaker::User, "I lost the key."),
        ];
        // The user, whether the reply says so in its last line or not.
        for reply in [
            "Which one?",
            "\"Which one?\"",
            "\"Which one?\" She holds out her hand.",
            "\"Teodor has one. Where did you look?\"",
            "\"Did Teodor see it?\"",
        ] {
            for said in [None, Some("user"), Some("narrator")] {
                assert_eq!(after(&scene, reply, said), user, "{reply} {said:?}");
            }
        }
        // Somebody else, whatever it says.
        for reply in [
            "Teodor, did you see it?",
            "\"Hm. Did you see it, Teodor?\" She waits.",
        ] {
            for said in [None, Some("user"), Some("narrator"), Some("Teodor")] {
                let NextTurn::Speak { speaker, .. } = after(&scene, reply, said) else {
                    panic!("{reply} {said:?}");
                };
                assert_eq!(speaker, Speaker::Character(id(2)), "{reply} {said:?}");
            }
        }
        // Small models name just anybody. It counts if the reply is turned to them too.
        assert_eq!(after(&scene, "Who from?", Some("Teodor")), user);
        let turned = after(
            &scene,
            "Ilse looks at Teodor. \"What do we do?\"",
            Some("Teodor"),
        );
        assert!(
            matches!(turned, NextTurn::Speak { speaker, .. } if speaker == from(&scene.cast[1]))
        );
        // The user by name, even if the line says somebody else.
        assert_eq!(
            after(&scene, "Are you all right, Sam?", Some("Teodor")),
            user
        );
        assert_eq!(last_question("\"Why? No matter.\""), None);
        assert_eq!(last_question("Why? No matter."), None);
        // Both were spoken to, so the other one still answers.
        scene.branch[1].text = "Ilse, Teodor, I lost the key.".into();
        assert_ne!(after(&scene, "Which one?", None), user);
    }

    #[test]
    fn whoever_is_only_there_does_not_speak_up() {
        let mut scene = scene(&["Ilse", "Teodor", "Wren"]);
        let natural = turns(TurnOrder::Natural, 3);
        for _ in 0..3 {
            scene.branch.push(line(Speaker::User, "And then?"));
            scene
                .branch
                .push(line(Speaker::Character(id(1)), "Then it rained."));
        }
        scene.branch.push(line(Speaker::User, "For how long?"));
        for seed in 0..50 {
            scene.turn_seed = seed;
            assert_eq!(run(&scene, natural, None).0, [1]);
        }
        // Named by the user, or by the reply.
        scene.branch.last_mut().unwrap().text = "Wren, were you there?".into();
        assert_eq!(run(&scene, natural, None).0, [3]);
        assert_eq!(after(&scene, "Ask Teodor.", Some("Teodor")), {
            NextTurn::Speak {
                speaker: Speaker::Character(id(2)),
                more: true,
                left: None,
            }
        });
        // Two who both talk take turns, and the third stays out of it.
        scene.branch.last_mut().unwrap().text = "Go on.".into();
        scene.branch[3].from = Speaker::Character(id(2));
        for seed in 0..50 {
            scene.turn_seed = seed;
            assert!(!run(&scene, natural, None).0.contains(&3));
        }
    }

    #[test]
    fn a_model_may_call_the_narrator_only_when_it_may_come() {
        let mut scene = beside(&["Ilse", "Teodor"], NarratorTurn::WhenNeeded);
        let narrator = |next| {
            matches!(
                next,
                NextTurn::Speak {
                    speaker: Speaker::Narrator,
                    ..
                }
            )
        };
        assert!(narrator(after(&scene, "Hm.", Some("Narrator"))));
        scene.narrator.style = NarratorStyle::BesideCast {
            speaks: NarratorTurn::WhenAsked,
        };
        assert!(!narrator(after(&scene, "Hm.", Some("Narrator"))));
        // Not twice in a row.
        scene.narrator.style = NarratorStyle::BesideCast {
            speaks: NarratorTurn::WhenNeeded,
        };
        scene.branch.push(line(Speaker::Narrator, "Rain falls."));
        let one = Stretch {
            replies: 1,
            talk: None,
            waited: None,
            rested: None,
            nudged: None,
        };
        let next = next_turn(&scene, turns(TurnOrder::Natural, 3), one, Some("narrator"));
        assert!(!narrator(next));
    }

    #[test]
    fn a_strict_round_of_a_crowd_ends_at_the_limit() {
        let names: Vec<String> = (0..40).map(|n| format!("Townsperson{n}")).collect();
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let mut scene = scene(&names);
        scene.branch = vec![line(Speaker::User, "Good evening.")];
        let (spoken, reason) = run(&scene, turns(TurnOrder::List, 3), None);
        assert_eq!((spoken.len(), reason), (30, StopReason::Number));
    }

    #[test]
    fn the_users_choice_goes_before_everything_but_the_number() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric", "Wren"]);
        scene.cast[2].muted = true;
        scene.cast[3].place = Presence::Away;
        let said = "She sets the lamp on the sill. Coming, Sam?";
        scene.branch = vec![
            line(Speaker::Character(id(2)), said),
            line(Speaker::Character(id(1)), said),
        ];
        let at = |replies, talk| Stretch {
            replies,
            talk,
            waited: None,
            rested: None,
            nudged: None,
        };
        for order in [
            TurnOrder::Natural,
            TurnOrder::List,
            TurnOrder::Pooled,
            TurnOrder::Manual,
        ] {
            // Whoever just spoke, and one who is muted.
            for n in [1, 3] {
                scene.chosen = Some(Speaker::Character(id(n)));
                for said in [None, Some("user"), Some("nobody"), Some("Teodor")] {
                    let next = next_turn(&scene, turns(order, 9), at(1, None), said);
                    let NextTurn::Speak { speaker, .. } = next else {
                        panic!("{next:?}");
                    };
                    assert_eq!(Some(speaker), scene.chosen);
                }
                let next = next_turn(&scene, turns(order, 9), at(1, Some(1)), None);
                assert_eq!(next, NextTurn::Stop(StopReason::Number));
            }
            for (chosen, reason) in [
                (Speaker::Character(id(4)), StopReason::NoSpeaker),
                (Speaker::Character(id(9)), StopReason::NoSpeaker),
                (Speaker::Outside, StopReason::NoSpeaker),
                (Speaker::User, StopReason::User),
            ] {
                scene.chosen = Some(chosen);
                let next = next_turn(&scene, turns(order, 9), at(0, None), None);
                assert_eq!(next, NextTurn::Stop(reason));
            }
        }
        // One extra turn costs nobody theirs in a strict round.
        scene.cast[2].muted = false;
        scene.chosen = None;
        scene.branch = [0, 1, 1]
            .map(|n| match n {
                0 => line(Speaker::User, "Hello."),
                n => line(Speaker::Character(id(n)), "Hm."),
            })
            .to_vec();
        let list = turns(TurnOrder::List, 1);
        for (replies, n) in [(2, 2), (3, 3)] {
            let next = next_turn(&scene, list, at(replies, None), None);
            assert!(matches!(next, NextTurn::Speak { speaker, .. }
                if speaker == Speaker::Character(id(n))));
            scene.branch.push(line(Speaker::Character(id(n)), "Hm."));
        }
        let next = next_turn(&scene, list, at(4, None), None);
        assert_eq!(next, NextTurn::Stop(StopReason::Everyone));
    }

    #[test]
    fn a_question_to_the_persona_ends_it() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.persona.name = "Sam Carter".into();
        let stop = NextTurn::Stop(StopReason::User);
        for reply in [
            "Rain.\n\n\"And you, Sam?\"",
            "*She turns.* \"Sam Carter, are you coming?\"*",
            "Sam\u{ff1f}",
            "\"What about you, Sam?\" She waits for the answer.",
            "Ilse turns to Sam. \"Coming?\"",
        ] {
            assert_eq!(after(&scene, reply, None), stop, "{reply}");
        }
        for reply in [
            "\"Coming, Sam?\"\n\nShe leaves.",
            "\"Coming, Teodor?\"",
            "Sam nods.",
            // The user has said nothing yet that this could answer.
            "The same?",
            "\"Why not?\" Sam nods.",
            "\"Teodor, did Sam pay for the room?\"",
        ] {
            assert_eq!(after(&scene, reply, None), speaks(2), "{reply}");
        }
        // Small models often name just anybody.
        assert_eq!(after(&scene, "\"Sam?\"", Some("Teodor")), stop);
        // "Let them talk" asks the model instead of guessing.
        scene.branch = [1, 2, 1]
            .map(|n| line(Speaker::Character(id(n)), "\"Coming, Sam?\""))
            .to_vec();
        scene.branch[2].text = "\"And you, Sam?\"".into();
        let stretch = Stretch {
            replies: 3,
            talk: Some(30),
            waited: None,
            rested: None,
            nudged: None,
        };
        let next = next_turn(&scene, turns(TurnOrder::Natural, 3), stretch, None);
        assert!(matches!(next, NextTurn::Speak { .. }));
    }

    #[test]
    fn a_repeated_reply_ends_it() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let said = "She sets the lamp on the sill and listens to the rain.";
        scene.branch = vec![line(Speaker::Character(id(2)), said)];
        let almost = "She sets the lamp on the sill, and listens to the rain!";
        let stop = NextTurn::Stop(StopReason::Repeats);
        assert_eq!(after(&scene, almost, Some("Teodor")), stop);
        let other = "She takes the lamp and walks out into the rain.";
        assert_eq!(after(&scene, other, None), speaks(2));
        scene.branch[0].text = "Yes.".into();
        assert_eq!(after(&scene, "Yes.", None), speaks(2));
        // The user may well repeat what somebody said.
        scene.branch[0] = line(Speaker::User, said);
        assert_eq!(after(&scene, said, None), speaks(2));
    }

    #[test]
    fn a_crowd_does_not_all_answer() {
        let names: Vec<String> = (0..150).map(|n| format!("Townsperson{n}")).collect();
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let mut scene = scene(&names);
        scene.branch = vec![line(Speaker::User, "Good evening, Townsperson140!")];
        let natural = turns(TurnOrder::Natural, 3);
        assert_eq!(run(&scene, natural, None).0, [141]);
        scene.branch[0].text = "Good evening!".into();
        assert_eq!(run(&scene, natural, None).0.len(), 3);
    }

    #[test]
    fn members_off_stage_are_called_by_name_or_lore() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric", "Wren"]);
        for at in [1, 2, 3] {
            scene.cast[at].place = Presence::Away;
        }
        scene.cast[2].card.character_book = Some(
            crate::Lorebook::from_json(br#"{"entries":[{"keys":["lighthouse"],"content":"x"}]}"#)
                .unwrap(),
        );
        scene.branch = vec![line(Speaker::User, "Ilse, is Teodor at the lighthouse?")];
        let found: Vec<_> = arrivals(&scene).iter().map(|a| (a.id, a.reason)).collect();
        assert_eq!(
            found,
            [(id(2), ArrivalReason::Named), (id(3), ArrivalReason::Lore)]
        );
        assert_eq!(member(9, "Cara").id, id(9));
    }

    #[test]
    fn somebody_is_spoken_to_where_their_name_stands_by_itself() {
        let mut scene = scene(&["Wren", "Rona Teague", "Osric"]);
        for at in [1, 2] {
            scene.cast[at].place = Presence::Nearby;
        }
        scene.cast[1].nicknames = vec!["Red".into()];
        let mut reason = |speaker, text: &str| {
            scene.branch = vec![line(speaker, text)];
            let found = arrivals(&scene).into_iter().find(|one| one.id == id(2));
            found.map(|one| one.reason)
        };
        for text in [
            "I walk down. \"Morning, Rona.\"",
            "\"Rona?\"",
            "“Morning Rona!” I wave.",
            "\"Good evening Rona Teague.\"",
            "\"Rona, are you there?\"",
            "\"Are you there, Red?\"",
            "\"Thank you, Rona.\"",
        ] {
            let found = reason(Speaker::User, text);
            assert_eq!(found, Some(ArrivalReason::SpokenTo), "{text}");
        }
        for text in [
            "\"Where is Rona?\"",
            "\"Who did it? Rona?\"",
            "\"Rona, she is never late.\"",
            "\"I saw Wren, Rona, and Osric.\"",
            "\"Osric, Rona and you.\"",
            "\"Poor Rona.\"",
            "\"Rona's.\"",
            "Rona. I think of her.",
            "I look for Rona.",
        ] {
            let found = reason(Speaker::User, text);
            assert_eq!(found, Some(ArrivalReason::Named), "{text}");
        }
        // What others call out brings nobody in.
        let found = reason(Speaker::Character(id(1)), "\"Rona?\"");
        assert_eq!(found, Some(ArrivalReason::Named));
    }

    /// Tom (2) is the user's too, beside Ilse, Wren and Sam, whom they play now.
    fn with_tom(muted: bool) -> Roleplay {
        let mut scene = scene(&["Ilse", "Tom Carter", "Wren"]);
        scene.persona.name = "Sam Carter".into();
        scene.cast[1].persona = true;
        scene.cast[1].muted = muted;
        scene
    }

    fn someone(n: u128) -> Speaker {
        Speaker::Character(Uuid::from_u128(n))
    }

    #[test]
    fn whoever_stands_by_is_waited_for() {
        let natural = turns(TurnOrder::Natural, 10);
        let tom = NextTurn::Stop(StopReason::StandsBy(Uuid::from_u128(2)));
        let sam = NextTurn::Stop(StopReason::User);
        let mut scene = with_tom(true);
        let talk = Stretch {
            replies: 4,
            talk: Some(30),
            waited: Some(Over::User),
            rested: None,
            nudged: None,
        };
        let after = |scene: &mut Roleplay, text: &str, stretch, said| {
            scene.branch = vec![line(Speaker::User, "Hello."), line(someone(1), text)];
            next_turn(scene, natural, stretch, said)
        };
        let once = Stretch {
            replies: 1,
            ..Stretch::default()
        };
        for (text, said, next) in [
            ("What do you say, Tom?", None, Some(tom)),
            ("What do you say, Tom Carter?", None, Some(tom)),
            ("What do you say, Sam?", None, Some(sam)),
            ("Tom, will Sam go?", None, Some(sam)),
            ("Tom, will Wren go?", None, None),
            // Whose question it is cannot be told, and nobody else is meant.
            ("Well, Carter?", None, None),
            ("Tom?", Some("user"), Some(tom)),
            ("Tom?", Some("Sam Carter"), Some(sam)),
            ("It rains.", Some("tom carter"), Some(tom)),
            ("It rains.", Some("user"), Some(sam)),
        ] {
            let came = after(&mut scene, text, once, said);
            match next {
                Some(next) => assert_eq!(came, next, "{text} {said:?}"),
                None => assert_ne!((came, came), (sam, tom), "{text}"),
            }
        }
        assert_eq!(after(&mut scene, "Tom?", talk, Some("user")), tom);
        assert_eq!(came_out(&scene, "Tom Carter"), Some(Over::User));

        // Never by themselves, but if the user asks for it.
        let (spoke, _) = run(&scene, natural, Some(30));
        assert!(!spoke.contains(&2));
        let list = run(&scene, turns(TurnOrder::List, 10), None).0;
        assert!(!list.contains(&2));
        scene.chosen = Some(someone(2));
        assert!(matches!(
            next_turn(&scene, natural, Stretch::default(), None),
            NextTurn::Speak { speaker: Speaker::Character(id), .. } if id.as_u128() == 2
        ));
    }

    #[test]
    fn a_persona_whom_an_ai_plays_is_like_any_character() {
        let natural = turns(TurnOrder::Natural, 10);
        let mut scene = with_tom(false);
        let once = Stretch {
            replies: 1,
            ..Stretch::default()
        };
        scene.branch = vec![line(Speaker::User, "Hello."), line(someone(1), "Tom?")];
        let next = |scene: &Roleplay, stretch| match next_turn(scene, natural, stretch, None) {
            NextTurn::Speak { speaker, .. } => Some(speaker),
            NextTurn::Stop(_) => None,
        };
        assert_eq!(next(&scene, once), Some(someone(2)));
        assert_eq!(came_out(&scene, "Tom Carter"), None);
        // The user has just written as Tom and then switched, so another answers.
        scene.branch = vec![crate::Line {
            played: Some(Uuid::from_u128(2)),
            ..line(Speaker::User, "I am Tom.")
        }];
        for seed in 0..30 {
            scene.turn_seed = seed;
            assert_ne!(next(&scene, Stretch::default()), Some(someone(2)));
        }
        // The user decides when their own personas come and go.
        scene.cast[1].place = Presence::Away;
        scene.branch = vec![line(Speaker::User, "Where is Tom?")];
        assert!(arrivals(&scene).is_empty());
    }
}
