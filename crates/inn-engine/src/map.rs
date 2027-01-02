//! The map of a story: its places, the ways between them, and who stands or
//! walks where, as far as one persona knows.
//!
//! Nothing of this is stored. It is worked out from the branch each time, so
//! rewinding undoes it, and the same story always gives the same map. It asks no
//! AI. The prompt takes who is on the way from here too, so that the map and the
//! characters say the same.
//!
//! What the persona does not know is left out, and so is every trace that there
//! is something to know: no empty name, no count, no way that leads nowhere.
//!
//! - A place piece is known from the start, unless it is a spoiler.
//! - A spoiler is known once a message that the persona was there for says its
//!   name, in the text or in the stamp. Its trigger words never count: that the
//!   "old mill" is the smugglers' den would be the secret itself. Until the
//!   persona has been there it has a name and a spot, and nothing else.
//! - A stamp that fits no piece makes a loose place.
//! - Somebody stands where the persona last shared a message with them. Whoever
//!   they never met is absent.
//! - Somebody walks if the persona has read an open "Heading to", or knows a
//!   memory such as "Mara left for the harbour". They set out when the two part.
//!   Time is counted in messages of the story.

use std::cell::LazyCell;
use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap, HashSet};

use inn_protocol::{
    BuiltInKind, KindRef, LedgerSettings, MapPlace, MapSettings, Piece, Present, Private, Reader,
    SavedMessage, StoryMap, first_map,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::ledger::{Ledger, LedgerMessage, LedgerPerson, LedgerReader, goes_on_from};
use crate::lore::calls;
use crate::random::Random;
use crate::text::{Names, find_word};
use crate::turns::name_words;
use crate::work::Work;
use crate::{Macros, private_debug, stamp};

mod drawn;
mod ground;
mod house;
mod paint;
mod public;
mod room;
mod rooms;
mod same;
mod shared;
mod steps;
mod wording;
pub(crate) mod words;

pub use drawn::{DrawnWay, WayEnd, drawn_ways};
pub use ground::{
    Atlas, Ground, GroundShape, GroundWay, KnownPlace, KnownRoom, Leg, Route, Standing, draw,
    draw_to_change,
};
pub use public::{
    MapBeside, MapOffer, MapPick, MapSecrets, MapTarget, NamedPart, OfferedMap, OfferedName,
    OfferedPlace, OfferedWay, PlaceSource, PublishedMaps, ShownMaps, TakenMaps, TakenPicture,
    UnderFloor, WholeMaps, map_name, map_secrets, met, offer, publish_maps, publish_with_scene,
    show_maps, take_maps,
};
pub use same::maps_here;
pub use shared::{
    PlayersMaps, SharedMaps, SharedPlace, map_ids, view_map, view_map_settings, view_place,
    view_whereabouts,
};
pub use steps::{
    Changed, MapApart, MapArea, MapItem, MapLooks, MapPaint, MapRefusal, MapSide, MapSize, MapStep,
    MapWhere, change,
};
pub use wording::{
    LineProblem, NamedPlace, PLAN_LINES, PlanFor, ReadLine, ReadSteps, STEP_LINES, describe,
    plan_for, read_steps,
};

use rooms::{DrawnRooms, Rooms};
pub use words::{RoomKind, Storey, is_room};
use words::{
    bare, inner, is_building, is_short_for, main_part, only_house, only_kind, short, ways,
};

/// How many messages somebody stays where they went: this many, and up to
/// `STAY_MORE` more.
const STAY: usize = 4;
const STAY_MORE: usize = 8;
/// Whoever was on the way has come this far when the story jumps to another time,
/// as if so many messages had passed.
const JUMP: u32 = 3;

/// What a map is worked out from.
#[derive(Clone, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapQuestion {
    /// The id of the roleplay.
    pub story: Uuid,
    /// Whose map it is.
    pub persona: Uuid,
    /// As stored. With `everyone` it also shows those whom the persona cannot
    /// see.
    pub settings: MapSettings,
    /// All maps of the story, in any order.
    pub maps: Vec<StoryMap>,
    /// For the editor's "Show hidden places": every place of the story, also those
    /// that the persona does not know. It moves none of the others.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub hidden: bool,
    /// The cast and all personas.
    pub people: Vec<MapName>,
    /// All pieces of the story. Only places are used.
    pub pieces: Vec<Piece>,
    /// What pieces were called before, by the id that they have now. The messages from
    /// then still say it.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub former_names: Vec<MapName>,
    /// The branch, oldest first.
    pub messages: Vec<SavedMessage>,
    pub ledger: LedgerSettings,
    /// What the persona knows by heart: `known_to` of the memory. None in the
    /// browser of a player, who has none.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub memories: Vec<MapMemory>,
    /// For a player in a shared story: what the host sent of where people really
    /// are. It takes the place of what this browser could work out, because the
    /// secret lines are not here.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub told: Option<Vec<Whereabouts>>,
    /// For the host of a shared story: the shared ids of people, messages and places. How
    /// long somebody stays is drawn from ids, and all browsers must draw the same.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub shared_ids: HashMap<Uuid, Uuid>,
    /// Goes with them: the random number of the shared story. The own one still says
    /// where places lie, so that nothing moves when the story is opened to others.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub shared_seed: Option<u32>,
    /// For a player in a shared story: everybody whom the players play or played, this
    /// one too. What they write opens nothing here either.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub players: Vec<Uuid>,
}

#[derive(Clone, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapName {
    pub id: Uuid,
    pub name: String,
}

/// A memory that somebody knows.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapMemory {
    pub id: String,
    /// In the wording that they know.
    pub text: String,
    /// Ids of the messages it came from.
    pub messages: Vec<String>,
}

/// Where somebody really is, for the other players while the host shows everyone.
/// No name, no line and no text. If they do not know the place, or one end of the
/// way, both `at` and `to` are None.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Whereabouts {
    pub who: Uuid,
    #[ts(as = "Option<String>")]
    pub at: Option<MapPlace>,
    /// On the way there.
    pub to: Option<WayTo>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct WayTo {
    pub place: MapPlace,
    /// The message after which they set out.
    pub since: Uuid,
    /// How much of the way was done with that message. 0 if they set out then.
    pub done: u32,
    /// How many messages the way takes.
    pub takes: u32,
}

/// What the players of a shared story have, by the host's ids.
#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapSent {
    /// All personas that play in it, the host's too.
    pub personas: Vec<Uuid>,
    /// Those whom other people play, or did before they left.
    pub players: Vec<Uuid>,
    /// The messages that the players have, their own too: each `of` in what
    /// `shared_messages` gave.
    pub messages: Vec<Uuid>,
    /// Those whom the host has marked as not shown yet.
    pub unseen: Vec<Uuid>,
    /// The players get the times and places of the messages too.
    pub stamps: bool,
    /// Whom the host plays, for `{{user}}` in the texts of places.
    #[ts(as = "String")]
    pub user: Private<String>,
}

/// The map as it is shown.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapView {
    /// In the order in which the persona came to know them. Those that only
    /// "Show everyone" adds come last.
    pub places: Vec<ShownPlace>,
    /// Rooms that the story only named behind their house, and houses that it only named
    /// behind a room. They are on the drawing, but nobody is said to be there: whoever is
    /// in such a room is at the house.
    pub drawn: Vec<ShownPlace>,
    /// Pairs of places, each once.
    pub ways: Vec<[MapPlace; 2]>,
    /// The same places once more as [`draw`] takes them, for drawing again while
    /// the user changes a map.
    pub known: Vec<KnownPlace>,
    /// Where all this lies.
    pub atlas: Atlas,
    /// In the order of [`MapQuestion::people`].
    pub people: Vec<ShownPerson>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShownPlace {
    pub id: MapPlace,
    pub name: String,
    pub known: MapKnown,
    /// Empty for a spoiler.
    pub summary: String,
    /// The sections for everyone. Empty for a spoiler that was only named.
    pub sections: Vec<MapText>,
    /// When the persona was last there.
    pub last_there: Option<MapMoment>,
}

/// How a place came onto the map.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapKnown {
    /// Only because the user chose to see everybody, or hidden places.
    Shown,
    /// The user put it on the map. The persona has not heard of it in the story.
    Own,
    /// A piece that is no secret, and that the persona has not met yet. The host
    /// of a shared story does not send it.
    Open,
    /// The persona has heard its name.
    Named,
    /// The persona was there.
    Visited,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapText {
    pub title: String,
    pub text: String,
}

