//! What is told about somebody who is not the speaker: always the core, and of the
//! rest what fits the moment. It compares words as [`crate::memory::View::recall`]
//! does, and asks no AI.

use std::collections::{HashMap, HashSet};

use uuid::Uuid;

use crate::memory::recall::{COMMON, EARLIER, best_part, each_term};
use crate::text::estimate_tokens;

/// Tokens for the summary and the first section together. Always sent.
const CORE: usize = 150;
/// Tokens for all other sections of one person together.
pub(crate) const REST: usize = 300;

/// A section that everyone may read.
pub(super) struct Open {
    pub id: Uuid,
    /// Empty if it has none or is the only one.
    pub heading: String,
    pub text: String,
}

#[derive(Default)]
pub(super) struct About {
    pub core: String,
    /// What fits the moment. None if the core is everything there is.
    pub rest: Option<String>,
    #[cfg_attr(not(test), expect(dead_code))]
    /// Sections left out in full, because others fit the moment better.
    pub left_out: Vec<Uuid>,
}

/// `newest` are the last messages, the newest first.
pub(super) fn about(summary: Option<String>, sections: Vec<Open>, newest: &[&str]) -> About {
    let written = |heading: &str, text: &str| match heading {
        "" => text.to_owned(),
        heading => format!("## {heading}\n{text}"),
    };
    let whole: Vec<String> = sections
        .iter()
        .map(|section| written(&section.heading, &section.text))
        .collect();
    let all: Vec<&str> = summary.iter().chain(&whole).map(String::as_str).collect();
    let all = all.join("\n");
    if estimate_tokens(&all) <= CORE + REST {
        return About {
            core: all,
            ..About::default()
        };
    }

    let mut sections = sections;
    let mut core = summary.unwrap_or_default();
    if let Some(first) = sections.first_mut() {
        let used = estimate_tokens(&core) + estimate_tokens(&written(&first.heading, "")) + 2;
        let (begin, end) = split(&first.text, CORE.saturating_sub(used));
        let (begin, end) = (begin.trim().to_owned(), end.trim().to_owned());
        if !begin.is_empty() {
            let line = if core.is_empty() { "" } else { "\n" };
            core = format!("{core}{line}{}", written(&first.heading, &begin));
            first.text = end;
        }
    }
    let began = sections.first().map(|first| first.id);
    let cut_off = |section: &Open| core_has(began, section, &core);
    sections.retain(|section| !section.text.is_empty());

    // How much each word says: more if it is in the newest message, and if few of
    // the sections have it.
    let common: HashSet<&str> = COMMON.split_whitespace().collect();
    let mut wanted: HashMap<String, f64> = HashMap::new();
    for (age, text) in newest.iter().enumerate() {
        let weight = if age == 0 { 1.0 } else { EARLIER };
        each_term(text, &common, |term| {
            wanted.entry(term.to_owned()).or_insert(weight);
        });
    }
    let terms = |text: &str| {
        let mut terms = HashSet::new();
        each_term(text, &common, |term| {
            if wanted.contains_key(term) {
                terms.insert(term.to_owned());
            }
        });
        terms
    };
    let held: Vec<HashSet<String>> = sections
        .iter()
        .map(|section| terms(&format!("{} {}", section.heading, section.text)))
        .collect();
    let worth = |term: &String| {
        let holding = held.iter().filter(|held| held.contains(term)).count();
        wanted.get(term).copied().unwrap_or_default() / holding.max(1) as f64
    };
    let scores: Vec<f64> = held
        .iter()
        .map(|held| held.iter().map(&worth).sum())
        .collect();
    // Of equals, the one that the user put first.
    let mut order: Vec<usize> = (0..sections.len()).collect();
    order.sort_by(|a, b| scores[*b].total_cmp(&scores[*a]).then(a.cmp(b)));

    let mut left = REST;
    let mut chosen: Vec<(usize, String)> = Vec::new();
    let mut left_out = Vec::new();
    for at in order {
        let section = &sections[at];
        let heading = estimate_tokens(&written(&section.heading, "")) + 2;
        let room = left.saturating_sub(heading);
        // A scrap of something that has nothing to do with the moment is no help.
        let fits = estimate_tokens(&section.text) <= room;
        let wanted = fits || scores[at] > 0.0 || chosen.is_empty();
        let part = wanted.then(|| {
            best_part(&section.text, room, &estimate_tokens, |text| {
                terms(text).iter().map(&worth).sum()
            })
        });
        match part.flatten() {
            Some(text) => {
                let text = written(&section.heading, &text);
                left = left.saturating_sub(estimate_tokens(&text) + 1);
                chosen.push((at, text));
            }
            // Its beginning was sent.
            None if cut_off(section) => {}
            None => left_out.push(section.id),
        }
    }
    chosen.sort_by_key(|(at, _)| *at);
    let rest: Vec<String> = chosen.into_iter().map(|(_, text)| text).collect();
    About {
        core,
        rest: Some(rest.join("\n")),
        left_out,
    }
}

