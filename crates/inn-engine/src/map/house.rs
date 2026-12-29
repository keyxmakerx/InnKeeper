//! Lays the rooms of a house wall to wall, on a map that is not stored until the user
//! changes it.
//!
//! One room after the other, in the order in which the persona came to know them, and
//! none ever moves for a new one. Nothing is left free for what they do not know.

use std::collections::BTreeMap;

use inn_protocol::{
    MAP_LIMITS, MapDistance, MapFloor, MapGround, MapPoint, MapShape, MapSpot, MapStairs,
    MapStairsKind,
};
use sha2::{Digest, Sha256};

use super::ground::KnownPlace;
use super::room::Area;
use super::rooms::is_part_of;
use super::words::{RoomKind, Storey, storey};
use super::*;

/// How deep every room is, so that rows stay straight.
const DEEP: i32 = 480;
/// All of them keep this far from the border.
const MARGIN: i32 = 150;
/// A house is wider than it is deep.
const WIDER: i32 = 3;
const THAN: i32 = 2;

fn wide(kind: RoomKind) -> i32 {
    match kind {
        RoomKind::Small => 440,
        RoomKind::Usual | RoomKind::Open => 560,
        RoomKind::Large => 840,
    }
}

/// An id that everybody works out alike. It keeps the digits of `from` that say which
/// kind of id it is.
///
/// Whoever knows `from` can try names until one gives this id. So nothing may be stored
/// or sent under such an id, only inside what is encrypted.
fn id_from(from: Uuid, text: &str) -> Uuid {
    const KIND: u128 = 0x0000_0000_0000_f000_c000_0000_0000_0000;
    let hash = Sha256::digest([from.as_bytes(), text.as_bytes()].concat());
    let hash = hash.iter().take(16);
    let hash = hash.fold(0, |all, byte| all << 8 | u128::from(*byte));
    Uuid::from_u128((hash & !KIND) | (from.as_u128() & KIND))
}

/// Marks the id of the walls of a room as laid out by the app. Every other id is random,
/// and says so with another number in this place.
const LAID_OUT: usize = 8;

/// The same id with that mark.
pub(super) fn laid_out(id: Uuid) -> Uuid {
    const VERSION: u128 = 0xf << 76;
    Uuid::from_u128((id.as_u128() & !VERSION) | (LAID_OUT as u128) << 76)
}

/// Whether the app laid these walls.
pub(super) fn is_laid_out(id: Uuid) -> bool {
    id.get_version_num() == LAID_OUT
}

/// The id of the map of a house that nobody has made one for. It gets another before it
/// is stored: see [`Changed::houses`].
pub(super) fn map_id(first: Uuid, house: &MapPlace) -> Uuid {
    id_from(first, &String::from(house.clone()))
}

/// The rooms that are drawn on such a map, with their houses.
pub(super) type InHouses<'a> = HashMap<&'a MapPlace, &'a MapPlace>;