/// A message, and the time that the story gave then. Empty if it gave none.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapMoment {
    pub message: Uuid,
    pub time: String,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShownPerson {
    pub id: Uuid,
    /// Where they stand. None while they walk, and if no place is known.
    pub at: Option<MapPlace>,
    /// The room of that house to draw them in, one of [`MapView::drawn`] or a place.
    pub room: Option<MapPlace>,
    pub walk: Option<Walk>,
    /// They are where the persona is, or was when it last was in a scene.
    pub here: bool,
    /// The persona did not see them get where they are now: say "said to be".
    pub said: Option<Said>,
    /// When the persona last saw them. None for somebody they only heard of, whom
    /// "Show everyone" can show.
    pub seen: Option<LastSeen>,
    /// The persona does not know that they are there. Only with "Show everyone".
    pub shown: bool,
    /// They are "somewhere you don't know". Only with `shown`.
    pub somewhere: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Walk {
    pub from: Option<MapPlace>,
    pub to: MapPlace,
    /// The way on the maps. None if one of the two is on none.
    pub route: Option<Route>,
    /// How many messages of the way are behind them. At least one, and fewer than
    /// `takes`.
    pub begun: u32,
    pub takes: u32,
}

/// Where somebody was when the persona last saw them.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct LastSeen {
    pub place: Option<MapPlace>,
    /// The place in the stamp's own words, as in "The inn, upstairs".
    pub stamp: String,
    pub moment: MapMoment,
}

/// How the persona knows that somebody left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Said {
    /// From the Ledger's line in this message.
    Message(Uuid),
    /// From the memory with this id.
    Memory(String),
}

private_debug!(
    MapQuestion,
    MapName,
    MapMemory,
    Whereabouts,
    WayTo,
    MapView,
    ShownPlace,
    MapText,
    MapMoment,
    ShownPerson,
    Walk,
    LastSeen,
);

/// A place on the map while it is being worked out.
struct Found<'a> {
    id: MapPlace,
    name: String,
    /// None for a loose one.
    piece: Option<&'a Piece>,
    known: MapKnown,
    /// A stamp named it, not only a line of the Ledger.
    stamped: bool,
    /// The words it was first found by.
    words: String,
    /// The position of the message in which the reader first heard of it. None if it
    /// was known from the start.
    since: Option<usize>,
    /// A place known before it, which it lies near to.
    near: Option<MapPlace>,
    last_there: Option<MapMoment>,
}

/// The places that the user put on a map by hand, and what they are called.
fn thought_of(maps: &[StoryMap]) -> Vec<(&MapPlace, &str)> {
    let called = |place: &MapPlace| {
        let mut called = maps.iter().flat_map(|map| &map.called);
        let called = called.find(|one| one.place == *place);
        called.map(|one| one.name.expose().as_str())
    };
    let places = maps.iter().flat_map(|map| &map.thought_of);
    let named = places.filter_map(|place| match place {
        MapPlace::Loose(name) => Some((place, called(place).unwrap_or(name.expose()))),
        MapPlace::Piece(_) => None,
    });
    named.collect()
}

/// The places that the user named, put a map or another place into, or that have a spot
/// inside of another one.
fn kept(maps: &[StoryMap]) -> HashSet<&MapPlace> {
    let named = maps.iter().flat_map(|map| &map.called);
    let named = named.map(|one| &one.place);
    let with_map = maps.iter().filter_map(|map| map.inside.as_ref());
    let within = maps.iter().flat_map(|map| &map.within);
    let within = within.flat_map(|one| [&one.place, &one.inside]);
    let inner = maps.iter().filter(|map| map.inside.is_some());
    let rooms = inner.flat_map(|map| &map.spots).map(|spot| &spot.place);
    named.chain(with_map).chain(within).chain(rooms).collect()
}

/// The places that one reader knows.
struct Gazetteer<'a> {
    /// By id. Without spoilers that the reader has not heard of there is still
    /// every one here: only `found` is what they know.
    pieces: Vec<&'a Piece>,
    /// Their names, without articles.
    names: Vec<String>,
    /// What people call them for short.
    short: Vec<Option<String>>,
    /// The names again, to look for all at once.
    called: Names,
    /// What they were called before, without articles.
    former: Vec<Vec<String>>,
    found: Vec<Found<'a>>,
    /// Where each of these is in `found`.
    positions: HashMap<MapPlace, usize>,
    /// Which piece a place in words belongs to. The same stamp comes back often.
    /// Of two places with the same name, the one nearer to the scene counts.
    fits: HashMap<(String, Uuid), Option<usize>>,
    /// For each map that is stored, the places on it.
    maps: Nested,
    /// Those that the user put on a map, by their words. The stored id has the
    /// article too, and the story may leave it out.
    own: HashMap<String, MapPlace>,
    /// Those of which the user made something, see [`kept`]. They stay what they are, also
    /// where the story only seems to mean another place by them.
    kept: HashSet<&'a MapPlace>,
    /// Those that are rooms of a house.
    drawn_rooms: DrawnRooms,
    /// Those of which only a player has spoken.
    guessed: HashSet<MapPlace>,
    /// Which of them are drawn as rooms of a house.
    rooms: Rooms,
    /// Where the reader is now.
    scene: Option<MapPlace>,
    /// Where those of the message that is being read are, or were before it. Of a story at
    /// several places, `scene` can be somebody else's.
    stood: Option<MapPlace>,
    /// The house in which they are, or were before it.
    house: Option<MapPlace>,
    /// See [`Sources::by_words`].
    by_words: bool,
    /// The position of the message that is being read.
    reading: Option<usize>,
    macros: Macros,
    work: Work,
    knows_all: bool,
}

impl<'a> Gazetteer<'a> {
    fn new(sources: &Sources<'a>, persona: &str, knows_all: bool) -> Self {
        let is_place = |piece: &&Piece| {
            piece.kind == KindRef::BuiltIn(BuiltInKind::Place) && piece.usage.enabled
        };
        let mut pieces: Vec<&Piece> = sources.pieces.iter().filter(is_place).collect();
        // Whatever order the app loaded them in.
        pieces.sort_unstable_by_key(|piece| piece.id);
        pieces.dedup_by_key(|piece| piece.id);
        let names = pieces.iter().map(|piece| bare(piece.name.expose()));
        let names: Vec<String> = names.collect();
        let former = pieces.iter().map(|piece| {
            let theirs = sources.former_names.iter().filter(|one| one.id == piece.id);
            let theirs = theirs.map(|one| bare(&one.name));
            theirs.filter(|name| !name.is_empty()).collect()
        });
        let mut places = Self {
            former: former.collect(),
            called: Names::new(names.iter().map(String::as_str)),
            short: names.iter().map(|name| short(name)).collect(),
            names,
            found: Vec::new(),
            positions: HashMap::new(),
            fits: HashMap::new(),
            maps: Nested::new(sources.story, sources.maps),
            own: thought_of(sources.maps)
                .into_iter()
                .map(|(id, name)| (bare(main_part(name)), id.clone()))
                .collect(),
            kept: kept(sources.maps),
            drawn_rooms: DrawnRooms::new(sources.maps),
            guessed: HashSet::new(),
            rooms: Rooms::default(),
            scene: None,
            stood: None,
            house: None,
            by_words: sources.by_words,
            reading: None,
            macros: Macros {
                char: String::new(),
                user: persona.to_owned(),
                turn_seed: 0,
                chat_seed: 0,
            },
            work: Work::new(),
            pieces,
            knows_all,
        };
        for at in 0..places.pieces.len() {
            if knows_all || !places.pieces[at].spoiler {
                places.add_piece(at, MapKnown::Open);
            }
        }
        // Each near the first that it is linked with, of those before it.
        let links = places.links();
        for at in 0..places.found.len() {
            let near = links
                .iter()
                .filter(|(_, to)| *to == at)
                .map(|(from, _)| *from)
                .min();
            places.found[at].near = near.map(|near| places.found[near].id.clone());
        }
        places.linked_rooms();
        places
    }

    fn macros(&self, piece: &Piece) -> Macros {
        Macros {
            char: piece.name.expose().clone(),
            ..self.macros.clone()
        }
    }

