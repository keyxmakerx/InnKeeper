//! Where places lie and how long a walk between them takes.
//!
//! Everything here is worked out from the places that one persona knows. A place
//! that they do not know is never given, so it cannot leave a gap, bend a way or
//! move anything that they see. The same goes for a map of which they know
//! nothing: no sign of it stays, not even on the place that it is a map of.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};

use inn_protocol::{
    MAP_LIMITS, MapCalled, MapDistance, MapFloor, MapGround, MapLook, MapMarker, MapMask,
    MapOwnThing, MapPlace, MapPoint, MapShape, MapSown, MapSpot, MapStairs, MapTheme, MapThing,
    MapThingKind, MapWithin, Private, StoryMap, first_map,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::house::{InHouses, houses};
use super::paint::{self, beside, squared};
use super::room::{Area, built, is_inside, shared_wall};
use super::words::{RoomKind, Storey};
use crate::private_debug;
use crate::random::Random;

/// A place that the persona knows.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct KnownPlace {
    pub place: MapPlace,
    /// Where they came from when they first heard of it, or a place that it is
    /// linked with. It must have been known before, and must not change later, or
    /// the place would jump to another spot.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub near: Option<MapPlace>,
    /// They were there, and did not only hear of it.
    pub been: bool,
    /// More of it may show than its name and its spot. Not so for a spoiler that
    /// they have only heard of.
    #[serde(default)]
    pub open: bool,
    /// It is drawn as a room of this house, unless the user put it somewhere.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub room: Option<KnownRoom>,
    /// The story named it only behind its house, so it shows as a room or not at all.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub part: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct KnownRoom {
    pub house: MapPlace,
    pub kind: RoomKind,
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub storey: Storey,
    /// Only what the app knows of such houses says that it is one of its rooms. The spot
    /// that it would have outdoors stays free, or the places around it would move.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<_>", optional)]
    pub by_kind: bool,
}

/// All maps of a story, as far as one persona knows them.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Atlas {
    /// The one that the story began with comes first, if anything on it is known.
    pub maps: Vec<Ground>,
    /// Those of the user's own kinds of things that show on one of them.
    pub own: Vec<MapOwnThing>,
    /// How the user writes the places that have no piece.
    pub called: Vec<MapCalled>,
    /// Every place that it was drawn for, also one that was taken off, and whether
    /// the persona was there. Only for whoever changes the maps.
    #[serde(skip)]
    pub(super) known: HashMap<MapPlace, bool>,
    /// The maps of houses as they were laid out, with their rooms. A change of one of them
    /// begins with this.
    #[serde(skip)]
    pub(super) houses: Vec<StoryMap>,
}

/// What may be drawn of one map.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Ground {
    pub map: Uuid,
    /// Empty for the first map until it is stored, and for one that lies in a
    /// place that the persona does not know.
    pub name: String,
    /// The place that it is a map of. None if it lies in nothing.
    pub inside: Option<MapPlace>,
    /// It lies in a place, but the persona does not know which.
    pub somewhere: bool,
    /// Nobody has changed it yet: it shows the rooms of a house that the story named. It
    /// only says how they are drawn, and decides nothing of who is where.
    pub laid_out: bool,
    pub distance: MapDistance,
    pub look: MapLook,
    pub theme: MapTheme,
    /// Those on which the persona knows something, from the lowest up. Their
    /// pictures only once the persona was on this map.
    pub floors: Vec<MapFloor>,
    pub stairs: Vec<MapStairs>,
    /// In the order in which the persona came to know the places.
    pub spots: Vec<MapSpot>,
    /// Places inside one that has a spot here.
    pub within: Vec<MapWithin>,
    pub ways: Vec<GroundWay>,
    /// The first lies lowest.
    pub shapes: Vec<GroundShape>,
    pub things: Vec<MapThing>,
    /// Without the things that lie under something that is shown.
    pub sown: Vec<MapSown>,
    /// The user's own. Nothing of them may get to an AI.
    pub markers: Vec<MapMarker>,
    /// More would be on it than can be drawn: something painted is only a box, or a
    /// door between two rooms is missing. Nothing stored is lost.
    pub cut: bool,
}

/// A [`MapShape`] that is ready to be drawn.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct GroundShape {
    pub id: Uuid,
    pub ground: Option<MapGround>,
    /// The line if it is one. Otherwise outlines, and some of them can be holes: what
    /// lies inside an even number of them is not covered.
    pub edges: Vec<Vec<MapPoint>>,
    pub line: bool,
    pub width: u16,
    pub height: i8,
    pub name: String,
    pub form: String,
    pub colour: String,
    pub theme: String,
    pub floor: Uuid,
    pub belongs: Option<MapPlace>,
}

/// Between two places on the same floor.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct GroundWay {
    pub from: MapPlace,
    pub to: MapPlace,
    pub floor: Uuid,
    /// From the one place to the other, with both ends.
    pub points: Vec<MapPoint>,
}

/// A spot on some map.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Standing {
    pub map: Uuid,
    pub floor: Uuid,
    pub at: MapPoint,
}

/// How somebody gets from one place to another, floor by floor and map by map.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Route {
    pub legs: Vec<Leg>,
    /// How many messages all of it takes, at least 1.
    pub messages: u32,
}

/// The part of a walk that shows on one floor.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Leg {
    pub map: Uuid,
    pub floor: Uuid,
    /// With both ends. Only one if they wait there, because no way or stairs lead
    /// on.
    pub points: Vec<MapPoint>,
    pub messages: u32,
}

private_debug!(
    KnownPlace,
    KnownRoom,
    Atlas,
    Ground,
    GroundShape,
    GroundWay,
    Route,
    Leg
);

/// Places keep this far from the border, so that their names fit.
const MARGIN: i64 = 350;
/// More room than this between two places is not better.
const ROOM: i64 = 700;
/// How the id of a house without a name ends, behind that of its first room.
pub(super) const INDOORS: &str = ", indoors";
/// Spots to choose from for each place.
const TRIES: usize = 48;

/// `places` in the order in which the persona came to know them, so that a new
/// one never moves the others. `ways` are those that the story itself shows.
/// `maps` are all that are stored below the story, in any order.
pub fn draw(
    story: Uuid,
    seed: u32,
    maps: &[StoryMap],
    places: &[KnownPlace],
    ways: &[[MapPlace; 2]],
) -> Atlas {
    drawn(story, seed, maps, places, ways, false)
}

/// The same for whoever changes the maps, who must see what they just did: a new
/// floor or a new map with nothing on it yet, and ground where the persona never
/// was. Nothing that belongs to an unknown place shows here either. A floor on which
/// there is only such a thing is left out, because its name could tell of it.
pub fn draw_to_change(
    story: Uuid,
    seed: u32,
    maps: &[StoryMap],
    places: &[KnownPlace],
    ways: &[[MapPlace; 2]],
) -> Atlas {
    drawn(story, seed, maps, places, ways, true)
}

/// Somebody gave it a spot, perhaps outside of its house.
fn is_placed(all: &BTreeMap<Uuid, &StoryMap>, place: &MapPlace) -> bool {
    let mut spots = all.values().flat_map(|map| &map.spots);
    spots.any(|spot| spot.place == *place)
}

