//! The same for pieces, which say in their own terms when they are used.

use std::collections::HashSet;
use std::ops::Range;

use inn_protocol::{AlsoRule, Importance, PromptPlace, Triggers, Usage};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::{ActiveEntry, DEFAULT_SCAN_DEPTH, Key, KeyStyle, Place, Recent, lore_cost};
use crate::map::words::{is_short_for, short};
use crate::prompt::{Part, PartKind, Sent};
use crate::random::Random;
use crate::text::find_word;
use crate::work::Work;
use crate::{Macros, NoteRole, private_debug};

/// A piece of lore or an event, with only what one voice may read. Made by
/// [`crate::scene_for`].
#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct LorePiece {
    pub id: Uuid,
    /// So that the user can see why it is there. Never sent. Empty for a spoiler
    /// that this voice may not name.
    pub title: String,
    pub texts: Vec<PlacedText>,
    /// As set for this roleplay.
    pub usage: Usage,
    pub importance: Importance,
    pub links: Vec<Uuid>,
    /// The character it belongs to, for `{{char}}`.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub char: Option<String>,
    /// Only for a place.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub spot: Option<Spot>,
    /// Used whatever `usage` says: an event that is running.
    pub now: bool,
    /// It fits the scene, so it comes in although nothing calls for it, if there is
    /// room. The lowest number fits best.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub fits: Option<usize>,
}

/// What is needed to see that the scene is at this place.
#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Spot {
    pub name: String,
    /// One line with the names of the places that this one leads to, as far as this
    /// voice may know them. Empty if there are none. Sent while the scene is here.
    pub ways: String,
}

/// What a piece says in one place.
#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct PlacedText {
    pub place: PromptPlace,
    pub text: String,
}

private_debug!(LorePiece, PlacedText, Spot);

impl LorePiece {
    fn macros(&self, shared: &Macros) -> Macros {
        Macros {
            char: self.char.as_ref().unwrap_or(&shared.char).clone(),
            ..shared.clone()
        }
    }

    /// The most it can take up.
    pub(crate) fn cost(&self) -> usize {
        let ways = self.spot.iter().map(|spot| lore_cost(&spot.ways));
        let texts = self.texts.iter().map(|text| lore_cost(&text.text));
        texts.chain(ways).sum()
    }

    /// Used on every turn, with the same text.
    fn is_steady(&self) -> bool {
        let changes = |text: &PlacedText| {
            let text = text.text.to_lowercase();
            ["{{random", "{{roll"]
                .iter()
                .any(|name| text.contains(name))
        };
        self.usage.always
            && !self.now
            && self.usage.chance >= 100
            && !self.texts.iter().any(changes)
    }
}

pub(crate) struct PieceScan<'a> {
    pub pieces: &'a [LorePiece],
    /// What those on stage link to.
    pub links: &'a [Uuid],
    /// As in [`super::LoreScan`].
    pub lines: &'a [String],
    /// Where the story is now, in the words of its stamp.
    pub place: &'a str,
    pub budget: usize,
    pub macros: &'a Macros,
}

/// The most that comes in because it fits, and what that may cost. Every reply
/// pays for it.
const MOST_THAT_FIT: usize = 3;
const TOKENS_THAT_FIT: usize = 400;

struct Words {
    any: Vec<Key>,
    also: Vec<Key>,
    rule: AlsoRule,
    depth: usize,
}

impl Words {
    fn new(words: &Triggers, macros: &Macros, work: &Work) -> Self {
        let style = KeyStyle {
            pattern: words.patterns,
            exact_case: words.exact_case,
            whole_words: words.whole_words,
        };
        let keys = |words: &[inn_protocol::Private<String>]| {
            words
                .iter()
                .filter_map(|word| Key::new(&macros.expand(word.expose()), style, work))
                .collect()
        };
        Self {
            any: keys(&words.any),
            also: keys(&words.also),
            rule: words.also_rule,
            depth: words
                .look_back
                .map_or(DEFAULT_SCAN_DEPTH, |depth| depth as usize),
        }
    }

