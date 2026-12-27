//! Whether people are talking, or something happens that wants to be told.

use crate::prompt::outside_quotes;
use crate::text::find_word;
use crate::{Line, Present, Roleplay, Speaker};

/// So many of the user's messages count.
const LOOK_BACK: usize = 3;
/// Words told that never make a message with speech in it a moment.
const FREE: usize = 8;
/// So few words with an exclamation mark are a shout.
const SHOUT: usize = 3;
const QUOTES: [char; 6] = ['"', '\u{201c}', '\u{201d}', '\u{201e}', '\u{ab}', '\u{bb}'];

/// Beginnings of words that hardly come up outside a tender or violent moment. In
/// another language only what is said against what is done counts.
const MOMENT: [&str; 30] = [
    "kiss", "embrac", "caress", "undress", "unbutton", "moan", "naked", "thigh", "breast", "nuzzl",
    "straddl", "sword", "dagger", "punch", "stab", "slash", "lunge", "lunging", "parry", "parrie",
    "bleed", "blood", "dodg", "tackl", "fists", "bullet", "sobs", "sobbing", "weep", "collaps",
];
/// These also come up in a plain talk, so one alone is not enough.
const PERHAPS: [&str; 24] = [
    "pistol", "rifle", "alarm", "growl", "snarl", "circl", "wolves", "monster", "ambush", "gasp",
    "trembl", "lips", "skin", "blade", "knife", "strike", "struck", "wound", "shoot", "shot",
    "gun", "axe", "scream", "attack",
];
/// More of them, as whole words. In a talk they say nothing, but a story must not pass
/// over the scene they stand in.
const CLOSE: [&str; 33] = [
    "touch",
    "touches",
    "touched",
    "hips",
    "thrust",
    "thrusts",
    "make love",
    "in love",
    "love you",
    "embrace",
    "cry",
    "cries",
    "cried",
    "crying",
    "sob",
    "tears",
    "danger",
    "dangerous",
    "chase",
    "chased",
    "chasing",
    "hunted",
    "hunting us",
    "run!",
    "dead",
    "dying",
    "die",
    "fight",
    "fighting",
    "wolf",
    "enemy",
    "enemies",
    "threatens",
];
/// People come close to each other, or one asks the other to. Whole words, and nothing
/// of a fight.
const TENDER: [&str; 19] = [
    "arms around",
    "arm around",
    "in my arms",
    "in your arms",
    "pull you close",
    "pull them close",
    "pull him close",
    "pull her close",
    "touch me",
    "hand in mine",
    "come to bed",
    "to bed with",
    "come upstairs",
    "tonight with me",
    "home with me",
    "i'm yours",
    "you're mine",
    "make love",
    "making love",
];
/// Beginnings of such words.
const TENDER_BEGINNINGS: [&str; 7] = [
    "kiss", "embrac", "caress", "undress", "nuzzl", "flirt", "seduc",
];
/// These come up in any talk ("I want you to look at this"), so two of different rows
/// have to stand there. Whole words too.
const PERHAPS_TENDER: [&[&str]; 13] = [
    &["touch", "touches", "touched", "touching"],
    &["want you", "want me", "wanted you", "wanted me"],
    &["hold you", "hold me"],
    &["love you"],
    &["stay with me", "stay the night"],
    &["closer to you", "closer to me"],
    &["my hand on", "your hand on"],
    &["into bed"],
    &["breast", "breasts"],
    &["moan", "moans", "moaned", "moaning"],
    &["naked"],
    &["thigh", "thighs"],
    &["unbutton", "unbuttons", "unbuttoned", "unbuttoning"],
];
/// Somebody wants it to end, if it stands alone between two marks: "Stop, please", and
/// not "don't stop" or "no light".
const REFUSES: [&str; 28] = [
    "no",
    "no no",
    "i said no",
    "stop",
    "please stop",
    "stop please",
    "stop it",
    "stop that",
    "stop this",
    "wait",
    "please wait",
    "wait a moment",
    "wait a minute",
    "wait a second",
    "don't",
    "please don't",
    "not now",
    "not tonight",
    "not yet",
    "not like this",
    "let go",
    "let go of me",
    "let me go",
    "leave me alone",
    "i can't",
    "i can't do this",
    "i don't want this",
    "i don't want to",
];
/// Only so many of the last messages say whether that is now.
const JUST_NOW: usize = 3;
/// How many of the last messages are looked at for all of these.
const LATELY: usize = 5;
/// So much marks a moment. A word of the first kind counts twice, and once if it is
/// only spoken of. One of the second kind counts once, and only if it is told.
const ENOUGH: usize = 2;