fn drawn(
    story: Uuid,
    seed: u32,
    maps: &[StoryMap],
    places: &[KnownPlace],
    ways: &[[MapPlace; 2]],
    changing: bool,
) -> Atlas {
    let first = first_map(story);
    let mut all: BTreeMap<Uuid, &StoryMap> = maps.iter().map(|map| (map.id, map)).collect();
    let unstored = StoryMap::new(first, String::new().into());
    all.entry(first).or_insert(&unstored);

    let off: HashSet<&MapPlace> = all.values().flat_map(|map| &map.left_off).collect();
    let mut seen = HashSet::new();
    let known: Vec<&KnownPlace> = places
        .iter()
        .filter(|one| !off.contains(&one.place) && seen.insert(&one.place))
        .collect();
    let knows: HashSet<&MapPlace> = known.iter().map(|one| &one.place).collect();
    let open: HashSet<&MapPlace> = known
        .iter()
        .filter(|one| one.open)
        .map(|one| &one.place)
        .collect();
    let hidden = |place: &MapPlace| !open.contains(place);
    let mended: BTreeMap<Uuid, StoryMap> = all
        .iter()
        .filter_map(|(id, map)| Some((*id, map.opened(hidden)?)))
        .collect();
    all.extend(mended.iter().map(|(id, map)| (*id, map)));
    let (houses, in_houses) = houses(first, &all, &known, &open);
    all.extend(houses.iter().map(|map| (map.id, map)));
    let known: Vec<&KnownPlace> = known
        .into_iter()
        .filter(|one| {
            !one.part || in_houses.contains_key(&one.place) || is_placed(&all, &one.place)
        })
        .collect();
    let mut sheet = Sheet::new(first, &all, &knows, &open);
    sheet.in_houses = in_houses;
    for one in &known {
        sheet.add(seed, one);
    }

    let mut inside: HashMap<Uuid, Option<&MapPlace>> = HashMap::new();
    for (id, map) in &all {
        let place = map.inside.as_ref();
        inside.insert(*id, place.filter(|place| open.contains(place)));
    }
    for id in all.keys() {
        if sheet.circles(*id, &inside) {
            inside.insert(*id, None);
        }
    }
    // Whoever is in the common room is in the inn, and so in the town.
    let mut been = HashSet::from([first]);
    let mut shown = HashSet::new();
    for one in &known {
        let mut next = sheet.stands(&one.place);
        while let Some(Standing { map, .. }) = next {
            shown.insert(map);
            if one.been {
                been.insert(map);
            }
            next = inside[&map].and_then(|place| sheet.stands(place));
        }
    }
    // Whoever was in the inn has seen what stands in it, though nobody named a room. What
    // belongs to a hidden place stays hidden.
    let visited: HashSet<&MapPlace> = known
        .iter()
        .filter(|one| one.been && one.open)
        .map(|one| &one.place)
        .collect();
    for (id, map) in &all {
        if inside[id].is_some_and(|place| visited.contains(place)) {
            been.insert(*id);
            if map.floors.len() < 2 && has_open_things(map) {
                shown.insert(*id);
            }
        }
    }

    if changing {
        // Unstored too: there is always one to begin on.
        shown.extend(all.values().filter_map(|map| {
            let shows = match &map.inside {
                Some(place) => !hidden(place),
                None => map.id == first || map.floors_with(hidden).is_empty(),
            };
            shows.then_some(map.id)
        }));
    } else {
        // It has no secret behind it, and a drawing that vanishes is no fun.
        let first = &all[&first];
        let drew = !first.shapes.is_empty() || !first.things.is_empty() || !first.sown.is_empty();
        if first.floors.len() < 2 && drew {
            shown.insert(first.id);
        }
    }
    let mut shown: Vec<Uuid> = shown.into_iter().collect();
    shown.sort_by_key(|id| (*id != first, *id));
    let mut left = Left::all();
    let maps: Vec<Ground> = shown
        .into_iter()
        .map(|id| {
            let map = all[&id];
            let been = been.contains(&id);
            let shows = |belongs: &Option<MapPlace>| match belongs {
                Some(place) => open.contains(place),
                None => been || changing,
            };
            let mut floors = map.floors_with(|place| open.contains(place));
            let secret = map.secret_floors(hidden);
            let spots = sheet.spots_on(id, &known);
            floors.extend(spots.iter().map(|spot| spot.floor));
            if map.floors.len() < 2 {
                floors.insert(map.floor(Uuid::nil()));
            } else if changing {
                let all = map.floors.iter().map(|floor| floor.id);
                floors.extend(all.filter(|floor| !secret.contains(floor)));
            }
            let has = |floor| floors.contains(&map.floor(floor));
            let inner = map.inside.as_ref();
            let somewhere = inner.is_some_and(hidden);
            let own_name = || map.name.expose().clone();
            let mut ground = Ground {
                map: id,
                name: if somewhere { String::new() } else { own_name() },
                inside: inside[&id].cloned(),
                somewhere,
                laid_out: id != first && maps.iter().all(|map| map.id != id),
                distance: map.distance,
                look: map.look,
                theme: map.theme.clone(),
                floors: known_floors(map, &floors, &secret, been),
                stairs: known_stairs(map, &floors, shows),
                within: sheet.within_on(id, &known),
                ways: sheet.joined(map, ways, hidden),
                spots,
                shapes: map
                    .shapes
                    .iter()
                    .filter(|one| shows(&one.belongs) && has(one.floor))
                    .map(|one| ready(one, map.floor(one.floor), &mut left))
                    .collect(),
                sown: map
                    .sown
                    .iter()
                    .filter(|one| shows(&one.belongs) && has(one.floor))
                    .map(|one| MapSown {
                        floor: map.floor(one.floor),
                        ..one.clone()
                    })
                    .collect(),
                things: known_things(map, &shows, &has, &mut left),
                markers: map
                    .markers
                    .iter()
                    .filter(|one| shows(&one.belongs) && has(one.floor))
                    .map(|one| MapMarker {
                        floor: map.floor(one.floor),
                        ..one.clone()
                    })
                    .collect(),
                cut: false,
            };
            ground.cut = std::mem::take(&mut left.cut);
            ground.clear_the_way();
            ground
        })
        .filter(|ground: &Ground| changing || !ground.is_blank())
        .collect();
    let used: HashSet<Uuid> = maps
        .iter()
        .flat_map(|map| {
            let things = map.things.iter().filter_map(|thing| match thing.thing {
                MapThingKind::Own(id) => Some(id),
                _ => None,
            });
            let sown = map.sown.iter().flat_map(|sown| &sown.mix);
            let sown = sown.filter_map(|mix| match mix.thing {
                MapThingKind::Own(id) => Some(id),
                _ => None,
            });
            let things = things.chain(sown);
            things.chain(map.markers.iter().filter_map(|marker| marker.own))
        })
        .collect();
    let own = all[&first].own.iter();
    let called = all[&first].called.iter();
    Atlas {
        own: own.filter(|own| used.contains(&own.id)).cloned().collect(),
        called: called.filter(|one| !hidden(&one.place)).cloned().collect(),
        maps,
        known: places
            .iter()
            .map(|one| (one.place.clone(), one.been))
            .collect(),
        houses,
    }
}

/// What may still be worked out for this drawing, over all of its maps. Only what is
/// shown counts, so that nothing missing tells of something hidden.
struct Left {
    walls: usize,
    corners: usize,
    /// Something was too much since this was last asked.
    cut: bool,
}

impl Left {
    const fn all() -> Self {
        Self {
            walls: MAP_LIMITS.shared_walls as usize,
            corners: MAP_LIMITS.corners as usize,
            cut: false,
        }
    }

    /// The outlines of a mask. From the one on that is too much, only a box.
    fn edges(&mut self, mask: &MapMask) -> Vec<Vec<MapPoint>> {
        let sides = paint::sides(mask);
        if sides <= self.corners {
            let edges = paint::edges(mask);
            let corners = edges.iter().map(Vec::len).sum::<usize>().max(sides);
            if corners <= self.corners {
                self.corners -= corners;
                return edges;
            }
        }
        (self.corners, self.cut) = (0, true);
        vec![Area::of_mask(mask).corners().to_vec()]
    }
}

fn ready(shape: &MapShape, floor: Uuid, left: &mut Left) -> GroundShape {
    let text = |text: &Private<String>| text.expose().clone();
    GroundShape {
        id: shape.id,
        ground: shape.ground,
        edges: match &shape.mask {
            Some(mask) => left.edges(mask),
            None => vec![shape.points.clone()],
        },
        line: shape.line,
        width: shape.width,
        height: shape.height,
        name: text(&shape.name),
        form: text(&shape.form),
        colour: text(&shape.colour),
        theme: text(&shape.theme),
        floor,
        belongs: shape.belongs.clone(),
    }
}

/// Whether something is on it that belongs to no place.
fn has_open_things(map: &StoryMap) -> bool {
    map.shapes.iter().any(|one| one.belongs.is_none())
        || map.things.iter().any(|one| one.belongs.is_none())
        || map.sown.iter().any(|one| one.belongs.is_none())
        || map.floors.iter().any(|one| one.picture.is_some())
}

fn known_floors(
    map: &StoryMap,
    known: &HashSet<Uuid>,
    secret: &HashSet<Uuid>,
    been: bool,
) -> Vec<MapFloor> {
    if map.floors.is_empty() {
        return vec![MapFloor::default()];
    }
    let floors = map.floors.iter().filter(|floor| known.contains(&floor.id));
    floors
        .map(|floor| MapFloor {
            id: floor.id,
            // The only floor shows also if everything on it is hidden.
            name: if secret.contains(&floor.id) {
                Private::default()
            } else {
                floor.name.clone()
            },
            picture: floor.picture.filter(|_| been),
        })
        .collect()
}

/// How close to a wall a door still belongs to it.
const WALL: i64 = 50;

/// Whether this spot is on the line around a piece of ground, or on the line that it
/// is.
fn on_the_edge(shape: &MapShape, at: MapPoint) -> bool {
    let corners = shape.points.iter();
    let next = shape.points.iter().cycle().skip(1);
    let sides = corners
        .zip(next)
        .take(shape.points.len() - usize::from(shape.line));
    sides
        .into_iter()
        .any(|(one, other)| beside(*one, *other, at) < WALL * WALL)
}

/// The id of the door that comes by itself between two rooms.
pub(super) fn door_between(one: Uuid, other: Uuid) -> Uuid {
    Uuid::from_u128(one.as_u128() ^ other.as_u128())
}

/// A room of a house, or an open part of it such as a deck or a balcony.
fn is_part_of_house(map: &StoryMap, shape: &MapShape) -> bool {
    match shape.ground {
        Some(MapGround::Room) => true,
        Some(MapGround::Paved | MapGround::Open | MapGround::Growth) => {
            map.inside.is_some() && shape.belongs.is_some() && !shape.line && shape.mask.is_none()
        }
        _ => false,
    }
}

