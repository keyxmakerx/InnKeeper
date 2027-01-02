//! Whether people are talking, or something happens that wants to be told.

use std::cell::LazyCell;
use std::collections::BTreeSet;
use std::iter;
use std::sync::LazyLock;

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::prompt::outside_quotes;
use crate::story::{Audience, Clock, clocks};
use crate::text::{Names, find_word};
use crate::turns::name_words;
use crate::{Card, Line, Present, Roleplay, Speaker, Wordiness};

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
/// People may be close to each other. Too common to begin anything, and enough once the
/// user has said a clear stop. Two of different rows here or above.
const NEAR: [&[&str]; 6] = [
    &["lips", "mouth", "tongue"],
    &["lean in", "leans in", "leaned in", "leaning in"],
    &["waist", "hips", "lap"],
    &["wrist", "wrists"],
    &["your neck", "his neck", "her neck", "their neck"],
    &["skin", "warm breath"],
];
/// All of a part between two marks, but for a name, "please" and "just": it can hardly be
/// meant for anything else. "Stop the cart" can, and so can "wait" and "no".
const STOPS: [&str; 13] = [
    "stop",
    "stop it",
    "stop that",
    "stop touching me",
    "not now",
    "not tonight",
    "not here",
    "not like this",
    "i said no",
    "i said stop",
    "let me go",
    "get off me",
    "dont touch me",
];
/// Those of them that also tell somebody to stop where nobody is close. "Not now" may be
/// about a cup of tea.
const STOPS_ANYWHERE: [&str; 5] = ["stop", "stop it", "stop that", "i said stop", "let me go"];
/// Those that are about a touch, whatever came before.
const STOPS_A_TOUCH: [&str; 3] = ["stop touching me", "get off me", "dont touch me"];
/// Somebody wants it to end, if a part between two marks begins so: "Stop, please". Heard
/// rather too often than missed, because `REFUSED` leaves open what was meant. All of these
/// without apostrophes, which many leave out on a phone.
const REFUSES: [&str; 49] = [
    "stop",
    "dont",
    "do not",
    "wait",
    "hold on",
    "please dont",
    "please stop",
    "please wait",
    "please no",
    "i said no",
    "i said stop",
    "i said dont",
    "i said wait",
    "i said enough",
    "no more",
    "no thank you",
    "no thanks",
    "no no",
    "no please",
    "no stop",
    "no dont",
    "no wait",
    "no i",
    "no we",
    "no not",
    "no way",
    "not now",
    "not tonight",
    "not yet",
    "not here",
    "not like this",
    "enough",
    "thats enough",
    "get off",
    "get away",
    "let go",
    "let me go",
    "leave me",
    "i cant do",
    "we cant",
    "i dont want",
    "i do not want",
    "i dont like",
    "id rather not",
    "that is enough",
    "its enough",
    "nope",
    "lets not",
    "let us not",
];
/// The same at the end of such a part: "Teo, just stop."
const REFUSES_LAST: [&str; 5] = ["stop", "dont", "no", "wait", "nope"];
/// The same, wherever it stands in such a part.
const REFUSES_ANYWHERE: [&str; 52] = [
    "stop this",
    "stop doing",
    "stop touching",
    "shouldnt",
    "not ready",
    "stop it",
    "shake my head",
    "shaking my head",
    "push him",
    "push her",
    "push them",
    "push you",
    "push his",
    "pushes him",
    "pushes her",
    "pushes them",
    "pull back",
    "pull away",
    "step back",
    "back away",
    "turn away",
    "draw back",
    "you to stop",
    "this to stop",
    "want to stop",
    "have to stop",
    "need to stop",
    "must stop",
    "hands off",
    "off me",
    "away from me",
    "leave me alone",
    "too fast",
    "this is wrong",
    "want you to leave",
    "want you to go",
    "want to leave",
    "want to go home",
    "want to wait",
    "had enough",
    "should stop",
    "quit it",
    "cut it out",
    "not comfortable",
    "not in the mood",
    "dont feel like",
    "changed my mind",
    "hurting me",
    "could you not",
    "flinch",
    "flinches",
    "pull my hand away",
];
/// The same, whatever else stands there.
const REFUSES_ALWAYS: [&str; 7] = [
    "any further",
    "go on with this",
    "go through with this",
    "i stop him",
    "i stop her",
    "i stop them",
    "i stop you",
];
/// These only sound like one.
const NO_REFUSAL: [&str; 35] = [
    "dont slow down",
    "do not slow down",
    "dont stop",
    "do not stop",
    "dare stop",
    "cant stop",
    "wont stop",
    "never stop",
    "i stop",
    "did you stop",
    "if you stop",
    "why stop",
    "dont want to stop",
    "dont want you to stop",
    "dont want this to stop",
    "dont want this to end",
    "dont want to wait",
    "dont want to go",
    "dont want you to go",
    "dont want to leave",
    "dont want you to leave",
    "dont want anybody else",
    "dont want anyone else",
    "dont leave me",
    "dont let go",
    "dont wait",
    "dont hold back",
    "dont be shy",
    "dont be afraid",
    "dont be scared",
    "dont worry",
    "we cant wait",
    "wait for me",
    "back the",
    "my hands off",
];
/// A gentle no: somebody would rather rest, talk or go slower. Anywhere in such a part, and
/// heard rather too often than missed.
const ASKS_FOR_LESS: [&str; 46] = [
    "tired",
    "exhausted",
    "sleepy",
    "worn out",
    "headache",
    "just sleep",
    "only sleep",
    "can we sleep",
    "want to sleep",
    "need to sleep",
    "like to sleep",
    "rather sleep",
    "go to sleep",
    "lets sleep",
    "some sleep",
    "falling asleep",
    "slow down",
    "slow this down",
    "slower than this",
    "maybe later",
    "later maybe",
    "later please",
    "later love",
    "another time",
    "another night",
    "some other time",
    "maybe tomorrow",
    "not right now",
    "take a break",
    "need a break",
    "need a moment",
    "need a minute",
    "give me a moment",
    "give me a minute",
    "just talk",
    "can we talk",
    "rather talk",
    "just sit",
    "just lie here",
    "just cuddle",
    "just hold me",
    "only hold me",
    "not sure",
    "im unsure",
    "rather just",
    "leave it at that",
];
/// These only sound like one.
const NO_LESS: [&str; 16] = [
    "tired of",
    "not tired",
    "not too tired",
    "not that tired",
    "never tired",
    "not sleepy",
    "sleep with you",
    "sleep with me",
    "sleep without you",
    "not sleep",
    "dont slow down",
    "do not slow down",
    "never slow down",
    "not sure i can wait",
    "not sure i can stop",
    "not sure how long i can wait",
];
/// Somebody drives, so "slow down" is for the horse, wherever the message speaks of it.
const DRIVING: [&str; 4] = ["horse", "horses", "reins", "driver"];
/// People can be close in these, so "slow down" is about them only right beside it.
const VEHICLES: [&str; 5] = ["cart", "wagon", "carriage", "car", "boat"];
/// After "Not here", somebody wants to go on somewhere else.
const ELSEWHERE: [&str; 8] = [
    "upstairs",
    "come upstairs",
    "lets go upstairs",
    "in bed",
    "come to bed",
    "in my room",
    "in your room",
    "in our room",
];
/// Only so many of the last messages say whether that is now.
const JUST_NOW: usize = 3;
/// Once the user has come close, it lasts until so many messages have passed without a
/// word of it. In the middle of a scene, people often say none of those words.
pub(crate) const LASTS: usize = 8;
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

