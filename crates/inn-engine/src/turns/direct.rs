//! What the small AI that directs a scene is asked. It says how likely each
//! answer to a question is and writes nothing. Everything it is asked about one
//! moment goes into one request, because reading takes it longer than answering.
//!
//! The questions about who is next, and how their answers are added up, are those
//! that chose best in our own trials. Change their wording only with new ones.
//! It is not told how many replies are left: in the trials it made nothing of
//! that, so the engine counts.

use std::collections::HashMap;

use inn_protocol::{AnswerOption, MemoryMark, Nudge, Question, SceneDirector, TurnOrder, Turns};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use ts_rs::TS;
use uuid::Uuid;

use super::ask::{RESTS, WAITS, one_line};
use super::{Choice, NextTurn, Over, REST_COUNTS_FROM, Said, Stretch, named_in, next_turn};
use crate::prompt::outside_quotes;
use crate::text::estimate_tokens;
use crate::{Left, Line, Member, Roleplay, Speaker, private_debug};

/// What a request should come to, in tokens. On a slow computer every hundred
/// more take most of a second, and more made it choose worse too.
const WANTED: usize = 700;
/// The messages get this much even if the questions are long.
const LEAST_FOR_MESSAGES: usize = 300;
/// The most characters it hears of. More would leave no room for the messages.
const MOST_PEOPLE: usize = 12;
/// With more people than this, only the scene says who they are, and not every
/// question again.
const MOST_DESCRIBED: usize = 5;
const LONGEST_NAME: usize = 40;
const LONGEST_ABOUT: usize = 100;

pub(crate) const NARRATOR: &str = "Narrator";
const NOBODY: &str = "nobody";
const NOBODY_IN_PARTICULAR: &str = "nobody in particular";
const PLAYED: &str = "played by the user";

/// From here on, the scene is taken to be over.
const SURE_IT_ENDED: f32 = 0.5;
/// With seven to choose from, few get more, and those in our trials fitted.
const SURE_OF_A_NUDGE: f32 = 0.4;
/// Ending too early is worse than any other push.
const SURE_OF_THE_END: f32 = 0.5;
/// In our trials this found 10 of 14 messages worth remembering, and marked 6 of
/// 44 for nothing.
const SURE_OF_A_MARK: f32 = 0.7;
/// Whoever is taken away for nothing loses the scene.
const SURE_OF_LEAVING: f32 = 0.5;

/// What it can say that a scene needs. The first means that no nudge is needed.
const NEEDS: [(&str, &str, Option<Nudge>); 7] = [
    (
        "keep going",
        "the talk has more to give and there is room for it",
        None,
    ),
    (
        "raise the tension",
        "it has become flat",
        Some(Nudge::RaiseTension),
    ),
    ("slow down", "it is rushing", Some(Nudge::SlowDown)),
    (
        "keep it short",
        "it is a quick exchange and the replies grow too long",
        Some(Nudge::KeepItShort),
    ),
    (
        "take your time",
        "something important happens and needs more room",
        Some(Nudge::TakeYourTime),
    ),
    (
        "take a surprising turn",
        "it repeats itself",
        Some(Nudge::SurprisingTurn),
    ),
    (
        "let it end",
        "the talk has run its course",
        Some(Nudge::LetItEnd),
    ),
];

/// A list of reasons in one question marked nearly everything. One question for
/// each works.
const MARKS: [(&str, MemoryMark); 8] = [
    (
        "Does someone make a promise, an oath or a deal in the last message?",
        MemoryMark::Promise,
    ),
    (
        "Is a secret or a lie revealed in the last message?",
        MemoryMark::SecretOut,
    ),
    (
        "Is someone injured, seriously ill or dead in the last message?",
        MemoryMark::Hurt,
    ),
    (
        "Does a relationship between two people change in the last message, such as a marriage, a break or a betrayal?",
        MemoryMark::Feelings,
    ),
    (
        "Is an important object given, taken, found, lost or broken in the last message?",
        MemoryMark::Item,
    ),
    (
        "Does someone arrive or leave for good in the last message?",
        MemoryMark::Parting,
    ),
    (
        "Does the last message reveal something lasting about a person's past or family?",
        MemoryMark::Past,
    ),
    (
        "Is a decision or a plan for later made in the last message?",
        MemoryMark::Decision,
    ),
];

/// Whether the played character has gone away with the user's own message. In our trials
/// with two models that write, of 36 messages these found all 16 in which somebody goes,
/// and none of the 20 that only speak of it. Change them only with new ones.
const STILL_HERE: (&str, &str) = (
    "still here",
    "or only talks, thinks, remembers or asks about going somewhere, or moves about in the same place",
);
const GONE_TOGETHER: (&str, &str) = (
    "somewhere else, together with the others",
    "they go there with {user}",
);
const GONE_ALONE: (&str, &str) = (
    "somewhere else, without the others",
    "{user} has left, and nothing says that they come along",
);

