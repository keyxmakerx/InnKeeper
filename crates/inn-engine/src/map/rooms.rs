//! Which places are rooms, and of which house, as far as one reader knows.
//!
//! This only decides what is drawn: who is where and who hears whom goes by
//! [`Gazetteer::meant`] as before. Only messages that the reader has read count, so a
//! room that they do not know is not in here, and nothing drawn from it can tell of one.
//! [`Gazetteer::is_room_of`] is the one thing in here that also counts for who is where.
//!
//! A house is one because the story names a room of it ("The Lantern, kitchen"), or
//! because of its name. Without either, a room stays a place like any other, unless the
//! story goes straight from one room to another. Then the two share a house that nobody
//! has named.

use super::ground::INDOORS;
use super::house::is_laid_out;
use super::words::{
    Fits, Parts, RoomKind, Storey, capital, fits, has_rooms, inner, is_bedroom, is_landmark, parts,
    room_name, storey,
};
use super::*;

/// A house that the story has not named is called this.
const NO_NAME: &str = "Indoors";

/// A place that is drawn and that nobody is at in the sense of [`Gazetteer`]: a room that
/// the story only named behind its house, or a house that it only named behind a room.
#[derive(Clone)]
pub(super) struct Extra {
    pub place: MapPlace,
    pub name: String,
    room: Option<KnownRoom>,
    near: Option<MapPlace>,
    /// How many places were known before it.
    before: usize,
    since: Option<usize>,
    last_there: Option<MapMoment>,
    /// Somebody else than a player wrote a message there.
    told: bool,
}

/// The rooms that the user drew on the map of a house, by the id that each would have if
/// only the story had named it.
#[derive(Default)]
pub(super) struct DrawnRooms {
    /// None if it could be one of several.
    by_id: HashMap<MapPlace, Option<MapPlace>>,
    /// Those with walls that the app laid. The words of the story lead to their house, as
    /// with every room that it lays by itself.
    laid: HashSet<MapPlace>,
    /// All of them, whatever they are called, and what the user put on a map outdoors.
    all: HashSet<MapPlace>,
}

impl DrawnRooms {
    pub fn new(maps: &[StoryMap]) -> Self {
        let names: HashMap<&MapPlace, &str> = thought_of(maps).into_iter().collect();
        let mut maps: Vec<&StoryMap> = maps.iter().collect();
        maps.sort_unstable_by_key(|map| map.id);
        let mut drawn = Self::default();
        if names.is_empty() {
            return drawn;
        }
        let placed = maps.iter().flat_map(|map| {
            let spots = map.spots.iter().map(|spot| (*map, &spot.place));
            spots.chain(map.within.iter().map(|one| (*map, &one.place)))
        });
        // One that was taken off stays off.
        let off = maps.iter();
        let off = off.flat_map(|map| map.left_off.iter().map(|place| (*map, place)));
        // Of two maps with the same place, the first counts.
        let mut seen: HashSet<&MapPlace> = HashSet::new();
        let placed = placed.chain(off).filter(|(_, place)| seen.insert(*place));
        let placed: Vec<(&StoryMap, &MapPlace)> = placed.collect();
        let shapes = maps.iter().flat_map(|map| &map.shapes);
        let has_walls = |place: &MapPlace| {
            let mut shapes = shapes.clone();
            shapes.any(|one| one.belongs.as_ref() == Some(place) && is_laid_out(one.id))
        };
        for (map, place) in &placed {
            let Some(name) = names.get(place) else {
                continue;
            };
            drawn.all.insert((*place).clone());
            let Some(house) = &map.inside else { continue };
            let id = room_name(name).and_then(|(key, _)| room_id(&key, house));
            let Some(id) = id else { continue };
            if has_walls(place) {
                drawn.laid.insert((*place).clone());
            }
            // The room of the story has a spot of its own already.
            if seen.contains(&id) {
                continue;
            }
            let one = drawn.by_id.entry(id);
            one.and_modify(|one| *one = None)
                .or_insert_with(|| Some((*place).clone()));
        }
        drawn
    }

    pub fn has(&self, place: &MapPlace) -> bool {
        self.all.contains(place)
    }

    pub fn is_laid(&self, place: &MapPlace) -> bool {
        self.laid.contains(place)
    }
}

