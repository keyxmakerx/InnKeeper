//! Reading places out of short texts.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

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

/// What else is a part of a house and never stands alone, by its last word.
const SURE_ROOMS: [&str; 26] = [
    "taproom",
    "galley",
    "cafeteria",
    "canteen",
    "classroom",
    "foyer",
    "vestibule",
    "closet",
    "toilet",
    "toilets",
    "restroom",
    "scullery",
    "ballroom",
    "cockpit",
    "quarters",
    "lab",
    "laboratory",
    "medbay",
    "sickbay",
    "dungeon",
    "nursery",
    "dormitory",
    "dorm",
    "refectory",
    "storeroom",
    "antechamber",
];
/// The same, where one word alone could be something else.
const SURE_PAIRS: [&str; 22] = [
    "great hall",
    "throne hall",
    "entrance hall",
    "dining hall",
    "banquet hall",
    "med bay",
    "medical bay",
    "sick bay",
    "cargo bay",
    "engine bay",
    "cargo hold",
    "captains cabin",
    "captain s cabin",
    "crew cabin",
    "crew cabins",
    "guest cabin",
    "passenger cabin",
    "first officer s cabin",
    "main deck",
    "upper deck",
    "lower deck",
    "gun deck",
];
/// Rooms of a house, or places of their own.
const MAYBE_ROOMS: [&str; 31] = [
    "library",
    "office",
    "study",
    "hall",
    "gym",
    "workshop",
    "studio",
    "garage",
    "bridge",
    "hold",
    "deck",
    "cabin",
    "bar",
    "infirmary",
    "gallery",
    "chapel",
    "vault",
    "cell",
    "cells",
    "crypt",
    "armoury",
    "armory",
    "tower",
    "turret",
    "stage",
    "stable",
    "stables",
    "greenhouse",
    "den",
    "laundry",
    "reception",
];
/// Parts of a house without a roof. The first few never stand alone.
const OPEN_PARTS: [&str; 11] = [
    "balcony",
    "rooftop",
    "roof",
    "courtyard",
    "terrace",
    "porch",
    "patio",
    "veranda",
    "yard",
    "garden",
    "deck",
];
const SURE_OPEN: usize = 4;
/// In a house, but not which part of it.
const VAGUE: [&str; 6] = ["rooms", "upstairs", "downstairs", "floor", "landing", "bed"];
/// What a room is like just now, which is no other room.
const MOODS: [&str; 10] = [
    "warm", "dark", "quiet", "empty", "same", "big", "large", "small", "tiny", "other",
];
const WHOSE: [&str; 6] = ["my", "his", "her", "their", "our", "your"];
const SMALL_ROOMS: [&str; 14] = [
    "bathroom",
    "washroom",
    "closet",
    "toilet",
    "toilets",
    "restroom",
    "pantry",
    "larder",
    "scullery",
    "storeroom",
    "vestibule",
    "cell",
    "balcony",
    "porch",
];
const LARGE_ROOMS: [&str; 14] = [
    "taproom",
    "hall",
    "ballroom",
    "cafeteria",
    "canteen",
    "refectory",
    "hold",
    "bay",
    "deck",
    "courtyard",
    "garden",
    "yard",
    "hallway",
    "corridor",
];
/// What has rooms too, though nobody sleeps there.
const MORE_BUILDINGS: [&str; 31] = [
    "station",
    "ship",
    "boat",
    "yacht",
    "barge",
    "submarine",
    "spaceship",
    "starship",
    "train",
    "church",
    "chapel",
    "cathedral",
    "abbey",
    "mill",
    "airport",
    "office",
    "offices",
    "bakery",
    "shop",
    "library",
    "museum",
    "theatre",
    "theater",
    "prison",
    "jail",
    "bunker",
    "clinic",
    "lighthouse",
    "flat",
    "penthouse",
    "university",
];

/// How much of a house a room takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum RoomKind {
    Small,
    #[default]
    Usual,
    Large,
    /// Without a roof, such as a yard.
    Open,
}

