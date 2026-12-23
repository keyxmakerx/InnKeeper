//! `{{user}}`-style placeholders found in cards and lorebooks.

use std::borrow::Cow;
use std::collections::HashMap;

use crate::private_debug;
use crate::random::Random;

/// Placeholders inside placeholders are followed this far.
const MAX_NESTING: usize = 8;

/// Values for the placeholders in one piece of text.
#[derive(Clone)]
pub struct Macros {
    /// The character the text belongs to.
    pub char: String,
    pub user: String,
    /// Changes every turn, for `{{random}}` and `{{roll}}`.
    pub turn_seed: u32,
    /// Fixed for a roleplay, so `{{pick}}` keeps its answer.
    pub chat_seed: u32,
}

private_debug!(Macros);

impl Macros {
    /// Replaces the placeholders in `text`. Values put in are not read again,
    /// so a name that looks like a placeholder does nothing. Unknown
    /// placeholders are left as they are.
    pub fn expand(&self, text: &str) -> String {
        let mut random = Random::from_text(self.turn_seed, text);
        self.expand_with(text, None, &mut random)
    }

    /// Also replaces `{{original}}`, which stands for the text a card's own
    /// instructions take the place of.
    pub fn expand_over(&self, text: &str, original: &str) -> String {
        let mut random = Random::from_text(self.turn_seed, text);
        self.expand_with(text, Some(original), &mut random)
    }

    fn expand_with(&self, text: &str, original: Option<&str>, random: &mut Random) -> String {
        let pairs = pairs(text);
        self.part(text, 0, text.len(), &pairs, original, random, 0)
    }

    #[allow(clippy::too_many_arguments)]
    fn part(
        &self,
        text: &str,
        start: usize,
        end: usize,
        pairs: &HashMap<usize, usize>,
        original: Option<&str>,
        random: &mut Random,
        nesting: usize,
    ) -> String {
        let mut out = String::with_capacity(end - start);
        let mut at = start;
        while let Some(next) = text[at..end].find(['{', '<']).map(|i| i + at) {
            out.push_str(&text[at..next]);
            let rest = &text[next..end];
            if let Some((length, value)) = self.angle_name(rest) {
                out.push_str(value);
                at = next + length;
                continue;
            }
            if let Some(&close) = pairs.get(&next).filter(|_| nesting < MAX_NESTING) {
                let inner = self.part(text, next + 2, close, pairs, original, random, nesting + 1);
                match self.value(&inner, original, random) {
                    Some(value) => out.push_str(&value),
                    None => {
                        out.push_str("{{");
                        out.push_str(&inner);
                        out.push_str("}}");
                    }
                }
                at = close + 2;
                continue;
            }
            out.push_str(&rest[..1]);
            at = next + 1;
        }
        out.push_str(&text[at..end]);
        out
    }

    /// The older `<USER>` form.
    fn angle_name(&self, rest: &str) -> Option<(usize, &str)> {
        [
            ("<user>", &self.user),
            ("<bot>", &self.char),
            ("<char>", &self.char),
        ]
        .into_iter()
        .find(|(name, _)| {
            rest.get(..name.len())
                .is_some_and(|start| start.eq_ignore_ascii_case(name))
        })
        .map(|(name, value)| (name.len(), value.as_str()))
    }

    fn value(&self, inner: &str, original: Option<&str>, random: &mut Random) -> Option<String> {
        if is_note(inner) {
            return Some(String::new());
        }
        let (name, argument) = match inner.split_once(':') {
            // Both {{random:a,b}} and {{random::a::b}} are in use.
            Some((name, argument)) => (name, Some(argument)),
            None => (inner, None),
        };
        let name = name.trim().to_ascii_lowercase();
        match (name.as_str(), argument) {
            ("char", None) => Some(self.char.clone()),
            ("user", None) => Some(self.user.clone()),
            ("original", None) => original.map(str::to_owned),
            ("newline", None) => Some("\n".to_owned()),
            ("random", Some(argument)) => Some(choose(argument, random)),
            ("pick", Some(argument)) => Some(choose(
                argument,
                &mut Random::from_text(self.chat_seed, argument),
            )),
            ("roll", Some(argument)) => {
                let sides = argument.trim_matches([':', ' ']).to_ascii_lowercase();
                let sides: u32 = sides.strip_prefix('d').unwrap_or(&sides).parse().ok()?;
                (sides > 0).then(|| (random.below(sides as usize) + 1).to_string())
            }
            ("reverse", Some(argument)) => Some(argument.chars().rev().collect()),
            _ => None,
        }
    }
}

/// A note of the author's own, which no AI reads: `{{// }}`, `{{comment: }}` or
/// `{{hidden_key: }}`. `inner` is what stands between the brackets.
fn is_note(inner: &str) -> bool {
    let name = inner.split_once(':').map(|(name, _)| name.trim());
    inner.trim_start().starts_with("//")
        || name.is_some_and(|name| {
            ["comment", "hidden_key"]
                .iter()
                .any(|note| name.eq_ignore_ascii_case(note))
        })
}