    fn position(&self, id: &MapPlace) -> Option<usize> {
        self.positions.get(id).copied()
    }

    fn add(&mut self, place: Found<'a>) -> usize {
        if let Some(at) = self.position(&place.id) {
            let found = &mut self.found[at];
            found.known = found.known.max(place.known);
            return at;
        }
        self.push(Found {
            near: self.scene.clone(),
            since: self.reading,
            ..place
        })
    }

    fn push(&mut self, place: Found<'a>) -> usize {
        self.positions.insert(place.id.clone(), self.found.len());
        self.found.push(place);
        self.found.len() - 1
    }

    fn add_piece(&mut self, at: usize, known: MapKnown) -> usize {
        let piece = self.pieces[at];
        self.add(Found {
            id: MapPlace::Piece(piece.id),
            name: piece.name.expose().clone(),
            piece: Some(piece),
            known,
            stamped: false,
            words: String::new(),
            since: None,
            near: None,
            last_there: None,
        })
    }

    /// Words other than its name may say that a piece is meant, unless that would give
    /// a secret away.
    fn is_plain(&self, piece: usize) -> bool {
        self.knows_all || !self.pieces[piece].spoiler
    }

    /// The piece that a place in words belongs to: the one with the longest name
    /// in it, or else with the longest that it had before, or else the first that a
    /// trigger word calls.
    fn fit(&mut self, place: &str) -> Option<usize> {
        let map = self.maps.map_of(self.scene.as_ref());
        let key = (place.to_owned(), map);
        if let Some(fit) = self.fits.get(&key) {
            return *fit;
        }
        let small = place.to_lowercase();
        let named = self
            .called
            .find(&small)
            .into_iter()
            .max_by_key(|&at| (self.names[at].chars().count(), Reverse((self.far(at), at))));
        let fit = named.or_else(|| {
            let plain = (0..self.pieces.len()).filter(|&at| self.is_plain(at));
            let former = plain.flat_map(|at| self.former[at].iter().map(move |name| (at, name)));
            former
                .filter(|(_, name)| find_word(&small, name).is_some())
                .max_by_key(|&(at, name)| (name.chars().count(), Reverse((self.far(at), at))))
                .map(|(at, _)| at)
        });
        let fit = fit.or_else(|| {
            (0..self.pieces.len())
                .filter(|&at| self.is_plain(at))
                .find(|&at| {
                    let piece = self.pieces[at];
                    calls(&piece.usage.words, &self.macros(piece), place, &self.work)
                })
        });
        self.fits.insert(key, fit);
        fit
    }

    fn loose(&self, place: &str) -> Option<MapPlace> {
        let small = bare(main_part(place));
        if let Some(own) = self.own.get(&small) {
            return Some(own.clone());
        }
        (!small.is_empty()).then(|| MapPlace::loose(&small))
    }

    /// The place that these words stand for, on the map or not. `house` is where the
    /// story was, in words, before it only named a room.
    fn meant(&mut self, place: &str, house: &str) -> Option<MapPlace> {
        if let Some(piece) = self.fit(place) {
            return Some(MapPlace::Piece(self.pieces[piece].id));
        }
        let loose = self.loose(place)?;
        let is_own = self.own.contains_key(&bare(main_part(place))) || self.kept.contains(&loose);
        let is_laid = self.drawn_rooms.is_laid(&loose);
        let around = self.house.as_ref();
        let around = around.filter(|around| self.is_room_of(place, around));
        if is_own && !is_laid && !(self.by_words && around.is_some()) {
            return Some(loose);
        }
        // "The Copper Kettle, taproom" and then "Taproom": the same room of the same house,
        // even if there is another taproom somewhere: not everybody has heard of that one.
        if let Some(around) = around {
            return Some(around.clone());
        }
        if self.told_of(&loose).is_some() {
            return Some(loose);
        }
        if is_room(place) && !house.is_empty() && !is_room(house) {
            let around = self.meant(house, "");
            return around
                .filter(|around| self.has_rooms(around, house))
                .or(Some(loose));
        }
        Some(self.alike(place).unwrap_or(loose))
    }

    /// Where a place is in `found`, if it is not there only because the user drew it as a
    /// room that the story leads to by its house.
    fn told_of(&self, place: &MapPlace) -> Option<usize> {
        let is_only_drawn =
            |at: &usize| self.found[*at].known == MapKnown::Own && self.drawn_rooms.is_laid(place);
        self.position(place).filter(|at| !is_only_drawn(at))
    }

    fn has_rooms(&self, place: &MapPlace, words: &str) -> bool {
        let found = self.position(place).map(|at| &self.found[at]);
        is_building(words)
            || found.is_some_and(|found| is_building(&found.name))
            || self.maps.inside.values().any(|inside| inside == place)
    }

    /// The known place that an AI calls by less than its name, or by more. If it could be
    /// one of several, only where the reader is now counts.
    fn alike(&self, place: &str) -> Option<MapPlace> {
        let small = place.to_lowercase();
        let house = only_house(place).map(|house| format!(" {house}"));
        let longer = short(place);
        let kind = only_kind(place).map(|(kind, is_rare)| (format!(" {kind}"), is_rare));
        let is_kind = |name: &str, id: &MapPlace| {
            let of_it = kind.as_ref().filter(|(kind, _)| name.ends_with(kind));
            of_it.is_some_and(|(_, is_rare)| {
                Some(id) == self.stood.as_ref() || (*is_rare && self.was_there(id))
            })
        };
        let is_meant = |name: &str, short: Option<&String>, id: &MapPlace| match &house {
            Some(house) => name.ends_with(house) && self.was_there(id),
            None => short.is_some_and(|short| is_short_for(&small, short)) || is_kind(name, id),
        };
        let pieces = (0..self.pieces.len()).filter(|&at| self.is_plain(at));
        let pieces = pieces.filter_map(|at| {
            let id = MapPlace::Piece(self.pieces[at].id);
            is_meant(&self.names[at], self.short[at].as_ref(), &id).then_some(id)
        });
        let loose = self.found.iter().filter(|found| found.piece.is_none());
        let loose = loose.filter(|found| {
            let name = bare(&found.name);
            let is_shorter = longer.as_ref() == Some(&name) && name.len() < found.name.trim().len();
            is_shorter || is_meant(&name, short(&name).as_ref(), &found.id)
        });
        let mut all: Vec<MapPlace> = pieces.chain(loose.map(|found| found.id.clone())).collect();
        let here = all.iter().position(|one| Some(one) == self.stood.as_ref());
        match (here, all.len()) {
            (Some(here), _) => Some(all.swap_remove(here)),
            (None, 1) => all.pop(),
            _ => None,
        }
    }

    fn was_there(&self, place: &MapPlace) -> bool {
        let found = self.position(place).map(|at| &self.found[at]);
        found.is_some_and(|found| found.known == MapKnown::Visited)
    }

    /// Those that the user thought of. They are no secret, whoever goes there.
    fn add_own(&mut self, maps: &'a [StoryMap]) {
        for (id, name) in thought_of(maps) {
            if self.position(id).is_none() {
                self.push(Found {
                    id: id.clone(),
                    name: name.to_owned(),
                    piece: None,
                    known: MapKnown::Own,
                    stamped: false,
                    words: name.to_owned(),
                    since: None,
                    near: None,
                    last_there: None,
                });
            }
        }
    }

    /// Whether this place is hidden, or lies inside a hidden one, and the reader has
    /// not been there yet.
    fn is_shut(&self, place: &MapPlace) -> bool {
        for place in self.maps.around(place) {
            let found = self.position(place).map(|at| &self.found[at]);
            if found.is_some_and(|found| found.known == MapKnown::Visited) {
                return false;
            }
            let mut pieces = self.pieces.iter();
            let is_hidden = pieces.any(|one| one.spoiler && *place == MapPlace::Piece(one.id));
            if is_hidden || self.maps.is_nowhere(place) {
                return true;
            }
        }
        false
    }

    /// The place that a player's own words lead to. They open nothing that is shut.
    fn at_by_player(&mut self, place: &str, house: &str, known: MapKnown) -> Option<usize> {
        let id = self.meant(place, house)?;
        if !self.is_shut(&id) {
            let is_new = self.position(&id).is_none() || self.guessed.contains(&id);
            let at = self.at(place, house, known);
            if is_new && self.drawn_rooms.has(&id) {
                self.guessed.insert(id);
            }
            return at;
        }
        let heard = |at: &usize| self.found[*at].known >= MapKnown::Named;
        self.position(&id).filter(heard)
    }