/// Rooms that touch have a door between them, unless the user took it away or put
/// another one there. So does a room beside an open part of its house. A door in the wall of a room that the persona does not know
/// would tell that there is one, so it is left out, whatever it belongs to.
fn known_things(
    map: &StoryMap,
    shows: &impl Fn(&Option<MapPlace>) -> bool,
    has: &impl Fn(Uuid) -> bool,
    left: &mut Left,
) -> Vec<MapThing> {
    let on = |one: Uuid, other: Uuid| map.floor(one) == map.floor(other);
    let rooms = map
        .shapes
        .iter()
        .filter(|shape| is_part_of_house(map, shape));
    let secret: Vec<&MapShape> = rooms.clone().filter(|room| !shows(&room.belongs)).collect();
    let tells = |thing: &MapThing| {
        let mut secret = secret.iter().filter(|room| on(room.floor, thing.floor));
        thing.thing == MapThingKind::Door && secret.any(|room| on_the_edge(room, thing.at))
    };
    let mut things: Vec<MapThing> = map
        .things
        .iter()
        .filter(|one| shows(&one.belongs) && has(one.floor) && !tells(one))
        .map(|one| MapThing {
            floor: map.floor(one.floor),
            ..one.clone()
        })
        .collect();

    let shown: Vec<(&MapShape, Area)> = rooms
        .filter(|room| shows(&room.belongs) && has(room.floor) && !room.line)
        .map(|room| (room, Area::of(&room.points)))
        .collect();
    let mut doors = Vec::new();
    'rooms: for (at, (one, area)) in shown.iter().enumerate() {
        for (other, beside) in &shown[at + 1..] {
            if one.ground != Some(MapGround::Room) && other.ground != Some(MapGround::Room) {
                continue;
            }
            let Some(at) = shared_wall(*area, *beside).filter(|_| on(one.floor, other.floor))
            else {
                continue;
            };
            if left.walls == 0 {
                left.cut = true;
                break 'rooms;
            }
            left.walls -= 1;
            let both = one.belongs.as_ref().zip(other.belongs.as_ref());
            let gone = both.is_some_and(|(one, other)| {
                map.ways.iter().any(|way| {
                    way.gone && [(one, other), (other, one)].contains(&(&way.from, &way.to))
                })
            });
            let own = things.iter().any(|thing| {
                thing.thing == MapThingKind::Door
                    && on(thing.floor, one.floor)
                    && on_the_edge(one, thing.at)
                    && on_the_edge(other, thing.at)
            });
            if !gone && !own {
                doors.push(MapThing {
                    id: door_between(one.id, other.id),
                    thing: MapThingKind::Door,
                    form: Private::default(),
                    colour: Private::default(),
                    at,
                    size: 100,
                    tall: 100,
                    turn: 0,
                    floor: map.floor(one.floor),
                    belongs: None,
                });
            }
        }
    }
    things.append(&mut doors);
    things
}

/// Stairs to a floor that the persona does not know lead nowhere that they know.
fn known_stairs(
    map: &StoryMap,
    known: &HashSet<Uuid>,
    shows: impl Fn(&Option<MapPlace>) -> bool,
) -> Vec<MapStairs> {
    let stairs = map.stairs.iter().filter(|stairs| shows(&stairs.belongs));
    stairs
        .map(|stairs| MapStairs {
            floors: map
                .floors
                .iter()
                .map(|floor| floor.id)
                .filter(|floor| known.contains(floor) && stairs.floors.contains(floor))
                .collect(),
            ..stairs.clone()
        })
        .filter(|stairs| stairs.floors.len() > 1)
        .collect()
}

/// Where everything lies, while it is worked out.
struct Sheet<'a> {
    first: Uuid,
    /// The floor of the first map on which a new place lands.
    lowest: Uuid,
    spots: HashMap<&'a MapPlace, Standing>,
    /// Which place a place lies in, for those without a spot of their own.
    within: HashMap<&'a MapPlace, &'a MapPlace>,
    /// The rooms that were laid out by themselves.
    in_houses: InHouses<'a>,
    /// Spots that stay free: see [`KnownRoom::by_kind`].
    free: HashMap<&'a MapPlace, Standing>,
}

impl<'a> Sheet<'a> {
    /// What the user settled. Of two maps with the same place, the first counts.
    /// Of a place that is not `open`, only where it is.
    fn new(
        first: Uuid,
        all: &BTreeMap<Uuid, &'a StoryMap>,
        knows: &HashSet<&MapPlace>,
        open: &HashSet<&MapPlace>,
    ) -> Self {
        let hidden = |place: &MapPlace| !open.contains(place);
        let mut sheet = Self {
            first,
            lowest: all[&first]
                .landing(hidden)
                .unwrap_or_else(|| all[&first].floor(Uuid::nil())),
            spots: HashMap::new(),
            within: HashMap::new(),
            in_houses: InHouses::new(),
            free: HashMap::new(),
        };
        for (id, map) in all {
            let secret = map.secret_floors(hidden);
            for spot in map.spots.iter().filter(|spot| knows.contains(&spot.place)) {
                let floor = map.floor(spot.floor);
                // A floor that nothing else tells of stays unknown.
                let other = secret.contains(&floor).then(|| map.landing(hidden));
                sheet.spots.entry(&spot.place).or_insert(Standing {
                    map: *id,
                    floor: other.flatten().unwrap_or(floor),
                    at: spot.at,
                });
            }
        }
        for one in all.values().flat_map(|map| &map.within) {
            let both = knows.contains(&one.place) && open.contains(&one.inside);
            if both && !sheet.spots.contains_key(&one.place) {
                sheet.within.entry(&one.place).or_insert(&one.inside);
            }
        }
        // Places that lie in each other lie in nothing.
        let circles = |place: &&'a MapPlace| {
            let mut at = *place;
            (0..=sheet.within.len()).any(|_| match sheet.within.get(at) {
                Some(next) => {
                    at = next;
                    at == *place
                }
                None => false,
            })
        };
        let lost: Vec<&MapPlace> = sheet.within.keys().copied().filter(circles).collect();
        for place in lost {
            sheet.within.remove(place);
        }
        sheet
    }

    /// Finds a spot for a place that has none yet.
    fn add(&mut self, seed: u32, known: &'a KnownPlace) {
        // The house gets the spot, for all its rooms.
        let place = self.house(&known.place);
        let is_free = known.room.as_ref().is_some_and(|room| room.by_kind)
            && self.in_houses.contains_key(place);
        if self.spots.contains_key(place) && !is_free {
            return;
        }
        // What the story names after a room lies near its house.
        let near = known.near.as_ref();
        let near = near.and_then(|near| match self.free.get(near) {
            Some(free) => Some(*free),
            None => self.stands(self.outside(near)),
        });
        let (map, floor) = near.map_or((self.first, self.lowest), |near| (near.map, near.floor));
        let on_map = self.spots.values().filter(|spot| spot.map == map);
        if on_map.clone().count() >= MAP_LIMITS.places as usize {
            return;
        }
        let taken = on_map
            .chain(self.free.values().filter(|spot| spot.map == map))
            .filter(|spot| spot.floor == floor)
            .map(|spot| spot.at);
        // A house around two rooms stands where the first of them stood.
        let text = String::from(place.clone());
        let text = text.strip_suffix(INDOORS).unwrap_or(&text);
        let random = Random::from_text(seed, text);
        let at = best_spot(random, near.map(|near| near.at), taken);
        let spot = Standing { map, floor, at };
        if is_free {
            self.free.insert(place, spot);
        } else {
            self.spots.insert(place, spot);
        }
    }

    /// The map and the spot at which somebody shows who is at this place. For a
    /// room, that is the house.
    fn stands(&self, place: &MapPlace) -> Option<Standing> {
        self.spots.get(self.house(place)).copied()
    }

    /// Whether going out of this map leads back into it.
    fn circles(&self, id: Uuid, inside: &HashMap<Uuid, Option<&MapPlace>>) -> bool {
        let mut at = id;
        (0..=inside.len()).any(|_| {
            let out = inside[&at].and_then(|place| self.stands(place));
            out.is_some_and(|out| {
                at = out.map;
                at == id
            })
        })
    }

    fn spots_on(&self, id: Uuid, known: &[&KnownPlace]) -> Vec<MapSpot> {
        let on = |place: &MapPlace| {
            let Standing { map, floor, at } = *self.spots.get(place)?;
            let place = place.clone();
            (map == id).then_some(MapSpot { place, at, floor })
        };
        known.iter().filter_map(|one| on(&one.place)).collect()
    }

    fn within_on(&self, id: Uuid, known: &[&KnownPlace]) -> Vec<MapWithin> {
        let on = |place: &MapPlace| {
            let inside = (*self.within.get(place)?).clone();
            let place = place.clone();
            (self.stands(&inside)?.map == id).then_some(MapWithin { place, inside })
        };
        known.iter().filter_map(|one| on(&one.place)).collect()
    }

    /// The user's ways first. One that they took away stays away.
    fn joined(
        &self,
        map: &StoryMap,
        ways: &[[MapPlace; 2]],
        hidden: impl Fn(&MapPlace) -> bool,
    ) -> Vec<GroundWay> {
        // From a room, the way leads out of the house.
        let mut done = HashSet::new();
        let own = map
            .ways
            .iter()
            .map(|way| (&way.from, &way.to, way.bends.as_slice(), way.gone));
        let found = ways
            .iter()
            .map(|[from, to]| (self.outside(from), self.outside(to)))
            .map(|(from, to)| (self.house(from), self.house(to), [].as_slice(), false));
        own.chain(found)
            .filter(|(from, to, ..)| {
                from != to && !done.contains(&(*to, *from)) && done.insert((*from, *to))
            })
            .filter(|(from, to, _, gone)| !gone && !hidden(from) && !hidden(to))
            .filter_map(|(from, to, bends, _)| {
                let (start, end) = (self.spots.get(from)?, self.spots.get(to)?);
                let together = start.map == map.id && end.map == map.id && start.floor == end.floor;
                together.then(|| GroundWay {
                    from: from.clone(),
                    to: to.clone(),
                    floor: start.floor,
                    points: [&[start.at], bends, &[end.at]].concat(),
                })
            })
            .collect()
    }

    /// The house of a room that was laid out by itself. There are doors in it, and no ways.
    fn outside<'b>(&'b self, place: &'b MapPlace) -> &'b MapPlace {
        self.in_houses.get(place).copied().unwrap_or(place)
    }

    fn house<'b>(&self, place: &'b MapPlace) -> &'b MapPlace
    where
        'a: 'b,
    {
        let mut place = place;
        while let Some(outer) = self.within.get(place) {
            place = outer;
        }
        place
    }
}

