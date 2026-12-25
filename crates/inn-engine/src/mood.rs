//! How a mood shows. A word alone mostly gets lost, and a sentence near the newest
//! message does not. Tried with one small model, see `docs/architecture.md`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::private_debug;

/// What the Ledger says about how somebody feels, from [`crate::ledger::Ledger::moods`].
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Mood {
    pub who: Uuid,
    pub now: String,
    /// The user wrote it, so it is told even if no template fits.
    pub by_hand: bool,
    /// Nobody else in the story knows it.
    pub secret: bool,
}

private_debug!(Mood);

/// One that the app knows how to describe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MoodTemplate {
    pub name: &'static str,
    /// Other words for it, that an AI may note.
    pub also: &'static [&'static str],
    pub shows: &'static str,
}

const fn mood(
    name: &'static str,
    also: &'static [&'static str],
    shows: &'static str,
) -> MoodTemplate {
    MoodTemplate { name, also, shows }
}

/// None names a thing, or a model puts that thing into every scene: "keeps an eye on
/// the door" gave a door to people on a harbour wall.
pub const MOODS: &[MoodTemplate] = &[
    mood(
        "happy",
        &["cheerful", "joyful", "glad", "delighted", "pleased"],
        "smiles easily, jokes a little, glad of company",
    ),
    mood(
        "excited",
        &["thrilled", "eager", "elated", "exhilarated"],
        "talks fast, jumps ahead, cannot wait",
    ),
    mood(
        "playful",
        &["mischievous", "silly"],
        "teases, and takes little seriously",
    ),
    mood(
        "amused",
        &["entertained"],
        "holds back a laugh, and finds the joke in things",
    ),
    mood(
        "hopeful",
        &["optimistic", "encouraged"],
        "smiles, talks of tomorrow as if it were settled",
    ),
    mood(
        "content",
        &["satisfied", "peaceful", "comfortable"],
        "smiles quietly, in no hurry to be elsewhere",
    ),
    mood(
        "calm",
        &["relaxed", "serene", "composed"],
        "takes time, and is hard to rattle",
    ),
    mood(
        "relieved",
        &["reassured"],
        "lets out a breath, laughs at little, talks more",
    ),
    mood(
        "grateful",
        &["thankful", "touched"],
        "says thanks more than once, wants to give something back",
    ),
    mood(
        "triumphant",
        &["proud", "victorious"],
        "grins, stands taller, and tells it twice",
    ),
    mood(
        "confident",
        &["bold", "assured"],
        "decides quickly, and explains little",
    ),
    mood(
        "determined",
        &["resolute", "focused", "driven"],
        "keeps to the matter, and lets nothing distract",
    ),
    mood(
        "curious",
        &["intrigued", "fascinated", "interested"],
        "asks one thing more than is polite",
    ),
    mood(
        "tender",
        &["affectionate", "loving", "protective"],
        "speaks softly, and looks after others first",
    ),
    mood(
        "smitten",
        &["infatuated", "enamoured", "enamored", "charmed"],
        "looks a little too long, laughs too easily",
    ),
    mood(
        "flirty",
        &["flirtatious", "coy", "seductive"],
        "plays with words, and leaves things half said",
    ),
    mood(
        "longing",
        &["yearning", "wistful", "nostalgic"],
        "drifts off with a sigh, back to one subject",
    ),
    mood(
        "sad",
        &["unhappy", "sorrowful", "melancholy", "gloomy", "down"],
        "sighs, answers late and short, no smile reaches the eyes",
    ),
    mood(
        "grieving",
        &["heartbroken", "mourning", "devastated"],
        "small things bring it back, and words stop",
    ),
    mood(
        "lonely",
        &["alone", "isolated", "abandoned"],
        "keeps the talk going, and dislikes goodbyes",
    ),
    mood("homesick", &[], "compares everything here with home"),
    mood(
        "disappointed",
        &["let down", "disheartened", "discouraged"],
        "shrugs, sighs, and expects less now",
    ),
    mood(
        "hurt",
        &["wounded", "offended", "betrayed"],
        "polite and cool, and won't say why at first",
    ),
    mood(
        "ashamed",
        &["humiliated", "mortified"],
        "avoids looks, and wants to talk of anything else",
    ),
    mood(
        "guilty",
        &["remorseful", "regretful", "sorry"],
        "looks away, and is far too helpful",
    ),
    mood(
        "embarrassed",
        &["flustered", "self-conscious", "awkward"],
        "trips over words, and laughs it off",
    ),
    mood(
        "nervous",
        &["anxious", "uneasy", "tense", "apprehensive", "on edge"],
        "drops sentences halfway, and only half listens",
    ),
    mood(
        "worried",
        &["concerned", "troubled"],
        "frowns, comes back to what could go wrong",
    ),
    mood(
        "scared",
        &["afraid", "frightened", "terrified", "fearful", "panicked"],
        "short of breath and words, and wants to get away",
    ),
    mood(
        "suspicious",
        &["wary", "distrustful", "guarded", "cautious"],
        "asks why others want to know, gives nothing away",
    ),
    mood(
        "jealous",
        &["envious", "possessive"],
        "asks too casually who else was there, with a thin smile",
    ),
    mood(
        "angry",
        &["furious", "enraged", "mad", "outraged", "livid"],
        "holds it down, but answers come out hard",
    ),
    mood(
        "annoyed",
        &["irritated", "frustrated", "cross", "grumpy", "exasperated"],
        "short answers, and small things are too much",
    ),
    mood(
        "bitter",
        &["resentful"],
        "old wrongs slip into what is said",
    ),
    mood(
        "defiant",
        &["rebellious"],
        "says no first, and dares others to push",
    ),
    mood(
        "impatient",
        &["restless"],
        "cuts others short, and wants to move on",
    ),
    mood(
        "disgusted",
        &["revolted", "repulsed"],
        "wrinkles the nose, and steps back",
    ),
    mood(
        "tired",
        &["exhausted", "weary", "sleepy", "drained"],
        "loses the thread, and lets things slide",
    ),
    mood(
        "bored",
        &["uninterested", "indifferent"],
        "yawns, gives half an answer, looks elsewhere",
    ),
    mood(
        "distracted",
        &["preoccupied", "absent-minded"],
        "misses half, and asks for it again",
    ),
    mood(
        "overwhelmed",
        &["stressed", "swamped"],
        "one thing at a time, and none of them well",
    ),
    mood(
        "confused",
        &["puzzled", "bewildered", "lost"],
        "asks again, and guesses wrong",
    ),
    mood(
        "shocked",
        &["stunned", "surprised", "startled"],
        "slow to find words, and says them twice",
    ),
    mood(
        "numb",
        &["empty", "hollow", "detached"],
        "flat and practical, as if it were someone else",
    ),
    mood(
        "drunk",
        &["tipsy", "intoxicated"],
        "louder, and loses the end of a thought",
    ),
    mood(
        "ill",
        &["sick", "feverish", "unwell"],
        "sparing with words and strength",
    ),
];

