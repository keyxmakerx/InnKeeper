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

fn is_unspaced(c: char) -> bool {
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
    fn finds_whole_names_only() {
        let text = Haystack::new("Mara's lantern went out. 森の中で待つ。");
        assert!(text.has("mara"));
        assert!(!text.has("Mar"));
        assert!(text.has("森"));
        assert!(!text.has(""));
    }
}
