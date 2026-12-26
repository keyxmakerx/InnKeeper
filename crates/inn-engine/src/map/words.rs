//! Reading places out of short texts.

use crate::memory::text::{sentences, words};
use crate::text::find_word;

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

/// A house that people also call without this word: "The Lantern" is the Lantern Inn.
const HOUSES: [&str; 15] = [
    "inn",
    "tavern",
    "pub",
    "alehouse",
    "hotel",
    "motel",
    "hostel",
    "guesthouse",
    "lodge",
    "saloon",
    "bar",
    "cafe",
    "café",
    "restaurant",
    "club",
];
/// Other places that have rooms.
const BUILDINGS: [&str; 20] = [
    "house",
    "cottage",
    "cabin",
    "hut",
    "farm",
    "farmhouse",
    "castle",
    "palace",
    "manor",
    "mansion",
    "villa",
    "tower",
    "keep",
    "fortress",
    "temple",
    "monastery",
    "school",
    "academy",
    "hospital",
    "apartment",
];
/// What stands by itself. "The Harbour" is not the Harbour Inn.
const LANDMARKS: [&str; 40] = [
    "harbour",
    "harbor",
    "port",
    "dock",
    "docks",
    "pier",
    "quay",
    "beach",
    "sea",
    "lake",
    "river",
    "bay",
    "island",
    "bridge",
    "ford",
    "mill",
    "mine",
    "market",
    "square",
    "park",
    "garden",
    "station",
    "airport",
    "church",
    "chapel",
    "cathedral",
    "crossroads",
    "road",
    "street",
    "gate",
    "town",
    "city",
    "village",
    "wood",
    "woods",
    "forest",
    "mountain",
    "hill",
    "valley",
    "pass",
];
/// What a story has one of. Every town has a market, a harbour and a square.
const RARE: [&str; 26] = [
    "lighthouse",
    "jetty",
    "mill",
    "windmill",
    "watermill",
    "mine",
    "castle",
    "palace",
    "manor",
    "mansion",
    "villa",
    "keep",
    "fortress",
    "citadel",
    "monastery",
    "abbey",
    "convent",
    "academy",
    "cathedral",
    "observatory",
    "island",
    "lake",
    "pass",
    "ruins",
    "shipyard",
    "airport",
];
/// A part of a house. It says nothing of which house it is.
const ROOMS: [&str; 31] = [
    "room",
    "rooms",
    "bedroom",
    "bedrooms",
    "bathroom",
    "washroom",
    "bath",
    "kitchen",
    "pantry",
    "larder",
    "cellar",
    "basement",
    "attic",
    "loft",
    "parlour",
    "parlor",
    "lounge",
    "lobby",
    "hallway",
    "corridor",
    "landing",
    "stairs",
    "staircase",
    "stairwell",
    "balcony",
    "upstairs",
    "downstairs",
    "floor",
    "chamber",
    "chambers",
    "bed",
];
/// What may stand before the room without saying whose it is, or in which house.
const ANY_ROOM: [&str; 46] = [
    "the",
    "a",
    "an",
    "my",
    "his",
    "her",
    "their",
    "our",
    "your",
    "own",
    "shared",
    "common",
    "guest",
    "guests",
    "private",
    "main",
    "back",
    "front",
    "side",
    "dining",
    "living",
    "sitting",
    "small",
    "large",
    "big",
    "tiny",
    "warm",
    "dark",
    "quiet",
    "empty",
    "spare",
    "other",
    "same",
    "upstairs",
    "downstairs",
    "upper",
    "lower",
    "ground",
    "first",
    "second",
    "third",
    "top",
    "in",
    "on",
    "of",
    "up",
];
/// What may follow a house's short name, besides one of its rooms.
const BESIDES: [&str; 16] = [
    "at", "in", "on", "by", "near", "after", "before", "during", "with", "and", "again", "common",
    "guest", "dining", "back", "front",
];

/// What people call this house for short, in small letters: "lantern" for "The Lantern
/// Inn". None if that would be another place, or no name at all.
pub fn short(name: &str) -> Option<String> {
    let name = words(&bare(main_part(name)));
    let (short, house) = name.rsplit_once(' ')?;
    let last = short.rsplit(' ').next()?;
    let is_other = |word| {
        let lists: [&[&str]; 4] = [&HOUSES, &BUILDINGS, &LANDMARKS, &ROOMS];
        lists.iter().any(|list| list.contains(&word))
    };
    (HOUSES.contains(&house) && !is_other(last)).then(|| short.to_owned())
}

