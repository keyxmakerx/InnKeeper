//! Finds a free spot for something new on a map.

use inn_protocol::{MAP_LIMITS, MapGround, MapMask, MapPlace, MapPoint, MapShape, StoryMap};
use uuid::Uuid;

use super::steps::{MapItem, MapSide};

/// Everything keeps this far from the border.
const MARGIN: i32 = 150;
/// How far apart the spots are that are tried.
const STEP: usize = 64;
/// Two walls closer than this were meant to touch.
const SNAP: i32 = 90;
/// Between two rows of rooms.
const CORRIDOR: i32 = 260;

/// Left, top, right and bottom.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Area {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Area {
    pub fn around(at: MapPoint, wide: i32, high: i32) -> Self {
        let (x, y) = (i32::from(at.0), i32::from(at.1));
        Self {
            left: x - wide / 2,
            top: y - high / 2,
            right: x + wide - wide / 2,
            bottom: y + high - high / 2,
        }
    }

    pub fn of(points: &[MapPoint]) -> Self {
        let xs = || points.iter().map(|point| i32::from(point.0));
        let ys = || points.iter().map(|point| i32::from(point.1));
        Self {
            left: xs().min().unwrap_or(0),
            top: ys().min().unwrap_or(0),
            right: xs().max().unwrap_or(0),
            bottom: ys().max().unwrap_or(0),
        }
    }

    pub fn of_mask(mask: &MapMask) -> Self {
        let cell = |at: u16| i32::from(at) * (MAP_LIMITS.far as i32 + 1) / i32::from(mask.grid);
        Self {
            left: cell(mask.left),
            top: cell(mask.top),
            right: cell(mask.left + mask.wide),
            bottom: cell(mask.top + mask.high),
        }
    }

    pub fn wide(self) -> i32 {
        self.right - self.left
    }

    pub fn high(self) -> i32 {
        self.bottom - self.top
    }

    fn sides(self) -> [i32; 2] {
        [self.left, self.right]
    }

    fn ends(self) -> [i32; 2] {
        [self.top, self.bottom]
    }

    pub fn middle(self) -> MapPoint {
        point((self.left + self.right) / 2, (self.top + self.bottom) / 2)
    }

    pub fn wider(self, by: i32) -> Self {
        Self {
            left: self.left - by,
            top: self.top - by,
            right: self.right + by,
            bottom: self.bottom + by,
        }
    }

    pub fn holds(self, at: MapPoint) -> bool {
        let (x, y) = (i32::from(at.0), i32::from(at.1));
        (self.left..=self.right).contains(&x) && (self.top..=self.bottom).contains(&y)
    }

    pub fn meets(self, other: Self) -> bool {
        self.left < other.right
            && other.left < self.right
            && self.top < other.bottom
            && other.top < self.bottom
    }

    pub fn corners(self) -> [MapPoint; 4] {
        [
            point(self.left, self.top),
            point(self.right, self.top),
            point(self.right, self.bottom),
            point(self.left, self.bottom),
        ]
    }

    /// The outline of something that has no corners.
    pub fn round(self) -> Vec<MapPoint> {
        const CORNERS: u32 = 16;
        let middle = self.middle();
        let around = |n: u32| {
            let turn = f64::from(n) * std::f64::consts::TAU / f64::from(CORNERS);
            let (x, y) = (
                turn.cos() * f64::from(self.wide()),
                turn.sin() * f64::from(self.high()),
            );
            point(
                i32::from(middle.0) + (x / 2.0) as i32,
                i32::from(middle.1) + (y / 2.0) as i32,
            )
        };
        (0..CORNERS).map(around).collect()
    }

    /// Pushed back inside the map.
    pub fn on_the_map(self) -> Self {
        let far = MAP_LIMITS.far as i32;
        let push = |low: i32, high: i32| (-low).max(0) - (high - far).max(0);
        let (x, y) = (push(self.left, self.right), push(self.top, self.bottom));
        Self {
            left: self.left + x,
            top: self.top + y,
            right: self.right + x,
            bottom: self.bottom + y,
        }
    }
}