/// One request to a model that only chooses.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct DirectorQuestion {
    /// What the questions are about: JSON, to be sent as it is.
    pub state: String,
    pub questions: Vec<Question>,
    /// What the answers mean, one for each question. Not sent.
    pub means: Vec<Means>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Means {
    /// What [`next_turn`] takes, for each option. None if it cannot be chosen.
    Next(Vec<Option<String>>),
    /// What [`next_turn`] takes if the answer is yes.
    Ended(String),
    Nudge(Vec<Option<Nudge>>),
    Mark(MemoryMark),
    /// Whether the user has gone somewhere, for each option.
    Gone(Vec<Option<Gone>>),
}

/// How the played character has left the place with the user's own message.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Gone {
    Together,
    Alone,
}

/// What it said. Whatever is None, it did not say.
#[derive(Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Direction {
    /// For [`next_turn`], in place of what the reply's own line said.
    pub said: Option<String>,
    /// For the next reply. Goes into the roleplay's `nudge` unless the user has
    /// pressed one, and into [`Stretch::nudged`] once that reply is there.
    pub nudge: Option<Nudge>,
    /// For the newest message.
    pub mark: Option<MemoryMark>,
    /// With the newest message, if that is the user's.
    pub gone: Option<Gone>,
}

private_debug!(DirectorQuestion, Means, Direction);

/// Somebody in the scene, as the model hears of them.
struct Person<'a> {
    name: String,
    about: Option<String>,
    who: Who<'a>,
    /// What [`next_turn`] takes for them. None if they cannot be next.
    said: Option<String>,
}

enum Who<'a> {
    Member(&'a Member),
    Played,
    Narrator,
}

/// What to ask once a message is there: who is next, whether that needs a nudge,
/// and whether the message is worth remembering. After a message of the user's it is
/// only the last, and who answers if nothing but chance would say so. None if there is
/// nothing to ask.
///
/// `said` is what the last reply's own line said. If the model does not answer in
/// time, that line decides, as [`super::ask_who_is_next`] describes. If it does,
/// do not ask that one too.
pub fn ask_the_director(
    scene: &Roleplay,
    turns: Turns,
    stretch: Stretch,
    said: Option<&str>,
    director: &SceneDirector,
) -> Option<DirectorQuestion> {
    let (_, last) = scene.story().next_back()?;
    let choice = Choice::new(scene, turns, stretch, None);
    let people = people(&choice, last);

    let mut questions = Vec::new();
    let mut means = Vec::new();
    let mut add = |question: Question, answer: Means| {
        questions.push(question);
        means.push(answer);
    };
    if let Some(who) = WhoIsNext::new(&choice, turns, said, &people) {
        who.ask(last, &people, &mut add);
        let near_the_end = who.left.is_some_and(Left::is_near_the_end);
        if director.nudges && !who.is_first && stretch.nudged.is_none() && !near_the_end {
            let needs = NEEDS.iter().filter(|(_, _, nudge)| {
                *nudge != Some(Nudge::LetItEnd) || (stretch.talk.is_some() && who.may_end)
            });
            let options = needs.clone().map(|(name, why, _)| AnswerOption {
                name: (*name).to_owned().into(),
                about: Some((*why).to_owned().into()),
            });
            let ask = "What does this conversation need now?";
            add(
                choose(ask, options.collect()),
                Means::Nudge(needs.map(|(_, _, nudge)| *nudge).collect()),
            );
        }
    }
    if stretch.replies == 0 && last.from == Speaker::User && tells(&last.text) {
        let (question, answer) = has_gone(&scene.persona.name, &people);
        add(question, answer);
    }
    if director.marks {
        for (ask, mark) in MARKS {
            add(yes_or_no(ask), Means::Mark(mark));
        }
    }
    if questions.is_empty() {
        return None;
    }

    let characters: Map<String, Value> = people
        .iter()
        .map(|person| (person.name.clone(), json!(person.about)))
        .collect();
    let asked = |question: &Question| {
        let options = question.options.iter().map(|option| {
            let about = option.about.as_ref().map_or("", |about| about.expose());
            estimate_tokens(option.name.expose()) + estimate_tokens(about) + 4
        });
        estimate_tokens(question.ask.expose()) + options.sum::<usize>() + 4
    };
    let taken = questions.iter().map(asked).sum::<usize>()
        + estimate_tokens(&json!(characters).to_string());
    let room = WANTED.saturating_sub(taken).max(LEAST_FOR_MESSAGES);
    let messages = newest_messages(scene, &people, room);
    Some(DirectorQuestion {
        state: json!({ "characters": characters, "messages": messages }).to_string(),
        questions,
        means,
    })
}