/// Where in its house a room lies, as far as its name tells.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default, Serialize, Deserialize, TS,
)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Storey {
    Below,
    /// Where one comes in, or nobody has said.
    #[default]
    Entrance,
    Above,
    /// Over all others.
    Top,
}

pub fn storey(name: &str) -> Storey {
    const BELOW: [&str; 8] = [
        "cellar",
        "cellars",
        "basement",
        "dungeon",
        "dungeons",
        "crypt",
        "catacombs",
        "undercroft",
    ];
    let name = words(name);
    let has = |all: &[&str]| name.split(' ').any(|word| all.contains(&word));
    if has(&["attic", "loft", "garret", "rooftop", "roof"]) || name == "top floor" {
        Storey::Top
    } else if has(&["upstairs", "upper"]) {
        Storey::Above
    } else if has(&BELOW)
        || name == "below"
        || ["below deck", "lower deck"]
            .iter()
            .any(|deck| name.contains(deck))
    {
        Storey::Below
    } else {
        Storey::Entrance
    }
}

/// Where somebody sleeps: upstairs, in a house of which an upper floor is known.
pub fn is_bedroom(name: &str) -> bool {
    const BEDROOMS: [&str; 6] = [
        "bedroom",
        "bedchamber",
        "guestroom",
        "guest room",
        "dormitory",
        "nursery",
    ];
    let whose = name.to_lowercase().replace('’', "'");
    let name = words(name);
    BEDROOMS.iter().any(|room| name.contains(room))
        || whose.ends_with("'s room")
        || whose.ends_with("s' room")
}

/// One part of a place in words, as a part of a house.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Part {
    kind: RoomKind,
    /// It cannot stand alone.
    sure: bool,
}

fn part(place: &str) -> Option<Part> {
    let place = words(&bare(place));
    let mut words: Vec<&str> = place.split(' ').collect();
    // "Classroom 2B", "guest room 3".
    let is_number = |word: &&str| word.len() < 2 || word.contains(|c: char| c.is_ascii_digit());
    if words.len() > 1 && words.last().is_some_and(is_number) {
        words.pop();
    }
    let last = *words.last().filter(|word| !word.is_empty())?;
    if words.len() > 5 || (VAGUE.contains(&last) && !is_room(&place)) {
        return None;
    }
    let ends_in = |list: &[&str]| {
        let all = words.join(" ");
        list.iter().any(|pair| {
            let rest = all.strip_suffix(pair);
            rest.is_some_and(|rest| rest.is_empty() || rest.ends_with(' '))
        })
    };
    let is_open = OPEN_PARTS.contains(&last);
    let is_maybe = MAYBE_ROOMS.contains(&last);
    // "The school library".
    let has_house = words.len() > 1 && is_building(&words[..words.len() - 1].join(" "));
    let sure = ROOMS.contains(&last)
        || SURE_ROOMS.contains(&last)
        || ends_in(&SURE_PAIRS)
        || OPEN_PARTS[..SURE_OPEN].contains(&last)
        || (last.ends_with("room") && last != "mushroom")
        || (is_maybe && has_house);
    (sure || is_open || is_maybe).then(|| Part {
        kind: match last {
            _ if is_open => RoomKind::Open,
            _ if SMALL_ROOMS.contains(&last) => RoomKind::Small,
            _ if LARGE_ROOMS.contains(&last) => RoomKind::Large,
            _ => RoomKind::Usual,
        },
        sure,
    })
}

/// Whether these words alone name a part of a house, and how large it is. More words
/// count than for [`is_room`], which also decides who is where.
pub fn inner(place: &str) -> Option<RoomKind> {
    part(main_part(place))
        .filter(|one| one.sure)
        .map(|one| one.kind)
}

