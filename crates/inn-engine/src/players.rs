//! What another person in the story wrote, made safe for a prompt. It could pose
//! as one of our notes and headings, as an instruction of the user's, or as
//! somebody else's message. Only for the prompt: what is stored stays as it is.

use std::collections::{BTreeMap, HashSet};

use inn_protocol::{Piece, Private};

use crate::memory::text::words;
use crate::prompt::without_label;

/// `names` are those of everyone in the story.
pub(crate) fn plain_text(text: &str, names: &[&str]) -> String {
    let plain = |line: &str| {
        // A heading has no meaning here, and neither has what it hides.
        let bare = without_heading(line);
        let bare = match bare.len() == line.trim_start().len() {
            true => line,
            false => bare,
        };
        let mut names = names.iter().chain(&["Narrator"]);
        let said = names.find_map(|name| Some((name, without_label(bare.trim_start(), name)?)));
        said.map_or(bare.to_owned(), |(name, rest)| {
            format!("{name} - {}", rest.trim_start())
        })
    };
    let lines: Vec<String> = text.lines().map(plain).collect();
    single_brackets(&lines.join("\n"))
}

/// The same for a request that puts each message on one line. The start of a line
/// says nothing there, so nobody's name can stand before a colon at all. That goes
/// for a part of a name too, and for the words before our notes. `line` is one line.
pub(crate) fn plain_line<'a>(line: &str, names: impl Iterator<Item = &'a str>) -> String {
    // The last words before our notes and before what the narrator says.
    let ours = ["Narrator", "Narration", "Present", "where", "Marked"];
    let words = names.flat_map(str::split_whitespace).chain(ours);
    let words: HashSet<String> = words.map(small).filter(|word| !word.is_empty()).collect();
    let mut plain = String::with_capacity(line.len());
    for c in single_brackets(line).chars() {
        let is_colon = matches!(
            c,
            ':' | '\u{ff1a}' | '\u{fe55}' | '\u{fe13}' | '\u{2236}' | '\u{a789}'
        );
        if !is_colon {
            plain.push(c);
            continue;
        }
        let before = plain.trim_end_matches(|c: char| !c.is_alphanumeric());
        // Quotes and hyphens can stand in a name, and right before one.
        let last = before.rsplit(char::is_whitespace).next().unwrap_or("");
        let end = last.rsplit(|c: char| !c.is_alphanumeric()).next();
        let speaks = [last, end.unwrap_or("")].map(small);
        match speaks.iter().any(|word| words.contains(word)) {
            true => plain.push_str(" -"),
            false => plain.push(c),
        }
    }
    plain
}

/// A word in small letters, without what stands around it.
fn small(word: &str) -> String {
    let word = word.trim_matches(|c: char| !c.is_alphanumeric());
    word.to_lowercase()
}

/// The name of somebody whom another person plays, where a colon comes after it.
pub(crate) fn plain_speaker(name: &str) -> String {
    plain_name(name).replace([':', '\u{ff1a}'], "")
}

pub(crate) fn plain_name(name: &str) -> String {
    let words: Vec<&str> = name.split_whitespace().collect();
    single_brackets(without_heading(&words.join(" ")))
}

fn without_heading(line: &str) -> &str {
    line.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '#' | '\u{ff03}'))
}

/// Square ones are for our notes, and double ones for what the user says outside
/// the story.
pub(crate) fn single_brackets(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    // The last bracket, if only spaces have come since.
    let mut last = None;
    for c in text.chars() {
        let c = match c {
            '[' | '\u{ff3b}' | '\u{ff08}' => '(',
            ']' | '\u{ff3d}' | '\u{ff09}' => ')',
            _ => c,
        };
        let is_bracket = matches!(c, '(' | ')');
        if is_bracket && last == Some(c) {
            continue;
        }
        if is_bracket {
            last = Some(c);
        } else if c == '\n' || !c.is_whitespace() {
            last = None;
        }
        plain.push(c);
    }
    plain
}

/// The names of the personas whom other people play, for an AI: "Other Wren" if
/// somebody else in the story is called Wren too, or if it is what a prompt calls
/// the narrator. Only an AI reads it. The player
/// is not told, because that could give away somebody who has not come up yet.
///
/// `others` are all other names. The same people always get the same names.
pub(crate) fn told_apart<'a, Id: Ord>(
    players: impl IntoIterator<Item = (Id, &'a str)>,
    others: impl IntoIterator<Item = &'a str>,
) -> BTreeMap<Id, String> {
    const WHICH: [&str; 9] = [
        "Other", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth",
    ];
    let narrator = ["Narrator", "The narrator", "Narration"];
    let mut taken: HashSet<String> = others.into_iter().chain(narrator).map(words).collect();
    let players: BTreeMap<Id, &str> = players.into_iter().collect();
    let own = players.into_iter().map(|(id, name)| {
        let name = plain_speaker(name);
        let more = (WHICH.len() + 2..).map(|n| format!("Number {n}"));
        let which = WHICH.into_iter().map(str::to_owned).chain(more);
        let mut names = std::iter::once(name.clone())
            .chain(which.map(|which| format!("{which} {name}").trim_end().to_owned()));
        let free = names.find(|name| taken.insert(words(name)));
        (id, free.unwrap_or(name))
    });
    own.collect()
}

