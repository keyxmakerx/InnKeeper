//! Who speaks next, and who might walk in.

use std::collections::{HashMap, HashSet};

use inn_protocol::{STORY_LIMITS, TurnOrder, Turns};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::lore::{LoreSource, mentions};
use crate::random::Random;
use crate::text::find_word;
use crate::work::Work;
use crate::{Line, Member, Roleplay, Speaker, Style};

/// The most replies in one go that "Let them talk" can ask for.
const LONGEST_TALK: u32 = 30;
/// How many earlier replies a new one is compared with.
const COMPARED: usize = 3;

/// The replies since the user last wrote, or since they said "Let them talk".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Stretch {
    /// How many there are so far.
    pub replies: u32,
    /// The number the user asked for with "Let them talk", up to 30. None after
    /// a message of the user's, where `Turns.most` counts.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub talk: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum NextTurn {
    Speak {
        speaker: Speaker,
        /// Whether another reply may follow this one. Goes into the roleplay's
        /// `more_to_come`.
        more: bool,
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
    /// The model said that the scene has come to rest.
    Rest,
    /// The last reply says almost the same as one just before it.
    Repeats,
    /// Everyone who should answer has.
    Everyone,
    /// Nobody on stage can speak, or the user picks every speaker.
    NoSpeaker,
}

/// Who speaks now, or why nobody does. Call it again after every reply, with
/// what [`crate::ReplyReader`] found at its end.
pub fn next_turn(scene: &Roleplay, turns: Turns, stretch: Stretch, said: Option<&str>) -> NextTurn {
    let most = match stretch.talk {
        Some(most) => most.clamp(1, LONGEST_TALK),
        None => turns.most.clamp(1, STORY_LIMITS.turns),
    };
    let speak = |speaker| NextTurn::Speak {
        speaker,
        more: stretch.replies + 1 < most,
    };
    if turns.order == TurnOrder::Manual {
        return NextTurn::Stop(StopReason::NoSpeaker);
    }
    let choice = Choice::new(scene, turns, stretch);
    if choice.ready.is_empty() && scene.style == Style::Cast {
        return NextTurn::Stop(StopReason::NoSpeaker);
    }

    let mut called = None;
    if stretch.replies > 0 {
        if stretch.replies >= most {
            return NextTurn::Stop(StopReason::Number);
        }
        if repeats(scene) {
            return NextTurn::Stop(StopReason::Repeats);
        }
        match said.and_then(|name| choice.understand(name)) {
            Some(Said::User) => return NextTurn::Stop(StopReason::User),
            Some(Said::Nobody) => return NextTurn::Stop(StopReason::Rest),
            Some(Said::Next(speaker)) => called = Some(speaker),
            None if asks_the_user(scene) => return NextTurn::Stop(StopReason::User),
            None => {}
        }
    }
    match called.or_else(|| choice.usual()) {
        Some(speaker) => speak(speaker),
        None => NextTurn::Stop(StopReason::Everyone),
    }
}

enum Said {
    User,
    Nobody,
    Next(Speaker),
}

struct Choice<'a> {
    scene: &'a Roleplay,
    turns: Turns,
    stretch: Stretch,
    /// Members on stage who are not muted.
    ready: Vec<&'a Member>,
    last_speaker: Option<Uuid>,
    /// Who spoke in this stretch, the newest first.
    spoken: Vec<Uuid>,
}

impl<'a> Choice<'a> {
    fn new(scene: &'a Roleplay, turns: Turns, stretch: Stretch) -> Self {
        let character = |line: &Line| match line.from {
            Speaker::Character(id) => Some(id),
            _ => None,
        };
        Self {
            scene,
            turns,
            stretch,
            ready: scene
                .cast
                .iter()
                .filter(|member| member.on_stage() && !member.muted)
                .collect(),
            last_speaker: scene
                .story()
                .next_back()
                .and_then(|(_, line)| character(line)),
            spoken: scene
                .story()
                .rev()
                .take(stretch.replies as usize)
                .filter_map(|(_, line)| character(line))
                .collect(),
        }
    }