    /// The place that these words stand for. It is on the map from now on.
    fn at(&mut self, place: &str, house: &str, known: MapKnown) -> Option<usize> {
        let id = self.meant(place, house)?;
        if let MapPlace::Piece(id) = id {
            let piece = self.pieces.iter().position(|piece| piece.id == id)?;
            return Some(self.add_piece(piece, known));
        }
        self.guessed.remove(&id);
        Some(self.add(Found {
            id,
            name: main_part(place).to_owned(),
            piece: None,
            known,
            stamped: false,
            words: place.to_owned(),
            since: None,
            near: None,
            last_there: None,
        }))
    }

    /// What this place was called before, unless that is a secret.
    fn former_of(&self, found: &Found) -> &[String] {
        let piece = found.piece.map(|piece| piece.id);
        let at = self.pieces.iter().position(|one| Some(one.id) == piece);
        at.filter(|&at| self.is_plain(at))
            .map_or(&[], |at| &self.former[at])
    }

    /// How far a piece's map is from the one the reader is on.
    fn far(&self, piece: usize) -> usize {
        let own = MapPlace::Piece(self.pieces[piece].id);
        let scene = self.maps.map_of(self.scene.as_ref());
        self.maps.far(scene, self.maps.map_of(Some(&own)))
    }

    /// The reader reads or hears this. Of two places with the same name, it speaks
    /// of the nearer one. What a player says of a place that is shut tells nothing.
    fn hear(&mut self, text: &str, by_player: bool) {
        let mut named: HashMap<&str, usize> = HashMap::new();
        for at in self.called.find(&text.to_lowercase()) {
            let nearest = named.entry(&self.names[at]).or_insert(at);
            if self.far(at) < self.far(*nearest) {
                *nearest = at;
            }
        }
        let mut named: Vec<usize> = named.into_values().collect();
        named.sort_unstable();
        for at in named {
            if !by_player || !self.is_shut(&MapPlace::Piece(self.pieces[at].id)) {
                self.add_piece(at, MapKnown::Named);
            }
        }
    }

    /// The place on this map that a stamp means, without adding any.
    fn look(&mut self, stamp: &str) -> Option<usize> {
        let meant = self.meant(stamp, "")?;
        self.told_of(&meant)
    }

    /// Where on this map a place of the whole truth is. None if it is a spoiler
    /// that this reader has not heard of. A loose one is added.
    fn true_place(&mut self, truth: &Found<'a>) -> Option<usize> {
        let same = self.position(&truth.id);
        if same.is_some() || truth.piece.is_some() {
            return same;
        }
        self.at(&truth.words, "", MapKnown::Shown)
    }

    fn pairs(&self, ways: &BTreeSet<(usize, usize)>) -> Vec<[MapPlace; 2]> {
        let id = |at: usize| self.found[at].id.clone();
        ways.iter().map(|&(a, b)| [id(a), id(b)]).collect()
    }

    fn draw(&self, sources: &Sources, ways: &BTreeSet<(usize, usize)>) -> Atlas {
        ground::draw(
            sources.story,
            sources.settings.seed,
            sources.maps,
            &self.known(),
            &self.pairs(ways),
        )
    }

    /// Whether this place may say more than its name.
    fn is_open(found: &Found) -> bool {
        let is_spoiler = found.piece.is_some_and(|piece| piece.spoiler);
        !is_spoiler || found.known == MapKnown::Visited
    }

    /// The ways that the pieces themselves tell of.
    fn links(&self) -> Vec<(usize, usize)> {
        let open = || {
            let found = self.found.iter().enumerate();
            found.filter(|(_, found)| self.knows_all || Self::is_open(found))
        };
        let pieces: HashMap<Uuid, usize> = open()
            .filter_map(|(at, found)| Some((found.piece?.id, at)))
            .collect();
        let links = open().filter_map(|(at, found)| Some((at, &found.piece?.links)));
        links
            .flat_map(|(from, links)| links.iter().map(move |to| (from, to)))
            .filter_map(|(from, to)| Some((from, *pieces.get(to)?)))
            .filter(|(from, to)| from != to)
            .map(|(from, to)| (from.min(to), from.max(to)))
            .collect()
    }

    fn shown(&self, found: &Found) -> ShownPlace {
        let mut place = ShownPlace {
            id: found.id.clone(),
            name: found.name.clone(),
            known: found.known,
            summary: String::new(),
            sections: Vec::new(),
            last_there: found.last_there.clone(),
        };
        let Some(piece) = found.piece.filter(|_| Self::is_open(found)) else {
            return place;
        };
        let macros = self.macros(piece);
        if !piece.spoiler {
            place.summary = macros.expand(piece.summary.expose());
        }
        let sections = piece.sections.iter();
        place.sections = sections
            .filter(|section| section.reader == Reader::Everyone)
            .map(|section| MapText {
                title: macros.expand(section.title.expose()),
                text: macros.expand(section.text.expose()),
            })
            .filter(|section| !section.text.trim().is_empty())
            .collect();
        place
    }
}

/// Which stored map lies in which, whatever anybody knows of them. It decides between
/// places with the same name, and what lies inside a hidden one.
struct Nested {
    first: Uuid,
    on: HashMap<MapPlace, Uuid>,
    /// Places in a bigger one on the same map.
    within: HashMap<MapPlace, MapPlace>,
    inside: HashMap<Uuid, MapPlace>,
    ids: HashSet<Uuid>,
}

impl Nested {
    fn new(story: Uuid, maps: &[StoryMap]) -> Self {
        let mut maps: Vec<&StoryMap> = maps.iter().collect();
        maps.sort_unstable_by_key(|map| map.id);
        let mut nested = Self {
            first: first_map(story),
            on: HashMap::new(),
            within: HashMap::new(),
            inside: HashMap::new(),
            ids: HashSet::from([first_map(story)]),
        };
        for map in maps {
            nested.ids.insert(map.id);
            let spots = map.spots.iter().map(|spot| &spot.place);
            for place in spots.chain(map.within.iter().map(|one| &one.place)) {
                nested.on.entry(place.clone()).or_insert(map.id);
            }
            let within = map.within.iter();
            let within = within.map(|one| (one.place.clone(), one.inside.clone()));
            nested.within.extend(within);
            if let Some(place) = &map.inside {
                nested.inside.insert(map.id, place.clone());
            }
        }
        nested
    }

    fn map_of(&self, place: Option<&MapPlace>) -> Uuid {
        let on = place.and_then(|place| self.on.get(place));
        on.copied().unwrap_or(self.first)
    }

    /// The players get the id of a map in place of something hidden that nobody has told
    /// them of.
    fn is_nowhere(&self, place: &MapPlace) -> bool {
        matches!(place, MapPlace::Piece(id) if self.ids.contains(id))
    }

    /// A place and those that it lies in, outwards. A circle ends.
    fn around<'p>(&'p self, place: &'p MapPlace) -> impl Iterator<Item = &'p MapPlace> {
        let next = |place: &&'p MapPlace| {
            let map = self.on.get(*place);
            let within = self.within.get(*place);
            within.or_else(|| self.inside.get(map?))
        };
        let most = self.within.len() + self.inside.len() + 1;
        std::iter::successors(Some(place), next).take(most)
    }

    /// A map and those that it lies in, outwards. A circle ends.
    fn outwards(&self, map: Uuid) -> impl Iterator<Item = Uuid> {
        let next = |map: &Uuid| self.inside.get(map).map(|place| self.map_of(Some(place)));
        std::iter::successors(Some(map), next).take(self.inside.len() + 1)
    }

    /// How far another map is from this one: the same, then those it lies in, then
    /// those inside it, then the others.
    fn far(&self, map: Uuid, other: Uuid) -> usize {
        let out = self.outwards(map).position(|one| one == other);
        out.unwrap_or_else(|| {
            let within = self.outwards(other).any(|one| one == map);
            usize::MAX - usize::from(within)
        })
    }
}

/// When and where a reader last saw somebody.
struct Seen {
    place: Option<usize>,
    stamp: String,
    moment: MapMoment,
    /// The position of the message.
    at: usize,
    /// Since this position the reader has not lost sight of them.
    together: usize,
}