#[derive(Default)]
pub(super) struct Rooms {
    /// The rooms that are places of their own.
    of: HashMap<MapPlace, KnownRoom>,
    extra: Vec<Extra>,
    /// Houses, because the story named a room of theirs.
    proven: HashSet<MapPlace>,
    /// Houses because of a room that such houses have, though the story named no more. With
    /// whether the story went there straight from the house.
    by_kind: HashMap<MapPlace, HashMap<MapPlace, bool>>,
    /// More than a house, whatever else the story says.
    areas: HashSet<MapPlace>,
    /// For each message that the reader knows, the house where it was.
    houses: HashMap<usize, MapPlace>,
    /// And the room, if it is told apart from the place.
    stood: HashMap<usize, MapPlace>,
}

/// A place as a part of an id.
fn key_of(place: &MapPlace) -> String {
    match place {
        MapPlace::Piece(id) => id.to_string(),
        MapPlace::Loose(name) => name.expose().clone(),
    }
}

/// The id of a room of this house. No place that the story names has a comma in it.
fn room_id(key: &str, house: &MapPlace) -> Option<MapPlace> {
    let id = MapPlace::loose(&format!("{key}, {}", key_of(house)));
    id.check().is_ok().then_some(id)
}

/// Whether this is the id of a room of this house.
pub(super) fn is_part_of(place: &MapPlace, house: &MapPlace) -> bool {
    let name = match place {
        MapPlace::Loose(name) => name.expose(),
        MapPlace::Piece(_) => return false,
    };
    let room = name.strip_suffix(&*key_of(house));
    room.is_some_and(|room| room.ends_with(", "))
}

/// The id of a room, or of a house without a name, once the place in it is another.
/// None if it has nothing to do with that one.
pub(super) fn renamed(id: &MapPlace, place: &MapPlace, now: &MapPlace) -> Option<MapPlace> {
    let MapPlace::Loose(name) = id else {
        return None;
    };
    if is_part_of(id, place) {
        let room = name.expose().strip_suffix(&*key_of(place))?;
        return room_id(room.strip_suffix(", ")?, now);
    }
    let first = name.expose().strip_suffix(INDOORS)?;
    (first == key_of(place)).then(|| unnamed(now)).flatten()
}

/// What such an id says to whoever has nothing but the id: the room without its house.
pub(super) fn told(name: &str, is_drawn: bool) -> String {
    let room = name.split_once(", ").filter(|_| is_drawn);
    room.map_or(name, |(room, _)| room).to_owned()
}

/// The house without a name around this room.
fn unnamed(room: &MapPlace) -> Option<MapPlace> {
    let id = MapPlace::loose(&format!("{}{INDOORS}", key_of(room)));
    id.check().is_ok().then_some(id)
}

impl Rooms {
    fn has(&self, place: &MapPlace) -> bool {
        self.extra.iter().any(|one| one.place == *place)
    }

    /// A room that is heard of now. It stays on its floor, whatever is heard later.
    fn new_room(&self, house: MapPlace, name: &str, kind: RoomKind) -> KnownRoom {
        let extra = self.extra.iter().filter_map(|extra| extra.room.as_ref());
        let mut rooms = self.of.values().chain(extra);
        let is_upstairs = |room: &KnownRoom| room.house == house && room.storey == Storey::Above;
        let storey = match storey(name) {
            Storey::Entrance if is_bedroom(name) && rooms.any(is_upstairs) => Storey::Above,
            said => said,
        };
        KnownRoom {
            house,
            kind,
            storey,
            by_kind: false,
        }
    }

    /// A house without a name needs two rooms, or it is only another word for the one.
    fn is_house(&self, house: &MapPlace) -> bool {
        let rooms = self.of.values().filter(|room| room.house == *house);
        !self.areas.contains(house)
            && (self.proven.contains(house)
                || self.by_kind.contains_key(house)
                || rooms.count() > 1)
    }

    /// Whether only the kind of its house says that this is one of its rooms.
    fn is_by_kind(&self, place: &MapPlace, house: &MapPlace) -> bool {
        let Some(by_kind) = self.by_kind.get(house) else {
            return false;
        };
        let is_told = |room: &MapPlace| by_kind.get(room).is_none_or(|is_straight| *is_straight);
        let rooms = self.of.iter().filter(|(_, room)| room.house == *house);
        let is_house =
            self.proven.contains(house) || rooms.filter(|(place, _)| is_told(place)).count() > 1;
        by_kind.contains_key(place) && !(is_house && is_told(place))
    }