/// Of a few random spots, the one with the most room around it. If several have
/// enough, the one closest to where it should be.
fn best_spot(
    mut random: Random,
    near: Option<MapPoint>,
    taken: impl Iterator<Item = MapPoint> + Clone,
) -> MapPoint {
    let far = i64::from(MAP_LIMITS.far);
    let middle = MapPoint((far / 2) as u16, (far / 2) as u16);
    let aim = near.unwrap_or(middle);
    // Next to the place it belongs to, if there is one, and otherwise anywhere.
    let reach = if near.is_some() { 2 * ROOM } else { far };
    let mut pick = |around: u16| {
        let around = i64::from(around).clamp(MARGIN, far - MARGIN);
        let least = (around - reach).max(MARGIN);
        let most = (around + reach).min(far - MARGIN);
        (least + random.below((most - least + 1) as usize) as i64) as u16
    };
    (0..TRIES)
        .map(|_| MapPoint(pick(aim.0), pick(aim.1)))
        .max_by_key(|spot| {
            let room = taken.clone().map(|other| squared(*spot, other)).min();
            let room = room.map_or(ROOM * ROOM, |room| room.min(ROOM * ROOM));
            (room, Reverse(squared(*spot, aim)))
        })
        .unwrap_or(middle)
}

fn length(points: &[MapPoint]) -> i64 {
    let steps = points.windows(2);
    steps.map(|two| squared(two[0], two[1]).isqrt()).sum()
}

/// How many messages somebody walks for this length.
fn takes(distance: MapDistance, length: i64) -> u32 {
    let messages = match distance {
        MapDistance::Near => 1,
        MapDistance::SomeWay => (1 + length / 1_000).min(4),
        MapDistance::Far => (3 + length / 500).min(10),
    };
    messages as u32
}

impl Atlas {
    /// The map on which this place lies and the spot at which somebody shows who is
    /// there. For a place inside another one, that is the outer one's.
    pub fn stands(&self, place: &MapPlace) -> Option<(&Ground, Standing)> {
        self.maps.iter().find_map(|map| {
            let mut place = place;
            while let Some(one) = map.within.iter().find(|one| one.place == *place) {
                place = &one.inside;
            }
            let spot = map.spots.iter().find(|spot| spot.place == *place)?;
            let (map_id, floor, at) = (map.map, spot.floor, spot.at);
            let standing = Standing {
                map: map_id,
                floor,
                at,
            };
            Some((map, standing))
        })
    }

    /// Where this place is, then where the map is on which that is, and so on
    /// outwards.
    fn outwards(&self, place: &MapPlace) -> Vec<(&Ground, Standing)> {
        let next = |(map, _): &(&Ground, Standing)| self.stands(map.inside.as_ref()?);
        std::iter::successors(self.stands(place), next).collect()
    }

    /// Out of one map and into another, as far as needed. None if one of the two is
    /// on no map, or if both are at the same spot.
    pub fn route(&self, from: &MapPlace, to: &MapPlace) -> Option<Route> {
        let (up, down) = (self.outwards(from), self.outwards(to));
        if up.first()?.1 == down.first()?.1 {
            return None;
        }
        let meet = up.iter().enumerate().find_map(|(n, (_, here))| {
            let there = down.iter().position(|(_, there)| there.map == here.map)?;
            Some((n, there))
        });
        let (out, into) = meet.unwrap_or((up.len(), down.len()));
        let mut legs: Vec<Leg> = Vec::new();
        for (map, here) in &up[..out] {
            legs.extend(map.walk(*here, map.way_out(*here)));
        }
        match meet {
            Some((n, m)) if up[n].1 != down[m].1 => legs.extend(up[n].0.walk(up[n].1, down[m].1)),
            Some(_) => {}
            // They are gone for a moment.
            None => {
                let last = legs.last()?;
                legs.push(Leg {
                    points: last.points.last().copied().into_iter().collect(),
                    messages: 1,
                    ..last.clone()
                });
            }
        }
        for (map, here) in down[..into].iter().rev() {
            legs.extend(map.walk(map.way_out(*here), *here));
        }
        let messages = legs.iter().map(|leg| leg.messages).sum();
        Some(Route { legs, messages })
    }
}

impl Ground {
    fn is_blank(&self) -> bool {
        let things = self.things.is_empty() && self.sown.is_empty() && self.markers.is_empty();
        self.spots.is_empty() && self.shapes.is_empty() && things
    }

    /// Takes away the laid things that stand where something is that is shown, so
    /// that no tree grows out of a roof.
    fn clear_the_way(&mut self) {
        /// To each side of a place, above it, and below it, where its name stands.
        const PLACE: (i64, i64, i64) = (200, 110, 240);
        const WAY: i64 = 60;
        let built: Vec<&GroundShape> = self
            .shapes
            .iter()
            .filter(|shape| built(shape.ground))
            .collect();
        let near = |line: &[MapPoint], at, far: i64| {
            let mut parts = line.windows(2);
            parts.any(|part| beside(part[0], part[1], at) < far * far)
        };
        let is_in = |shape: &GroundShape, at| {
            if shape.line {
                return near(&shape.edges[0], at, WALL.max(i64::from(shape.width) / 2));
            }
            shape.edges.iter().any(|edge| is_inside(edge, at))
        };
        for sown in &mut self.sown {
            // What lies in one room as a whole was laid in there.
            let around = |shape: &&&GroundShape| {
                let room = shape.ground == Some(MapGround::Room) && shape.floor == sown.floor;
                room && sown.laid.iter().all(|one| is_in(shape, one.at()))
            };
            let inside = built.iter().find(around).map(|room| room.id);
            let walls = built
                .iter()
                .filter(|shape| shape.floor == sown.floor && Some(shape.id) != inside);
            let spots = self.spots.iter().filter(|spot| spot.floor == sown.floor);
            let ways = self.ways.iter().filter(|way| way.floor == sown.floor);
            sown.laid.retain(|one| {
                let at = one.at();
                let under = |spot: &MapSpot| {
                    let aside = i64::from(at.0) - i64::from(spot.at.0);
                    let below = i64::from(at.1) - i64::from(spot.at.1);
                    aside.abs() < PLACE.0 && below > -PLACE.1 && below < PLACE.2
                };
                !spots.clone().any(under)
                    && !ways.clone().any(|way| near(&way.points, at, WAY))
                    && !walls.clone().any(|shape| is_in(shape, at))
            });
        }
        self.sown.retain(|sown| !sown.laid.is_empty());
    }

    /// The nearest way out, on this floor if there is one, or else the nearest edge.
    fn way_out(&self, from: Standing) -> Standing {
        let doors = self
            .things
            .iter()
            .filter(|thing| thing.thing == MapThingKind::WayOut);
        let door = doors
            .min_by_key(|door| (door.floor != from.floor, squared(from.at, door.at)))
            .map(|door| Standing {
                floor: door.floor,
                at: door.at,
                ..from
            });
        let far = MAP_LIMITS.far as u16;
        let MapPoint(x, y) = from.at;
        let edges = [
            MapPoint(x, 0),
            MapPoint(far, y),
            MapPoint(x, far),
            MapPoint(0, y),
        ];
        let edge = edges.into_iter().min_by_key(|at| squared(from.at, *at));
        door.unwrap_or(Standing {
            at: edge.unwrap_or(from.at),
            ..from
        })
    }

    /// From one spot to another on this map, one leg for each floor.
    fn walk(&self, from: Standing, to: Standing) -> Vec<Leg> {
        let mut lines = Vec::new();
        let mut here = from;
        for (stairs, floor) in self.climb(from, to) {
            lines.push((here.floor, self.line(here.floor, here.at, stairs)));
            here = Standing {
                floor,
                at: stairs,
                ..here
            };
        }
        if here.floor != to.floor {
            // No stairs that they know of: gone here, there on the other floor.
            lines.push((here.floor, vec![here.at]));
            here = to;
        }
        lines.push((here.floor, self.line(here.floor, here.at, to.at)));

        let all = lines.iter().map(|(_, line)| length(line)).sum();
        let index = |id| {
            self.floors
                .iter()
                .position(|floor| floor.id == id)
                .unwrap_or(0)
        };
        let floors = index(from.floor).abs_diff(index(to.floor)).min(2) as u32;
        let messages = takes(self.distance, all) + floors;
        let mut legs: Vec<Leg> = lines
            .into_iter()
            .map(|(floor, points)| Leg {
                map: self.map,
                floor,
                points,
                messages: 1,
            })
            .collect();
        // What is left goes to the leg with the longest way for each message.
        for _ in legs.len()..messages as usize {
            let slow = |leg: &&mut Leg| length(&leg.points) / i64::from(leg.messages);
            if let Some(leg) = legs.iter_mut().max_by_key(slow) {
                leg.messages += 1;
            }
        }
        legs
    }

    /// The stairs to take, as few as possible and then the nearest, with the floor
    /// that each leads to. Empty if none lead there.
    fn climb(&self, from: Standing, to: Standing) -> Vec<(MapPoint, Uuid)> {
        // How many stairs it still is from each floor, counted from the end.
        let mut far = HashMap::from([(to.floor, 0)]);
        for step in 1..=self.floors.len() {
            for stairs in &self.stairs {
                let leads = stairs
                    .floors
                    .iter()
                    .any(|floor| far.get(floor) == Some(&(step - 1)));
                if leads {
                    for floor in &stairs.floors {
                        far.entry(*floor).or_insert(step);
                    }
                }
            }
        }
        let mut climbed = Vec::new();
        let mut here = from;
        while let Some(left) = far.get(&here.floor).copied().filter(|left| *left > 0) {
            let next = self
                .stairs
                .iter()
                .filter(|stairs| stairs.floors.contains(&here.floor))
                .flat_map(|stairs| stairs.floors.iter().map(move |floor| (stairs.at, *floor)))
                .filter(|(_, floor)| far.get(floor) == Some(&(left - 1)))
                .min_by_key(|(at, _)| squared(here.at, *at));
            let Some((at, floor)) = next else {
                return Vec::new();
            };
            climbed.push((at, floor));
            here = Standing { floor, at, ..here };
        }
        climbed
    }

