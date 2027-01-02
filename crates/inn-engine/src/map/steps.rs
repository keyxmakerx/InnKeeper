//! Changes a map, step by step.
//!
//! Buttons, a finger, the list for screen readers and the assistant all go through
//! here. A step says what to do in words, such as "beside the well". Where there is
//! room for it is worked out here. Only a finger gives an exact spot.
//!
//! A step can only name what the person who changes the map sees. Something hidden
//! is not in the way of anything new either, because a gap would tell of it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::mem::take;

use inn_protocol::{
    MAP_LIMITS, MapBrush, MapCalled, MapDistance, MapFloor, MapGround, MapLook, MapMarker, MapMix,
    MapOwnThing, MapPlace, MapPoint, MapSettings, MapShape, MapSown, MapSpot, MapStairs,
    MapStairsKind, MapTheme, MapThing, MapThingKind, MapUsual, MapWay, MapWithin, Private,
    StoryMap, StoryProblem, first_map,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::ground::{Atlas, Ground, door_between};
use super::house::{is_laid_out, laid_out, room};
use super::paint::Cells;
use super::room::{Aim, Area, Floor, New, built, exact, is_inside, point, walls_of};
use super::rooms::renamed;
use crate::private_debug;

mod carry;
mod sow;

pub use carry::MapCarry;
pub use sow::{MapApart, MapArea};

/// Something on a map that can be picked.
#[derive(Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapItem {
    /// With its room or house, if it has one.
    Place(MapPlace),
    Shape(Uuid),
    Thing(Uuid),
    Stairs(Uuid),
    Marker(Uuid),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapSide {
    Middle,
    North,
    NorthEast,
    East,
    SouthEast,
    South,
    SouthWest,
    West,
    NorthWest,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapWhere {
    Anywhere,
    Beside(MapItem),
    /// As in "north of the well".
    Side(MapItem, MapSide),
    /// In a room, or on a piece of ground.
    In(MapItem),
    /// As in "in the east of the map".
    Part(MapSide),
    /// From a finger. Its middle goes there.
    Exactly(MapPoint),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapSize {
    Small,
    #[default]
    Usual,
    Large,
}

/// What a brush does with the ground.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapPaint {
    /// None for colour alone, or when wiping, to wipe away only that.
    pub ground: Option<MapGround>,
    pub form: String,
    pub colour: String,
    pub wipe: bool,
}

/// What else can be changed of something. What is left out stays as it is, and so
/// does what the thing does not have.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/", optional_fields = nullable)]
pub struct MapLooks {
    pub name: Option<String>,
    pub form: Option<String>,
    pub colour: Option<String>,
    pub theme: Option<String>,
    pub ground: Option<MapGround>,
    pub thing: Option<MapThingKind>,
    pub height: Option<i8>,
    pub width: Option<u16>,
    pub size: Option<u16>,
    pub tall: Option<u16>,
    pub turn: Option<u16>,
    /// Of a marker. It takes the place of `own`.
    pub sign: Option<String>,
    /// Of a marker too: something that the user made, in place of its sign.
    pub own: Option<Uuid>,
    pub note: Option<String>,
}

/// One change. Whatever is new gets its id from the caller, so that a later step can
/// name it and the same steps always give the same map.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub enum MapStep {
    /// Puts a place on this map, also one that was on another map, inside another
    /// place or taken off before.
    Place {
        place: MapPlace,
        at: MapWhere,
        floor: Uuid,
    },
    /// Into another place that has no map of its own, where it is one of a list.
    Inside {
        place: MapPlace,
        inside: MapPlace,
    },
    /// The one is the other from now on, wherever it is named: a loose place became
    /// a piece, or two names mean the same place.
    Become {
        place: MapPlace,
        now: MapPlace,
    },
    /// A piece of ground, a building or a room. If it is for a place, the place
    /// moves into it.
    Ground {
        id: Uuid,
        ground: MapGround,
        size: MapSize,
        place: Option<MapPlace>,
        at: MapWhere,
        floor: Uuid,
    },
    /// Walls for a place as the app lays them out, from one corner to the other. They
    /// take the place of others that the app laid, never of those that somebody drew.
    Room {
        id: Uuid,
        ground: MapGround,
        place: MapPlace,
        corners: [MapPoint; 2],
        floor: Uuid,
    },
    /// Ground or colour, or takes them away.
    Paint {
        id: Uuid,
        paint: MapPaint,
        area: MapArea,
        floor: Uuid,
        belongs: Option<MapPlace>,
    },
    /// A river, a road or a wall. Whatever it begins or ends at is not covered.
    Line {
        id: Uuid,
        ground: MapGround,
        from: MapWhere,
        to: MapWhere,
        /// 0 means the usual one.
        width: u16,
        floor: Uuid,
    },
    /// Many things at once, with some room between them.
    Scatter {
        id: Uuid,
        mix: Vec<MapMix>,
        area: MapArea,
        apart: MapApart,
        /// All of one size and turned the same way.
        alike: bool,
        floor: Uuid,
        belongs: Option<MapPlace>,
    },
    /// Takes off things that were scattered.
    Clear {
        area: MapArea,
        floor: Uuid,
    },
    /// Makes one of the scattered things a thing of its own, which can be picked.
    Lift {
        sown: Uuid,
        at: MapPoint,
        id: Uuid,
    },
    /// Keeps a mix for later, or changes one that was kept.
    Brush(MapBrush),
    TakeOffBrush(Uuid),
    Thing {
        id: Uuid,
        thing: MapThingKind,
        form: String,
        at: MapWhere,
        floor: Uuid,
    },
    Marker {
        id: Uuid,
        sign: String,
        at: MapWhere,
        floor: Uuid,
    },
    Stairs {
        id: Uuid,
        kind: MapStairsKind,
        at: MapWhere,
        /// At least two.
        floors: Vec<Uuid>,
    },
    Move {
        item: MapItem,
        to: MapWhere,
    },
    /// Of a room, a building or a piece of ground. Its top left corner stays.
    Stretch {
        shape: Uuid,
        wide: u16,
        high: u16,
    },
    /// Never deletes a place or its text. The story does not bring it back.
    TakeOff {
        item: MapItem,
    },
    /// Not of a place, because there is only one of each.
    Copy {
        item: MapItem,
        id: Uuid,
    },
    Look {
        item: MapItem,
        looks: MapLooks,
    },
    /// It shows only while the place does. None means always.
    Belongs {
        item: MapItem,
        place: Option<MapPlace>,
    },
    /// By a way. Two rooms that touch get their door back.
    Join {
        from: MapPlace,
        to: MapPlace,
        bends: Vec<MapPoint>,
    },
    /// Takes away the way or the door between them.
    Part {
        from: MapPlace,
        to: MapPlace,
    },
    Floor {
        id: Uuid,
        name: String,
        /// Next to this one.
        beside: Uuid,
        above: bool,
    },
    NameFloor {
        floor: Uuid,
        name: String,
    },
    /// Lays a picture under it, which was saved with this map before, or takes it
    /// away. It shows while the map's look is [`MapLook::Painted`].
    Picture {
        floor: Uuid,
        picture: Option<Uuid>,
    },
    /// With all that is on it but the places.
    CopyFloor {
        floor: Uuid,
        id: Uuid,
    },
    /// The places on it move to the floor below, or above if it is the lowest.
    TakeOffFloor {
        floor: Uuid,
    },
    /// Of the places that the steps before added or named: an AI thought of them, not
    /// the user. A name from the user takes that off again.
    Suggested(Vec<MapPlace>),
    /// These places stay without a description, or no longer. Only for a place that is
    /// nothing but a name.
    LeaveEmpty {
        places: Vec<MapPlace>,
        empty: bool,
    },
    /// Of the map itself.
    Map {
        name: Option<String>,
        distance: Option<MapDistance>,
        look: Option<MapLook>,
    },
    /// One of the app's themes, or the user's own.
    Theme(MapTheme),
    /// How a part of the theme looks on this map. An empty word means as before.
    Usual {
        part: String,
        form: Option<String>,
        colour: Option<String>,
    },
    /// A thing of the user's own, new or changed.
    Own(MapOwnThing),
    TakeOffOwn(Uuid),
    /// A map of this place. What was a list inside it lies on that map from then on.
    MapOf {
        place: MapPlace,
        id: Uuid,
        name: String,
    },
    /// A larger map around this one, which is then a map of this place on it.
    Around {
        place: MapPlace,
        id: Uuid,
        name: String,
    },
    /// The steps after this one are for that map. If it is not there, they are left out up
    /// to the next one of these.
    Go(Uuid),
    /// To another map, such as into a building or out of it.
    Carry(MapCarry),
    /// Everything gets smaller and closer to the middle, so that there is room around it.
    MakeRoom,
}

/// Why a step was left out. The others were done all the same.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapRefusal {
    /// It names something that is not there, or that is not seen.
    Unknown,
    /// The map or the story cannot hold more of this.
    Full,
    /// A place inside itself, the only floor, or something else that cannot be.
    Impossible,
}