/// Anything that is not a likelihood for each option counts as no answer.
pub fn read_the_director(question: &DirectorQuestion, answers: &[Option<Vec<f32>>]) -> Direction {
    let mut direction = Direction::default();
    // Each name has the same meaning in every question.
    let mut next: HashMap<&str, (&str, f32)> = HashMap::new();
    let mut ended = None;
    let mut mark = None;
    for ((asked, means), answer) in question.questions.iter().zip(&question.means).zip(answers) {
        let Some(answer) = answer.as_deref().filter(|answer| {
            answer.len() == asked.options.len().max(1)
                && answer.iter().all(|likely| (0.0..=1.0).contains(likely))
        }) else {
            continue;
        };
        match means {
            Means::Next(said) => {
                for ((option, said), likely) in asked.options.iter().zip(said).zip(answer) {
                    if let Some(said) = said {
                        next.entry(option.name.expose()).or_insert((said, 0.0)).1 += likely;
                    }
                }
            }
            Means::Ended(said) if answer[0] > SURE_IT_ENDED => ended = Some(said.as_str()),
            Means::Nudge(nudges) => {
                let likeliest = nudges.iter().zip(answer);
                let likeliest = likeliest.max_by(|(_, a), (_, b)| a.total_cmp(b));
                direction.nudge = likeliest.and_then(|(nudge, likely)| {
                    let enough = match nudge {
                        Some(Nudge::LetItEnd) => SURE_OF_THE_END,
                        _ => SURE_OF_A_NUDGE,
                    };
                    nudge.filter(|_| *likely > enough)
                });
            }
            Means::Gone(options) => {
                let sure = options.iter().zip(answer);
                let mut sure = sure.filter(|(_, likely)| **likely > SURE_OF_LEAVING);
                direction.gone = sure.next().and_then(|(gone, _)| *gone);
            }
            Means::Mark(reason) => {
                let surest = mark.map_or(SURE_OF_A_MARK, |(likely, _)| likely);
                // The first of two that are as likely stays.
                if answer[0] > surest || (mark.is_none() && answer[0] >= surest) {
                    mark = Some((answer[0], *reason));
                }
            }
            Means::Ended(_) => {}
        }
    }
    // By name too, so that two who are as likely do not depend on chance.
    let likeliest = next
        .into_iter()
        .max_by(|(a, (_, x)), (b, (_, y))| x.total_cmp(y).then_with(|| b.cmp(a)));
    direction.said = ended
        .or(likeliest.map(|(_, (said, _))| said))
        .map(str::to_owned);
    direction.mark = mark
        .map(|(_, reason)| reason)
        .or(ended.map(|_| MemoryMark::Rest));
    direction
}

/// Whether the user tells of something, and does not only speak.
fn tells(text: &str) -> bool {
    outside_quotes(text).chars().any(char::is_alphabetic)
}

