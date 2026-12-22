//! Keeps the search for lorebook keys from freezing the app. Lorebooks come
//! from strangers, and a few thousand costly patterns would otherwise take
//! minutes on every turn.
//!
//! Work is estimated rather than timed, so the same chat always gives the same
//! prompt. An estimate is in billionths of a second on a desktop computer, and
//! leans high.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use regex::{Regex, RegexBuilder};
use regex_syntax::ParserBuilder;
use regex_syntax::hir::{Class, Hir, HirKind};

/// For everything one prompt searches for, or one look for arrivals.
const PATTERN_WORK: u64 = 1_000_000_000;
/// Apart from the patterns, so that they cannot use up the room of plain keys.
const TEXT_WORK: u64 = 500_000_000;

/// To read one class such as `\w`, which can stand for hundreds of ranges.
const PER_CLASS: u64 = 40_000;
/// To compile one range of a class.
const PER_RANGE: u64 = 200;
/// To follow one place in a pattern past one byte of text.
const PER_STEP: u64 = 20;
/// More than this never fits in `LARGEST`, so it is not worth trying.
const MOST_RANGES: u64 = 15_000;
/// The longest pattern read at all, in bytes.
const LONGEST: usize = 2_000;
/// The most memory one compiled pattern may take, in bytes.
const LARGEST: usize = 1 << 18;

pub struct Work {
    patterns_left: Cell<u64>,
    text_left: Cell<u64>,
    gave_up: Cell<bool>,
    /// The same pattern is often on many entries. None if it is not usable.
    known: RefCell<HashMap<Written, Option<Rc<Pattern>>>>,
}

/// A pattern and its flags.
type Written = (String, String);

pub struct Pattern {
    regex: Regex,
    places: u64,
}

impl Work {
    pub fn new() -> Self {
        Self {
            patterns_left: Cell::new(PATTERN_WORK),
            text_left: Cell::new(TEXT_WORK),
            gave_up: Cell::new(false),
            known: RefCell::default(),
        }
    }

    /// None for a pattern that is not valid or too much work.
    pub fn pattern(&self, pattern: &str, flags: &str) -> Option<Rc<Pattern>> {
        if pattern.len() > LONGEST {
            return None;
        }
        self.known
            .borrow_mut()
            .entry((pattern.to_owned(), flags.to_owned()))
            .or_insert_with(|| self.compile(pattern, flags).map(Rc::new))
            .clone()
    }

    fn compile(&self, pattern: &str, flags: &str) -> Option<Pattern> {
        let classes = pattern.matches(['\\', '[']).count() as u64;
        if !self.spend(&self.patterns_left, (classes + 1).saturating_mul(PER_CLASS)) {
            return None;
        }
        let on = |flag| flags.contains(flag);
        let parsed = ParserBuilder::new()
            .case_insensitive(on('i'))
            .multi_line(on('m'))
            .dot_matches_new_line(on('s'))
            .build()
            .parse(pattern)
            .ok()?;
        let size = Size::of(&parsed);
        if size.ranges > MOST_RANGES || !spend(&self.patterns_left, size.ranges * PER_RANGE) {
            return None;
        }
        let regex = RegexBuilder::new(pattern)
            .case_insensitive(on('i'))
            .multi_line(on('m'))
            .dot_matches_new_line(on('s'))
            .size_limit(LARGEST)
            .build()
            .ok()?;
        Some(Pattern {
            regex,
            places: size.places,
        })
    }

    /// Whether the pattern is in the text, or false if finding out is too much
    /// work.
    pub fn matches(&self, pattern: &Pattern, text: &str) -> bool {
        let steps = pattern.places.saturating_mul(text.len() as u64);
        self.spend(&self.patterns_left, steps.saturating_mul(PER_STEP))
            && pattern.regex.is_match(text)
    }

    /// Whether something was not looked for because it was too much work.
    pub fn gave_up(&self) -> bool {
        self.gave_up.get()
    }