/// The nearest one on the map.
pub(super) fn point(x: i32, y: i32) -> MapPoint {
    let far = MAP_LIMITS.far as i32;
    MapPoint(x.clamp(0, far) as u16, y.clamp(0, far) as u16)
}

/// None if it is not on the map.
pub(super) fn exact(x: i32, y: i32) -> Option<MapPoint> {
    let at = point(x, y);
    ((i32::from(at.0), i32::from(at.1)) == (x, y)).then_some(at)
}

/// Whether this point is inside (counts the borders to the left of it).
pub(super) fn is_inside(points: &[MapPoint], at: MapPoint) -> bool {
    let (x, y) = (i64::from(at.0), i64::from(at.1));
    let mut inside = false;
    let mut before = match points.last() {
        Some(last) => (i64::from(last.0), i64::from(last.1)),
        None => return false,
    };
    for corner in points {
        let here = (i64::from(corner.0), i64::from(corner.1));
        if (here.1 > y) != (before.1 > y) {
            let cross = (before.0 - here.0) * (y - here.1) - (x - here.0) * (before.1 - here.1);
            if (cross > 0) == (before.1 > here.1) {
                inside = !inside;
            }
        }
        before = here;
    }
    inside
}

/// Something that takes up room.
enum Taken<'a> {
    Area(Area),
    Ground(&'a [MapPoint], Area),
    Mask(&'a MapMask),
}

impl Taken<'_> {
    fn meets(&self, area: Area) -> bool {
        match self {
            Self::Area(other) => area.meets(*other),
            Self::Ground(points, around) => {
                area.meets(*around)
                    && (area
                        .corners()
                        .iter()
                        .any(|corner| is_inside(points, *corner))
                        || is_inside(points, area.middle())
                        || points.iter().any(|corner| area.holds(*corner)))
            }
            Self::Mask(mask) => {
                let cell = |at: i32| (at.max(0) * i32::from(mask.grid) / 4096) as u16;
                let mut rows = cell(area.top)..=cell(area.bottom);
                rows.any(|y| (cell(area.left)..=cell(area.right)).any(|x| mask.covers(x, y)))
            }
        }
    }
}

/// What is to be put somewhere. It decides what may lie under it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum New {
    /// With room for its name.
    Place,
    Thing,
    Ground(MapGround),
}

/// Where it should be, as far as somebody said so.
#[derive(Debug, Clone, Copy)]
pub(super) enum Aim {
    Anywhere,
    /// As close as possible.
    Beside(Area),
    Side(Area, MapSide),
    Inside(Area),
    /// In this part of the map.
    Part(MapSide),
}

fn solid(ground: Option<MapGround>) -> bool {
    built(ground) || ground == Some(MapGround::Water)
}

/// What stands on the ground and is not a part of it.
pub(super) fn built(ground: Option<MapGround>) -> bool {
    use MapGround::{Building, Room, Wall};
    matches!(ground, Some(Building | Room | Wall))
}

/// What is on one floor.
pub(super) struct Floor<'a> {
    pub map: &'a StoryMap,
    pub id: Uuid,
    /// What is not in the way: what is being moved, or the room that it goes into.
    pub without: &'a [MapItem],
}