/// Forms of things that stand in rooms. They are smaller than a tree or a house.
pub(super) const IN_ROOMS: [&str; 13] = [
    "table", "chair", "bed", "sofa", "hearth", "stove", "shelf", "cupboard", "counter", "bath",
    "chest", "crate", "console",
];

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Changed {
    pub settings: MapSettings,
    /// Only the maps that changed. Those are to be saved.
    pub maps: Vec<StoryMap>,
    /// Those of them that the app had laid out by itself until now. Their ids tell of the
    /// name of the house to whoever tries names, and the server sees the id of whatever
    /// is stored. So they have to be saved under a new, random one.
    pub houses: Vec<Uuid>,
    /// Which steps were left out, counted from 0.
    pub refused: Vec<(u32, MapRefusal)>,
}

private_debug!(MapItem, MapWhere, MapPaint, MapLooks, MapStep, Changed);

type Done = Result<(), MapRefusal>;

/// `seen` is what the person who changes the map has on their screen, and `map` the
/// one that they are looking at.
pub fn change(
    story: Uuid,
    settings: &MapSettings,
    maps: &[StoryMap],
    seen: &Atlas,
    map: Uuid,
    steps: &[MapStep],
) -> Changed {
    let mut desk = Desk::new(story, settings, maps, seen, map);
    let mut refused = Vec::new();
    for (number, step) in steps.iter().enumerate() {
        let before = desk.clone();
        let is_going = matches!(step, MapStep::Go(_));
        let done = match desk.is_lost && !is_going {
            true => Err(MapRefusal::Unknown),
            false => desk.take(step).and_then(|()| desk.check()),
        };
        if let Err(refusal) = done {
            desk = before;
            refused.push((number as u32, refusal));
        }
        if is_going {
            desk.is_lost = done.is_err();
        }
    }
    desk.forget_gone();
    // A house that was laid out by itself stays unstored until it is changed.
    let laid_out = seen.houses.iter().filter(|house| house.id != map);
    let was: HashMap<Uuid, &StoryMap> = maps
        .iter()
        .chain(laid_out)
        .map(|map| (map.id, map))
        .collect();
    let before = maps;
    let changed = desk
        .maps
        .into_values()
        .filter(|map| match was.get(&map.id) {
            Some(was) => *was != map,
            None => refused.len() < steps.len(),
        });
    let maps: Vec<StoryMap> = changed.collect();
    let is_stored = |id: Uuid| before.iter().any(|map| map.id == id);
    let laid_out = seen.houses.iter().map(|house| house.id);
    Changed {
        settings: desk.settings,
        houses: laid_out
            .filter(|id| !is_stored(*id) && maps.iter().any(|map| map.id == *id))
            .collect(),
        maps,
        refused,
    }
}

/// The maps while they are being changed.
#[derive(Clone)]
struct Desk<'a> {
    seen: &'a Atlas,
    /// The map that the steps are for is not there.
    is_lost: bool,
    settings: MapSettings,
    maps: BTreeMap<Uuid, StoryMap>,
    first: Uuid,
    /// The one that is being changed.
    map: Uuid,
    /// What can be seen, by place and by id.
    places: HashSet<MapPlace>,
    shown: HashSet<Uuid>,
    /// What the story and the maps knew before, and whether the persona was there.
    known: HashMap<MapPlace, bool>,
    /// Doors that came by themselves, with the two rooms.
    doors: Vec<(Uuid, MapPlace, MapPlace)>,
    /// Ways on this map as they were drawn.
    ways: Vec<(MapPlace, MapPlace, Vec<MapPoint>)>,
}

impl<'a> Desk<'a> {
    fn new(
        story: Uuid,
        settings: &MapSettings,
        maps: &[StoryMap],
        seen: &'a Atlas,
        map: Uuid,
    ) -> Self {
        let first = first_map(story);
        let mut desk = Self {
            seen,
            is_lost: false,
            settings: settings.clone(),
            maps: maps
                .iter()
                .chain(&seen.houses)
                .map(|map| (map.id, map.clone()))
                .collect(),
            first,
            map,
            places: HashSet::new(),
            shown: HashSet::new(),
            known: seen.known.clone(),
            doors: Vec::new(),
            ways: Vec::new(),
        };
        if map == first {
            desk.maps.entry(first).or_insert_with(|| blank(first, ""));
        }
        for ground in &seen.maps {
            desk.places
                .extend(ground.spots.iter().map(|spot| spot.place.clone()));
            desk.places
                .extend(ground.within.iter().map(|one| one.place.clone()));
            desk.shown.extend(ground.shapes.iter().map(|one| one.id));
            desk.shown.extend(ground.things.iter().map(|one| one.id));
            desk.shown.extend(ground.stairs.iter().map(|one| one.id));
            desk.shown.extend(ground.markers.iter().map(|one| one.id));
            desk.shown.extend(ground.sown.iter().map(|one| one.id));
            // The ground floor can have the same id on two maps.
            if ground.map == map {
                desk.shown.extend(ground.floors.iter().map(|one| one.id));
            }
            let rooms = ground
                .shapes
                .iter()
                .filter_map(|shape| Some((shape.id, shape.belongs.as_ref()?)));
            let rooms: Vec<_> = rooms.collect();
            let things: HashSet<Uuid> = ground.things.iter().map(|thing| thing.id).collect();
            for (at, (one, from)) in rooms.iter().enumerate() {
                for (other, to) in &rooms[at + 1..] {
                    let id = door_between(*one, *other);
                    if things.contains(&id) {
                        desk.doors.push((id, (*from).clone(), (*to).clone()));
                    }
                }
            }
        }
        // From the first change on, a place stays where it was drawn.
        let settled: HashSet<MapPlace> = desk
            .maps
            .values()
            .flat_map(|map| map.spots.iter().map(|spot| spot.place.clone()))
            .collect();
        let drawn = seen.maps.iter().find(|ground| ground.map == map);
        let ways = drawn.into_iter().flat_map(|ground| &ground.ways);
        desk.ways = ways
            .map(|way| (way.from.clone(), way.to.clone(), way.points.clone()))
            .collect();
        if let (Some(ground), Some(map)) = (drawn, desk.maps.get_mut(&map)) {
            settle_floors(map, ground);
            let new = ground.spots.iter();
            map.spots
                .extend(new.filter(|spot| !settled.contains(&spot.place)).cloned());
        }
        desk
    }

    fn check(&self) -> Done {
        if self.maps.len() > MAP_LIMITS.maps as usize {
            return Err(MapRefusal::Full);
        }
        checked(self.maps.get(&self.map).ok_or(MapRefusal::Unknown)?)
    }

    fn here(&mut self) -> Result<&mut StoryMap, MapRefusal> {
        self.maps.get_mut(&self.map).ok_or(MapRefusal::Unknown)
    }

    /// What of this map can be seen.
    fn visible(&self) -> Result<StoryMap, MapRefusal> {
        let mut map = self.maps.get(&self.map).ok_or(MapRefusal::Unknown)?.clone();
        map.spots.retain(|spot| self.places.contains(&spot.place));
        map.shapes.retain(|one| self.shown.contains(&one.id));
        map.things.retain(|one| self.shown.contains(&one.id));
        map.stairs.retain(|one| self.shown.contains(&one.id));
        map.markers.retain(|one| self.shown.contains(&one.id));
        map.sown.retain(|one| self.shown.contains(&one.id));
        Ok(map)
    }

    fn knows(&self, place: &MapPlace) -> Done {
        if self.places.contains(place) {
            Ok(())
        } else {
            Err(MapRefusal::Unknown)
        }
    }

    fn floor(&self, floor: Uuid) -> Result<Uuid, MapRefusal> {
        let map = self.maps.get(&self.map).ok_or(MapRefusal::Unknown)?;
        let there = if map.floors.is_empty() {
            floor.is_nil()
        } else {
            map.floors.iter().any(|one| one.id == floor)
        };
        if there {
            Ok(floor)
        } else {
            Err(MapRefusal::Unknown)
        }
    }