/// The maps of the houses of which rooms are known. One that was laid out like this and is
/// stored by now is given back with the new rooms on it. Whatever the user put somewhere stays there,
/// and so does a map of the house that they made themselves.
pub(super) fn houses<'a>(
    first: Uuid,
    all: &BTreeMap<Uuid, &StoryMap>,
    known: &[&'a KnownPlace],
    open: &HashSet<&MapPlace>,
) -> (Vec<StoryMap>, InHouses<'a>) {
    let mut made: Vec<StoryMap> = Vec::new();
    let mut inside = InHouses::new();
    let mut built: Vec<(usize, Uuid)> = Vec::new();
    for one in known {
        let Some(room) = &one.room else { continue };
        let house = &room.house;
        if !open.contains(&one.place) || !open.contains(house) || one.place == *house {
            continue;
        }
        let id = map_id(first, house);
        let is_in = |map: &StoryMap| map.inside.as_ref() == Some(house);
        let at = made.iter().position(is_in);
        let at = at.or_else(|| {
            let map = match all.values().find(|map| is_in(map)) {
                Some(map) if goes_on(map, house, open) => side_by_side((*map).clone(), open),
                Some(_) => return None,
                None if all.contains_key(&id) => return None,
                None if all.len() + made.len() >= MAP_LIMITS.maps as usize => return None,
                None => StoryMap {
                    inside: Some(house.clone()),
                    distance: MapDistance::Near,
                    look: all[&first].look,
                    theme: all[&first].theme.clone(),
                    ..StoryMap::new(id, String::new().into())
                },
            };
            made.push(map);
            Some(made.len() - 1)
        });
        let Some(at) = at else { continue };
        let on = |map: &StoryMap| {
            map.spots.iter().any(|spot| spot.place == one.place)
                || map.within.iter().any(|within| within.place == one.place)
        };
        let map = made[at].id;
        let is_elsewhere = all.values().any(|one| one.id != map && on(one));
        let has = made[at].floors.len();
        if on(&made[at]) || (!is_elsewhere && add(&mut made[at], &one.place, room, open)) {
            inside.insert(&one.place, house);
        }
        if made[at].floors.len() > has {
            built.push((at, made[at].spots[made[at].spots.len() - 1].floor));
        }
    }
    for (at, floor) in built {
        join(&mut made[at], floor, open);
    }
    // Without a room there is nothing to see in it.
    made.retain(|map| !map.spots.is_empty() || all.contains_key(&map.id));
    (made, inside)
}

/// Whether the app goes on laying rooms on this stored map: it laid some that the reader
/// knows, or the reader sees nothing on it. A map that somebody drew is theirs. Like this
/// the answer never tells of what the reader does not know.
fn goes_on(map: &StoryMap, house: &MapPlace, open: &HashSet<&MapPlace>) -> bool {
    let shows = |belongs: &Option<MapPlace>| belongs.as_ref().is_none_or(|one| open.contains(one));
    let mut shapes = map.shapes.iter().filter(|shape| shows(&shape.belongs));
    let mut spots = map.spots.iter().filter(|spot| open.contains(&spot.place));
    let is_blank = shapes.clone().next().is_none()
        && spots.clone().next().is_none()
        && !map.sown.iter().any(|sown| shows(&sown.belongs))
        && !map.things.iter().any(|thing| shows(&thing.belongs));
    is_blank
        || shapes.any(|shape| is_laid_out(shape.id))
        || spots.any(|spot| is_part_of(&spot.place, house))
}