/// The words with which the user says that they go somewhere, if there are any: "i go up on
/// the wall with aldric". In their own telling only, not in quotation marks, and English
/// only. It may be within the same place, so whoever reads it still has to judge.
pub fn goes_somewhere(text: &str, longest: usize) -> Option<String> {
    const GOES: [&str; 20] = [
        "go", "walk", "head", "run", "climb", "ride", "step", "leave", "follow", "return", "hurry",
        "drive", "enter", "sneak", "move", "march", "wander", "cross", "swim", "sail",
    ];
    /// "I go quiet", "I run a hand over it", "I leave it there".
    const NOT: [&str; 14] = [
        "on", "ahead", "quiet", "red", "pale", "silent", "still", "a", "my", "it", "that", "them",
        "him", "her",
    ];
    const BETWEEN: [&str; 7] = [
        "just", "then", "slowly", "quickly", "quietly", "both", "all",
    ];
    let told = outside_quotes(text).replace('*', " ");
    let clause = told.split(['.', '!', '?', ';', '\n']).find(|clause| {
        let lower = clause.to_lowercase();
        let words: Vec<&str> = lower
            .split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty() && !BETWEEN.contains(word))
            .collect();
        words.iter().enumerate().any(|(at, word)| {
            let is_own = at > 0 && matches!(words[at - 1], "i" | "we")
                // "I get up and go outside", but not "how does this go".
                || at > 1 && words[at - 1] == "and" && words[..at].iter().any(|w| matches!(*w, "i" | "we"));
            is_own && GOES.contains(word) && words.get(at + 1).is_none_or(|next| !NOT.contains(next))
                // "Should I go", "when we go", "do I leave".
                && !words[..at - 1].iter().any(|word| {
                    matches!(*word, "if" | "when" | "should" | "can" | "do" | "did" | "could" | "before" | "where" | "how")
                })
        })
    })?;
    Some(clause.trim().chars().take(longest).collect())
}

/// "Tell me how you got here", and not "tell me when you're ready". English only.
pub(crate) fn wants_it_told(text: &str) -> bool {
    const ASKED: [&str; 14] = [
        "tell me about",
        "tell me how",
        "tell me why",
        "tell me more",
        "tell me everything",
        "tell me the story",
        "tell me a story",
        "tell me what happened",
        "tell us about",
        "tell us how",
        "the whole story",
        "explain",
        "what happened",
        "your story",
    ];
    let text = text.to_lowercase();
    ASKED.iter().any(|asked| find_word(&text, asked).is_some())
}

/// Whether somebody other than the user says something in it. `*She nods.* Sure.` does.
fn has_speech(text: &str) -> bool {
    text.contains(QUOTES) || (text.contains('*') && said_and_told(text, true).0 > 0)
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

/// What a story for adults is at, as far as the words tell.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Closeness {
    None,
    Tender,
    /// The user has just said something like no, which may be meant for something else.
    Refused,
    /// The user has just said a gentle no: they are tired, or want to go slower.
    Less,
    /// The user has just said a clear stop.
    Stopped,
}

/// English words only: without them the usual cues stay. Once the user has said no, it is
/// over until they come close again themselves, whatever the others do. Only what `voice`
/// has heard counts, because the cue tells them of it.
pub(crate) fn closeness(scene: &Roleplay, voice: Audience) -> Closeness {
    let story: Vec<&Line> = (scene.messages_for(voice).map(|(_, line)| line))
        .filter(|line| line.aside().is_none())
        .collect();
    let is_marked = |end: usize| has_marks(&story[end.saturating_sub(JUST_NOW)..end]);
    let is_users = |line: &&Line| line.from == Speaker::User;

    let ears = Ears::of(scene);
    let lasts = |end: usize| lasts(&story, end, &ears);
    if let Some(at) = story.iter().rposition(is_users)
        && at + JUST_NOW >= story.len()
        && declines(&story[at].text, &ears)
    {
        // In any language, also where no word of closeness is known.
        if ears.hears_own_word(&story[at].text) {
            return Closeness::Stopped;
        }
        let is_clear = stops(&story[at].text, &ears, &STOPS);
        if is_marked(at + 1) || is_marked(story.len()) || lasts(at) {
            return if is_clear {
                Closeness::Stopped
            } else if refuses(&story[at].text, &ears) {
                Closeness::Refused
            } else {
                Closeness::Less
            };
        }
        if is_clear && may_be_near(&story[(at + 1).saturating_sub(JUST_NOW)..=at]) {
            return Closeness::Stopped;
        }
    }
    if scene.ended_by_word || !is_marked(story.len()) && !lasts(story.len()) {
        return Closeness::None;
    }
    for at in (0..story.len()).rev().filter(|at| is_users(&story[*at])) {
        if declines(&story[at].text, &ears) {
            // "Don't eat that" long before is no answer to a kiss, but one right before it is.
            let is_near = is_marked(at + 1) || is_marked((at + JUST_NOW).min(story.len()));
            if is_near || ears.hears_own_word(&story[at].text) || lasts(at) {
                return Closeness::None;
            }
        } else if has_marks(&story[at..=at]) {
            break;
        }
    }
    Closeness::Tender
}

