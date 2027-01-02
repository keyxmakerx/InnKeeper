//! Laying things with a brush, and which part of a map a brush goes over.
//!
//! What was laid is stored, one by one, so that nobody's wood moves when this file
//! changes. The brush keeps away from what it laid before and from other things. It
//! does not look at places, ways and rooms: the drawing leaves out what lies under
//! those, so a wood closes again when a house is taken away.

use std::collections::HashSet;

use inn_protocol::{
    MAP_LIMITS, MapGround, MapLaid, MapMix, MapPlace, MapPoint, MapShape, MapSown, MapThing,
    MapThingKind, Private, StoryMap,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::super::paint::{Cells, squared};
use super::super::room::{Area, point, towards};
use super::{Desk, Done, MapItem, MapRefusal, MapSide, MapWhere, built};
use crate::private_debug;
use crate::random::Random;

/// How far a brush goes from a river, a house or whatever else it follows.
const BAND: i32 = 380;
/// Things that one step can lay.
const MOST: usize = 300;

/// The part of a map that a step is about.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub enum MapArea {
    /// One stroke of a finger.
    Stroke {
        points: Vec<MapPoint>,
        width: u16,
    },
    /// On both sides of a river, or around whatever else it is.
    Around(MapItem),
    /// On both sides of the way between them.
    Along(MapPlace, MapPlace),
    /// On a piece of ground or in a room. Around a place that has neither.
    In(MapItem),
    Between(MapItem, MapItem),
    /// A third of what there is on the map, such as its north.
    Part(MapSide),
    All,
}

/// How much room things have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapApart {
    Loose,
    #[default]
    Usual,
    Close,
}

private_debug!(MapArea);

/// How far this thing stays from another of its kind.
fn room_of(thing: MapThingKind, size: u16, apart: MapApart) -> i64 {
    use MapThingKind::{Dwelling, Landmark, Light, LowPlant, Machine, Rock, Seat, TallPlant};
    let usual = match apart {
        MapApart::Loose => 300,
        MapApart::Usual => 170,
        MapApart::Close => 110,
    };
    let wide = match thing {
        Dwelling | Landmark | Machine => 140,
        TallPlant => 100,
        LowPlant | Rock | Light | Seat => 80,
        _ => 100,
    };
    usual * wide * i64::from(size) / 10_000
}

/// What was laid already, and what is new.
struct Bed {
    mix: Vec<MapMix>,
    apart: MapApart,
    alike: bool,
    random: Random,
    taken: Vec<(MapPoint, i64)>,
    laid: Vec<MapLaid>,
    /// So many more fit on the map.
    most: usize,
}

impl Bed {
    fn is_full(&self) -> bool {
        self.laid.len() >= self.most
    }

    /// Nothing happens if there is no room.
    fn lay(&mut self, at: MapPoint) {
        let often = |one: &MapMix| if one.many { 3 } else { 1 };
        let mut pick = self.random.below(self.mix.iter().map(often).sum());
        let which = self.mix.iter().position(|one| {
            let is_this = pick < often(one);
            pick = pick.saturating_sub(often(one));
            is_this
        });
        let which = which.unwrap_or(0);
        let thing = self.mix[which].thing;
        // Drawn also when they are not needed, so that a longer stroke begins with
        // the same things.
        let (size, turn) = (self.random.below(31) as u16, self.random.below(360) as u16);
        let (size, turn) = if self.alike {
            (100, 0)
        } else {
            use MapThingKind::{LowPlant, Rock, TallPlant};
            let any = matches!(thing, TallPlant | LowPlant | Rock);
            (85 + size, if any { turn } else { (345 + turn % 31) % 360 })
        };
        let room = room_of(thing, size, self.apart);
        let is_free = self.taken.iter().all(|(other, theirs)| {
            let least = (room + theirs) / 2;
            squared(*other, at) >= least * least
        });
        if is_free && !self.is_full() {
            self.taken.push((at, room));
            self.laid.push(MapLaid(at.0, at.1, which as u8, size, turn));
        }
    }