/// Two rooms lie on each other if one was laid and stored by somebody who did not know the
/// other. Whoever knows both sees the later one elsewhere, with what is in it. One that the
/// user moved onto another by hand stays there: it doesn't lie exactly where the app puts one.
fn side_by_side(mut map: StoryMap, open: &HashSet<&MapPlace>) -> StoryMap {
    let secret = map.secret_floors(|place| !open.contains(place));
    for at in 0..map.shapes.len() {
        let shape = &map.shapes[at];
        let Some(place) = shape.belongs.clone().filter(|_| is_laid_out(shape.id)) else {
            continue;
        };
        let (own, floor) = (Area::of(&shape.points), shape.floor);
        let is_on = |other: Uuid| map.floor(other) == map.floor(floor);
        let is_known = |one: &MapShape| {
            one.belongs
                .as_ref()
                .is_none_or(|place| open.contains(place))
        };
        let earlier = |one: &MapShape| {
            is_known(one) && map.shapes[..at].iter().any(|before| before.id == one.id)
        };
        let others = |one: &MapShape| is_known(one) && one.id != map.shapes[at].id;
        let size = (own.wide(), own.high());
        let is_laid_there =
            areas(&map, floor, others).any(|other| around(other, size).contains(&own));
        // Only those that the reader sees, or the room would tell of the others.
        let shows = |stairs: &&MapStairs| {
            let known = stairs.floors.iter().filter(|floor| !secret.contains(floor));
            let place = stairs.belongs.as_ref();
            known.count() > 1 && place.is_none_or(|place| open.contains(place))
        };
        let has_stairs = map
            .stairs
            .iter()
            .filter(shows)
            .any(|stairs| stairs.floors.iter().any(|one| is_on(*one)) && own.holds(stairs.at));
        if !open.contains(&place)
            || !is_laid_there
            || has_stairs
            || !areas(&map, floor, earlier).any(|other| other.meets(own))
        {
            continue;
        }
        let taken: Vec<Area> = areas(&map, floor, others).collect();
        let Some(new) = beside(&taken, size, None) else {
            continue;
        };
        let moved = |at: MapPoint| {
            let by = |one: u16, by: i32| (i32::from(one) + by) as u16;
            MapPoint(by(at.0, new.left - own.left), by(at.1, new.top - own.top))
        };
        let floor = map.floor(floor);
        let on: Vec<usize> = (0..map.things.len())
            .filter(|at| {
                let thing = &map.things[*at];
                map.floor(thing.floor) == floor
                    && own.holds(thing.at)
                    && match &thing.belongs {
                        Some(belongs) => *belongs == place,
                        None => !areas(&map, floor, earlier).any(|other| other.holds(thing.at)),
                    }
            })
            .collect();
        for thing in on {
            map.things[thing].at = moved(map.things[thing].at);
        }
        for spot in map.spots.iter_mut().filter(|spot| spot.place == place) {
            if own.holds(spot.at) {
                spot.at = moved(spot.at);
            }
        }
        map.shapes[at].points = new.corners().to_vec();
    }
    map
}

/// The ground that is taken on this floor by those of the shapes that count.
fn areas(
    map: &StoryMap,
    floor: Uuid,
    counts: impl Fn(&MapShape) -> bool,
) -> impl Iterator<Item = Area> {
    let floor = map.floor(floor);
    let here = map
        .shapes
        .iter()
        .filter(move |shape| map.floor(shape.floor) == floor);
    let built = here.filter(move |shape| shape.ground.is_some() && !shape.line && counts(shape));
    built.map(|shape| match &shape.mask {
        Some(mask) => Area::of_mask(mask),
        None => Area::of(&shape.points),
    })
}

/// The floor on which this room lies. The other one is new, with its place among them.
fn floor_of(
    map: &StoryMap,
    wanted: Storey,
    open: &HashSet<&MapPlace>,
) -> Result<Uuid, (usize, MapFloor)> {
    let landing = map.floor(Uuid::nil());
    // Whatever names no floor would land on a new lowest one.
    let is_built_on = map.floors.is_empty() || landing.is_nil();
    let limit = MAP_LIMITS.floors as usize - usize::from(map.floors.is_empty());
    let ground = map.floors.iter().position(|floor| floor.id == landing);
    let ground = ground.unwrap_or_default();
    let (name, at) = match wanted {
        Storey::Entrance => return Ok(landing),
        Storey::Below => ("Below", ground),
        Storey::Above => ("Upstairs", ground + 1),
        Storey::Top => ("Top floor", map.floors.len().max(1)),
    };
    // One that the reader does not know stays as unknown as before.
    let secret = map.secret_floors(|place| !open.contains(place));
    let is_known = |floor: &&MapFloor| !secret.contains(&floor.id);
    let says = |floor: &MapFloor| storey(floor.name.expose());
    let mut floors = map.floors.iter().filter(is_known);
    let there = floors.find(|floor| says(floor) == wanted).or_else(|| {
        // "First floor", or no name at all. Another one between them would tell of itself.
        let beside = match wanted {
            Storey::Below => map.floors[..ground].iter().rev().find(is_known)?,
            Storey::Above => map.floors.iter().skip(ground + 1).find(is_known)?,
            Storey::Entrance | Storey::Top => return None,
        };
        (says(beside) == Storey::Entrance).then_some(beside)
    });
    match there {
        Some(floor) => Ok(floor.id),
        None if !is_built_on || map.floors.len() >= limit => Ok(landing),
        None => {
            // One that the reader does not know can have the first of these already.
            let mut ids = (0..).map(|number: usize| {
                let text = format!("floor: {name}{}", " again".repeat(number));
                laid_out(id_from(map.id, &text))
            });
            let is_free = |id: &Uuid| map.floors.iter().all(|floor| floor.id != *id);
            let id = ids.find(is_free).unwrap_or_default();
            let floor = MapFloor {
                id,
                name: name.to_owned().into(),
                picture: None,
            };
            Err((at, floor))
        }
    }
}