/// The text without the author's own notes, and with every other placeholder as it
/// stands. For a question to an AI that is asked beside the replies. Whoever expands
/// the text does not need it.
pub(crate) fn without_notes(text: &str) -> Cow<'_, str> {
    if !text.contains("{{") {
        return Cow::Borrowed(text);
    }
    let pairs = pairs(text);
    let mut out = String::with_capacity(text.len());
    // Up to where the text is copied or left out, and where to look on.
    let (mut done, mut at) = (0, 0);
    while let Some(open) = text[at..].find('{').map(|i| i + at) {
        at = open + 1;
        let close = pairs.get(&open);
        if let Some(&close) = close.filter(|close| is_note(&text[open + 2..**close])) {
            out.push_str(&text[done..open]);
            done = close + 2;
            at = done;
        }
    }
    if done == 0 {
        return Cow::Borrowed(text);
    }
    out.push_str(&text[done..]);
    Cow::Owned(out)
}

/// Matches each `{{` with its `}}` in one pass, so that a file full of open
/// brackets costs no more than any other.
fn pairs(text: &str) -> HashMap<usize, usize> {
    let bytes = text.as_bytes();
    let (mut open, mut pairs) = (Vec::new(), HashMap::new());
    let mut at = 0;
    while at + 1 < bytes.len() {
        match &bytes[at..at + 2] {
            b"{{" => {
                open.push(at);
                at += 2;
            }
            b"}}" => {
                if let Some(start) = open.pop() {
                    pairs.insert(start, at);
                }
                at += 2;
            }
            _ => at += 1,
        }
    }
    pairs
}

fn choose(argument: &str, random: &mut Random) -> String {
    let options: Vec<String> = match argument.strip_prefix(':') {
        Some(list) if list.contains("::") => list.split("::").map(str::to_owned).collect(),
        list => list
            .unwrap_or(argument)
            .replace("\\,", "\0")
            .split(',')
            .map(|option| option.replace('\0', ","))
            .collect(),
    };
    options[random.below(options.len())].trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn macros() -> Macros {
        Macros {
            char: "Ilse".into(),
            user: "Sam".into(),
            turn_seed: 1,
            chat_seed: 2,
        }
    }

    #[test]
    fn replaces_names_in_every_form() {
        assert_eq!(
            macros().expand("{{char}} and {{USER}}, <BOT> and <user>. {{ char }}"),
            "Ilse and Sam, Ilse and Sam. Ilse"
        );
    }

    #[test]
    fn leaves_everything_else_alone() {
        for text in [
            "{{unknown}} {{",
            "}} {a} <b> <",
            "{{original}}",
            "é{{é}}<é",
            "",
        ] {
            assert_eq!(macros().expand(text), text);
        }
        assert_eq!(macros().expand("{{x {{char}}}}"), "{{x Ilse}}");
    }

    #[test]
    fn values_are_not_read_again() {
        let tricky = Macros {
            user: "{{char}}".into(),
            ..macros()
        };
        assert_eq!(tricky.expand("{{user}}"), "{{char}}");
    }

    #[test]
    fn chooses_rolls_and_hides() {
        let m = macros();
        for _ in 0..20 {
            assert!(["a,b", "Ilse"].contains(&m.expand("{{random:a\\,b,{{char}}}}").as_str()));
            assert!(["x", "y z"].contains(&m.expand("{{random::x::y z}}").as_str()));
        }
        let roll: u32 = m.expand("{{roll:d6}}").parse().unwrap();
        assert!((1..=6).contains(&roll));
        assert_eq!(m.expand("{{roll:0}}"), "{{roll:0}}");
        assert_eq!(m.expand("a{{// note}}{{comment: b}}{{hidden_key:c}}"), "a");
        assert_eq!(m.expand("{{reverse:Hello}}"), "olleH");
        assert_eq!(m.expand_over("{{original}}!", "Be kind"), "Be kind!");
    }

    #[test]
    fn only_notes_are_taken_out() {
        for (text, left) in [
            (
                "a{{// note}}b{{Comment : {{user}} c}} {{hidden_key:d}}",
                "ab ",
            ),
            (
                "{{user}} {{// é {{// in}} it}}and {{pick:a,b}}",
                "{{user}} and {{pick:a,b}}",
            ),
            ("{{pick:a{{// b}},c}}", "{{pick:a,c}}"),
            ("{{comment}} {{// open", "{{comment}} {{// open"),
            ("https://a.example {a: b}", "https://a.example {a: b}"),
        ] {
            assert_eq!(without_notes(text), left);
            // No reply is told more.
            assert_eq!(macros().expand(text), macros().expand(left));
        }
        let nested = format!("{}{}", "{{".repeat(50_000), "}}".repeat(50_000));
        assert_eq!(without_notes(&nested), nested);
    }

    #[test]
    fn pick_is_the_same_every_turn() {
        let text = "{{pick:1,2,3,4,5,6,7,8,9}}";
        let first = macros().expand(text);
        for turn_seed in 0..20 {
            assert_eq!(
                Macros {
                    turn_seed,
                    ..macros()
                }
                .expand(text),
                first
            );
        }
    }

    #[test]
    fn hostile_nesting_is_cheap() {
        let open = "{{".repeat(200_000);
        assert_eq!(macros().expand(&open), open);
        let nested = format!("{}{}", "{{".repeat(50_000), "}}".repeat(50_000));
        assert_eq!(macros().expand(&nested), nested);
    }
}
