//! What the user does that nobody needs to play out: a journey, chores, waiting, sleep.
//!
//! Decided here and not by the model. A small one that was told to pass over whatever is
//! dull passed over nothing, and one that was told to do it now did it in a tender or
//! dangerous moment too. So this leans to staying: a stretch that is missed costs one more
//! message, and a moment that is lost was what they came for. It knows English only.

use super::{QUOTES, SPEAKS, last_question, name_words, quotes_what_they_say, with_somebody};
use crate::talk::is_close;
use crate::text::find_word;
use crate::{Line, Member, Roleplay, Speaker};

/// Each of these, followed by one of `WHERE`, is a way of some length.
const TRAVEL: [&str; 12] = [
    "ride",
    "rode",
    "drive",
    "drove",
    "sail",
    "sailed",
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
const GOING: [&str; 13] = [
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
];
/// What follows when somebody goes, and not when they set out plates or set off an
/// alarm.
const SETTING_OUT: [&str; 4] = ["set out", "set off", "sets out", "sets off"];
const AFTER_SETTING_OUT: [&str; 21] = [
    "for", "to", "at", "on", "with", "early", "before", "after", "through", "along", "across",
    "toward", "towards", "into", "in", "from", "north", "south", "east", "west", "together",
];
/// These can also be a few steps. So they count only on the way home, to a name, or to
/// one of `FAR`.
const PERHAPS_FAR: [&str; 23] = [
    "head for",
    "heads for",
    "headed for",
    "head to",
    "heads to",
    "headed to",
    "head back to",
    "headed back to",
    "head back for",
    "walk back to",
    "walked back to",
    "go back to",
    "went back to",
    "fly to",
    "flew to",
    "fly back to",
    "flew back to",
    "march for",
    "marched for",
    "march to",
    "marched to",
    "march back to",
    "marched back to",
];
const HOME: [&str; 12] = [
    "head home",
    "heads home",
    "headed home",
    "head back home",
    "headed back home",
    "walk home",
    "walked home",
    "march home",
    "fly home",
    "flew home",
    "go home",
    "went home",
];
const FAR: [&str; 40] = [
    "inn",
    "town",
    "village",
    "city",
    "capital",
    "castle",
    "fortress",
    "palace",
    "temple",
    "monastery",
    "camp",
    "farm",
    "cabin",
    "cottage",
    "station",
    "airport",
    "harbour",
    "harbor",
    "port",
    "docks",
    "ship",
    "market",
    "mill",
    "mine",
    "border",
    "coast",
    "shore",
    "beach",
    "island",
    "river",
    "lake",
    "sea",
    "forest",
    "woods",
    "mountains",
    "hills",
    "valley",
    "pass",
    "desert",
    "hotel",
];
/// A way that leads to one of these is a few steps, whatever the verb says.
const INDOORS: [&str; 43] = [
    "door",
    "doors",
    "doorway",
    "window",
    "windows",
    "table",
    "tables",
    "bar",
    "counter",
    "stairs",
    "staircase",
    "steps",
    "bed",
    "bedroom",
    "bathroom",
    "room",
    "rooms",
    "kitchen",
    "hall",
    "hallway",
    "corridor",
    "exit",
    "entrance",
    "chair",
    "bench",
    "couch",
    "sofa",
    "desk",
    "shelf",
    "fire",
    "fireplace",
    "hearth",
    "cellar",
    "basement",
    "attic",
    "balcony",
    "porch",
    "corner",
    "stage",
    "inside",
    "outside",
    "upstairs",
    "downstairs",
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
/// How "I sleep" goes on when it is about the time that passes.
const SLEEPS_ON: [&str; 13] = [
    "until",
    "till",
    "through the night",
    "through the day",
    "through to",
    "the night",
    "all night",
    "the whole night",
    "for",
    "soundly",
    "deeply",
    "late",
    "like a log",
];
/// Whoever writes this wants the night played out, or isn't asleep at all.
const RESTLESS: [&str; 24] = [
    "pretend",
    "pretended",
    "pretending",
    "try",
    "tried",
    "trying",
    "can't",
    "cannot",
    "couldn't",
    "don't",
    "didn't",
    "won't",
    "not",
    "never",
    "unable",
    "badly",
    "poorly",
    "restlessly",
    "fitfully",
    "nightmare",
    "nightmares",
    "dream",
    "dreams",
    "while",
];
/// To sleep beside somebody can be the opposite of dull.
const TOGETHER: [&str; 8] = [
    "with", "beside", "next to", "together", "we", "us", "our", "their",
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
const ALERT: [&str; 27] = [
    "guard",
    "guards",
    "footsteps",
    "tiptoe",
    "drawn",
    "creep",
    "crept",
    "silently",
    "warily",
    "weapon",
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
/// Whoever washes these is soon done, and may be watched.
const NO_CHORE: [&str; 15] = [
    "hand", "hands", "face", "hair", "teeth", "mouth", "neck", "arms", "feet", "body", "myself",
    "glasses", "cut", "cheek", "fingers",
];
/// How many messages before the user's say whether somebody was talking.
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
    let is_on_their_own = alone && text == small;
    if is_a_way(&text) || goes_to_a_name(&message.text) || (is_on_their_own && goes_to_sleep(&text))
    {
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
    (was_quiet || !talking) && is_a_chore(&text)
}

/// What stands between two of these is looked at by itself, so that "I leave by the door
/// and ride home" is a journey.
fn clauses(text: &str) -> impl Iterator<Item = &str> {
    text.split(['.', ',', ';', '!', '*', '\n', '\u{2026}', '\u{2014}'])
        .flat_map(|part| part.split(" and "))
        .flat_map(|part| part.split(" then "))
        .map(str::trim)
}

fn is_a_way(text: &str) -> bool {
    clauses(text).any(|clause| {
        let far = |verb: &&str| {
            let mut links = WHERE.iter();
            links.any(|link| find_word(clause, &format!("{verb} {link}")).is_some())
        };
        let sets_out = SETTING_OUT.iter().any(|way| {
            find_word(clause, way).is_some_and(|at| {
                let next = clause[at + way.len()..].split_whitespace().next();
                next.is_none_or(|word| AFTER_SETTING_OUT.contains(&word))
            })
        });
        let perhaps = PERHAPS_FAR.iter().any(|way| {
            find_word(clause, way).is_some_and(|at| holds(&clause[at + way.len()..], &FAR))
        });
        let walks_on = ["walk on", "walked on", "march on", "marched on"]
            .iter()
            .any(|way| clause.ends_with(way));
        !holds(clause, &INDOORS)
            && (sets_out
                || perhaps
                || walks_on
                || holds(clause, &HOME)
                || holds(clause, &GOING)
                || TRAVEL.iter().any(far))
    })
}

/// As in "I go to Greywether Pass", which "Go there" on the map writes. "I go to the
/// window" is no journey, so the place has to begin with a capital letter.
fn goes_to_a_name(text: &str) -> bool {
    const TO: [&str; 4] = ["go to", "went to", "walk to", "walked to"];
    clauses(text).any(|clause| {
        let mut ways = TO.iter().chain(&PERHAPS_FAR);
        !holds(&clause.to_lowercase(), &INDOORS)
            && ways.any(|way| {
                find_word(clause, way).is_some_and(|at| {
                    let place = clause[at + way.len()..].trim_start();
                    let place = place.strip_prefix("the ").unwrap_or(place);
                    place.starts_with(char::is_uppercase)
                })
            })
    })
}

fn goes_to_sleep(text: &str) -> bool {
    let text = text.replace('\u{2019}', "'");
    (holds(&text, &SLEEP) || sleeps_on(&text))
        && !holds(&text, &RESTLESS)
        && !holds(&text, &TOGETHER)
}

/// As in "I sleep until morning" and "I lie down and sleep". "Sleep until morning." is
/// said to somebody else, and "I let the boy sleep" is about somebody else.
fn sleeps_on(text: &str) -> bool {
    const OWN: [&str; 6] = [
        "i sleep",
        "i slept",
        "and sleep",
        "and slept",
        "then sleep",
        "then slept",
    ];
    text.split(['.', ';', '!', '*', '\n', '\u{2026}', '\u{2014}'])
        .map(str::trim)
        .any(|sentence| {
            let own = OWN.iter().find_map(|own| {
                let at = find_word(sentence, own)?;
                let is_theirs = own.starts_with("i ") || find_word(&sentence[..at], "i").is_some();
                is_theirs.then(|| &sentence[at + own.len()..])
            });
            own.or_else(|| sentence.strip_prefix("sleeps"))
                .and_then(|after| clauses(after).next())
                .is_some_and(|after| after.is_empty() || holds(after, &SLEEPS_ON))
        })
}

fn is_a_chore(text: &str) -> bool {
    clauses(text).any(|clause| holds(clause, &CHORES) && !holds(clause, &NO_CHORE))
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
            "I head for Harrow.",
            "I head back to the inn.",
            "We walk back to town.",
            "I head home.",
            "We set out.",
            "I slip out by the door and ride home.",
            "I go to Greywether Pass.",
            "We walk to the Lantern Inn.",
            "*heads for the door* I travel to Vell.",
            "I go upstairs and lie down to sleep.",
            "I sleep.",
            "I sleep until morning.",
            "*I sleep till dawn.*",
            "*sleeps until morning*",
            "I sleep through the night.",
            "I sleep for a few hours.",
            "I slept until noon.",
            "I sleep in the hay until the sun is up.",
            "I bar the shutters, lie down and sleep until morning.",
            "*I go to bed and sleep.*",
            "I sleep and get up at dawn.",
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
            "I go to bed with Ilse.",
            "Ilse and I go to bed.",
            "I sleep with Ilse.",
            "I sleep with her until morning.",
            "I lie down beside her and go to sleep.",
            "I fall asleep in your arms.",
            "I sleep badly.",
            "I sleep badly until morning.",
            "I go to bed, but I can\u{2019}t sleep.",
            "I pretend to sleep.",
            "I try to sleep.",
            "I sleep while the others talk.",
            "I sleep through the speech.",
            "I sleep and dream of the sea.",
            "I let the boy sleep until noon.",
            "I nod and let the boy sleep until noon.",
            "*I nod.* Sleep until morning.",
            "I sleep in the hay.",
            "I set out the plates.",
            "I set out some bread on the table.",
            "I set off the alarm.",
            "I set off the fireworks.",
            "*I head for the door.*",
            "I head for the bar and sit down.",
            "*I head for the stairs.*",
            "I walk back to the table and sit down.",
            "I walk back to the piano.",
            "I head back inside.",
            "I march to the window and throw it open.",
            "I fly to the door.",
            "I walk on tiptoe to the door.",
            "I travel down the corridor.",
            "I get up and walk back to bed.",
            "I ride past the guards and on to Harrow.",
            "I hear footsteps, and we walk on.",
            "I walk on, sword drawn.",
            "I ride on, moaning.",
            "I wash my hands.",
            "I clean my glasses.",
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
            "Ilse is undressing in front of you.",
            "He draws his sword.",
            "Ilse points a pistol at you.",
            "The wolves circle closer.",
            "Something growls in the dark.",
            "The alarm goes off.",
        ] {
            for does in [
                "I set out for Harrow.",
                "I go to bed.",
                "I wash the plates.",
            ] {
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