/// Whether there is room for it. What lies there that the reader does not know is no
/// reason to go elsewhere, because that would tell of it.
fn add(map: &mut StoryMap, place: &MapPlace, own: &KnownRoom, open: &HashSet<&MapPlace>) -> bool {
    let kind = own.kind;
    let floor = floor_of(map, own.storey, open);
    let shows = |shape: &MapShape| shape.belongs.as_ref().is_none_or(|one| open.contains(one));
    let on = |floor: Uuid| -> Vec<Area> { areas(map, floor, shows).collect() };
    let taken = floor
        .as_ref()
        .map_or_else(|_| Vec::new(), |floor| on(*floor));
    let first = on(map.floor(Uuid::nil())).first().map(|area| area.middle());
    let Some(area) = beside(&taken, (wide(kind), DEEP), first) else {
        return false;
    };
    let floor = floor.unwrap_or_else(|(at, floor)| {
        if map.floors.is_empty() {
            map.floors.push(MapFloor::default());
        }
        let id = floor.id;
        map.floors.insert(at.min(map.floors.len()), floor);
        id
    });
    let text = String::from(place.clone());
    map.spots.push(MapSpot {
        place: place.clone(),
        at: area.middle(),
        floor,
    });
    let id = laid_out(id_from(map.id, &text));
    let ground = match kind {
        RoomKind::Open => MapGround::Paved,
        _ => MapGround::Room,
    };
    map.shapes.push(room(id, ground, area, floor, place));
    true
}

/// Stairs between a new floor and the next one towards the entrance. They go from the first
/// room to the first room, so that they stay where they are when others come to be known.
fn join(map: &mut StoryMap, floor: Uuid, open: &HashSet<&MapPlace>) {
    let landing = map.floor(Uuid::nil());
    let place = |id: Uuid| map.floors.iter().position(|floor| floor.id == id);
    let (Some(at), Some(ground)) = (place(floor), place(landing)) else {
        return;
    };
    let first = |floor: Uuid| {
        let is_known = |shape: &&MapShape| {
            let known = shape.belongs.as_ref().filter(|place| open.contains(place));
            map.floor(shape.floor) == floor && shape.ground.is_some() && known.is_some()
        };
        map.shapes.iter().find(is_known)
    };
    let between: Vec<Uuid> = match at < ground {
        true => map.floors[at + 1..=ground]
            .iter()
            .map(|one| one.id)
            .collect(),
        false => map.floors[ground..at]
            .iter()
            .rev()
            .map(|one| one.id)
            .collect(),
    };
    let Some((next, other)) = between.iter().find_map(|id| Some((*id, first(*id)?))) else {
        return;
    };
    let Some(own) = first(floor) else { return };
    let area = |shape: &MapShape| [(Area::of(&shape.points), false)];
    // Not by how many floors there are: the reader may not know them all.
    let turn = at < ground || next != landing;
    let spot = stairs_at(&area(other), &area(own), turn);
    if let Some(at) = spot.filter(|_| map.stairs.len() < MAP_LIMITS.stairs as usize) {
        let stairs = MapStairs {
            id: laid_out(id_from(map.id, &format!("stairs: {floor}"))),
            kind: MapStairsKind::Stairs,
            at,
            floors: vec![next, floor],
            // They show to whoever knows both floors, and to nobody else.
            belongs: None,
        };
        map.stairs.push(stairs);
    }
}