    fn take(&mut self, step: &MapStep) -> Done {
        match step {
            MapStep::Place { place, at, floor } => self.put(place, at, *floor),
            MapStep::Inside { place, inside } => self.put_inside(place, inside),
            MapStep::Become { place, now } => self.become_one(place, now),
            MapStep::Ground {
                id,
                ground,
                size,
                place,
                at,
                floor,
            } => self.add_ground(*id, *ground, *size, place.as_ref(), at, *floor),
            MapStep::Room {
                id,
                ground,
                place,
                corners,
                floor,
            } => self.lay_room(*id, *ground, place, corners, *floor),
            MapStep::Paint {
                id,
                paint,
                area,
                floor,
                belongs,
            } => {
                belongs.iter().try_for_each(|place| self.knows(place))?;
                let stroke = self.cells(area, *floor)?;
                if paint.wipe {
                    return self.wipe(paint, &stroke, *floor);
                }
                let mut stroke = stroke;
                if let MapArea::Around(item) = area {
                    self.keep_off_others(&mut stroke, item, *floor)?;
                    // No hole under the place itself.
                    if matches!(item, MapItem::Place(_)) {
                        stroke.add(&self.covered(&self.visible()?, item, *floor)?);
                    }
                }
                let from = match area {
                    MapArea::Stroke { points, .. } => points.first().copied(),
                    _ => stroke.middles().first().copied(),
                };
                let from = from.ok_or(MapRefusal::Impossible)?;
                self.paint(*id, paint, stroke, from, *floor, belongs.clone())
            }
            MapStep::Line {
                id,
                ground,
                from,
                to,
                width,
                floor,
            } => self.draw_line(&sow::Line {
                id: *id,
                ground: *ground,
                from,
                to,
                width: *width,
                floor: *floor,
            }),
            MapStep::Scatter {
                id,
                mix,
                area,
                apart,
                alike,
                floor,
                belongs,
            } => self.scatter(&sow::Scatter {
                id: *id,
                mix,
                area,
                apart: *apart,
                alike: *alike,
                floor: *floor,
                belongs: belongs.as_ref(),
            }),
            MapStep::Clear { area, floor } => self.clear(area, *floor),
            MapStep::Lift { sown, at, id } => self.lift(*sown, *at, *id),
            MapStep::Brush(brush) => {
                let first = self.first;
                let map = self.maps.entry(first).or_insert_with(|| blank(first, ""));
                match map.brushes.iter_mut().find(|one| one.id == brush.id) {
                    Some(old) => *old = brush.clone(),
                    None => map.brushes.push(brush.clone()),
                }
                checked(map)
            }
            MapStep::TakeOffBrush(id) => {
                let map = self.maps.get_mut(&self.first).ok_or(MapRefusal::Unknown)?;
                gone(&mut map.brushes, |one| one.id == *id)
            }
            MapStep::Thing {
                id,
                thing,
                form,
                at,
                floor,
            } => {
                let at = self.find(New::Thing, (150, 150), at, *floor, &[])?;
                let thing = MapThing {
                    id: *id,
                    thing: *thing,
                    form: form.clone().into(),
                    colour: Private::default(),
                    at,
                    size: if IN_ROOMS.contains(&&**form) { 80 } else { 100 },
                    tall: 100,
                    turn: 0,
                    floor: *floor,
                    belongs: None,
                };
                self.shown.insert(*id);
                self.here()?.things.push(thing);
                Ok(())
            }
            MapStep::Marker {
                id,
                sign,
                at,
                floor,
            } => {
                let at = self.find(New::Thing, (100, 150), at, *floor, &[])?;
                let marker = MapMarker {
                    id: *id,
                    sign: sign.clone().into(),
                    own: None,
                    colour: Private::default(),
                    note: Private::default(),
                    at,
                    floor: *floor,
                    belongs: None,
                };
                self.shown.insert(*id);
                self.here()?.markers.push(marker);
                Ok(())
            }
            MapStep::Stairs {
                id,
                kind,
                at,
                floors,
            } => {
                floors
                    .iter()
                    .try_for_each(|floor| self.floor(*floor).map(|_| ()))?;
                let lowest = *floors.first().ok_or(MapRefusal::Impossible)?;
                let at = self.find(New::Thing, (260, 260), at, lowest, &[])?;
                let stairs = MapStairs {
                    id: *id,
                    kind: *kind,
                    at,
                    floors: floors.clone(),
                    belongs: None,
                };
                self.shown.insert(*id);
                self.here()?.stairs.push(stairs);
                Ok(())
            }
            MapStep::Move { item, to } => self.move_to(item, to),
            MapStep::Stretch { shape, wide, high } => self.stretch(*shape, *wide, *high),
            MapStep::TakeOff { item } => self.take_off(item),
            MapStep::Copy { item, id } => self.copy(item, *id),
            MapStep::Look { item, looks } => self.look(item, looks),
            MapStep::Belongs { item, place } => {
                place.iter().try_for_each(|place| self.knows(place))?;
                self.sees(item)?;
                let trees = match item {
                    MapItem::Shape(id) => self.trees_of(*id, true)?,
                    _ => Vec::new(),
                };
                let map = self.here()?;
                let belongs = match item {
                    MapItem::Place(_) => return Err(MapRefusal::Impossible),
                    MapItem::Shape(id) => {
                        found(&mut map.shapes, |one| one.id == *id).map(|one| &mut one.belongs)
                    }
                    MapItem::Thing(id) => {
                        found(&mut map.things, |one| one.id == *id).map(|one| &mut one.belongs)
                    }
                    MapItem::Stairs(id) => {
                        found(&mut map.stairs, |one| one.id == *id).map(|one| &mut one.belongs)
                    }
                    MapItem::Marker(id) => {
                        found(&mut map.markers, |one| one.id == *id).map(|one| &mut one.belongs)
                    }
                };
                *belongs? = place.clone();
                let trees = map.sown.iter_mut().filter(|one| trees.contains(&one.id));
                trees.for_each(|one| one.belongs = place.clone());
                Ok(())
            }
            MapStep::Join { from, to, bends } => self.join(from, to, bends.clone(), false),
            MapStep::Part { from, to } => self.join(from, to, Vec::new(), true),
            MapStep::Floor {
                id,
                name,
                beside,
                above,
            } => {
                let at = self.index(*beside)?;
                self.shown.insert(*id);
                let floor = MapFloor {
                    id: *id,
                    name: name.clone().into(),
                    picture: None,
                };
                self.here()?.floors.insert(at + usize::from(*above), floor);
                Ok(())
            }
            MapStep::NameFloor { floor, name } => {
                let at = self.index(*floor)?;
                self.here()?.floors[at].name = name.clone().into();
                Ok(())
            }
            MapStep::Picture { floor, picture } => {
                let at = self.index(*floor)?;
                self.here()?.floors[at].picture = *picture;
                Ok(())
            }
            MapStep::CopyFloor { floor, id } => self.copy_floor(*floor, *id),
            MapStep::TakeOffFloor { floor } => self.take_off_floor(*floor),
            MapStep::Suggested(places) => self.suggest(places),
            MapStep::LeaveEmpty { places, empty } => self.leave_empty(places, *empty),
            MapStep::Map {
                name,
                distance,
                look,
            } => {
                let map = self.here()?;
                if let Some(name) = name {
                    map.name = name.clone().into();
                }
                map.distance = distance.unwrap_or(map.distance);
                map.look = look.unwrap_or(map.look);
                Ok(())
            }
            MapStep::Theme(theme) => {
                self.here()?.theme = theme.clone();
                Ok(())
            }
            MapStep::Usual { part, form, colour } => {
                let theme = &mut self.here()?.theme;
                for (list, word) in [(&mut theme.forms, form), (&mut theme.colours, colour)] {
                    let Some(word) = word else { continue };
                    list.retain(|one| one.part.expose() != part);
                    if !word.is_empty() {
                        list.push(MapUsual {
                            part: part.clone().into(),
                            word: word.clone().into(),
                        });
                    }
                }
                Ok(())
            }
            MapStep::Own(own) => {
                let first = self.first;
                let map = self.maps.entry(first).or_insert_with(|| blank(first, ""));
                match map.own.iter_mut().find(|one| one.id == own.id) {
                    Some(one) => *one = own.clone(),
                    None => map.own.push(own.clone()),
                }
                checked(map)
            }
            MapStep::TakeOffOwn(id) => {
                let map = self.maps.get_mut(&self.first).ok_or(MapRefusal::Unknown)?;
                let before = map.own.len();
                map.own.retain(|own| own.id != *id);
                if map.own.len() == before {
                    return Err(MapRefusal::Unknown);
                }
                Ok(())
            }
            MapStep::MapOf { place, id, name } => self.map_of(place, *id, name),
            MapStep::Around { place, id, name } => self.around(place, *id, name),
            MapStep::Go(map) => self.go(*map),
            MapStep::Carry(carry) => self.carry(carry),
            MapStep::MakeRoom => self.make_room(),
        }
    }

    /// Ground around one thing does not go under the places beside it.
    fn keep_off_others(&self, ground: &mut Cells, item: &MapItem, floor: Uuid) -> Done {
        let map = self.visible()?;
        let on = map.floor(floor);
        for spot in map.spots.iter().filter(|spot| map.floor(spot.floor) == on) {
            let place = MapItem::Place(spot.place.clone());
            let walls = walls_of(&map, &spot.place).map(|walls| MapItem::Shape(walls.id));
            let (area, _) = self.area(&map, &place)?;
            let (own, _) = self.area(&map, item)?;
            // Nor out of a building that it is in.
            if place == *item || walls.as_ref() == Some(item) || area.holds(own.middle()) {
                continue;
            }
            let mut under = Cells::new();
            under.each(|_, _, at| area.wider(40).holds(at));
            ground.wipe(&under);
        }
        Ok(())
    }

    /// Whether the person who changes the map sees this.
    fn sees(&self, item: &MapItem) -> Done {
        let shown = match item {
            MapItem::Place(place) => self.places.contains(place),
            MapItem::Shape(id) | MapItem::Thing(id) | MapItem::Stairs(id) | MapItem::Marker(id) => {
                self.shown.contains(id)
            }
        };
        if shown {
            Ok(())
        } else {
            Err(MapRefusal::Unknown)
        }
    }

