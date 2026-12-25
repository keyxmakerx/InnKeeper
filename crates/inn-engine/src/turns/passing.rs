//! What the user does that nobody needs to play out: a journey, chores, waiting, sleep.
//!
//! Decided here and not by the model. A small one that was told to pass over whatever is
//! dull passed over nothing, and one that was told to do it now did it in a tender or
//! dangerous moment too. So this leans to staying: a stretch that is missed costs one more
//! message, and a moment that is lost was what they came for. It knows English only.

use super::{QUOTES, SPEAKS, last_question, name_words, quotes_what_they_say, with_somebody};
use crate::text::find_word;
use crate::{Line, Member, Roleplay, Speaker};

/// Each of these, followed by one of `WHERE`, is a way of some length.
const TRAVEL: [&str; 14] = [
    "ride",
    "rode",
    "drive",
    "drove",
    "sail",
    "sailed",
    "march",
    "marched",
    "hike",
    "hiked",
    "travel",
    "travelled",
    "traveled",
    "journey",
];
const WHERE: [&str; 12] = [
    "for", "to", "home", "back", "on", "onward", "down", "along", "through", "towards", "north",
    "south",
];
/// "I walk to the window" is none.
const GOING: [&str; 31] = [
    "set out",
    "set off",
    "sets out",
    "sets off",
    "head for",
    "headed for",
    "head home",
    "headed home",
    "head back",
    "headed back",
    "walk home",
    "walked home",
    "walk back",
    "walked back",
    "walk on",
    "walked on",
    "walk all the way",
    "keep walking",
    "keep riding",
    "follow the road",
    "followed the road",
    "take the road",
    "took the road",
    "make the journey",
    "take the train",
    "took the train",
    "catch the train",
    "take the bus",
    "took the bus",
    "fly to",
    "flew to",
];
/// Only of the user alone: "we go to bed" can be the opposite of dull.
const SLEEP: [&str; 9] = [
    "to sleep",
    "fall asleep",
    "fell asleep",
    "go to bed",
    "went to bed",
    "turn in for the night",
    "turned in for the night",
    "call it a night",
    "called it a night",
];
const CHORES: [&str; 40] = [
    "clean",
    "cleaned",
    "cleaning",
    "wash",
    "washed",
    "washing",
    "scrub",
    "scrubbed",
    "scrubbing",
    "sweep",
    "swept",
    "sweeping",
    "tidy",
    "tidied",
    "tidying",
    "dishes",
    "laundry",
    "muck out",
    "mucked out",
    "chop wood",
    "chopped wood",
    "split wood",
    "clear the table",
    "cleared the table",
    "dry the plates",
    "dry the last plate",
    "pack my things",
    "packed my things",
    "pack our things",
    "pack my bags",
    "packed my bags",
    "unpack",
    "unpacked",
    "do the chores",
    "wait for the",
    "waited for the",
    "wait until",
    "waited until",
    "pass the time",
    "kill time",
];
/// Somebody is on their guard, or lingers.
const ALERT: [&str; 17] = [
    "watch",
    "watching",
    "eye",
    "eyes",
    "listen",
    "listening",
    "look",
    "looking",
    "slowly",
    "quietly",
    "careful",
    "carefully",
    "sneak",
    "hide",
    "hiding",
    "follow them",
    "alone with",
];
/// In one of the last messages, these mean a tender or a dangerous scene.
const CLOSE: [&str; 53] = [
    "kiss",
    "kisses",
    "kissed",
    "kissing",
    "embrace",
    "embraces",
    "caress",
    "caresses",
    "moan",
    "moans",
    "naked",
    "undress",
    "undresses",
    "skin",
    "touch",
    "touches",
    "hips",
    "breasts",
    "thrust",
    "thrusts",
    "straddle",
    "straddles",
    "make love",
    "lips",
    "thigh",
    "thighs",
    "in love",
    "love you",
    "cry",
    "cries",
    "crying",
    "tears",
    "sob",
    "sobs",
    "blood",
    "bleeding",
    "wound",
    "wounded",
    "knife",
    "blade",
    "gun",
    "shot",
    "scream",
    "screams",
    "attack",
    "attacks",
    "danger",
    "chase",
    "chasing",
    "hunted",
    "run!",
    "dead",
    "dying",
];
/// How many messages before the user's are looked at for them.
const LATELY: usize = 4;