/// Where stairs between two floors can stand, in a room of each. In a corridor if there
/// is one on both. `turn` puts the next stairs at the other end.
pub(super) fn stairs_at(
    below: &[(Area, bool)],
    above: &[(Area, bool)],
    turn: bool,
) -> Option<MapPoint> {
    const FROM_WALL: i32 = 120;
    let pairs = below.iter().flat_map(|(one, first)| {
        above.iter().map(move |(other, second)| {
            let both = Area {
                left: one.left.max(other.left),
                top: one.top.max(other.top),
                right: one.right.min(other.right),
                bottom: one.bottom.min(other.bottom),
            };
            (both, u8::from(*first) + u8::from(*second))
        })
    });
    let fits = |both: &Area| both.wide() >= 2 * FROM_WALL && both.high() >= 2 * FROM_WALL;
    let (both, _) = pairs
        .filter(|(both, _)| fits(both))
        .max_by_key(|(both, corridors)| (*corridors, both.wide() * both.high()))?;
    let x = if turn {
        both.left + FROM_WALL
    } else {
        both.right - FROM_WALL
    };
    Some(MapPoint(x as u16, (both.bottom - FROM_WALL) as u16))
}

/// A room of the house, without a name of its own.
pub(super) fn room(
    id: Uuid,
    ground: MapGround,
    area: Area,
    floor: Uuid,
    place: &MapPlace,
) -> MapShape {
    MapShape {
        id,
        ground: Some(ground),
        points: area.corners().to_vec(),
        mask: None,
        line: false,
        width: 0,
        height: 0,
        name: Private::default(),
        form: Private::default(),
        colour: Private::default(),
        theme: Private::default(),
        floor,
        belongs: Some(place.clone()),
    }
}

/// The spot wall to wall with the others that keeps the house as compact as can be. The
/// first one lies over the `first` of the house, or in the middle. None if there is none on
/// the map.
fn beside(taken: &[Area], size: (i32, i32), first: Option<MapPoint>) -> Option<Area> {
    let far = MAP_LIMITS.far as i32;
    if taken.is_empty() {
        let (x, y) = first.map_or((far / 2, far / 2), |at| (at.0.into(), at.1.into()));
        let within = |at: i32, size: i32| (at - size / 2).clamp(MARGIN, far - MARGIN - size);
        return Some(area_at(within(x, size.0), within(y, size.1), size));
    }
    let around = taken.iter().flat_map(|one| around(*one, size));
    let fits = |one: &Area| {
        let on = MARGIN..=far - MARGIN;
        on.contains(&one.left)
            && on.contains(&one.top)
            && on.contains(&one.right)
            && on.contains(&one.bottom)
            && !taken.iter().any(|other| other.meets(*one))
    };
    let first = taken[0].middle();
    around.filter(fits).min_by_key(|one| {
        let all = taken.iter().fold(*one, |all, one| Area {
            left: all.left.min(one.left),
            top: all.top.min(one.top),
            right: all.right.max(one.right),
            bottom: all.bottom.max(one.bottom),
        });
        let size = (all.wide() * THAN).max(all.high() * WIDER);
        let middle = one.middle();
        let away = |one: u16, other: u16| i64::from(one.abs_diff(other)).pow(2);
        (size, away(middle.0, first.0) + away(middle.1, first.1))
    })
}

fn area_at(left: i32, top: i32, (wide, high): (i32, i32)) -> Area {
    Area {
        left,
        top,
        right: left + wide,
        bottom: top + high,
    }
}

/// Where a room of this size can lie wall to wall with this one.
fn around(one: Area, size: (i32, i32)) -> [Area; 6] {
    let (wide, high) = size;
    [
        (one.right, one.top),
        (one.left - wide, one.top),
        (one.left, one.bottom),
        (one.right - wide, one.bottom),
        (one.left, one.top - high),
        (one.right - wide, one.top - high),
    ]
    .map(|(left, top)| area_at(left, top, size))
}