    /// The room that something takes, and its floor.
    fn area(&self, map: &StoryMap, item: &MapItem) -> Result<(Area, Uuid), MapRefusal> {
        let shape = |shape: &MapShape| {
            let area = match &shape.mask {
                Some(mask) => Area::of_mask(mask),
                None => Area::of(&shape.points),
            };
            (area, shape.floor)
        };
        let area = match item {
            MapItem::Place(place) => {
                let spot = map.spots.iter().find(|spot| spot.place == *place);
                match walls_of(map, place) {
                    Some(walls) => Some(shape(walls)),
                    None => spot.map(|spot| (Area::around(spot.at, 460, 320), spot.floor)),
                }
            }
            MapItem::Shape(id) => map.shapes.iter().find(|one| one.id == *id).map(shape),
            MapItem::Thing(id) => {
                let thing = map.things.iter().find(|one| one.id == *id);
                thing.map(|one| (Area::around(one.at, 150, 150), one.floor))
            }
            MapItem::Stairs(id) => {
                let stairs = map.stairs.iter().find(|one| one.id == *id);
                stairs.map(|one| {
                    let floor = one.floors.first().copied().unwrap_or_default();
                    (Area::around(one.at, 260, 260), floor)
                })
            }
            MapItem::Marker(id) => {
                let marker = map.markers.iter().find(|one| one.id == *id);
                marker.map(|one| (Area::around(one.at, 100, 150), one.floor))
            }
        };
        area.ok_or(MapRefusal::Unknown)
    }

    fn aim(&self, map: &StoryMap, at: &MapWhere) -> Result<Aim, MapRefusal> {
        Ok(match at {
            MapWhere::Anywhere => Aim::Anywhere,
            MapWhere::Beside(item) => Aim::Beside(self.area(map, item)?.0),
            MapWhere::Side(item, side) => Aim::Side(self.area(map, item)?.0, *side),
            MapWhere::In(item) => Aim::Inside(self.area(map, item)?.0),
            MapWhere::Part(side) => Aim::Part(*side),
            MapWhere::Exactly(at) => Aim::Beside(Area::around(*at, 0, 0)),
        })
    }

    /// A free spot. What is put beside something in a room stays in that room.
    fn find(
        &self,
        new: New,
        (wide, high): (i32, i32),
        at: &MapWhere,
        floor: Uuid,
        moved: &[MapItem],
    ) -> Result<MapPoint, MapRefusal> {
        self.floor(floor)?;
        if let MapWhere::Exactly(at) = at {
            return Ok(*at);
        }
        let map = self.visible()?;
        let mut aim = self.aim(&map, at)?;
        let mut without = moved.to_vec();
        let around = match at {
            MapWhere::In(item) => Some(item.clone()),
            MapWhere::Beside(item) => {
                let middle = self.area(&map, item)?.0.middle();
                let room = map.shapes.iter().rev().find(|shape| {
                    shape.ground == Some(MapGround::Room)
                        && map.floor(shape.floor) == map.floor(floor)
                        && is_inside(&shape.points, middle)
                        && !moved.contains(&MapItem::Shape(shape.id))
                });
                room.map(|room| MapItem::Shape(room.id))
            }
            _ => None,
        };
        if let Some(around) = around {
            aim = Aim::Inside(self.area(&map, &around)?.0);
            if let MapItem::Place(place) = &around {
                without.extend(walls_of(&map, place).map(|walls| MapItem::Shape(walls.id)));
            }
            without.push(around);
        }
        let floor = Floor {
            map: &map,
            id: floor,
            without: &without,
        };
        Ok(floor.find(new, wide, high, aim))
    }

    fn put(&mut self, place: &MapPlace, at: &MapWhere, floor: Uuid) -> Done {
        // It cannot be on a map that lies in it.
        let mut around = Some(self.map);
        for _ in 0..=self.maps.len() {
            let inside = around.and_then(|id| self.maps.get(&id)?.inside.clone());
            if inside.as_ref() == Some(place) {
                return Err(MapRefusal::Impossible);
            }
            around = inside.and_then(|place| self.map_with(&place));
        }
        let at = self.find(
            New::Place,
            (460, 320),
            at,
            floor,
            &[MapItem::Place(place.clone())],
        )?;
        for map in self.maps.values_mut() {
            map.left_off.retain(|one| one != place);
            map.within.retain(|one| one.place != *place);
            map.spots.retain(|one| one.place != *place);
        }
        self.think_of(place)?;
        self.places.insert(place.clone());
        let spot = MapSpot {
            place: place.clone(),
            at,
            floor,
        };
        self.here()?.spots.push(spot);
        Ok(())
    }

    /// Remembers a new place as the user's own. Without this, whoever draws the map
    /// could not tell it from one that a message named and that is hidden or gone now.
    fn think_of(&mut self, place: &MapPlace) -> Done {
        if matches!(place, MapPlace::Piece(_)) || self.known.contains_key(place) {
            return Ok(());
        }
        let first = self.first;
        let blank = || blank(first, "");
        let map = self.maps.entry(first).or_insert_with(blank);
        if !map.thought_of.contains(place) {
            map.thought_of.push(place.clone());
        }
        checked(map)
    }

    fn suggest(&mut self, places: &[MapPlace]) -> Done {
        let Some(map) = self.maps.get_mut(&self.first) else {
            return Ok(());
        };
        for place in places {
            if map.thought_of.contains(place) && !map.suggested.contains(place) {
                map.suggested.push(place.clone());
            }
        }
        checked(map)
    }

    fn leave_empty(&mut self, places: &[MapPlace], empty: bool) -> Done {
        for place in places {
            self.knows(place)?;
            if matches!(place, MapPlace::Piece(_)) {
                return Err(MapRefusal::Impossible);
            }
        }
        let first = self.first;
        let map = self.maps.entry(first).or_insert_with(|| blank(first, ""));
        map.plain_left.retain(|one| !places.contains(one));
        if empty {
            map.plain_left.extend(places.iter().cloned());
        }
        checked(map)
    }

    /// A name that the story took back does not stay in the list either.
    fn forget_gone(&mut self) {
        let Some(mut left) = self
            .maps
            .get_mut(&self.first)
            .map(|map| take(&mut map.plain_left))
        else {
            return;
        };
        left.retain(|place| {
            let mut maps = self.maps.values();
            self.known.contains_key(place) || maps.any(|map| map.thought_of.contains(place))
        });
        if let Some(map) = self.maps.get_mut(&self.first) {
            map.plain_left = left;
        }
    }

    /// The map on which a place lies, or the outer one of the places that it is in.
    fn map_with(&self, place: &MapPlace) -> Option<Uuid> {
        let mut place = place;
        for _ in 0..=MAP_LIMITS.within {
            let mut maps = self.maps.values();
            if let Some(map) = maps.find(|map| map.spots.iter().any(|spot| spot.place == *place)) {
                return Some(map.id);
            }
            let mut within = self.maps.values().flat_map(|map| &map.within);
            place = &within.find(|one| one.place == *place)?.inside;
        }
        None
    }

    fn put_inside(&mut self, place: &MapPlace, inside: &MapPlace) -> Done {
        self.knows(place)?;
        self.knows(inside)?;
        let mut outer = Some(inside);
        for _ in 0..=MAP_LIMITS.within {
            if outer == Some(place) {
                return Err(MapRefusal::Impossible);
            }
            let within = self.maps.values().flat_map(|map| &map.within);
            outer = outer.and_then(|outer| {
                let mut within = within.filter(|one| one.place == *outer);
                within.next().map(|one| &one.inside)
            });
        }
        let home = self.map_with(inside).unwrap_or(self.map);
        for map in self.maps.values_mut() {
            map.within.retain(|one| one.place != *place);
            map.spots.retain(|one| one.place != *place);
            map.left_off.retain(|one| one != place);
        }
        let map = self.maps.get_mut(&home).ok_or(MapRefusal::Unknown)?;
        map.within.push(MapWithin {
            place: place.clone(),
            inside: inside.clone(),
        });
        checked(map)
    }

    fn become_one(&mut self, place: &MapPlace, now: &MapPlace) -> Done {
        self.knows(place)?;
        if place == now {
            return Ok(());
        }
        let there = |map: &StoryMap| {
            map.spots.iter().any(|spot| spot.place == *now)
                || map.within.iter().any(|one| one.place == *now)
        };
        // If both are on a map, the other one stays where it is.
        let both = self.maps.values().any(there);
        let swap = |one: &mut MapPlace| {
            if one == place {
                *one = now.clone();
            } else if let Some(room) = renamed(one, place, now) {
                *one = room;
            }
        };
        for map in self.maps.values_mut() {
            if both {
                map.spots.retain(|spot| spot.place != *place);
                map.within.retain(|one| one.place != *place);
            }
            map.inside.iter_mut().for_each(swap);
            map.spots.iter_mut().for_each(|one| swap(&mut one.place));
            map.called.retain(|one| one.place != *place);
            // A piece says by itself who knows it.
            match now {
                MapPlace::Loose(_) if !map.thought_of.contains(now) => {
                    map.thought_of.iter_mut().for_each(swap);
                }
                _ => map.thought_of.retain(|one| one != place),
            }
            // Under another name it counts by who thought of that one.
            map.suggested.retain(|one| one != place);
            match now {
                MapPlace::Loose(_) if !map.plain_left.contains(now) => {
                    map.plain_left.iter_mut().for_each(swap);
                }
                _ => map.plain_left.retain(|one| one != place),
            }
            for one in &mut map.within {
                swap(&mut one.place);
                swap(&mut one.inside);
            }
            map.within.retain(|one| one.place != one.inside);
            map.left_off.retain(|one| one != now);
            for way in &mut map.ways {
                swap(&mut way.from);
                swap(&mut way.to);
            }
            let mut ends: Vec<[MapPlace; 2]> = Vec::new();
            map.ways.retain(|way| {
                let both = [way.from.clone(), way.to.clone()];
                let back = [way.to.clone(), way.from.clone()];
                let new = way.from != way.to && !ends.contains(&both) && !ends.contains(&back);
                ends.push(both);
                new
            });
            let shapes = map.shapes.iter_mut().map(|one| &mut one.belongs);
            let things = map.things.iter_mut().map(|one| &mut one.belongs);
            let stairs = map.stairs.iter_mut().map(|one| &mut one.belongs);
            let sown = map.sown.iter_mut().map(|one| &mut one.belongs);
            let markers = map.markers.iter_mut().map(|one| &mut one.belongs);
            let all = shapes
                .chain(things)
                .chain(stairs)
                .chain(sown)
                .chain(markers);
            all.flatten().for_each(swap);
            checked(map)?;
        }
        for home in &mut self.settings.homes {
            swap(&mut home.place);
        }
        self.places.remove(place);
        self.places.insert(now.clone());
        Ok(())
    }

