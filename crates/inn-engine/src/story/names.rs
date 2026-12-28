//! Taking a persona's name out of a story that is shared. No rule finds every
//! form of a name, so [`Names::left_in`] also says where a part of it still is.

use inn_protocol::text::only_what_shows;
use inn_protocol::*;
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;
use uuid::Uuid;

/// What a persona is called.
#[derive(Default)]
pub struct Names {
    /// As written, the longest first.
    pub whole: Vec<String>,
    /// First names, where there is more than one part.
    first: Vec<String>,
    /// Every part of every name, as [`folded`] writes it.
    parts: Vec<String>,
}

crate::private_debug!(Names);

impl Names {
    /// The record may have been renamed or deleted since, so the names on the
    /// messages count too.
    pub fn of(id: Uuid, personas: &[Piece], messages: &[SavedMessage]) -> Self {
        let mut names = Self::default();
        for name in names_of(id, personas, messages) {
            if names.whole.contains(&name) {
                continue;
            }
            let parts = parts_of(&name);
            if let Some(first) = parts.first()
                && *first != name
                && first.chars().count() > 2
            {
                names.first.push((*first).to_owned());
            }
            let longer = parts.iter().filter(|part| part.chars().count() > 1);
            names.parts.extend(longer.map(|part| folded(part)));
            names.parts.push(folded(&name));
            names.whole.push(name);
        }
        // Only whole: "Little" of "Little Red" is a word like any other.
        let piece = personas.iter().find(|piece| piece.id == id);
        for name in piece.iter().flat_map(|piece| &piece.nicknames) {
            let name = only_what_shows(name.expose()).trim().to_owned();
            if !name.is_empty() && !names.whole.contains(&name) {
                names.parts.push(folded(&name));
                names.whole.push(name);
            }
        }
        names
            .whole
            .sort_by_key(|name| std::cmp::Reverse(name.len()));
        names.parts.sort();
        names.parts.dedup();
        names
    }

    /// Puts [`USER_MARK`] in place of each name.
    pub fn replaced(&self, text: &str) -> String {
        let mut text = text.to_owned();
        for name in self.whole.iter().chain(&self.first) {
            // Not in lower case, because "will" and "rose" are words too.
            let straight = name.replace(APOSTROPHES, "'");
            let curly = name.replace(APOSTROPHES, "’");
            let capitals = [straight.to_uppercase(), curly.to_uppercase()];
            for form in [name.clone(), straight, curly].into_iter().chain(capitals) {
                // Not inside a mark, for somebody called "user".
                let between = text.split(USER_MARK);
                let between: Vec<String> = between
                    .map(|text| replace_word(text, &form, USER_MARK))
                    .collect();
                text = between.join(USER_MARK);
            }
        }
        text
    }

    /// JSON pointers to every text of a share that still holds a part of a name.
    pub fn left_in(&self, share: &Share) -> Vec<String> {
        let mut found = Vec::new();
        if !self.parts.is_empty()
            && let Ok(json) = serde_json::to_value(share)
        {
            self.look(&json, &mut String::new(), &mut found);
        }
        found
    }

    /// Looks into every field, so that a new one cannot be forgotten. Skips only
    /// what holds a word of the format.
    fn look(&self, value: &Value, at: &mut String, found: &mut Vec<String>) {
        let length = at.len();
        match value {
            Value::String(text) => {
                // The mark is not somebody called "User".
                let text = folded(&text.replace(USER_MARK, " "));
                if self.parts.iter().any(|part| holds(&text, part)) {
                    found.push(at.clone());
                }
            }
            Value::Array(all) => {
                let is_format = at.ends_with("/blocks");
                for (index, one) in all.iter().enumerate() {
                    if is_format && one.is_string() {
                        continue;
                    }
                    at.push('/');
                    at.push_str(&index.to_string());
                    self.look(one, at, found);
                    at.truncate(length);
                }
            }
            Value::Object(fields) => {
                let is_stamp = fields.contains_key("time");
                for (field, one) in fields {
                    let is_format = FORMAT_WORDS.contains(&&**field) && one.is_string();
                    if field == "pictures" || (is_format && !is_stamp) {
                        continue;
                    }
                    at.push('/');
                    at.push_str(field);
                    self.look(one, at, found);
                    at.truncate(length);
                }
            }
            _ => {}
        }
    }
}

