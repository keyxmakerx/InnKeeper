//! Reading places out of short texts.

use crate::memory::text::{sentences, words};

/// In small letters and without its article: "The Old Mill" is "old mill".
pub fn bare(name: &str) -> String {
    let small = name.trim().to_lowercase();
    let article = [
        "the ", "a ", "an ", "der ", "die ", "das ", "le ", "la ", "el ",
    ];
    let bare = article
        .iter()
        .find_map(|article| small.strip_prefix(article));
    bare.unwrap_or(&small).trim().to_owned()
}

/// "The inn, upstairs" is still the inn.
pub fn main_part(place: &str) -> &str {
    let end = place.find([',', '(', ':', ';', '/', '|']);
    let end = end.or_else(|| {
        [" - ", " – ", " — "]
            .iter()
            .find_map(|dash| place.find(dash))
    });
    let main = place[..end.unwrap_or(place.len())].trim();
    if main.is_empty() { place.trim() } else { main }
}

const MOVES: [&str; 16] = [
    "went",
    "left",
    "leaves",
    "leaving",
    "headed",
    "heads",
    "heading",
    "walked",
    "rode",
    "sailed",
    "travelled",
    "traveled",
    "returned",
    "moved",
    "fled",
    "ran",
];
const TOWARDS: [&str; 6] = ["to", "for", "into", "toward", "towards", "back"];
const ARTICLES: [&str; 8] = ["the", "a", "an", "his", "her", "their", "its", "our"];
/// The sentence says that it did not happen, or not yet.
const UNLESS: [&str; 15] = [
    "not", "never", "no", "if", "wants", "wanted", "would", "could", "might", "may", "plans",
    "planned", "hopes", "almost", "nearly",
];
/// What may stand between the person and the verb.
const BEFORE: [&str; 9] = [
    "has", "had", "is", "was", "then", "soon", "already", "just", "secretly",
];
/// What may follow the place. "Went to the harbour master" is not about the harbour.
const AFTER: [&str; 24] = [
    "and", "with", "at", "by", "before", "after", "when", "while", "where", "because", "in", "on",
    "alone", "again", "to", "for", "from", "that", "this", "early", "late", "without", "today",
    "tonight",
];

/// Whether this memory says that `who` went to `place`, as in "Mara has left for
/// the harbour". Both in any case.
///
/// It knows only simple English sentences. What it does not understand moves
/// nobody, which leaves them where they were last seen.
#[cfg(test)]
pub fn goes_to(text: &str, place: &str, who: &str) -> bool {
    ways(text, who).iter().any(|way| way.leads_to(place))
}

/// Where a sentence of a memory says that somebody went.
pub struct Way(Vec<String>);

/// The ways that `who` took by this memory, whatever the places are. Most memories
/// have none, so ask for them before going through the places.
pub fn ways(text: &str, who: &str) -> Vec<Way> {
    let who = words(who);
    if who.is_empty() {
        return Vec::new();
    }
    let who: Vec<&str> = who.split(' ').collect();
    let ways = sentences(text).into_iter().filter_map(|sentence| {
        // A comma ends what is said of the place.
        let marked = sentence.replace([',', ';', ':'], " stopmark ");
        let text = words(&marked);
        let text: Vec<&str> = text.split(' ').collect();
        // "Mara's brother" and "Tom and Mara" are left alone.
        if !text.starts_with(&who) || UNLESS.iter().any(|word| text.contains(word)) {
            return None;
        }
        let rest = &text[who.len()..];
        let skipped = rest.iter().take_while(|word| BEFORE.contains(word)).count();
        let (_, rest) = rest[skipped..]
            .split_first()
            .filter(|(verb, _)| MOVES.contains(verb))?;
        let count =
            |rest: &[&str], all: &[&str]| rest.iter().take_while(|word| all.contains(word)).count();
        let towards = count(rest, &TOWARDS);
        let rest = &rest[towards..];
        let rest = &rest[count(rest, &ARTICLES)..];
        (towards > 0).then(|| Way(rest.iter().map(|word| (*word).to_owned()).collect()))
    });
    ways.collect()
}

impl Way {
    pub fn leads_to(&self, place: &str) -> bool {
        let place = words(&bare(place));
        if place.is_empty() {
            return false;
        }
        let place: Vec<&str> = place.split(' ').collect();
        let is_there =
            place.len() <= self.0.len() && place.iter().zip(&self.0).all(|(a, b)| a == b);
        is_there
            && self
                .0
                .get(place.len())
                .is_none_or(|next| next == "stopmark" || AFTER.contains(&next.as_str()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_loses_its_article_and_its_details() {
        assert_eq!(bare("The Old Mill"), "old mill");
        assert_eq!(bare("Theatre"), "theatre");
        assert_eq!(main_part("The inn, upstairs"), "The inn");
        assert_eq!(main_part("The inn - cellar"), "The inn");
        assert_eq!(main_part("Half-moon Bay"), "Half-moon Bay");
        assert_eq!(main_part("(somewhere)"), "(somewhere)");
        assert_eq!(main_part(" "), "");
    }

    #[test]
    fn only_a_plain_sentence_moves_somebody() {
        let goes = |text| goes_to(text, "The Harbour", "Mara");
        for text in [
            "Mara left for the harbour.",
            "It rains. Mara has gone quiet. Mara went back to the harbour, alone.",
            "mara had already returned to the harbour with Tom",
        ] {
            assert!(goes(text), "{text}");
        }
        for text in [
            "Mara hates the harbour.",
            "Mara never went to the harbour.",
            "Mara went to the harbour master.",
            "Mara's brother left for the harbour.",
            "Tom told Mara that he left for the harbour.",
            "Mara would have left for the harbour.",
            "Mara left the harbour.",
            "Mara went to bed. The harbour is far.",
            "",
        ] {
            assert!(!goes(text), "{text}");
        }
        assert!(!goes_to("Mara went to the harbour", "", "Mara"));
        assert!(!goes_to("Mara went to the harbour", "harbour", ""));
    }
}