fn holds(text: &str, words: &[&str]) -> bool {
    words.iter().any(|word| find_word(text, word).is_some())
}

/// Whether the newest message is the user's and does only what passes by itself, so that
/// the next reply goes on at the end of it. Whoever speaks, asks or turns to somebody
/// stays where they are.
pub(crate) fn it_passes(scene: &Roleplay) -> bool {
    // Others may want to play what is dull to one.
    if !scene.skip_dull || scene.named_players().next().is_some() || scene.event_waits {
        return false;
    }
    let mut story = scene.story().rev().map(|(_, line)| line);
    let Some(message) = story.next().filter(|line| line.from == Speaker::User) else {
        return false;
    };
    let small = message.text.trim().to_lowercase();
    if small.contains(SPEAKS) || !(small.starts_with('*') || quotes_what_they_say(scene)) {
        return false;
    }
    let text = without_company(&small, &scene.cast);
    let alone = find_word(&text, "i").is_some() || text.starts_with('*');
    let ours = alone || find_word(&text, "we").is_some();
    if !ours || with_somebody(&text, &scene.cast) || holds(&text, &ALERT) {
        return false;
    }
    let before: Vec<&Line> = story.take(LATELY).collect();
    if is_close(scene) {
        return false;
    }
    // Whoever goes away or to sleep leaves the talk.
    if is_a_way(&text) || goes_to_a_name(&message.text) || (alone && holds(&text, &SLEEP)) {
        return true;
    }
    // Over the dishes people talk. Whoever has just said something gets a chance to, until
    // the user has answered with nothing once.
    let others = before.iter().find(|line| line.from != Speaker::User);
    let talking = others.is_some_and(|line| {
        line.from != Speaker::Narrator && line.text.contains(QUOTES)
            || last_question(&line.text).is_some()
    });
    let own = before.iter().find(|line| line.from == Speaker::User);
    let was_quiet = own.is_some_and(|line| !line.text.contains(SPEAKS));
    (was_quiet || !talking) && holds(&text, &CHORES)
}

/// Whether the scene is tender or dangerous now, as far as the words tell.
pub(crate) fn is_close(scene: &Roleplay) -> bool {
    let lately = scene.story().rev().map(|(_, line)| line).take(LATELY + 1);
    lately
        .into_iter()
        .any(|line| holds(&line.text.to_lowercase(), &CLOSE))
}

fn is_a_way(text: &str) -> bool {
    // Plates, and no journey.
    let text = &text.replace("set out the ", "");
    let far = |verb: &&str| {
        let mut links = WHERE.iter();
        links.any(|link| find_word(text, &format!("{verb} {link}")).is_some())
    };
    holds(text, &GOING) || TRAVEL.iter().any(far)
}

/// As in "I go to Greywether Pass", which "Go there" on the map writes. "I go to the
/// window" is no journey, so the place has to begin with a capital letter.
fn goes_to_a_name(text: &str) -> bool {
    ["go to ", "went to ", "walk to ", "walked to "]
        .iter()
        .any(|way| {
            text.match_indices(way).any(|(at, _)| {
                let place = &text[at + way.len()..];
                let place = place.strip_prefix("the ").unwrap_or(place);
                place.starts_with(char::is_uppercase)
            })
        })
}