    /// Along the ways, or straight if they do not lead there.
    fn line(&self, floor: Uuid, from: MapPoint, to: MapPoint) -> Vec<MapPoint> {
        let on = |at: MapPoint| {
            let mut spots = self.spots.iter();
            spots.position(|spot| spot.floor == floor && spot.at == at)
        };
        let along = on(from)
            .zip(on(to))
            .and_then(|(start, end)| self.along_ways(start, end));
        along.unwrap_or_else(|| vec![from, to])
    }

    /// The shortest one (Dijkstra).
    fn along_ways(&self, start: usize, end: usize) -> Option<Vec<MapPoint>> {
        let index: HashMap<&MapPlace, usize> = self
            .spots
            .iter()
            .enumerate()
            .map(|(n, spot)| (&spot.place, n))
            .collect();
        let mut leads: Vec<Vec<(usize, i64, usize)>> = vec![Vec::new(); self.spots.len()];
        for (n, way) in self.ways.iter().enumerate() {
            let (from, to) = (*index.get(&way.from)?, *index.get(&way.to)?);
            let far = length(&way.points);
            leads[from].push((to, far, n));
            leads[to].push((from, far, n));
        }
        let mut best = vec![(i64::MAX, None); self.spots.len()];
        best[start].0 = 0;
        let mut open = BinaryHeap::from([Reverse((0, start))]);
        while let Some(Reverse((far, here))) = open.pop() {
            if here == end {
                break;
            }
            if far > best[here].0 {
                continue;
            }
            for &(next, more, way) in &leads[here] {
                if far + more < best[next].0 {
                    best[next] = (far + more, Some((here, way)));
                    open.push(Reverse((far + more, next)));
                }
            }
        }
        // Backwards from the end, then turned around.
        let mut points = vec![self.spots[end].at];
        let mut here = end;
        while here != start {
            let (before, way) = best[here].1?;
            let way = &self.ways[way];
            let mut part = way.points.clone();
            if way.to == self.spots[here].place {
                part.reverse();
            }
            points.extend(part.into_iter().skip(1));
            here = before;
        }
        points.reverse();
        Some(points)
    }
}
#[cfg(test)]
mod tests {
    use inn_protocol::{MapLaid, MapMade, MapMix, MapStairsKind, MapWay};

    use super::*;

    const STORY: Uuid = Uuid::from_u128(1 << 100);
    const HOUSE: Uuid = Uuid::from_u128(5);
    const WORLD: Uuid = Uuid::from_u128(6);

    fn place(name: &str) -> MapPlace {
        MapPlace::loose(name)
    }

    fn known(name: &str, near: Option<&str>) -> KnownPlace {
        KnownPlace {
            place: place(name),
            near: near.map(place),
            been: true,
            open: true,
            room: None,
            part: false,
        }
    }

    fn all(names: &[&str]) -> Vec<KnownPlace> {
        names.iter().map(|name| known(name, None)).collect()
    }

    fn map(id: Uuid, inside: Option<&str>, spots: &[(&str, u16, u16)]) -> StoryMap {
        let spot = |&(name, x, y): &(&str, u16, u16)| MapSpot {
            place: place(name),
            at: MapPoint(x, y),
            floor: Uuid::nil(),
        };
        StoryMap {
            inside: inside.map(place),
            spots: spots.iter().map(spot).collect(),
            ..StoryMap::new(id, format!("map {id}").into())
        }
    }

    fn town() -> StoryMap {
        let spots = [
            ("inn", 500, 500),
            ("mill", 1200, 500),
            ("cave", 1900, 500),
            ("isle", 3900, 500),
        ];
        map(first_map(STORY), None, &spots)
    }

    fn house() -> StoryMap {
        StoryMap {
            distance: MapDistance::Near,
            ..map(
                HOUSE,
                Some("inn"),
                &[("attic", 2000, 300), ("common room", 2000, 2000)],
            )
        }
    }

    fn thing(thing: MapThingKind, x: u16, belongs: Option<&str>) -> MapThing {
        MapThing {
            id: Uuid::nil(),
            floor: Uuid::nil(),
            form: String::new().into(),
            colour: String::new().into(),
            thing,
            at: MapPoint(x, 4000),
            size: 100,
            tall: 100,
            turn: 0,
            belongs: belongs.map(place),
        }
    }

    fn shape(ground: MapGround, belongs: Option<&str>) -> MapShape {
        MapShape {
            id: Uuid::nil(),
            ground: Some(ground),
            points: vec![MapPoint(0, 0); 3],
            mask: None,
            line: false,
            width: 0,
            height: 0,
            name: String::new().into(),
            form: String::new().into(),
            colour: String::new().into(),
            theme: String::new().into(),
            floor: Uuid::nil(),
            belongs: belongs.map(place),
        }
    }

    fn own_way(from: &str, to: &str, bends: Vec<MapPoint>, gone: bool) -> MapWay {
        MapWay {
            from: place(from),
            to: place(to),
            bends,
            gone,
        }
    }

    fn atlas(maps: &[StoryMap], places: &[KnownPlace], ways: &[[&str; 2]]) -> Atlas {
        let ways: Vec<_> = ways.iter().map(|two| two.map(place)).collect();
        draw(STORY, 7, maps, places, &ways)
    }

    fn apart(one: MapPoint, other: MapPoint) -> i64 {
        squared(one, other).isqrt()
    }

    /// Two columns of rooms that all share one wall.
    fn columns(id: Uuid, rooms: u128) -> StoryMap {
        let room = |n: u128| {
            let left = 1_000 + 1_000 * (n % 2) as u16;
            let points = [(0, 0), (1_000, 0), (1_000, 1_000), (0, 1_000)];
            MapShape {
                id: Uuid::from_u128(1_000 + n * n),
                points: points.map(|(x, y)| MapPoint(left + x, 1_000 + y)).into(),
                ..shape(MapGround::Room, None)
            }
        };
        StoryMap {
            shapes: (0..rooms).map(room).collect(),
            ..map(id, None, &[])
        }
    }

    /// Everything painted on it covers every second cell.
    fn chessboards(id: Uuid, shapes: u128, cells: u16) -> StoryMap {
        let mask = MapMask::of(cells, |x, y| (x + y) % 2 == 0);
        let shape = |n| MapShape {
            id: Uuid::from_u128(1_000 + n),
            points: Vec::new(),
            mask: mask.clone(),
            ..shape(MapGround::Water, None)
        };
        StoryMap {
            shapes: (0..shapes).map(shape).collect(),
            ..map(id, None, &[])
        }
    }

    #[test]
    fn a_small_map_never_becomes_a_huge_drawing() {
        let one = first_map(STORY);
        let doors = |atlas: &Atlas| -> usize {
            let things = atlas.maps.iter().map(|map| map.things.len());
            things.sum()
        };
        let corners = |map: &Ground| -> usize {
            let edges = map.shapes.iter().flat_map(|shape| &shape.edges);
            edges.map(Vec::len).sum()
        };
        let small = |atlas: &Atlas| serde_json::to_string(atlas).unwrap().len() < 5_000_000;

        let full = [columns(one, MAP_LIMITS.shapes.into())];
        full[0].check().unwrap();
        let full = draw_to_change(STORY, 7, &full, &[], &[]);
        assert_eq!((full.maps[0].shapes.len(), doors(&full)), (800, 800));
        assert!(small(&full) && full.maps[0].cut);
        // The limit is for all maps together.
        let many: Vec<StoryMap> = (0..30)
            .map(|n| columns(if n == 0 { one } else { Uuid::from_u128(n) }, 40))
            .collect();
        let many = draw_to_change(STORY, 7, &many, &[], &[]);
        assert_eq!(doors(&many), 800);
        assert!(!many.maps[0].cut && many.maps[29].cut);
        // An ordinary house is far below it.
        let house = [columns(one, 20)];
        let house = draw_to_change(STORY, 7, &house, &[], &[]);
        assert_eq!((doors(&house), house.maps[0].cut), (100, false));

        for cells in [16, 90, 128] {
            let full = [chessboards(one, MAP_LIMITS.masks.into(), cells)];
            full[0].check().unwrap();
            let full = draw_to_change(STORY, 7, &full, &[], &[]);
            let [map] = full.maps.as_slice() else {
                panic!("not one map")
            };
            assert_eq!(map.shapes.len(), 200);
            assert!(corners(map) <= 100_000 + 200 * 4);
            assert!(small(&full) && map.cut);
            // What is too much is still there, as a box.
            assert_eq!(map.shapes[199].edges.len(), 1);
            assert_eq!(map.shapes[199].edges[0].len(), 4);
            assert_eq!(map.shapes[0].edges.len() == 1, cells == 128);
        }
    }