/// Whether a place in words, in small letters, is this house by its [`short`] name. It
/// needs its article: "Saltwick" can be the town around the Saltwick Inn.
pub fn is_short_for(place: &str, short: &str) -> bool {
    let name = format!("the {short}");
    let Some(at) = find_word(place, &name) else {
        return false;
    };
    let rest = &place[at + name.len()..];
    let next = rest.trim_start();
    // "The Lantern Bridge" is something else. "The Lantern's cellar" is not.
    let next = next
        .strip_prefix("'s ")
        .or_else(|| next.strip_prefix("’s "));
    let next = next.unwrap_or(rest).trim_start();
    let word = next.split(|c: char| !c.is_alphanumeric()).next();
    word.is_none_or(|word| word.is_empty() || ROOMS.contains(&word) || BESIDES.contains(&word))
}

/// "The inn" and nothing more: which one, the story has said before. The word itself.
pub fn only_house(place: &str) -> Option<String> {
    let word = bare(main_part(place));
    HOUSES.contains(&word.as_str()).then_some(word)
}

/// "The lighthouse" and nothing more, as the last word of a place's name. `true` if there is
/// hardly ever a second one, so that it is still the same after a while elsewhere.
pub fn only_kind(place: &str) -> Option<(String, bool)> {
    let main = words(main_part(place));
    let word = main.strip_prefix("the ")?;
    let is_part = ROOMS.contains(&word) || ANY_ROOM.contains(&word) || BESIDES.contains(&word);
    (!word.contains(' ') && !is_part).then(|| (word.to_owned(), RARE.contains(&word)))
}

/// "The bedroom" is a part of the house where the story is, and no place on the way.
pub fn is_room(place: &str) -> bool {
    let place = words(main_part(place));
    let mut room = false;
    let plain = place.split(' ').all(|word| {
        let is_number = word.chars().all(|c| c.is_ascii_digit());
        room |= ROOMS.contains(&word);
        ROOMS.contains(&word) || ANY_ROOM.contains(&word) || is_number
    });
    room && plain
}

/// Whether a place of this name has rooms.
pub fn is_building(name: &str) -> bool {
    let name = words(main_part(name));
    let mut words = name.split(' ');
    words.any(|word| HOUSES.contains(&word) || BUILDINGS.contains(&word))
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
    fn a_house_is_known_by_its_short_name() {
        assert_eq!(short("The Lantern Inn").as_deref(), Some("lantern"));
        assert_eq!(short("Lantern Inn, upstairs").as_deref(), Some("lantern"));
        for other in ["The Inn", "The Harbour Inn", "Saltwick Harbour", "Lantern"] {
            assert_eq!(short(other), None, "{other}");
        }
        for place in [
            "The Lantern",
            "the lantern, bedroom upstairs",
            "Upstairs at the Lantern",
            "The Lantern's cellar",
            "The Lantern’s cellar",
            "The Lantern common room",
            "The Lantern - kitchen",
        ] {
            assert!(is_short_for(&place.to_lowercase(), "lantern"), "{place}");
        }
        for place in [
            "Lantern",
            "The Lantern Bridge",
            "The Lanterns",
            "The Red Lantern",
        ] {
            assert!(!is_short_for(&place.to_lowercase(), "lantern"), "{place}");
        }
        assert_eq!(only_house("The inn, by the fire").as_deref(), Some("inn"));
        assert_eq!(only_house("The Red Inn"), None);
    }

    #[test]
    fn a_room_that_names_no_house() {
        for place in [
            "The bedroom",
            "Upstairs",
            "Their room, by the window",
            "Guest room 3",
            "The upstairs hallway",
        ] {
            assert!(is_room(place), "{place}");
        }
        for place in [
            "Mara's bedroom",
            "The throne room",
            "Harbour",
            "The ground",
            "2",
            "",
        ] {
            assert!(!is_room(place), "{place}");
        }
        assert!(is_building("The Lantern Inn, upstairs") && is_building("Castle Carrow"));
        assert!(!is_building("Greywether Pass"));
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