fn has_gone(user: &str, people: &[Person<'_>]) -> (Question, Means) {
    let user = start_of(&one_line(user), LONGEST_NAME);
    let has_others = people
        .iter()
        .any(|person| matches!(person.who, Who::Member(_)));
    let all: &[((&str, &str), Option<Gone>)] = if has_others {
        &[
            (STILL_HERE, None),
            (GONE_TOGETHER, Some(Gone::Together)),
            (GONE_ALONE, Some(Gone::Alone)),
        ]
    } else {
        &[
            (STILL_HERE, None),
            (("somewhere else", "{user} has left"), Some(Gone::Alone)),
        ]
    };
    let options = all.iter().map(|((name, about), _)| AnswerOption {
        name: (*name).to_owned().into(),
        about: Some(about.replace("{user}", &user).into()),
    });
    let ask = format!("Where is {user} at the end of the last message?");
    let means = all.iter().map(|(_, gone)| *gone).collect();
    (choose(&ask, options.collect()), Means::Gone(means))
}

struct WhoIsNext {
    /// Whether it is about the answer to the user's message.
    is_first: bool,
    /// Whether it may say that the user is next or that the scene is over.
    may_end: bool,
    /// What stands for "it waits for the user" and for "it is over".
    waits: &'static str,
    rests: &'static str,
    left: Option<Left>,
}

impl WhoIsNext {
    /// None if the answer would change nothing.
    fn new(
        choice: &Choice<'_>,
        turns: Turns,
        said: Option<&str>,
        people: &[Person<'_>],
    ) -> Option<Self> {
        let (scene, stretch) = (choice.scene, choice.stretch);
        let is_first = stretch.replies == 0;
        let decided = (is_first && !choice.is_open())
            || scene.chosen.is_some()
            || turns.order == TurnOrder::Manual
            || !choice.listens();
        if decided {
            return None;
        }
        let may_end = !is_first
            && (stretch.talk.is_none()
                || stretch.replies >= REST_COUNTS_FROM
                || !scene.others_to_talk_to());
        let speakers: Vec<&str> = people
            .iter()
            .filter(|person| person.can_speak(scene))
            .filter_map(|person| person.said.as_deref())
            .collect();
        // The number may be reached, or the replies go round in circles.
        let left = speakers.iter().find_map(|name| {
            match next_turn(scene, turns, stretch, Some(name)) {
                NextTurn::Speak { left, .. } => Some(left),
                NextTurn::Stop(_) => None,
            }
        })?;
        if !may_end && speakers.len() < 2 {
            return None;
        }
        // Two signs are enough, and the reply's own line was the first.
        let line = match said.and_then(|name| choice.understand(name)) {
            Some(Said::Over(over, _)) => Some(over),
            _ => None,
        };
        let sign = |over, sure, one| if line == Some(over) { sure } else { one };
        Some(Self {
            is_first,
            may_end,
            waits: sign(Over::User, WAITS, "user"),
            rests: sign(Over::Rest, RESTS, "nobody"),
            left,
        })
    }

    fn ask(&self, last: &Line, people: &[Person<'_>], add: &mut impl FnMut(Question, Means)) {
        let said = |person: &Person<'_>| match (&person.who, &person.said) {
            (Who::Played, Some(_)) => self.may_end.then(|| self.waits.to_owned()),
            (Who::Member(member), _) if member.stands_by() && !self.may_end => None,
            (_, said) => said.clone(),
        };
        // Whoever has just spoken is offered only if they may go on. The user's own
        // message is for somebody else.
        let speaker = name_of(last, people);
        let may_go_on = |person: &Person<'_>| person.said.is_some() && !self.is_first;
        let people: Vec<&Person<'_>> = people
            .iter()
            .filter(|person| person.name != speaker || may_go_on(person))
            .collect();
        let everyone: Vec<Option<String>> = people.iter().map(|person| said(person)).collect();
        let and_nobody = || {
            let nobody = std::iter::once(None);
            Means::Next(everyone.iter().cloned().chain(nobody).collect())
        };
        let describes = people.len() <= MOST_DESCRIBED;
        let options = |about: bool, nobody: Option<(&str, Option<&str>)>| {
            let people = people.iter().map(|person| AnswerOption {
                name: person.name.clone().into(),
                about: (person.about.clone().filter(|_| about && describes)).map(Into::into),
            });
            let nobody = nobody.map(|(name, about)| AnswerOption {
                name: name.to_owned().into(),
                about: about.map(|about| about.to_owned().into()),
            });
            people.chain(nobody).collect::<Vec<_>>()
        };

        let gone = "everyone has left, is asleep, or has said goodbye";
        add(
            choose(
                "Who should speak or act next?",
                options(true, Some((NOBODY, Some(gone)))),
            ),
            and_nobody(),
        );
        add(
            choose(
                &format!(
                    "At the end of the last message, who is {speaker} speaking to or expecting an answer from?"
                ),
                options(false, Some((NOBODY_IN_PARTICULAR, None))),
            ),
            and_nobody(),
        );
        add(
            choose(
                "Whose reaction does the reader want to see next?",
                options(true, None),
            ),
            Means::Next(everyone.clone()),
        );
        if self.may_end {
            add(
                yes_or_no(
                    "Has the scene ended, because everyone has left, fallen asleep or said goodbye?",
                ),
                Means::Ended(self.rests.to_owned()),
            );
        }
    }
}

impl Person<'_> {
    /// Whether an AI writes for them.
    fn can_speak(&self, scene: &Roleplay) -> bool {
        match self.who {
            Who::Member(member) => !member.stands_by() || (scene.one_voice() && !member.player),
            Who::Narrator => true,
            Who::Played => false,
        }
    }
}

/// Everyone on stage, whoever is played, and the narrator. If they are too many,
/// those who matter to this moment.
fn people<'a>(choice: &Choice<'a>, last: &Line) -> Vec<Person<'a>> {
    let scene = choice.scene;
    let mut may_speak: Vec<Uuid> = choice.may_speak().iter().map(|member| member.id).collect();
    if choice.stretch.replies == 0 {
        may_speak.retain(|id| choice.can_answer(Speaker::Character(*id)));
    }
    let named = named_in(&last.text, &scene.cast);
    let quiet: Vec<Uuid> = scene.left_out().iter().map(|member| member.id).collect();
    let mut members: Vec<&Member> = scene
        .cast
        .iter()
        .filter(|member| member.on_stage() && member.id != scene.persona.id)
        .collect();
    if members.len() > MOST_PEOPLE {
        members.sort_by_cached_key(|member| {
            let silent =
                !last.is_by(member.id) && member.muted && !member.persona && !member.player;
            let mut lines = scene.story().rev();
            let since = lines.position(|(_, line)| line.is_by(member.id));
            (
                silent,
                !named.contains(&member.id),
                !quiet.contains(&member.id),
                since.unwrap_or(usize::MAX),
            )
        });
        members.truncate(MOST_PEOPLE);
    }

    let one_voice = scene.one_voice();
    let mut taken = vec![NOBODY.to_owned(), NOBODY_IN_PARTICULAR.to_owned()];
    let mut people: Vec<Person<'a>> = Vec::new();
    let mut add = |name: &str, about: Option<String>, who: Who<'a>, said: Option<String>| {
        let name = own_name(name, &mut taken);
        people.push(Person {
            name,
            about,
            who,
            said,
        });
    };
    // First, so that these keep their names.
    let narrates = one_voice || scene.beside().is_some() || last.from == Speaker::Narrator;
    if narrates {
        let said = one_voice || choice.may_call_narrator();
        add(
            NARRATOR,
            Some("describes the world, events and bystanders".to_owned()),
            Who::Narrator,
            said.then(|| "narrator".to_owned()),
        );
    }
    add(
        &scene.persona.name,
        Some(PLAYED.to_owned()),
        Who::Played,
        Some("user".to_owned()),
    );
    for member in members {
        let stands_by = member.stands_by();
        let about = if stands_by {
            Some(PLAYED.to_owned())
        } else {
            let brief = member.brief.as_deref().unwrap_or_default();
            let line = brief.lines().find(|line| !line.trim().is_empty());
            line.map(|line| start_of(&one_line(line), LONGEST_ABOUT))
        };
        let said = if stands_by {
            // By name, as a reply's own line would.
            Some(member.name().to_owned())
        } else if one_voice {
            // Whoever is next, the narrator writes them.
            Some("narrator".to_owned())
        } else {
            may_speak
                .contains(&member.id)
                .then(|| member.id.to_string())
        };
        add(member.name(), about, Who::Member(member), said);
    }
    people
}