    fn room_of(&self, place: &MapPlace) -> Option<KnownRoom> {
        let room = self.of.get(place)?;
        self.is_house(&room.house).then(|| KnownRoom {
            by_kind: self.is_by_kind(place, &room.house),
            ..room.clone()
        })
    }

    fn shows(&self, extra: &Extra) -> bool {
        let house = extra.room.as_ref().map_or(&extra.place, |room| &room.house);
        self.is_house(house)
    }

    fn extras(&self) -> impl Iterator<Item = &Extra> {
        self.extra.iter().filter(|extra| self.shows(extra))
    }

    /// See [`Gazetteer::room_at`].
    fn stood(&self, message: usize) -> Option<&MapPlace> {
        let place = self.stood.get(&message)?;
        let mut extra = self.extras();
        (self.of.contains_key(place) || extra.any(|one| one.place == *place)).then_some(place)
    }

    /// The same place in a story with other ids. As with [`MapQuestion::shared_place`], one
    /// without a piece goes by the words of the story: its id can hold what only the host
    /// ever called it.
    pub fn shared(extra: &Extra, id: impl Fn(&MapPlace) -> Option<MapPlace>) -> Option<MapPlace> {
        let MapPlace::Loose(name) = &extra.place else {
            return None;
        };
        if let Some(room) = &extra.room {
            let key = name.expose().split_once(", ")?.0;
            return room_id(key, &id(&room.house)?);
        }
        let Some(room) = name.expose().strip_suffix(INDOORS) else {
            return Some(MapPlace::loose(&bare(main_part(&extra.name))));
        };
        let room = Uuid::try_parse(room).map_or_else(|_| MapPlace::loose(room), MapPlace::Piece);
        unnamed(&id(&room)?)
    }
}

impl Extra {
    fn shown(&self, id: &MapPlace) -> ShownPlace {
        ShownPlace {
            id: id.clone(),
            name: self.name.clone(),
            known: MapKnown::Visited,
            summary: String::new(),
            sections: Vec::new(),
            last_there: self.last_there.clone(),
        }
    }

    fn known(&self, id: &MapPlace) -> KnownPlace {
        KnownPlace {
            place: id.clone(),
            near: self.near.clone(),
            been: true,
            open: true,
            room: self.room.clone(),
            // One that somebody drew is on a map already.
            part: self.room.is_some() && *id == self.place,
        }
    }
}

impl<'a> Gazetteer<'a> {
    /// In the order in which the reader came to know them, with the houses and rooms that
    /// are only drawn.
    pub(super) fn known(&self) -> Vec<KnownPlace> {
        self.known_since().into_iter().map(|(_, one)| one).collect()
    }

    /// With the position of the message in which the reader first heard of each.
    pub(super) fn known_since(&self) -> Vec<(Option<usize>, KnownPlace)> {
        let mut extra = self.extras();
        let rooms: HashSet<&MapPlace> = extra.iter().map(|(_, id)| *id).collect();
        // Stable, so those of one moment keep their order.
        extra.sort_by_key(|(one, _)| one.before);
        let mut extra = extra.into_iter().peekable();
        let mut known = Vec::with_capacity(self.found.len());
        for (at, found) in self.found.iter().enumerate() {
            while let Some((one, id)) = extra.next_if(|(one, _)| one.before <= at) {
                known.push((one.since, one.known(id)));
            }
            if !rooms.contains(&found.id) {
                known.push((found.since, self.known_of(found)));
            }
        }
        known.extend(extra.map(|(one, id)| (one.since, one.known(id))));
        known
    }

    /// The room that the user drew for this one, if the story went there and has no other
    /// place that is called the same. What only a player says of it leads to none.
    fn drawn_for(&self, extra: &Extra) -> Option<&MapPlace> {
        let own = self.drawn_rooms.by_id.get(&extra.place)?.as_ref()?;
        let house = &extra.room.as_ref()?.house;
        let other = self.position(own).map(|at| &self.found[at]);
        let is_other = other.is_some_and(|found| {
            let room = self.rooms.of.get(own);
            found.known != MapKnown::Own && room.is_none_or(|room| room.house != *house)
        });
        (extra.told && !is_other).then_some(own)
    }

