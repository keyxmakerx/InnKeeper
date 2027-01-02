//! Notices that somebody goes by a nickname, so that a reply can be told when the real
//! name fits better. Models copy what the last replies did, and say "Oh, Sparky" at a
//! funeral too. Also finds out whose a nickname is.

use std::collections::HashMap;

use crate::text::find_word;

/// How many of the speaker's newest replies are looked at.
pub(crate) const REPLIES: usize = 8;
/// Words by which one is addressed that are no nickname. What fits them does not change
/// with the mood.
const TITLES: [&str; 52] = [
    "sir",
    "madam",
    "madame",
    "ma'am",
    "ma’am",
    "miss",
    "mister",
    "lord",
    "lady",
    "milord",
    "milady",
    "master",
    "mistress",
    "captain",
    "commander",
    "general",
    "major",
    "colonel",
    "lieutenant",
    "sergeant",
    "officer",
    "detective",
    "inspector",
    "doctor",
    "doc",
    "nurse",
    "professor",
    "teacher",
    "coach",
    "boss",
    "chief",
    "father",
    "mother",
    "mum",
    "mummy",
    "mom",
    "mommy",
    "mama",
    "dad",
    "daddy",
    "papa",
    "pa",
    "grandma",
    "grandpa",
    "granny",
    "uncle",
    "auntie",
    "aunt",
    "god",
    "jesus",
    "christ",
    "i",
];

/// Whether one of these replies calls somebody by a word that is nobody's name, and it
/// comes twice in them. `names` are the names and their single words, in small letters.
pub(crate) fn is_in_use<'a>(replies: impl Iterator<Item = &'a str>, names: &[String]) -> bool {
    // How often, and whether it ever stood behind a comma. In front of one, "Yes" and
    // "Well" look the same.
    let mut used: HashMap<String, (usize, bool)> = HashMap::new();
    for reply in replies {
        for said in in_quotes(reply) {
            for (word, is_sure) in addressed(said) {
                let of_it = used.entry(word).or_default();
                of_it.0 += 1;
                of_it.1 |= is_sure;
            }
        }
    }
    used.into_iter().any(|(word, (times, is_sure))| {
        times > 1 && is_sure && !names.contains(&word) && !TITLES.contains(&word.as_str())
    })
}

/// Those whom a text calls by a nickname, with the place of the first one. Only with a
/// capital, or "a red coat" would call Red. One that two people share, or that is also
/// somebody's name, says nothing about who is meant. `names` are in small letters.
pub(crate) fn called<K: Copy>(
    text: &str,
    people: &[(K, &[String])],
    names: &[String],
) -> Vec<(usize, K)> {
    let small = |name: &String| name.trim().to_lowercase();
    let mut owners: HashMap<String, usize> = HashMap::new();
    for (_, own) in people {
        let mut own: Vec<String> = own.iter().map(small).collect();
        own.sort_unstable();
        own.dedup();
        for name in own {
            *owners.entry(name).or_default() += 1;
        }
    }
    let is_clear = |name: &&String| {
        let name = small(name);
        owners.get(&name) == Some(&1) && !names.contains(&name)
    };
    let people = people.iter().filter_map(|(who, own)| {
        let own = own.iter().filter(is_clear);
        let found = own.filter_map(|name| find_word(text, &with_a_capital(name.trim())));
        found.min().map(|at| (at, *who))
    });
    people.collect()
}

/// With a capital, as above, whoever else has the same one.
pub(crate) fn has_one_of(text: &str, nicknames: &[String]) -> bool {
    nicknames.iter().any(|name| {
        let name = name.trim();
        !name.is_empty() && find_word(text, &with_a_capital(name)).is_some()
    })
}

fn with_a_capital(name: &str) -> String {
    let mut letters = name.chars();
    let first = letters.next().into_iter().flat_map(char::to_uppercase);
    first.chain(letters).collect()
}

