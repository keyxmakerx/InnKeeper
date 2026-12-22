//! Splits a long text into its titled parts, and joins them again.

use serde::{Deserialize, Deserializer, Serialize};

const LONGEST_TITLE: usize = 80;

/// How a text marks its headings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Layout {
    open: String,
    close: String,
    /// Between a heading and its text.
    after: String,
    /// Between one part and the next.
    gap: String,
}

impl Default for Layout {
    fn default() -> Self {
        Self::new(("## ", ""), "\n", "\n\n")
    }
}

/// The styles people use, the most telling first.
const STYLES: [(&str, &str); 9] = [
    ("『", "』"),
    ("【", "】"),
    ("### ", ""),
    ("## ", ""),
    ("# ", ""),
    ("**", "**"),
    ("**", ":**"),
    ("[", "]"),
    ("", ":"),
];

/// How many line breaks stand after a heading, and between two parts.
const SPACINGS: [(usize, usize); 4] = [(1, 2), (1, 1), (2, 2), (1, 3)];

#[derive(Clone, PartialEq, Eq)]
pub struct Part {
    /// Empty for text before the first heading.
    pub title: String,
    pub text: String,
}

crate::private_debug!(Part);

/// None unless there are at least two headings in one style, and joining the
/// parts gives back exactly the same text.
pub fn split(text: &str) -> Option<(Layout, Vec<Part>)> {
    let line = if text.contains("\r\n") { "\r\n" } else { "\n" };
    STYLES.into_iter().find_map(|style| {
        let headings = headings(text, style);
        if headings.len() < 2 {
            return None;
        }
        SPACINGS.into_iter().find_map(|spacing| {
            let layout = Layout::spaced(style, line, spacing);
            let parts = parts(text, &headings, &layout);
            (join(&layout, &parts) == text).then_some((layout, parts))
        })
    })
}

pub fn join(layout: &Layout, parts: &[Part]) -> String {
    parts
        .iter()
        .map(|Part { title, text }| {
            let heading = format!("{}{title}{}", layout.open, layout.close);
            match (title.is_empty(), text.is_empty()) {
                (true, _) => text.clone(),
                (false, true) => heading,
                (false, false) => heading + &layout.after + text,
            }
        })
        .collect::<Vec<_>>()
        .join(&layout.gap)
}

/// Only a layout that [`split`] could have found. A file may hold any text in
/// this place, which would show in no section and still go out with the next
/// export.
pub fn known_layout<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Layout>, D::Error> {
    let layout = Option::<Layout>::deserialize(from)?;
    Ok(layout.filter(Layout::is_known))
}

impl Layout {
    fn spaced(style: (&str, &str), line: &str, (after, gap): (usize, usize)) -> Self {
        Self::new(style, &line.repeat(after), &line.repeat(gap))
    }

    fn is_known(&self) -> bool {
        STYLES.into_iter().any(|style| {
            ["\n", "\r\n"].into_iter().any(|line| {
                SPACINGS
                    .into_iter()
                    .any(|spacing| Self::spaced(style, line, spacing) == *self)
            })
        })
    }

    fn new((open, close): (&str, &str), after: &str, gap: &str) -> Self {
        Self {
            open: open.to_owned(),
            close: close.to_owned(),
            after: after.to_owned(),
            gap: gap.to_owned(),
        }
    }
}

struct Heading<'a> {
    title: &'a str,
    start: usize,
    end: usize,
}

fn headings<'a>(text: &'a str, (open, close): (&str, &str)) -> Vec<Heading<'a>> {
    let mut start = 0;
    let mut found = Vec::new();
    for whole in text.split_inclusive('\n') {
        let line = whole.trim_end_matches(['\n', '\r']);
        let title = line
            .strip_prefix(open)
            .and_then(|rest| rest.strip_suffix(close));
        if let Some(title) = title.filter(|title| is_title(title)) {
            found.push(Heading {
                title,
                start,
                end: start + line.len(),
            });
        }
        start += whole.len();
    }
    found
}

fn is_title(text: &str) -> bool {
    !text.is_empty()
        && text.trim() == text
        && text.chars().count() <= LONGEST_TITLE
        && !text.contains(['*', '#', ':', '[', ']', '『', '』', '【', '】'])
}

fn parts(text: &str, headings: &[Heading], layout: &Layout) -> Vec<Part> {
    let before = &text[..headings[0].start];
    let mut parts = Vec::new();
    if !before.is_empty() {
        parts.push(Part {
            title: String::new(),
            text: before
                .strip_suffix(&*layout.gap)
                .unwrap_or(before)
                .to_owned(),
        });
    }
    for (index, heading) in headings.iter().enumerate() {
        let next = headings.get(index + 1);
        let body = &text[heading.end..next.map_or(text.len(), |next| next.start)];
        let body = match next {
            Some(_) => body.strip_suffix(&*layout.gap).unwrap_or(body),
            None => body,
        };
        parts.push(Part {
            title: heading.title.to_owned(),
            text: body.strip_prefix(&*layout.after).unwrap_or(body).to_owned(),
        });
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(text: &str) -> Vec<String> {
        let (layout, parts) = split(text).expect("splits");
        assert_eq!(join(&layout, &parts), text);
        parts.into_iter().map(|part| part.title).collect()
    }

    #[test]
    fn splits_the_styles_people_use() {
        assert_eq!(
            titles("『PROFILE』\nAge 34 | Pilot\n\n『LOOKS』\nTall.\n\nWind-burned."),
            ["PROFILE", "LOOKS"]
        );
        assert_eq!(
            titles("Wren.\n\n## Looks\nTall.\n\n## Past\nSea."),
            ["", "Looks", "Past"]
        );
        assert_eq!(titles("Looks:\nTall.\nPast:\nSea.\n"), ["Looks", "Past"]);
        assert_eq!(
            titles("[Looks]\r\nTall.\r\n\r\n[Past]\r\nSea."),
            ["Looks", "Past"]
        );
        assert_eq!(
            titles("**Looks**\n\nTall.\n\n**Past**\n\nSea."),
            ["Looks", "Past"]
        );
        assert_eq!(titles("# Looks\n\n# Past"), ["Looks", "Past"]);
        let uneven = "## Looks\nTall.\n\n\n\n## Past\nSea.\n## Now\nHere.";
        assert_eq!(titles(uneven), ["Looks", "Past", "Now"]);
    }

    #[test]
    fn only_known_layouts_are_read() {
        #[derive(Deserialize)]
        struct Holder(#[serde(deserialize_with = "known_layout")] Option<Layout>);
        let read = |layout: &Layout| {
            let json = serde_json::to_string(layout).unwrap();
            serde_json::from_str::<Holder>(&json).unwrap().0
        };
        for text in ["[A]\r\nx\r\n\r\n[B]\r\ny", "A:\nx\nB:\ny"] {
            let (layout, _) = split(text).unwrap();
            assert_eq!(read(&layout), Some(layout));
        }
        assert_eq!(read(&Layout::default()), Some(Layout::default()));
        for gap in ["\n\nHidden words.\n\n", "", "\n\n\n\n\n\n\n\n"] {
            let layout = Layout::new(("## ", ""), "\n", gap);
            assert_eq!(read(&layout), None, "{gap:?}");
        }
    }

    #[test]
    fn leaves_other_texts_whole() {
        for text in [
            "",
            "Just a pilot.",
            "## Only one\nheading",
            "Looks: tall\nPast: sea",
        ] {
            assert!(split(text).is_none(), "{text}");
        }
    }
}