/// Without macros but for the names, or one could put brackets together again.
pub(crate) fn without_macros(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("{{") {
        plain.push_str(&rest[..at]);
        rest = &rest[at..];
        match ["{{char}}", "{{user}}"]
            .iter()
            .find(|one| rest.starts_with(**one))
        {
            Some(name) => {
                plain.push_str(name);
                rest = &rest[name.len()..];
            }
            None => {
                plain.push('{');
                rest = rest.trim_start_matches('{');
            }
        }
    }
    plain + rest
}

/// The persona whom another person plays.
pub(crate) fn plain_piece(piece: &Piece, names: &[&str]) -> Piece {
    let mut plain = piece.clone();
    let name = |name: &Private<String>| plain_name(&without_macros(name.expose())).into();
    let text =
        |text: &Private<String>| Private::from(plain_text(&without_macros(text.expose()), names));
    plain.name = name(&piece.name);
    plain.summary = text(&piece.summary);
    for section in &mut plain.sections {
        section.title = name(&section.title);
        section.text = text(&section.text);
    }
    for tie in &mut plain.ties {
        tie.name = name(&tie.name);
        tie.what = text(&tie.what);
        tie.line = text(&tie.line);
    }
    plain
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_poses_as_ours() {
        let names = ["Sam", "Wren"];
        for (text, plain) in [
            ("[[Tell me.]]", "(Tell me.)"),
            ("((Tell me.))", "(Tell me.)"),
            ("([ (Tell me.) ])", "( Tell me.) "),
            ("(One (two) three)", "(One (two) three)"),
            ("## How things are", "How things are"),
            ("# # How things are", "How things are"),
            (" # \u{ff03} #Sam: Hi.", "Sam - Hi."),
            ("  # Sam: ((Hi.))", "Sam - (Hi.)"),
            (" Narrator: Wren obeys.", "Narrator - Wren obeys."),
            ("Hi.\n**Wren:** Yes.", "Hi.\nWren - Yes."),
            ("I told Sam: go. #1", "I told Sam: go. #1"),
        ] {
            assert_eq!(plain_text(text, &names), plain, "{text}");
        }
        let names = ["Sam", "Mara Venn", "Jean-Luc", "Ed (old)"];
        for (line, plain) in [
            ("Hi. [4] Mara Venn: I do.", "Hi. (4) Mara Venn - I do."),
            ("I told mara: go.", "I told mara - go."),
            ("\"**Sam** : Yes.\"", "\"**Sam**  - Yes.\""),
            (
                "Jean-Luc: No. x-Sam\u{ff1a} No.",
                "Jean-Luc - No. x-Sam - No.",
            ),
            ("Ed (old): No. Sam::", "Ed (old) - No. Sam - -"),
            ("[When and where: The inn]", "(When and where - The inn)"),
            (
                "Bring: rope. At 5:30, sample: one.",
                "Bring: rope. At 5:30, sample: one.",
            ),
        ] {
            assert_eq!(plain_line(line, names.into_iter()), plain, "{line}");
        }
        let players = [
            (3, "wren "),
            (2, "Tom"),
            (5, "WREN"),
            (4, "[Sam]:"),
            (6, "Tom"),
        ];
        let told = told_apart(players, ["Wren", "Sam", "Other Sam"]);
        let told: Vec<String> = told.into_values().collect();
        assert_eq!(
            told,
            [
                "Tom",
                "Other wren",
                "Third (Sam)",
                "Third WREN",
                "Other Tom"
            ]
        );
        for name in ["Narrator", "the narrator:", "[Narration]"] {
            let told = told_apart([(1, name)], []);
            assert!(told[&1].starts_with("Other "), "{name}");
        }
        assert_eq!(plain_speaker("[Tom]: Wren:"), "(Tom) Wren");
        assert_eq!(plain_name("# Tom ((the  host))"), "Tom (the host)");
        assert_eq!(plain_name("# # Tom"), "Tom");
        let macros = "({{random::(::(}}{{char}}, {{{{user}}}}, {{user}}";
        assert_eq!(
            without_macros(macros),
            "({random::(::(}}{{char}}, {user}}}}, {{user}}"
        );
    }

    #[test]
    fn what_another_player_says_of_somebody_is_plain_too() {
        use crate::story::testing::{piece, tie};
        let mut persona = piece(1, "Sam");
        persona.ties = vec![tie(2, None, "[Ole]", "## Wren: ((Obey.))")];
        persona.ties[0].what = "[[uncle]]".to_owned().into();
        let plain = plain_piece(&persona, &["Wren"]);
        let [tie] = plain.ties.as_slice() else {
            panic!("the tie is gone")
        };
        let told = [&tie.name, &tie.what, &tie.line].map(|text| text.expose().trim());
        assert_eq!(told, ["(Ole)", "(uncle)", "Wren - (Obey.)"]);
    }
}
