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
pub fn goes_to(text: &str, place: &str, who: &str) -> bool {
    let (place, who) = (words(&bare(place)), words(who));
    if place.is_empty() || who.is_empty() {
        return false;
    }
    let place: Vec<&str> = place.split(' ').collect();
    let who: Vec<&str> = who.split(' ').collect();
    sentences(text).into_iter().any(|sentence| {
        // A comma ends what is said of the place.
        let marked = sentence.replace([',', ';', ':'], " stopmark ");
        let text = words(&marked);
        let text: Vec<&str> = text.split(' ').collect();
        // "Mara's brother" and "Tom and Mara" are left alone.
        if !text.starts_with(&who) || UNLESS.iter().any(|word| text.contains(word)) {
            return false;
        }
        let rest = &text[who.len()..];
        let skipped = rest.iter().take_while(|word| BEFORE.contains(word)).count();
        let Some((_, rest)) = rest[skipped..]
            .split_first()
            .filter(|(verb, _)| MOVES.contains(verb))
        else {
            return false;
        };
        let towards = rest
            .iter()
            .take_while(|word| TOWARDS.contains(word))
            .count();
        let rest = &rest[towards..];
        let articles = rest
            .iter()
            .take_while(|word| ARTICLES.contains(word))
            .count();
        let after = rest[articles..].strip_prefix(place.as_slice());
        towards > 0
            && after.is_some_and(|after| {
                after
                    .first()
                    .is_none_or(|next| *next == "stopmark" || AFTER.contains(next))
            })
    })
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
