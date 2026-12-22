//! Rules for text that other people will read.
//!
//! Published text is copied by people who then hand it to an AI. Characters that
//! show nothing could carry instructions that nobody sees, so they are refused.
//! Text is never corrected: it passes as it is or not at all.

/// One line of `min` to `max` characters, without spaces at its ends. Unless
/// `min` is 0, something of it must show.
pub fn is_line(text: &str, min: usize, max: usize) -> bool {
    text.chars().count() >= min
        && (min == 0 || shows_something(text))
        && text.trim() == text
        && !text.contains(['\n', '\t'])
        && is_text(text, max)
}

/// Up to `max` characters, with line breaks and tabs.
pub fn is_text(text: &str, max: usize) -> bool {
    text.chars().count() <= max && shows_everything(text)
}

/// A line in lower case: letters and digits, with single spaces or dashes
/// between them.
pub fn is_tag(tag: &str, max: usize) -> bool {
    is_line(tag, 1, max)
        && tag.to_lowercase() == tag
        && tag
            .split([' ', '-'])
            .all(|word| !word.is_empty() && word.chars().all(char::is_alphanumeric))
}

/// Whether a reader can see everything that is there.
///
/// Emoji and some scripts need a few characters that show nothing themselves.
/// Each is allowed only where it has work to do. Anywhere else, one after each
/// letter could spell a message.
pub fn shows_everything(text: &str) -> bool {
    fitting(text).all(|(_, fits)| fits)
}

/// The text without what [`shows_everything`] refuses.
pub fn only_what_shows(text: &str) -> String {
    fitting(text)
        .filter_map(|(c, fits)| fits.then_some(c))
        .collect()
}

/// Each character, and whether it shows or has work to do where it stands.
fn fitting(text: &str) -> impl Iterator<Item = (char, bool)> {
    let mut chars = text.chars().peekable();
    let mut before = None;
    std::iter::from_fn(move || {
        let c = chars.next()?;
        let after = chars.peek().copied();
        let fits = match c {
            '\n' | '\t' => true,
            '\u{fe0e}' | '\u{fe0f}' => {
                before.is_some_and(|b| is_emoji(b) || (is_keycap(b) && after == Some('\u{20e3}')))
            }
            // More than any character has. The rest would only be room to hide in.
            '\u{fe00}'..='\u{fe02}' | '\u{e0100}'..='\u{e011f}' => before.is_some_and(is_cjk),
            '\u{180b}'..='\u{180d}' | '\u{180f}' => before.is_some_and(is_mongolian),
            '\u{200c}' | '\u{200d}' => match (before, after) {
                (Some(b), Some(a)) => {
                    (joins(b) && joins(a))
                        || (c == '\u{200d}' && (is_emoji(b) || b == '\u{fe0f}') && is_emoji(a))
                }
                _ => false,
            },
            '\u{fe03}'..='\u{fe0d}' | '\u{e0120}'..='\u{e01ef}' => false,
            _ => !c.is_control() && !is_hidden(c),
        };
        before = Some(c);
        Some((c, fits))
    })
}

/// Whether there is anything to see at all.
pub fn shows_something(text: &str) -> bool {
    text.chars().any(|c| {
        !c.is_whitespace()
            && !c.is_control()
            && !is_hidden(c)
            && !matches!(c,
                '\u{200c}' | '\u{200d}' | '\u{180b}'..='\u{180d}' | '\u{180f}'
                | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}')
    })
}

/// Characters that show nothing or reorder what is shown.
fn is_hidden(c: char) -> bool {
    matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}' | '\u{180e}'
        | '\u{200b}' | '\u{2800}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{3164}'
        | '\u{feff}' | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{1bca0}'..='\u{1bca3}'
        | '\u{13430}'..='\u{1343f}' | '\u{1d159}' | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e00ff}' | '\u{e01f0}'..='\u{e0fff}')
}

fn is_keycap(c: char) -> bool {
    c.is_ascii_digit() || c == '#' || c == '*'
}

/// Emoji, and the older symbols that can be shown as one.
fn is_emoji(c: char) -> bool {
    matches!(c,
        '©' | '®' | '\u{203c}' | '\u{2049}' | '\u{2122}' | '\u{2139}' | '\u{2194}'..='\u{21aa}'
        | '\u{231a}'..='\u{23fa}' | '\u{24c2}' | '\u{25aa}'..='\u{25fe}' | '\u{2600}'..='\u{27bf}'
        | '\u{2934}' | '\u{2935}' | '\u{2b05}'..='\u{2b55}' | '\u{3030}' | '\u{303d}'
        | '\u{3297}' | '\u{3299}' | '\u{1f000}'..='\u{1faff}')
}

/// Chinese and Japanese characters and punctuation that have several forms.
fn is_cjk(c: char) -> bool {
    matches!(c,
        '\u{3001}' | '\u{3002}' | '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}'
        | '\u{f900}'..='\u{faff}' | '\u{ff01}' | '\u{ff0c}' | '\u{ff0e}' | '\u{ff1a}'
        | '\u{ff1b}' | '\u{ff1f}' | '\u{20000}'..='\u{323af}')
}

fn is_mongolian(c: char) -> bool {
    matches!(c, '\u{1820}'..='\u{18aa}')
}