    #[test]
    fn a_story_without_a_stored_map_has_one_and_a_new_place_moves_no_other() {
        let names: Vec<String> = (0..350).map(|n| format!("place {n}")).collect();
        let many: Vec<KnownPlace> = (0..350)
            .map(|n| known(&names[n], (n % 3 > 0).then(|| names[n / 2].as_str())))
            .collect();
        let full = atlas(&[], &many, &[]);
        let [full] = full.maps.as_slice() else {
            panic!("not one map")
        };
        assert_eq!((full.map, full.name.as_str()), (first_map(STORY), ""));
        assert_eq!(full.spots.len(), MAP_LIMITS.places as usize);
        for some in [1, 2, 20, 199] {
            let part = atlas(&[], &many[..some], &[]);
            assert!(part.maps[0].spots == full.spots[..some]);
        }
        for (some, least) in [(12, 500), (200, 60)] {
            let spots = &full.spots[..some];
            for (n, one) in spots.iter().enumerate() {
                for other in &spots[..n] {
                    let apart = apart(one.at, other.at);
                    assert!(apart >= least, "{apart} among {some}");
                }
            }
        }
        let inside = |at: u16| (MARGIN..=4095 - MARGIN).contains(&i64::from(at));
        assert!(full.spots.iter().all(|s| inside(s.at.0) && inside(s.at.1)));
        assert!(draw(STORY, 8, &[], &many, &[]).maps[0].spots != full.spots);
        assert!(atlas(&[], &[], &[]).maps.is_empty());
    }

    #[test]
    fn a_room_that_goes_into_its_house_moves_nothing_else() {
        for seed in 0..40 {
            let mut known = all(&["school", "river bank", "sick bay", "park"]);
            let more = [("station", Some("sick bay")), ("home", Some("station"))];
            known.extend(more.map(|(name, near)| super::tests::known(name, near)));
            let before = draw(STORY, seed, &[], &known, &[]);
            known[2].room = Some(KnownRoom {
                house: place("school"),
                kind: RoomKind::Usual,
                storey: Storey::Entrance,
                by_kind: true,
            });
            let after = draw(STORY, seed, &[], &known, &[]);
            let was: Vec<&MapSpot> = before.maps[0].spots.iter().collect();
            let is_bay = |spot: &&&MapSpot| spot.place == place("sick bay");
            let bay = was.iter().find(is_bay).unwrap().at;
            let now = &after.maps[0].spots;
            assert_eq!(now.len(), was.len() - 1);
            for spot in now {
                assert!(was.contains(&spot), "{seed}");
                assert_ne!(spot.at, bay);
            }
        }
    }

    #[test]
    fn a_place_lies_near_the_one_it_was_reached_from_and_on_the_same_map() {
        let places = [
            known("inn", None),
            known("attic", None),
            known("loft", Some("attic")),
            known("pier", Some("inn")),
        ];
        let atlas = atlas(&[town(), house()], &places, &[]);
        for (near, new, map) in [("attic", "loft", HOUSE), ("inn", "pier", first_map(STORY))] {
            let (_, near) = atlas.stands(&place(near)).unwrap();
            let (_, new) = atlas.stands(&place(new)).unwrap();
            assert_eq!((near.map, new.map), (map, map));
            assert!((ROOM..2 * ROOM).contains(&apart(near.at, new.at)));
        }
    }

    #[test]
    fn what_the_persona_does_not_know_leaves_no_trace() {
        let mut town = town();
        town.shapes = [None, Some("cave")]
            .map(|belongs| shape(MapGround::Rise, belongs))
            .into();
        town.things = vec![thing(MapThingKind::Landmark, 9, Some("cave"))];
        town.ways = vec![own_way("isle", "cave", vec![], false)];
        town.within = vec![MapWithin {
            place: place("crypt"),
            inside: place("cave"),
        }];
        let maps = [town, house(), map(WORLD, Some("cave"), &[("lake", 9, 9)])];
        let ways = [["inn", "mill"], ["mill", "cave"], ["cave", "inn"]];
        let without = |maps: &[StoryMap]| atlas(maps, &all(&["inn", "mill", "isle"]), &ways);

        let seen = without(&maps);
        // The inn has a map, of which nothing is known.
        assert_eq!(seen.maps.len(), 1);
        assert_eq!((seen.maps[0].ways.len(), seen.maps[0].shapes.len()), (1, 1));
        let text = serde_json::to_string(&seen).unwrap();
        assert!(!text.contains("cave") && !text.contains("crypt") && !text.contains("lake"));
        // The same as if none of it had ever been there.
        let clean = maps[0].only(true, |p| *p != place("cave"));
        assert!(seen == without(&[clean]));
        assert!(seen.route(&place("inn"), &place("cave")).is_none());
        assert!(!format!("{seen:?}").contains("inn"));

        // Where nobody put the places by hand, the hidden one moves none either.
        let two = atlas(&[], &all(&["inn", "mill"]), &ways);
        let three = atlas(&[], &all(&["inn", "mill", "cave"]), &ways);
        assert!(three.maps[0].spots[..2] == two.maps[0].spots[..]);
    }

    /// As if nothing but its spot had ever been there.
    #[test]
    fn of_a_spoiler_that_they_only_heard_of_the_spot_shows_and_nothing_else() {
        let floor = |id: u128, name: &str| MapFloor {
            id: Uuid::from_u128(id),
            name: name.to_owned().into(),
            picture: None,
        };
        let below = |mut spot: MapSpot| {
            spot.floor = Uuid::from_u128(1);
            spot
        };
        let mut town = town();
        town.spots.retain(|spot| spot.place != place("cave"));
        town.ways = vec![own_way("isle", "inn", vec![], false)];
        let mut inn = map(HOUSE, Some("inn"), &[("cave", 9, 9)]);
        inn.floors = vec![floor(2, "ground")];
        inn.shapes = vec![MapShape {
            floor: Uuid::from_u128(2),
            ..shape(MapGround::Room, Some("inn"))
        }];
        let clean = [town.clone(), inn.clone()];

        town.shapes = vec![shape(MapGround::Rise, Some("cave"))];
        town.things = vec![thing(MapThingKind::Landmark, 9, Some("cave"))];
        town.ways.push(own_way("isle", "cave", vec![], false));
        town.within = vec![MapWithin {
            place: place("mill"),
            inside: place("cave"),
        }];
        inn.floors.insert(0, floor(1, "smugglers"));
        inn.spots = inn.spots.into_iter().map(below).collect();
        inn.shapes.push(MapShape {
            floor: Uuid::from_u128(1),
            ..shape(MapGround::Room, Some("cave"))
        });
        inn.stairs = vec![MapStairs {
            id: Uuid::nil(),
            kind: MapStairsKind::Stairs,
            at: MapPoint(9, 9),
            floors: vec![Uuid::from_u128(1), Uuid::from_u128(2)],
            belongs: Some(place("cave")),
        }];
        let maps = [town, inn, map(WORLD, Some("cave"), &[("lake", 9, 9)])];

        let mut places = all(&["inn", "mill", "isle", "cave", "lake"]);
        places[3].been = false;
        places[3].open = false;
        let mut clean = clean.to_vec();
        // The lake was seen, and that it is in the cave is not known.
        clean.push(map(WORLD, Some("elsewhere"), &[("lake", 9, 9)]));
        for draw in [draw, draw_to_change] {
            let seen = draw(STORY, 7, &maps, &places, &[]);
            assert!(seen == draw(STORY, 7, &clean, &places, &[]));
            assert!(seen.stands(&place("cave")).is_some());
            assert!(!serde_json::to_string(&seen).unwrap().contains("smugglers"));
            places[3].open = true;
            assert!(seen != draw(STORY, 7, &maps, &places, &[]));
            places[3].open = false;
        }
    }

    #[test]
    fn whoever_changes_a_map_sees_what_is_new_and_nothing_that_is_hidden() {
        let floor = |id: u128, name: &str| MapFloor {
            id: Uuid::from_u128(id),
            name: name.to_owned().into(),
            picture: None,
        };
        let spot = |name: &str, floor: u128| MapSpot {
            floor: Uuid::from_u128(floor),
            ..map(HOUSE, None, &[(name, 5, 5)]).spots.remove(0)
        };
        let mut inn = map(HOUSE, Some("inn"), &[]);
        inn.floors = vec![floor(1, "crypt"), floor(2, "ground"), floor(3, "attic")];
        inn.spots = vec![spot("cave", 1), spot("kitchen", 2)];
        inn.shapes = vec![MapShape {
            floor: Uuid::from_u128(3),
            ..shape(MapGround::Room, None)
        }];
        let world = map(WORLD, None, &[("cave", 9, 9)]);
        let maps = [town(), inn, world];
        let see = |draw: fn(_, _, &[_], &[_], &[_]) -> Atlas, places: &[&str]| {
            draw(STORY, 7, &maps, &all(places), &[])
        };
        assert_eq!(see(draw, &["inn"]).maps.len(), 1);
        let seen = see(draw_to_change, &["inn"]);
        // The world holds only something hidden, and so does the crypt.
        assert_eq!(seen.maps.len(), 2);
        let ids = |ground: &Ground| ground.floors.iter().map(|one| one.id.as_u128()).collect();
        let floors: Vec<u128> = ids(&seen.maps[1]);
        assert_eq!((floors, seen.maps[1].shapes.len()), (vec![3], 1));
        let text = serde_json::to_string(&seen).unwrap();
        assert!(!text.contains("cave") && !text.contains("crypt"));
        assert_eq!(see(draw_to_change, &["inn", "cave"]).maps.len(), 3);

        // There is always one to begin on, and what is drawn on it stays.
        assert!(draw(STORY, 7, &[], &[], &[]).maps.is_empty());
        assert_eq!(draw_to_change(STORY, 7, &[], &[], &[]).maps.len(), 1);
        let mut first = map(first_map(STORY), None, &[]);
        first.shapes = vec![shape(MapGround::Water, None)];
        assert_eq!(draw(STORY, 7, &[first.clone()], &[], &[]).maps.len(), 1);
        first.shapes = vec![shape(MapGround::Water, Some("cave"))];
        assert!(draw(STORY, 7, &[first], &[], &[]).maps.is_empty());
    }

