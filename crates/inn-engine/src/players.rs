//! What another person in the story wrote, made safe for a prompt. It could pose
//! as one of our notes and headings, as an instruction of the user's, or as
//! somebody else's message. Only for the prompt: what is stored stays as it is.

use inn_protocol::{Piece, Private};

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

/// Without macros but for the names, or one could put brackets together again.
fn without_macros(text: &str) -> String {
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
        assert_eq!(plain_name("# Tom ((the  host))"), "Tom (the host)");
        assert_eq!(plain_name("# # Tom"), "Tom");
        let macros = "({{random::(::(}}{{char}}, {{{{user}}}}, {{user}}";
        assert_eq!(
            without_macros(macros),
            "({random::(::(}}{{char}}, {user}}}}, {{user}}"
        );
    }
}