/// A kind of house, by its words. Then rooms that hardly any other house has, and rooms
/// that it has too, where somebody who is in there says no more than "the library".
type Belongs = (
    &'static [&'static str],
    &'static [&'static str],
    &'static [&'static str],
);
const BELONGS: [Belongs; 6] = [
    (
        &["school", "academy", "university", "college"],
        &[
            "classroom",
            "sick bay",
            "sickbay",
            "nurse s office",
            "nurses office",
            "headmaster s office",
            "headmistress s office",
            "principal s office",
            "staff room",
            "staffroom",
            "teachers lounge",
            "lecture hall",
            "assembly hall",
            "detention room",
        ],
        &[
            "infirmary",
            "gym",
            "gymnasium",
            "library",
            "hall",
            "auditorium",
            "courtyard",
            "roof",
            "office",
        ],
    ),
    (
        &["hospital", "clinic"],
        &[
            "operating theatre",
            "operating theater",
            "operating room",
            "emergency room",
            "examination room",
            "exam room",
            "recovery room",
            "patient room",
            "maternity ward",
            "hospital ward",
        ],
        &[
            "ward",
            "reception",
            "office",
            "pharmacy",
            "morgue",
            "courtyard",
            "roof",
        ],
    ),
    (
        &["office", "offices", "headquarters"],
        &["meeting room", "conference room", "boardroom", "break room"],
        &["reception", "roof"],
    ),
    (
        &["police station", "prison", "jail"],
        &[
            "holding cell",
            "holding cells",
            "interview room",
            "interrogation room",
            "evidence room",
        ],
        &["cell", "cells", "reception", "office", "yard"],
    ),
    (
        &["castle", "palace", "keep", "fortress", "manor", "mansion"],
        &["throne room", "throne hall", "great hall", "banquet hall"],
        &[
            "library", "study", "gallery", "hall", "armoury", "armory", "crypt",
        ],
    ),
    (
        &[
            "ship",
            "boat",
            "yacht",
            "submarine",
            "spaceship",
            "starship",
            "space station",
        ],
        &[
            "sick bay",
            "sickbay",
            "med bay",
            "medbay",
            "medical bay",
            "cargo hold",
            "cargo bay",
            "engine room",
            "crew quarters",
            "captain s cabin",
        ],
        &["bridge", "deck", "hold", "cabin", "infirmary"],
    ),
];

/// Whether the last word is for something that stands by itself.
pub fn is_landmark(name: &str) -> bool {
    let name = words(main_part(name));
    let last = name.rsplit(' ').next().unwrap_or_default();
    LANDMARKS.contains(&last)
}

/// How a room goes with a house by the names of both.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fits {
    /// Houses of this kind have such a room, and so do others.
    Also(RoomKind),
    /// Hardly any other house has one.
    Own(RoomKind),
}

impl Fits {
    pub fn kind(self) -> RoomKind {
        match self {
            Self::Also(kind) | Self::Own(kind) => kind,
        }
    }
}

/// Whether a house of this name has such a room: a school has a sick bay. None too for
/// what is a house itself, such as another school's library.
pub fn fits(room: &str, house: &str) -> Option<Fits> {
    let place = words(&bare(main_part(room)));
    let number = |word: &str| word.contains(|c: char| c.is_ascii_digit());
    let name = place.rsplit_once(' ').filter(|(_, last)| number(last));
    let name = name.map_or(&*place, |(name, _)| name);
    let house = words(main_part(house));
    let kind = part(&place).map_or(RoomKind::Usual, |part| part.kind);
    // The school gate is no school.
    let is_house = |one: &&str| {
        house.ends_with(*one) || (find_word(&house, one).is_some() && !is_landmark(&house))
    };
    let of_house = |(houses, ..): &&Belongs| houses.iter().any(is_house);
    let mut kinds = BELONGS.iter().filter(of_house).map(|(_, own, also)| {
        let is_own = own.iter().any(|one| {
            let before = name.strip_suffix(one);
            before.is_some_and(|before| before.is_empty() || before.ends_with(' '))
        });
        if is_own {
            Some(Fits::Own(kind))
        } else {
            // "The city library" is another one.
            also.contains(&name).then_some(Fits::Also(kind))
        }
    });
    kinds.find_map(|fits| fits)
}

/// Whether a place of this name has rooms, so that one that could also stand alone is
/// one of them.
pub fn has_rooms(name: &str) -> bool {
    let name = words(main_part(name));
    is_building(&name) || name.split(' ').any(|word| MORE_BUILDINGS.contains(&word))
}