/// Names must differ, or an answer could mean two people.
pub(crate) fn own_name(name: &str, taken: &mut Vec<String>) -> String {
    let name = start_of(&one_line(name), LONGEST_NAME);
    let name = if name.is_empty() { "Someone" } else { &name };
    let free = (1..)
        .map(|n| match n {
            1 => name.to_owned(),
            n => format!("{name} ({n})"),
        })
        .find(|name| !taken.contains(&name.to_lowercase()))
        .unwrap_or_default();
    taken.push(free.to_lowercase());
    free
}

/// Who wrote a message, by the name that they have in the questions.
fn name_of(line: &Line, people: &[Person<'_>]) -> String {
    let wrote = |person: &&Person<'_>| match person.who {
        Who::Member(member) => line.is_by(member.id),
        Who::Narrator => line.from == Speaker::Narrator,
        Who::Played => false,
    };
    let played = |person: &&Person<'_>| matches!(person.who, Who::Played);
    let person = people.iter().find(wrote).or_else(|| {
        let mut people = people.iter();
        people.find(played).filter(|_| line.from == Speaker::User)
    });
    person.map_or_else(
        || start_of(&one_line(&line.name), LONGEST_NAME),
        |person| person.name.clone(),
    )
}

fn newest_messages(scene: &Roleplay, people: &[Person<'_>], room: usize) -> Vec<Value> {
    let mut left = room;
    let mut messages = Vec::new();
    for (_, line) in scene.story().rev() {
        let speaker = name_of(line, people);
        let around = estimate_tokens(&speaker) + 10;
        let whole = one_line(&line.text);
        let text = if messages.is_empty() {
            end_of(whole, left.saturating_sub(around))
        } else {
            whole
        };
        let cost = around + estimate_tokens(&text);
        if cost > left && !messages.is_empty() {
            break;
        }
        left = left.saturating_sub(cost);
        messages.push(json!({ "speaker": speaker, "text": text }));
    }
    messages.reverse();
    messages
}

/// The end of a long message says more about what comes next.
pub(crate) fn end_of(text: String, tokens: usize) -> String {
    let mut text = text;
    loop {
        let cost = estimate_tokens(&text);
        if cost <= tokens || text.is_empty() {
            return text;
        }
        let letters = text.chars().count();
        let keep = (letters * tokens / cost).min(letters - 1);
        text = text.chars().skip(letters - keep).collect();
    }
}

fn start_of(text: &str, letters: usize) -> String {
    text.chars().take(letters).collect()
}

fn choose(ask: &str, options: Vec<AnswerOption>) -> Question {
    Question {
        ask: ask.to_owned().into(),
        options,
    }
}

fn yes_or_no(ask: &str) -> Question {
    choose(ask, Vec::new())
}

#[cfg(test)]
mod tests {
    use inn_protocol::{NarratorStyle, NarratorTurn};

    use super::*;
    use crate::testing::{line, member, scene};
    use crate::{Present, StopReason};

    fn from(n: u128) -> Speaker {
        Speaker::Character(Uuid::from_u128(n))
    }

    fn talking(replies: u32) -> Stretch {
        Stretch {
            replies,
            talk: Some(30),
            ..Stretch::default()
        }
    }

    fn ask(scene: &Roleplay, stretch: Stretch, said: Option<&str>) -> Option<DirectorQuestion> {
        let director = SceneDirector::default();
        ask_the_director(scene, Turns::default(), stretch, said, &director)
    }

    /// Three on stage, of whom the first has spoken last.
    fn three() -> Roleplay {
        let mut scene = scene(&["Tom", "Mara", "Wren"]);
        scene.branch = vec![
            line(from(2), "The bridge is out."),
            line(from(3), "Then we wait."),
            line(from(1), "Mara, how long will it take?"),
        ];
        scene
    }

    /// Certain of these, by the words that the question or option begins with.
    fn answers(question: &DirectorQuestion, sure: &[(&str, &str)]) -> Vec<Option<Vec<f32>>> {
        let answer = |asked: &Question| {
            let (_, option) = sure
                .iter()
                .find(|(ask, _)| asked.ask.expose().starts_with(ask))?;
            if asked.options.is_empty() {
                return Some(vec![option.parse().unwrap()]);
            }
            let picked = |other: &AnswerOption| {
                if other.name.expose() == option {
                    1.0
                } else {
                    0.0
                }
            };
            Some(asked.options.iter().map(picked).collect())
        };
        question.questions.iter().map(answer).collect()
    }

    #[test]
    fn adds_up_who_is_next() {
        let scene = three();
        let question = ask(&scene, talking(3), None).unwrap();
        assert_eq!(question.questions.len(), question.means.len());
        assert!(question.questions.len() <= 16);
        let read = |sure: &[(&str, &str)]| read_the_director(&question, &answers(&question, sure));

        let two_for_mara = [
            ("Who should", "Wren"),
            ("At the", "Mara"),
            ("Whose", "Mara"),
        ];
        let mara = Uuid::from_u128(2).to_string();
        assert_eq!(read(&two_for_mara).said, Some(mara.clone()));
        // Nobody answers themselves.
        let options = question.questions.iter().flat_map(|asked| &asked.options);
        assert!(options.clone().all(|option| option.name.expose() != "Tom"));
        let sam = [("Who should", "Sam"), ("Whose", "Sam"), ("At the", "Mara")];
        assert_eq!(read(&sam).said.as_deref(), Some("user"));
        let over = read(&[("Who should", "Mara"), ("Has the scene", "0.6")]);
        assert_eq!(over.said.as_deref(), Some("nobody"));
        assert_eq!(over.mark, Some(MemoryMark::Rest));
    }

    #[test]
    fn asks_who_answers_the_user_where_only_chance_would_say() {
        let mut scene = three();
        scene.branch.push(line(Speaker::User, "How cold is it?"));
        let question = ask(&scene, Stretch::default(), None).unwrap();
        let who = |question: &DirectorQuestion| {
            let means = question.means.iter();
            means.filter(|one| matches!(one, Means::Next(_))).count()
        };
        assert_eq!(who(&question), 3);
        // It can neither end the turn nor steer the answer, and the user has just spoken.
        let others = |one: &Means| matches!(one, Means::Ended(_) | Means::Nudge(_));
        assert!(!question.means.iter().any(others));
        let mut options = question.questions.iter().flat_map(|asked| &asked.options);
        assert!(options.all(|option| option.name.expose() != "Sam"));
        let wren = answers(&question, &[("Who should", "Wren"), ("At the", "Wren")]);
        let said = read_the_director(&question, &wren).said;
        assert_eq!(
            next_turn(
                &scene,
                Turns::default(),
                Stretch::default(),
                said.as_deref()
            ),
            NextTurn::Speak {
                speaker: from(3),
                more: true,
                left: None,
            }
        );

        // Whoever has not heard it is there, but does not answer.
        scene.cast.push(member(4, "Osric"));
        scene.branch[3].present = Present::Known((1..4).map(Uuid::from_u128).collect());
        let question = ask(&scene, Stretch::default(), None).unwrap();
        let osric = answers(&question, &[("Who should", "Osric"), ("At the", "Osric")]);
        let said = read_the_director(&question, &osric).said;
        assert_ne!(said, Some(Uuid::from_u128(4).to_string()));

        let marks_only = |scene: &Roleplay, turns: Turns| {
            let director = SceneDirector::default();
            let question = ask_the_director(scene, turns, Stretch::default(), None, &director);
            assert_eq!(question.as_ref().map_or(0, who), 0);
        };
        let list = Turns {
            order: TurnOrder::List,
            ..Turns::default()
        };
        marks_only(&scene, list);
        scene.branch[3].text = "Mara, how cold is it?".into();
        marks_only(&scene, Turns::default());
        scene.branch[3].text = "How cold is it?".into();
        scene.branch[3].present = Present::Known(vec![Uuid::from_u128(2)]);
        marks_only(&scene, Turns::default());
    }

    #[test]
    fn asks_whether_the_user_has_gone_only_where_they_tell_something() {
        let mut scene = three();
        let gone = |scene: &Roleplay, stretch| {
            let question = ask(scene, stretch, None)?;
            let means = question.means.iter();
            let at = means
                .clone()
                .position(|one| matches!(one, Means::Gone(_)))?;
            Some((question.questions[at].options.len(), question))
        };
        assert!(gone(&scene, talking(1)).is_none());
        scene
            .branch
            .push(line(Speaker::User, "\"I walk to the mill every day.\""));
        assert!(gone(&scene, Stretch::default()).is_none());
        scene.branch[3].text = "\"Back soon.\" I walk to the mill.".into();
        assert!(gone(&scene, talking(1)).is_none());
        let (options, question) = gone(&scene, Stretch::default()).unwrap();
        assert_eq!(options, 3);
        let read = |sure: &str| {
            let answers = answers(&question, &[("Where is Sam", sure)]);
            read_the_director(&question, &answers).gone
        };
        assert_eq!(read(STILL_HERE.0), None);
        assert_eq!(read(GONE_TOGETHER.0), Some(Gone::Together));
        assert_eq!(read(GONE_ALONE.0), Some(Gone::Alone));
        assert!(!format!("{:?}", question.questions).contains("{user}"));

        // Alone there is nobody who could come along.
        scene.cast.clear();
        assert_eq!(gone(&scene, Stretch::default()).unwrap().0, 2);
    }

    #[test]
    fn a_talk_ends_only_with_the_replys_own_word() {
        let scene = three();
        let end = |said| {
            let question = ask(&scene, talking(3), said).unwrap();
            let answers = answers(&question, &[("Has the scene", "0.9")]);
            let said = read_the_director(&question, &answers).said.unwrap();
            next_turn(&scene, Turns::default(), talking(3), Some(&said))
        };
        assert!(matches!(end(None), NextTurn::Speak { .. }));
        assert_eq!(end(Some("nobody")), NextTurn::Stop(StopReason::Rest));
    }

    #[test]
    fn a_talk_that_has_just_begun_cannot_be_ended() {
        let question = ask(&three(), talking(1), Some("nobody")).unwrap();
        let read = read_the_director(
            &question,
            &answers(&question, &[("Who should", "Sam"), ("At the", "Wren")]),
        );
        assert_eq!(read.said, Some(Uuid::from_u128(3).to_string()));
        let asks_about = |what: &str| {
            question
                .questions
                .iter()
                .any(|q| q.ask.expose().contains(what))
        };
        assert!(!asks_about("Has the scene ended"));
    }

    #[test]
    fn nudges_only_now_and_then() {
        let scene = three();
        let nudge = |stretch: Stretch| {
            let question = ask(&scene, stretch, None).unwrap();
            let sure = [("What does", "raise the tension")];
            read_the_director(&question, &answers(&question, &sure)).nudge
        };
        assert_eq!(nudge(talking(3)), Some(Nudge::RaiseTension));
        let nudged = Stretch {
            nudged: Some(Nudge::SlowDown),
            ..talking(3)
        };
        assert_eq!(nudge(nudged), None);
        // Then it is brought to a close.
        assert_eq!(nudge(talking(27)), None);

        let question = ask(&scene, talking(3), None).unwrap();
        let none = read_the_director(
            &question,
            &answers(&question, &[("What does", "keep going")]),
        );
        assert_eq!(none.nudge, None);
    }

    #[test]
    fn marks_with_the_likeliest_reason() {
        let scene = three();
        let question = ask(&scene, Stretch::default(), None).unwrap();
        // After the user's own message, only this is asked.
        assert_eq!(question.questions.len(), MARKS.len());
        let mark = |sure: &[(&str, &str)]| {
            let direction = read_the_director(&question, &answers(&question, sure));
            assert_eq!(direction.said, None);
            direction.mark
        };
        let both = [("Does someone make", "0.7"), ("Is a secret", "0.8")];
        assert_eq!(mark(&both), Some(MemoryMark::SecretOut));
        assert_eq!(mark(&both[..1]), Some(MemoryMark::Promise));
        assert_eq!(mark(&[("Is a secret", "0.69")]), None);
    }

    #[test]
    fn asks_nothing_that_is_already_decided() {
        let director = SceneDirector {
            marks: false,
            ..SceneDirector::default()
        };
        let asks = |scene: &Roleplay, order, stretch| {
            let turns = Turns {
                order,
                ..Turns::default()
            };
            ask_the_director(scene, turns, stretch, None, &director).is_some()
        };
        let mut scene = three();
        assert!(asks(&scene, TurnOrder::Natural, talking(3)));
        assert!(!asks(&scene, TurnOrder::Manual, talking(3)));
        // The number is reached.
        assert!(!asks(&scene, TurnOrder::Natural, talking(30)));
        // Between them, only the order says who is next.
        assert!(!asks(&scene, TurnOrder::List, talking(2)));
        scene.chosen = Some(from(2));
        assert!(!asks(&scene, TurnOrder::Natural, talking(3)));
        scene.branch.clear();
        assert!(!asks(&scene, TurnOrder::Natural, talking(3)));
    }

    #[test]
    fn strange_answers_are_no_answers() {
        let scene = three();
        let question = ask(&scene, talking(3), None).unwrap();
        let count = question.questions.len();
        for strange in [
            Vec::new(),
            vec![None; count],
            vec![Some(Vec::new()); count],
            vec![Some(vec![0.9; 40]); count],
            vec![Some(vec![f32::NAN; 5]); count],
            vec![Some(vec![7.0]); count],
        ] {
            let read = read_the_director(&question, &strange);
            assert!(read == Direction::default());
        }
    }

    #[test]
    fn hears_only_of_the_scene() {
        let mut scene = three();
        scene.cast.push(member(4, "Absent"));
        scene.cast[3].place = crate::Presence::Away;
        scene.memories = vec!["MEMORY".into()];
        scene.branch[1].hidden = true;
        scene.branch.push(line(Speaker::User, "ASIDE"));
        scene.branch[3].out_of_character = Some(crate::OutOfCharacter {
            reader: crate::MessageReader::Everyone,
            standing: false,
        });
        let question = ask(&scene, talking(3), None).unwrap();
        let all = serde_json::to_string(&question).unwrap();
        for secret in [
            "SECRET",
            "ASIDE",
            "MEMORY",
            "Absent",
            "Then we wait",
            "Carries",
        ] {
            assert!(!all.contains(secret), "{secret}");
        }
        assert!(all.contains("BRIEF-Tom") && all.contains("The bridge is out"));
    }

    #[test]
    fn names_that_are_alike_stay_apart() {
        let mut scene = scene(&["Sam", "Nobody", "Narrator", "sam"]);
        scene.narrator.style = NarratorStyle::BesideCast {
            speaks: NarratorTurn::WhenNeeded,
        };
        scene.branch = vec![line(from(2), "Hello?")];
        let question = ask(&scene, talking(1), None).unwrap();
        let names: Vec<&str> = question.questions[0]
            .options
            .iter()
            .map(|option| option.name.expose().as_str())
            .collect();
        let expected = [
            "Narrator",
            "Sam",
            "Sam (2)",
            "Narrator (2)",
            "sam (3)",
            "nobody",
        ];
        assert_eq!(names, expected);
        // And the message is by the one who wrote it.
        assert!(
            question.questions[1]
                .ask
                .expose()
                .contains("who is Nobody (2) speaking")
        );
        assert!(question.state.contains(r#""speaker":"Nobody (2)""#));
    }

    #[test]
    fn a_narrator_who_writes_everyone_goes_on_whoever_is_next() {
        let mut scene = scene(&["Tom", "Mara"]);
        scene.narrator.style = NarratorStyle::VoicesEveryone;
        scene.branch = vec![line(Speaker::Narrator, "The door creaks.")];
        let question = ask(&scene, talking(4), None).unwrap();
        let read = |who| {
            let sure = [("Who should", who)];
            read_the_director(&question, &answers(&question, &sure)).said
        };
        assert_eq!(read("Mara").as_deref(), Some("narrator"));
        assert_eq!(read("Sam").as_deref(), Some("user"));
    }

    #[test]
    fn a_persona_who_stands_by_waits_for_the_user() {
        let mut scene = three();
        (scene.cast[2].persona, scene.cast[2].muted) = (true, true);
        scene.branch[2].text = "It will take long.".into();
        let stretch = Stretch {
            replies: 1,
            ..Stretch::default()
        };
        let question = ask(&scene, stretch, None).unwrap();
        let wren = [("Who should", "Wren"), ("At the", "Wren")];
        let said = read_the_director(&question, &answers(&question, &wren)).said;
        assert_eq!(
            next_turn(&scene, Turns::default(), stretch, said.as_deref()),
            NextTurn::Stop(StopReason::StandsBy(Uuid::from_u128(3)))
        );
    }

    #[test]
    fn stays_small_however_much_there_is() {
        let names: Vec<String> = (0..80)
            .map(|n| format!("Person{n} of the Long Name"))
            .collect();
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let mut scene = scene(&names);
        let long = "So it went on and on. ".repeat(2_000);
        scene.branch = (0..40).map(|n| line(from(n % 5 + 1), &long)).collect();
        scene
            .branch
            .push(line(from(9), &format!("{long} Person70, what now?")));
        let question = ask(&scene, talking(3), None).unwrap();
        let all = question.state.clone() + &serde_json::to_string(&question.questions).unwrap();
        assert!(estimate_tokens(&all) < 2_000, "{}", estimate_tokens(&all));
        assert!(question.state.contains("what now?"));
        // Whoever was asked is among those it can choose.
        assert!(
            question.questions[0]
                .options
                .iter()
                .any(|o| o.name.expose().starts_with("Person70"))
        );
    }
}