impl Floor<'_> {
    fn has(&self, floor: Uuid) -> bool {
        self.map.floor(floor) == self.map.floor(self.id)
    }

    fn is_moved(&self, item: MapItem) -> bool {
        self.without.contains(&item)
    }

    fn taken(&self, new: New) -> Vec<Taken<'_>> {
        let mut taken = Vec::new();
        for shape in self.map.shapes.iter().filter(|shape| self.has(shape.floor)) {
            let in_the_way = match new {
                New::Ground(ground) => {
                    solid(Some(ground)) || solid(shape.ground) || shape.ground == Some(ground)
                }
                New::Place | New::Thing => solid(shape.ground),
            };
            if !in_the_way || self.is_moved(MapItem::Shape(shape.id)) {
                continue;
            }
            if let Some(mask) = &shape.mask {
                taken.push(Taken::Mask(mask));
            } else if shape.line {
                let wide = i32::from(shape.width).max(80) / 2;
                let parts = shape.points.windows(2);
                taken.extend(parts.map(|part| Taken::Area(Area::of(part).wider(wide))));
            } else {
                taken.push(Taken::Ground(&shape.points, Area::of(&shape.points)));
            }
        }
        for spot in self.map.spots.iter().filter(|spot| self.has(spot.floor)) {
            if !self.is_moved(MapItem::Place(spot.place.clone())) {
                taken.push(Taken::Area(Area::around(spot.at, 460, 320)));
            }
        }
        for thing in self.map.things.iter().filter(|thing| self.has(thing.floor)) {
            if !self.is_moved(MapItem::Thing(thing.id)) {
                taken.push(Taken::Area(Area::around(thing.at, 150, 150)));
            }
        }
        for stairs in &self.map.stairs {
            let here = stairs.floors.iter().any(|floor| self.has(*floor));
            if here && !self.is_moved(MapItem::Stairs(stairs.id)) {
                taken.push(Taken::Area(Area::around(stairs.at, 260, 260)));
            }
        }
        taken
    }

    /// The free spot closest to where it should be. If nothing is free, the one
    /// where the fewest other things are in the way.
    pub fn find(&self, new: New, wide: i32, high: i32, aim: Aim) -> MapPoint {
        let (met, at) = self.best(new, wide, high, aim);
        let near = (met > 0).then(|| aim.near()).flatten();
        near.and_then(|aim| self.find_free(new, wide, high, aim))
            .unwrap_or(at)
    }

    /// The same, or none if something is in the way everywhere.
    pub fn find_free(&self, new: New, wide: i32, high: i32, aim: Aim) -> Option<MapPoint> {
        let (met, at) = self.best(new, wide, high, aim);
        (met == 0).then_some(at)
    }

    /// Whatever a finger puts on something else lands beside it. A building can stand
    /// within a larger one, and a pin in a building.
    pub fn beside_others(&self, new: New, area: Area) -> Area {
        const NEAR: (i32, i32) = (260, 180);
        let is_on = |other: Area| {
            let holds = |one: Area, other: Area| {
                let [from, _, to, _] = other.corners();
                one.holds(from) && one.holds(to)
            };
            other.meets(area) && !holds(other, area) && !holds(area, other)
        };
        let (is_met, wide, high) = match new {
            New::Ground(ground) if built(Some(ground)) => {
                let mut others = self.map.shapes.iter().filter(|shape| {
                    built(shape.ground)
                        && !shape.line
                        && self.has(shape.floor)
                        && !self.is_moved(MapItem::Shape(shape.id))
                });
                // Walls that touch are meant to.
                let is_met = others.any(|shape| is_on(Area::of(&shape.points).wider(-8)));
                (is_met, area.wide(), area.high())
            }
            New::Place => {
                let near = Area::around(area.middle(), NEAR.0, NEAR.1);
                let mut others = self.map.spots.iter().filter(|spot| {
                    self.has(spot.floor) && !self.is_moved(MapItem::Place(spot.place.clone()))
                });
                (others.any(|spot| near.holds(spot.at)), NEAR.0, NEAR.1)
            }
            _ => return area,
        };
        if !is_met {
            return area;
        }
        if new == New::Ground(MapGround::Room) {
            return self.find_for_room(wide, high, Aim::Beside(area));
        }
        let free = self.find_free(new, wide, high, Aim::Beside(area));
        free.map_or(area, |at| Area::around(at, area.wide(), area.high()))
    }

    /// How many others are in the way at the best spot.
    fn best(&self, new: New, wide: i32, high: i32, aim: Aim) -> (usize, MapPoint) {
        let taken = self.taken(new);
        let far = MAP_LIMITS.far as i32;
        let (x, y) = (MARGIN + wide / 2, MARGIN + high / 2);
        let all = (x..=(far - x).max(x)).step_by(STEP).flat_map(|x| {
            (y..=(far - y).max(y))
                .step_by(STEP)
                .map(move |y| point(x, y))
        });
        let fits: Vec<MapPoint> = all.clone().filter(|at| aim.takes(*at)).collect();
        let fits = if fits.is_empty() { all.collect() } else { fits };
        let target = aim.target().unwrap_or_else(|| self.heart());
        let near = |at: MapPoint| {
            let x = i64::from(at.0) - i64::from(target.0);
            let y = i64::from(at.1) - i64::from(target.1);
            x * x + y * y
        };
        let mut fits = fits;
        fits.sort_by_key(|at| near(*at));
        let mut best = (usize::MAX, target);
        for at in fits {
            let area = Area::around(at, wide, high);
            let met = taken
                .iter()
                .filter(|one| one.meets(area))
                .take(best.0)
                .count();
            if met == 0 {
                return (0, at);
            }
            if met < best.0 {
                best = (met, at);
            }
        }
        best
    }

    /// The middle of what is there, so that a map grows from there.
    fn heart(&self) -> MapPoint {
        let spots = self.map.spots.iter().filter(|spot| self.has(spot.floor));
        let all: Vec<MapPoint> = spots.map(|spot| spot.at).collect();
        if all.is_empty() {
            point(2048, 2048)
        } else {
            Area::of(&all).middle()
        }
    }

    pub fn rooms(&self) -> impl Iterator<Item = (&MapShape, Area)> {
        let rooms = self.map.shapes.iter().filter(|shape| {
            shape.ground == Some(MapGround::Room) && !shape.line && self.has(shape.floor)
        });
        rooms
            .filter(|shape| !self.is_moved(MapItem::Shape(shape.id)))
            .map(|shape| (shape, Area::of(&shape.points)))
    }

    /// Rooms stand wall to wall in rows, with a corridor between every two rows.
    pub fn find_for_room(&self, wide: i32, high: i32, aim: Aim) -> Area {
        let rooms: Vec<Area> = self.rooms().map(|(_, area)| area).collect();
        let Some(first) = rooms.first().copied() else {
            return Area::around(
                self.find(New::Ground(MapGround::Room), wide, high, aim),
                wide,
                high,
            );
        };
        let from = match aim {
            Aim::Beside(area) | Aim::Side(area, _) | Aim::Inside(area) => area,
            Aim::Anywhere | Aim::Part(_) => first,
        };
        // Wall to wall beside any room, across the corridor, or back to back.
        let ends = rooms.iter().flat_map(|room| {
            let rows = [room.top, room.bottom + CORRIDOR, room.top - CORRIDOR - high];
            let across = rows
                .into_iter()
                .flat_map(|top| [room.right, room.left - wide, room.left].map(|left| (left, top)));
            across.chain([(room.left, room.bottom), (room.left, room.top - high)])
        });
        let areas = ends.map(|(left, top)| Area {
            left,
            top,
            right: left + wide,
            bottom: top + high,
        });
        let taken = self.taken(New::Ground(MapGround::Room));
        let free = areas.filter(|area| {
            *area == area.on_the_map()
                && aim.takes(area.middle())
                // Its own walls touch the others.
                && !taken.iter().any(|one| one.meets(area.wider(-8)))
        });
        // In a row first, then across the corridor.
        let order = |area: &Area| {
            let x = (area.middle().0 as i32 - from.middle().0 as i32).abs();
            let y = (area.middle().1 as i32 - from.middle().1 as i32).abs();
            x + y * 3 / 2
        };
        free.min_by_key(order).unwrap_or_else(|| {
            Area::around(
                self.find(New::Ground(MapGround::Room), wide, high, aim),
                wide,
                high,
            )
        })
    }

    /// How far this wall is from the closest one next to it, if they were meant to
    /// touch.
    fn close(&self, at: i32, walls: impl Fn(Area) -> [i32; 2]) -> Option<i32> {
        let all = self.rooms().flat_map(|(_, area)| walls(area));
        all.map(|wall| wall - at)
            .filter(|by| by.abs() <= SNAP)
            .min_by_key(|by| by.abs())
    }

    /// Moves a room so that its walls touch those of its neighbours, if they are
    /// close.
    pub fn snap(&self, area: Area) -> Area {
        let x = self
            .close(area.left, Area::sides)
            .or_else(|| self.close(area.right, Area::sides))
            .unwrap_or(0);
        let y = self
            .close(area.top, Area::ends)
            .or_else(|| self.close(area.bottom, Area::ends))
            .unwrap_or(0);
        Area {
            left: area.left + x,
            right: area.right + x,
            top: area.top + y,
            bottom: area.bottom + y,
        }
    }

    /// The same for the lower right corner only.
    pub fn snap_corner(&self, area: Area) -> Area {
        Area {
            right: area.right + self.close(area.right, Area::sides).unwrap_or(0),
            bottom: area.bottom + self.close(area.bottom, Area::ends).unwrap_or(0),
            ..area
        }
    }
}

