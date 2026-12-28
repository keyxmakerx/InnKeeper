//! Lays the rooms of a house wall to wall, on a map that is not stored until the user
//! changes it.
//!
//! One room after the other, in the order in which the persona came to know them, and
//! none ever moves for a new one. Nothing is left free for what they do not know.

use std::collections::BTreeMap;

use inn_protocol::{MAP_LIMITS, MapDistance, MapGround, MapShape, MapSpot};
use sha2::{Digest, Sha256};

use super::ground::KnownPlace;
use super::room::Area;
use super::rooms::is_part_of;
use super::words::RoomKind;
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
fn id_from(from: Uuid, text: &str) -> Uuid {
    const KIND: u128 = 0x0000_0000_0000_f000_c000_0000_0000_0000;
    let hash = Sha256::digest([from.as_bytes(), text.as_bytes()].concat());
    let hash = hash.iter().take(16);
    let hash = hash.fold(0, |all, byte| all << 8 | u128::from(*byte));
    Uuid::from_u128((hash & !KIND) | (from.as_u128() & KIND))
}

/// The id of the map of a house that nobody has made one for.
pub(super) fn map_id(first: Uuid, house: &MapPlace) -> Uuid {
    id_from(first, &String::from(house.clone()))
}

/// The rooms that are drawn on such a map, with their houses.
pub(super) type InHouses<'a> = HashMap<&'a MapPlace, &'a MapPlace>;

/// The maps of the houses of which rooms are known. One that is stored under the same id
/// is given back with the new rooms on it. Whatever the user put somewhere stays there,
/// and so does a map of the house that they made themselves.
pub(super) fn houses<'a>(
    first: Uuid,
    all: &BTreeMap<Uuid, &StoryMap>,
    known: &[&'a KnownPlace],
    open: &HashSet<&MapPlace>,
) -> (Vec<StoryMap>, InHouses<'a>) {
    let mut made: Vec<StoryMap> = Vec::new();
    let mut inside = InHouses::new();
    for one in known {
        let Some(KnownRoom { house, kind }) = &one.room else {
            continue;
        };
        if !open.contains(&one.place) || !open.contains(house) || one.place == *house {
            continue;
        }
        let id = map_id(first, house);
        let is_in = |map: &StoryMap| map.inside.as_ref() == Some(house);
        let at = made.iter().position(is_in);
        let at = at.or_else(|| {
            // The house can be another place by now than when its map was stored.
            let is_laid_out = |map: &StoryMap| {
                map.id == id || map.spots.iter().any(|spot| is_part_of(&spot.place, house))
            };
            let map = match all.values().find(|map| is_in(map)) {
                Some(map) if is_laid_out(map) => (*map).clone(),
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
        if on(&made[at]) || (!is_elsewhere && add(&mut made[at], &one.place, *kind)) {
            inside.insert(&one.place, house);
        }
    }
    // Without a room there is nothing to see in it.
    made.retain(|map| !map.spots.is_empty() || all.contains_key(&map.id));
    (made, inside)
}

/// Whether there is room for it.
fn add(map: &mut StoryMap, place: &MapPlace, kind: RoomKind) -> bool {
    let floor = map.floor(Uuid::nil());
    let here = map
        .shapes
        .iter()
        .filter(|shape| map.floor(shape.floor) == floor);
    let built = here.filter(|shape| shape.ground.is_some() && !shape.line);
    let taken: Vec<Area> = built
        .map(|shape| match &shape.mask {
            Some(mask) => Area::of_mask(mask),
            None => Area::of(&shape.points),
        })
        .collect();
    let Some(area) = beside(&taken, wide(kind)) else {
        return false;
    };
    let text = String::from(place.clone());
    map.spots.push(MapSpot {
        place: place.clone(),
        at: area.middle(),
        floor,
    });
    map.shapes.push(MapShape {
        id: id_from(map.id, &text),
        ground: Some(match kind {
            RoomKind::Open => MapGround::Paved,
            _ => MapGround::Room,
        }),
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
    });
    true
}

/// The spot wall to wall with the others that keeps the house as compact as can be. The
/// first one lies in the middle. None if there is none on the map.
fn beside(taken: &[Area], wide: i32) -> Option<Area> {
    let far = MAP_LIMITS.far as i32;
    let at = |left: i32, top: i32| Area {
        left,
        top,
        right: left + wide,
        bottom: top + DEEP,
    };
    if taken.is_empty() {
        return Some(at((far - wide) / 2, (far - DEEP) / 2));
    }
    let around = taken.iter().flat_map(|one| {
        [
            at(one.right, one.top),
            at(one.left - wide, one.top),
            at(one.left, one.bottom),
            at(one.right - wide, one.bottom),
            at(one.left, one.top - DEEP),
            at(one.right - wide, one.top - DEEP),
        ]
    });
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
