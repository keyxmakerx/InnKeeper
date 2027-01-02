//! The maps of a story that several people play: what of them leaves the host's
//! browser, and what a player's browser makes of it.
//!
//! It holds what the personas together know, worked out from the messages that the
//! players have. Each player's browser then takes [`MapQuestion::for_player`] of it, and
//! asks [`MapQuestion::view`] what their own persona knows, as the host's does. So a
//! player's device can hold what another persona has seen, like the covered messages, and
//! never what only the host knows.
//!
//! A hidden place opens for them when the story goes there, which means that the host, a
//! character or the narrator has written a message in it. What the players write
//! themselves opens nothing.
//!
//! Something of a map goes along only if it shows on the drawing for one of the
//! personas. As in `story/together.rs`, the types are taken apart field by field, all
//! ids are new, and what has no new id stays behind.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::hash::Hash;

use inn_protocol::{
    LedgerChange, LedgerNotes, LedgerSettings, LedgerValue, MAP_LIMITS, MapCalled, MapFloor,
    MapMade, MapMix, MapOwnThing, MapShape, MapSown, MapSpot, MapStairs, MapTheme, MapThing,
    MapThingKind, MapUsual, MapWay, MapWithin, MessageStamp, Private, STORY_LIMITS, Stamp,
    StoryPart, StoryProblem, TogetherMaps, TogetherPlace, check_shared_map, seen,
};

use super::house::{is_laid_out, laid_out};
use super::*;
use crate::Macros;
use crate::ledger::{open_notes, open_starts};
use crate::story::{filled, new_piece, open_sections, shown_section};

/// What the players get of the maps.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct SharedMaps {
    pub settings: TogetherMaps,
    pub maps: Vec<StoryMap>,
    pub places: Vec<SharedPlace>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct SharedPlace {
    /// The piece, by the host's id. Not to be sent.
    pub of: Uuid,
    pub place: TogetherPlace,
}

/// What of it one persona has been told of.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct PlayersMaps {
    pub maps: Vec<StoryMap>,
    /// Those that stay.
    pub pieces: Vec<Uuid>,
    pub told: Option<Vec<Whereabouts>>,
}

private_debug!(SharedMaps, SharedPlace, PlayersMaps);