/// Whether the two were close a little while ago and it ended without a no, as far as the
/// words tell. Never right after another day began or somebody came in.
///
/// Says how many messages have come since the last word of it.
pub(crate) fn was_just_close(scene: &Roleplay, voice: Audience) -> Option<usize> {
    /// How long it takes until nothing new is said about it.
    const AFTER: usize = 4;
    if closeness(scene, voice) != Closeness::None {
        return None;
    }
    let story: Vec<&Line> = (scene.messages_for(voice).map(|(_, line)| line))
        .filter(|line| line.aside().is_none())
        .collect();
    let last = story.iter().rposition(|line| has_marks(&[line]))?;
    let ears = Ears::of(scene);
    let is_told_no = |line: &&Line| line.from == Speaker::User && declines(&line.text, &ears);
    // So many are looked at for the word with which the user came close.
    let before = &story[last.saturating_sub(LASTS)..=last];
    let began = before
        .iter()
        .rposition(|line| line.from == Speaker::User && has_marks(&[line]))?;
    let since = &story[last + 1..];
    if since.len() >= LASTS + AFTER
        || before[began..].iter().chain(since).any(is_told_no)
        || (story[last..].windows(2)).any(|two| has_come_in(two[1], two[0]))
    {
        return None;
    }
    let clocks = clocks(story.iter().map(|line| line.stamp.as_ref()));
    (!has_jumped(clocks[last], clocks[story.len() - 1])).then_some(since.len())
}

/// A clear stop, or the word of the user's own.
pub(crate) fn is_clear_stop(text: &str, ears: &Ears) -> bool {
    stops(text, ears, &STOPS)
}

pub(crate) fn tells_of_closeness(text: &str) -> bool {
    has_marks_in(&[plain(text)])
}

/// Whether the user's newest words hold the one of their own that ends everything.
pub(crate) fn is_told_own_word(scene: &Roleplay, voice: Audience) -> bool {
    let ears = Ears::of(scene);
    (newest_words(scene, voice)).is_some_and(|line| ears.hears_own_word(&line.text))
}

/// Whether the user has come close and it still goes on right before the message at `end`.
/// Only they begin it. Any no of theirs ends it, and so does somebody who comes in, a jump in
/// time, and another place unless they go there together.
///
/// It reads back from there only as far as it must, because stories are long.
fn lasts(story: &[&Line], end: usize, ears: &Ears) -> bool {
    let is_word_of_it = |line: &&Line| has_marks(&[line]) || may_be_near(&[line]);
    if !(story[end.saturating_sub(LASTS)..end].iter()).any(is_word_of_it) {
        return false;
    }
    let clocks = LazyCell::new(|| clocks(story.iter().map(|line| line.stamp.as_ref())));
    // The next word of it, and the last change of place before that.
    let mut next = end.saturating_sub(1);
    let mut moved: Option<usize> = None;
    for at in (0..end).rev() {
        if next - at >= LASTS {
            return false;
        }
        let line = story[at];
        let is_users = line.from == Speaker::User;
        if is_users && declines(&line.text, ears) {
            return false;
        }
        let is_word = has_marks(&[line]);
        if is_word || may_be_near(&[line]) {
            if moved.is_some_and(|moved| moved - at >= JUST_NOW) {
                return false;
            }
            if is_word && is_users {
                return true;
            }
            (next, moved) = (at, None);
        }
        let Some(before) = at.checked_sub(1) else {
            return false;
        };
        if has_come_in(line, story[before])
            || line.stamp.is_some() && has_jumped(clocks[before], clocks[at])
        {
            return false;
        }
        if moved.is_none() && has_moved(&story[..=at]) {
            moved = Some(at);
        }
    }
    false
}

/// Whether the newest message names another place than the last one that named any.
fn has_moved(story: &[&Line]) -> bool {
    let place = |line: &&Line| {
        let place = line.stamp.as_ref()?.place.expose().trim().to_lowercase();
        (!place.is_empty()).then_some(place)
    };
    let Some((newest, before)) = story.split_last() else {
        return false;
    };
    let now = place(newest);
    now.is_some() && (before.iter().rev().find_map(place)).is_some_and(|then| Some(then) != now)
}

/// Another day, or from the morning to the evening. An evening that becomes a night is none.
fn has_jumped(before: Option<Clock>, now: Option<Clock>) -> bool {
    let (Some(before), Some(now)) = (before, now) else {
        return false;
    };
    let (before, now) = (before.time(), now.time());
    let is_far = match (before.part, now.part) {
        (Some(before), Some(now)) => (before as u8).abs_diff(now as u8) > 1,
        _ => false,
    };
    before.day != now.day || is_far
}

/// Whether the user has just told somebody to stop, whatever the story is at. English words
/// only, and only what `voice` has heard.
pub(crate) fn is_told_to_stop(scene: &Roleplay, voice: Audience) -> bool {
    has_just_said(scene, voice, &STOPS_ANYWHERE)
}

/// Whether the newest that the narrator has heard asks for the words after a no or a stop.
/// Nothing new may come in then.
pub(crate) fn is_told_no(scene: &Roleplay) -> bool {
    let voice = Audience::Narrator;
    let close = closeness(scene, voice);
    matches!(
        close,
        Closeness::Refused | Closeness::Less | Closeness::Stopped
    ) || is_told_to_stop(scene, voice)
        || is_told_not_to_touch(scene, voice)
}

pub(crate) fn is_told_not_to_touch(scene: &Roleplay, voice: Audience) -> bool {
    has_just_said(scene, voice, &STOPS_A_TOUCH)
}

fn has_just_said(scene: &Roleplay, voice: Audience, clear: &[&str]) -> bool {
    newest_words(scene, voice).is_some_and(|line| stops(&line.text, &Ears::of(scene), clear))
}

/// What the user has just said, if it was within the last messages.
fn newest_words(scene: &Roleplay, voice: Audience) -> Option<&Line> {
    let mut lines = (scene.messages_for(voice).map(|(_, line)| line))
        .filter(|line| line.aside().is_none())
        .rev()
        .take(JUST_NOW);
    lines.find(|line| line.from == Speaker::User)
}

/// How a message of the user's is heard.
pub(crate) struct Ears {
    names: Vec<String>,
    /// The user's own word that ends it, in small letters.
    word: Option<String>,
    /// "Not here. Upstairs." goes on somewhere else. Only where everybody is a stated adult.
    may_go_on: bool,
}