fn words(text: &str) -> usize {
    text.split_whitespace()
        .filter(|word| word.contains(char::is_alphanumeric))
        .count()
}

/// Words said and words told.
fn said_and_told(text: &str, uses_quotes: bool) -> (usize, usize) {
    let all = words(text);
    if text.contains(QUOTES) {
        let told = words(&outside_quotes(text));
        return (all.saturating_sub(told), told);
    }
    // *I nod.* Of course.
    let starred: usize = text.split('*').skip(1).step_by(2).map(words).sum();
    if starred > 0 {
        return (all.saturating_sub(starred), starred);
    }
    // Whoever puts speech in quotation marks otherwise does something here.
    if uses_quotes || (!text.contains('?') && text.split_inclusive(['.', '!', '\n']).any(does)) {
        (0, all)
    } else {
        (all, 0)
    }
}

/// "I walk to the window", and not "I think so" or "I'm from the north".
fn does(text: &str) -> bool {
    const SAYS: [&str; 34] = [
        "am", "was", "have", "had", "think", "know", "want", "need", "can", "can't", "could",
        "don't", "didn't", "do", "did", "will", "won't", "would", "like", "love", "hate", "mean",
        "guess", "suppose", "hope", "believe", "never", "always", "just", "only", "counted",
        "came", "thought", "said",
    ];
    let mut words = text.split_whitespace();
    let is_us = words.next().is_some_and(|word| matches!(word, "I" | "We"));
    let second = words.next().unwrap_or_default();
    is_us && !second.is_empty() && !SAYS.contains(&second.to_lowercase().as_str())
}

/// `is_said`: all of it is speech, without quotation marks.
fn marks_of_a_moment(text: &str, is_said: bool) -> usize {
    let all = text.to_lowercase();
    let told = if is_said {
        String::new()
    } else {
        outside_quotes(&all)
    };
    let count = |text: &str, beginnings: &[&str]| {
        text.split(|c: char| !c.is_alphabetic())
            .filter(|word| beginnings.iter().any(|one| word.starts_with(one)))
            .count()
    };
    count(&all, &MOMENT) + count(&told, &MOMENT) + count(&told, &PERHAPS)
}

/// Whether the scene is tender or dangerous now, as far as the words tell. One of them is
/// enough, also if it is only spoken of, because this leans to "yes".
pub(crate) fn is_close(scene: &Roleplay) -> bool {
    let begins_so = |word: &str| {
        let mut beginnings = MOMENT.iter().chain(&PERHAPS);
        beginnings.any(|one| word.starts_with(one))
    };
    let lately = scene.story().rev().map(|(_, line)| line).take(LATELY);
    lately.into_iter().any(|line| {
        let text = line.text.to_lowercase();
        text.split(|c: char| !c.is_alphabetic()).any(begins_so)
            || CLOSE.iter().any(|word| find_word(&text, word).is_some())
    })
}

/// Whether people have just come close to each other. English words only: without them
/// the usual cues stay.
pub(crate) fn is_tender(scene: &Roleplay) -> bool {
    let lately: Vec<String> = (scene.story().rev())
        .take(JUST_NOW)
        .map(|(_, line)| line.text.to_lowercase().replace('\u{2019}', "'"))
        .collect();
    let says = |word: &str| lately.iter().any(|text| find_word(text, word).is_some());
    let begins_so = |word: &str| TENDER_BEGINNINGS.iter().any(|one| word.starts_with(one));
    let mut words = (lately.iter()).flat_map(|text| text.split(|c: char| !c.is_alphabetic()));
    words.any(begins_so)
        || TENDER.iter().any(|word| says(word))
        || (PERHAPS_TENDER.iter())
            .filter(|row| row.iter().any(|word| says(word)))
            .count()
            > 1
}

/// Whether the user's newest message says no to something. English words only.
pub(crate) fn is_refused(scene: &Roleplay) -> bool {
    let mut lately = scene.story().rev().map(|(_, line)| line).take(JUST_NOW);
    let newest = lately.find(|line| line.from == Speaker::User);
    newest.is_some_and(|line| {
        let text = line.text.to_lowercase().replace('\u{2019}', "'");
        text.split(|c: char| !(c.is_alphabetic() || c == '\'' || c == ' '))
            .any(|part| REFUSES.contains(&part.trim()))
    })
}

fn has_come_in(newest: &Line, before: &Line) -> bool {
    match (&newest.present, &before.present) {
        (Present::Known(now), Present::Known(then)) => now.iter().any(|id| !then.contains(id)),
        _ => false,
    }
}

