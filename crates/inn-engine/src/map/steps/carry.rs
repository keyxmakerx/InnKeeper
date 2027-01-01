//! From one map to another: into a building, or out of it. And more room on a map.

use std::collections::HashSet;

use inn_protocol::{
    MAP_LIMITS, MapGround, MapLaid, MapPlace, MapPoint, MapShape, MapSpot, MapWay, StoryMap,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::super::house::is_laid_out;
use super::super::paint::Cells;
use super::super::room::{Area, Floor, New, built, is_inside, point, walls_of};
use super::{
    Desk, Done, MapItem, MapRefusal, MapSize, MapWhere, blank, checked, painted, settle_floors,
};
use crate::private_debug;

/// A place that goes to another map, with all that stands in it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapCarry {
    pub place: MapPlace,
    /// The map that it goes to.
    pub to: Uuid,
    /// On that map.
    pub at: MapWhere,
    pub floor: Uuid,
    /// What its walls are there: a building on a map outdoors is a room in a larger one.
    /// None if it has none there, unless it has some now.
    pub walls: Option<MapGround>,
    /// How wide and how high it is there. None if that is worked out.
    pub size: Option<(u16, u16)>,
    /// For its walls, if they are new.
    pub id: Uuid,
}

private_debug!(MapCarry);

/// The ground of a place that has no walls.
fn ground_at<'a>(map: &'a StoryMap, place: &MapPlace) -> Option<&'a MapShape> {
    let is_own = |shape: &&MapShape| {
        shape.belongs.as_ref() == Some(place) && !shape.line && shape.mask.is_none()
    };
    let spot = map.spots.iter().find(|spot| spot.place == *place)?;
    let mut own = map.shapes.iter().filter(is_own);
    own.find(|shape| is_inside(&shape.points, spot.at))
}

/// Moves a point from one area to another.
fn shift(at: MapPoint, from: Area, to: Area) -> MapPoint {
    let part = |at: u16, from: i32, was: i32, to: i32, now: i32| {
        to + (i32::from(at) - from) * now / was.max(1)
    };
    point(
        part(at.0, from.left, from.wide(), to.left, to.wide()),
        part(at.1, from.top, from.high(), to.top, to.high()),
    )
}