    fn add_ground(
        &mut self,
        id: Uuid,
        ground: MapGround,
        size: MapSize,
        place: Option<&MapPlace>,
        at: &MapWhere,
        floor: Uuid,
    ) -> Done {
        self.floor(floor)?;
        let (wide, high) = match (ground, size) {
            (MapGround::Room, MapSize::Small) => (480, 420),
            (MapGround::Room, MapSize::Usual) => (720, 560),
            (MapGround::Room, MapSize::Large) => (1_200, 840),
            (MapGround::Wall, MapSize::Small) => (400, 60),
            (MapGround::Wall, MapSize::Usual) => (800, 60),
            (MapGround::Wall, MapSize::Large) => (1_600, 60),
            (MapGround::Building, MapSize::Small) => (360, 300),
            (MapGround::Building, MapSize::Usual) => (560, 440),
            (MapGround::Building, MapSize::Large) => (900, 640),
            (_, MapSize::Small) => (500, 400),
            (_, MapSize::Usual) => (1_000, 800),
            (_, MapSize::Large) => (2_000, 1_500),
        };
        let mut shape = MapShape {
            id,
            ground: Some(ground),
            points: Vec::new(),
            mask: None,
            line: false,
            width: 0,
            height: 0,
            name: Private::default(),
            form: Private::default(),
            colour: Private::default(),
            theme: Private::default(),
            floor,
            belongs: place.cloned(),
        };
        // A place that is there already gets its walls around it.
        let own = place.map(|place| MapItem::Place(place.clone()));
        let own: Vec<MapItem> = own.into_iter().collect();
        let area = match (ground, at) {
            (_, MapWhere::Exactly(at)) => Area::around(*at, wide, high),
            (MapGround::Room, _) => {
                let map = self.visible()?;
                let aim = self.aim(&map, at)?;
                let floor = Floor {
                    map: &map,
                    id: floor,
                    without: &own,
                };
                floor.find_for_room(wide, high, aim)
            }
            _ => self.free_ground(ground, (wide, high), at, floor, &own)?,
        };
        if ground == MapGround::Wall {
            let middle = i32::from(area.middle().1);
            shape.points = vec![point(area.left, middle), point(area.right, middle)];
            shape.line = true;
        } else if built(Some(ground)) || self.is_room(at) {
            shape.points = area.corners().to_vec();
        } else {
            shape.points = area.round();
        }
        if let Some(place) = place {
            if walls_of(self.here()?, place).is_some() && built(Some(ground)) {
                return Err(MapRefusal::Impossible);
            }
            self.put(place, &MapWhere::Exactly(area.middle()), floor)?;
        }
        self.shown.insert(id);
        let in_room = self.is_room(at).then(|| area.middle());
        self.lay(shape, in_room)
    }

    /// Room for a piece of ground or a building. It is smaller rather than on something
    /// else.
    fn free_ground(
        &self,
        ground: MapGround,
        (wide, high): (i32, i32),
        at: &MapWhere,
        floor: Uuid,
        own: &[MapItem],
    ) -> Result<Area, MapRefusal> {
        let new = New::Ground(ground);
        if matches!(at, MapWhere::In(_)) || ground == MapGround::Wall {
            let middle = self.find(new, (wide, high), at, floor, own)?;
            return Ok(Area::around(middle, wide, high));
        }
        let map = self.visible()?;
        let aim = self.aim(&map, at)?;
        let on = Floor {
            map: &map,
            id: self.floor(floor)?,
            without: own,
        };
        let least = if built(Some(ground)) { 3 } else { 1 };
        let aims = std::iter::once(aim).chain(aim.near());
        let free = aims.flat_map(|aim| (least..=4).rev().map(move |part| (aim, part)));
        let mut free = free.filter_map(|(aim, part)| {
            let (wide, high) = (wide * part / 4, high * part / 4);
            Some(Area::around(
                on.find_free(new, wide, high, aim)?,
                wide,
                high,
            ))
        });
        free.next().ok_or(MapRefusal::Full)
    }

    fn lay_room(
        &mut self,
        id: Uuid,
        ground: MapGround,
        place: &MapPlace,
        [from, to]: &[MapPoint; 2],
        floor: Uuid,
    ) -> Done {
        const LEAST: u16 = 200;
        let floor = self.floor(floor)?;
        if to.0 < from.0.saturating_add(LEAST) || to.1 < from.1.saturating_add(LEAST) {
            return Err(MapRefusal::Impossible);
        }
        let area = Area {
            left: from.0.into(),
            top: from.1.into(),
            right: to.0.into(),
            bottom: to.1.into(),
        };
        let here = self.here()?;
        let own = |shape: &MapShape| shape.belongs.as_ref() == Some(place);
        let (laid, drawn): (Vec<&MapShape>, Vec<&MapShape>) = here
            .shapes
            .iter()
            .filter(|shape| own(shape))
            .partition(|shape| is_laid_out(shape.id));
        if !drawn.is_empty() {
            return Err(MapRefusal::Impossible);
        }
        // The same walls, elsewhere.
        let id = laid.first().map_or(laid_out(id), |shape| shape.id);
        here.shapes.retain(|shape| !own(shape));
        self.put(place, &MapWhere::Exactly(area.middle()), floor)?;
        self.shown.insert(id);
        self.lay(room(id, ground, area, floor, place), None)
    }

    /// What lies in a room is as square as the room.
    fn is_room(&self, at: &MapWhere) -> bool {
        let MapWhere::In(MapItem::Shape(id)) = at else {
            return matches!(at, MapWhere::In(MapItem::Place(_)));
        };
        self.maps.get(&self.map).is_some_and(|map| {
            let mut shapes = map.shapes.iter();
            shapes.any(|one| one.id == *id && one.ground == Some(MapGround::Room))
        })
    }

    /// Below what is built, unless it was put down in a room.
    fn lay(&mut self, shape: MapShape, from: Option<MapPoint>) -> Done {
        let map = self.here()?;
        let in_a_room = from.is_some_and(|from| {
            map.shapes.iter().any(|room| {
                room.ground == Some(MapGround::Room)
                    && room.floor == shape.floor
                    && is_inside(&room.points, from)
            })
        });
        let first = map.shapes.iter().position(|one| built(one.ground));
        match first {
            Some(first) if !built(shape.ground) && !in_a_room => map.shapes.insert(first, shape),
            _ => map.shapes.push(shape),
        }
        Ok(())
    }

    fn paint(
        &mut self,
        id: Uuid,
        paint: &MapPaint,
        mut stroke: Cells,
        from: MapPoint,
        floor: Uuid,
        belongs: Option<MapPlace>,
    ) -> Done {
        if built(paint.ground) {
            return Err(MapRefusal::Impossible);
        }
        let shown = self.shown.clone();
        let map = self.here()?;
        let floor_of = |shape: &MapShape| map.floor(shape.floor) == map.floor(floor);
        let reach = stroke.area();
        // A stroke becomes a part of the topmost ground that it touches.
        let touched = map.shapes.iter().enumerate().rev().find_map(|(at, shape)| {
            let ground = shown.contains(&shape.id)
                && floor_of(shape)
                && !built(shape.ground)
                && reach.is_some_and(|reach| ground_box(shape).meets(reach));
            let cells = ground.then(|| Cells::of(shape))?;
            cells.touches(&stroke).then_some((at, cells))
        });
        if let Some((at, cells)) = touched {
            let shape = &mut map.shapes[at];
            let same = shape.ground == paint.ground
                && *shape.form.expose() == paint.form
                && *shape.colour.expose() == paint.colour
                && shape.belongs == belongs
                && shape.height == 0
                && shape.theme.expose().is_empty()
                && shape.name.expose().is_empty();
            if same {
                stroke.add(&cells);
                painted(shape, &stroke);
                return Ok(());
            }
        }
        let mask = stroke.mask();
        let shape = MapShape {
            id,
            ground: paint.ground,
            points: Vec::new(),
            mask,
            line: false,
            width: 0,
            height: 0,
            name: Private::default(),
            form: paint.form.clone().into(),
            colour: paint.colour.clone().into(),
            theme: Private::default(),
            floor,
            belongs,
        };
        self.shown.insert(id);
        self.lay(shape, Some(from))
    }