/// The middle of the wall that two rooms share, if they touch.
pub(super) fn shared_wall(one: Area, other: Area) -> Option<MapPoint> {
    const DOOR: i32 = 120;
    let x = (one.left.max(other.left), one.right.min(other.right));
    let y = (one.top.max(other.top), one.bottom.min(other.bottom));
    let beside = one.right == other.left || one.left == other.right;
    let above = one.bottom == other.top || one.top == other.bottom;
    if (beside && y.1 - y.0 >= DOOR) || (above && x.1 - x.0 >= DOOR) {
        return Some(point((x.0 + x.1) / 2, (y.0 + y.1) / 2));
    }
    None
}

impl Aim {
    fn target(self) -> Option<MapPoint> {
        match self {
            Self::Anywhere => None,
            Self::Beside(area) | Self::Side(area, _) | Self::Inside(area) => Some(area.middle()),
            Self::Part(side) => {
                let (x, y) = towards(side);
                Some(point(2048 + x * 1_300, 2048 + y * 1_300))
            }
        }
    }

    /// If the side or the part that was asked for is full.
    pub fn near(self) -> Option<Self> {
        match self {
            Self::Side(area, _) => Some(Self::Beside(area)),
            Self::Part(_) => {
                let at = self.target()?;
                Some(Self::Beside(Area::around(at, 0, 0)))
            }
            Self::Anywhere | Self::Beside(_) | Self::Inside(_) => None,
        }
    }

