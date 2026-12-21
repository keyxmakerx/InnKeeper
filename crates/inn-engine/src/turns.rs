//! Who speaks next, and who might walk in.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::lore::{LoreSource, mentions};
use crate::random::Random;
use crate::text::find_word;
use crate::work::Work;
use crate::{Line, Member, Roleplay, Speaker, Style};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum TurnOrder {
    /// Those named in the last message, then others by how talkative they are.
    Natural,
    /// Everyone, in the order of the cast.
    List,
    /// Everyone once for each message of the user's, in random order.
    Pooled,
    /// Nobody, until the user picks.
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Turns {
    pub order: TurnOrder,
    /// The most who speak before the user's next turn. A crowded stage would
    /// otherwise answer every message with dozens of replies.
    pub most: usize,
    /// Whether whoever spoke last may speak again straight away.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub repeat: bool,
}

/// Who speaks now, in order: the narrator who voices everyone, or members on
/// stage who are not muted.
pub fn next_speakers(scene: &Roleplay, turns: Turns) -> Vec<Speaker> {
    match scene.style {
        Style::Narrator => vec![Speaker::Narrator],
        Style::Cast => next_members(scene, turns)
            .into_iter()
            .map(Speaker::Character)
            .collect(),
    }
}

fn next_members(scene: &Roleplay, turns: Turns) -> Vec<Uuid> {
    let mut random = Random::new(scene.turn_seed);
    let last = scene.visible().next_back().map(|(_, line)| line);
    let last_speaker = match last.map(|line| line.from) {
        Some(Speaker::Character(id)) if !turns.repeat => Some(id),
        _ => None,
    };
    let ready: Vec<&Member> = scene
        .cast
        .iter()
        .filter(|member| member.on_stage() && !member.muted)
        .collect();
    let others: Vec<&Member> = ready
        .iter()
        .copied()
        .filter(|member| Some(member.id) != last_speaker)
        .collect();
    // Alone on stage, a character may always go on.
    let ready = if others.is_empty() { ready } else { others };

    let mut speakers: Vec<Uuid> = match turns.order {
        TurnOrder::Manual => return Vec::new(),
        TurnOrder::List => ready.iter().map(|member| member.id).collect(),
        TurnOrder::Pooled => {
            let spoken: Vec<Uuid> = scene
                .visible()
                .rev()
                .take_while(|(_, line)| line.from != Speaker::User)
                .filter_map(|(_, line)| match line.from {
                    Speaker::Character(id) => Some(id),
                    _ => None,
                })
                .collect();
            let mut pool: Vec<Uuid> = ready
                .iter()
                .map(|member| member.id)
                .filter(|id| !spoken.contains(id))
                .collect();
            random.shuffle(&mut pool);
            pool
        }
        TurnOrder::Natural => {
            let named = last.map_or_else(Vec::new, |line| named_in(line, &scene.cast));
            let mut speakers: Vec<Uuid> = named
                .into_iter()
                .filter(|id| ready.iter().any(|member| member.id == *id))
                .collect();
            let mut rest: Vec<&Member> = ready
                .iter()
                .copied()
                .filter(|member| !speakers.contains(&member.id))
                .collect();
            random.shuffle(&mut rest);
            speakers.extend(
                rest.iter()
                    .filter(|member| random.fraction() < member.card.talkativeness())
                    .map(|member| member.id),
            );
            speakers
        }
    };
    if speakers.is_empty() && !ready.is_empty() {
        speakers.push(ready[random.below(ready.len())].id);
    }
    speakers.truncate(turns.most.max(1));
    speakers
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
    let Some((_, line)) = scene.visible().next_back() else {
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
    const TOO_COMMON: [&str; 9] = [
        "the", "and", "for", "von", "van", "der", "del", "his", "her",
    ];
    let text = line.text.to_lowercase();
    let names: Vec<[String; 2]> = cast
        .iter()
        .map(|member| [&member.card.name, member.name()].map(|name| name.trim().to_lowercase()))
        .collect();
    let words = |names: &[String; 2]| -> Vec<String> {
        let mut words: Vec<String> = names
            .iter()
            .flat_map(|name| name.split_whitespace())
            .map(|word| word.trim_matches(|c: char| !c.is_alphanumeric()))
            .filter(|word| word.chars().count() > 2 && !TOO_COMMON.contains(word))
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

    fn turns(order: TurnOrder, most: usize) -> Turns {
        Turns {
            order,
            most,
            repeat: false,
        }
    }

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    #[test]
    fn named_characters_answer_first_in_the_order_named() {
        let mut scene = scene(&["Ilse Marrow", "Teodor", "Captain Osric", "Captain Wren"]);
        for member in &mut scene.cast {
            member
                .card
                .extensions
                .insert("talkativeness".into(), 0.into());
        }
        scene.branch = vec![line(
            Speaker::User,
            "Teodor, ask Ilse. Mindful of the catilse, captain!",
        )];
        assert_eq!(
            next_members(&scene, turns(TurnOrder::Natural, 9)),
            [id(2), id(1)]
        );
        // Nobody named and nobody talkative: one is picked, and always the same.
        scene.branch = vec![line(Speaker::User, "Hello?")];
        let one = next_members(&scene, turns(TurnOrder::Natural, 9));
        assert_eq!(one.len(), 1);
        assert_eq!(one, next_members(&scene, turns(TurnOrder::Natural, 9)));
    }

    #[test]
    fn only_members_on_stage_who_are_not_muted_speak() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric"]);
        scene.cast[0].place = Presence::Away;
        scene.cast[1].muted = true;
        scene.branch = vec![line(Speaker::User, "Ilse? Teodor?")];
        for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Pooled] {
            assert_eq!(next_members(&scene, turns(order, 9)), [id(3)]);
        }
        assert!(next_members(&scene, turns(TurnOrder::Manual, 9)).is_empty());
        scene.cast[2].place = Presence::Away;
        assert!(next_members(&scene, turns(TurnOrder::List, 9)).is_empty());
    }

    #[test]
    fn nobody_answers_themselves_unless_alone_or_allowed() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        scene.branch = vec![line(Speaker::Character(id(1)), "Ilse is my name.")];
        let list = turns(TurnOrder::List, 9);
        assert_eq!(next_members(&scene, list), [id(2)]);
        assert_eq!(
            next_members(
                &scene,
                Turns {
                    repeat: true,
                    ..list
                }
            ),
            [id(1), id(2)]
        );
        scene.cast.pop();
        assert_eq!(next_members(&scene, list), [id(1)]);
    }

    #[test]
    fn a_narrator_who_voices_everyone_always_speaks() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let list = turns(TurnOrder::List, 1);
        assert_eq!(next_speakers(&scene, list), [Speaker::Character(id(1))]);
        scene.style = Style::Narrator;
        assert_eq!(next_speakers(&scene, list), [Speaker::Narrator]);
    }

    #[test]
    fn pooled_gives_each_one_reply_per_user_message() {
        let mut scene = scene(&["Ilse", "Teodor", "Osric"]);
        scene.branch = vec![
            line(Speaker::Character(id(3)), "Earlier."),
            line(Speaker::User, "Hello."),
            line(Speaker::Character(id(1)), "Hi."),
        ];
        let mut left = next_members(&scene, turns(TurnOrder::Pooled, 9));
        left.sort();
        assert_eq!(left, [id(2), id(3)]);
    }

    #[test]
    fn a_crowd_does_not_all_answer() {
        let names: Vec<String> = (0..150).map(|n| format!("Townsperson{n}")).collect();
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let mut scene = scene(&names);
        scene.branch = vec![line(Speaker::User, "Good evening, Townsperson140!")];
        let speakers = next_members(&scene, turns(TurnOrder::Natural, 3));
        assert_eq!(speakers.len(), 3);
        assert_eq!(speakers[0], id(141));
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