/// Scripts whose letters change shape beside each other.
fn joins(c: char) -> bool {
    matches!(c,
        '\u{620}'..='\u{8ff}' | '\u{900}'..='\u{dff}' | '\u{1000}'..='\u{109f}'
        | '\u{1780}'..='\u{17d3}' | '\u{1820}'..='\u{18aa}' | '\u{1b00}'..='\u{1b4b}'
        | '\u{a980}'..='\u{a9c0}' | '\u{fb50}'..='\u{fdfb}' | '\u{fe70}'..='\u{fefc}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_text_in_many_scripts_passes() {
        for text in [
            "Flour on both sleeves.\n\tAlways.",
            "👩\u{200d}🚀 ❤\u{fe0f}\u{200d}🔥 👨\u{200d}👩\u{200d}👧 1\u{fe0f}\u{20e3}",
            "می\u{200c}خواهم",
            "שלום (hi)",
            "葛\u{e0100}城",
            "葛\u{e011f}城",
            "क्\u{200d}ष",
            "✂\u{fe0e} ©\u{fe0f} 👍🏽",
            "ᠠ\u{180b}",
            "é, e\u{301} and ẹ\u{301}",
        ] {
            assert!(is_text(text, 100), "{text}");
        }
    }

    #[test]
    fn text_that_hides_something_is_refused() {
        for hidden in [
            "\0",
            "\u{1b}",
            "\u{ad}",
            "\u{34f}",
            "\u{61c}",
            "\u{200e}",
            "\u{200f}",
            "\u{115f}",
            "\u{1160}",
            "\u{180e}",
            "\u{200b}",
            "\u{202e}",
            "\u{2066}",
            "\u{3164}",
            "\u{feff}",
            "\u{ffa0}",
            "\u{e0041}",
            "\u{2800}",
            "\u{13430}",
            "\u{1343f}",
            "\u{1d159}",
            // Allowed elsewhere, but with no work to do here.
            "\u{fe0f}",
            "\u{fe01}",
            "\u{e0100}",
            "\u{180b}",
            "\u{200c}",
            "\u{200d}",
            "\u{fe00}\u{fe01}",
            "\u{e0100}\u{e0101}",
            "\u{200c}\u{200d}\u{200c}",
            "\u{fe0f}\u{200d}\u{fe0f}",
        ] {
            assert!(!is_text(&format!("a{hidden}b"), 100), "{hidden:?}");
            assert!(!is_line(&format!("a{hidden}b"), 0, 100), "{hidden:?}");
        }
    }

    #[test]
    fn no_letter_of_ordinary_words_can_carry_a_hidden_one() {
        for hidden in [
            "\u{fe00}",
            "\u{fe05}",
            "\u{fe0f}",
            "\u{e0101}",
            "\u{180b}",
            "\u{200c}",
            "\u{200d}",
            "\u{200e}",
            "\u{200d}\u{200d}",
        ] {
            let spelled: String = "baker 42".chars().map(|c| format!("{c}{hidden}")).collect();
            assert!(!shows_everything(&spelled), "{hidden:?}");
            // A word of another script beside it does not open the way.
            assert!(
                !shows_everything(&format!("{spelled} שלום 葛 👩")),
                "{hidden:?}"
            );
        }
        for repeated in [
            "👩\u{200d}\u{200d}👩",
            "❤\u{fe0f}\u{fe0f}",
            "葛\u{e0100}\u{e0101}",
            "葛\u{e0120}",
            "葛\u{e01ef}",
            "می\u{200c}\u{200d}خ",
            "1\u{fe0f}",
        ] {
            assert!(!shows_everything(repeated), "{repeated:?}");
        }
    }

    #[test]
    fn what_hides_can_be_taken_out() {
        for (text, left) in [
            ("a\u{200b}b\u{e0041}\r\n", "ab\n"),
            ("❤\u{fe0f}\u{fe0f} 1\u{fe0f}", "❤\u{fe0f} 1"),
            ("\u{fe0f}\u{200d}\u{fe0f}", ""),
            ("👩\u{200d}🚀 葛\u{e0100}", "👩\u{200d}🚀 葛\u{e0100}"),
            ("👩\u{200d}\u{200b}🚀 👩\u{200b}\u{200d}🚀", "👩🚀 👩🚀"),
        ] {
            assert_eq!(only_what_shows(text), left);
            assert!(shows_everything(left));
        }
    }

    #[test]
    fn a_name_needs_something_to_see() {
        assert!(is_line("👩", 1, 9) && is_line("葛", 1, 9));
        for empty in [
            "", " ", "\u{2800}", "\u{200d}", "\u{fe0f}", "\u{200f}", "\u{200b}",
        ] {
            assert!(!shows_something(empty), "{empty:?}");
            assert!(!is_line(empty, 1, 9), "{empty:?}");
        }
    }

    #[test]
    fn a_line_has_no_breaks_nor_spaces_at_its_ends() {
        assert!(is_line("", 0, 3) && is_line("a b", 1, 3));
        for bad in [" a", "a ", "a\nb", "a\tb", "abcd", ""] {
            assert!(!is_line(bad, 1, 3), "{bad:?}");
        }
    }
}
