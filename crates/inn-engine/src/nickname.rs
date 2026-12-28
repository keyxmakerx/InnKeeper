//! Notices that somebody goes by a nickname, so that a reply can be told when the real
//! name fits better. Models copy what the last replies did, and say "Oh, Sparky" at a
//! funeral too.

use std::collections::HashMap;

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