/// Without those who only come along, as in "Tam and I set out" and "I ride home with Tam".
fn without_company(text: &str, cast: &[Member]) -> String {
    let mut text = text.to_owned();
    for name in cast.iter().flat_map(|member| name_words(member.name())) {
        let name = name.to_lowercase();
        for company in [format!("with {name}"), format!("{name} and i")] {
            while let Some(at) = find_word(&text, &company) {
                let own = if company.starts_with("with ") {
                    ""
                } else {
                    "i"
                };
                text.replace_range(at..at + company.len(), own);
            }
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use inn_protocol::{NarratorStyle, NarratorTurn, TurnOrder, Turns};

    use super::*;
    use crate::testing::{line, scene};
    use crate::{NextTurn, Stretch, next_turn};

    /// Ilse has just said something, after the user.
    fn after(said: &str, does: &str) -> Roleplay {
        let mut scene = scene(&["Ilse Marr", "Teodor"]);
        scene.skip_dull = true;
        scene.narrator.style = NarratorStyle::BesideCast {
            speaks: NarratorTurn::WhenNeeded,
        };
        scene.branch = vec![
            line(Speaker::User, "\"Evening.\""),
            line(Speaker::Character(scene.cast[0].id), said),
            line(Speaker::User, does),
        ];
        scene
    }

    fn passes(said: &str, does: &str) -> bool {
        it_passes(&after(said, does))
    }

    #[test]
    fn a_journey_and_a_night_pass_and_the_narrator_tells_of_it() {
        for does in [
            "I shoulder my pack and we set out for Harrow.",
            "Teodor and I set off at dawn.",
            "I ride home with Ilse.",
            "I take the train to Leeds.",
            "We walk on.",
            "I go to Greywether Pass.",
            "We walk to the Lantern Inn.",
            "*heads for the door* I travel to Vell.",
            "I go upstairs and lie down to sleep.",
        ] {
            let scene = after("\"Safe travels.\"", does);
            assert!(it_passes(&scene), "{does}");
            let turns = Turns {
                order: TurnOrder::Natural,
                most: 3,
                repeat: false,
            };
            let next = next_turn(&scene, turns, Stretch::default(), None);
            let narrator = |next| matches!(next, NextTurn::Speak { speaker, .. } if speaker == Speaker::Narrator);
            assert!(narrator(next), "{does}");
        }
    }

    #[test]
    fn whoever_wants_to_talk_or_do_something_there_stays() {
        for does in [
            "\"So who taught you?\" I set out beside Teodor.",
            "We set out for Harrow. \"Nice weather.\"",
            "I ask Ilse about her brother while we walk home.",
            "I walk on beside him and wait until he talks.",
            "I ride on through the pass and keep an eye on the ridge.",
            "We set out slowly and listen for riders.",
            "I walk to the window.",
            "I go to the common room.",
            "I go to Ilse.",
            "I open the door at the top of the stairs.",
            "We go to bed.",
            "I set out the plates.",
            "Shall we set out?",
        ] {
            assert!(!passes("\"Safe travels.\"", does), "{does}");
        }
    }

    #[test]
    fn nothing_tender_or_dangerous_is_passed_over() {
        for said in [
            "Ilse kisses you.",
            "\"I'm in love with you,\" says Ilse.",
            "Blood runs down the blade.",
            "Ilse is crying.",
        ] {
            for does in ["I set out for Harrow.", "I go to bed.", "I wash the plate."] {
                assert!(!passes(said, does), "{said} {does}");
            }
        }
        assert!(!passes("Ilse nods.", "I wash the blood off and ride home."));
    }

    #[test]
    fn over_the_dishes_somebody_gets_a_chance_to_talk_first() {
        let does = "I start on the dishes.";
        assert!(passes("Ilse sits down by the fire.", does));
        assert!(!passes("\"I leave tomorrow,\" says Ilse.", does));
        assert!(!passes("So what now?", does));
        let mut scene = after("\"Long day.\"", "I dry the plates.");
        scene.branch[0].text = "I start on the dishes.".into();
        scene.branch.insert(0, line(Speaker::User, "\"Evening.\""));
        assert!(it_passes(&scene), "nobody took it up");
    }

    #[test]
    fn it_needs_to_know_what_is_said_aloud() {
        let mut scene = after("Ilse nods.", "I set out for Harrow.");
        assert!(it_passes(&scene));
        scene.branch[0].text = "Evening.".into();
        assert!(!it_passes(&scene), "it could be said");
        scene.branch[2].text = "*I set out for Harrow.*".into();
        assert!(it_passes(&scene));
        scene.branch.pop();
        assert!(!it_passes(&scene), "somebody else spoke last");
        scene.branch.push(line(Speaker::User, "*I set out.*"));
        scene.cast[1].player = true;
        assert!(!it_passes(&scene), "others may want to play it");
    }
}