/// The name of a persona now, then the names on their messages.
pub fn names_of<'a>(
    id: Uuid,
    personas: &'a [Piece],
    messages: &'a [SavedMessage],
) -> impl Iterator<Item = String> + 'a {
    let piece = personas.iter().find(move |piece| piece.id == id);
    let own = messages
        .iter()
        .filter(move |one| one.from == Speaker::Persona(id));
    let all = piece.map(|piece| &piece.name).into_iter();
    all.chain(own.map(|message| &message.name))
        .map(|name| only_what_shows(name.expose()).trim().to_owned())
        .filter(|name| !name.is_empty())
}

const APOSTROPHES: [char; 4] = ['\'', '’', '‘', 'ʼ'];

/// The words of a name, without titles such as "Dr." and without small words
/// such as "the", which would be found everywhere.
fn parts_of(name: &str) -> Vec<&str> {
    let is_between =
        |c: char| !(c.is_alphanumeric() || is_combining_mark(c) || APOSTROPHES.contains(&c));
    let mut parts = Vec::new();
    let mut rest = name;
    while !rest.is_empty() {
        let (part, after) = rest.split_at(rest.find(is_between).unwrap_or(rest.len()));
        let is_title = after.starts_with('.') && after.contains(char::is_alphanumeric);
        let part = part.trim_matches(APOSTROPHES);
        if !part.is_empty() && !is_title {
            parts.push(part);
        }
        rest = after.trim_start_matches(is_between);
    }
    let is_small = |part: &str| part.starts_with(char::is_lowercase);
    // Somebody may write their whole name that way.
    if !parts.iter().all(|part| is_small(part)) {
        parts.retain(|part| !is_small(part));
    }
    parts
}

/// In lower case, with plain letters and apostrophes, however they were typed.
fn folded(text: &str) -> String {
    if text.is_ascii() {
        return text.to_lowercase();
    }
    let mut plain = String::with_capacity(text.len());
    let letters = text.nfkd().filter(|c| !is_combining_mark(*c));
    for c in letters.flat_map(char::to_lowercase) {
        // Letters that do not come apart into a plain one and an accent.
        match c {
            'ø' => plain.push('o'),
            'ł' => plain.push('l'),
            'đ' | 'ð' => plain.push('d'),
            'ħ' => plain.push('h'),
            'ı' => plain.push('i'),
            'æ' => plain.push_str("ae"),
            'œ' => plain.push_str("oe"),
            'ß' => plain.push_str("ss"),
            'þ' => plain.push_str("th"),
            c if APOSTROPHES.contains(&c) => plain.push('\''),
            c => plain.push(c),
        }
    }
    plain
}

/// Fields that hold one of a few fixed words. The place of a stamp is a text.
const FORMAT_WORDS: &[&str] = &[
    "accent",
    "again",
    "also_rule",
    "body",
    "built_in",
    "from",
    "icon",
    "importance",
    "order",
    "place",
    "reader",
    "speaks",
    "style",
    "wordiness",
];

/// Whether a part of a name stands in a text, both [`folded`]. A longer part
/// also counts inside a word, such as "robins".
fn holds(text: &str, part: &str) -> bool {
    text.contains(part) && (part.chars().count() > 3 || replace_word(text, part, "") != text)
}

/// Replaces a word or a name where it stands by itself.
fn replace_word(text: &str, word: &str, by: &str) -> String {
    let (Some(start), Some(end)) = (word.chars().next(), word.chars().next_back()) else {
        return text.to_owned();
    };
    let goes_on = |beside: Option<char>, edge: char| {
        beside.is_some_and(|c| c.is_alphanumeric() && !runs_on(c) && !runs_on(edge))
    };
    let mut out = String::with_capacity(text.len());
    let mut last = None;
    let mut rest = text;
    while let Some(at) = rest.find(word) {
        let (before, found) = rest.split_at(at);
        let after = &found[word.len()..];
        let beside = before.chars().next_back().or(last);
        let is_part = goes_on(beside, start) || goes_on(after.chars().next(), end);
        out.push_str(before);
        out.push_str(if is_part { word } else { by });
        last = Some(end);
        rest = after;
    }
    out.push_str(rest);
    out
}