    /// The id under which it is on the maps.
    pub(super) fn id_of<'b>(&'b self, extra: &'b Extra) -> &'b MapPlace {
        self.drawn_for(extra).unwrap_or(&extra.place)
    }

    /// What is only drawn, with these ids.
    pub(super) fn extras(&self) -> Vec<(&Extra, &MapPlace)> {
        let extra = self.rooms.extras().map(|extra| (extra, self.id_of(extra)));
        // The story can go to a room that the user drew by its own name too.
        let is_found = |id: &MapPlace| {
            let found = self.position(id).map(|at| &self.found[at]);
            found.is_some_and(|found| found.known != MapKnown::Own)
        };
        extra.filter(|(_, id)| !is_found(id)).collect()
    }

    /// Rooms that are only drawn: those that the story went to, or those that only a player
    /// has spoken of.
    pub(super) fn rooms(&self, told: bool) -> impl Iterator<Item = &MapPlace> {
        let extra = self.rooms.extra.iter();
        extra
            .filter(move |one| one.told == told)
            .map(|one| &one.place)
    }

    /// The room in which the reader was in this message, if it is not the place itself.
    pub(super) fn room_at(&self, message: usize) -> Option<&MapPlace> {
        let place = self.rooms.stood(message)?;
        let extra = self.rooms.extra.iter().find(|one| one.place == *place);
        Some(extra.map_or(place, |extra| self.id_of(extra)))
    }

    pub(super) fn known_of(&self, found: &Found) -> KnownPlace {
        let open = self.knows_all || Self::is_open(found);
        KnownPlace {
            place: found.id.clone(),
            near: found.near.clone().filter(|near| *near != found.id),
            been: self.knows_all || found.known == MapKnown::Visited,
            open,
            room: self.rooms.room_of(&found.id).filter(|_| open),
            part: false,
        }
    }

    /// Pieces that are rooms, by their names and links, of the one house that they go with.
    pub(super) fn linked_rooms(&mut self) {
        let links = self.links();
        for at in 0..self.found.len() {
            let name = &self.found[at].name;
            let kind = inner(name).filter(|_| !has_rooms(name));
            let others = links.iter().filter_map(|&(one, other)| match at {
                _ if one == at => Some(other),
                _ if other == at => Some(one),
                _ => None,
            });
            let mut houses = others.filter(|&other| has_rooms(&self.found[other].name));
            if let (Some(house), None) = (houses.next(), houses.next()) {
                // The library of the school is one of its rooms, and that of the town is not.
                let fits = fits(name, &self.found[house].name).map(Fits::kind);
                let Some(kind) = kind.or(fits) else { continue };
                let house = self.found[house].id.clone();
                self.rooms.proven.insert(house.clone());
                let room = self.rooms.new_room(house, &self.found[at].name, kind);
                self.rooms.of.insert(self.found[at].id.clone(), room);
            }
        }
    }

    /// The same place in the same words as in the message `before`. Whether the reader knows
    /// that one.
    pub(super) fn stay_in(
        &mut self,
        message: usize,
        before: usize,
        moment: &MapMoment,
        by_player: bool,
    ) -> bool {
        let Some(house) = self.rooms.houses.get(&before).cloned() else {
            return false;
        };
        self.rooms.houses.insert(message, house);
        if let Some(room) = self.rooms.stood.get(&before).cloned() {
            let mut extra = self.rooms.extra.iter_mut();
            if let Some(extra) = extra.find(|extra| extra.place == room) {
                extra.last_there = Some(moment.clone());
                extra.told |= !by_player;
            }
            self.rooms.stood.insert(message, room);
        }
        true
    }

