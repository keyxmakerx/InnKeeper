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
    /// So many messages of the story came after it.
    pub since: usize,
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

/// Only what somebody does or says, seen from outside, and what they choose because of it.
///
/// - No thing, or a model puts it into every scene: "keeps an eye on the door" gave a door
///   to people on a harbour wall.
/// - No small gesture, and nothing about sentences, words or pauses, or it is in each
///   reply: with "drops sentences halfway" nobody finished one.
pub const MOODS: &[MoodTemplate] = &[
    mood(
        "happy",
        &["cheerful", "joyful", "glad", "delighted", "pleased"],
        "says yes to things, and wants others to have their share",
    ),
    mood(
        "excited",
        &["thrilled", "eager", "elated", "exhilarated"],
        "makes plans out loud, and wants to begin at once",
    ),
    mood(
        "playful",
        &["mischievous", "silly"],
        "makes a game of the dull part, and dares others to join in",
    ),
    mood(
        "amused",
        &["entertained"],
        "sees the funny side, and lets a mistake pass",
    ),
    mood(
        "hopeful",
        &["optimistic", "encouraged"],
        "makes plans for tomorrow as if it were settled",
    ),
    mood(
        "content",
        &["satisfied", "peaceful", "comfortable"],
        "turns down a better offer, and is glad to stay put",
    ),
    mood(
        "calm",
        &["relaxed", "serene", "composed"],
        "lets others go first, and puts a quarrel aside",
    ),
    mood(
        "relieved",
        &["reassured"],
        "makes light of trouble, and gives more than was asked for",
    ),
    mood(
        "grateful",
        &["thankful", "touched"],
        "wants to give something back, and takes on a task for it",
    ),
    mood(
        "triumphant",
        &["proud", "victorious"],
        "takes the credit, and would bet on the next win too",
    ),
    mood(
        "confident",
        &["bold", "assured"],
        "decides for everybody, and takes on the hard part",
    ),
    mood(
        "determined",
        &["resolute", "focused", "driven"],
        "turns down whatever leads away from the goal",
    ),
    mood(
        "curious",
        &["intrigued", "fascinated", "interested"],
        "asks one thing more than is polite, and goes to see",
    ),
    mood(
        "tender",
        &["affectionate", "loving", "protective"],
        "sees to others first, and gives them the better part",
    ),
    mood(
        "smitten",
        &["infatuated", "enamoured", "enamored", "charmed"],
        "finds a reason to stay near, and agrees too soon",
    ),
    mood(
        "flirty",
        &["flirtatious", "coy", "seductive"],
        "pays a bold compliment, and leaves the next step open",
    ),
    mood(
        "longing",
        &["yearning", "wistful", "nostalgic"],
        "brings up what is far away, and won't settle for what is here",
    ),
    mood(
        "sad",
        &["unhappy", "sorrowful", "melancholy", "gloomy", "down"],
        "turns down what is meant to cheer, and makes no plans",
    ),
    mood(
        "grieving",
        &["heartbroken", "mourning", "devastated"],
        "comes back to what is gone, and leaves decisions to others",
    ),
    mood(
        "lonely",
        &["alone", "isolated", "abandoned"],
        "asks others to stay, and finds one more thing to do together",
    ),
    mood(
        "homesick",
        &[],
        "compares things here with home, and home wins",
    ),
    mood(
        "disappointed",
        &["let down", "disheartened", "discouraged"],
        "doubts the next plan, and leaves it to others",
    ),
    mood(
        "hurt",
        &["wounded", "offended", "betrayed"],
        "stays polite, turns down help, and won't say why at first",
    ),
    mood(
        "ashamed",
        &["humiliated", "mortified"],
        "changes the subject, and wants to be the first to leave",
    ),
    mood(
        "guilty",
        &["remorseful", "regretful", "sorry"],
        "offers help nobody asked for, and takes no thanks",
    ),
    mood(
        "embarrassed",
        &["flustered", "self-conscious", "awkward"],
        "makes a joke of it, and finds something else to do at once",
    ),
    mood(
        "nervous",
        &["anxious", "uneasy", "tense", "apprehensive", "on edge"],
        "agrees too fast, and then wants to take it back",
    ),
    mood(
        "worried",
        &["concerned", "troubled"],
        "plans for what could go wrong, and wants everybody close",
    ),
    mood(
        "scared",
        &["afraid", "frightened", "terrified", "fearful", "panicked"],
        "wants to get away, and talks others into coming along",
    ),
    mood(
        "suspicious",
        &["wary", "distrustful", "guarded", "cautious"],
        "asks what others want from it, and checks what they say",
    ),
    mood(
        "jealous",
        &["envious", "possessive"],
        "asks too casually who else was there, and tries to go one better",
    ),
    mood(
        "angry",
        &["furious", "enraged", "mad", "outraged", "livid"],
        "refuses favours, and insists on what is owed",
    ),
    mood(
        "annoyed",
        &["irritated", "frustrated", "cross", "grumpy", "exasperated"],
        "finds fault with how it is done, and does it alone",
    ),
    mood(
        "bitter",
        &["resentful"],
        "expects to be cheated, and wants things settled first",
    ),
    mood(
        "defiant",
        &["rebellious"],
        "says no first, and does it another way",
    ),
    mood(
        "impatient",
        &["restless"],
        "starts before the others are ready, and skips the explaining",
    ),
    mood(
        "disgusted",
        &["revolted", "repulsed"],
        "won't touch it, and wants it gone",
    ),
    mood(
        "tired",
        &["exhausted", "weary", "sleepy", "drained"],
        "puts off what can wait, and takes the easy way",
    ),
    mood(
        "bored",
        &["uninterested", "indifferent"],
        "proposes something else, and leaves the work half done",
    ),
    mood(
        "distracted",
        &["preoccupied", "absent-minded"],
        "answers another question, and forgets what was just agreed",
    ),
    mood(
        "overwhelmed",
        &["stressed", "swamped"],
        "starts one thing before the last is done, and takes on no more",
    ),
    mood(
        "confused",
        &["puzzled", "bewildered", "lost"],
        "asks for it again, and does the wrong thing with it",
    ),
    mood(
        "shocked",
        &["stunned", "surprised", "startled"],
        "wants proof, and does nothing about it yet",
    ),
    mood(
        "numb",
        &["empty", "hollow", "detached"],
        "does what has to be done, and leaves the rest to others",
    ),
    mood(
        "drunk",
        &["tipsy", "intoxicated"],
        "promises too much, and is sure that it will all work out",
    ),
    mood(
        "ill",
        &["sick", "feverish", "unwell"],
        "lets others do the hard part, and wants to leave early",
    ),
];

/// Words that turn the next one around.
const NOT: [&str; 7] = ["not", "no", "never", "isn't", "hardly", "less", "without"];
/// So much of what the user wrote is told, in letters, if no template explains it.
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
    // Without the name of the mood, which a model otherwise puts into the reply: "a tired
    // smile". The word itself stands in the Ledger.
    if let Some(template) = template {
        return Some(format!("[{name} today: {}.]", template.shows));
    }
    let now = (mood.now).replace(['[', ']', '\u{ff3b}', '\u{ff3d}'], " ");
    let mut words = String::new();
    for word in now.split_whitespace() {
        if words.chars().count() + word.chars().count() >= MOST_OWN {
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
    Some(format!("[{name} feels {words}{secret}.]"))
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
                since: 0,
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
                estimate_tokens(&said) <= 24,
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
            since: 0,
        };
        // One that is explained is not named at all.
        assert_eq!(
            told("Wren", &mood("guilty about the key"), false).unwrap(),
            "[Wren today: offers help nobody asked for, and takes no thanks.]"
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
                since: 0,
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
            "[Wren today: turns down what is meant to cheer, and makes no plans.]"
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
