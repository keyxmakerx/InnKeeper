/// A deliberately high guess at how many tokens a text takes. Each AI counts
/// differently and shipping every tokenizer to the browser is not worth it, so
/// this leans towards leaving room to spare.
pub fn estimate_tokens(text: &str) -> usize {
    let (plain, other) = text.chars().fold((0, 0), |(plain, other), c| {
        if c.is_ascii() {
            (plain + 1, other)
        } else {
            (plain, other + 1)
        }
    });
    (plain * 2usize).div_ceil(7) + other
}

/// About how many sentences there are. A line without an end counts as one.
pub(crate) fn count_sentences(text: &str) -> usize {
    let ends = |c: char| {
        matches!(
            c,
            '.' | '!' | '?' | '\u{2026}' | '\u{3002}' | '\u{ff01}' | '\u{ff1f}'
        )
    };
    let in_line = |line: &str| {
        // Letters that no end of a sentence stands between.
        let mut open = false;
        let mut sentences = 0;
        let mut ended = false;
        for c in line.chars() {
            if ends(c) {
                ended = open;
                if c >= '\u{3000}' && open {
                    sentences += 1;
                    (open, ended) = (false, false);
                }
            } else if c.is_whitespace() && ended {
                sentences += 1;
                (open, ended) = (false, false);
            } else if c.is_alphanumeric() {
                (open, ended) = (true, false);
            }
        }
        sentences + usize::from(open)
    };
    text.lines().map(in_line).sum()
}

/// Where `needle` first appears in `text` as a whole word. Both must already be
/// in the same case. Scripts written without spaces have no word edges, so
/// there any appearance counts.
pub fn find_word(text: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() {
        return None;
    }
    let joins = |a: Option<char>, b: Option<char>| {
        let in_word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() && c < '\u{2e80}');
        in_word(a) && in_word(b)
    };
    text.match_indices(needle).map(|(at, _)| at).find(|&at| {
        let end = at + needle.len();
        !joins(text[..at].chars().next_back(), needle.chars().next())
            && !joins(needle.chars().next_back(), text[end..].chars().next())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_whole_words_only() {
        assert_eq!(find_word("the catalogue, a cat", "cat"), Some(17));
        assert_eq!(find_word("catalogue", "cat"), None);
        assert_eq!(find_word("été", "t"), None);
        assert_eq!(find_word("我叫小明。", "小明"), Some(6));
        assert_eq!(find_word("c++ code", "c++"), Some(0));
        assert_eq!(find_word("x", ""), None);
    }

    #[test]
    fn counts_sentences() {
        for (text, count) in [
            ("", 0),
            ("***", 0),
            ("She nods", 1),
            ("She nods. \"Well, no?!\" He pays 3.50 and leaves.", 3),
            ("*She nods.*\n\n\"Go,\" she says", 2),
            ("我叫小明。你好！", 2),
        ] {
            assert_eq!(count_sentences(text), count, "{text}");
        }
    }

    #[test]
    fn token_guess_leans_high() {
        // 9 words, about 10 tokens for common tokenizers.
        assert!((10..20).contains(&estimate_tokens(
            "The ferry stops at dusk, whatever the tide says."
        )));
        assert_eq!(estimate_tokens("渡し船"), 3);
        assert_eq!(estimate_tokens(""), 0);
    }
}