    #[test]
    fn a_map_shows_once_something_on_it_is_known_and_its_ground_once_they_were_there() {
        let mut house = house();
        house.shapes = vec![shape(MapGround::Wall, None)];
        house.floors = vec![MapFloor {
            picture: Some(Uuid::nil()),
            ..MapFloor::default()
        }];
        let maps = [town(), house];
        let see = |places: &[(&str, bool)]| {
            let known: Vec<_> = places
                .iter()
                .map(|(name, been)| KnownPlace {
                    been: *been,
                    ..known(name, None)
                })
                .collect();
            atlas(&maps, &known, &[])
        };
        assert_eq!(see(&[("inn", false)]).maps.len(), 1);
        let heard = see(&[("inn", false), ("attic", false)]).maps;
        assert_eq!((heard.len(), heard[1].shapes.len()), (2, 0));
        assert_eq!(
            (&heard[1].floors[0].picture, &heard[1].inside),
            (&None, &Some(place("inn")))
        );
        let been = see(&[("inn", false), ("attic", true)]).maps;
        assert_eq!(
            (been[1].shapes.len(), been[1].floors[0].picture),
            (1, Some(Uuid::nil()))
        );
        assert!(!been[1].name.is_empty() && !been[1].somewhere);
        // They were in the house, and nobody named a room.
        let inside = see(&[("inn", true)]).maps;
        assert_eq!(
            (inside[1].shapes.len(), inside[1].floors[0].picture),
            (1, Some(Uuid::nil()))
        );
        assert!(inside[1].spots.is_empty());
        // They know a room and not the house.
        let lost = see(&[("attic", true)]).maps;
        assert_eq!((lost.len(), lost[0].map), (1, HOUSE));
        assert!(lost[0].somewhere && lost[0].inside.is_none() && lost[0].name.is_empty());
    }

    #[test]
    fn a_room_without_a_map_is_at_its_house() {
        let mut town = town();
        let room = |name: &str, inside: &str| MapWithin {
            place: place(name),
            inside: place(inside),
        };
        town.within = vec![
            room("wheel", "mill"),
            room("box", "wheel"),
            // In each other. Both count as lying in nothing.
            room("a", "b"),
            room("b", "a"),
        ];
        let places = all(&["inn", "box", "wheel", "mill", "a", "b"]);
        let atlas = atlas(&[town], &places, &[["inn", "box"]]);
        let map = &atlas.maps[0];
        assert_eq!(map.spots.len(), 4);
        assert_eq!(map.within.len(), 2);
        assert!(map.ways[0].to == place("mill"));
        assert_eq!(
            atlas.stands(&place("box")).unwrap().1.at,
            MapPoint(1200, 500)
        );
        assert!(atlas.route(&place("box"), &place("mill")).is_none());
        assert!(atlas.route(&place("box"), &place("inn")).is_some());
    }

    #[test]
    fn a_walk_follows_the_ways_and_takes_longer_the_further_it_is() {
        let ways = [["inn", "mill"], ["mill", "cave"]];
        let places = all(&["inn", "mill", "cave", "isle"]);
        let walk = |town: &StoryMap, from: &str, to: &str| {
            let atlas = atlas(std::slice::from_ref(town), &places, &ways);
            let route = atlas.route(&place(from), &place(to))?;
            assert_eq!(route.legs.len(), 1);
            Some((route.legs[0].points.clone(), route.messages))
        };
        let mut town = town();
        let row = |xs: &[u16]| xs.iter().map(|x| MapPoint(*x, 500)).collect::<Vec<_>>();
        assert_eq!(
            walk(&town, "inn", "cave"),
            Some((row(&[500, 1200, 1900]), 2))
        );
        assert_eq!(
            walk(&town, "cave", "inn"),
            Some((row(&[1900, 1200, 500]), 2))
        );
        assert_eq!(walk(&town, "inn", "mill"), Some((row(&[500, 1200]), 1)));
        // No way leads there.
        assert_eq!(walk(&town, "inn", "isle"), Some((row(&[500, 3900]), 4)));
        assert_eq!(walk(&town, "inn", "inn"), None);
        town.distance = MapDistance::Far;
        assert_eq!(walk(&town, "inn", "isle").unwrap().1, 9);
        town.distance = MapDistance::Near;
        assert_eq!(walk(&town, "inn", "isle").unwrap().1, 1);

        // The user drew a detour, and took a way away.
        town.distance = MapDistance::SomeWay;
        let bend = MapPoint(800, 1500);
        town.ways = vec![own_way("mill", "inn", vec![bend], false)];
        let there = walk(&town, "inn", "mill").unwrap();
        assert_eq!((there.0[1], there.1), (bend, 3));
        town.ways[0].gone = true;
        assert_eq!(atlas(&[town.clone()], &places, &ways).maps[0].ways.len(), 1);
        assert_eq!(walk(&town, "mill", "inn").unwrap().0.len(), 2);
    }

    #[test]
    fn a_walk_leads_out_of_one_map_and_into_the_next() {
        let world = StoryMap {
            distance: MapDistance::Far,
            ..map(
                WORLD,
                None,
                &[("saltmarsh", 1000, 1000), ("kestrel", 2000, 1000)],
            )
        };
        let mut town = town();
        town.inside = Some(place("saltmarsh"));
        let mut inn = house();
        inn.things = vec![
            thing(MapThingKind::WayOut, 1800, None),
            thing(MapThingKind::WayOut, 2100, Some("a secret")),
            thing(MapThingKind::TallPlant, 2000, None),
        ];
        let kestrel = map(
            Uuid::from_u128(9),
            Some("kestrel"),
            &[("square", 3000, 2000)],
        );
        let dream = map(Uuid::from_u128(2), None, &[("cloud", 100, 2000)]);
        let maps = [world, town.clone(), inn, kestrel, dream];
        let places = all(&[
            "attic",
            "inn",
            "mill",
            "saltmarsh",
            "kestrel",
            "square",
            "cloud",
        ]);
        let atlas = atlas(&maps, &places, &[]);
        let walk = |from: &str, to: &str| {
            let route = atlas.route(&place(from), &place(to)).unwrap();
            let legs = route
                .legs
                .iter()
                .map(|leg| (leg.map.as_u128(), leg.messages));
            let legs: Vec<_> = legs.collect();
            assert_eq!(route.messages, legs.iter().map(|(_, n)| n).sum::<u32>());
            (legs, route.legs)
        };
        let first = first_map(STORY).as_u128();

        // By the door that the persona knows, not the nearest.
        let (legs, points) = walk("attic", "mill");
        assert_eq!(legs, [(5, 1), (first, 1)]);
        assert_eq!(
            points[0].points,
            [MapPoint(2000, 300), MapPoint(1800, 4000)]
        );
        // Out to the edge, across the country and in again.
        let (legs, points) = walk("attic", "square");
        assert_eq!(legs, [(5, 1), (first, 1), (6, 5), (9, 2)]);
        assert_eq!(
            points[3].points,
            [MapPoint(4095, 2000), MapPoint(3000, 2000)]
        );
        assert_eq!(walk("attic", "inn").0, [(5, 1)]);
        assert_eq!(walk("inn", "attic").0, [(5, 1)]);
        // Nothing leads into a dream.
        let (legs, _) = walk("mill", "cloud");
        assert_eq!(legs, [(first, 1), (6, 5), (6, 1), (2, 1)]);
    }

    #[test]
    fn what_two_devices_made_that_does_not_go_together_does_no_harm() {
        let other = map(HOUSE, Some("mill"), &[("mill", 9, 9), ("attic", 5, 5)]);
        let atlas = atlas(&[town(), other], &all(&["mill", "attic"]), &[]);
        // The lower id counts, so that map would lie in itself.
        let (map, at) = atlas.stands(&place("mill")).unwrap();
        assert_eq!(
            (map.map, at.at, &map.inside),
            (HOUSE, MapPoint(9, 9), &None)
        );
        assert_eq!(atlas.maps.len(), 1);

        let circle = [
            self::map(HOUSE, Some("b"), &[("a", 5, 5)]),
            self::map(WORLD, Some("a"), &[("b", 5, 5)]),
        ];
        let atlas = self::atlas(&circle, &all(&["a", "b", "a"]), &[]);
        assert_eq!(atlas.maps.len(), 2);
        assert_eq!(
            atlas.maps.iter().filter(|map| map.inside.is_some()).count(),
            1
        );
        assert!(atlas.route(&place("a"), &place("b")).is_some());
    }

    const UP: Uuid = Uuid::from_u128(21);
    const ROOF: Uuid = Uuid::from_u128(22);
    const CELLAR: Uuid = Uuid::from_u128(23);

    /// A cellar, the floor it began with, an upper floor and a roof.
    fn tall() -> StoryMap {
        let floor = |id: Uuid, name: &str| MapFloor {
            id,
            name: name.to_owned().into(),
            picture: Some(id),
        };
        let stairs = |x: u16, floors: &[Uuid], belongs: Option<&str>| MapStairs {
            id: Uuid::from_u128(x.into()),
            kind: MapStairsKind::Stairs,
            at: MapPoint(x, 1000),
            floors: floors.into(),
            belongs: belongs.map(place),
        };
        let nil = Uuid::nil();
        let mut map = StoryMap {
            distance: MapDistance::Near,
            floors: vec![
                floor(CELLAR, "crypt below"),
                floor(nil, "hall"),
                floor(UP, "upstairs"),
                floor(ROOF, "roof"),
            ],
            stairs: vec![
                stairs(3000, &[UP, nil], None),
                stairs(1500, &[nil, UP], None),
                stairs(100, &[UP, ROOF], None),
                stairs(900, &[CELLAR, nil], Some("crypt")),
            ],
            ..map(
                first_map(STORY),
                None,
                &[
                    ("hall", 1000, 1000),
                    ("bed", 2000, 1000),
                    ("nest", 500, 500),
                    ("crypt", 9, 9),
                ],
            )
        };
        for (spot, floor) in map.spots.iter_mut().zip([nil, UP, ROOF, CELLAR]) {
            spot.floor = floor;
        }
        map
    }