impl Desk<'_> {
    /// The steps after this one are for that map.
    pub(super) fn go(&mut self, map: Uuid) -> Done {
        let seen = self.seen.maps.iter().find(|ground| ground.map == map);
        let settled: std::collections::HashSet<MapPlace> = self
            .maps
            .values()
            .flat_map(|map| map.spots.iter().map(|spot| spot.place.clone()))
            .collect();
        // The largest map can be drawn before anything of it is stored.
        if map == self.first {
            self.maps.entry(map).or_insert_with(|| blank(map, ""));
        }
        let there = self.maps.get_mut(&map).ok_or(MapRefusal::Unknown)?;
        self.map = map;
        self.ways.clear();
        if let Some(ground) = seen {
            self.shown.extend(ground.floors.iter().map(|one| one.id));
            let ways = ground.ways.iter();
            self.ways = ways
                .map(|way| (way.from.clone(), way.to.clone(), way.points.clone()))
                .collect();
            settle_floors(there, ground);
            // One that a step before took off or carried away does not come back.
            let new = ground
                .spots
                .iter()
                .filter(|spot| !settled.contains(&spot.place) && self.places.contains(&spot.place));
            there.spots.extend(new.cloned());
        } else {
            // It is new, or nothing on it shows. Its floors are as many as it says.
            self.shown.extend(there.floors.iter().map(|one| one.id));
        }
        Ok(())
    }

    pub(super) fn carry(&mut self, carry: &MapCarry) -> Done {
        let MapCarry { place, to, .. } = carry;
        self.knows(place)?;
        // It may lie there only because it was drawn there.
        let drawn = || self.seen.stands(place).map(|(ground, _)| ground.map);
        let from = self.map_with(place).or_else(drawn);
        let from = from.ok_or(MapRefusal::Unknown)?;
        let is_there = self.maps.contains_key(to) || *to == self.first;
        if from == *to || !is_there {
            return Err(MapRefusal::Impossible);
        }
        let back = self.map;
        self.go(from)?;
        let here = self.here()?;
        let mut luggage = Luggage::default();
        let walls = walls_of(here, place).or_else(|| ground_at(here, place));
        let was = match walls.cloned() {
            Some(walls) => {
                let area = Area::of(&walls.points);
                let ground = walls.ground.filter(|one| !built(Some(*one)));
                luggage = self.pack(place, &walls)?;
                // Walls that the app laid out are the user's own from now on.
                let laid = luggage.shapes.iter_mut();
                for one in laid.filter(|one| one.id == walls.id && is_laid_out(one.id)) {
                    one.id = carry.id;
                }
                self.shown.insert(carry.id);
                Some((area, ground))
            }
            None => {
                luggage.take_own(self.here()?, place);
                None
            }
        };
        self.leave(place, from, *to)?;
        self.take_within(place, from, *to);
        self.go(*to)?;
        // It cannot be on a map that lies in it.
        self.put(place, &carry.at, carry.floor)?;
        if let Some((area, ground)) = was {
            self.unpack(carry, luggage, area, ground)?;
        } else {
            if let Some(ground) = carry.walls {
                self.here()?.spots.retain(|spot| spot.place != *place);
                self.add_walls(carry, ground)?;
            }
            luggage.lay_at(self, place, carry.floor)?;
        }
        checked(&self.maps[&from])?;
        checked(&self.maps[to])?;
        let too_deep = |map: &Uuid| self.depth(*map) > MAP_LIMITS.deep;
        if self.maps.keys().any(too_deep) {
            return Err(MapRefusal::Full);
        }
        self.go(back)
    }

    fn add_walls(&mut self, carry: &MapCarry, ground: MapGround) -> Done {
        let MapCarry {
            place,
            at,
            floor,
            id,
            ..
        } = carry;
        let (MapWhere::Exactly(middle), Some((wide, high))) = (at, carry.size) else {
            return self.add_ground(*id, ground, MapSize::Usual, Some(place), at, *floor);
        };
        let [from, _, to, _] = Area::around(*middle, wide.into(), high.into()).corners();
        self.lay_room(*id, ground, place, &[from, to], *floor)
    }

    /// Takes everything off this map that stands in these walls, also what cannot be seen.
    fn pack(&mut self, place: &MapPlace, walls: &MapShape) -> Result<Luggage, MapRefusal> {
        let map = self.here()?;
        let floor = map.floor(walls.floor);
        let floors: Vec<Uuid> = map.floors.iter().map(|floor| floor.id).collect();
        let on = |id: Uuid| match floors.first() {
            Some(first) => (if floors.contains(&id) { id } else { *first }) == floor,
            None => true,
        };
        let inside = |at: MapPoint| is_inside(&walls.points, at);
        let own = |belongs: &Option<MapPlace>| belongs.as_ref() == Some(place);
        let spots = map
            .spots
            .extract_if(.., |one| {
                one.place != *place && on(one.floor) && inside(one.at)
            })
            .collect();
        let shapes = map
            .shapes
            .extract_if(.., |one| {
                let within = !one.points.is_empty() && one.points.iter().all(|at| inside(*at));
                one.id == walls.id || own(&one.belongs) || (on(one.floor) && within)
            })
            .collect();
        let things = map
            .things
            .extract_if(.., |one| {
                own(&one.belongs) || (on(one.floor) && inside(one.at))
            })
            .collect();
        let markers = map
            .markers
            .extract_if(.., |one| {
                own(&one.belongs) || (on(one.floor) && inside(one.at))
            })
            .collect();
        let sown = map
            .sown
            .extract_if(.., |one| {
                own(&one.belongs)
                    || (on(one.floor) && one.laid.iter().all(|laid| inside(laid.at())))
            })
            .collect();
        // Stairs lead to floors that the other map does not have.
        let stairs = |one: &inn_protocol::MapStairs| one.floors.iter().any(|floor| on(*floor));
        map.stairs
            .retain(|one| !(own(&one.belongs) || (stairs(one) && inside(one.at))));
        Ok(Luggage {
            spots,
            shapes,
            things,
            markers,
            sown,
        })
    }

    /// What is only listed as a part of a place goes along with it.
    fn take_within(&mut self, place: &MapPlace, from: Uuid, to: Uuid) {
        let mut outer = vec![place.clone()];
        let mut along = Vec::new();
        let Some(map) = self.maps.get_mut(&from) else {
            return;
        };
        while let Some(inside) = outer.pop() {
            for one in map.within.extract_if(.., |one| one.inside == inside) {
                outer.push(one.place.clone());
                along.push(one);
            }
        }
        if let Some(map) = self.maps.get_mut(&to) {
            map.within.extend(along);
        }
    }

    /// Ways to a place that went into a house lead to the house from now on, and those of
    /// a room that went out lead back to its house.
    fn leave(&mut self, place: &MapPlace, from: Uuid, to: Uuid) -> Done {
        let house = |map: Uuid| self.maps.get(&map).and_then(|map| map.inside.clone());
        let (left, entered) = (house(from), house(to));
        let map = self.maps.get_mut(&from).ok_or(MapRefusal::Unknown)?;
        let own = |way: &mut MapWay| way.from == *place || way.to == *place;
        let ways: Vec<MapWay> = map.ways.extract_if(.., own).collect();
        map.spots.retain(|spot| spot.place != *place);
        let is_here =
            |map: &StoryMap, one: &MapPlace| map.spots.iter().any(|spot| spot.place == *one);
        let house_is_there = |map: Uuid, house: &Option<MapPlace>| {
            let map = self.maps.get(&map);
            house
                .clone()
                .filter(|house| map.is_some_and(|map| is_here(map, house)))
        };
        let (entered, left) = (house_is_there(from, &entered), house_is_there(to, &left));
        let mut again = |map: Uuid, one: MapPlace, other: MapPlace| {
            let Some(map) = self.maps.get_mut(&map) else {
                return;
            };
            let there = map.ways.iter().any(|way| {
                (way.from == one && way.to == other) || (way.from == other && way.to == one)
            });
            if one != other && !there {
                map.ways.push(MapWay {
                    from: one,
                    to: other,
                    bends: Vec::new(),
                    gone: false,
                });
            }
        };
        for way in ways.into_iter().filter(|way| !way.gone) {
            let other = if way.from == *place { way.to } else { way.from };
            match (&entered, &left) {
                (Some(house), _) => again(from, house.clone(), other),
                (_, Some(house)) => again(to, place.clone(), house.clone()),
                _ => {}
            }
        }
        Ok(())
    }

    /// `own` is the ground of a place without walls, such as a courtyard.
    fn unpack(
        &mut self,
        carry: &MapCarry,
        mut luggage: Luggage,
        was: Area,
        own: Option<MapGround>,
    ) -> Done {
        let MapCarry { place, floor, .. } = carry;
        let ground = own.or(carry.walls).unwrap_or(MapGround::Building);
        // A house is drawn smaller outdoors than its rooms are inside.
        let (wide, high) = match (carry.size, ground) {
            (Some((wide, high)), _) => (wide.into(), high.into()),
            (None, MapGround::Room) => (was.wide().max(480), was.high().max(420)),
            (None, _) => (was.wide().min(900), was.high().min(640)),
        };
        let map = self.visible()?;
        let without = [MapItem::Place(place.clone())];
        let on = Floor {
            map: &map,
            id: *floor,
            without: &without,
        };
        let area = match (&carry.at, ground) {
            (MapWhere::Exactly(at), _) => Area::around(*at, wide, high).on_the_map(),
            (at, MapGround::Room) => on.find_for_room(wide, high, self.aim(&map, at)?),
            (at, _) => {
                let aim = self.aim(&map, at)?;
                Area::around(on.find(New::Ground(ground), wide, high, aim), wide, high)
            }
        };
        let to = |at: MapPoint| shift(at, was, area);
        for shape in &mut luggage.shapes {
            if shape.belongs.as_ref() == Some(place) && built(shape.ground) {
                shape.ground = Some(ground);
            }
            if shape.mask.is_some() {
                let cells = Cells::of(shape).moved(|at| Some(shift(at, area, was)));
                painted(shape, &cells);
            }
            shape.points.iter_mut().for_each(|at| *at = to(*at));
        }
        luggage.spots.iter_mut().for_each(|one| one.at = to(one.at));
        let things = luggage.things.iter_mut().map(|one| &mut one.at);
        let markers = luggage.markers.iter_mut().map(|one| &mut one.at);
        things.chain(markers).for_each(|at| *at = to(*at));
        for MapLaid(x, y, ..) in luggage.sown.iter_mut().flat_map(|one| &mut one.laid) {
            let at = to(MapPoint(*x, *y));
            (*x, *y) = (at.0, at.1);
        }
        self.here()?.spots.retain(|spot| spot.place != *place);
        self.here()?.spots.push(MapSpot {
            place: place.clone(),
            at: area.middle(),
            floor: *floor,
        });
        luggage.on_floor(*floor);
        luggage.into(self.here()?);
        Ok(())
    }

    /// Everything on this map comes closer to its middle, so that there is room at its
    /// edges. A map has the same size always, and what is on it gets smaller.
    pub(super) fn make_room(&mut self) -> Done {
        const LEAST: i32 = 160;
        let smallest = MAP_LIMITS.smallest as u16;
        let shown = self.shown.clone();
        let map = self.here()?;
        // A picture cannot be made smaller with the rest.
        let pictures = map.floors.iter().filter(|floor| floor.picture.is_some());
        let pictures: HashSet<Uuid> = pictures.map(|floor| floor.id).collect();
        if pictures.iter().any(|floor| shown.contains(floor)) {
            return Err(MapRefusal::Impossible);
        }
        // One that is hidden stays as it is, so that it still fits to its picture.
        let floors = map.clone();
        let stays = |floor: Uuid| pictures.contains(&floors.floor(floor));
        let on_picture = |place: &MapPlace| {
            let mut spots = floors.spots.iter();
            spots.any(|spot| spot.place == *place && stays(spot.floor))
        };
        let closer = |at: MapPoint| {
            let part = |at: u16| 2_048 + (i32::from(at) - 2_048) * 3 / 4;
            point(part(at.0), part(at.1))
        };
        let further = |at: MapPoint| {
            let part = |at: u16| 2_048 + (i32::from(at) - 2_048) * 4 / 3;
            super::exact(part(at.0), part(at.1))
        };
        for shape in map.shapes.iter_mut().filter(|one| !stays(one.floor)) {
            // Not for one that is hidden, or the answer would tell of it.
            if built(shape.ground) && !shape.line && shown.contains(&shape.id) {
                let area = Area::of(&shape.points);
                if area.wide().min(area.high()) * 3 / 4 < LEAST {
                    return Err(MapRefusal::Full);
                }
            }
            if shape.mask.is_some() {
                let cells = Cells::of(shape).moved(further);
                painted(shape, &cells);
            }
            shape.points.iter_mut().for_each(|at| *at = closer(*at));
            shape.width = shape.width * 3 / 4;
        }
        for one in map.things.iter_mut().filter(|one| !stays(one.floor)) {
            one.size = (one.size * 3 / 4).max(smallest);
        }
        let spots = map.spots.iter_mut().filter(|one| !stays(one.floor));
        let things = map.things.iter_mut().filter(|one| !stays(one.floor));
        let markers = map.markers.iter_mut().filter(|one| !stays(one.floor));
        // Stairs stand on a floor that shows, too, unless all of theirs stay.
        let stairs = map.stairs.iter_mut();
        let stairs = stairs.filter(|one| !one.floors.iter().all(|floor| stays(*floor)));
        let ways = map.ways.iter_mut();
        let ways = ways.filter(|one| !on_picture(&one.from) && !on_picture(&one.to));
        let all = spots.map(|one| &mut one.at);
        let all = all.chain(things.map(|one| &mut one.at));
        let all = all.chain(markers.map(|one| &mut one.at));
        let all = all.chain(stairs.map(|one| &mut one.at));
        let all = all.chain(ways.flat_map(|one| &mut one.bends));
        all.for_each(|at| *at = closer(*at));
        let sown = map.sown.iter_mut().filter(|one| !stays(one.floor));
        for one in sown.flat_map(|one| &mut one.laid) {
            let at = closer(one.at());
            (one.0, one.1) = (at.0, at.1);
            one.3 = (one.3 * 3 / 4).max(smallest);
        }
        Ok(())
    }
}

