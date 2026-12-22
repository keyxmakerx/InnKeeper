use std::collections::{BTreeSet, HashMap};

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
    let mut found = text.match_indices(needle).map(|(at, _)| at);
    found.find(|&at| stands_alone(text, at, needle.len()))
}

/// Of a script that puts spaces between its words.
fn in_word(c: char) -> bool {
    c.is_alphanumeric() && c < '\u{2e80}'
}

/// Whether no word goes on past either end of this part of `text`.
fn stands_alone(text: &str, at: usize, len: usize) -> bool {
    let is_edge = |at: usize| {
        let (before, after) = text.split_at(at);
        let joins = before.chars().next_back().is_some_and(in_word);
        !(joins && after.chars().next().is_some_and(in_word))
    };
    is_edge(at) && is_edge(at + len)
}

/// The word that `text` begins with, or its first letter where words have no edges.
fn first_word(text: &str) -> &str {
    let word = text.find(|c| !in_word(c)).unwrap_or(text.len());
    let letter = text.chars().next().map_or(0, char::len_utf8);
    &text[..word.max(letter)]
}

/// Many names to look for at once: what [`find_word`] finds, in one pass over a text
/// however many there are.
pub struct Names {
    /// Which of them have this name.
    places: HashMap<String, Vec<usize>>,
    /// How long the names are that begin with this word.
    lengths: HashMap<String, BTreeSet<usize>>,
}

impl Names {
    /// In the same case as the texts.
    pub fn new<'n>(names: impl IntoIterator<Item = &'n str>) -> Self {
        let mut all = Self {
            places: HashMap::new(),
            lengths: HashMap::new(),
        };
        for (at, name) in names.into_iter().enumerate() {
            if !name.is_empty() {
                let word = first_word(name).to_owned();
                all.lengths.entry(word).or_default().insert(name.len());
                all.places.entry(name.to_owned()).or_default().push(at);
            }
        }
        all
    }

    /// The numbers of those in this text, each once and in order.
    pub fn find(&self, text: &str) -> BTreeSet<usize> {
        let mut found = BTreeSet::new();
        let mut at = 0;
        while at < text.len() {
            let word = first_word(&text[at..]);
            for len in self.lengths.get(word).into_iter().flatten() {
                let name = text.get(at..at + len);
                let places = name.and_then(|name| self.places.get(name));
                if let Some(places) = places.filter(|_| stands_alone(text, at, *len)) {
                    found.extend(places);
                }
            }
            at += word.len();
        }
        found
    }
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
    fn finds_many_names_as_it_finds_one() {
        let names = [
            "old mill",
            "old",
            "mill",
            "the old mill",
            "c++",
            "+",
            "小明",
            "明",
            "été",
            "t",
            "",
            "mill",
            "o'dell",
            "dell",
            "mill (north)",
            "x小",
            " old",
            "old ",
            "ß",
        ];
        let texts = [
            "the old mill",
            "the old mills",
            "gold mill, old",
            "c++ code",
            "c+",
            "我叫小明。",
            "été t",
            "",
            "by o'dell's mill (north) x小明",
            "old  mill",
            "(old) mill+",
            "straß ß",
            "millold",
        ];
        let all = Names::new(names);
        for text in texts {
            let one = |at: &usize| find_word(text, names[*at]).is_some();
            let each: Vec<usize> = (0..names.len()).filter(one).collect();
            assert_eq!(
                all.find(text).into_iter().collect::<Vec<_>>(),
                each,
                "{text}"
            );
        }
    }

    #[test]
    fn finds_many_names_in_made_up_texts_as_it_finds_one() {
        const PARTS: [&str; 12] = [
            "mill", "old", "a", " ", " ", "-", "'s", "é", "明", "小", "3", "(",
        ];
        let mut random = crate::random::Random::from_text(7, "names");
        let mut made_up = |most: usize| -> String {
            let count = random.below(most) + 1;
            (0..count)
                .map(|_| PARTS[random.below(PARTS.len())])
                .collect()
        };
        for _ in 0..300 {
            let names: Vec<String> = (0..20).map(|_| made_up(4)).collect();
            let all = Names::new(names.iter().map(String::as_str));
            for _ in 0..10 {
                let text = made_up(25);
                let one = |at: &usize| find_word(&text, &names[*at]).is_some();
                let each: Vec<usize> = (0..names.len()).filter(one).collect();
                assert_eq!(
                    all.find(&text).into_iter().collect::<Vec<_>>(),
                    each,
                    "{text}"
                );
            }
        }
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