    #[test]
    fn a_walk_takes_the_nearest_stairs() {
        let places = all(&["hall", "bed", "nest", "crypt"]);
        let walk = |map: &StoryMap, from: &str, to: &str| {
            let atlas = atlas(std::slice::from_ref(map), &places, &[["hall", "bed"]]);
            // Nobody walks through a ceiling.
            assert!(atlas.maps[0].ways.is_empty());
            atlas.route(&place(from), &place(to)).unwrap()
        };
        let mut map = tall();
        let up = walk(&map, "hall", "bed");
        assert_eq!(up.messages, 2);
        let points: Vec<_> = up
            .legs
            .iter()
            .map(|leg| (leg.floor, leg.points[1]))
            .collect();
        assert_eq!(
            points,
            [
                (Uuid::nil(), MapPoint(1500, 1000)),
                (UP, MapPoint(2000, 1000))
            ]
        );
        // Two further floors, over the one between.
        let higher = walk(&map, "nest", "hall");
        let floors: Vec<_> = higher.legs.iter().map(|leg| leg.floor).collect();
        assert_eq!((floors, higher.messages), (vec![ROOF, UP, Uuid::nil()], 3));
        assert_eq!(walk(&map, "nest", "crypt").legs.len(), 4);

        map.stairs.clear();
        let gone = walk(&map, "hall", "bed");
        assert_eq!((gone.legs.len(), gone.messages), (2, 2));
        assert_eq!(gone.legs[0].points, [MapPoint(1000, 1000)]);
        assert_eq!(gone.legs[1].floor, UP);
        // The way out is on another floor.
        map.things = vec![thing(MapThingKind::WayOut, 1000, None)];
        map.inside = Some(place("inn"));
        let maps = [map.clone(), self::map(WORLD, None, &[("inn", 9, 9)])];
        let atlas = atlas(&maps, &all(&["bed", "inn", "hall"]), &[]);
        let out = atlas.route(&place("bed"), &place("inn")).unwrap();
        assert_eq!((out.legs.len(), out.messages), (2, 2));
        assert_eq!(out.legs[1].points.last(), Some(&MapPoint(1000, 4000)));
    }

    /// The names of the floors that show, and the floor that a place is on.
    fn floors_and(atlas: &Atlas, name: &str) -> (Vec<String>, Uuid) {
        let floors = atlas.maps[0].floors.iter();
        let floors = floors.map(|floor| floor.name.expose().clone()).collect();
        (floors, atlas.stands(&place(name)).unwrap().1.floor)
    }

    #[test]
    fn what_has_no_floor_never_lands_on_a_hidden_one() {
        // The floor that it began with is gone, and so is the one of the bed.
        let mut map = tall();
        map.floors
            .retain(|floor| ![Uuid::nil(), UP].contains(&floor.id));
        map.spots.retain(|spot| spot.place != place("hall"));
        map.stairs.clear();
        let attic = Uuid::from_u128(77);
        map.floors.push(MapFloor {
            id: attic,
            name: "attic".to_owned().into(),
            picture: None,
        });
        let maps = std::slice::from_ref(&map);
        // A crypt below and a nest above, both hidden, and an attic without a secret.
        for changing in [false, true] {
            let see = |names: &[&str]| {
                let draw = if changing { draw_to_change } else { draw };
                draw(STORY, 7, maps, &all(names), &[])
            };
            for name in ["bed", "new"] {
                let seen = see(&[name]);
                assert_eq!(floors_and(&seen, name), (vec!["attic".to_owned()], attic));
                let seen = see(&[name, "nest"]);
                assert_eq!(floors_and(&seen, name).1, ROOF);
                let seen = see(&[name, "crypt"]);
                assert_eq!(floors_and(&seen, name).1, CELLAR);
            }
        }
        // With a secret on every floor there is one more, and it is always the same.
        map.floors.pop();
        let seen = atlas(&[map], &all(&["bed", "new"]), &[]);
        let (names, floor) = floors_and(&seen, "new");
        assert_eq!(names, [""]);
        assert!(![CELLAR, ROOF].contains(&floor));
        assert_eq!(floors_and(&seen, "bed"), (names, floor));
    }

    #[test]
    fn a_floor_shows_only_once_something_on_it_is_known() {
        let mut map = tall();
        let own = |id: u128| MapOwnThing {
            id: Uuid::from_u128(id),
            name: format!("own {id}").into(),
            made: MapMade::Picture(Uuid::from_u128(id)),
        };
        map.own = vec![own(1), own(2), own(3), own(4), own(5)];
        map.shapes = vec![MapShape {
            floor: CELLAR,
            ..shape(MapGround::Room, None)
        }];
        let on = |id, floor| MapThing {
            floor,
            ..thing(MapThingKind::Own(Uuid::from_u128(id)), 5, None)
        };
        map.things = vec![on(1, Uuid::nil()), on(2, CELLAR)];
        let pin = |id: u128, belongs| MapMarker {
            id: Uuid::from_u128(id),
            sign: "heart".to_owned().into(),
            own: Some(Uuid::from_u128(id)),
            colour: String::new().into(),
            note: format!("own {id}").into(),
            at: MapPoint(5, 5),
            floor: Uuid::nil(),
            belongs,
        };
        map.markers = vec![pin(4, Some(place("hall"))), pin(5, Some(place("crypt")))];
        let some = atlas(std::slice::from_ref(&map), &all(&["hall", "bed"]), &[]);
        let ground = &some.maps[0];
        let floors: Vec<_> = ground.floors.iter().map(|floor| floor.id).collect();
        assert_eq!(floors, [Uuid::nil(), UP]);
        assert_eq!(
            (
                ground.stairs.len(),
                ground.shapes.len(),
                ground.things.len(),
                ground.markers.len()
            ),
            (2, 0, 1, 1)
        );
        assert_eq!(some.own, [own(1), own(4)]);
        let text = serde_json::to_string(&some).unwrap();
        for hidden in [
            "crypt",
            "roof",
            "own 2",
            "own 3",
            "own 5",
            &CELLAR.to_string(),
            &ROOF.to_string(),
        ] {
            assert!(!text.contains(hidden), "{hidden}");
        }
        let more = atlas(&[map], &all(&["hall", "crypt"]), &[]);
        assert_eq!(
            (more.maps[0].floors.len(), more.maps[0].stairs.len()),
            (2, 1)
        );
        assert_eq!((more.maps[0].shapes.len(), more.own.len()), (1, 4));
    }

    #[test]
    fn laid_things_give_way_to_what_is_shown_and_to_nothing_else() {
        let square = |left: u16, top: u16| {
            let (right, bottom) = (left + 400, top + 400);
            [(left, top), (right, top), (right, bottom), (left, bottom)]
                .map(|(x, y)| MapPoint(x, y))
                .to_vec()
        };
        let mut map = town();
        let built = |ground, left, belongs| MapShape {
            points: square(left, 1000),
            ..shape(ground, belongs)
        };
        map.shapes = vec![
            built(MapGround::Building, 1000, Some("mill")),
            built(MapGround::Building, 2000, Some("cave")),
            built(MapGround::Room, 3000, None),
        ];
        let sown = |id: u128, laid: &[(u16, u16)]| MapSown {
            id: Uuid::from_u128(id),
            mix: vec![MapMix {
                thing: MapThingKind::TallPlant,
                form: String::new().into(),
                colour: String::new().into(),
                many: false,
            }],
            laid: laid
                .iter()
                .map(|(x, y)| MapLaid(*x, *y, 0, 100, 0))
                .collect(),
            floor: Uuid::nil(),
            belongs: None,
        };
        // On the way, at the mill, in its house, in the hidden house, at the hidden
        // cave, on open ground. Then two in a room and one that is left out whole.
        let all_over = [
            (800, 510),
            (1200, 500),
            (1200, 1200),
            (2200, 1200),
            (1900, 500),
            (100, 3000),
        ];
        map.sown = vec![
            sown(1, &all_over),
            sown(2, &[(3200, 1200), (3300, 1300)]),
            sown(3, &[(1200, 1200)]),
        ];
        let some = atlas(&[map], &all(&["inn", "mill"]), &[["inn", "mill"]]);
        let left: Vec<_> = some.maps[0]
            .sown
            .iter()
            .map(|sown| {
                sown.laid
                    .iter()
                    .map(|one| (one.0, one.1))
                    .collect::<Vec<_>>()
            })
            .collect();
        assert_eq!(left[0], all_over[3..]);
        assert_eq!((left.len(), left[1].len()), (2, 2));
    }

    #[test]
    fn what_the_user_took_off_does_not_come_back() {
        let mut other = house();
        other.left_off = vec![place("cave"), place("mill")];
        let places = all(&["inn", "mill", "cave"]);
        let atlas = atlas(&[town(), other], &places, &[["inn", "mill"]]);
        assert_eq!(
            (atlas.maps[0].spots.len(), atlas.maps[0].ways.len()),
            (1, 0)
        );
        assert!(atlas.stands(&place("cave")).is_none());
    }
}
