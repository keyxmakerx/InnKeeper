//! Takes the thoughts out of a reply while it streams, before anything else reads
//! it. They can hold what a character keeps secret, so when in doubt, words are held
//! back.

const NAMES: [&str; 6] = [
    "think",
    "thinking",
    "thought",
    "thoughts",
    "reasoning",
    "reflection",
];
/// Longer than any of the marks, with its brackets.
const LONGEST_MARK: usize = 16;
/// A model that was asked for thoughts may forget the mark in front of them. So much
/// may come before the mark behind them, in bytes.
const UNMARKED: usize = 1_200;

pub(crate) struct ThoughtReader {
    held: String,
    /// Between the marks.
    inside: bool,
    /// Nothing has come through yet, and what is held may be thoughts without a mark.
    unsure: bool,
    found: bool,
    /// Something was let through that no mark stood in front of.
    given: bool,
    /// What was let through turned out to be thoughts.
    late: bool,
}

/// `<think>` or `</think>`: where it starts and ends, and whether it closes.
struct Mark {
    starts: usize,
    ends: usize,
    closes: bool,
}

impl ThoughtReader {
    pub fn new(asked: bool) -> Self {
        Self {
            held: String::new(),
            inside: false,
            unsure: asked,
            found: false,
            given: false,
            late: false,
        }
    }

    /// Whether there were any thoughts.
    pub fn found(&self) -> bool {
        self.found
    }

    /// Whether what is held back may be thoughts whose mark was forgotten.
    pub fn is_unsure(&self) -> bool {
        self.unsure && !self.held.trim().is_empty()
    }

    /// Once: all that was let through before the last piece were thoughts. Some models
    /// never write the first mark, and some name the second one in their thoughts.
    pub fn takes_back(&mut self) -> bool {
        std::mem::take(&mut self.late)
    }

    /// Takes the next piece and returns what is no thought.
    pub fn push(&mut self, piece: &str) -> String {
        self.held.push_str(piece);
        let mut out = String::new();
        while let Some(mark) = first_mark(&self.held) {
            let before = &self.held[..mark.starts];
            if mark.closes {
                // Without a mark in front, all that came before were thoughts, also what
                // is on the screen already.
                if !self.inside {
                    out.clear();
                    self.late |= self.given;
                    self.given = false;
                }
            } else if !self.inside {
                out.push_str(before);
            }
            self.inside = !mark.closes;
            self.unsure = false;
            self.found = true;
            self.held.drain(..mark.ends);
        }
        let keep = if self.unsure && self.held.len() <= UNMARKED {
            0
        } else {
            self.unsure = false;
            may_begin(&self.held)
        };
        if self.inside {
            self.held.drain(..keep);
        } else {
            out.extend(self.held.drain(..keep));
        }
        self.given |= !out.is_empty();
        out
    }

    /// What was still held back. Thoughts that never end stay thoughts.
    pub fn finish(&mut self) -> String {
        let left = std::mem::take(&mut self.held);
        if self.inside { String::new() } else { left }
    }
}

fn first_mark(text: &str) -> Option<Mark> {
    text.match_indices('<').find_map(|(starts, _)| {
        let rest = &text[starts + 1..];
        let (closes, rest) = match rest.strip_prefix('/') {
            Some(rest) => (true, rest),
            None => (false, rest),
        };
        let (name, _) = rest.split_once('>')?;
        let known = NAMES
            .iter()
            .any(|one| name.trim().eq_ignore_ascii_case(one));
        known.then(|| Mark {
            starts,
            ends: text.len() - rest.len() + name.len() + 1,
            closes,
        })
    })
}

/// Where a mark may begin that has not come whole yet, or the end.
fn may_begin(text: &str) -> usize {
    let Some(starts) = text.rfind('<') else {
        return text.len();
    };
    let rest = &text[starts + 1..];
    let name = rest.strip_prefix('/').unwrap_or(rest).trim_start();
    let begins = |one: &&str| {
        let name = name.trim_end().as_bytes();
        one.len() >= name.len() && one.as_bytes()[..name.len()].eq_ignore_ascii_case(name)
    };
    if rest.len() < LONGEST_MARK && NAMES.iter().any(begins) {
        starts
    } else {
        text.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Letter by letter and all at once, which has to give the same.
    fn read(asked: bool, reply: &str) -> (String, bool) {
        let read = |pieces: Vec<String>| {
            let mut reader = ThoughtReader::new(asked);
            let mut out: String = pieces.iter().map(|piece| reader.push(piece)).collect();
            out.push_str(&reader.finish());
            (out, reader.found())
        };
        let whole = read(vec![reply.to_owned()]);
        assert_eq!(whole, read(reply.chars().map(String::from).collect()));
        whole
    }

    #[test]
    fn thoughts_are_taken_out() {
        for asked in [true, false] {
            for (reply, left) in [
                ("<think>SECRET</think>\"Hello.\"", "\"Hello.\""),
                ("<Thinking>SECRET</thinking>\"Hello.\"", "\"Hello.\""),
                ("<think>SECRET</think >A<think>SECRET</think>B", "AB"),
                // It was cut off, or a closing mark never came.
                ("<think>SECRET \"Hello.\"", ""),
                ("Hi. <think>SECRET", "Hi. "),
                ("<think>SECRET</thi", ""),
                ("<think>SECRET <b>SECRET</b></think>é", "é"),
            ] {
                assert_eq!(read(asked, reply), (left.to_owned(), true), "{reply}");
            }
        }
    }

    #[test]
    fn a_forgotten_mark_gives_nothing_away() {
        let reply = "SECRET\n</think>\n\"Hello.\"";
        assert_eq!(read(true, reply).0, "\n\"Hello.\"");
    }

    #[test]
    fn a_reply_without_thoughts_stays_whole() {
        for reply in ["\"Hello.\"", "1 < 2, <i>she</i> said. <3 <t", "a <thin", ""] {
            assert_eq!(read(true, reply), (reply.to_owned(), false));
            assert_eq!(read(false, reply), (reply.to_owned(), false));
        }
        let long = "é".repeat(UNMARKED);
        assert_eq!(read(true, &long), (long, false));
        // Nobody waits where no thoughts were asked for.
        assert_eq!(ThoughtReader::new(false).push("Hello"), "Hello");
        assert_eq!(ThoughtReader::new(true).push("Hello"), "");
    }
}