    /// Along a finger. The things of a stroke stay where they are while it grows.
    fn follow(&mut self, points: &[MapPoint], width: u16) {
        let kinds = self.mix.iter().map(|one| one.thing);
        let least = kinds.map(|thing| room_of(thing, 85, self.apart)).min();
        let step = (least.unwrap_or(100) / 2).max(40);
        let across = (i64::from(width) / step).clamp(1, 24);
        let Some(first) = points.first() else { return };
        self.lay(*first);
        self.around(*first, width, across);
        // Since the last spot at which something was laid.
        let mut gone = 0;
        for part in points.windows(2) {
            let long = squared(part[0], part[1]).isqrt();
            let mut at = step - gone;
            while at <= long && !self.is_full() {
                let between = |one: u16, other: u16| {
                    i64::from(one) + (i64::from(other) - i64::from(one)) * at / long.max(1)
                };
                let here = point(
                    between(part[0].0, part[1].0) as i32,
                    between(part[0].1, part[1].1) as i32,
                );
                self.around(here, width, across);
                at += step;
            }
            gone = (gone + long) % step;
        }
    }

    fn around(&mut self, at: MapPoint, width: u16, tries: i64) {
        for _ in 0..tries {
            let turn = self.random.fraction() * std::f64::consts::TAU;
            let far = self.random.fraction().sqrt() * f64::from(width) / 2.0;
            self.lay(point(
                i32::from(at.0) + (turn.cos() * far) as i32,
                i32::from(at.1) + (turn.sin() * far) as i32,
            ));
        }
    }

    /// Evenly over all of these cells.
    fn fill(&mut self, cells: &Cells) {
        let middles = cells.middles();
        if middles.is_empty() {
            return;
        }
        let cell = i32::from(cells.wide());
        for _ in 0..MOST * 12 {
            if self.is_full() {
                return;
            }
            let MapPoint(x, y) = middles[self.random.below(middles.len())];
            let mut off = || self.random.below(cell as usize) as i32 - cell / 2;
            let at = point(i32::from(x) + off(), i32::from(y) + off());
            self.lay(at);
        }
    }
}

/// What is laid in one go.
pub(super) struct Scatter<'a> {
    pub id: Uuid,
    pub mix: &'a [MapMix],
    pub area: &'a MapArea,
    pub apart: MapApart,
    pub alike: bool,
    pub floor: Uuid,
    pub belongs: Option<&'a MapPlace>,
}

/// A river, a road or a wall from here to there.
pub(super) struct Line<'a> {
    pub id: Uuid,
    pub ground: MapGround,
    pub from: &'a MapWhere,
    pub to: &'a MapWhere,
    pub width: u16,
    pub floor: Uuid,
}