/// Somebody is said to go somewhere.
struct Leaves {
    /// The position after which they are on the way.
    since: usize,
    /// None if they do not go on.
    to: Option<usize>,
    /// What chance is drawn from.
    message: Uuid,
    said: Said,
}

/// Where somebody is by now.
#[derive(Clone, PartialEq)]
enum Stand {
    At(Option<usize>),
    Way {
        from: Option<usize>,
        to: usize,
        /// The position after which they set out.
        since: usize,
        /// How much was done by then.
        done: u32,
        begun: u32,
        takes: u32,
    },
}

impl Stand {
    /// The nearest place, for whoever stops.
    fn place(&self) -> Option<usize> {
        match *self {
            Self::At(place) => place,
            Self::Way {
                from, begun, takes, ..
            } if begun * 2 < takes => from,
            Self::Way { to, .. } => Some(to),
        }
    }
}

struct Person {
    seen: Seen,
    stand: Stand,
    said: Option<Said>,
}

impl Person {
    /// The stamp's words, while they are still where they were last seen.
    fn stamp_here(&self) -> Option<&str> {
        let stays = self.stand == Stand::At(self.seen.place);
        stays.then_some(self.seen.stamp.as_str())
    }
}

/// What a map needs besides the Ledger, which holds the messages.
struct Sources<'a> {
    story: Uuid,
    settings: &'a MapSettings,
    maps: &'a [StoryMap],
    shared_ids: &'a HashMap<Uuid, Uuid>,
    shared_seed: Option<u32>,
    pieces: &'a [Piece],
    former_names: &'a [MapName],
    people: &'a [MapName],
    memories: &'a [MapMemory],
    /// Whom other people play, if this is for them.
    players: &'a [Uuid],
    /// Who hears whom is asked. What somebody drew has no say in that where the words of the
    /// story already lead to a room.
    by_words: bool,
}

/// The story as one reader knows it.
struct Chart<'a> {
    places: Gazetteer<'a>,
    ways: BTreeSet<(usize, usize)>,
    atlas: Atlas,
    people: HashMap<Uuid, Person>,
    /// Those whose name the reader has heard.
    heard: HashSet<Uuid>,
    /// The position of the last message that the reader was there for.
    now: Option<usize>,
}

/// Who can be seen in a message. In an imported chat that is only known of
/// whoever speaks: to name the others would tell of somebody not met yet.
fn is_seen(message: &LedgerMessage, who: Uuid) -> bool {
    message.speaker == Some(who)
        || matches!(&message.present, Present::Known(ids) if ids.contains(&who))
}

/// When and where a message was written. Empty is not known.
#[derive(Clone, Copy, Default)]
pub(crate) struct Scene<'a> {
    pub time: &'a str,
    pub place: &'a str,
    /// The last place that was more than a room. "The bedroom" lies in it.
    pub house: &'a str,
}

/// For each message. A stamp that leaves time or place out says nothing about it, so
/// what held for these people before goes on.
pub(crate) fn scenes(messages: &[LedgerMessage]) -> Vec<Scene<'_>> {
    let mut scenes: Vec<Scene> = Vec::with_capacity(messages.len());
    for (at, message) in messages.iter().enumerate() {
        let mut scene = Scene::default();
        if message.is_story() {
            let before = goes_on_from(messages, at);
            scene = before.map_or(scene, |before| scenes[before]);
            let stamp = message.stamp.as_ref();
            if let Some(stamp) = stamp.filter(|stamp| stamp::is_valid(stamp)) {
                for (now, new) in [
                    (&mut scene.place, &stamp.place),
                    (&mut scene.time, &stamp.time),
                ] {
                    if !new.expose().is_empty() {
                        *now = new.expose();
                    }
                }
                if !is_room(scene.place) {
                    scene.house = scene.place;
                }
            }
        }
        scenes.push(scene);
    }
    scenes
}

/// Counts the messages of the story. One in which the story's time changes counts
/// for more.
struct Clock(Vec<u32>);

impl Clock {
    fn new(messages: &[LedgerMessage]) -> Self {
        let scenes = scenes(messages);
        let mut count = 0;
        let counts = messages.iter().enumerate().map(|(at, message)| {
            if message.is_story() {
                let before = goes_on_from(messages, at).map_or("", |before| scenes[before].time);
                let jumps = !before.is_empty() && scenes[at].time != before;
                count += if jumps { JUMP } else { 1 };
            }
            count
        });
        Self(counts.collect())
    }

    /// How much passes after `since`, up to and with `until`.
    fn between(&self, since: usize, until: usize) -> u32 {
        self.0[until].saturating_sub(self.0[since])
    }

    /// The first position by which so much has passed after `since`.
    fn after(&self, since: usize, count: u32) -> usize {
        self.0.partition_point(|n| *n < self.0[since] + count)
    }
}

impl<'a> Chart<'a> {
    fn new(ledger: &Ledger, sources: &Sources<'a>, reader: LedgerReader) -> Self {
        let messages = ledger.messages();
        let own = match reader {
            LedgerReader::Character(id) => Some(id),
            LedgerReader::Narrator => None,
        };
        let reads = |message: &LedgerMessage| own.is_none_or(|id| message.was_there(id));
        let user = sources.people.iter().find(|person| Some(person.id) == own);
        let user = user.map_or("", |person| person.name.as_str());
        let mut places = Gazetteer::new(sources, user, own.is_none());
        let names = sources.people.iter().flat_map(|person| {
            let words = name_words(&person.name).map(str::to_lowercase);
            let whole = std::iter::once(person.name.to_lowercase());
            whole.chain(words).map(|name| (person.id, name))
        });
        let (ids, names): (Vec<Uuid>, Vec<String>) = names.unzip();
        let names = Names::new(names.iter().map(String::as_str));

        let mut ways = BTreeSet::new();
        let mut seen: HashMap<Uuid, Seen> = HashMap::new();
        let mut leaves: HashMap<Uuid, Vec<Leaves>> = HashMap::new();
        let mut heard = HashSet::new();
        let mut notes = ledger.headings(reader).into_iter().peekable();
        // Where the reader was last. A way comes from going, not from hearing.
        let mut last: Option<usize> = None;
        // And in which house. Only then "the cellar" tells them whose it is.
        let mut last_house = "";
        let mut now = None;
        let scenes = scenes(messages);
        // Where each message that the reader knows was.
        let mut stood: Vec<Option<usize>> = vec![None; messages.len()];
        for (at, message) in messages.iter().enumerate() {
            let Some(text) = message.story() else {
                continue;
            };
            if !reads(message) {
                continue;
            }
            let Scene { time, place, house } = scenes[at];
            let is_known = own.is_none() || !is_room(place) || last_house == house;
            let house = if is_known { house } else { "" };
            last_house = house;
            places.reading = Some(at);
            // No more than the host, a character or the narrator has told them.
            let is_player = |at: usize| {
                let speaker = messages[at].speaker;
                own.is_some() && speaker.is_some_and(|id| sources.players.contains(&id))
            };
            let by_player = is_player(at);
            let moment = MapMoment {
                message: message.id,
                time: time.to_owned(),
            };
            if own.is_some() {
                places.hear(&text, by_player);
                places.hear(place, by_player);
                let named = names.find(&text.to_lowercase());
                heard.extend(named.into_iter().map(|at| ids[at]));
            }
            places.scene = last.map(|at| places.found[at].id.clone());
            let from = goes_on_from(messages, at).filter(|&one| messages[one].meets(message));
            let before = from.and_then(|one| stood[one]);
            places.stood = match own {
                Some(_) => places.scene.clone(),
                None => before.map(|at| places.found[at].id.clone()),
            };
            places.house = from.and_then(|from| places.house_at(from));
            // Whoever comes in sees where they are, also if the story went there
            // without them.
            let here = match by_player {
                true => places.at_by_player(place, house, MapKnown::Visited),
                false => places.at(place, house, MapKnown::Visited),
            };
            if let Some(here) = here {
                // Most messages are where the one before was.
                let same = from.filter(|&from| scenes[from].place == place);
                if !same.is_some_and(|from| places.stay_in(at, from, &moment, by_player)) {
                    places.go_in(at, place, here, from, &moment, by_player);
                }
                places.found[here].stamped = true;
                places.found[here].last_there = Some(moment.clone());
                if let Some(from) = last.replace(here).filter(|from| *from != here) {
                    ways.insert((from.min(here), from.max(here)));
                }
            }
            for person in sources.people {
                if !is_seen(message, person.id) && own != Some(person.id) {
                    continue;
                }
                let before = seen.get(&person.id);
                let before = before.filter(|before| Some(before.at) == now);
                let together = before.map_or(at, |before| before.together);
                seen.insert(
                    person.id,
                    Seen {
                        place: here,
                        stamp: place.to_owned(),
                        moment: moment.clone(),
                        at,
                        together,
                    },
                );
            }
            now = Some(at);
            stood[at] = here;
            places.scene = last.map(|at| places.found[at].id.clone());
            places.stood = here.map(|at| places.found[at].id.clone());
            places.house = places.house_at(at);
            while let Some(note) = notes.next_if(|note| note.at <= at) {
                let to = note.to.and_then(|to| match is_player(note.at) {
                    true => places.at_by_player(to, house, MapKnown::Named),
                    false => places.at(to, house, MapKnown::Named),
                });
                if let (Some(to), Some(words)) = (to, note.to) {
                    places.hear_of_room(at, words, to);
                }
                leaves.entry(note.whose).or_default().push(Leaves {
                    since: note.at,
                    to,
                    message: message.id,
                    said: Said::Message(message.id),
                });
            }
        }
        // Whatever is asked from now on is not said there.
        places.house = None;
        ways.extend(places.links());

        let atlas = places.draw(sources, &ways);
        let mut chart = Self {
            atlas,
            places,
            ways,
            people: HashMap::new(),
            heard,
            now,
        };
        if own.is_some() {
            chart.remember(messages, sources, &seen, &mut leaves);
        }
        let clock = Clock::new(messages);
        for (who, seen) in seen {
            let leaves = leaves.remove(&who).unwrap_or_default();
            let person = chart.follow(who, seen, leaves, sources, &clock);
            chart.people.insert(who, person);
        }
        chart
    }