    /// Takes away the ground under the finger, or only the colour on it.
    fn wipe(&mut self, paint: &MapPaint, stroke: &Cells, floor: Uuid) -> Done {
        let shown = self.shown.clone();
        let map = self.here()?;
        let floor = map.floor(floor);
        let on: Vec<bool> = map
            .shapes
            .iter()
            .map(|shape| map.floor(shape.floor) == floor)
            .collect();
        let mut on = on.into_iter();
        let reach = stroke.area();
        map.shapes.retain_mut(|shape| {
            let kind = !built(shape.ground) && (paint.ground.is_some() || shape.ground.is_none());
            if !on.next().unwrap_or(false) || !kind || !shown.contains(&shape.id) {
                return true;
            }
            // Far quicker than comparing every cell of the map.
            if !reach.is_some_and(|reach| ground_box(shape).meets(reach)) {
                return true;
            }
            let mut cells = Cells::of(shape);
            if !cells.meets(stroke) {
                return true;
            }
            cells.wipe(stroke);
            painted(shape, &cells)
        });
        Ok(())
    }

    fn move_to(&mut self, item: &MapItem, to: &MapWhere) -> Done {
        self.sees(item)?;
        let map = self.visible()?;
        // A door that came by itself becomes one of the user's own.
        if let MapItem::Thing(id) = item
            && let Some((_, from, other)) = self.doors.iter().find(|(door, ..)| door == id)
        {
            let (from, other, id) = (from.clone(), other.clone(), *id);
            let floor = self.area(&map, &MapItem::Place(from.clone()))?.1;
            self.join(&from, &other, Vec::new(), true)?;
            self.doors.retain(|(door, ..)| *door != id);
            let step = MapStep::Thing {
                id,
                thing: MapThingKind::Door,
                form: String::new(),
                at: to.clone(),
                floor,
            };
            return self.take(&step);
        }
        let (area, floor) = self.area(&map, item)?;
        let mut moved = vec![item.clone()];
        let walls = match item {
            MapItem::Place(place) => walls_of(&map, place).map(|walls| walls.id),
            MapItem::Shape(id) => Some(*id),
            _ => None,
        };
        let walls = walls.and_then(|id| map.shapes.iter().find(|shape| shape.id == id));
        if let Some(walls) = walls {
            moved.push(MapItem::Shape(walls.id));
            moved.extend(walls.belongs.iter().cloned().map(MapItem::Place));
        }
        let (wide, high) = (area.wide(), area.high());
        let is_room = walls.is_some_and(|walls| walls.ground == Some(MapGround::Room));
        let there = if let (true, false) = (is_room, matches!(to, MapWhere::Exactly(_))) {
            let without = &moved;
            let aim = self.aim(&map, to)?;
            let floor = Floor {
                map: &map,
                id: floor,
                without,
            };
            floor.find_for_room(wide, high, aim)
        } else {
            let new = match (item, walls) {
                (_, Some(walls)) => New::Ground(walls.ground.unwrap_or(MapGround::Ground)),
                (MapItem::Place(_), None) => New::Place,
                _ => New::Thing,
            };
            let middle = self.find(new, (wide, high), to, floor, &moved)?;
            let area = Area::around(middle, wide, high);
            // Walls stay on the map. A spot may be at its very edge.
            let area = if walls.is_some() {
                area.on_the_map()
            } else {
                area
            };
            let floor = Floor {
                map: &map,
                id: floor,
                without: &moved,
            };
            let area = if is_room { floor.snap(area) } else { area };
            match to {
                MapWhere::Exactly(_) => floor.beside_others(new, area),
                _ => area,
            }
        };
        let by = (there.left - area.left, there.top - area.top);
        let shift = |at: MapPoint| point(i32::from(at.0) + by.0, i32::from(at.1) + by.1);
        if let Some(walls) = walls.cloned() {
            let back = |at: MapPoint| exact(i32::from(at.0) - by.0, i32::from(at.1) - by.1);
            return self.shift(&walls, shift, back);
        }
        let map = self.here()?;
        match item {
            MapItem::Place(place) => {
                let spot = found(&mut map.spots, |spot| spot.place == *place)?;
                spot.at = there.middle();
            }
            MapItem::Thing(id) => {
                found(&mut map.things, |one| one.id == *id)?.at = there.middle();
            }
            MapItem::Stairs(id) => {
                found(&mut map.stairs, |one| one.id == *id)?.at = there.middle();
            }
            MapItem::Marker(id) => {
                found(&mut map.markers, |one| one.id == *id)?.at = there.middle();
            }
            MapItem::Shape(_) => {}
        }
        Ok(())
    }

    /// Moves a piece of ground. A room or a building takes along what is in it, also
    /// what cannot be seen.
    fn shift(
        &mut self,
        walls: &MapShape,
        shift: impl Fn(MapPoint) -> MapPoint,
        back: impl Fn(MapPoint) -> Option<MapPoint>,
    ) -> Done {
        let trees = self.trees_of(walls.id, false)?;
        let map = self.here()?;
        let floor = map.floor(walls.floor);
        let floors: Vec<Uuid> = map.floors.iter().map(|floor| floor.id).collect();
        let on = |id: Uuid| {
            let known = floors.is_empty() || floors.contains(&id);
            (if known { id } else { floors[0] }) == floor || floors.is_empty()
        };
        let takes = matches!(walls.ground, Some(MapGround::Room | MapGround::Building));
        let inside = |at: MapPoint| takes && !walls.line && is_inside(&walls.points, at);
        for spot in &mut map.spots {
            let own = takes && Some(&spot.place) == walls.belongs.as_ref();
            if own || (on(spot.floor) && inside(spot.at)) {
                spot.at = shift(spot.at);
            }
        }
        for thing in map.things.iter_mut().filter(|one| on(one.floor)) {
            if inside(thing.at) {
                thing.at = shift(thing.at);
            }
        }
        for stairs in &mut map.stairs {
            if stairs.floors.iter().any(|floor| on(*floor)) && inside(stairs.at) {
                stairs.at = shift(stairs.at);
            }
        }
        for marker in map.markers.iter_mut().filter(|one| on(one.floor)) {
            if inside(marker.at) {
                marker.at = shift(marker.at);
            }
        }
        for sown in map.sown.iter_mut().filter(|one| on(one.floor)) {
            if trees.contains(&sown.id) || sown.laid.iter().all(|one| inside(one.at())) {
                for one in &mut sown.laid {
                    let MapPoint(x, y) = shift(one.at());
                    (one.0, one.1) = (x, y);
                }
            }
        }
        for shape in map.shapes.iter_mut().filter(|one| on(one.floor)) {
            let within = !shape.points.is_empty() && shape.points.iter().all(|at| inside(*at));
            if shape.id == walls.id || within {
                if shape.mask.is_some() {
                    let cells = Cells::of(shape).moved(&back);
                    painted(shape, &cells);
                }
                shape.points.iter_mut().for_each(|at| *at = shift(*at));
            }
        }
        Ok(())
    }

    fn stretch(&mut self, id: Uuid, wide: u16, high: u16) -> Done {
        const LEAST: i32 = 200;
        self.sees(&MapItem::Shape(id))?;
        let map = self.visible()?;
        let shape = map.shapes.iter().find(|shape| shape.id == id);
        let shape = shape.ok_or(MapRefusal::Unknown)?.clone();
        let (area, floor) = self.area(&map, &MapItem::Shape(id))?;
        let far = MAP_LIMITS.far as i32;
        let mut new = Area {
            right: (area.left + i32::from(wide).max(LEAST)).min(far),
            bottom: (area.top + i32::from(high).max(LEAST)).min(far),
            ..area
        };
        if shape.ground == Some(MapGround::Room) {
            let moved = [MapItem::Shape(id)];
            let floor = Floor {
                map: &map,
                id: floor,
                without: &moved,
            };
            new = floor.snap_corner(new);
        }
        let scale = |at: MapPoint, was: Area, now: Area| {
            let part = |at: u16, from: i32, was: i32, now: i32| {
                from + (i32::from(at) - from) * now / was.max(1)
            };
            point(
                part(at.0, area.left, was.wide(), now.wide()),
                part(at.1, area.top, was.high(), now.high()),
            )
        };
        let changed = found(&mut self.here()?.shapes, |shape| shape.id == id)?;
        if changed.mask.is_some() {
            let cells = Cells::of(changed).moved(|at| Some(scale(at, new, area)));
            painted(changed, &cells);
        }
        changed
            .points
            .iter_mut()
            .for_each(|at| *at = scale(*at, area, new));
        let (ground, points) = (changed.ground, changed.points.clone());
        if let (true, Some(place)) = (built(ground), shape.belongs) {
            let spot = found(&mut self.here()?.spots, |spot| spot.place == place);
            // It stays unless the wall went over it.
            if let Ok(spot) = spot
                && !is_inside(&points, spot.at)
            {
                spot.at = new.middle();
            }
        }
        Ok(())
    }

