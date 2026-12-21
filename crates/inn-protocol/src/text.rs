//! Rules for text that other people will read.
//!
//! Published text is copied by people who then hand it to an AI. Characters that
//! show nothing could carry instructions that nobody sees, so they are refused.
//! Text is never corrected: it passes as it is or not at all.

/// One line of `min` to `max` characters, without spaces at its ends.
pub fn is_line(text: &str, min: usize, max: usize) -> bool {
    text.chars().count() >= min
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
/// Emoji and some scripts need a few characters that show nothing themselves,
/// so those are allowed, but not in a row: a run of them can spell a message.
pub fn shows_everything(text: &str) -> bool {
    let mut before = Helper::None;
    let mut run = 0;
    for c in text.chars() {
        if (c.is_control() && c != '\n' && c != '\t') || is_hidden(c) {
            return false;
        }
        let helper = helper(c);
        run = if helper == Helper::None { 0 } else { run + 1 };
        // An emoji such as a heart on fire has a selector and then a joiner.
        if run > 2 || (helper == Helper::Selector && before == Helper::Selector) {
            return false;
        }
        before = helper;
    }
    true
}

/// Characters that show nothing or reorder what is shown.
fn is_hidden(c: char) -> bool {
    matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}' | '\u{180e}'
        | '\u{200b}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{3164}'
        | '\u{feff}' | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{1bca0}'..='\u{1bca3}'
        | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e00ff}' | '\u{e01f0}'..='\u{e0fff}')
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Helper {
    None,
    /// Picks a form of the character before it.
    Selector,
    /// Joins or separates letters, or marks the direction of writing.
    Joiner,
}

fn helper(c: char) -> Helper {
    match c {
        '\u{180b}'..='\u{180d}'
        | '\u{180f}'
        | '\u{fe00}'..='\u{fe0f}'
        | '\u{e0100}'..='\u{e01ef}' => Helper::Selector,
        '\u{200c}'..='\u{200f}' | '\u{61c}' => Helper::Joiner,
        _ => Helper::None,
    }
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
            "שלום\u{200f} (hi)\u{200e}",
            "葛\u{e0100}城",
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
            // Runs that could spell something.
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
    fn a_line_has_no_breaks_nor_spaces_at_its_ends() {
        assert!(is_line("", 0, 3) && is_line("a b", 1, 3));
        for bad in [" a", "a ", "a\nb", "a\tb", "abcd", ""] {
            assert!(!is_line(bad, 1, 3), "{bad:?}");
        }
    }
}