    /// Takes in what a message says of rooms. `here` is the place where it was, and
    /// `before` the message from which its people came, if the reader knows it.
    pub(super) fn go_in(
        &mut self,
        message: usize,
        place: &str,
        here: usize,
        before: Option<usize>,
        moment: &MapMoment,
        by_player: bool,
    ) {
        let id = self.found[here].id.clone();
        let named = self.of_house(place, &id, by_player);
        let (house, room) = match named {
            Some(Some((house, name, kind))) => {
                self.rooms.proven.insert(house.clone());
                let room = self.room_in(&house, &id, &name, kind, moment, by_player);
                (house, room)
            }
            // The words speak of a house, but not plainly enough.
            Some(None) => return,
            None => match inner(place).or_else(|| self.fits_before(place, &id, before)) {
                Some(kind) => {
                    let Some(found) = self.straight_on(place, &id, kind, before, moment, by_player)
                    else {
                        return;
                    };
                    found
                }
                None => (id, None),
            },
        };
        self.rooms.houses.insert(message, house);
        if let Some(room) = room {
            self.rooms.stood.insert(message, room);
        }
    }

    /// Somebody goes to a room of the house where the story is.
    pub(super) fn hear_of_room(&mut self, message: usize, place: &str, to: usize) {
        let found = &self.found[to];
        let house = self.rooms.houses.get(&message).cloned();
        let house = house.filter(|house| *house != found.id && self.is_plain_house(house));
        if let (Some(house), Some(kind), None) = (house, inner(place), found.piece) {
            let room = self.rooms.new_room(house, place, kind);
            self.rooms.of.entry(found.id.clone()).or_insert(room);
        }
    }

    /// The house that these words name, and what they call the room. `Some(None)` if they
    /// name more than one place and no room.
    #[allow(clippy::type_complexity)]
    fn of_house(
        &mut self,
        place: &str,
        here: &MapPlace,
        by_player: bool,
    ) -> Option<Option<(MapPlace, String, RoomKind)>> {
        let is_house = |words: &str| {
            let id = MapPlace::loose(&bare(words));
            let mut pieces = self.found.iter().filter(|found| found.piece.is_some());
            let piece = pieces.find(|found| bare(&found.name) == bare(words));
            let id = piece.map_or(&id, |found| &found.id);
            self.rooms.proven.contains(id)
        };
        match parts(place, is_house)? {
            Parts::Area(area) => {
                if let Some(area) = self.meant(area, "") {
                    self.rooms.areas.insert(area);
                }
                Some(None)
            }
            Parts::Room {
                house,
                room,
                kind,
                inwards,
            } => {
                let (house, room) = (house.to_owned(), room.to_owned());
                let Some(id) = self.meant(&house, "") else {
                    return Some(None);
                };
                // Going inwards, the words lead to the house, unless the room is a piece.
                let is_shut = by_player && self.is_shut(&id);
                let is_other = inwards && id != *here && !self.is_named(here, &room);
                if is_shut || is_other {
                    return Some(None);
                }
                if self.position(&id).is_none() && !self.rooms.has(&id) {
                    if matches!(id, MapPlace::Piece(_)) {
                        return Some(None);
                    }
                    let at = self.position(here).unwrap_or_default();
                    self.rooms.extra.push(Extra {
                        place: id.clone(),
                        name: capital(&house),
                        room: None,
                        near: self.found[at].near.clone().filter(|near| near != here),
                        before: at,
                        since: self.found[at].since,
                        last_there: None,
                        told: false,
                    });
                }
                Some(Some((id, room, kind)))
            }
        }
    }

    /// Whether this place is the room of these words, and not the house that they lie in.
    fn is_named(&self, place: &MapPlace, room: &str) -> bool {
        let found = self.position(place).map(|at| &self.found[at]);
        found.is_some_and(|found| {
            let is_room = found.piece.is_some() && inner(&found.name).is_some();
            bare(&found.name) == bare(room) || (is_room && !has_rooms(&found.name))
        })
    }

