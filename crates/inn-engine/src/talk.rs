//! Whether people are talking, or something happens that wants to be told.

use crate::prompt::outside_quotes;
use crate::{Line, Present, Roleplay, Speaker};

/// So many of the user's messages count.
const LOOK_BACK: usize = 3;
/// Words told that never make a message with speech in it a moment.
const FREE: usize = 8;
const QUOTES: [char; 6] = ['"', '\u{201c}', '\u{201d}', '\u{201e}', '\u{ab}', '\u{bb}'];

/// Beginnings of words of a tender, intimate or violent moment. In another language
/// only what is said against what is done counts.
const MOMENT: [&str; 44] = [
    "kiss", "embrac", "caress", "undress", "unbutton", "moan", "gasp", "naked", "thigh", "breast",
    "nuzzl", "straddl", "trembl", "lips", "skin", "sword", "blade", "knife", "dagger", "punch",
    "stab", "slash", "lung", "parr", "strike", "struck", "bleed", "blood", "wound", "dodg",
    "tackl", "shoot", "shot", "gun", "axe", "scream", "attack", "fists", "bullet", "explo", "sobs",
    "sobbing", "weep", "collaps",
];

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

fn is_a_moment(text: &str) -> bool {
    text.to_lowercase()
        .split(|c: char| !c.is_alphabetic())
        .any(|word| MOMENT.iter().any(|one| word.starts_with(one)))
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
    !(story.iter().rev().take(LOOK_BACK)).any(|line| is_a_moment(&line.text))
}