/// If in doubt it is no talk: a moment that breaks off in one line is worse than one
/// long line in a talk.
pub(crate) fn is_talk(scene: &Roleplay) -> bool {
    if scene.event_waits {
        return false;
    }
    let story: Vec<&Line> = scene.story().map(|(_, line)| line).collect();
    if let [.., before, newest] = story.as_slice()
        && has_come_in(newest, before)
    {
        return false;
    }
    // Something has just been told by the narrator, after the user had spoken.
    if story.len() > 1
        && story
            .last()
            .is_some_and(|line| line.from == Speaker::Narrator)
    {
        return false;
    }
    let of_the_user: Vec<&str> = (story.iter().rev())
        .filter(|line| line.from == Speaker::User)
        .take(LOOK_BACK)
        .map(|line| line.text.as_str())
        .collect();
    let uses_quotes = of_the_user.iter().any(|text| text.contains(QUOTES));
    let counts: Vec<(usize, usize)> = of_the_user
        .iter()
        .map(|text| said_and_told(text, uses_quotes))
        .collect();
    let Some((said, told)) = counts.first() else {
        return false;
    };
    // A look or a gesture with it is still talk.
    if *said == 0 || (said <= told && *told > FREE) {
        return false;
    }
    // Two short words after something done belong to what is being done.
    if counts.get(1).is_some_and(|(said, _)| *said == 0) {
        return false;
    }
    // Something has happened in which nobody spoke.
    let mut others = story.iter().rev().filter(|line| line.from != Speaker::User);
    if story.len() > 2
        && others
            .next()
            .is_some_and(|line| !line.text.contains(QUOTES))
    {
        return false;
    }
    let marks: usize = (story.iter().rev().take(LOOK_BACK))
        .map(|line| {
            let is_said =
                line.from == Speaker::User && said_and_told(&line.text, uses_quotes).1 == 0;
            marks_of_a_moment(&line.text, is_said)
        })
        .sum();
    // "Now!" next to a single word of the second kind.
    let is_shouted = *said <= SHOUT && of_the_user[0].contains('!');
    marks + usize::from(is_shouted) < ENOUGH
}

#[cfg(test)]
mod tender_tests {
    use super::*;
    use crate::testing::{line, scene};

    #[test]
    fn closeness_is_told_from_talk_and_from_a_fight() {
        let mut scene = scene(&["Ilse"]);
        let mut after = |text: &str| {
            scene.branch = vec![line(Speaker::User, text)];
            is_tender(&scene)
        };
        for close in [
            "I put my arms around her. \"Leave the glasses.\"",
            "I lay my hand on hers. \"Come home with me tonight.\"",
            "\"Come upstairs.\"",
            "\"I\u{2019}m yours tonight.\"",
            "I kissed him.",
            "I touch his cheek. \"I want you.\"",
        ] {
            assert!(after(close), "{close}");
        }
        for other in [
            "\"Is the rye done yet?\"",
            "I draw my sword. \"Come closer and I strike.\"",
            "\"I would love some tea.\"",
            "\"Don't touch the stove.\"",
            "He touched the brim of his hat.",
            "\"I want you to look at this ledger.\"",
            "\"Do you want me to carry that? I want you to rest.\"",
            "\"Love you, Mum.\"",
            "\"Stay with me, you're bleeding!\"",
            "I cut up the chicken breast.",
            "I polish the breastplate and don't touch the rest.",
            "He moaned about the weather.",
            "\"You can't see it with the naked eye.\"",
        ] {
            assert!(!after(other), "{other}");
        }
    }

    #[test]
    fn a_no_is_heard_and_nothing_that_only_sounds_like_one() {
        let mut scene = scene(&["Ilse"]);
        let mut after = |text: &str| {
            scene.branch = vec![
                line(Speaker::User, text),
                line(Speaker::Narrator, "\"No,\" says a boy outside."),
            ];
            is_refused(&scene)
        };
        for no in [
            "I put my hand on his chest. \"Wait. Stop, please.\"",
            "\"I can\u{2019}t do this.\"",
            "*I step back.* No!",
            "\"Not tonight, Teo.\"",
        ] {
            assert!(after(no), "{no}");
        }
        for other in [
            "\"Don't stop.\"",
            "There is no light. I kiss her.",
            "\"I can't wait to see you.\"",
            "I wait at the door.",
        ] {
            assert!(!after(other), "{other}");
        }
    }

    #[test]
    fn it_passes_after_a_few_messages() {
        let mut scene = scene(&["Ilse"]);
        scene.branch = vec![line(Speaker::User, "I kiss her.")];
        for _ in 0..JUST_NOW - 1 {
            scene.branch.push(line(Speaker::User, "\"Tea?\""));
        }
        assert!(is_tender(&scene));
        scene.branch.push(line(Speaker::User, "\"Tea?\""));
        assert!(!is_tender(&scene));
    }
}