    fn appear(&self, recent: &Recent, work: &Work) -> bool {
        let (text, lowered) = recent.last(self.depth);
        let hit = |key: &Key| key.matches(text, lowered, work);
        self.any.iter().any(hit)
            && (self.also.is_empty()
                || match self.rule {
                    AlsoRule::Any => self.also.iter().any(hit),
                    AlsoRule::All => self.also.iter().all(hit),
                    AlsoRule::NotAll => !self.also.iter().all(hit),
                    AlsoRule::None => !self.also.iter().any(hit),
                })
    }
}

/// Whether these words appear in this one message.
pub(crate) fn calls(words: &Triggers, macros: &Macros, line: &str, work: &Work) -> bool {
    let words = Words::new(words, macros, work);
    let recent = Recent::new(&[line.to_owned()], words.depth);
    words.appear(&recent, work)
}

/// The same for the newest of these messages, as many as the words look back.
pub(crate) fn calls_in(words: &Triggers, macros: &Macros, lines: &[String], work: &Work) -> bool {
    let words = Words::new(words, macros, work);
    let recent = Recent::new(lines, words.depth);
    words.appear(&recent, work)
}

/// Which of the pieces are where the scene is. A name counts before the words
/// that a piece comes in by, and "Old harbour" before "Harbour".
fn here(pieces: &[LorePiece], place: &str, macros: &Macros) -> Vec<bool> {
    let place = place.to_lowercase();
    let find = |word: &str, piece: &LorePiece| {
        let word = piece.macros(macros).expand(word).trim().to_lowercase();
        find_word(&place, &word).map(|at| at..at + word.len())
    };
    let named = |piece: &LorePiece| find(&piece.spot.as_ref()?.name, piece);
    let worded = |piece: &LorePiece| {
        let words = &piece.usage.words;
        piece.spot.as_ref().filter(|_| !words.patterns)?;
        let mut words = words.any.iter();
        words.find_map(|word| find(word.expose(), piece))
    };
    let mut found: Vec<Option<Range<usize>>> = pieces.iter().map(named).collect();
    // "The Lantern" is the Lantern Inn, if no other place here is called that.
    if found.iter().all(Option::is_none) {
        let short_for = |piece: &LorePiece| {
            let name = piece.macros(macros).expand(&piece.spot.as_ref()?.name);
            let is_meant = short(&name).is_some_and(|short| is_short_for(&place, &short));
            is_meant.then_some(0..place.len())
        };
        found = pieces.iter().map(short_for).collect();
        if found.iter().flatten().count() > 1 {
            found.fill(None);
        }
    }
    if found.iter().all(Option::is_none) {
        found = pieces.iter().map(worded).collect();
    }
    let is_part = |one: &Range<usize>| {
        let mut others = found.iter().flatten();
        others.any(|other| other.start <= one.start && one.end <= other.end && other != one)
    };
    let is_here = |one: &Option<Range<usize>>| one.as_ref().is_some_and(|one| !is_part(one));
    found.iter().map(is_here).collect()
}

/// For each piece, what decides whether it is used.
struct Calls {
    /// The scene is there.
    here: Vec<bool>,
    lucky: Vec<bool>,
    called: Vec<bool>,
}