/// Every id in these maps that needs a new one. Not of the first map, which gets the
/// one that belongs to the shared story, nor of markers, which stay.
pub fn map_ids(story: Uuid, maps: &[StoryMap]) -> Vec<Uuid> {
    let mut ids: Vec<Uuid> = Vec::new();
    for map in maps {
        ids.extend((map.id != first_map(story)).then_some(map.id));
        ids.extend(map.floors.iter().map(|one| one.id));
        ids.extend(map.stairs.iter().map(|one| one.id));
        ids.extend(map.shapes.iter().map(|one| one.id));
        ids.extend(map.things.iter().map(|one| one.id));
        ids.extend(map.sown.iter().map(|one| one.id));
        ids.extend(map.own.iter().map(|one| one.id));
    }
    // The floor that a map begins with is the same in every story.
    ids.retain(|id| !id.is_nil());
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// In the words that the players get.
fn as_sent(change: LedgerChange) -> LedgerChange {
    let now = change.now.map(|now| match now {
        LedgerValue::Words(words) => LedgerValue::Words(seen(&words)),
        LedgerValue::Number(_) | LedgerValue::Step(_) => now,
    });
    LedgerChange { now, ..change }
}

fn made_seen(made: &MapMade) -> MapMade {
    let mut made = made.clone();
    match &mut made {
        MapMade::Form { form, colours, .. } => {
            *form = seen(form);
            *colours = usual_seen(colours);
        }
        MapMade::Solids(solids) => {
            for solid in solids {
                solid.colour = seen(&solid.colour);
            }
        }
        MapMade::Outline { colour, .. } => *colour = seen(colour),
        MapMade::Picture(_) => {}
    }
    made
}

fn usual_seen(all: &[MapUsual]) -> Vec<MapUsual> {
    let shown = all.iter().map(|MapUsual { part, word }| MapUsual {
        part: seen(part),
        word: seen(word),
    });
    shown.collect()
}

/// Two places of the host's can be one in the words of the story. The first counts.
fn once<T, K: Eq + Hash>(all: impl Iterator<Item = T>, key: impl Fn(&T) -> K) -> Vec<T> {
    let mut before = HashSet::new();
    all.filter(|one| before.insert(key(one))).collect()
}

/// Takes these places off a map, with all that belongs to them.
fn without(map: &mut StoryMap, places: &HashSet<&MapPlace>) {
    let gone = |place: &MapPlace| places.contains(place);
    let theirs = |belongs: &Option<MapPlace>| belongs.as_ref().is_some_and(gone);
    map.spots.retain(|one| !gone(&one.place));
    map.within
        .retain(|one| !gone(&one.place) && !gone(&one.inside));
    map.left_off.retain(|one| !gone(one));
    map.called.retain(|one| !gone(&one.place));
    map.thought_of.retain(|one| !gone(one));
    map.suggested.retain(|one| !gone(one));
    map.plain_left.retain(|one| !gone(one));
    map.ways.retain(|way| !gone(&way.from) && !gone(&way.to));
    map.shapes.retain(|one| !theirs(&one.belongs));
    map.things.retain(|one| !theirs(&one.belongs));
    map.stairs.retain(|one| !theirs(&one.belongs));
    map.sown.retain(|one| !theirs(&one.belongs));
    map.markers.retain(|one| !theirs(&one.belongs));
}

/// Each place that is named somewhere on this map.
fn named_on(map: &mut StoryMap) -> Vec<&mut MapPlace> {
    let belongs = (map.shapes.iter_mut().map(|one| &mut one.belongs))
        .chain(map.things.iter_mut().map(|one| &mut one.belongs))
        .chain(map.stairs.iter_mut().map(|one| &mut one.belongs))
        .chain(map.sown.iter_mut().map(|one| &mut one.belongs))
        .chain(map.markers.iter_mut().map(|one| &mut one.belongs));
    let within = map.within.iter_mut();
    let ways = map.ways.iter_mut();
    (map.inside.iter_mut())
        .chain(map.spots.iter_mut().map(|one| &mut one.place))
        .chain(within.flat_map(|one| [&mut one.place, &mut one.inside]))
        .chain(map.left_off.iter_mut())
        .chain(ways.flat_map(|way| [&mut way.from, &mut way.to]))
        .chain(belongs.flatten())
        .chain(map.called.iter_mut().map(|one| &mut one.place))
        .chain(map.thought_of.iter_mut())
        .chain(map.suggested.iter_mut())
        .chain(map.plain_left.iter_mut())
        .collect()
}

impl MapQuestion {
    /// The maps and places that came from the host, as far as this persona has been told
    /// of them. The others may have been to more places that are hidden. Those pieces are
    /// left out, and one that is only words gets an id on the maps that no words lead to.
    /// Ask with the whole story, and take all that is shown from the answer.
    pub fn for_player(&self) -> PlayersMaps {
        let ledger = self.open_ledger();
        let sources = self.sources();
        let chart = Chart::new(&ledger, &sources, LedgerReader::Character(self.persona));
        let places = &chart.places;
        let is_told = |place: &MapPlace| {
            let found = places.position(place).map(|at| &places.found[at]);
            found.is_some_and(|found| found.known >= MapKnown::Named)
                || places.rooms(true).any(|room| room == place)
        };
        let is_secret = |place: &MapPlace| places.is_shut(place) && !is_told(place);

        let pieces = self.pieces.iter().map(|piece| piece.id);
        let pieces = pieces.filter(|id| !is_secret(&MapPlace::Piece(*id)));
        let pieces = pieces.collect();
        let mut maps = self.maps.clone();
        let mut secret: BTreeMap<String, MapPlace> = BTreeMap::new();
        for place in maps.iter_mut().flat_map(named_on) {
            if matches!(place, MapPlace::Loose(_)) && is_secret(place) {
                secret.insert(place.clone().into(), place.clone());
            }
        }
        let first = first_map(self.story).as_u128();
        let secret: HashMap<MapPlace, MapPlace> = (1..)
            .zip(secret.into_values())
            .map(|(number, place)| {
                let id = Uuid::from_u128(first ^ (number << 64));
                (place, MapPlace::Piece(id))
            })
            .collect();
        let hide = |place: &mut MapPlace| {
            if let Some(other) = secret.get(place) {
                *place = other.clone();
            }
        };
        maps.iter_mut().flat_map(named_on).for_each(hide);
        let mut told = self.told.clone();
        for one in told.iter_mut().flatten() {
            one.at.iter_mut().for_each(hide);
            one.to.iter_mut().for_each(|to| hide(&mut to.place));
        }
        PlayersMaps { maps, pieces, told }
    }

    /// The story as the players have it, without any secret line: one can name a place
    /// that nobody has spoken of.
    pub(super) fn sent_ledger(&self, sent: &MapSent) -> Ledger {
        let settings = LedgerSettings {
            starts: open_starts(&[], &self.ledger),
            ..self.ledger.clone()
        };
        let notes = open_notes(&self.messages, &self.ledger);
        let all: Vec<SavedMessage> = self
            .messages
            .iter()
            .zip(notes)
            .filter(|(one, _)| self.shared_ids.contains_key(&one.id))
            .filter(|(one, _)| sent.messages.contains(&one.id))
            .map(|(one, ledger)| SavedMessage {
                ledger: LedgerNotes {
                    changes: ledger.changes.into_iter().map(as_sent).collect(),
                    ..ledger
                },
                stamp: one.stamp.clone().filter(|_| sent.stamps).map(|one| {
                    let Stamp { time, place } = one.stamp;
                    let (time, place) = (seen(&time), seen(&place));
                    MessageStamp {
                        stamp: Stamp { time, place },
                        ..one
                    }
                }),
                ..one.clone()
            })
            .collect();
        let mut ledger = Ledger::new(settings);
        ledger.set_chat(0, all.iter().map(Into::into).collect());
        ledger
    }

    /// What a place is called in the shared story. One without a piece goes by the words
    /// of the story, because the host may have given it a name that says more.
    pub(super) fn shared_place(&self, found: &Found) -> Option<MapPlace> {
        match &found.id {
            MapPlace::Piece(id) => self.shared_ids.get(id).copied().map(MapPlace::Piece),
            MapPlace::Loose(_) => Some(MapPlace::loose(&bare(main_part(&found.words)))),
        }
    }

    /// What the players get of the maps. `story` is the id of the shared one. The
    /// question needs `shared_ids`, also for all of [`map_ids`] and for the pictures of
    /// places, and `shared_seed`.
    pub fn shared(&self, sent: &MapSent, story: Uuid) -> SharedMaps {
        self.without_guesses(sent).shared_as_it_is(sent, story)
    }

    fn sent_charts<'a>(&'a self, sent: &'a MapSent) -> Vec<Chart<'a>> {
        let ledger = self.sent_ledger(sent);
        let sources = Sources {
            memories: &[],
            players: &sent.players,
            ..self.sources()
        };
        let readers = sent.personas.iter().copied().map(LedgerReader::Character);
        let charts = readers.map(|reader| Chart::new(&ledger, &sources, reader));
        charts.collect()
    }

    /// The same without what the host drew at rooms that only a player has spoken of. It
    /// goes along once the story was there.
    pub(super) fn without_guesses(&self, sent: &MapSent) -> Cow<'_, Self> {
        if sent.players.is_empty() {
            return Cow::Borrowed(self);
        }
        let charts = self.sent_charts(sent);
        let mut guessed: HashSet<&MapPlace> = HashSet::new();
        guessed.extend(charts.iter().flat_map(|chart| &chart.places.guessed));
        guessed.extend(charts.iter().flat_map(|chart| chart.places.rooms(false)));
        guessed.retain(|place| {
            let mut all = charts.iter().map(|chart| &chart.places);
            let is_told = |one: &Gazetteer| one.rooms(true).any(|room| room == *place);
            all.all(|one| {
                one.guessed.contains(*place) || (one.position(place).is_none() && !is_told(one))
            })
        });
        if guessed.is_empty() {
            return Cow::Borrowed(self);
        }
        let mut known = self.clone();
        let is_theirs =
            |map: &StoryMap| map.inside.as_ref().is_some_and(|one| guessed.contains(one));
        known.maps.retain(|map| !is_theirs(map));
        for map in &mut known.maps {
            without(map, &guessed);
        }
        Cow::Owned(known)
    }

    fn shared_as_it_is(&self, sent: &MapSent, story: Uuid) -> SharedMaps {
        let charts = self.sent_charts(sent);
        let (settled, laid) = self.settled(&charts);
        let known = Known::new(self, &charts, &settled, &laid, &sent.user);
        let maps = settled.iter().filter_map(|map| known.map(map, story));
        // With all spots written out, one that was full can have become too large.
        let maps = maps.filter(|map| check_shared_map(map).is_ok());
        let maps = known.in_hidden_ones(maps.collect(), story);
        SharedMaps {
            settings: TogetherMaps {
                seed: self.shared_seed.unwrap_or_default(),
                everyone: self.settings.everyone,
            },
            maps,
            places: self
                .pieces
                .iter()
                .filter_map(|piece| known.piece(piece))
                .collect(),
        }
    }

    /// The host's maps, with a spot for each place that one of these knows. The players
    /// get the spots written out, so that they see each place where the host does.
    /// Places that are no secret take part before anybody was there, as they do on the
    /// host's screen. A hidden one that nobody has heard of never does.
    ///
    /// And the rooms that the app laid out in houses, each with the map and the spot where its
    /// house is.
    fn settled(&self, charts: &[Chart]) -> (Vec<StoryMap>, Vec<(Uuid, MapSpot)>) {
        type When = (Option<usize>, usize);
        let mut heard: HashMap<MapPlace, (When, KnownPlace)> = HashMap::new();
        for chart in charts {
            for (at, (since, known)) in chart.places.known_since().into_iter().enumerate() {
                let when = (since, at);
                let place = known.place.clone();
                let (first, before) = heard.entry(place).or_insert((when, known.clone()));
                before.been |= known.been;
                before.open |= known.open;
                before.room = before.room.take().or(known.room);
                if when < *first {
                    *first = when;
                    before.near = known.near;
                }
            }
        }
        let mut all: Vec<(When, KnownPlace)> = heard.into_values().collect();
        // Two that begin alike in two charts are told apart by their ids.
        all.sort_by_cached_key(|(when, one)| (*when, String::from(one.place.clone())));
        let all: Vec<KnownPlace> = all.into_iter().map(|(_, one)| one).collect();
        let atlas = ground::draw(self.story, self.settings.seed, &self.maps, &all, &[]);

        let mut maps = self.maps.clone();
        let first = first_map(self.story);
        maps.sort_unstable_by_key(|map| (map.id != first, map.id));
        let has_spot = |place: &MapPlace| {
            let mut spots = self.maps.iter().flat_map(|map| &map.spots);
            spots.any(|spot| spot.place == *place)
        };
        // What the app lays out by itself, a whole house or one more room in it, is laid out
        // by each player's app, from the rooms that this player knows.
        let is_laid = |map: Uuid, spot: &MapSpot| {
            let mut house = atlas.houses.iter().filter(|house| house.id == map);
            house.any(|house| house.spots.contains(spot))
        };
        for ground in atlas.maps.iter().filter(|ground| !ground.laid_out) {
            let at = maps.iter().position(|map| map.id == ground.map);
            let at = at.unwrap_or_else(|| {
                maps.push(StoryMap::new(ground.map, String::new().into()));
                maps.len() - 1
            });
            let fresh = ground.spots.iter();
            let fresh = fresh.filter(|spot| !has_spot(&spot.place) && !is_laid(ground.map, spot));
            maps[at].spots.extend(fresh.cloned());
        }
        let laid = atlas.houses.iter().flat_map(|house| {
            let stands = house.inside.as_ref().and_then(|one| atlas.stands(one));
            let rooms = house.spots.iter().filter(|spot| !has_spot(&spot.place));
            rooms.filter_map(move |room| {
                let (_, Standing { map, floor, at }) = stands?;
                let place = room.place.clone();
                Some((map, MapSpot { place, at, floor }))
            })
        });
        let laid = laid.collect();
        (maps, laid)
    }
}