impl Desk<'_> {
    /// The cells that a step is about. It can only name what is seen.
    pub(super) fn cells(&self, area: &MapArea, floor: Uuid) -> Result<Cells, MapRefusal> {
        self.floor(floor)?;
        let map = self.visible()?;
        let mut cells = Cells::new();
        match area {
            MapArea::Stroke { points, width } => {
                if points.is_empty() {
                    return Err(MapRefusal::Impossible);
                }
                cells.stroke(points, *width);
            }
            MapArea::Around(item) => {
                let inner = self.covered(&map, item, floor)?;
                cells = inner.wider(BAND);
                cells.wipe(&inner);
            }
            MapArea::Along(from, to) => {
                cells.stroke(&self.way(&map, from, to)?, (BAND * 2) as u16);
            }
            MapArea::In(item) => {
                let is_open = match item {
                    MapItem::Shape(id) => {
                        let mut shapes = map.shapes.iter();
                        shapes.any(|one| one.id == *id && one.ground != Some(MapGround::Wall))
                    }
                    MapItem::Place(place) => super::walls_of(&map, place).is_some(),
                    _ => false,
                };
                if !is_open {
                    return self.cells(&MapArea::Around(item.clone()), floor);
                }
                cells = self.covered(&map, item, floor)?;
            }
            MapArea::Between(one, other) => {
                let ends = [one, other].map(|item| self.covered(&map, item, floor));
                let middle = |item| Ok(self.area(&map, item)?.0.middle());
                cells.stroke(&[middle(one)?, middle(other)?], 560);
                for end in ends {
                    cells.wipe(&end?);
                }
            }
            MapArea::Part(side) => {
                let frame = frame(&map, floor);
                let (right, down) = towards(*side);
                // The middle is a third in both directions, and "north" is all of
                // the upper third.
                let is_middle = *side == MapSide::Middle;
                let in_part = |at: i32, from: i32, long: i32, side: i32| {
                    let third = (at - from) * 3 / long.max(1);
                    (side == 0 && !is_middle) || third.min(2) == side + 1
                };
                cells.each(|_, _, at| {
                    frame.holds(at)
                        && in_part(i32::from(at.0), frame.left, frame.wide(), right)
                        && in_part(i32::from(at.1), frame.top, frame.high(), down)
                });
            }
            MapArea::All => {
                let frame = frame(&map, floor);
                cells.each(|_, _, at| frame.holds(at));
            }
        }
        Ok(cells)
    }

    /// What something stands on.
    pub(super) fn covered(
        &self,
        map: &StoryMap,
        item: &MapItem,
        floor: Uuid,
    ) -> Result<Cells, MapRefusal> {
        let (area, on) = self.area(map, item)?;
        if map.floor(on) != map.floor(floor) {
            return Err(MapRefusal::Impossible);
        }
        let shape = match item {
            MapItem::Shape(id) => map.shapes.iter().find(|one| one.id == *id),
            MapItem::Place(place) => super::walls_of(map, place),
            _ => None,
        };
        if let Some(shape) = shape {
            return Ok(Cells::of(shape));
        }
        let mut cells = Cells::new();
        cells.each(|_, _, at| area.holds(at));
        Ok(cells)
    }

    /// The line of a way: as it is stored, or else as it was drawn.
    fn way(
        &self,
        map: &StoryMap,
        from: &MapPlace,
        to: &MapPlace,
    ) -> Result<Vec<MapPoint>, MapRefusal> {
        let spot = |place: &MapPlace| {
            let spot = map.spots.iter().find(|spot| spot.place == *place);
            spot.map(|spot| spot.at).ok_or(MapRefusal::Unknown)
        };
        let ends = [spot(from)?, spot(to)?];
        let joins = |one: &MapPlace, other: &MapPlace| {
            (one, other) == (from, to) || (one, other) == (to, from)
        };
        let stored = map.ways.iter().find(|way| joins(&way.from, &way.to));
        if let Some(way) = stored {
            if way.gone {
                return Err(MapRefusal::Unknown);
            }
            let mut bends = way.bends.clone();
            if way.from != *from {
                bends.reverse();
            }
            return Ok([&ends[..1], &bends, &ends[1..]].concat());
        }
        let drawn = self.ways.iter().find(|(one, other, _)| joins(one, other));
        let points = drawn
            .map(|(.., points)| points)
            .ok_or(MapRefusal::Unknown)?;
        let is_there = |at: &MapPoint| points.first() == Some(at) || points.last() == Some(at);
        Ok(if ends.iter().all(is_there) {
            points.clone()
        } else {
            ends.to_vec()
        })
    }

    pub(super) fn scatter(&mut self, step: &Scatter) -> Done {
        step.belongs
            .into_iter()
            .try_for_each(|one| self.knows(one))?;
        if step.mix.is_empty() || step.mix.len() > MAP_LIMITS.mix as usize {
            return Err(MapRefusal::Impossible);
        }
        let cells = self.cells(step.area, step.floor)?;
        let map = self.visible()?;
        let on = |floor: Uuid| map.floor(floor) == map.floor(step.floor);
        // What is hidden counts too, or the map could not be saved. It takes 3,000
        // things to notice.
        let all: usize = self.here()?.sown.iter().map(|one| one.laid.len()).sum();
        let left = (MAP_LIMITS.laid_in_all as usize).saturating_sub(all);
        if left == 0 {
            return Err(MapRefusal::Full);
        }
        let mut taken: Vec<(MapPoint, i64)> = Vec::new();
        for sown in map.sown.iter().filter(|one| on(one.floor)) {
            taken.extend(sown.laid.iter().map(|one| {
                let thing = sown.mix[usize::from(one.2)].thing;
                (one.at(), room_of(thing, one.3, step.apart))
            }));
        }
        let things = map.things.iter().filter(|one| on(one.floor));
        taken.extend(things.map(|one| (one.at, room_of(one.thing, one.size, step.apart))));
        let mut bed = Bed {
            mix: step.mix.to_vec(),
            apart: step.apart,
            alike: step.alike,
            random: Random::from_text(0, &step.id.to_string()),
            taken,
            laid: Vec::new(),
            most: left.min(MOST),
        };
        match step.area {
            MapArea::Stroke { points, width } => bed.follow(points, *width),
            _ => bed.fill(&cells),
        }
        let mut laid = bed.laid;
        let shown = self.shown.clone();
        let here = self.here()?;
        // Strokes with the same brush are one patch.
        let same = here.sown.iter_mut().filter(|one| {
            shown.contains(&one.id)
                && on(one.floor)
                && one.mix == step.mix
                && one.belongs.as_ref() == step.belongs
        });
        for patch in same {
            let room = (MAP_LIMITS.laid as usize).saturating_sub(patch.laid.len());
            patch.laid.extend(laid.drain(..room.min(laid.len())));
        }
        if !laid.is_empty() {
            here.sown.push(MapSown {
                id: step.id,
                mix: step.mix.to_vec(),
                laid,
                floor: step.floor,
                belongs: step.belongs.cloned(),
            });
            self.shown.insert(step.id);
        }
        Ok(())
    }

    /// Takes off what a brush laid. What was put down one by one stays.
    pub(super) fn clear(&mut self, area: &MapArea, floor: Uuid) -> Done {
        let cells = self.cells(area, floor)?;
        let shown = self.shown.clone();
        let map = self.here()?;
        let floor = map.floor(floor);
        let on: Vec<bool> = map
            .sown
            .iter()
            .map(|one| map.floor(one.floor) == floor && shown.contains(&one.id))
            .collect();
        for (sown, _) in map.sown.iter_mut().zip(on).filter(|(_, on)| *on) {
            sown.laid.retain(|one| !cells.holds(one.at()));
        }
        map.sown.retain(|sown| !sown.laid.is_empty());
        Ok(())
    }

    /// What was laid in this wood, as patches of its own: one patch can go through
    /// several woods. Only what the user sees, and nothing that belongs to another
    /// place. `painted`: also on green ground from a brush, or what a rubber left of a
    /// wood.
    pub(super) fn trees_of(&mut self, wood: Uuid, painted: bool) -> Result<Vec<Uuid>, MapRefusal> {
        let shown = self.shown.clone();
        let map = self.here()?;
        let Some(wood) = map.shapes.iter().find(|one| one.id == wood) else {
            return Ok(Vec::new());
        };
        let is_wood = wood.ground == Some(MapGround::Growth) && !wood.line;
        if !is_wood || (wood.mask.is_some() && !painted) {
            return Ok(Vec::new());
        }
        // Its edge may have moved by a part of a cell since.
        let cells = Cells::of(wood);
        let cells = cells.wider(i32::from(cells.wide()));
        let (wood, floor, belongs) = (wood.id, map.floor(wood.floor), wood.belongs.clone());
        let is_own = |one: &MapSown| {
            let is_other = one.belongs.is_some() && one.belongs != belongs;
            !is_other && shown.contains(&one.id) && map.floor(one.floor) == floor
        };
        let own = map.sown.iter().filter(|one| is_own(one));
        let own: HashSet<Uuid> = own.map(|one| one.id).collect();
        let mut ids: HashSet<Uuid> = map.sown.iter().map(|one| one.id).collect();
        let (mut trees, mut split) = (Vec::new(), Vec::new());
        for patch in map.sown.iter_mut().filter(|one| own.contains(&one.id)) {
            let (within, rest): (Vec<MapLaid>, Vec<MapLaid>) = patch
                .laid
                .iter()
                .copied()
                .partition(|one| cells.holds(one.at()));
            if within.is_empty() {
                continue;
            }
            if rest.is_empty() {
                trees.push(patch.id);
                continue;
            }
            let mut id = patch.id.as_u128() ^ wood.as_u128();
            while !ids.insert(Uuid::from_u128(id)) {
                id = id.wrapping_add(1);
            }
            let id = Uuid::from_u128(id);
            patch.laid = rest;
            split.push(MapSown {
                id,
                laid: within,
                mix: patch.mix.clone(),
                floor: patch.floor,
                belongs: patch.belongs.clone(),
            });
            trees.push(id);
        }
        map.sown.extend(split);
        self.shown.extend(&trees);
        Ok(trees)
    }

    /// Makes one of the laid things a thing of its own, at the same spot.
    pub(super) fn lift(&mut self, sown: Uuid, at: MapPoint, id: Uuid) -> Done {
        if !self.shown.contains(&sown) {
            return Err(MapRefusal::Unknown);
        }
        let map = self.here()?;
        let patch = super::found(&mut map.sown, |one| one.id == sown)?;
        let which = patch.laid.iter().position(|one| one.at() == at);
        let laid = patch.laid.remove(which.ok_or(MapRefusal::Unknown)?);
        let mix = patch.mix[usize::from(laid.2)].clone();
        let (floor, belongs) = (patch.floor, patch.belongs.clone());
        map.sown.retain(|sown| !sown.laid.is_empty());
        map.things.push(MapThing {
            id,
            thing: mix.thing,
            form: mix.form,
            colour: mix.colour,
            at,
            size: laid.3,
            tall: 100,
            turn: laid.4,
            floor,
            belongs,
        });
        self.shown.insert(id);
        Ok(())
    }

    pub(super) fn draw_line(&mut self, line: &Line) -> Done {
        if matches!(line.ground, MapGround::Room | MapGround::Building) {
            return Err(MapRefusal::Impossible);
        }
        self.floor(line.floor)?;
        let map = self.visible()?;
        // First roughly, so that each end knows where the other is.
        let ends = [line.from, line.to];
        let mut rough = [MapPoint(0, 0); 2];
        for (rough, end) in rough.iter_mut().zip(ends) {
            *rough = self.end(&map, end, line, None)?;
        }
        let from = self.end(&map, line.from, line, Some(rough[1]))?;
        let to = self.end(&map, line.to, line, Some(rough[0]))?;
        if squared(from, to) < 100 * 100 {
            return Err(MapRefusal::Impossible);
        }
        let points = if built(Some(line.ground)) {
            vec![from, to]
        } else {
            let spots = map.spots.iter();
            let spots = spots.filter(|spot| map.floor(spot.floor) == map.floor(line.floor));
            let houses = map.things.iter().filter(|one| {
                one.thing == MapThingKind::Dwelling && map.floor(one.floor) == map.floor(line.floor)
            });
            let spots = spots.map(|spot| spot.at);
            let spots: Vec<MapPoint> = spots.chain(houses.map(|one| one.at)).collect();
            winding(Random::from_text(0, &line.id.to_string()), from, to, &spots)
        };
        let shape = MapShape {
            id: line.id,
            ground: Some(line.ground),
            points,
            mask: None,
            line: true,
            width: line.width,
            height: 0,
            name: Private::default(),
            form: Private::default(),
            colour: Private::default(),
            theme: Private::default(),
            floor: line.floor,
            belongs: None,
        };
        self.shown.insert(line.id);
        self.lay(shape, None)
    }

    /// Where a line begins or ends. `other` is its other end.
    fn end(
        &self,
        map: &StoryMap,
        at: &MapWhere,
        line: &Line,
        other: Option<MapPoint>,
    ) -> Result<MapPoint, MapRefusal> {
        let floor = line.floor;
        let (item, side) = match at {
            MapWhere::Exactly(at) => return Ok(*at),
            MapWhere::Anywhere => return Err(MapRefusal::Impossible),
            // From the edge of what there is.
            MapWhere::Part(side) => {
                let frame = frame(map, floor);
                let (x, y) = towards(*side);
                let middle = frame.middle();
                return Ok(point(
                    i32::from(middle.0) + x * frame.wide() / 2,
                    i32::from(middle.1) + y * frame.high() / 2,
                ));
            }
            MapWhere::Beside(item) | MapWhere::In(item) => (item, None),
            MapWhere::Side(item, side) => (item, Some(*side)),
        };
        let (area, on) = self.area(map, item)?;
        if map.floor(on) != map.floor(floor) {
            return Err(MapRefusal::Impossible);
        }
        let middle = area.middle();
        let (x, y) = (i32::from(middle.0), i32::from(middle.1));
        if let Some(side) = side {
            let (right, down) = towards(side);
            return Ok(point(
                x + right * (area.wide() / 2 + 60),
                y + down * (area.high() / 2 + 60),
            ));
        }
        let Some(other) = other.filter(|_| matches!(at, MapWhere::Beside(_))) else {
            return Ok(middle);
        };
        // A road leads to the place itself, and only up to the walls of a house.
        if let (MapItem::Place(place), MapGround::Paved) = (item, line.ground)
            && super::walls_of(map, place).is_none()
        {
            return Ok(middle);
        }
        // Out of it, towards the other end.
        let (dx, dy) = (i32::from(other.0) - x, i32::from(other.1) - y);
        let far = f64::from(dx).hypot(f64::from(dy)).max(1.0);
        let half = |size: i32, way: i32| f64::from(size) / 2.0 / f64::from(way.abs().max(1));
        let out = match line.ground {
            MapGround::Paved => far * half(area.wide(), dx).min(half(area.high(), dy)),
            _ => f64::from(area.wide().max(area.high())) / 2.0,
        };
        // Two that lie close together still have a line between them.
        let share = (out / far).min(0.35);
        Ok(point(
            x + (f64::from(dx) * share) as i32,
            y + (f64::from(dy) * share) as i32,
        ))
    }
}