/// Whether a building of this name is so large that it stands by itself in a town.
pub fn is_large(name: &str) -> bool {
    let name = words(main_part(name));
    let is_it = |word| {
        matches!(
            word,
            "university"
                | "college"
                | "school"
                | "academy"
                | "hospital"
                | "castle"
                | "palace"
                | "cathedral"
                | "abbey"
                | "monastery"
        )
    };
    name.split(' ').any(is_it)
}

/// Whether a place of this name lies in a building.
pub fn is_indoors(name: &str) -> bool {
    inner(name).is_some() || is_room(name)
}

/// Whether it is a part of a larger building, such as a wing, that has rooms of its own.
pub fn is_part(name: &str) -> bool {
    let words = words(main_part(name));
    let is_wing = |word| {
        matches!(
            word,
            "wing" | "annex" | "annexe" | "department" | "quarters"
        )
    };
    words.split(' ').any(is_wing) || (is_indoors(name) && !has_rooms(name))
}

/// What a place in several parts says of a house.
#[derive(Debug, PartialEq, Eq)]
pub enum Parts<'a> {
    /// "The Lantern, kitchen" or "Kitchen, the Lantern".
    Room {
        house: &'a str,
        room: &'a str,
        kind: RoomKind,
        /// The house comes first.
        inwards: bool,
    },
    /// "Alderbrook, the market": whatever comes first is more than one house.
    Area(&'a str),
}

/// `is_house` is whether these words are known to be a house.
pub fn parts(place: &str, is_house: impl Fn(&str) -> bool) -> Option<Parts<'_>> {
    let all: Vec<&str> = place
        .split([',', '(', ')', ':', ';', '/', '|'])
        .flat_map(|one| one.split(" - "))
        .flat_map(|one| one.split(" – "))
        .flat_map(|one| one.split(" — "))
        .map(str::trim)
        .filter(|one| !one.is_empty())
        .collect();
    let (first, rest) = all.split_first()?;
    let kinds: Vec<Option<Part>> = rest.iter().map(|one| part(one)).collect();
    let is_known = |house: &str| has_rooms(house) || is_house(house);
    let is_area = |name: &str| {
        let name = words(name);
        let last = name.rsplit(' ').next().unwrap_or_default();
        LANDMARKS.contains(&last) && !has_rooms(&name)
    };
    let own = part(first);
    let deeper = kinds.iter().flatten().any(|one| one.sure);
    if own.is_none_or(|own| !own.sure && deeper) && !rest.is_empty() {
        if is_area(first) {
            return Some(Parts::Area(first));
        }
        let Some(kinds) = kinds.iter().copied().collect::<Option<Vec<Part>>>() else {
            let other = rest.iter().zip(&kinds).filter(|(_, kind)| kind.is_none());
            let mut other = other.map(|(name, _)| *name);
            return other
                .any(|name| is_area(name) || has_rooms(name))
                .then_some(Parts::Area(first));
        };
        return (deeper || is_known(first)).then(|| Parts::Room {
            house: first,
            room: rest[rest.len() - 1],
            kind: kinds[kinds.len() - 1].kind,
            inwards: true,
        });
    }
    let own = own?;
    let at = kinds.iter().position(Option::is_none)?;
    let house = rest[at];
    let fits = (own.sure && !is_area(house)) || is_known(house);
    fits.then_some(Parts::Room {
        house,
        room: first,
        kind: own.kind,
        inwards: false,
    })
}

/// A room as it is told apart from the others of its house, in small letters, and as it
/// is written. None if the words do not say which one it is.
pub fn room_name(room: &str) -> Option<(String, String)> {
    let all: Vec<&str> = room.split_whitespace().collect();
    let small = |word: &str| words(word);
    let is_article = |word: &&&str| ["the", "a", "an"].contains(&small(word).as_str());
    let kept = all
        .iter()
        .skip_while(|word| is_article(word) || MOODS.contains(&small(word).as_str()));
    let kept: Vec<&str> = kept.copied().collect();
    let name = kept.join(" ");
    let key = words(&name);
    let last = key.rsplit(' ').next()?;
    let is_whose = key.split(' ').any(|word| WHOSE.contains(&word));
    if key.is_empty() || is_whose || VAGUE.contains(&last) {
        return None;
    }
    Some((key, capital(&name)))
}