/// What the personas know, and what of the maps shows to one of them.
struct Known<'a> {
    question: &'a MapQuestion,
    charts: &'a [Chart<'a>],
    /// What each place that one of them has heard of is called for the players.
    places: HashMap<&'a MapPlace, MapPlace>,
    atlases: Vec<Atlas>,
    /// The same without the rooms that the app lays out. Only what the host put somewhere
    /// brings the name of its map and floor along.
    named: Vec<Atlas>,
    /// For each of them, the floors with their maps that have no name for that persona.
    /// The host's own map says so, before the spots are written out: a place without a
    /// spot opens no floor on which all else is hidden.
    unnamed: Vec<HashSet<(Uuid, Uuid)>>,
    user: &'a Private<String>,
}

impl<'a> Known<'a> {
    fn new(
        question: &'a MapQuestion,
        charts: &'a [Chart<'a>],
        maps: &[StoryMap],
        laid: &[(Uuid, MapSpot)],
        user: &'a Private<String>,
    ) -> Self {
        let is_heard = |found: &Found| found.known >= MapKnown::Named;
        let places = charts.iter().flat_map(|chart| &chart.places.found);
        let places = places.filter(|found| is_heard(found));
        let places = places.filter_map(|one| Some((&one.id, question.shared_place(one)?)));
        let mut places: HashMap<&MapPlace, MapPlace> = places.collect();
        for (extra, id) in charts.iter().flat_map(|chart| chart.places.extras()) {
            let shared = Rooms::shared(extra, |house| places.get(house).cloned());
            if let Some(shared) = shared {
                // What the story also has as a place of its own keeps that name.
                places.entry(id).or_insert(shared);
            }
        }
        let off: HashSet<&MapPlace> = question.maps.iter().flat_map(|map| &map.left_off).collect();
        let drawn = charts.iter().map(|chart| {
            let found = chart.places.found.iter();
            let heard: HashSet<&MapPlace> = found
                .filter(|found| is_heard(found))
                .map(|found| &found.id)
                .chain(chart.places.extras().into_iter().map(|(_, id)| id))
                .collect();
            let known = chart.places.known().into_iter();
            let known: Vec<KnownPlace> = known.filter(|one| heard.contains(&one.place)).collect();
            let ways = chart.places.pairs(&chart.ways).into_iter();
            let ways: Vec<[MapPlace; 2]> = ways
                .filter(|ends| ends.iter().all(|end| heard.contains(end)))
                .collect();
            let open = known.iter().filter(|one| one.open).map(|one| &one.place);
            let open: HashSet<&MapPlace> = open.filter(|place| !off.contains(place)).collect();
            let unnamed = question.maps.iter().flat_map(|map| {
                let secret = map.secret_floors(|place| !open.contains(place));
                secret.into_iter().map(|floor| (map.id, floor))
            });
            let unnamed = unnamed.collect();
            // For whoever knows a room and not its house, the room lies where the house is.
            let alone = |spot: &MapSpot| {
                let mut known = known.iter().filter(|one| one.place == spot.place);
                known.any(|one| one.room.is_none())
            };
            let mut maps = Cow::Borrowed(maps);
            for (map, spot) in laid.iter().filter(|(_, spot)| alone(spot)) {
                let at = maps.iter().position(|one| one.id == *map);
                if let Some(at) = at {
                    maps.to_mut()[at].spots.push(spot.clone());
                }
            }
            let seed = question.settings.seed;
            let atlas = ground::draw(question.story, seed, &maps, &known, &ways);
            // A room counts here only where the host's own map has it.
            let is_put = |place: &MapPlace| {
                let mut maps = question.maps.iter();
                maps.any(|map| map.spots.iter().any(|spot| spot.place == *place))
            };
            let put = known.into_iter();
            let put = put.filter(|one| !one.part || is_put(&one.place));
            let put = put.map(|one| KnownPlace {
                room: None,
                part: false,
                ..one
            });
            let put: Vec<KnownPlace> = put.collect();
            let named = ground::draw(question.story, seed, &maps, &put, &ways);
            ((atlas, named), unnamed)
        });
        let (drawn, unnamed): (Vec<_>, _) = drawn.unzip();
        let (atlases, named) = drawn.into_iter().unzip();
        Self {
            question,
            charts,
            places,
            atlases,
            named,
            unnamed,
            user,
        }
    }

    fn id(&self, id: Uuid) -> Option<Uuid> {
        self.question.shared_ids.get(&id).copied()
    }

    /// Walls that the app laid keep their mark, so new rooms come to them there too.
    fn walls(&self, id: Uuid) -> Option<Uuid> {
        let new = self.id(id)?;
        Some(if is_laid_out(id) { laid_out(new) } else { new })
    }

    fn floor(&self, id: Uuid) -> Option<Uuid> {
        if id.is_nil() { Some(id) } else { self.id(id) }
    }

    fn place(&self, place: &MapPlace) -> Option<MapPlace> {
        self.places.get(place).cloned()
    }

    /// Whom something belongs to. None if it may not go along, `Some(None)` if it
    /// belongs to nothing.
    fn belongs(&self, belongs: &Option<MapPlace>) -> Option<Option<MapPlace>> {
        match belongs {
            None => Some(None),
            Some(place) => self.place(place).map(Some),
        }
    }

    /// Whether one of them has heard of both, and may know more of them than a name.
    fn joins(&self, one: &MapPlace, other: &MapPlace) -> bool {
        self.charts.iter().any(|chart| {
            [one, other].into_iter().all(|place| {
                let found = chart.places.position(place);
                let found = found.map(|at| &chart.places.found[at]);
                found.is_some_and(|one| one.known >= MapKnown::Named && Gazetteer::is_open(one))
            })
        })
    }

    fn thing(&self, thing: MapThingKind) -> MapThingKind {
        match thing {
            MapThingKind::Own(id) => self.id(id).map_or(MapThingKind::Other, MapThingKind::Own),
            _ => thing,
        }
    }

    fn own_things(&self) -> Vec<MapOwnThing> {
        let mut own: Vec<MapOwnThing> = Vec::new();
        for MapOwnThing { id, name, made } in self.atlases.iter().flat_map(|atlas| &atlas.own) {
            // A picture stays with the host, and then a plain mark is drawn.
            let Some(id) = self
                .id(*id)
                .filter(|_| !matches!(made, MapMade::Picture(_)))
            else {
                continue;
            };
            if own.iter().all(|one| one.id != id) {
                own.push(MapOwnThing {
                    id,
                    name: seen(name),
                    made: made_seen(made),
                });
            }
        }
        own
    }

    /// How the host spells a place, if that is all there is to it.
    fn called(&self, called: &[MapCalled]) -> Vec<MapCalled> {
        let spelled = called.iter().filter_map(|MapCalled { place, name }| {
            let place = self.place(place)?;
            let same = MapPlace::loose(name.expose()) == place;
            same.then(|| MapCalled {
                place,
                name: seen(name),
            })
        });
        once(spelled, |one| one.place.clone())
    }

    /// Says of each place that lies in something hidden that it does, as the host's own map
    /// has it. If the hidden one or a place between has no name for the players, their maps
    /// do not show it: then it lies in a place that is not there.
    fn in_hidden_ones(&self, mut maps: Vec<StoryMap>, story: Uuid) -> Vec<StoryMap> {
        let first = first_map(story);
        let own = Nested::new(self.question.story, &self.question.maps);
        let theirs = Nested::new(story, &maps);
        let pieces = self.question.pieces.iter();
        let hidden = pieces.filter(|piece| piece.spoiler);
        let hidden: HashSet<MapPlace> = hidden.map(|piece| MapPlace::Piece(piece.id)).collect();
        let sent: HashSet<&MapPlace> = hidden
            .iter()
            .filter_map(|one| self.places.get(one))
            .collect();
        let is_hidden = |place: &MapPlace| sent.contains(place) || theirs.is_nowhere(place);
        let mut all: Vec<MapWithin> = Vec::new();
        for (place, new) in &self.places {
            let around = own.around(place).skip(1).find(|one| hidden.contains(*one));
            let Some(around) = around else { continue };
            // One that is told to lie in another says the rest there.
            if !theirs.within.contains_key(new) && !theirs.around(new).skip(1).any(is_hidden) {
                let nowhere = MapPlace::Piece(first);
                all.push(MapWithin {
                    place: new.clone(),
                    inside: self.place(around).unwrap_or(nowhere),
                });
            }
        }
        all.sort_by_cached_key(|one| {
            [&one.place, &one.inside].map(|one| String::from(one.clone()))
        });
        for one in once(all.into_iter(), |one| one.place.clone()) {
            let on = theirs.map_of(Some(&one.place));
            let at = maps.iter().position(|map| map.id == on);
            let at = at.unwrap_or_else(|| {
                maps.insert(0, StoryMap::new(first, Private::default()));
                0
            });
            if maps[at].within.len() < MAP_LIMITS.within as usize {
                maps[at].within.push(one);
            }
        }
        maps
    }

    /// None if none of them knows anything on it.
    fn map(&self, map: &StoryMap, story: Uuid) -> Option<StoryMap> {
        let StoryMap {
            id,
            name,
            inside,
            distance,
            look,
            theme,
            floors,
            stairs,
            spots,
            within,
            left_off,
            ways,
            shapes,
            things,
            sown,
            // The host's own notes.
            markers: _,
            own: _,
            brushes: _,
            called,
            thought_of: _,
            suggested: _,
            plain_left: _,
        } = map;
        let is_first = *id == first_map(self.question.story);
        let grounds = self.atlases.iter().flat_map(|atlas| &atlas.maps);
        let grounds: Vec<&Ground> = grounds.filter(|ground| ground.map == *id).collect();
        let left_off = left_off.iter().filter_map(|one| self.place(one));
        let left_off = once(left_off, MapPlace::clone);
        let own = if is_first {
            self.own_things()
        } else {
            Vec::new()
        };
        let called = self.called(called);
        // What goes for the whole story stands on the first map, also if nobody knows
        // anything on that one.
        if grounds.is_empty() && left_off.is_empty() && own.is_empty() && called.is_empty() {
            return None;
        }
        let new = match is_first {
            true => first_map(story),
            false => self.id(*id)?,
        };
        let shown = |ids: fn(&Ground) -> Vec<Uuid>| -> HashSet<Uuid> {
            grounds.iter().flat_map(|ground| ids(ground)).collect()
        };
        let shapes_shown = shown(|ground| ground.shapes.iter().map(|one| one.id).collect());
        let things_shown = shown(|ground| ground.things.iter().map(|one| one.id).collect());
        let sown_shown = shown(|ground| ground.sown.iter().map(|one| one.id).collect());
        let names_a_floor = |floor: &MapFloor| {
            let shows = |atlas: &Atlas| {
                let mut grounds = atlas.maps.iter().filter(|ground| ground.map == *id);
                grounds.any(|ground| ground.floors.iter().any(|one| one.id == floor.id))
            };
            let mut named = self.named.iter().zip(&self.unnamed);
            let is_shown = self.atlases.iter().any(shows);
            is_shown.then(|| {
                named.any(|(atlas, unnamed)| shows(atlas) && !unnamed.contains(&(*id, floor.id)))
            })
        };
        let new_floors = floors.iter().filter_map(|floor| {
            let MapFloor {
                id,
                name,
                // It can show what no persona knows.
                picture: _,
            } = floor;
            let has_name = names_a_floor(floor)?;
            Some(MapFloor {
                id: self.floor(*id)?,
                name: if has_name {
                    seen(name)
                } else {
                    Private::default()
                },
                picture: None,
            })
        });
        // If only a hidden place tells of a floor, it is drawn on another one for whoever
        // has just heard of it.
        let drawn_on = |place: &MapPlace, floor: Uuid| {
            let spots = grounds.iter().flat_map(|ground| &ground.spots);
            let mut floors = spots.filter(|one| one.place == *place).map(|one| one.floor);
            let first = floors.next()?;
            let is_drawn = first == floor || floors.any(|one| one == floor);
            Some(if is_drawn { floor } else { first })
        };
        let mut named = self.named.iter().flat_map(|atlas| &atlas.maps);
        Some(StoryMap {
            id: new,
            name: match named.any(|ground| ground.map == *id && !ground.name.is_empty()) {
                true => seen(name),
                false => Private::default(),
            },
            inside: match inside {
                Some(place) if grounds.iter().any(|ground| ground.inside.is_some()) => {
                    self.place(place)
                }
                // It lies somewhere that none of them knows, so it names a place that
                // is not there.
                Some(_) => Some(MapPlace::Piece(new)),
                None => None,
            },
            distance: *distance,
            look: *look,
            theme: {
                let MapTheme {
                    from,
                    name: _,
                    colours,
                    forms,
                } = theme.clone();
                MapTheme {
                    from: seen(&from),
                    name: Private::default(),
                    colours: usual_seen(&colours),
                    forms: usual_seen(&forms),
                }
            },
            floors: new_floors.collect(),
            stairs: stairs
                .iter()
                .filter_map(|one| self.stairs(one, &grounds))
                .collect(),
            spots: once(
                spots.iter().filter_map(|MapSpot { place, at, floor }| {
                    Some(MapSpot {
                        place: self.place(place)?,
                        at: *at,
                        floor: self.floor(drawn_on(place, map.floor(*floor))?)?,
                    })
                }),
                |one| one.place.clone(),
            ),
            within: once(
                within
                    .iter()
                    .filter(|one| grounds.iter().any(|ground| ground.within.contains(one)))
                    .filter_map(|MapWithin { place, inside }| {
                        Some(MapWithin {
                            place: self.place(place)?,
                            inside: self.place(inside)?,
                        })
                    }),
                |one| one.place.clone(),
            ),
            left_off,
            ways: once(
                ways.iter()
                    .filter(|way| self.joins(&way.from, &way.to))
                    .filter_map(|way| {
                        let MapWay {
                            from,
                            to,
                            bends,
                            gone,
                        } = way;
                        let (from, to) = (self.place(from)?, self.place(to)?);
                        (from != to).then(|| MapWay {
                            from,
                            to,
                            bends: bends.clone(),
                            gone: *gone,
                        })
                    }),
                |way| {
                    let mut ends = [String::from(way.from.clone()), way.to.clone().into()];
                    ends.sort_unstable();
                    ends
                },
            ),
            shapes: shapes
                .iter()
                .filter(|one| shapes_shown.contains(&one.id))
                .filter_map(|shape| {
                    let MapShape {
                        id,
                        ground,
                        points,
                        mask,
                        line,
                        width,
                        height,
                        name,
                        form,
                        colour,
                        theme,
                        floor,
                        belongs,
                    } = shape.clone();
                    Some(MapShape {
                        id: self.walls(id)?,
                        ground,
                        points,
                        mask,
                        line,
                        width,
                        height,
                        name: seen(&name),
                        form: seen(&form),
                        colour: seen(&colour),
                        theme: seen(&theme),
                        floor: self.floor(map.floor(floor))?,
                        belongs: self.belongs(&belongs)?,
                    })
                })
                .collect(),
            things: things
                .iter()
                .filter(|one| things_shown.contains(&one.id))
                .filter_map(|one| {
                    let MapThing {
                        id,
                        thing,
                        form,
                        colour,
                        at,
                        size,
                        tall,
                        turn,
                        floor,
                        belongs,
                    } = one.clone();
                    Some(MapThing {
                        id: self.id(id)?,
                        thing: self.thing(thing),
                        form: seen(&form),
                        colour: seen(&colour),
                        at,
                        size,
                        tall,
                        turn,
                        floor: self.floor(map.floor(floor))?,
                        belongs: self.belongs(&belongs)?,
                    })
                })
                .collect(),
            sown: sown
                .iter()
                .filter(|one| sown_shown.contains(&one.id))
                .filter_map(|one| {
                    let MapSown {
                        id,
                        mix,
                        // All of them: a gap would tell of what stands there.
                        laid,
                        floor,
                        belongs,
                    } = one.clone();
                    let mix = mix.into_iter().map(|mix| {
                        let MapMix {
                            thing,
                            form,
                            colour,
                            many,
                        } = mix;
                        MapMix {
                            thing: self.thing(thing),
                            form: seen(&form),
                            colour: seen(&colour),
                            many,
                        }
                    });
                    Some(MapSown {
                        id: self.id(id)?,
                        mix: mix.collect(),
                        laid,
                        floor: self.floor(map.floor(floor))?,
                        belongs: self.belongs(&belongs)?,
                    })
                })
                .collect(),
            markers: Vec::new(),
            own,
            brushes: Vec::new(),
            called,
            thought_of: Vec::new(),
            suggested: Vec::new(),
            plain_left: Vec::new(),
        })
    }

    /// Only to the floors that one of them knows it leads to.
    fn stairs(&self, stairs: &MapStairs, grounds: &[&Ground]) -> Option<MapStairs> {
        let MapStairs {
            id,
            kind,
            at,
            floors,
            belongs,
        } = stairs;
        let shown = grounds.iter().flat_map(|ground| &ground.stairs);
        let shown = shown.filter(|one| one.id == *id);
        let shown: HashSet<Uuid> = shown.flat_map(|one| one.floors.clone()).collect();
        let floors = floors.iter().filter(|floor| shown.contains(floor));
        let floors: Vec<Uuid> = floors.filter_map(|floor| self.floor(*floor)).collect();
        (floors.len() > 1).then_some(MapStairs {
            id: self.id(*id)?,
            kind: *kind,
            at: *at,
            floors,
            belongs: self.belongs(belongs)?,
        })
    }

    /// A place of the story, as far as one of them knows it.
    fn piece(&self, piece: &Piece) -> Option<SharedPlace> {
        let own = MapPlace::Piece(piece.id);
        let found = self.charts.iter().filter_map(|chart| {
            let at = chart.places.position(&own)?;
            let found = &chart.places.found[at];
            (found.known >= MapKnown::Named).then_some(found)
        });
        let mut found = found.peekable();
        found.peek()?;
        let is_open = found.any(Gazetteer::is_open);
        let linked = piece.links.iter().filter(|to| {
            let to = MapPlace::Piece(**to);
            to != own && self.joins(&own, &to)
        });
        let mut links: Vec<Uuid> = linked.filter_map(|to| self.id(*to)).collect();
        links.sort_unstable();
        links.dedup();
        // As on the host's own map, but for whose name it is.
        let macros = Macros {
            char: seen(&piece.name).expose().clone(),
            user: seen(self.user).expose().clone(),
            turn_seed: 0,
            chat_seed: 0,
        };
        Some(SharedPlace {
            of: piece.id,
            place: TogetherPlace {
                id: self.id(piece.id)?,
                name: seen(&piece.name),
                hidden: piece.spoiler,
                summary: match piece.spoiler {
                    true => Private::default(),
                    false => filled(&macros, &piece.summary, STORY_LIMITS.summary),
                },
                sections: match is_open {
                    true => open_sections(&piece.sections, &macros),
                    false => Vec::new(),
                },
                picture: piece.picture.filter(|_| is_open).and_then(|id| self.id(id)),
                accent: piece.accent.filter(|_| is_open),
                also: self.also(piece),
                links,
            },
        })
    }

    /// What the messages call it, if one of its trigger words called it by that. The
    /// other words stay with the host.
    fn also(&self, piece: &Piece) -> Vec<Private<String>> {
        let mut also = BTreeSet::new();
        for places in self.charts.iter().map(|chart| &chart.places) {
            for ((words, _), fit) in &places.fits {
                let Some(at) = fit.filter(|at| places.pieces[*at].id == piece.id) else {
                    continue;
                };
                if find_word(&words.to_lowercase(), &places.names[at]).is_none() {
                    also.insert(bare(main_part(words)));
                }
            }
        }
        let also = also.into_iter().map(|word| seen(&word.into()));
        also.take(STORY_LIMITS.words as usize).collect()
    }
}