    /// Adds what memories say of somebody who left after the reader last saw them.
    fn remember(
        &self,
        messages: &[LedgerMessage],
        sources: &Sources,
        seen: &HashMap<Uuid, Seen>,
        leaves: &mut HashMap<Uuid, Vec<Leaves>>,
    ) {
        if sources.memories.is_empty() {
            return;
        }
        let positions: HashMap<String, usize> = messages
            .iter()
            .enumerate()
            .filter(|(_, message)| message.is_story())
            .map(|(at, message)| (message.id.to_string(), at))
            .collect();
        // What each of those whom the reader has seen is called in a memory.
        let seen = sources.people.iter().filter_map(|person| {
            let at = seen.get(&person.id)?.at;
            let is_other = |other: &&MapName| other.id != person.id;
            let others = sources.people.iter().filter(is_other);
            let others: Vec<String> = others.map(|other| other.name.to_lowercase()).collect();
            // Two people with the same name cannot be told apart.
            let is_own = |name: &&str| {
                let small = name.to_lowercase();
                !others
                    .iter()
                    .any(|other| find_word(other, &small).is_some())
            };
            let name = std::iter::once(person.name.as_str());
            let names = name.chain(name_words(&person.name)).filter(is_own);
            Some((person.id, at, names.collect::<Vec<_>>()))
        });
        let seen: Vec<_> = seen.collect();
        for memory in sources.memories {
            // One that no message carries has no time, so nobody knows whether it is
            // newer than what the reader saw.
            let from = memory.messages.iter();
            let Some(since) = from.filter_map(|id| positions.get(id)).max() else {
                continue;
            };
            for (who, at, names) in &seen {
                if at > since {
                    continue;
                }
                let mut names = names.iter();
                let Some(to) = names.find_map(|name| self.goal(&memory.text, name)) else {
                    continue;
                };
                let leaves = leaves.entry(*who).or_default();
                // Before a line of the same message, which is the plainer of the two.
                let at = leaves.partition_point(|leaves| leaves.since < *since);
                leaves.insert(
                    at,
                    Leaves {
                        since: *since,
                        to: Some(to),
                        message: messages[*since].id,
                        said: Said::Memory(memory.id.clone()),
                    },
                );
            }
        }
    }

    /// The known place that this memory says somebody went to.
    fn goal(&self, text: &str, who: &str) -> Option<usize> {
        let found = self.places.found.iter().enumerate();
        let ways = ways(text, who);
        if ways.is_empty() {
            return None;
        }
        let goals = found.filter(|(_, found)| {
            let mut names = std::iter::once(&found.name).chain(self.places.former_of(found));
            names.any(|name| ways.iter().any(|way| way.leads_to(name)))
        });
        let goal = goals.max_by_key(|(at, found)| (found.name.chars().count(), Reverse(*at)));
        goal.map(|(at, _)| at)
    }

    /// Follows somebody from where they were last seen to where they are now.
    fn follow(
        &self,
        who: Uuid,
        seen: Seen,
        leaves: Vec<Leaves>,
        sources: &Sources,
        clock: &Clock,
    ) -> Person {
        // What was said before the two last met is settled. The rest begins when
        // they part.
        let mut leaves = leaves;
        leaves.retain(|one| match one.said {
            Said::Message(_) => one.since >= seen.together,
            // Only newer ones were taken in.
            Said::Memory(_) => true,
        });
        // The Ledger counts more than a memory.
        let is_line = |one: &&Leaves| matches!(one.said, Said::Message(_));
        let line = leaves.iter().rfind(is_line).map(|one| (one.since, one.to));
        if let Some((since, to)) = line {
            leaves.retain(|one| is_line(&one) || to.is_none() && one.since > since);
        }
        let (mut before, after): (Vec<Leaves>, Vec<Leaves>) =
            leaves.into_iter().partition(|one| one.since <= seen.at);
        let first = before.pop().map(|one| Leaves {
            since: seen.at,
            ..one
        });
        let mut stand = Stand::At(seen.place);
        let mut now: Option<(Leaves, Option<usize>)> = None;
        let mut said = None;
        for one in first.into_iter().chain(after) {
            if let Some((leaves, from)) = &now {
                stand = self.stand(who, *from, leaves, sources, clock, one.since);
                let to = match stand {
                    Stand::At(at) => at,
                    Stand::Way { to, .. } => Some(to),
                };
                // Said twice, it is still the same walk.
                if one.to.is_some() && leaves.to == one.to && to == one.to {
                    continue;
                }
            }
            let from = stand.place();
            if from != seen.place {
                said = now.take().map(|(leaves, _)| leaves.said).or(said);
            }
            stand = Stand::At(from);
            now = Some((one, from));
        }
        if let Some((leaves, from)) = now {
            let end = clock.0.len() - 1;
            stand = self.stand(who, from, &leaves, sources, clock, end);
            if stand != Stand::At(from) {
                said = Some(leaves.said);
            }
        }
        let said = said.filter(|_| stand != Stand::At(seen.place));
        Person { seen, stand, said }
    }

    /// How long the way is, in messages.
    fn way(&self, from: Option<usize>, to: usize) -> u32 {
        let id = |at: usize| &self.places.found[at].id;
        let route = from.and_then(|from| self.atlas.route(id(from), id(to)));
        route.map_or(1, |route| route.messages)
    }

    /// Where somebody is at the message `until` who set out from `from`.
    fn stand(
        &self,
        who: Uuid,
        from: Option<usize>,
        leaves: &Leaves,
        sources: &Sources,
        clock: &Clock,
        until: usize,
    ) -> Stand {
        let Some(to) = leaves.to.filter(|to| Some(*to) != from) else {
            return Stand::At(from);
        };
        let gone = clock.between(leaves.since, until);
        let step = |from, to, since, done, gone: u32, takes| match gone {
            0 => Stand::At(from),
            _ if gone >= takes => Stand::At(Some(to)),
            begun => Stand::Way {
                from,
                to,
                since,
                done,
                begun,
                takes,
            },
        };
        let takes = self.way(from, to);
        let shared = |id: Uuid| sources.shared_ids.get(&id).copied().unwrap_or(id);
        let lot = format!("{}:{}", shared(leaves.message), shared(who));
        let settings = sources.settings;
        let seed = sources.shared_seed.unwrap_or(settings.seed);
        let stay = STAY + Random::from_text(seed, &lot).below(STAY_MORE + 1);
        let away = takes + stay as u32;
        let home = settings.homes.iter().find(|home| home.who == who);
        // A home that the reader has not heard of is not given away.
        let home = home.and_then(|home| self.places.position(&home.place));
        match home.filter(|home| *home != to && gone > away) {
            None => step(from, to, leaves.since, 0, gone, takes),
            Some(home) => {
                let takes = self.way(Some(to), home);
                let since = clock.after(leaves.since, away);
                let done = clock.between(leaves.since, since) - away;
                step(Some(to), home, since, done, gone - away, takes)
            }
        }
    }
}