impl Calls {
    fn of(scan: &PieceScan, work: &Work) -> Self {
        let words: Vec<Words> = scan
            .pieces
            .iter()
            .map(|piece| Words::new(&piece.usage.words, &piece.macros(scan.macros), work))
            .collect();
        let deepest = words.iter().map(|words| words.depth).max();
        let recent = Recent::new(scan.lines, deepest.unwrap_or_default());

        let mut random = Random::new(scan.macros.turn_seed);
        // Rolled for each piece, used or not, so that one more piece in use does not
        // change what happens to the others.
        let lucky: Vec<bool> = scan
            .pieces
            .iter()
            .map(|piece| random.fraction() * 100.0 < f64::from(piece.usage.chance))
            .collect();
        let here = here(scan.pieces, scan.place, scan.macros);
        let mut called: Vec<bool> = scan
            .pieces
            .iter()
            .zip(&words)
            .zip(&here)
            .map(|((piece, words), here)| {
                piece.now || *here || piece.usage.always || words.appear(&recent, work)
            })
            .collect();
        // Chance has no say in where the scene is.
        let lucky: Vec<bool> = lucky.iter().zip(&here).map(|(a, b)| *a || *b).collect();
        let used = |piece: &LorePiece, called: bool, lucky: bool| called && (lucky || piece.now);
        let all = || scan.pieces.iter().zip(&lucky);
        let links: HashSet<Uuid> = all()
            .zip(&called)
            .filter(|((piece, lucky), called)| used(piece, **called, **lucky))
            .flat_map(|((piece, _), _)| &piece.links)
            .chain(scan.links)
            .copied()
            .collect();
        for (piece, called) in scan.pieces.iter().zip(&mut called) {
            *called |= piece.usage.when_linked && links.contains(&piece.id);
        }
        Self {
            here,
            lucky,
            called,
        }
    }
}

/// Which of the pieces come in anyway.
pub(crate) fn come_in(scan: &PieceScan, work: &Work) -> Vec<bool> {
    Calls::of(scan, work).called
}

/// The pieces to include, in prompt order. One brings in those it links to, but
/// they bring in no others.
/// Also gives all of them as parts, used or not.
pub(crate) fn activate_pieces(scan: &PieceScan, work: &Work) -> (Vec<ActiveEntry>, Vec<Part>) {
    let Calls {
        here,
        lucky,
        called,
    } = Calls::of(scan, work);
    let used = |piece: &LorePiece, called: bool, lucky: bool| called && (lucky || piece.now);
    let all = || scan.pieces.iter().zip(&lucky);

    let mut parts = Vec::new();
    let mut active: Vec<(usize, &LorePiece)> = Vec::new();
    for (at, ((piece, lucky), called)) in all().zip(called).enumerate() {
        if used(piece, called, *lucky) {
            active.push((at, piece));
        }
        let leads_on = here[at]
            && piece
                .spot
                .as_ref()
                .is_some_and(|spot| !spot.ways.is_empty());
        if !piece.texts.is_empty() || leads_on {
            let part = Part::of(PartKind::Lore, 1, piece.cost()).from(piece.id, &piece.title);
            parts.push(part.sent(match (used(piece, called, *lucky), called) {
                // Until there turns out to be room.
                (true, _) => Sent::NoRoom,
                (false, true) => Sent::Chance,
                (false, false) => Sent::NotCalledFor,
            }));
        }
    }
    active.sort_by_key(|(at, piece)| {
        let first = (piece.is_steady(), here[*at], piece.importance, piece.now);
        std::cmp::Reverse(first)
    });
    let mut left = scan.budget;
    let mut fitting: Vec<((i32, usize), Vec<ActiveEntry>)> = Vec::new();
    // After all that is called for, so that it never takes the place of that. What it
    // links to stays out.
    let mut near: Vec<(usize, &LorePiece)> = scan
        .pieces
        .iter()
        .enumerate()
        .filter(|(at, piece)| piece.fits.is_some() && active.iter().all(|(used, _)| used != at))
        .collect();
    near.sort_by_key(|(_, piece)| piece.fits);
    let (mut most, mut for_near) = (MOST_THAT_FIT, TOKENS_THAT_FIT);
    let called = active.len();
    for (n, (at, piece)) in active.into_iter().chain(near).enumerate() {
        let is_near = n >= called;
        let macros = piece.macros(scan.macros);
        let texts = piece.texts.iter().map(|text| ActiveEntry {
            text: macros.expand(&text.text).trim().to_owned(),
            place: place(text.place),
            opening: piece.is_steady(),
            title: Some(piece.title.clone()).filter(|title| !title.is_empty()),
        });
        // Beside the newest message, because it changes with the scene.
        let ways = piece
            .spot
            .iter()
            .filter(|_| here[at])
            .map(|spot| ActiveEntry {
                text: macros.expand(&spot.ways),
                place: Place::AfterCharacter,
                opening: false,
                title: Some(piece.title.clone()).filter(|title| !title.is_empty()),
            });
        let texts = texts.chain(ways).filter(|entry| !entry.text.is_empty());
        let texts: Vec<ActiveEntry> = texts.collect();
        let cost = texts.iter().map(|entry| lore_cost(&entry.text)).sum();
        if is_near {
            if texts.is_empty() || most == 0 || cost > for_near.min(left) {
                continue;
            }
            most -= 1;
            for_near -= cost;
        }
        if let Some(rest) = left.checked_sub(cost) {
            left = rest;
            let mut parts = parts.iter_mut();
            if let Some(part) = parts.find(|part| part.id == Some(piece.id)) {
                part.sent = if is_near { Sent::Fits } else { Sent::All };
                let words: Vec<&str> = texts.iter().map(|entry| entry.text.as_str()).collect();
                part.text = words.join("\n\n");
                part.tokens = cost;
            }
            fitting.push(((piece.usage.order, at), texts));
        }
    }
    fitting.sort_by_key(|(order, _)| *order);
    let active = fitting.into_iter().flat_map(|(_, texts)| texts).collect();
    (active, parts)
}