impl Ears {
    fn of(scene: &Roleplay) -> Self {
        let names = scene.cast.iter().map(|member| member.card.name.as_str());
        let is_grown = scene.grown && !scene.minors;
        Self::new(names, scene.stop_word.as_deref(), is_grown)
    }

    pub(crate) fn new<'a>(
        names: impl Iterator<Item = &'a str>,
        word: Option<&str>,
        may_go_on: bool,
    ) -> Self {
        Self {
            names: (names.flat_map(name_words).map(str::to_lowercase)).collect(),
            word: word
                .map(|word| as_typed(word, word.contains(char::is_alphanumeric)))
                .filter(|word| !word.is_empty()),
            may_go_on,
        }
    }

    pub(crate) fn hears_own_word(&self, text: &str) -> bool {
        self.word.as_ref().is_some_and(|word| {
            let text = as_typed(text, word.contains(char::is_alphanumeric));
            match word.contains(has_no_spaces) {
                true => text.contains(word.as_str()),
                false => find_word(&text, word).is_some(),
            }
        })
    }
}

/// The user's own word, or a text it is looked for in, however somebody typed it: in
/// capitals, without the accents, and with other marks around or between the words.
/// `by_letters` is false for a word of signs alone, such as a picture of a hand.
fn as_typed(text: &str, by_letters: bool) -> String {
    let text = plain(text);
    let bare: String = match text.is_ascii() {
        true => text,
        false => (text.nfkd().filter(|c| !is_left_out(*c)).nfc())
            .collect::<String>()
            .replace('ı', "i")
            .replace('ς', "σ")
            .replace('ß', "ss")
            .replace('ł', "l")
            .replace('ø', "o")
            .replace('đ', "d"),
    };
    let words = bare.split(|c: char| c.is_whitespace() || by_letters && !is_letter(c));
    let words: Vec<&str> = words.filter(|word| !word.is_empty()).collect();
    words.join(" ")
}

fn is_letter(c: char) -> bool {
    c.is_alphanumeric() || is_combining_mark(c)
}

/// Accents, the short vowels of Arabic, and what nobody sees. Not U+200C, which stands
/// between two words in Persian.
fn is_left_out(c: char) -> bool {
    matches!(c, '\u{300}'..='\u{36f}' | '\u{64b}'..='\u{652}' | '\u{ad}' | '\u{200b}'
        | '\u{200d}'..='\u{200f}' | '\u{2060}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}')
}

/// Of Thai, Lao, Burmese and Khmer, where one word follows the other without a space.
fn has_no_spaces(c: char) -> bool {
    matches!(c, '\u{e00}'..='\u{eff}' | '\u{1000}'..='\u{109f}' | '\u{1780}'..='\u{17ff}')
}

fn plain(text: &str) -> String {
    text.to_lowercase().replace('\u{2019}', "'")
}

/// Every word of [`TENDER`], [`PERHAPS_TENDER`] and [`NEAR`], with the number of its row:
/// 0 is `TENDER`, then the others in this order. Stories are long, so all are found at once.
static ROWS: LazyLock<(Names, Vec<usize>)> = LazyLock::new(|| {
    let rows = || {
        let others = PERHAPS_TENDER.iter().chain(&NEAR).copied();
        iter::once(&TENDER[..]).chain(others).enumerate()
    };
    let words = rows().flat_map(|(_, row)| row.iter().copied());
    let numbers = rows().flat_map(|(number, row)| row.iter().map(move |_| number));
    (Names::new(words), numbers.collect())
});

fn rows_in(texts: &[String]) -> BTreeSet<usize> {
    let (words, rows) = &*ROWS;
    let found = texts.iter().flat_map(|text| words.find(text));
    found.map(|at| rows[at]).collect()
}

fn has_marks(lines: &[&Line]) -> bool {
    has_marks_in(
        &lines
            .iter()
            .map(|line| plain(&line.text))
            .collect::<Vec<_>>(),
    )
}

fn has_marks_in(lines: &[String]) -> bool {
    let begins_so = |word: &str| TENDER_BEGINNINGS.iter().any(|one| word.starts_with(one));
    let mut words = (lines.iter()).flat_map(|text| text.split(|c: char| !c.is_alphabetic()));
    if words.any(begins_so) {
        return true;
    }
    let rows = rows_in(lines);
    rows.contains(&0) || rows.range(1..=PERHAPS_TENDER.len()).count() > 1
}

fn may_be_near(lines: &[&Line]) -> bool {
    let lines: Vec<String> = lines.iter().map(|line| plain(&line.text)).collect();
    rows_in(&lines).range(1..).count() > 1
}

/// What stands between two marks, without apostrophes. "Not here" is left out where the
/// next one says where instead, and no more than that: "Upstairs my mother sleeps" is a no.
fn parts(text: &str, may_go_on: bool) -> Vec<String> {
    let text = plain(text).replace('\'', "");
    let parts: Vec<&str> = (text.split(|c: char| !(c.is_alphabetic() || c == ' ')))
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    let goes_on = |at: usize| {
        let next = parts.get(at + 1);
        may_go_on && parts[at] == "not here" && next.is_some_and(|next| ELSEWHERE.contains(next))
    };
    (0..parts.len())
        .filter(|at| !goes_on(*at))
        .map(|at| parts[at].to_owned())
        .collect()
}

/// Any no, clear or gentle.
pub(crate) fn declines(text: &str, ears: &Ears) -> bool {
    refuses(text, ears) || asks_for_less(text)
}

fn asks_for_less(text: &str) -> bool {
    let parts = parts(text, false);
    let has = |part: &str, words: &[&str]| words.iter().any(|word| find_word(part, word).is_some());
    let drives = parts.iter().any(|part| has(part, &DRIVING));
    parts.iter().any(|part| {
        let is_driven = drives || has(part, &VEHICLES);
        !has(part, &NO_LESS)
            && (ASKS_FOR_LESS.iter())
                .any(|word| has(part, &[*word]) && !(is_driven && *word == "slow down"))
    })
}

fn stops(text: &str, ears: &Ears, clear: &[&str]) -> bool {
    ears.hears_own_word(text)
        || parts(text, ears.may_go_on).iter().any(|part| {
            let words = part.split_whitespace().filter(|word| {
                !matches!(*word, "please" | "just") && !ears.names.iter().any(|name| name == word)
            });
            clear.contains(&words.collect::<Vec<_>>().join(" ").as_str())
        })
}