/// What there is on a floor, with some room around it.
fn frame(map: &StoryMap, floor: Uuid) -> Area {
    let on = |one: Uuid| map.floor(one) == map.floor(floor);
    let mut points: Vec<MapPoint> = Vec::new();
    let spots = map.spots.iter().filter(|spot| on(spot.floor));
    points.extend(spots.map(|spot| spot.at));
    let things = map.things.iter().filter(|thing| on(thing.floor));
    points.extend(things.map(|thing| thing.at));
    let sown = map.sown.iter().filter(|sown| on(sown.floor));
    points.extend(sown.flat_map(|sown| sown.laid.iter().map(|one| one.at())));
    for shape in map.shapes.iter().filter(|shape| on(shape.floor)) {
        match &shape.mask {
            Some(mask) => points.extend(Area::of_mask(mask).corners()),
            None => points.extend(&shape.points),
        }
    }
    let far = MAP_LIMITS.far as i32;
    let of = if points.is_empty() {
        Area::around(point(far / 2, far / 2), 1_200, 1_200)
    } else {
        Area::of(&points)
    };
    Area {
        left: (of.left - 600).max(0),
        top: (of.top - 600).max(0),
        right: (of.right + 600).min(far),
        bottom: (of.bottom + 600).min(far),
    }
}