fn core_has(first: Option<Uuid>, section: &Open, core: &str) -> bool {
    first == Some(section.id) && !core.is_empty()
}

/// Cuts after the last sentence or line that fits.
fn split(text: &str, room: usize) -> (&str, &str) {
    if estimate_tokens(text) <= room {
        return (text, "");
    }
    let (mut ended, mut end) = (false, 0);
    let (mut plain, mut other) = (0_usize, 0_usize);
    for (at, c) in text.char_indices() {
        // As `estimate_tokens` counts.
        if (plain * 2).div_ceil(7) + other > room {
            break;
        }
        if c == '\n' || (ended && c.is_whitespace()) {
            end = at;
        }
        let ends = matches!(
            c,
            '.' | '!' | '?' | '\u{2026}' | '\u{3002}' | '\u{ff01}' | '\u{ff1f}'
        );
        let closes = matches!(c, '"' | '\'' | '\u{201d}' | '\u{2019}' | '*' | ')' | ']');
        ended = ends || (ended && closes);
        if c.is_ascii() {
            plain += 1;
        } else {
            other += 1;
        }
    }
    text.split_at(end)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(n: u128, heading: &str, text: &str) -> Open {
        Open {
            id: Uuid::from_u128(n),
            heading: heading.to_owned(),
            text: text.to_owned(),
        }
    }

    #[test]
    fn a_short_page_is_told_whole() {
        let sections = vec![open(1, "Looks", "Tall."), open(2, "Trade", "Mends nets.")];
        let about = about(Some("A fisher.".to_owned()), sections, &["Hello."]);
        assert_eq!(
            about.core,
            "A fisher.\n## Looks\nTall.\n## Trade\nMends nets."
        );
        assert!(about.rest.is_none() && about.left_out.is_empty());
    }

    #[test]
    fn of_a_long_page_the_core_and_what_fits_the_moment() {
        let filler = "Something plain is said here. ".repeat(36);
        let page = || {
            vec![
                open(1, "Looks", "Tall, with a grey coat."),
                open(2, "Trade", &format!("Mends nets. {filler}")),
                open(3, "Family", &format!("Two sisters inland. {filler}")),
            ]
        };
        let summary = || Some("A fisher.".to_owned());
        for (said, sent, left_out) in [
            (["How are your sisters?", "Nets!"], "Family", None),
            (["Who mends nets?", "Sisters!"], "Trade", None),
            (["Hm.", "Your sister..."], "Family", Some(2)),
            (["Hm.", "Oh."], "Trade", Some(3)),
        ] {
            let about = about(summary(), page(), &said);
            assert_eq!(about.core, "A fisher.\n## Looks\nTall, with a grey coat.");
            let rest = about.rest.unwrap();
            assert!(rest.contains(&format!("## {sent}\n")), "{rest}");
            assert!(estimate_tokens(&rest) <= REST);
            let left_out: Vec<Uuid> = left_out.into_iter().map(Uuid::from_u128).collect();
            assert_eq!(about.left_out, left_out);
        }
    }

    #[test]
    fn a_very_long_section_is_told_in_part() {
        let text = format!(
            "Tall. {}Keeps a parrot named Pip. {}",
            "She walks on. ".repeat(100),
            "She sits down. ".repeat(100)
        );
        let about = about(None, vec![open(1, "", &text)], &["Where is Pip?"]);
        assert!(about.core.starts_with("Tall. She walks"));
        assert!(about.core.ends_with("on."));
        assert!(estimate_tokens(&about.core) <= CORE);
        let rest = about.rest.unwrap();
        assert!(rest.contains("a parrot named Pip."), "{rest}");
        assert!(estimate_tokens(&rest) <= REST);
        assert!(about.left_out.is_empty());

        // Nothing can be cut out of one endless word.
        let endless = "a".repeat(5_000);
        let about = super::about(None, vec![open(1, "", &endless)], &[]);
        assert_eq!((about.core.as_str(), about.left_out.len()), ("", 1));
        assert_eq!(split("Yes.\nNo.", 2), ("Yes.", "\nNo."));
        assert_eq!(split("我叫小明。 你好！", 6), ("我叫小明。", " 你好！"));
    }
}