/// Where somebody is, whatever the persona knows. With places of the persona's
/// map: None is one that they do not know.
struct Real {
    who: Uuid,
    at: Option<usize>,
    /// The goal, how much of the way is done, and how much it is.
    way: Option<(Option<usize>, u32, u32)>,
}

impl MapQuestion {
    fn sources(&self) -> Sources<'_> {
        Sources {
            story: self.story,
            settings: &self.settings,
            maps: &self.maps,
            shared_ids: &self.shared_ids,
            shared_seed: self.shared_seed,
            pieces: &self.pieces,
            former_names: &self.former_names,
            people: &self.people,
            memories: &self.memories,
            players: &self.players,
            by_words: false,
        }
    }

    fn open_ledger(&self) -> Ledger {
        let mut ledger = Ledger::new(self.ledger.clone());
        ledger.set_chat(0, self.messages.iter().map(Into::into).collect());
        ledger
    }

    /// Whether the persona is at the same place as this other person, by the stamps of
    /// the last messages that the two were there for. Then their groups become one:
    /// [`crate::story::join`]. The map finds a place under each of its names, and
    /// anywhere else the same words count. Two rooms are two places. No if it is not
    /// known.
    ///
    /// It looks at the whole truth, so the answer is for the host's app and not for the
    /// screen: that two groups are close can be a secret.
    pub fn is_same_place(&self, other: Uuid) -> bool {
        let ledger = self.open_ledger();
        let sources = Sources {
            by_words: true,
            ..self.sources()
        };
        let mut chart = Chart::new(&ledger, &sources, LedgerReader::Narrator);
        let mut place = |who: Uuid| {
            let seen = &chart.people.get(&who)?.seen;
            // The room has a place of its own, or it is only in the words. Or it is all
            // that the words say, unless the house itself is also called by it.
            // Of a taproom only if they say no more, or those of two houses would be one.
            let is_inner =
                inner(&seen.stamp).is_some() && main_part(&seen.stamp) == seen.stamp.trim();
            let is_room = is_room(&seen.stamp) || is_inner;
            let is_only_room = is_room && chart.places.fit(&seen.stamp).is_none();
            let found = &chart.places.found[seen.place?];
            let house = if is_only_room {
                ""
            } else {
                main_part(&seen.stamp)
            };
            let room = seen.stamp.trim().strip_prefix(house);
            let room = bare(&crate::memory::text::words(room.unwrap_or_default()));
            let own = find_word(&room, &bare(&found.name)).is_some();
            Some((seen.place, if own { String::new() } else { room }))
        };
        place(self.persona).is_some_and(|here| place(other) == Some(here))
    }

    /// The map as this persona knows it, and with "Show everyone" also where the
    /// others are.
    pub fn view(&self) -> MapView {
        let ledger = self.open_ledger();
        let sources = self.sources();
        let mut chart = Chart::new(&ledger, &sources, LedgerReader::Character(self.persona));
        chart.places.add_own(&self.maps);
        let truth = LazyCell::new(|| Chart::new(&ledger, &sources, LedgerReader::Narrator));
        let real = match &self.told {
            _ if !self.settings.everyone => Vec::new(),
            Some(told) => read_told(&chart, told, ledger.messages()),
            None => {
                let mut real = Vec::new();
                for person in &self.people {
                    // Somebody whom the persona has not heard of is still a secret.
                    let is_known =
                        chart.people.contains_key(&person.id) || chart.heard.contains(&person.id);
                    if let Some(there) = truth.people.get(&person.id).filter(|_| is_known) {
                        let (at, way) = match there.stand {
                            // The story has named no place yet.
                            Stand::At(None) => continue,
                            Stand::At(Some(at)) => {
                                // A spoiler can stand on the persona's map under the words
                                // of the stamp.
                                let stamp = there.stamp_here();
                                let same = stamp.and_then(|stamp| chart.places.look(stamp));
                                let place = same
                                    .or_else(|| chart.places.true_place(&truth.places.found[at]));
                                (place, None)
                            }
                            Stand::Way {
                                from,
                                to,
                                begun,
                                takes,
                                ..
                            } => {
                                let mut place =
                                    |at: usize| chart.places.true_place(&truth.places.found[at]);
                                (from.and_then(&mut place), Some((place(to), begun, takes)))
                            }
                        };
                        let who = person.id;
                        real.push(Real { who, at, way });
                    }
                }
                real
            }
        };
        let last = ledger.messages().iter().rposition(LedgerMessage::is_story);
        if self.hidden {
            let before: HashSet<MapPlace> = chart.places.positions.keys().cloned().collect();
            // After all others, so that these stay where they are.
            for at in 0..chart.places.pieces.len() {
                chart.places.add_piece(at, MapKnown::Shown);
            }
            for found in &truth.places.found {
                chart.places.true_place(found);
            }
            chart.places.add_rooms(&truth.places.rooms, &before);
            chart.places.knows_all = true;
            chart.ways.extend(chart.places.links());
        }
        // Places may have come with it.
        let id_of = |at: usize| chart.places.found[at].id.clone();
        let atlas = chart.places.draw(&sources, &chart.ways);
        let walk = |from: Option<usize>, to: usize, begun, takes| {
            let from = from.map(id_of);
            let to = id_of(to);
            let route = from.as_ref().and_then(|from| atlas.route(from, &to));
            Walk {
                route,
                from,
                to,
                begun,
                takes,
            }
        };
        let people = self.people.iter().filter_map(|person| {
            let known = chart.people.get(&person.id);
            let real = real.iter().find(|real| real.who == person.id);
            let is_here = known.is_some_and(|known| {
                Some(known.seen.at) == chart.now && known.stand == Stand::At(known.seen.place)
            });
            let known_way = |known: &Person| match known.stand {
                Stand::At(at) => (at, None),
                Stand::Way {
                    from,
                    to,
                    begun,
                    takes,
                    ..
                } => (from, Some((Some(to), begun, takes))),
            };
            // Only where it differs from what the persona knows, and not for somebody
            // whom it sees: what the host sent can be older than that.
            let is_in_scene = is_here && chart.now == last;
            let real = real.filter(|real| {
                !is_in_scene && known.is_none_or(|known| known_way(known) != (real.at, real.way))
            });
            let (at, way) = match (real, known) {
                (Some(real), _) => (real.at, real.way),
                (None, Some(known)) => known_way(known),
                (None, None) => return None,
            };
            // As long as they are where the words of the stamp said it.
            let is_there =
                known.filter(|known| real.is_none() && known.stand == Stand::At(known.seen.place));
            let room = is_there.and_then(|known| chart.places.room_at(known.seen.at));
            let room = room.filter(|room| atlas.stands(room).is_some());
            let (at, walk, somewhere) = match way {
                None => (at.map(id_of), None, real.is_some() && at.is_none()),
                // Half a way would tell where the rest of it leads.
                Some((Some(to), begun, takes)) if at.is_some() || real.is_none() => {
                    (None, Some(walk(at, to, begun, takes)), false)
                }
                Some(_) => (None, None, true),
            };
            Some(ShownPerson {
                id: person.id,
                at,
                room: room.cloned(),
                walk,
                here: is_here && real.is_none(),
                said: known
                    .and_then(|known| known.said.clone())
                    .filter(|_| real.is_none()),
                seen: known.map(|known| LastSeen {
                    place: known.seen.place.map(id_of),
                    stamp: known.seen.stamp.clone(),
                    moment: known.seen.moment.clone(),
                }),
                shown: real.is_some(),
                somewhere,
            })
        });
        let drawn = chart.places.drawn(&atlas);
        let is_drawn = |place: &MapPlace| drawn.iter().any(|one| one.id == *place);
        let places = chart.places.found.iter();
        let places = places.filter(|found| !is_drawn(&found.id));
        MapView {
            people: people.collect(),
            places: places.map(|found| chart.places.shown(found)).collect(),
            drawn,
            ways: chart.places.pairs(&chart.ways),
            known: chart.places.known(),
            atlas,
        }
    }

    /// Where everybody really is, for the record that the host of a shared story
    /// sends while everyone is shown. It needs `shared_ids`, and everything in it
    /// has its shared id already.
    ///
    /// It holds only people whom a persona has met in what was sent, and only
    /// places that a persona has heard of there. Whoever or whatever has no shared
    /// id is left out.
    pub fn whereabouts(&self, sent: &MapSent) -> Vec<Whereabouts> {
        let known = self.without_guesses(sent);
        let ledger = known.open_ledger();
        let sources = Sources {
            memories: &[],
            ..known.sources()
        };
        let truth = Chart::new(&ledger, &sources, LedgerReader::Narrator);
        let sources = Sources {
            players: &sent.players,
            ..sources
        };
        // What stayed with the host tells nobody of a place or of a person.
        let is_sent = |id: &Uuid| self.shared_ids.contains_key(id) && sent.messages.contains(id);
        let open = self.sent_ledger(sent);
        let readers = sent.personas.iter().copied().map(LedgerReader::Character);
        let mut charts: Vec<Chart> = readers
            .map(|reader| Chart::new(&open, &sources, reader))
            .collect();
        let shared = |found: &Found| self.shared_place(found);
        // A spoiler can stand on their maps under the words of the stamp.
        let stamped: HashMap<Uuid, MapPlace> = truth
            .people
            .iter()
            .filter_map(|(who, there)| {
                let stamp = there.stamp_here()?;
                let place = charts.iter_mut().find_map(|chart| {
                    // Whoever was with them knows where that was.
                    let with = chart.people.get(who).map(|one| &one.seen);
                    let with = with.filter(|seen| seen.moment.message == there.seen.moment.message);
                    let with = with.and_then(|seen| seen.place);
                    let at = with.or_else(|| chart.places.look(stamp))?;
                    let found = &chart.places.found[at];
                    (found.known >= MapKnown::Named).then(|| shared(found))
                });
                Some((*who, place??))
            })
            .collect();
        let place = |at: usize| {
            let found = &truth.places.found[at];
            let is_known = charts.iter().any(|chart| {
                let known = chart.places.position(&found.id);
                known.is_some_and(|at| chart.places.found[at].known >= MapKnown::Named)
            });
            is_known.then(|| shared(found)).flatten()
        };
        let clock = Clock::new(ledger.messages());
        let newest = ledger.messages().iter().rposition(|one| is_sent(&one.id));
        let people = self.people.iter().map(|person| person.id).filter(|who| {
            !sent.unseen.contains(who) && charts.iter().any(|chart| chart.people.contains_key(who))
        });
        let people = people.filter_map(|id| {
            let who = *self.shared_ids.get(&id)?;
            let (at, to) = match truth.people.get(&id)?.stand {
                Stand::At(at) => (stamped.get(&id).cloned().or_else(|| place(at?)), None),
                Stand::Way {
                    from,
                    to,
                    since,
                    done,
                    takes,
                    ..
                } => {
                    let way = || {
                        let ends = (from.and_then(place)?, place(to)?);
                        // If they set out in a message that stayed, it is told from the
                        // newest one that was sent.
                        let id = ledger.messages()[since].id;
                        let (since, done) = match is_sent(&id) {
                            true => (id, done),
                            false => {
                                let end = ledger.messages().len() - 1;
                                let gone = clock.between(since, end);
                                (ledger.messages()[newest?].id, done + gone)
                            }
                        };
                        let since = *self.shared_ids.get(&since)?;
                        let way = WayTo {
                            place: ends.1,
                            since,
                            done,
                            takes,
                        };
                        Some((ends.0, way))
                    };
                    // One end alone, or how far it is, would tell of the other.
                    way().unzip()
                }
            };
            Some(Whereabouts { who, at, to })
        });
        people.collect()
    }
}