/// With a large first letter.
pub fn capital(name: &str) -> String {
    let mut letters = name.chars();
    let first = letters.next().into_iter().flat_map(char::to_uppercase);
    first.chain(letters).collect()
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

    #[test]
    fn a_part_of_a_house_is_told_from_a_place_of_its_own() {
        for room in [
            "The kitchen",
            "Guest room 3",
            "Classroom 2B",
            "Mira's room",
            "Captain's cabin",
            "Med bay",
            "The school library",
            "Rooftop",
        ] {
            assert!(inner(room).is_some(), "{room}");
        }
        for other in [
            "The library",
            "Old Tom's cabin",
            "The forest floor",
            "The river bed",
            "Stable yard",
            "Mushroom",
            "Town hall",
            "",
        ] {
            assert_eq!(inner(other), None, "{other}");
        }
    }

    #[test]
    fn a_kind_of_house_has_its_rooms() {
        let school = "Brook Vale School";
        for (room, house) in [
            ("Sick bay", school),
            ("Classroom 2B", school),
            ("The headmaster's office", school),
            ("Interview room 2", "The police station"),
            ("Sick bay", "The good ship Halcyon"),
        ] {
            assert!(matches!(fits(room, house), Some(Fits::Own(_))), "{room}");
        }
        for (room, house) in [("The library", school), ("Ward 3", "St Mary's Hospital")] {
            assert!(matches!(fits(room, house), Some(Fits::Also(_))), "{room}");
        }
        for (room, house) in [
            ("The city library", school),
            ("Kitchen", school),
            ("Sick bay", "Station"),
            ("The library", "The Lantern Inn"),
            ("Old schoolyard", school),
            ("Sick bay", "The school gate"),
        ] {
            assert_eq!(fits(room, house), None, "{room}");
        }
    }

    #[test]
    fn a_house_is_read_from_either_end() {
        let no = |_: &str| false;
        let of = |place| match parts(place, no) {
            Some(Parts::Room { house, room, .. }) => (house, room),
            Some(Parts::Area(area)) => (area, "AREA"),
            None => ("", ""),
        };
        for (place, house, room) in [
            ("The Lantern, kitchen", "The Lantern", "kitchen"),
            ("Kitchen (the flat)", "the flat", "Kitchen"),
            ("The Lantern - upstairs, room 3", "The Lantern", "room 3"),
            ("Bridge, Kestrel Station", "Kestrel Station", "Bridge"),
            ("The library, back room", "The library", "back room"),
            ("The Lantern Inn, library", "The Lantern Inn", "library"),
            // What could be a street or a town is no house.
            ("The Lantern, library", "", ""),
            ("Bridge, Alderbrook", "", ""),
            ("The harbour, storeroom", "The harbour", "AREA"),
            ("Alderbrook, the market", "Alderbrook", "AREA"),
            ("Alderbrook, the inn, kitchen", "Alderbrook", "AREA"),
            ("The Lantern, by the fire", "", ""),
            ("The kitchen", "", ""),
            (", ,", "", ""),
        ] {
            assert_eq!(of(place), (house, room), "{place}");
        }
        assert!(parts("The Lantern, library", |_| true).is_some());
    }

    #[test]
    fn a_room_goes_by_what_tells_it_apart() {
        let key = |room| room_name(room).map(|(key, _)| key);
        assert_eq!(key("the dark kitchen").as_deref(), Some("kitchen"));
        assert_eq!(key("Guest room 3").as_deref(), Some("guest room 3"));
        for none in ["her bedroom", "upstairs", "The second floor", "warm", ""] {
            assert_eq!(key(none), None, "{none}");
        }
        assert_eq!(capital("élan"), "Élan");
    }
}