/// A map from the host, in a player's browser.
pub fn view_map(map: StoryMap) -> Result<StoryMap, StoryProblem> {
    check_shared_map(&map).map(|()| map)
}

/// For the roleplay of a player's browser.
pub fn view_map_settings(given: TogetherMaps) -> MapSettings {
    let TogetherMaps { seed, everyone } = given;
    MapSettings {
        on: true,
        seed,
        everyone,
        homes: Vec::new(),
    }
}

/// Where everybody is, in a player's browser.
pub fn view_whereabouts(given: Vec<Whereabouts>) -> Result<Vec<Whereabouts>, StoryProblem> {
    let is_way = |to: &WayTo| to.done <= to.takes;
    let people: HashSet<Uuid> = given.iter().map(|one| one.who).collect();
    let ways = given.iter().filter_map(|one| one.to.as_ref());
    if people.len() < given.len() || !ways.clone().all(is_way) {
        let part = StoryPart::Map;
        return Err(StoryProblem::OutOfRange { part });
    }
    let places = given.iter().filter_map(|one| one.at.as_ref());
    let mut places = places.chain(ways.map(|to| &to.place));
    places.try_for_each(MapPlace::check)?;
    Ok(given)
}

/// A place from the host, in a player's browser.
pub fn view_place(given: &TogetherPlace) -> Result<Piece, StoryProblem> {
    given.check()?;
    let TogetherPlace {
        id,
        name,
        hidden,
        summary,
        sections,
        picture,
        accent,
        also,
        links,
    } = given;
    let kind = KindRef::BuiltIn(BuiltInKind::Place);
    let mut piece = new_piece(kind, &[], &mut || *id);
    piece.name = name.clone();
    piece.summary = summary.clone();
    piece.spoiler = *hidden;
    piece.picture = *picture;
    piece.accent = *accent;
    piece.usage.words.any = also.clone();
    piece.links = links.clone();
    let sections = sections.iter().enumerate();
    piece.sections = sections
        .map(|(at, one)| shown_section(*id, at, &one.title, &one.text))
        .collect();
    piece.check()?;
    Ok(piece)
}