/// Whether a word of a name stands in the text as a name. Not where a sentence begins with
/// it and goes on, because "Will you come?" names nobody.
pub(crate) fn is_named(text: &str, word: &str) -> bool {
    let mut rest = text;
    while let Some(at) = find_word(rest, word) {
        let (before, after) = (&rest[..at], &rest[at + word.len()..]);
        let begins = match before.trim_end().chars().next_back() {
            Some(last) => matches!(last, '.' | '!' | '?' | '…' | ':' | '"' | '“' | '„' | '«'),
            None => true,
        };
        if !begins || !after.starts_with(' ') {
            return true;
        }
        rest = after;
    }
    false
}

/// What is said out loud.
pub(crate) fn in_quotes(text: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut from = None;
    for (at, c) in text.char_indices() {
        let is_open = from.is_some();
        match c {
            '"' if !is_open => from = Some(at + 1),
            '“' | '„' | '«' if !is_open => from = Some(at + c.len_utf8()),
            // A quote that was never closed ends with its line.
            '"' | '“' | '”' | '»' | '\n' => {
                if let Some(from) = from.take() {
                    parts.push(&text[from..at]);
                }
            }
            _ => {}
        }
    }
    parts.extend(from.map(|from| &text[from..]));
    parts
}

/// One or two words with a capital that stand by themselves between marks, in small
/// letters, and whether a comma is in front of them.
fn addressed(said: &str) -> Vec<(String, bool)> {
    let mut found = Vec::new();
    let mut behind_comma = false;
    let is_mark = |c: char| ",.!?;:…—–".contains(c);
    for part in said.split_inclusive(is_mark) {
        let words: Vec<&str> = part.trim_end_matches(is_mark).split_whitespace().collect();
        let is_name = |word: &&str| word.chars().next().is_some_and(char::is_uppercase);
        if (1..=2).contains(&words.len()) && words.iter().all(is_name) {
            found.push((words.join(" ").to_lowercase(), behind_comma));
        }
        behind_comma = part.ends_with(',');
    }
    found
}

/// What stands in front of a name without a comma when somebody is greeted.
const GREETINGS: [&str; 21] = [
    "good",
    "morning",
    "evening",
    "afternoon",
    "night",
    "hi",
    "hello",
    "hey",
    "oh",
    "ah",
    "yes",
    "no",
    "ok",
    "okay",
    "thanks",
    "thank",
    "you",
    "sorry",
    "bye",
    "goodbye",
    "dear",
];
/// With these after a name, somebody is talked about.
const ABOUT: [&str; 9] = [
    "she", "he", "they", "her", "his", "him", "their", "them", "who",
];