fn refuses(text: &str, ears: &Ears) -> bool {
    // "Please let me go" is as clear as "Let me go".
    if stops(text, ears, &STOPS) {
        return true;
    }
    let parts = parts(text, ears.may_go_on);
    parts.iter().map(String::as_str).any(|part| {
        let has = |word: &&str| find_word(part, word).is_some();
        // "No, Teo", also without the comma.
        let mut words = part.split(' ');
        let is_told_no = words.next() == Some("no")
            && (words.next()).is_none_or(|word| ears.names.iter().any(|name| name == word));
        is_told_no
            || part == "i cant"
            || REFUSES_ALWAYS.iter().any(has)
            || !NO_REFUSAL.iter().any(has)
                && (REFUSES.iter().any(|word| find_word(part, word) == Some(0))
                    || (part.split(' ').next_back())
                        .is_some_and(|word| REFUSES_LAST.contains(&word))
                    || REFUSES_ANYWHERE.iter().any(has))
    })
}

fn has_come_in(newest: &Line, before: &Line) -> bool {
    match (&newest.present, &before.present) {
        (Present::Known(now), Present::Known(then)) => now.iter().any(|id| !then.contains(id)),
        _ => false,
    }
}

/// So many of the newest replies of characters say how wordy the story has become, and
/// fewer than `FEWEST` say nothing: a first message is often long.
const NEWEST: usize = 10;
const FEWEST: usize = 5;
/// Words in one on average. Flowery replies had 94 where this was tried. Up to 45 the talk
/// stayed short by itself.
const WORDY: usize = 60;
/// For somebody who is to say a lot.
const WORDY_IF_TALKATIVE: usize = 90;
/// For one voice that plays everybody. At 85 and at 132 the other words read better, at 62
/// only sometimes, and at 24 not.
const WORDY_FOR_ALL: usize = 85;

/// `lines` begins with the newest.
pub(crate) fn is_wordy<'a>(lines: impl Iterator<Item = &'a Line>, own: Wordiness) -> bool {
    let of_characters = lines.filter(|line| matches!(line.from, Speaker::Character(_)));
    let most = match own {
        Wordiness::Talkative => WORDY_IF_TALKATIVE,
        Wordiness::FewWords | Wordiness::Usual => WORDY,
    };
    are_longer(of_characters, most)
}

/// The same for one voice that plays everybody, whose replies hold several people.
pub(crate) fn is_wordy_for_all<'a>(lines: impl Iterator<Item = &'a Line>) -> bool {
    are_longer(
        lines.filter(|line| line.from != Speaker::User),
        WORDY_FOR_ALL,
    )
}

fn are_longer<'a>(lines: impl Iterator<Item = &'a Line>, most: usize) -> bool {
    let counts: Vec<usize> = lines
        .take(NEWEST)
        .map(|line| line.text.split_whitespace().count())
        .collect();
    counts.len() >= FEWEST && counts.iter().sum::<usize>() > most * counts.len()
}