    fn takes(self, at: MapPoint) -> bool {
        match self {
            Self::Anywhere | Self::Beside(_) | Self::Part(_) => true,
            Self::Inside(area) => area.wider(-60).holds(at),
            Self::Side(area, side) => {
                let from = area.middle();
                let x = i32::from(at.0) - i32::from(from.0);
                let y = i32::from(at.1) - i32::from(from.1);
                match towards(side) {
                    (0, way) => y * way > 0 && x.abs() <= y.abs(),
                    (way, 0) => x * way > 0 && y.abs() <= x.abs(),
                    (one, other) => {
                        let (x, y) = (x * one, y * other);
                        x > 0 && y > 0 && x <= y * 3 && y <= x * 3
                    }
                }
            }
        }
    }
}

/// Right and down.
pub(super) fn towards(side: MapSide) -> (i32, i32) {
    match side {
        MapSide::Middle => (0, 0),
        MapSide::North => (0, -1),
        MapSide::NorthEast => (1, -1),
        MapSide::East => (1, 0),
        MapSide::SouthEast => (1, 1),
        MapSide::South => (0, 1),
        MapSide::SouthWest => (-1, 1),
        MapSide::West => (-1, 0),
        MapSide::NorthWest => (-1, -1),
    }
}

/// The room or building in which a place is, if it has one of its own.
pub(super) fn walls_of<'a>(map: &'a StoryMap, place: &MapPlace) -> Option<&'a MapShape> {
    map.shapes.iter().find(|shape| {
        shape.belongs.as_ref() == Some(place)
            && !shape.line
            && matches!(shape.ground, Some(MapGround::Room | MapGround::Building))
    })
}