/// What stands by itself in spoken words as a name does when somebody is called, as in
/// "Morning, Rona." and "Rona?". Not where people are counted up or asked about: that
/// one of them comes is worse than that one does not.
pub(crate) fn calls_in(text: &str) -> Vec<String> {
    let is_mark = |c: char| ",.!?;:…—–".contains(c);
    let is_name = |word: &&str| word.chars().next().is_some_and(char::is_uppercase);
    let mut found = Vec::new();
    for said in in_quotes(text) {
        let parts: Vec<&str> = said.split_inclusive(is_mark).collect();
        let words = |at: usize| -> Vec<&str> {
            let part = parts.get(at).copied().unwrap_or_default();
            part.trim_end_matches(is_mark).split_whitespace().collect()
        };
        for at in 0..parts.len() {
            let mut name = words(at);
            let greeted = name
                .iter()
                .take_while(|word| GREETINGS.contains(&word.to_lowercase().as_str()))
                .count();
            // "No" can be a name too.
            if greeted < name.len() {
                name.drain(..greeted);
            }
            if name.is_empty() || name.len() > 3 || !name.iter().all(is_name) {
                continue;
            }
            let next = words(at + 1);
            let next = next.first().map(|word| word.to_lowercase());
            let is_about = next.is_some_and(|word| ABOUT.contains(&word.as_str()));
            let before = at.checked_sub(1).map(|at| (parts[at], words(at)));
            // "Who did it? Rona?" and "Wren, Rona, and Osric".
            let is_answer = parts[at].ends_with('?')
                && before.as_ref().is_some_and(|(part, _)| part.ends_with('?'));
            let is_counted = before.as_ref().is_some_and(|(part, words)| {
                let last = words.last().filter(|word| is_name(word));
                let greets = |word: &&str| GREETINGS.contains(&word.to_lowercase().as_str());
                part.ends_with(',') && last.is_some_and(|word| !greets(word))
            });
            if !is_about && !is_answer && !is_counted {
                found.push(name.join(" "));
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sees(replies: &[&str]) -> bool {
        let names = ["samuel reyes", "samuel", "reyes"].map(str::to_owned);
        is_in_use(replies.iter().copied(), &names)
    }

    #[test]
    fn a_nickname_is_what_somebody_is_called_twice() {
        for replies in [
            &[
                "\"Well done, Sparky.\" She laughs.",
                "\"Here you are, Sparky.\"",
            ][..],
            &["\"Oh, Sparky, not again.\"", "\"Sparky, come here!\""],
            &["“Good night, Little Red.”", "„Bis morgen, Little Red!“"],
            &["\"No, Kit. Never, Kit.\""],
        ] {
            assert!(sees(replies), "{replies:?}");
        }
    }

    #[test]
    fn a_nickname_calls_the_one_person_who_has_it() {
        let own = [&["red", "Kit"][..], &["Kit", "Boss", "Ilse"], &[]];
        let own = own.map(|all| all.iter().map(|one| (*one).to_owned()).collect::<Vec<_>>());
        let people: Vec<(usize, &[String])> = own.iter().map(Vec::as_slice).enumerate().collect();
        let calls = |text: &str| -> Vec<usize> {
            let found = called(text, &people, &["ilse".to_owned()]);
            found.into_iter().map(|(_, who)| who).collect()
        };
        assert_eq!(calls("\"Red, come here!\""), [0]);
        assert_eq!(calls("Boss and Red nod."), [0, 1]);
        assert!(calls("A red coat, a boss, Reds.").is_empty());
        // Of two people, and a name of somebody else.
        assert!(calls("Kit and Ilse nod.").is_empty());
    }

    #[test]
    fn a_word_that_begins_a_sentence_is_no_name() {
        for text in [
            "Oh, Will.",
            "Will! Come here.",
            "Is Will in?",
            "Yes. Will?",
            "Will’s boat.",
        ] {
            assert!(is_named(text, "Will"), "{text}");
        }
        for text in [
            "Will you come?",
            "Yes. Will you?",
            "I will.",
            "Willow, wait.",
            "",
        ] {
            assert!(!is_named(text, "Will"), "{text}");
        }
        assert!(is_named("Will you ask Will?", "Will"));
    }

    #[test]
    fn nothing_else_is_taken_for_one() {
        for replies in [
            // Once is no habit.
            &["\"Well done, Sparky.\""][..],
            &[
                "\"Hello, Samuel.\"",
                "\"Bye, Samuel.\"",
                "\"Yes, Samuel Reyes.\"",
            ],
            &[
                "\"Yes, please.\"",
                "\"Yes, of course.\"",
                "\"Well, no.\"",
                "\"Well, yes.\"",
            ],
            &[
                "\"Yes, Captain.\"",
                "\"No, Captain.\"",
                "\"Oh, God.\"",
                "\"Oh, God!\"",
            ],
            // Told and not said.
            &["She waves at him, Sparky.", "He nods, Sparky."],
            &["\"I went to Harl on Monday.\"", "\"Is Harl far?\""],
            &[],
        ] {
            assert!(!sees(replies), "{replies:?}");
        }
    }
}