    fn take_off(&mut self, item: &MapItem) -> Done {
        self.sees(item)?;
        if let MapItem::Thing(id) = item
            && let Some((_, from, to)) = self.doors.iter().find(|(door, ..)| door == id)
        {
            let (from, to) = (from.clone(), to.clone());
            return self.join(&from, &to, Vec::new(), true);
        }
        let trees = match item {
            MapItem::Shape(id) => self.trees_of(*id, false)?,
            _ => Vec::new(),
        };
        let here = self.here()?;
        match item {
            MapItem::Shape(id) => {
                here.sown.retain(|one| !trees.contains(&one.id));
                return gone(&mut here.shapes, |one| one.id == *id);
            }
            MapItem::Thing(id) => return gone(&mut here.things, |one| one.id == *id),
            MapItem::Stairs(id) => return gone(&mut here.stairs, |one| one.id == *id),
            MapItem::Marker(id) => return gone(&mut here.markers, |one| one.id == *id),
            MapItem::Place(_) => {}
        }
        let MapItem::Place(place) = item else {
            return Ok(());
        };
        let belongs = Some(place.clone());
        for map in self.maps.values_mut() {
            map.spots.retain(|one| one.place != *place);
            map.within
                .retain(|one| one.place != *place && one.inside != *place);
            map.ways
                .retain(|way| way.from != *place && way.to != *place);
            map.called.retain(|one| one.place != *place);
            map.plain_left.retain(|one| one != place);
            map.shapes.retain(|one| one.belongs != belongs);
            map.things.retain(|one| one.belongs != belongs);
            map.stairs.retain(|one| one.belongs != belongs);
            map.sown.retain(|one| one.belongs != belongs);
            map.markers.retain(|one| one.belongs != belongs);
            if map.inside == belongs {
                map.inside = None;
            }
        }
        self.places.remove(place);
        self.here()?.left_off.push(place.clone());
        Ok(())
    }

    fn copy(&mut self, item: &MapItem, id: Uuid) -> Done {
        self.sees(item)?;
        let (area, floor) = self.area(&self.visible()?, item)?;
        let beside = MapWhere::Beside(item.clone());
        let trees = match item {
            MapItem::Shape(id) => self.trees_of(*id, false)?,
            _ => Vec::new(),
        };
        let map = self.here()?;
        match item {
            MapItem::Place(_) => return Err(MapRefusal::Impossible),
            MapItem::Shape(one) => {
                let mut shape = found(&mut map.shapes, |shape| shape.id == *one)?.clone();
                shape.id = id;
                // The copy of a room is a room without a place of its own.
                if built(shape.ground) {
                    shape.belongs = None;
                }
                // Put aside, so that only the copy moves.
                let (trees, rest) = take(&mut map.sown)
                    .into_iter()
                    .partition::<Vec<_>, _>(|one| trees.contains(&one.id));
                map.sown = rest;
                self.shown.insert(id);
                self.lay(shape, Some(area.middle()))?;
                self.move_to(&MapItem::Shape(id), &beside)?;
                if trees.is_empty() {
                    return Ok(());
                }
                let there = self.area(&self.visible()?, &MapItem::Shape(id))?.0;
                let by = (there.left - area.left, there.top - area.top);
                for mut one in trees.clone() {
                    one.id = Uuid::from_u128(one.id.as_u128() ^ id.as_u128());
                    for laid in &mut one.laid {
                        let at = laid.at();
                        let at = point(i32::from(at.0) + by.0, i32::from(at.1) + by.1);
                        (laid.0, laid.1) = (at.0, at.1);
                    }
                    self.shown.insert(one.id);
                    self.here()?.sown.push(one);
                }
                self.here()?.sown.extend(trees);
                return Ok(());
            }
            MapItem::Thing(one) => {
                let mut thing = found(&mut map.things, |thing| thing.id == *one)?.clone();
                thing.id = id;
                thing.at = self.find(New::Thing, (150, 150), &beside, floor, &[])?;
                self.here()?.things.push(thing);
            }
            MapItem::Stairs(one) => {
                let mut stairs = found(&mut map.stairs, |stairs| stairs.id == *one)?.clone();
                stairs.id = id;
                stairs.at = self.find(New::Thing, (260, 260), &beside, floor, &[])?;
                self.here()?.stairs.push(stairs);
            }
            MapItem::Marker(one) => {
                let mut marker = found(&mut map.markers, |marker| marker.id == *one)?.clone();
                marker.id = id;
                marker.at = self.find(New::Thing, (100, 150), &beside, floor, &[])?;
                self.here()?.markers.push(marker);
            }
        }
        self.shown.insert(id);
        Ok(())
    }

    /// Gives a place without a piece another name. One that the story named goes on
    /// with that name, or it would come back as a second place.
    fn call(&mut self, place: &MapPlace, name: &str) -> Done {
        let now = MapPlace::loose(name);
        // The name of a piece is not the map's to change.
        if matches!(place, MapPlace::Piece(_)) || (now != *place && self.places.contains(&now)) {
            return Err(MapRefusal::Impossible);
        }
        let first = self.first;
        let own = self.maps.get(&first);
        let own = own.is_some_and(|map| map.thought_of.contains(place));
        let been = self.known.get(place).is_some_and(|been| *been);
        if now != *place && (!own || been) {
            return Err(MapRefusal::Impossible);
        }
        self.become_one(place, &now)?;
        let blank = || blank(first, "");
        let map = self.maps.entry(first).or_insert_with(blank);
        map.suggested.retain(|one| *one != now);
        let called = &mut map.called;
        called.retain(|one| one.place != now);
        called.push(MapCalled {
            place: now,
            name: name.to_owned().into(),
        });
        // Only the map that is being changed is checked otherwise.
        checked(&self.maps[&first])
    }

    fn look(&mut self, item: &MapItem, looks: &MapLooks) -> Done {
        let set = |old: &mut Private<String>, new: &Option<String>| {
            if let Some(new) = new {
                *old = new.clone().into();
            }
        };
        self.sees(item)?;
        if let (MapItem::Place(place), Some(name)) = (item, &looks.name) {
            self.call(place, name)?;
            let place = MapPlace::loose(name);
            let rest = MapLooks {
                name: None,
                ..looks.clone()
            };
            if rest == MapLooks::default() {
                return Ok(());
            }
            return self.look(&MapItem::Place(place), &rest);
        }
        let map = self.here()?;
        match item {
            MapItem::Shape(id) => {
                let shape = found(&mut map.shapes, |one| one.id == *id)?;
                set(&mut shape.name, &looks.name);
                set(&mut shape.form, &looks.form);
                set(&mut shape.colour, &looks.colour);
                set(&mut shape.theme, &looks.theme);
                shape.ground = looks.ground.or(shape.ground);
                shape.height = looks.height.unwrap_or(shape.height);
                shape.width = looks.width.unwrap_or(shape.width);
            }
            MapItem::Thing(id) => {
                let thing = found(&mut map.things, |one| one.id == *id)?;
                set(&mut thing.form, &looks.form);
                set(&mut thing.colour, &looks.colour);
                thing.thing = looks.thing.unwrap_or(thing.thing);
                thing.size = looks.size.unwrap_or(thing.size);
                thing.tall = looks.tall.unwrap_or(thing.tall);
                thing.turn = looks.turn.unwrap_or(thing.turn);
            }
            MapItem::Marker(id) => {
                let marker = found(&mut map.markers, |one| one.id == *id)?;
                set(&mut marker.sign, &looks.sign);
                if looks.sign.is_some() || looks.own.is_some() {
                    marker.own = looks.own;
                }
                set(&mut marker.colour, &looks.colour);
                set(&mut marker.note, &looks.note);
            }
            // Its walls, which are what shows of it.
            MapItem::Place(place) => {
                let walls = walls_of(map, place).ok_or(MapRefusal::Impossible)?.id;
                return self.look(&MapItem::Shape(walls), looks);
            }
            MapItem::Stairs(_) => return Err(MapRefusal::Impossible),
        }
        Ok(())
    }

    fn join(&mut self, from: &MapPlace, to: &MapPlace, bends: Vec<MapPoint>, gone: bool) -> Done {
        self.knows(from)?;
        self.knows(to)?;
        if from == to {
            return Err(MapRefusal::Impossible);
        }
        let map = self.here()?;
        let ends = [(from, to), (to, from)];
        map.ways.retain(|way| !ends.contains(&(&way.from, &way.to)));
        map.ways.push(MapWay {
            from: from.clone(),
            to: to.clone(),
            bends,
            gone,
        });
        Ok(())
    }

    /// Which floor this is, counted from the lowest. A map without a list of floors
    /// gets one.
    fn index(&mut self, floor: Uuid) -> Result<usize, MapRefusal> {
        self.floor(floor)?;
        let map = self.here()?;
        if map.floors.is_empty() {
            map.floors.push(MapFloor::default());
        }
        let mut floors = map.floors.iter();
        floors
            .position(|one| one.id == floor)
            .ok_or(MapRefusal::Unknown)
    }