/// A line with two gentle bends. Of a few, the one furthest from any place or house.
fn winding(mut random: Random, from: MapPoint, to: MapPoint, spots: &[MapPoint]) -> Vec<MapPoint> {
    let (x, y) = (f64::from(from.0), f64::from(from.1));
    let (dx, dy) = (f64::from(to.0) - x, f64::from(to.1) - y);
    let lines = (0..16).map(|_| {
        let mut bend = |along: f64| {
            let off = random.fraction() * 0.7 - 0.35;
            point(
                (x + dx * along - dy * off) as i32,
                (y + dy * along + dx * off) as i32,
            )
        };
        vec![from, bend(0.35), bend(0.7), to]
    });
    let room = |line: &Vec<MapPoint>| {
        let near = spots.iter().flat_map(|spot| {
            let parts = line.windows(2);
            parts.map(|part| super::super::paint::beside(part[0], part[1], *spot))
        });
        near.min().unwrap_or(i64::MAX).min(400 * 400)
    };
    let mut best: Option<(i64, Vec<MapPoint>)> = None;
    for line in lines {
        let room = room(&line);
        if best.as_ref().is_none_or(|(most, _)| room > *most) {
            best = Some((room, line));
        }
    }
    best.map_or_else(|| vec![from, to], |(_, line)| line)
}