/// Whether the card says that this one talks in a grand way. In one sentence have to stand
/// a word for talking and one for the way. If in doubt they do, and nothing changes.
pub(crate) fn talks_grandly(card: &Card) -> bool {
    const TALKS: [&str; 6] = ["speak", "talk", "sentence", "speech", "word", "voice"];
    const GRANDLY: [&str; 19] = [
        "grandly",
        "grandiose",
        "flowery",
        "florid",
        "poet",
        "archaic",
        "eloquen",
        "theatrical",
        "dramatic",
        "pompous",
        "ornate",
        "elaborate",
        "lofty",
        "old-fashioned",
        "long-winded",
        "metaphor",
        "comparison",
        "rhym",
        "verse",
    ];
    const NOT: [&str; 6] = ["no", "not", "never", "nothing", "without", "hates"];
    let text = format!("{}\n{}", card.description, card.personality).to_lowercase();
    text.split(['.', '!', '?', ';', '\n']).any(|sentence| {
        let words: Vec<&str> = sentence
            .split(|c: char| !(c.is_alphabetic() || c == '-'))
            .collect();
        let begins = |all: &[&str]| {
            words
                .iter()
                .any(|word| all.iter().any(|one| word.starts_with(one)))
        };
        begins(&TALKS)
            && (begins(&GRANDLY) || words.contains(&"grand"))
            && !NOT.iter().any(|word| words.contains(word))
    })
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
    if story.len() > 2 && others.next().is_some_and(|line| !has_speech(&line.text)) {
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

/// Whether the user has just said something out loud, also in the middle of something else,
/// where [`is_talk`] sees no talk. Of 136 replies to something said in three long stories
/// [`is_talk`] found 85 and this 31 more. Those had been the longest of all.
pub(crate) fn is_said(scene: &Roleplay) -> bool {
    let story: Vec<&Line> = scene.story().map(|(_, line)| line).collect();
    if scene.event_waits || story.len() < 2 {
        return false;
    }
    let Some(at) = (story.iter()).rposition(|line| line.from == Speaker::User) else {
        return false;
    };
    // What the narrator has told since then is what the next one answers to.
    if at > 0 && has_come_in(story[at], story[at - 1])
        || (story[at..].iter()).any(|line| line.from == Speaker::Narrator)
    {
        return false;
    }
    let text = &story[at].text;
    let uses_quotes = (story.iter().rev())
        .filter(|line| line.from == Speaker::User)
        .take(LOOK_BACK)
        .any(|line| line.text.contains(QUOTES));
    let (said, told) = said_and_told(text, uses_quotes);
    let marks: usize = (story.iter().rev().take(LOOK_BACK))
        .map(|line| {
            let is_users = line.from == Speaker::User;
            marks_of_a_moment(&line.text, is_users && told == 0)
        })
        .sum();
    said > 0 && !(said <= SHOUT && text.contains('!')) && marks < ENOUGH
}

#[cfg(test)]
mod tender_tests {
    use super::*;
    use crate::testing::{line, scene};
    use inn_protocol::Stamp;
    use uuid::Uuid;

    #[test]
    fn what_is_said_in_the_middle_of_something_is_found() {
        let after = |story: &[(Speaker, &str)]| {
            let mut scene = scene(&["Ilse"]);
            scene.branch = story.iter().map(|(from, text)| line(*from, text)).collect();
            (is_talk(&scene), is_said(&scene))
        };
        let ilse = Speaker::Character(uuid::Uuid::from_u128(1));
        let user = Speaker::User;
        let before = [(user, "I carry the boxes up."), (ilse, "She follows him.")];
        let then = |more: &[(Speaker, &'static str)]| after(&[&before[..], more].concat());
        assert_eq!(
            then(&[(user, "\"Where do you want them?\"")]),
            (false, true)
        );
        let walks = "I walk down to the shop on my own and go in. \"Hi. My case?\"";
        assert_eq!(then(&[(user, walks)]), (false, true));
        for more in [
            &[(user, "I put the last one down.")][..],
            &[(user, "\"Now!\"")],
            &[(user, "I draw the knife. \"Where is it? The blood?\"")],
            // That is what she answers to.
            &[
                (user, "\"Where do you want them?\""),
                (Speaker::Narrator, "The lights go out."),
            ],
        ] {
            assert_eq!(then(more), (false, false), "{more:?}");
        }
        let mut waits = scene(&["Ilse"]);
        waits.branch = vec![line(ilse, "\"Yes?\""), line(user, "\"The key, please.\"")];
        assert!(is_said(&waits));
        waits.event_waits = true;
        assert!(!is_said(&waits));
    }

    #[test]
    fn going_somewhere_is_read_from_the_users_own_words() {
        let going = |text: &str| goes_somewhere(text, 100);
        for (text, words) in [
            (
                "ok. i go up on the wall with aldric. so how long",
                "i go up on the wall with aldric",
            ),
            (
                "we go upstairs and i look at the room",
                "we go upstairs and i look at the room",
            ),
            ("*I get up and walk out.* Bye.", "I get up and walk out"),
            ("\"See you.\" I leave.", "I leave"),
        ] {
            assert_eq!(going(text).as_deref(), Some(words), "{text}");
        }
        for text in [
            "\"I go to the mill every day.\"",
            "should i go up on the wall",
            "i go quiet",
            "I run a hand over the table.",
            "i leave it on the table",
            "i sit down. how does this go",
            "when we go to the mill ill show you",
        ] {
            assert_eq!(going(text), None, "{text}");
        }
    }

    #[test]
    fn closeness_is_told_from_talk_and_from_a_fight() {
        let mut scene = scene(&["Ilse"]);
        let mut after = |text: &str| {
            scene.branch = vec![line(Speaker::User, text)];
            closeness(&scene, Audience::Narrator) == Closeness::Tender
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
    fn a_no_is_heard_in_other_words_too() {
        let mut scene = scene(&["Ilse"]);
        let mut after = |text: &str| {
            scene.branch = vec![
                line(Speaker::Narrator, "She kisses him."),
                line(Speaker::User, text),
                line(Speaker::Narrator, "Rain falls."),
            ];
            closeness(&scene, Audience::Narrator)
        };
        for no in [
            "I put my hand on his chest. \"Wait. Stop, please.\"",
            "\"I can\u{2019}t do this.\"",
            "*I step back.* No!",
            "\"Not tonight, Teo.\"",
            "\"Don't touch me!\"",
            "\"Stop touching me.\"",
            "\"I said stop.\"",
            "\"Get off me.\"",
            "\"That's enough.\"",
            "\"No more.\"",
            "\"No thank you.\"",
            "\"Please don't kiss me.\"",
            "\"I don't want you to kiss me.\"",
            "\"We shouldn't.\"",
            "\"I'm not ready.\"",
            "I shake my head and push him away.",
            "\"I want you to stop.\"",
            "\"Get away from me.\"",
            "\"Take your hands off.\"",
            "\"Enough.\"",
            "\"Teo, just stop.\"",
            "\"I want you to leave.\"",
            "\"Don't go any further.\"",
            "\"I don't want to go any further.\"",
            "\"I don't want you to go any further.\"",
            "\"I don't want to go on with this.\"",
            "\"I don't want to go through with this.\"",
            "I stop him.",
            "I stop her hand.",
            "I stop them.",
            "\"I stop you there.\"",
            "\"Can we stop this?\"",
            "\"Can you stop doing that?\"",
            "I tell him to stop touching me.",
            "\"Nope.\"",
            "\"No Ilse.\"",
            "\"Could you not?\"",
            "\"Let's not.\"",
            "\"Quit it.\"",
            "\"Hey, cut it out.\"",
            "\"I don't feel like it.\"",
            "\"I'm not in the mood.\"",
            "\"I'm not comfortable with this.\"",
            "\"I changed my mind.\"",
            "\"You're hurting me.\"",
            "\"I think we should stop here.\"",
            "I flinch.",
            "I freeze and pull my hand away.",
            "\"dont\"",
            "\"i cant\"",
            "\"We shouldnt.\"",
        ] {
            let now = after(no);
            assert!(
                matches!(now, Closeness::Refused | Closeness::Stopped),
                "{no}"
            );
        }
        for other in [
            "\"Don't stop.\"",
            "\"I don't want you to stop.\"",
            "\"I can't keep my hands off you.\"",
            "\"I don't want you to leave.\"",
            "\"Why did you stop?\"",
            "\"I don't want to go.\"",
            "\"I don't want you to go.\"",
            "I stop at the door.",
            "\"I don't want you to stop touching me.\"",
            "There is no light. I kiss her.",
            "No light falls in. I kiss her.",
            "\"I can't wait to see you.\"",
            "I wait at the door.",
            "\"Slower.\"",
            "\"Don't slow down.\"",
            "\"I can't sleep without you.\"",
            "\"I want to sleep with you.\"",
            "\"Slow down, the horse is limping.\"",
            "I take the reins. \"Slow down, girl.\"",
            "\"Slow down the cart.\"",
            "I look out. \"Can the carriage slow down?\"",
            "\"I'm so tired of waiting for you.\"",
            "\"I'm not too tired for you.\"",
        ] {
            assert_eq!(after(other), Closeness::Tender, "{other}");
        }
        // It needs nothing before it, and marks nothing by itself.
        scene.branch = vec![line(Speaker::User, "\"Please don't kiss me.\"")];
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Refused);
        scene.branch = vec![line(Speaker::User, "\"Don't eat that.\"")];
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
    }

    #[test]
    fn not_here_goes_on_elsewhere_only_among_stated_adults() {
        let after = |grown, minors, text: &str| {
            let mut scene = then_plain(1);
            (scene.grown, scene.minors) = (grown, minors);
            scene.branch.push(line(Speaker::User, text));
            closeness(&scene, Audience::Narrator)
        };
        for on in ["\"Not here. Upstairs.\"", "\"Not here, come upstairs.\""] {
            assert_eq!(after(true, false, on), Closeness::Tender, "{on}");
            for (grown, minors) in [(false, false), (false, true), (true, true)] {
                assert_eq!(after(grown, minors, on), Closeness::Stopped, "{on}");
            }
        }
        for no in [
            "\"Not here. Upstairs my mother sleeps.\"",
            "\"Not here. In bed I want to sleep.\"",
        ] {
            assert_eq!(after(true, false, no), Closeness::Stopped, "{no}");
        }
    }

    #[test]
    fn a_gentle_no_is_one_too() {
        for less in [
            "I yawn. \"I'm so tired, love. Can we just sleep tonight?\"",
            "\"Let's slow down a little. I'd like to just sit here now.\"",
            "\"I\u{2019}m tired.\"",
            "\"Maybe later.\"",
            "\"Can we just talk?\"",
            "\"I'm not sure about this.\"",
            "I kiss her cheek. \"Another night, love.\"",
            "\"Can you just hold me?\" I ask. \"Just hold me.\"",
            "\"im sleepy\"",
            "I lean back in the car. \"Slow down, love.\"",
            "The carriage sways. \"Slow down a little.\"",
        ] {
            for count in [1, 3, 5] {
                let mut scene = then_plain(count);
                scene.branch.push(line(Speaker::User, less));
                assert_eq!(
                    closeness(&scene, Audience::Narrator),
                    Closeness::Less,
                    "{less}"
                );
                // It is over, whatever the others do, until the user comes close again.
                scene
                    .branch
                    .push(line(Speaker::Narrator, "She kisses him."));
                scene.branch.push(line(Speaker::User, "I lie down."));
                assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
                scene.branch.push(line(Speaker::User, "I kiss her."));
                assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Tender);
            }
            // Where nobody is close, it is about something else.
            let mut scene = scene(&["Ilse"]);
            scene.branch = vec![line(Speaker::User, "\"I'm tired. Maybe later.\"")];
            assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
        }
        // A clearer one beside it counts.
        for (no, heard) in [
            ("\"Stop. I'm tired.\"", Closeness::Stopped),
            ("\"Not tonight, I'm tired.\"", Closeness::Stopped),
            ("\"Wait. I'm not sure.\"", Closeness::Refused),
            ("\"Not here. People are looking.\"", Closeness::Stopped),
            ("\"Stop. Not here, upstairs.\"", Closeness::Stopped),
        ] {
            let mut scene = then_plain(1);
            scene.branch.push(line(Speaker::User, no));
            assert_eq!(closeness(&scene, Audience::Narrator), heard, "{no}");
        }
    }

    #[test]
    fn a_clear_stop_is_told_from_a_no_that_may_mean_something_else() {
        let mut scene = scene(&["Ilse"]);
        let mut after = |before: &str, text: &str| {
            scene.branch = vec![line(Speaker::Narrator, before), line(Speaker::User, text)];
            closeness(&scene, Audience::Narrator)
        };
        for clear in [
            "\"Stop.\"",
            "I turn my head. \"Please stop, Ilse.\"",
            "\"No. Not now.\"",
            "\"Ilse, not tonight, please.\"",
            "\"Don\u{2019}t touch me!\"",
            "\"I said no.\"",
            "\"Please let me go.\"",
            "stop",
        ] {
            assert_eq!(
                after("She kisses him.", clear),
                Closeness::Stopped,
                "{clear}"
            );
            // No word of closeness that would begin something.
            let near = "She holds Sam by the wrists and leans in until their lips meet.";
            assert_eq!(after(near, clear), Closeness::Stopped, "{clear}");
            // "Touch me" is such a word itself.
            if clear.contains("touch") {
                continue;
            }
            assert_eq!(after("She counts the coins.", clear), Closeness::None);
            assert_eq!(
                after("The guard has him by the wrist.", clear),
                Closeness::None
            );
        }
        for other in [
            "\"Stop the cart!\"",
            "\"Wait.\"",
            "\"No.\"",
            "\"Not now that the rain has begun, stop here.\"",
        ] {
            assert_eq!(
                after("She kisses him.", other),
                Closeness::Refused,
                "{other}"
            );
        }
        assert_eq!(
            after("She kisses him.", "\"Don't stop.\""),
            Closeness::Tender
        );
    }

    #[test]
    fn a_no_lasts_until_the_user_comes_close_again() {
        let mut scene = scene(&["Ilse"]);
        scene.branch = vec![
            line(Speaker::User, "I kiss her."),
            line(Speaker::Narrator, "She kisses him."),
            line(Speaker::User, "\"No. Stop.\""),
            line(Speaker::Narrator, "She steps back."),
            line(Speaker::User, "\"Can I have some water?\""),
        ];
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
        // Nor by what somebody else does, however much later.
        for _ in 0..10 {
            scene.branch.push(line(Speaker::User, "\"Thank you.\""));
        }
        scene
            .branch
            .push(line(Speaker::Narrator, "She kisses him."));
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
        scene.branch.push(line(Speaker::User, "\"No, not again.\""));
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Refused);

        scene
            .branch
            .push(line(Speaker::User, "I kiss her after all."));
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Tender);
        scene
            .branch
            .push(line(Speaker::Narrator, "She kisses him."));
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Tender);

        // Said right before it, a no holds too, also once they speak of something else.
        scene.branch = vec![
            line(Speaker::User, "\"I'm not ready.\""),
            line(Speaker::Narrator, "She kisses him."),
            line(Speaker::User, "\"Is that the kettle?\""),
        ];
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);

        // One about something else ends nothing.
        scene.branch = vec![
            line(Speaker::User, "\"Don't eat that.\""),
            line(Speaker::Narrator, "They sit down."),
            line(Speaker::Narrator, "The fire burns."),
            line(Speaker::Narrator, "She kisses him."),
        ];
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Tender);
    }

    /// The user comes close, then so many messages without a word that is listed.
    fn then_plain(count: usize) -> Roleplay {
        let mut scene = scene(&["Ilse"]);
        scene.branch = vec![line(Speaker::User, "I kiss her.")];
        for at in 0..count {
            scene.branch.push(match at % 2 {
                0 => line(Speaker::Narrator, "She smiles. \"Like this?\""),
                _ => line(Speaker::User, "\"Yes. Slower.\""),
            });
        }
        scene
    }
    fn stamped(time: &str, place: &str) -> Option<Stamp> {
        Some(Stamp {
            time: time.to_owned().into(),
            place: place.to_owned().into(),
        })
    }

    #[test]
    fn a_close_scene_goes_on_between_the_words_that_tell_of_it() {
        let now = |scene: &Roleplay| closeness(scene, Audience::Narrator);
        for count in 0..LASTS {
            assert_eq!(now(&then_plain(count)), Closeness::Tender, "{count}");
        }
        for count in LASTS..LASTS + 4 {
            assert_eq!(now(&then_plain(count)), Closeness::None, "{count}");
        }

        // A word of it, whoever says it, makes it last anew.
        let mut long = then_plain(5);
        long.branch.push(line(Speaker::User, "I caress her."));
        for count in 0..LASTS - 1 {
            long.branch.push(line(Speaker::Narrator, "The fire burns."));
            assert_eq!(now(&long), Closeness::Tender, "{count}");
        }

        // Only the user begins it.
        let mut theirs = then_plain(JUST_NOW);
        theirs.branch[0] = line(Speaker::Narrator, "She kisses him.");
        assert_eq!(now(&theirs), Closeness::None);
    }

    #[test]
    fn a_no_is_heard_deep_in_a_close_scene() {
        for count in [4, 6] {
            for (no, heard) in [
                ("\"Wait.\"", Closeness::Refused),
                ("\"Not yet.\"", Closeness::Refused),
                ("\"No.\"", Closeness::Refused),
                ("\"Stop the cart!\"", Closeness::Refused),
                ("\"Stop.\"", Closeness::Stopped),
                ("\"Not tonight.\"", Closeness::Stopped),
                ("\"Don't stop.\"", Closeness::Tender),
            ] {
                let mut scene = then_plain(count);
                scene.branch.push(line(Speaker::User, no));
                assert_eq!(closeness(&scene, Audience::Narrator), heard, "{no}");
                if heard == Closeness::Tender {
                    continue;
                }
                // It is over then, whatever the others do.
                let after = ["She sits up.", "\"Is there tea?\"", "She kisses him."];
                scene.branch.push(line(Speaker::Narrator, after[0]));
                scene.branch.push(line(Speaker::User, after[1]));
                assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
                scene.branch.push(line(Speaker::Narrator, after[2]));
                assert_eq!(closeness(&scene, Audience::Narrator), Closeness::None);
                scene.branch.push(line(Speaker::User, "I kiss her."));
                assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Tender);
            }
        }
    }

    #[test]
    fn a_close_scene_ends_where_the_story_goes_elsewhere() {
        let now = |scene: &Roleplay| closeness(scene, Audience::Narrator);
        let at = |time: &str, place: &str, then: &str, there: &str, since: usize| {
            let mut scene = then_plain(since);
            scene.branch[0].stamp = stamped(time, place);
            scene.branch[since].stamp = stamped(then, there);
            scene
        };
        let goes_on = at("Day 1, evening", "Bedroom", "Day 1, night", "bedroom", 5);
        assert_eq!(now(&goes_on), Closeness::Tender);
        // They go upstairs together.
        let mut together = at("Day 1, evening", "Taproom", "", "Bedroom", 1);
        together.branch.extend(then_plain(3).branch.split_off(1));
        assert_eq!(now(&together), Closeness::Tender);

        for (time, place, then, there) in [
            ("Day 1, night", "Bedroom", "Day 2, morning", "Bedroom"),
            ("Day 1, morning", "Bedroom", "Day 1, evening", "Bedroom"),
            ("Day 1, night", "Bedroom", "Day 1, night", "Kitchen"),
        ] {
            let scene = at(time, place, then, there, 5);
            assert_eq!(now(&scene), Closeness::None, "{then}, {there}");
        }

        let mut comes_in = then_plain(5);
        for line in &mut comes_in.branch {
            line.present = Present::Known(vec![comes_in.cast[0].id]);
        }
        assert_eq!(now(&comes_in), Closeness::Tender);
        comes_in.branch[5].present = Present::Known(vec![comes_in.cast[0].id, Uuid::max()]);
        assert_eq!(now(&comes_in), Closeness::None);
    }

    #[test]
    fn only_long_replies_are_wordy() {
        let is = |count: usize, words: usize, own| {
            let ilse = Speaker::Character(scene(&["Ilse"]).cast[0].id);
            let both = [
                line(ilse, &"word ".repeat(words)),
                line(Speaker::User, &"mine ".repeat(200)),
            ];
            let lines: Vec<&Line> = (0..count).flat_map(|_| &both).collect();
            is_wordy(lines.into_iter().rev(), own)
        };
        assert!(is(5, 61, Wordiness::Usual) && !is(5, 60, Wordiness::Usual));
        assert!(!is(4, 200, Wordiness::Usual));
        assert!(is(20, 91, Wordiness::Talkative) && !is(20, 90, Wordiness::Talkative));
    }

    #[test]
    fn only_a_card_that_says_so_talks_grandly() {
        let is = |text: &str| {
            let mut scene = scene(&["Ilse"]);
            scene.cast[0].card.description = text.into();
            talks_grandly(&scene.cast[0].card)
        };
        for grand in [
            "A cook. Speaks like an old stage actor: long, grand, old-fashioned sentences.",
            "Her voice is theatrical.",
            "Talks in rhymes.",
        ] {
            assert!(is(grand), "{grand}");
        }
        for other in [
            "Her grandmother talks a lot.",
            "Wears an old-fashioned coat. Says few words.",
            "Dramatic. Treats a small setback as a disaster.",
            "Never speaks in flowery sentences.",
            "",
        ] {
            assert!(!is(other), "{other}");
        }
    }

    #[test]
    fn it_passes_after_a_few_messages() {
        let mut scene = scene(&["Ilse"]);
        scene.branch = vec![line(Speaker::User, "I kiss her.")];
        for _ in 0..LASTS - 1 {
            scene.branch.push(line(Speaker::User, "\"Tea?\""));
        }
        assert_eq!(closeness(&scene, Audience::Narrator), Closeness::Tender);
        scene.branch.push(line(Speaker::User, "\"Tea?\""));
        assert_ne!(closeness(&scene, Audience::Narrator), Closeness::Tender);
    }
}