    /// Those who may speak now. Nobody answers themselves, unless that is
    /// allowed or the user lets someone talk who is alone.
    fn may_speak(&self) -> Vec<&'a Member> {
        let others: Vec<&Member> = self
            .ready
            .iter()
            .copied()
            .filter(|member| self.turns.repeat || Some(member.id) != self.last_speaker)
            .collect();
        let alone = others.is_empty() && (self.stretch.replies == 0 || self.stretch.talk.is_some());
        if alone { self.ready.clone() } else { others }
    }

    /// What the model's own line means. None if it names nobody who can speak.
    fn understand(&self, name: &str) -> Option<Said> {
        let name = name.trim().to_lowercase();
        let is = |other: &str| name == other.trim().to_lowercase();
        if name == "user" || is(&self.scene.persona.name) {
            return Some(Said::User);
        }
        if name == "nobody" {
            return Some(Said::Nobody);
        }
        if self.scene.style == Style::Narrator {
            return (name == "narrator").then_some(Said::Next(Speaker::Narrator));
        }
        let mut named = self
            .may_speak()
            .into_iter()
            .filter(|member| is(member.name()) || is(&member.card.name));
        match (named.next(), named.next()) {
            (Some(member), None) => Some(Said::Next(Speaker::Character(member.id))),
            _ => None,
        }
    }

    /// The next one by the order the user set. None if everyone who should
    /// answer has.
    fn usual(&self) -> Option<Speaker> {
        if self.scene.style == Style::Narrator {
            // One reply to each message, unless the narrator says it goes on.
            let goes_on = self.stretch.replies == 0 || self.stretch.talk.is_some();
            return goes_on.then_some(Speaker::Narrator);
        }
        let may_speak = self.may_speak();
        let mut random = Random::new(self.scene.turn_seed);
        let member = match self.turns.order {
            TurnOrder::Manual => None,
            TurnOrder::Natural => self
                .called_for(&may_speak)
                .or_else(|| by_talkativeness(&may_speak, &mut random)),
            TurnOrder::List | TurnOrder::Pooled => {
                let times = |member: &Member| {
                    let spoken = self.spoken.iter();
                    spoken.filter(|id| **id == member.id).count()
                };
                // A new round begins only while the user lets them talk.
                let round = self.ready.iter().map(|member| times(member)).min()?;
                if round > 0 && self.stretch.talk.is_none() {
                    return None;
                }
                let fewest = may_speak.iter().map(|member| times(member)).min()?;
                let left: Vec<&Member> = may_speak
                    .into_iter()
                    .filter(|member| times(member) == fewest)
                    .collect();
                match self.turns.order {
                    TurnOrder::List => left.first().copied(),
                    _ => Some(left[random.below(left.len())]),
                }
            }
        }?;
        Some(Speaker::Character(member.id))
    }

    /// The first one named who has not spoken since. Looks at the replies of
    /// this stretch and at the message that they answer.
    fn called_for(&self, may_speak: &[&'a Member]) -> Option<&'a Member> {
        let mut since: Vec<Uuid> = Vec::new();
        let lines = self.stretch.replies as usize + 1;
        for (_, line) in self.scene.story().rev().take(lines) {
            let named = named_in(line, &self.scene.cast)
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
}

fn by_talkativeness<'a>(members: &[&'a Member], random: &mut Random) -> Option<&'a Member> {
    let total: f64 = members.iter().map(|m| m.card.talkativeness()).sum();
    let mut left = random.fraction() * total;
    let drawn = members.iter().find(|member| {
        left -= member.card.talkativeness();
        left < 0.0
    });
    match drawn {
        Some(member) => Some(member),
        None if members.is_empty() => None,
        None => Some(members[random.below(members.len())]),
    }
}

/// Whether the last paragraph names the persona and closes with a question.
fn asks_the_user(scene: &Roleplay) -> bool {
    let Some((_, line)) = scene.story().next_back() else {
        return false;
    };
    let text = line.text.trim().to_lowercase();
    let last = text.lines().next_back().unwrap_or_default();
    let closes = last
        .trim_end_matches(|c: char| !c.is_alphanumeric() && !"?\u{ff1f}\u{61f}".contains(c))
        .ends_with(['?', '\u{ff1f}', '\u{61f}']);
    let name = scene.persona.name.trim().to_lowercase();
    closes
        && std::iter::once(name.as_str())
            .chain(name_words(&name))
            .any(|name| find_word(last, name).is_some())
}

/// Whether the newest reply says almost the same as one just before it.
fn repeats(scene: &Roleplay) -> bool {
    let mut replies = scene
        .story()
        .rev()
        .filter(|(_, line)| line.from != Speaker::User)
        .map(|(_, line)| pieces(&line.text));
    let Some(newest) = replies.next() else {
        return false;
    };
    // "Yes." twice is a conversation.
    const TOO_SHORT: usize = 12;
    newest.len() >= TOO_SHORT
        && replies.take(COMPARED).any(|earlier| {
            let shared = newest.intersection(&earlier).count();
            shared * 2 * 100 >= (newest.len() + earlier.len()) * 85
        })
}

/// Every three letters in a row, which works in scripts without spaces too.
fn pieces(text: &str) -> HashSet<[char; 3]> {
    let letters: Vec<char> = text
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    letters.windows(3).map(|w| [w[0], w[1], w[2]]).collect()
}

/// Words of a name that can stand for all of it.
fn name_words(name: &str) -> impl Iterator<Item = &str> {
    const TOO_COMMON: [&str; 9] = [
        "the", "and", "for", "von", "van", "der", "del", "his", "her",
    ];
    name.split_whitespace()
        .map(|word| word.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|word| word.chars().count() > 2 && !TOO_COMMON.contains(word))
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
    Named,
    /// A key in the character's own lorebook came up.
    Lore,
}