fn place(place: PromptPlace) -> Place {
    match place {
        PromptPlace::Instructions => Place::Instructions,
        PromptPlace::BeforeCharacters => Place::BeforeCharacter,
        PromptPlace::Auto | PromptPlace::AfterCharacters => Place::AfterCharacter,
        PromptPlace::Scenario => Place::Scenario,
        PromptPlace::AmongMessages { below } => Place::AtDepth {
            depth: below as usize,
            role: NoteRole::System,
        },
        PromptPlace::End => Place::End,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn lore(n: u128, usage: Usage) -> LorePiece {
        LorePiece {
            id: id(n),
            title: format!("piece {n}"),
            texts: vec![PlacedText {
                place: PromptPlace::Auto,
                text: format!("Text {n}."),
            }],
            usage,
            importance: Importance::Standard,
            links: Vec::new(),
            char: None,
            spot: None,
            now: false,
            fits: None,
        }
    }

    fn words(any: &[&str]) -> Usage {
        let mut usage = Usage::default();
        usage.words.any = any.iter().map(|word| (*word).to_owned().into()).collect();
        usage
    }

    fn always() -> Usage {
        Usage {
            always: true,
            ..Usage::default()
        }
    }

    fn found(pieces: &[LorePiece], links: &[Uuid], lines: &[&str], budget: usize) -> Vec<String> {
        let lines: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();
        let macros = Macros {
            char: "Wren".into(),
            user: "Sam".into(),
            chat_seed: 1,
            turn_seed: 1,
        };
        let scan = PieceScan {
            pieces,
            links,
            lines: &lines,
            place: "",
            budget,
            macros: &macros,
        };
        let (active, parts) = activate_pieces(&scan, &Work::new());
        let sent = parts.iter().filter(|part| part.sent == Sent::All);
        assert_eq!(sent.count(), active.len());
        active.into_iter().map(|entry| entry.text).collect()
    }

    #[test]
    fn the_short_name_of_a_house_is_its_place_too() {
        let macros = Macros {
            char: "Wren".into(),
            user: "Sam".into(),
            chat_seed: 1,
            turn_seed: 1,
        };
        let place = |n, name: &str| LorePiece {
            spot: Some(Spot {
                name: name.into(),
                ways: String::new(),
            }),
            ..lore(n, Usage::default())
        };
        let mut pieces = vec![place(1, "The Lantern Inn"), place(2, "Saltwick")];
        for (at, expected) in [
            ("The Lantern Inn, the common room", [true, false]),
            ("The Lantern", [true, false]),
            ("the Lantern's cellar", [true, false]),
            ("Lantern Bridge", [false, false]),
            ("Saltwick, near the Lantern", [false, true]),
        ] {
            assert_eq!(here(&pieces, at, &macros), expected, "{at}");
        }
        // It could be either.
        pieces.push(place(3, "The Lantern Tavern"));
        assert_eq!(here(&pieces, "The Lantern", &macros), [false; 3]);
    }

    #[test]
    fn any_way_of_being_used_is_enough() {
        let mut fits = lore(4, Usage::default());
        fits.now = true;
        let pieces = [
            lore(1, always()),
            lore(2, words(&["harbour"])),
            lore(3, words(&["{{char}}"])),
            fits,
            lore(5, Usage::default()),
        ];
        let near = ["The harbour.", "a", "b", "c"];
        assert_eq!(
            found(&pieces, &[], &near, 999),
            ["Text 1.", "Text 2.", "Text 4."]
        );
        // Four messages back, unless it says otherwise.
        let far = ["The harbour.", "a", "b", "c", "Wren?"];
        assert_eq!(
            found(&pieces, &[], &far, 999),
            ["Text 1.", "Text 3.", "Text 4."]
        );
        let mut deep = pieces.clone();
        deep[1].usage.words.look_back = Some(5);
        assert!(found(&deep, &[], &far, 999).contains(&"Text 2.".to_owned()));
    }

    #[test]
    fn a_second_list_narrows_the_first() {
        for (rule, both, one) in [
            (AlsoRule::Any, true, true),
            (AlsoRule::All, true, false),
            (AlsoRule::NotAll, false, true),
            (AlsoRule::None, false, false),
        ] {
            let mut usage = words(&["harbour"]);
            usage.words.also = vec!["night".to_owned().into(), "rain".to_owned().into()];
            usage.words.also_rule = rule;
            let used = |line| !found(&[lore(1, usage.clone())], &[], &[line], 99).is_empty();
            assert_eq!(used("harbour, night, rain"), both, "{rule:?}");
            assert_eq!(used("harbour, night"), one, "{rule:?}");
            assert!(!used("night, rain"));
        }
    }

    #[test]
    fn links_go_one_step() {
        let linked = Usage {
            when_linked: true,
            ..Usage::default()
        };
        let mut pieces = [
            lore(1, words(&["harbour"])),
            lore(2, linked.clone()),
            lore(3, linked),
            lore(4, Usage::default()),
        ];
        pieces[0].links = vec![id(2), id(4)];
        pieces[1].links = vec![id(3)];
        assert_eq!(
            found(&pieces, &[], &["harbour"], 99),
            ["Text 1.", "Text 2."]
        );
        assert!(found(&pieces, &[], &["Hm."], 99).is_empty());
        assert_eq!(found(&pieces, &[id(3)], &["Hm."], 99), ["Text 3."]);
    }

    #[test]
    fn importance_decides_what_fits_and_order_where_it_stands() {
        let mut pieces = [lore(1, always()), lore(2, always()), lore(3, always())];
        pieces[0].importance = Importance::Minor;
        pieces[2].importance = Importance::Critical;
        pieces[2].usage.order = 500;
        let room = pieces[0].cost() * 2;
        assert_eq!(found(&pieces, &[], &[], room), ["Text 2.", "Text 3."]);
    }

    #[test]
    fn chance_is_rolled() {
        let maybe = |chance| Usage { chance, ..always() };
        let pieces: Vec<LorePiece> = (0..200).map(|n| lore(n, maybe(50))).collect();
        assert!((60..140).contains(&found(&pieces, &[], &[], 99_999).len()));
        assert!(found(&[lore(1, maybe(0))], &[], &[], 99).is_empty());
        assert!(!lore(1, maybe(50)).is_steady() && lore(1, maybe(100)).is_steady());
    }
}