/// What a place takes along to another map.
#[derive(Default)]
struct Luggage {
    spots: Vec<MapSpot>,
    shapes: Vec<MapShape>,
    things: Vec<inn_protocol::MapThing>,
    markers: Vec<inn_protocol::MapMarker>,
    sown: Vec<inn_protocol::MapSown>,
}

impl Luggage {
    /// Without walls, only what belongs to it goes along.
    fn take_own(&mut self, map: &mut StoryMap, place: &MapPlace) {
        let own = |belongs: &Option<MapPlace>| belongs.as_ref() == Some(place);
        self.things = map.things.extract_if(.., |one| own(&one.belongs)).collect();
        self.markers = map
            .markers
            .extract_if(.., |one| own(&one.belongs))
            .collect();
        // Ground outdoors is no floor of a room.
        map.shapes.retain(|one| !own(&one.belongs));
        map.sown.retain(|one| !own(&one.belongs));
        map.stairs.retain(|one| !own(&one.belongs));
    }

    fn lay_at(mut self, desk: &mut Desk, place: &MapPlace, floor: Uuid) -> Done {
        let beside = MapWhere::Beside(MapItem::Place(place.clone()));
        self.on_floor(floor);
        for mut one in std::mem::take(&mut self.things) {
            one.at = desk.find(New::Thing, (150, 150), &beside, floor, &[])?;
            desk.here()?.things.push(one);
        }
        for mut one in std::mem::take(&mut self.markers) {
            one.at = desk.find(New::Thing, (100, 150), &beside, floor, &[])?;
            desk.here()?.markers.push(one);
        }
        Ok(())
    }

    fn on_floor(&mut self, floor: Uuid) {
        let spots = self.spots.iter_mut().map(|one| &mut one.floor);
        let shapes = self.shapes.iter_mut().map(|one| &mut one.floor);
        let things = self.things.iter_mut().map(|one| &mut one.floor);
        let markers = self.markers.iter_mut().map(|one| &mut one.floor);
        let sown = self.sown.iter_mut().map(|one| &mut one.floor);
        let all = spots.chain(shapes).chain(things).chain(markers).chain(sown);
        all.for_each(|one| *one = floor);
    }

    fn into(self, map: &mut StoryMap) {
        map.spots.extend(self.spots);
        map.shapes.extend(self.shapes);
        map.things.extend(self.things);
        map.markers.extend(self.markers);
        map.sown.extend(self.sown);
    }
}