/// Members off stage whom the last message calls for, those named first. Lore
/// keys are often everyday words, so that reason suits an offer better than an
/// automatic entrance.
pub fn arrivals(scene: &Roleplay) -> Vec<Arrival> {
    let Some((_, line)) = scene.story().next_back() else {
        return Vec::new();
    };
    let named = named_in(line, &scene.cast);
    let away = |id: &Uuid| {
        scene
            .cast
            .iter()
            .any(|member| member.id == *id && !member.on_stage())
    };
    let work = Work::new();
    let by_lore = scene
        .cast
        .iter()
        .filter(|member| !member.on_stage() && !named.contains(&member.id))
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
            reason: ArrivalReason::Named,
        })
        .chain(by_lore)
        .collect()
}

/// Members named in a message, in the order they are named.
///
/// A full name or nickname always counts. One word of a longer name counts if
/// nobody else in the cast shares it, so "Captain" alone calls no one when
/// there are two captains.
pub(crate) fn named_in(line: &Line, cast: &[Member]) -> Vec<Uuid> {
    let text = line.text.to_lowercase();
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
    found.sort_by_key(|(at, _)| *at);
    found.into_iter().map(|(_, id)| id).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Presence;
    use crate::testing::{line, member, scene};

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
        };
        next_turn(&scene, turns(TurnOrder::List, 9), stretch, said)
    }

    fn speaks(n: u128) -> NextTurn {
        NextTurn::Speak {
            speaker: Speaker::Character(id(n)),
            more: true,
        }
    }

    #[test]
    fn named_characters_answer_first_in_the_order_named() {
        let mut scene = scene(&["Ilse Marrow", "Teodor", "Captain Osric", "Captain Wren"]);
        let text = "Teodor, ask Ilse. Mindful of the catilse, captain!";
        scene.branch = vec![line(Speaker::User, text)];
        let (spoken, reason) = run(&scene, turns(TurnOrder::Natural, 3), None);
        assert_eq!((&spoken[..2], reason), (&[2, 1][..], StopReason::Number));
        assert_eq!(spoken.len(), 3);
        assert_eq!(run(&scene, turns(TurnOrder::Natural, 3), None).0, spoken);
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
        let talk = run(&scene, list, Some(7));
        assert_eq!(talk, (vec![1, 2, 3, 1, 2, 3, 1], StopReason::Number));
    }

    #[test]
    fn nobody_answers_themselves_unless_alone_or_allowed() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.branch = vec![line(Speaker::Character(id(1)), "Ilse is my name.")];
        let list = turns(TurnOrder::List, 9);
        assert_eq!(run(&scene, list, Some(3)).0, [2, 1, 2]);
        let repeat = Turns {
            repeat: true,
            ..list
        };
        assert_eq!(run(&scene, repeat, Some(3)).0, [1, 2, 1]);
        scene.cast.pop();
        assert_eq!(run(&scene, list, Some(3)).0, [1, 1, 1]);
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
            (3, Some(u32::MAX), 30),
        ] {
            assert_eq!(run(&scene, natural(most), talk).0.len(), length);
        }
        // Not even when the model names somebody.
        let stretch = Stretch {
            replies: 3,
            talk: None,
        };
        let next = next_turn(&scene, natural(3), stretch, Some("Teodor"));
        assert_eq!(next, NextTurn::Stop(StopReason::Number));
        let last = Stretch {
            replies: 2,
            talk: None,
        };
        let next = next_turn(&scene, natural(3), last, Some("Teodor"));
        assert!(matches!(next, NextTurn::Speak { more: false, .. }));
    }

    #[test]
    fn a_narrator_who_voices_everyone_says_when_to_go_on() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.style = Style::Narrator;
        let list = turns(TurnOrder::List, 3);
        assert_eq!(run(&scene, list, None).0, [0]);
        assert_eq!(run(&scene, list, Some(4)).0, [0; 4]);
        let go_on = NextTurn::Speak {
            speaker: Speaker::Narrator,
            more: true,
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
            assert_eq!(after(&scene, "Hm.", Some(said)), speaks(2), "{said}");
        }
        scene.cast[2].card.name = "Teodor".into();
        assert_eq!(after(&scene, "Hm.", Some("Teodor")), speaks(2));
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
        ] {
            assert_eq!(after(&scene, reply, None), stop, "{reply}");
        }
        for reply in [
            "\"Coming, Sam?\"\n\nShe leaves.",
            "\"Coming, Teodor?\"",
            "Sam nods.",
            "The same?",
        ] {
            assert_eq!(after(&scene, reply, None), speaks(2), "{reply}");
        }
        // The model knows better.
        assert_eq!(after(&scene, "\"Sam?\"", Some("Teodor")), speaks(2));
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
        let speakers = run(&scene, turns(TurnOrder::Natural, 3), None).0;
        assert_eq!((speakers.len(), speakers[0]), (3, 141));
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
}