    fn spend(&self, left: &Cell<u64>, cost: u64) -> bool {
        let spent = spend(left, cost);
        if !spent {
            self.gave_up.set(true);
        }
        spent
    }

    /// Whether there is room for one more search for a plain key.
    pub fn may_search(&self, text: &str) -> bool {
        self.spend(&self.text_left, text.len() as u64)
    }
}

/// Takes nothing if there is not enough left, so that cheaper work still fits.
fn spend(left: &Cell<u64>, cost: u64) -> bool {
    let rest = left.get().checked_sub(cost);
    if let Some(rest) = rest {
        left.set(rest);
    }
    rest.is_some()
}

/// How large a pattern is once its repetitions are written out.
#[derive(Clone, Copy)]
struct Size {
    /// Letters and classes: the places a search can be in at the same time.
    places: u64,
    /// Ranges of letters, which is what compiling takes time for.
    ranges: u64,
}

impl Size {
    fn of(hir: &Hir) -> Self {
        let sum = |parts: &[Hir]| {
            parts.iter().map(Self::of).fold(
                Self {
                    places: 1,
                    ranges: 1,
                },
                |a, b| Self {
                    places: a.places.saturating_add(b.places),
                    ranges: a.ranges.saturating_add(b.ranges),
                },
            )
        };
        match hir.kind() {
            HirKind::Empty | HirKind::Look(_) => Self {
                places: 1,
                ranges: 1,
            },
            HirKind::Literal(text) => Self {
                places: text.0.len() as u64,
                ranges: text.0.len() as u64,
            },
            HirKind::Class(class) => Self {
                places: 1,
                // Even a small one, such as a dot, takes several steps.
                ranges: 10
                    + match class {
                        Class::Unicode(class) => class.ranges().len(),
                        Class::Bytes(class) => class.ranges().len(),
                    } as u64,
            },
            HirKind::Repetition(repeat) => {
                let times = u64::from(repeat.max.unwrap_or(repeat.min).max(1));
                let one = Self::of(&repeat.sub);
                Self {
                    places: one.places.saturating_add(1).saturating_mul(times),
                    ranges: one.ranges.saturating_add(1).saturating_mul(times),
                }
            }
            HirKind::Capture(capture) => Self::of(&capture.sub),
            HirKind::Concat(parts) | HirKind::Alternation(parts) => sum(parts),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everyday_patterns_are_cheap() {
        let work = Work::new();
        let text = "Ilse waits at the old bakery, as she does every day. ".repeat(120);
        for n in 0..200 {
            let word = work
                .pattern(&format!(r"\b(?:bakery|mill{n})s?\b"), "i")
                .unwrap();
            assert!(work.matches(&word, &text), "{n}");
        }
        let wide = work.pattern(r"\w+ bakery", "").unwrap();
        assert!(work.matches(&wide, &text));
    }

    #[test]
    fn too_much_work_matches_nothing() {
        let work = Work::new();
        assert!(work.pattern(&"a".repeat(LONGEST + 1), "").is_none());
        assert!(work.pattern(r"((\w{50}){50}){50}", "").is_none());
        assert!(work.pattern("(oops", "").is_none());
        let slow = work.pattern("(?:a?){300}z", "").unwrap();
        let text = "a".repeat(4_000);
        let tried = (0..1_000).filter(|_| {
            let before = work.patterns_left.get();
            work.matches(&slow, &text);
            work.patterns_left.get() < before
        });
        assert!(tried.count() < 30);
        assert!(work.gave_up());
        assert!(work.may_search(&text), "plain keys have room of their own");
    }

    #[test]
    fn a_pattern_is_compiled_once() {
        let work = Work::new();
        let first = work.pattern(r"\w{5}", "i").unwrap();
        let left = work.patterns_left.get();
        assert!(Rc::ptr_eq(&first, &work.pattern(r"\w{5}", "i").unwrap()));
        assert_eq!(work.patterns_left.get(), left);
        assert!(!Rc::ptr_eq(&first, &work.pattern(r"\w{5}", "").unwrap()));
    }
}