    /// Straight from one room to the next: they are in one house.
    fn straight_on(
        &mut self,
        place: &str,
        id: &MapPlace,
        kind: RoomKind,
        before: Option<usize>,
        moment: &MapMoment,
        by_player: bool,
    ) -> Option<(MapPlace, Option<MapPlace>)> {
        let found = self.position(id).map(|at| &self.found[at])?;
        // "The kitchen" is the inn, for whoever is in there.
        let is_house = (is_room(place) || self.is_room_of(place, id))
            && inner(&found.name).is_none()
            && (found.piece.is_none() || has_rooms(&found.name));
        if is_house {
            self.rooms.proven.insert(id.clone());
            let room = self.room_in(id, id, main_part(place), kind, moment, by_player);
            return Some((id.clone(), room));
        }
        let was = before
            .and_then(|before| self.rooms.houses.get(&before))
            .cloned();
        let was = was.filter(|house| self.is_plain_house(house));
        let own = self.rooms.of.get(id).map(|room| room.house.clone());
        let was = match self.house_for(place, id, was.as_ref()) {
            Some(house) if own.is_none() => {
                let is_straight = was.as_ref() == Some(&house);
                let rooms = self.rooms.by_kind.entry(house.clone()).or_default();
                rooms.insert(id.clone(), is_straight);
                Some(house)
            }
            _ => was,
        };
        let house = match (was, own) {
            // In another house, a room of the same name is another one.
            (Some(was), Some(own)) if was != own && self.rooms.proven.contains(&was) => {
                let room = self.room_in(&was, &was, place, kind, moment, by_player);
                return Some((was, room));
            }
            (_, Some(own)) => own,
            (Some(was), None) => was,
            (None, None) => {
                let house = unnamed(id)?;
                let at = self.position(id)?;
                self.rooms.extra.push(Extra {
                    place: house.clone(),
                    name: NO_NAME.to_owned(),
                    room: None,
                    near: self.found[at].near.clone(),
                    before: at,
                    since: self.found[at].since,
                    last_there: None,
                    told: false,
                });
                house
            }
        };
        let room = self.rooms.new_room(house.clone(), place, kind);
        self.rooms.of.entry(id.clone()).or_insert(room);
        Some((house, None))
    }

    /// Such a room as the house has where the story was before: "The library" in a school.
    fn fits_before(&self, place: &str, id: &MapPlace, before: Option<usize>) -> Option<RoomKind> {
        let house = self.rooms.houses.get(&before?)?;
        let found = &self.found[self.position(house)?];
        let own = &self.found[self.position(id)?];
        // A place with a piece is its own, unless the piece is linked with the house.
        let is_free = house != id && own.piece.is_none();
        let fits = fits(place, &found.name).filter(|_| is_free);
        fits.map(Fits::kind)
    }

    /// The house of a room that names none, if that is plain from what the reader knows:
    /// the one where they were, if its name says that it has rooms, or else the only one
    /// they know that has such a room. A sick bay is in the school, also for whoever comes
    /// from the river.
    fn house_for(&self, place: &str, id: &MapPlace, was: Option<&MapPlace>) -> Option<MapPlace> {
        let name_of = |house: &MapPlace| Some(&*self.found[self.position(house)?].name);
        // "Brook Vale School sick bay".
        let words = bare(main_part(place));
        let is_told = |found: &&Found| {
            let rest = words.strip_prefix(&*bare(&found.name));
            found.id != *id && has_rooms(&found.name) && rest.is_some_and(|s| s.starts_with(' '))
        };
        let mut open = self
            .found
            .iter()
            .filter(|found| Self::is_open(found) && !self.is_shut(&found.id));
        if let Some(told) = open.clone().find(is_told) {
            return Some(told.id.clone());
        }
        let was_name = was.and_then(name_of);
        if was_name.is_some_and(|name| fits(place, name).is_some()) {
            return was.cloned();
        }
        let is_own = |found: &&Found| {
            found.id != *id
                && inner(&found.name).is_none()
                && matches!(fits(place, &found.name), Some(Fits::Own(_)))
        };
        if let (Some(only), None) = (open.by_ref().find(is_own), open.find(is_own)) {
            return Some(only.id.clone());
        }
        let is_house = |name: &str| is_building(name) && !is_landmark(name);
        was.filter(|_| was_name.is_some_and(is_house)).cloned()
    }

    /// The house where this message was, if the reader knows it.
    pub(super) fn house_at(&self, message: usize) -> Option<MapPlace> {
        self.rooms.houses.get(&message).cloned()
    }

    /// Whether these words alone name a room that the story has named together with this
    /// house, as in "The Copper Kettle, taproom".
    pub(super) fn is_room_of(&self, place: &str, house: &MapPlace) -> bool {
        let found = self.position(house).map(|at| &self.found[at]);
        let is_house = found.is_some_and(|found| {
            inner(&found.name).is_none() && (found.piece.is_none() || has_rooms(&found.name))
        });
        let room = inner(place).and_then(|_| room_name(main_part(place)));
        let room = room.and_then(|(key, _)| room_id(&key, house));
        is_house && room.is_some_and(|room| self.rooms.has(&room))
    }