    fn copy_floor(&mut self, floor: Uuid, id: Uuid) -> Done {
        let at = self.index(floor)?;
        let shown = self.shown.clone();
        let map = self.here()?;
        let mut new = MapFloor {
            id,
            ..map.floors[at].clone()
        };
        new.picture = None;
        new.name = Private::default();
        map.floors.insert(at + 1, new);
        let copy = |one: Uuid| Uuid::from_u128(one.as_u128() ^ id.as_u128());
        let mut ids = vec![id];
        let shapes: Vec<MapShape> = map
            .shapes
            .iter()
            .filter(|one| map.floor(one.floor) == floor && shown.contains(&one.id))
            .map(|one| MapShape {
                id: copy(one.id),
                floor: id,
                belongs: one.belongs.clone().filter(|_| !built(one.ground)),
                ..one.clone()
            })
            .collect();
        let things: Vec<MapThing> = map
            .things
            .iter()
            .filter(|one| map.floor(one.floor) == floor && shown.contains(&one.id))
            .map(|one| MapThing {
                id: copy(one.id),
                floor: id,
                ..one.clone()
            })
            .collect();
        let sown: Vec<MapSown> = map
            .sown
            .iter()
            .filter(|one| map.floor(one.floor) == floor && shown.contains(&one.id))
            .map(|one| MapSown {
                id: copy(one.id),
                floor: id,
                ..one.clone()
            })
            .collect();
        ids.extend(sown.iter().map(|one| one.id));
        map.sown.extend(sown);
        ids.extend(shapes.iter().map(|one| one.id));
        ids.extend(things.iter().map(|one| one.id));
        map.shapes.extend(shapes);
        map.things.extend(things);
        self.shown.extend(ids);
        Ok(())
    }

    fn take_off_floor(&mut self, floor: Uuid) -> Done {
        let at = self.index(floor)?;
        let shown = self.shown.clone();
        let map = self.here()?;
        // Never onto one that does not show, or it would show from then on. Whoever
        // changes the map sees "the only floor" then.
        let shows = |floor: &&MapFloor| shown.contains(&floor.id);
        let below = map.floors[..at].iter().rev().find(shows);
        let next = below.or_else(|| map.floors[at + 1..].iter().find(shows));
        let next = next.ok_or(MapRefusal::Impossible)?.id;
        let first = map.floors[0].id;
        let known: HashSet<Uuid> = map.floors.iter().map(|floor| floor.id).collect();
        let on = |id: Uuid| (if known.contains(&id) { id } else { first }) == floor;
        // Rooms go with their floor, and their places stay with what is left.
        map.shapes.retain(|one| !on(one.floor));
        map.things.retain(|one| !on(one.floor));
        map.sown.retain(|one| !on(one.floor));
        map.markers.retain(|one| !on(one.floor));
        for stairs in &mut map.stairs {
            stairs.floors.retain(|one| *one != floor);
        }
        map.stairs.retain(|stairs| stairs.floors.len() > 1);
        for spot in map.spots.iter_mut().filter(|spot| on(spot.floor)) {
            spot.floor = next;
        }
        map.floors.remove(at);
        Ok(())
    }

    /// How many maps lie around this one, with itself.
    fn depth(&self, map: Uuid) -> u32 {
        let mut depth = 1;
        let mut at = map;
        while let Some(place) = self.maps.get(&at).and_then(|map| map.inside.as_ref()) {
            let Some(outer) = self.map_with(place) else {
                break;
            };
            depth += 1;
            if depth > MAP_LIMITS.maps {
                break;
            }
            at = outer;
        }
        depth
    }

    fn map_of(&mut self, place: &MapPlace, id: Uuid, name: &str) -> Done {
        self.knows(place)?;
        let belongs = Some(place.clone());
        if self.maps.contains_key(&id) || self.maps.values().any(|map| map.inside == belongs) {
            return Err(MapRefusal::Impossible);
        }
        // The new map can be the one that is being changed.
        let around = self.maps.get(&self.map).map(|map| map.id);
        let around = around.or_else(|| self.map_with(place));
        let around = around.and_then(|id| self.maps.get(&id));
        let theme = around.map(|map| map.theme.clone()).unwrap_or_default();
        let mut inner = StoryMap {
            inside: belongs,
            distance: MapDistance::Near,
            theme,
            ..blank(id, name)
        };
        let mut moved = Vec::new();
        for map in self.maps.values_mut() {
            let within = map.within.drain(..);
            let (inside, stay) = within.partition::<Vec<_>, _>(|one| one.inside == *place);
            map.within = stay;
            moved.extend(inside);
        }
        // A gap would tell of the hidden ones, so they come after all others.
        moved.sort_by_key(|one| !self.places.contains(&one.place));
        for one in moved {
            let floor = Floor {
                map: &inner,
                id: Uuid::nil(),
                without: &[],
            };
            let at = floor.find(New::Place, 460, 320, Aim::Anywhere);
            inner.spots.push(MapSpot {
                place: one.place,
                at,
                floor: Uuid::nil(),
            });
        }
        checked(&inner)?;
        self.maps.insert(id, inner);
        if self.depth(id) > MAP_LIMITS.deep {
            return Err(MapRefusal::Full);
        }
        Ok(())
    }

    fn around(&mut self, place: &MapPlace, id: Uuid, name: &str) -> Done {
        if self.maps.contains_key(&id) || self.here()?.inside.is_some() {
            return Err(MapRefusal::Impossible);
        }
        // It cannot stay on the map that is now inside it.
        for map in self.maps.values_mut() {
            map.spots.retain(|one| one.place != *place);
            map.within.retain(|one| one.place != *place);
            map.left_off.retain(|one| one != place);
        }
        self.think_of(place)?;
        self.places.insert(place.clone());
        let here = self.here()?;
        here.inside = Some(place.clone());
        let outer = StoryMap {
            distance: MapDistance::Far,
            theme: here.theme.clone(),
            spots: vec![MapSpot {
                place: place.clone(),
                at: MapPoint(2048, 2048),
                floor: Uuid::nil(),
            }],
            ..blank(id, name)
        };
        checked(&outer)?;
        self.maps.insert(id, outer);
        if self
            .maps
            .keys()
            .any(|map| self.depth(*map) > MAP_LIMITS.deep)
        {
            return Err(MapRefusal::Full);
        }
        Ok(())
    }
}

/// What shows on another floor than the one it names, because that one is gone, lies
/// there from the next change on. That floor can be new.
fn settle_floors(map: &mut StoryMap, seen: &Ground) {
    if !map.floors.is_empty() {
        let there: HashSet<Uuid> = map.floors.iter().map(|floor| floor.id).collect();
        let new = seen.floors.iter();
        map.floors
            .extend(new.filter(|floor| !there.contains(&floor.id)).cloned());
    }
    let spots = seen.spots.iter();
    let spots: HashMap<&MapPlace, Uuid> = spots.map(|one| (&one.place, one.floor)).collect();
    for one in &mut map.spots {
        one.floor = spots.get(&one.place).copied().unwrap_or(one.floor);
    }
    let shapes = seen.shapes.iter().map(|one| (one.id, one.floor));
    let things = seen.things.iter().map(|one| (one.id, one.floor));
    let sown = seen.sown.iter().map(|one| (one.id, one.floor));
    let markers = seen.markers.iter().map(|one| (one.id, one.floor));
    let floors: HashMap<Uuid, Uuid> = shapes.chain(things).chain(sown).chain(markers).collect();
    let settle = |id: Uuid, floor: &mut Uuid| *floor = floors.get(&id).copied().unwrap_or(*floor);
    map.shapes
        .iter_mut()
        .for_each(|one| settle(one.id, &mut one.floor));
    map.things
        .iter_mut()
        .for_each(|one| settle(one.id, &mut one.floor));
    map.sown
        .iter_mut()
        .for_each(|one| settle(one.id, &mut one.floor));
    map.markers
        .iter_mut()
        .for_each(|one| settle(one.id, &mut one.floor));
}

fn blank(id: Uuid, name: &str) -> StoryMap {
    StoryMap::new(id, name.to_owned().into())
}

fn checked(map: &StoryMap) -> Done {
    map.check().map_err(|problem| match problem {
        StoryProblem::TooMany { .. } | StoryProblem::TooBig { .. } => MapRefusal::Full,
        _ => MapRefusal::Impossible,
    })
}

/// What a piece of ground can reach at most, with a cell to spare.
fn ground_box(shape: &MapShape) -> Area {
    match &shape.mask {
        Some(mask) => Area::of_mask(mask).wider(64),
        None if shape.line => {
            let width = shape.width.max(super::paint::USUAL);
            Area::of(&shape.points).wider(i32::from(width) / 2 + 64)
        }
        None => Area::of(&shape.points).wider(64),
    }
}

/// Gives a piece of ground these cells. False if nothing is left of it.
fn painted(shape: &mut MapShape, cells: &Cells) -> bool {
    let Some(mask) = cells.mask() else {
        return false;
    };
    shape.mask = Some(mask);
    shape.points.clear();
    shape.line = false;
    shape.width = 0;
    true
}

fn found<T>(all: &mut [T], is: impl Fn(&T) -> bool) -> Result<&mut T, MapRefusal> {
    all.iter_mut()
        .find(|one| is(one))
        .ok_or(MapRefusal::Unknown)
}

fn gone<T>(all: &mut Vec<T>, is: impl Fn(&T) -> bool) -> Done {
    let before = all.len();
    all.retain(|one| !is(one));
    if all.len() == before {
        return Err(MapRefusal::Unknown);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
