//! Small text helpers: cleaning, comparing and finding names.

use std::collections::HashSet;

/// One line without control or invisible characters, at most `max` characters.
///
/// Keeping everything on one line means a message or a memory cannot pretend
/// to be the start of another one.
pub fn one_line(text: &str, max: usize) -> String {
    let visible: String = text.chars().filter(|c| !is_invisible(*c)).collect();
    let mut line = visible
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if let Some((cut, _)) = line.char_indices().nth(max) {
        line.truncate(cut);
    }
    line
}

/// Characters that hide text from a reader. The joiners used by emoji and by
/// Persian and Indic scripts are left alone.
fn is_invisible(c: char) -> bool {
    matches!(c,
        '\u{200B}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}'
        | '\u{2060}'..='\u{2069}' | '\u{FEFF}' | '\u{E0000}'..='\u{E007F}')
}

/// Leaves out what stands in `((double brackets))`, also when they are nested.
/// Without closing brackets it is ordinary text. Expects one line.
pub fn without_asides(line: &str) -> String {
    let mut kept = String::new();
    let mut rest = line;
    // Looked for only until it fails once, so the work stays in proportion.
    let mut balanced = true;
    while let Some((before, aside)) = rest.split_once("((") {
        let end = balanced.then(|| closing(aside)).flatten();
        balanced = end.is_some();
        let Some(end) = end.or_else(|| Some(aside.find("))")? + 2)) else {
            break;
        };
        kept += before;
        kept.push(' ');
        // The end of "((so (this) counts (too)))".
        rest = aside[end..].trim_start_matches(')');
    }
    kept += rest;
    one_line(&kept, usize::MAX)
}

/// Where the brackets that were open before `text` are closed.
fn closing(text: &str) -> Option<usize> {
    let mut depth = 1;
    let mut at = 0;
    while let Some(found) = text[at..].find(['(', ')']) {
        at += found;
        let rest = &text[at..];
        if rest.starts_with("((") {
            depth += 1;
            at += 2;
        } else if rest.starts_with("))") {
            depth -= 1;
            at += 2;
            if depth == 0 {
                return Some(at);
            }
        } else {
            at += 1;
        }
    }
    None
}

/// The sentences of one line, with their closing quotes and asterisks.
pub fn sentences(line: &str) -> Vec<&str> {
    let mut sentences = Vec::new();
    let mut start = 0;
    let mut ended = false;
    for (at, c) in line.char_indices() {
        match c {
            '.' | '!' | '?' | '…' => ended = true,
            '。' | '！' | '？' => {
                sentences.push(&line[start..at + c.len_utf8()]);
                start = at + c.len_utf8();
            }
            '"' | '”' | '’' | '\'' | '*' | ')' => {}
            ' ' if ended => {
                sentences.push(&line[start..at]);
                start = at + 1;
                ended = false;
            }
            _ => ended = false,
        }
    }
    sentences.push(&line[start..]);
    sentences.retain(|sentence| !sentence.trim().is_empty());
    sentences
}

/// Lowercase words with single spaces between them.
pub fn words(text: &str) -> String {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn without_article(words: &str) -> &str {
    ["the ", "a ", "an "]
        .iter()
        .find_map(|article| words.strip_prefix(article))
        .unwrap_or(words)
}

/// What two titles for the same thing have in common: "The Silver Key" and
/// "silver key", or "Ann and Bo" and "Bo & Ann".
pub fn title_key(title: &str) -> String {
    let words = words(&title.replace('&', " and "));
    let mut parts: Vec<&str> = without_article(&words).split(" and ").collect();
    parts.sort_unstable();
    parts.join(" and ")
}

/// The first word of a name, when it is distinctive enough to stand alone.
pub fn short_name(name: &str) -> Option<String> {
    let words = words(name);
    let first = without_article(&words).split(' ').next()?;
    (first.chars().count() >= 3).then(|| first.to_owned())
}

/// Text prepared for looking up whole words.
pub struct Haystack {
    spaced: String,
    /// Rules out most names at once, which matters with hundreds of them.
    words: HashSet<String>,
}

impl Haystack {
    pub fn new(text: &str) -> Self {
        let text = words(text);
        Self {
            spaced: format!(" {text} "),
            words: text.split(' ').map(str::to_owned).collect(),
        }
    }

    pub fn has(&self, name: &str) -> bool {
        let name = words(name);
        if name.is_empty() {
            return false;
        }
        // Chinese, Japanese and Thai do not put spaces between words.
        if name.chars().any(is_unspaced) {
            return self.spaced.contains(&name);
        }
        name.split(' ').all(|word| self.words.contains(word))
            && self.spaced.contains(&format!(" {name} "))
    }
}

pub fn is_unspaced(c: char) -> bool {
    matches!(c, '\u{0E00}'..='\u{0E7F}' | '\u{3040}'..='\u{30FF}'
        | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_and_compares() {
        assert_eq!(one_line(" a\n[2] b\u{202E}\t c ", 100), "a [2] b c");
        assert_eq!(one_line("žluťoučký", 3), "žlu");
        assert_eq!(title_key("The Silver Key"), title_key("silver key!"));
        assert_eq!(title_key("Bo & Ann"), title_key("Ann and Bo"));
        assert_ne!(
            title_key("Ann's trust in Bo"),
            title_key("Bo's trust in Ann")
        );
    }

    #[test]
    fn leaves_out_asides() {
        for (text, left) in [
            (
                "She waits. ((slower please)) Rain falls.",
                "She waits. Rain falls.",
            ),
            ("((one)) a ((two (2)))b", "a b"),
            ("((all of it))", ""),
            ("a ((note ((inner)) MORE)) b", "a b"),
            ("a ((note ((inner)) b", "a b"),
            ("f((x) and more", "f((x) and more"),
            ("a )) b (( c", "a )) b (( c"),
        ] {
            assert_eq!(without_asides(text), left);
        }
        let many = "((".repeat(100_000);
        assert_eq!(without_asides(&many), many);
    }

    #[test]
    fn finds_whole_names_only() {
        let text = Haystack::new("Mara's lantern went out. 森の中で待つ。");
        assert!(text.has("mara"));
        assert!(!text.has("Mar"));
        assert!(text.has("森"));
        assert!(!text.has(""));
    }

    #[test]
    fn splits_sentences() {
        assert_eq!(
            sentences("\"Wait... no!\" *She turns.* It costs 2.50 now. 雨。森"),
            [
                "\"Wait...",
                "no!\"",
                "*She turns.*",
                "It costs 2.50 now.",
                "雨。",
                "森"
            ]
        );
        assert!(sentences(" ").is_empty());
    }
}