/// What the host sent, on this persona's map.
fn read_told(chart: &Chart, told: &[Whereabouts], messages: &[LedgerMessage]) -> Vec<Real> {
    let clock = Clock::new(messages);
    let is_known = |who: &Uuid| chart.people.contains_key(who) || chart.heard.contains(who);
    let place = |place: &Option<MapPlace>| chart.places.position(place.as_ref()?);
    told.iter()
        .filter(|one| is_known(&one.who))
        .map(|one| {
            let way = one.to.as_ref().and_then(|to| {
                let since = messages.iter().position(|m| m.id == to.since)?;
                let since = clock.between(since, messages.len() - 1);
                Some((to, to.done + since))
            });
            let (at, way) = match way {
                None => (place(&one.at), None),
                Some((_, 0)) => (place(&one.at), None),
                Some((to, gone)) if gone >= to.takes => (place(&Some(to.place.clone())), None),
                Some((to, gone)) => {
                    let goal = place(&Some(to.place.clone()));
                    (place(&one.at), Some((goal, gone, to.takes)))
                }
            };
            Real {
                who: one.who,
                at,
                way,
            }
        })
        .collect()
}

/// What the prompt needs so that a character knows of others on the way.
#[derive(Clone, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct LedgerMap {
    /// The id of the roleplay.
    pub story: Uuid,
    pub settings: MapSettings,
    pub maps: Vec<StoryMap>,
    /// All pieces of the story. Only places are used.
    pub pieces: Vec<Piece>,
    /// As in [`MapQuestion::former_names`].
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub former_names: Vec<MapName>,
    /// As in [`MapQuestion::shared_ids`].
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub shared_ids: HashMap<Uuid, Uuid>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub shared_seed: Option<u32>,
}

private_debug!(LedgerMap);

/// Somebody on the way, or already gone there.
pub(crate) struct Whereto {
    place: String,
    is_there: bool,
    is_secret: bool,
}

impl Whereto {
    /// What stands behind `line`, which says where they are heading: "on the way to
    /// Harbour". A character hears the name of the place only from the line itself.
    pub(crate) fn told(&self, line: &str, reader: LedgerReader) -> String {
        let named = find_word(&line.to_lowercase(), &self.place.to_lowercase()).is_some();
        let knows_all = reader == LedgerReader::Narrator;
        if !named && !knows_all {
            let told = if self.is_there {
                "there by now"
            } else {
                "on the way there"
            };
            return told.to_owned();
        }
        let secret = if knows_all && self.is_secret {
            ", a secret so far"
        } else {
            ""
        };
        if self.is_there {
            format!("at {} by now{secret}", self.place)
        } else {
            format!("on the way to {}{secret}", self.place)
        }
    }
}

/// For each person on the way or already gone there, how far they are. The same as
/// on the map that is worked out for this reader, except that memories stand in the
/// prompt themselves.
///
/// "Show everyone" changes nothing here.
pub(crate) fn whereabouts_told(
    ledger: &Ledger,
    map: &LedgerMap,
    people: &[LedgerPerson],
    reader: LedgerReader,
) -> HashMap<Uuid, Whereto> {
    if !map.settings.on {
        return HashMap::new();
    }
    let names: Vec<MapName> = people
        .iter()
        .map(|person| MapName {
            id: person.id,
            name: person.name.clone(),
        })
        .collect();
    let sources = Sources {
        story: map.story,
        settings: &map.settings,
        maps: &map.maps,
        shared_ids: &map.shared_ids,
        shared_seed: map.shared_seed,
        pieces: &map.pieces,
        former_names: &map.former_names,
        people: &names,
        memories: &[],
        players: &[],
        by_words: false,
    };
    let chart = Chart::new(ledger, &sources, reader);
    let told = chart.people.iter().filter_map(|(who, person)| {
        person.said.as_ref()?;
        let (at, is_there) = match person.stand {
            Stand::At(at) => (at?, true),
            Stand::Way { to, .. } => (to, false),
        };
        let found = &chart.places.found[at];
        let walk = Whereto {
            place: found.name.clone(),
            is_there,
            is_secret: found.piece.is_some_and(|piece| piece.spoiler),
        };
        Some((*who, walk))
    });
    told.collect()
}

#[cfg(test)]
mod tests;