    /// Whether going on to a room from here stays in this house.
    fn is_plain_house(&self, house: &MapPlace) -> bool {
        let found = self.position(house).map(|at| &self.found[at]);
        self.rooms.proven.contains(house)
            || self.rooms.has(house)
            || found.is_some_and(|found| has_rooms(&found.name))
    }

    /// The room of this house that these words name. It is a place of its own if the story
    /// is there now, or if the story has been there by another way.
    fn room_in(
        &mut self,
        house: &MapPlace,
        here: &MapPlace,
        words: &str,
        kind: RoomKind,
        moment: &MapMoment,
        by_player: bool,
    ) -> Option<MapPlace> {
        let own = self.rooms.new_room(house.clone(), words, kind);
        // An older place can stand here if only the words behind it say where this is.
        if here != house && self.is_named(here, words) {
            self.rooms.of.insert(here.clone(), own);
            return None;
        }
        let (key, name) = room_name(words)?;
        let pieces = self.pieces.iter().zip(&self.names);
        let piece =
            pieces.filter(|(piece, name)| **name == key && MapPlace::Piece(piece.id) != *house);
        let piece = piece.map(|(piece, _)| (MapPlace::Piece(piece.id), piece.spoiler));
        let pieces: Vec<(MapPlace, bool)> = piece.collect();
        if let Some((piece, is_secret)) = pieces.first() {
            // Which one is meant is not certain, or it may not be told.
            let is_told = !by_player && !is_secret && pieces.len() == 1;
            let room = is_told.then(|| self.rooms.of.entry(piece.clone()).or_insert(own));
            return room
                .filter(|room| room.house == *house)
                .map(|_| piece.clone());
        }
        let mut same = self.found.iter().filter(|found| {
            let room = self.rooms.of.get(&found.id);
            room.is_some_and(|room| room.house == *house) && bare(&found.name) == key
        });
        if let Some(found) = same.next() {
            return Some(found.id.clone());
        }
        let id = room_id(&key, house)?;
        let extra = self.rooms.extra.iter().position(|one| one.place == id);
        let at = extra.unwrap_or_else(|| {
            self.rooms.extra.push(Extra {
                place: id.clone(),
                name,
                room: Some(own),
                near: Some(house.clone()),
                before: self.found.len(),
                since: self.reading,
                last_there: None,
                told: false,
            });
            self.rooms.extra.len() - 1
        });
        let extra = &mut self.rooms.extra[at];
        extra.last_there = Some(moment.clone());
        extra.told |= !by_player;
        Some(id)
    }

    /// What another reader knows of rooms, after all that this one does. What was there
    /// `before` stays where it was.
    pub(super) fn add_rooms(&mut self, other: &Rooms, before: &HashSet<MapPlace>) {
        for extra in &other.extra {
            if !self.rooms.has(&extra.place) && self.position(&extra.place).is_none() {
                self.rooms.extra.push(Extra {
                    before: usize::MAX,
                    last_there: None,
                    ..extra.clone()
                });
            }
        }
        for (place, room) in &other.of {
            if !before.contains(place) {
                let own = self.rooms.of.entry(place.clone());
                own.or_insert_with(|| room.clone());
            }
        }
        self.rooms.proven.extend(other.proven.iter().cloned());
        for (house, rooms) in &other.by_kind {
            let new = rooms.iter().filter(|(place, _)| !before.contains(place));
            let new: HashMap<MapPlace, bool> = new
                .map(|(place, straight)| (place.clone(), *straight))
                .collect();
            if !new.is_empty() {
                let own = self.rooms.by_kind.entry(house.clone()).or_default();
                own.extend(new);
            }
        }
        self.rooms.areas.extend(other.areas.iter().cloned());
    }

    /// What shows only on the drawing.
    pub(super) fn drawn(&self, atlas: &Atlas) -> Vec<ShownPlace> {
        let extra = self.extras().into_iter();
        let extra = extra.filter(|(_, id)| atlas.stands(id).is_some());
        extra.map(|(extra, id)| extra.shown(id)).collect()
    }
}