/// Scripts that put no space between words, or an ending right after a name.
fn runs_on(c: char) -> bool {
    matches!(c,
        '\u{e00}'..='\u{eff}' | '\u{1000}'..='\u{109f}' | '\u{1100}'..='\u{11ff}'
        | '\u{1780}'..='\u{17ff}' | '\u{3005}' | '\u{3040}'..='\u{30ff}'
        | '\u{3130}'..='\u{318f}' | '\u{31f0}'..='\u{31ff}' | '\u{3400}'..='\u{4dbf}'
        | '\u{4e00}'..='\u{9fff}' | '\u{ac00}'..='\u{d7ff}' | '\u{f900}'..='\u{faff}'
        | '\u{ff66}'..='\u{ff9f}' | '\u{20000}'..='\u{323af}')
}

#[cfg(test)]
mod tests {
    use super::super::testing::{id, piece};
    use super::*;

    fn named(name: &str) -> Names {
        Names::of(id(1), &[piece(1, name)], &[])
    }

    #[test]
    fn a_name_is_replaced_where_it_stands_alone() {
        for (name, text, replaced) in [
            (
                "Ann",
                "Ann, Anna and Ann's Joann",
                "{{user}}, Anna and {{user}}'s Joann",
            ),
            ("Ann", "AnnAnn ANN Änn ann", "AnnAnn {{user}} Änn ann"),
            (
                "Robin Vale",
                "Robin Vale, Robin, Vale",
                "{{user}}, {{user}}, Vale",
            ),
            (
                "Dr. Mira Voss",
                "Dr. Who met Mira.",
                "Dr. Who met {{user}}.",
            ),
            ("Mi\u{200b}ra", "Mira ran.", "{{user}} ran."),
            ("佐藤ハナ", "佐藤ハナは笑った。", "{{user}}は笑った。"),
            ("민준", "민준은 웃었다.", "{{user}}은 웃었다."),
            ("user", "The user, {{user}}", "The {{user}}, {{user}}"),
            ("D'Arcy Vale", "D’Arcy, D'Arcy", "{{user}}, {{user}}"),
            ("Robin, Lady Ash", "Robin ran.", "{{user}} ran."),
            ("Robin the Fox", "the Fox, Robin", "the Fox, {{user}}"),
            ("", "Nobody", "Nobody"),
        ] {
            assert_eq!(named(name).replaced(text), replaced, "{name}");
        }
    }

    #[test]
    fn nicknames_go_with_the_name() {
        let mut robin = piece(1, "Robin Vale");
        robin.nicknames = vec!["Little Red".to_owned().into(), " ".to_owned().into()];
        let names = Names::of(id(1), &[robin], &[]);
        let text = "Little Red, a little red hat, Little John and Robin";
        let left = "{{user}}, a little red hat, Little John and {{user}}";
        assert_eq!(names.replaced(text), left);
        assert_eq!(names.whole, ["Robin Vale", "Little Red"]);
        assert!(holds(&folded("LITTLE RED ran."), &folded("Little Red")));
        assert!(names.parts.contains(&folded("Little Red")));
    }

    #[test]
    fn a_part_of_a_name_is_found_in_any_form() {
        for (name, text) in [
            ("Robin Vale", "Ms Vale"),
            ("Robin Vale", "robins"),
            ("Jo Vale", "Then Jo left."),
            ("Will", "I will."),
            ("Shay O'Brien", "Ms O’Brien"),
            ("Shay O’Brien", "Ms O'Brien"),
            ("Robin \"Red\" Vale", "Red left."),
            ("Robin 'Red' Vale", "Red left."),
            ("Robin (Fox)", "Fox left."),
            ("Robin, Lady Ash", "Robin left."),
            ("Robin/Rob", "Rob left."),
            ("Robin.", "Robin left."),
            ("mira voss", "Voss left."),
            ("Søren", "Soren left."),
            ("Łukasz", "Lukasz left."),
            ("José", "Jose\u{301} left."),
            ("Zoë", "ZOE"),
            ("민준", "민준은 웃었다."),
        ] {
            let names = named(name);
            let text = folded(text);
            assert!(names.parts.iter().any(|part| holds(&text, part)), "{text}");
        }
        for (name, text) in [
            ("Jo Vale", "a joke"),
            ("Dr. Mira", "a drink, dr. who"),
            ("Robin the Fox", "the storm"),
        ] {
            let names = named(name);
            assert!(!names.parts.iter().any(|part| holds(text, part)), "{text}");
        }
        assert!(named("").parts.is_empty());
    }
}