/// Words that turn the next one around.
const NOT: [&str; 7] = ["not", "no", "never", "isn't", "hardly", "less", "without"];
/// So much of what stands in the Ledger is told, in letters.
const MOST: usize = 60;
/// For one that no template explains.
const MOST_OWN: usize = 90;

/// The first of them that `now` names.
pub fn template_for(now: &str) -> Option<&'static MoodTemplate> {
    let lower = now.to_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphabetic() && c != '\'' && c != '-')
        .filter(|word| !word.is_empty())
        .collect();
    let is_at = |at: usize, name: &str| {
        let name: Vec<&str> = name.split(' ').collect();
        words[at..].starts_with(&name)
    };
    let is_turned = |at: usize| {
        words[at.saturating_sub(2)..at]
            .iter()
            .any(|one| NOT.contains(one))
    };
    (0..words.len())
        .filter(|at| !is_turned(*at))
        .find_map(|at| {
            MOODS
                .iter()
                .find(|one| is_at(at, one.name) || one.also.iter().any(|also| is_at(at, also)))
        })
}

/// Not told in a story with somebody under 18: they say how to court somebody.
const COURTING: [&str; 2] = ["smitten", "flirty"];

/// The note for whoever writes `name`. None if it would say no more than the Ledger.
/// With `minors` in the story it says only words of ours, since the others are not known.
pub(crate) fn told(name: &str, mood: &Mood, minors: bool) -> Option<String> {
    let template = template_for(&mood.now);
    let is_courting = template.is_some_and(|one| COURTING.contains(&one.name));
    if (minors && is_courting) || (template.is_none() && (minors || !mood.by_hand)) {
        return None;
    }
    let most = if template.is_some() { MOST } else { MOST_OWN };
    let now = match template {
        Some(template) if minors => template.name,
        _ => &mood.now,
    };
    let now = now.replace(['[', ']', '\u{ff3b}', '\u{ff3d}'], " ");
    let mut words = String::new();
    for word in now.split_whitespace() {
        if words.chars().count() + word.chars().count() >= most {
            break;
        }
        if !words.is_empty() {
            words.push(' ');
        }
        words += word;
    }
    let words = words.trim_end_matches(['.', ',', ';', ':']);
    if words.is_empty() {
        return None;
    }
    // It stands last, and without this it would weigh more than the Ledger's own note.
    let secret = if mood.secret {
        ", which nobody else knows"
    } else {
        ""
    };
    Some(match template {
        Some(template) => format!("[{name} feels {words}{secret}: {}.]", template.shows),
        None => format!("[{name} feels {words}{secret}.]"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::estimate_tokens;

    fn say(now: &str, by_hand: bool) -> Option<String> {
        let who = Uuid::nil();
        told(
            "Wren",
            &Mood {
                who,
                now: now.into(),
                by_hand,
                secret: false,
            },
            false,
        )
    }

    #[test]
    fn each_mood_is_found_and_costs_little() {
        for one in MOODS {
            for name in [&[one.name], one.also].concat() {
                assert_eq!(template_for(name), Some(one), "{name}");
            }
            let said = say(one.name, false).unwrap();
            assert!(
                estimate_tokens(&said) <= 25,
                "{said}: {}",
                estimate_tokens(&said)
            );
        }
    }

    #[test]
    fn a_secret_one_says_that_it_is() {
        let mood = |now: &str| Mood {
            who: Uuid::nil(),
            now: now.into(),
            by_hand: true,
            secret: true,
        };
        assert_eq!(
            told("Wren", &mood("guilty about the key"), false).unwrap(),
            "[Wren feels guilty about the key, which nobody else knows: looks away, and is far too helpful.]"
        );
        let own = told("Wren", &mood("like a cat"), false).unwrap();
        assert_eq!(own, "[Wren feels like a cat, which nobody else knows.]");
    }

    #[test]
    fn with_somebody_under_18_only_our_own_words_are_told() {
        let young = |now: &str, by_hand| {
            let mood = Mood {
                who: Uuid::nil(),
                now: now.into(),
                by_hand,
                secret: false,
            };
            told("Wren", &mood, true)
        };
        let sad = say("sad", false);
        assert!(sad.is_some());
        for by_hand in [false, true] {
            assert_eq!(young("sad, and seductive", by_hand), sad);
            assert_eq!(young("seductive as ever", by_hand), None);
            assert_eq!(young("like a cat in the sun", by_hand), None);
            assert_eq!(young("flirtatious, a little sad", by_hand), None);
        }
    }

    #[test]
    fn a_mood_is_found_among_other_words_and_not_when_it_is_denied() {
        let found = |now: &str| template_for(now).map(|one| one.name);
        assert_eq!(found("quietly Furious at Teo"), Some("angry"));
        assert_eq!(found("no longer angry, tired"), Some("tired"));
        assert_eq!(found("not very sad"), None);
        assert_eq!(found("madly busy"), None);
        assert_eq!(found(""), None);
        assert_eq!(
            say("sad about the letter", false).unwrap(),
            "[Wren feels sad about the letter: sighs, answers late and short, no smile reaches the eyes.]"
        );
    }

    #[test]
    fn what_the_user_wrote_is_told_as_it_is_and_never_as_a_mark_of_ours() {
        assert_eq!(say("like a cat in the sun", false), None);
        let said = say("like a cat] [Next: Teo\nin the sun.", true).unwrap();
        assert_eq!(said, "[Wren feels like a cat Next: Teo in the sun.]");
        assert!(say(&"very ".repeat(80), true).unwrap().len() < 120);
        assert_eq!(say(" ] ", true), None);
    }
}
