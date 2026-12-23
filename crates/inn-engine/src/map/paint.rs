//! What was painted with a finger.

use std::collections::HashMap;

use inn_protocol::{MAP_LIMITS, MapMask, MapPoint, MapShape};

use super::room::{Area, is_inside};

type Corner = (i32, i32);

/// The outlines of what a mask covers, with soft corners. Holes are among them, so
/// what lies inside an even number of them is not covered.
pub(super) fn edges(mask: &MapMask) -> Vec<Vec<MapPoint>> {
    let outlines = outlines(mask);
    outlines
        .into_iter()
        .map(|outline| soft(&outline, mask.grid))
        .collect()
}

/// How many sides of its cells a mask has around it, which is quick to say.
pub(super) fn sides(mask: &MapMask) -> usize {
    let mut above = vec![false; usize::from(mask.wide) + 1];
    let mut sides = 0;
    // One row and one column more, where nothing is covered.
    for y in mask.top..=mask.top + mask.high {
        let mut before = false;
        for (x, above) in (mask.left..).zip(&mut above) {
            let here = mask.covers(x, y);
            sides += usize::from(here != before) + usize::from(here != *above);
            (before, *above) = (here, here);
        }
    }
    sides
}

/// Along the sides of the cells, from corner to corner, with the covered cells
/// always on the same hand.
fn outlines(mask: &MapMask) -> Vec<Vec<Corner>> {
    let covers = |x: i32, y: i32| {
        u16::try_from(x).is_ok_and(|x| u16::try_from(y).is_ok_and(|y| mask.covers(x, y)))
    };
    let mut leads: HashMap<Corner, Vec<Corner>> = HashMap::new();
    let mut starts = Vec::new();
    for y in i32::from(mask.top)..i32::from(mask.top) + i32::from(mask.high) {
        for x in i32::from(mask.left)..i32::from(mask.left) + i32::from(mask.wide) {
            if !covers(x, y) {
                continue;
            }
            let sides = [
                ((x, y), (x + 1, y), covers(x, y - 1)),
                ((x + 1, y), (x + 1, y + 1), covers(x + 1, y)),
                ((x + 1, y + 1), (x, y + 1), covers(x, y + 1)),
                ((x, y + 1), (x, y), covers(x - 1, y)),
            ];
            for (from, to, _) in sides.into_iter().filter(|(.., inner)| !inner) {
                leads.entry(from).or_default().push(to);
                starts.push(from);
            }
        }
    }
    let mut found = Vec::new();
    for start in starts {
        let mut outline = Vec::new();
        let mut here = start;
        let mut came = (0, 0);
        while let Some(next) = leads.get_mut(&here).filter(|next| !next.is_empty()) {
            // Where two cells touch at a corner only, they stay apart.
            let right = next.iter().position(|to| {
                let step = (to.0 - here.0, to.1 - here.1);
                step == (-came.1, came.0)
            });
            let to = next.swap_remove(right.unwrap_or(0));
            outline.push(here);
            came = (to.0 - here.0, to.1 - here.1);
            here = to;
        }
        if !outline.is_empty() {
            found.push(outline);
        }
    }
    found
}

/// Steps become slopes, and then every corner is cut twice.
fn soft(outline: &[Corner], grid: u16) -> Vec<MapPoint> {
    // In sixteenths of a cell.
    let next = |at: usize| outline[(at + 1) % outline.len()];
    let middles: Vec<Corner> = outline
        .iter()
        .enumerate()
        .map(|(at, one)| ((one.0 + next(at).0) * 8, (one.1 + next(at).1) * 8))
        .collect();
    // Never fewer than the four that a single cell has.
    let half = middles.len() / 2;
    let mut plain = straight(&[&middles[..=half]].concat());
    plain.pop();
    let mut rest = straight(&[&middles[half..], &middles[..1]].concat());
    rest.pop();
    plain.extend(rest);
    for _ in 0..2 {
        let ends = plain.iter().zip(plain.iter().cycle().skip(1));
        plain = ends
            .flat_map(|(one, other)| {
                let part = |near: Corner, far: Corner| {
                    ((near.0 * 3 + far.0) / 4, (near.1 * 3 + far.1) / 4)
                };
                [part(*one, *other), part(*other, *one)]
            })
            .collect();
    }
    let far = MAP_LIMITS.far as i32;
    let scale = |at: i32| (at * (far + 1) / (i32::from(grid) * 16)).clamp(0, far) as u16;
    plain
        .into_iter()
        .map(|(x, y)| MapPoint(scale(x), scale(y)))
        .collect()
}

/// Leaves out the points that lie less than half a cell beside the line between
/// those that stay (Douglas and Peucker).
fn straight(points: &[Corner]) -> Vec<Corner> {
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return Vec::new();
    };
    let (wide, high) = (last.0 - first.0, last.1 - first.1);
    let length = f64::from(wide).hypot(f64::from(high));
    let beside = |at: &Corner| {
        let (x, y) = (at.0 - first.0, at.1 - first.1);
        if length == 0.0 {
            return f64::from(x).hypot(f64::from(y));
        }
        f64::from(x * high - y * wide).abs() / length
    };
    let worst = points
        .iter()
        .enumerate()
        .max_by(|(_, one), (_, other)| beside(one).total_cmp(&beside(other)));
    match worst {
        Some((at, one)) if beside(one) > 7.0 && at > 0 && at < points.len() - 1 => {
            let mut all = straight(&points[..=at]);
            all.pop();
            all.extend(straight(&points[at..]));
            all
        }
        _ => vec![*first, *last],
    }
}

/// The width of a line that has none of its own.
pub const USUAL: u16 = 120;

/// The cells of the whole map, while something is painted on them.
pub(super) struct Cells {
    grid: u16,
    covered: Vec<bool>,
}

impl Cells {
    pub fn new() -> Self {
        let grid = MAP_LIMITS.cells as u16;
        Self {
            grid,
            covered: vec![false; usize::from(grid) * usize::from(grid)],
        }
    }

    /// What a piece of ground covers, however it is stored.
    pub fn of(shape: &MapShape) -> Self {
        let mut cells = Self::new();
        if shape.line {
            let width = if shape.width == 0 { USUAL } else { shape.width };
            cells.stroke(&shape.points, width);
            return cells;
        }
        cells.each(|x, y, middle| match &shape.mask {
            Some(mask) => {
                // One with a grid of another size is still at the same spot.
                let same =
                    |at: u16| (u32::from(at) * u32::from(mask.grid) / MAP_LIMITS.cells) as u16;
                mask.covers(same(x), same(y))
            }
            None => is_inside(&shape.points, middle),
        });
        cells
    }

    pub fn each(&mut self, covers: impl Fn(u16, u16, MapPoint) -> bool) {
        let cell = (MAP_LIMITS.far as u16 + 1) / self.grid;
        for y in 0..self.grid {
            for x in 0..self.grid {
                let middle = MapPoint(x * cell + cell / 2, y * cell + cell / 2);
                let at = usize::from(y) * usize::from(self.grid) + usize::from(x);
                self.covered[at] |= covers(x, y, middle);
            }
        }
    }

    /// Covers what a round brush touches on its way along these points.
    pub fn stroke(&mut self, points: &[MapPoint], width: u16) {
        let cell = (MAP_LIMITS.far as i64 + 1) / i64::from(self.grid);
        // A thin one still leaves something behind.
        let reach = (i64::from(width) / 2).max(cell * 3 / 4);
        let single = [points, points].concat();
        let points = if points.len() == 1 { &single } else { points };
        for part in points.windows(2) {
            let range = |one: u16, other: u16| {
                let near = |at: i64| (at / cell).clamp(0, i64::from(self.grid) - 1);
                near(i64::from(one.min(other)) - reach)..=near(i64::from(one.max(other)) + reach)
            };
            for y in range(part[0].1, part[1].1) {
                for x in range(part[0].0, part[1].0) {
                    let middle = |at: i64| (at * cell + cell / 2) as u16;
                    if beside(part[0], part[1], MapPoint(middle(x), middle(y))) <= reach * reach {
                        self.covered[(y * i64::from(self.grid) + x) as usize] = true;
                    }
                }
            }
        }
    }

    /// How wide one cell is.
    pub fn wide(&self) -> u16 {
        (MAP_LIMITS.far as u16 + 1) / self.grid
    }

    /// The middle of every covered cell.
    pub fn middles(&self) -> Vec<MapPoint> {
        let (cell, grid) = (self.wide(), usize::from(self.grid));
        let covered = self.covered.iter().enumerate();
        covered
            .filter(|(_, covered)| **covered)
            .map(|(at, _)| {
                let middle = |at: usize| at as u16 * cell + cell / 2;
                MapPoint(middle(at % grid), middle(at / grid))
            })
            .collect()
    }

    pub fn holds(&self, MapPoint(x, y): MapPoint) -> bool {
        let (cell, grid) = (self.wide(), usize::from(self.grid));
        self.covered[usize::from(y / cell) * grid + usize::from(x / cell)]
    }

    /// With everything that is this close.
    pub fn wider(&self, by: i32) -> Self {
        let mut wider = Self::new();
        for at in self.middles() {
            wider.stroke(&[at], (by * 2) as u16);
        }
        wider
    }

    /// Around all that is covered.
    pub fn area(&self) -> Option<Area> {
        self.mask().map(|mask| Area::of_mask(&mask))
    }

    pub fn add(&mut self, other: &Self) {
        let both = self.covered.iter_mut().zip(&other.covered);
        both.for_each(|(one, other)| *one |= other);
    }

    pub fn wipe(&mut self, other: &Self) {
        let both = self.covered.iter_mut().zip(&other.covered);
        both.for_each(|(one, other)| *one &= !other);
    }

    /// Whether they have a cell in common, or lie next to each other.
    pub fn touches(&self, other: &Self) -> bool {
        let grid = usize::from(self.grid);
        let near = |at: usize| {
            other.covered[at]
                || (!at.is_multiple_of(grid) && other.covered[at - 1])
                || (at % grid + 1 < grid && other.covered[at + 1])
                || (at >= grid && other.covered[at - grid])
                || other.covered.get(at + grid).is_some_and(|covered| *covered)
        };
        let mut covered = self.covered.iter().enumerate();
        covered.any(|(at, covered)| *covered && near(at))
    }

    /// Whether they have a cell in common.
    pub fn meets(&self, other: &Self) -> bool {
        let mut both = self.covered.iter().zip(&other.covered);
        both.any(|(one, other)| *one && *other)
    }

    /// The same cells somewhere else. `back` says where a spot was before.
    pub fn moved(&self, back: impl Fn(MapPoint) -> Option<MapPoint>) -> Self {
        let mut moved = Self::new();
        let cell = (MAP_LIMITS.far as u16 + 1) / self.grid;
        let grid = usize::from(self.grid);
        moved.each(|_, _, middle| {
            let Some(MapPoint(x, y)) = back(middle) else {
                return false;
            };
            self.covered[usize::from(y / cell) * grid + usize::from(x / cell)]
        });
        moved
    }

    /// None if nothing is left.
    pub fn mask(&self) -> Option<MapMask> {
        let grid = usize::from(self.grid);
        MapMask::of(self.grid, |x, y| {
            self.covered[usize::from(y) * grid + usize::from(x)]
        })
    }
}

/// How far apart two points are, squared.
pub(super) fn squared(one: MapPoint, other: MapPoint) -> i64 {
    let [x, y] = [(one.0, other.0), (one.1, other.1)].map(|(a, b)| i64::from(a) - i64::from(b));
    x * x + y * y
}

/// How far a point is from the line between two others, squared.
pub(super) fn beside(one: MapPoint, other: MapPoint, at: MapPoint) -> i64 {
    let number = |point: MapPoint| (i64::from(point.0), i64::from(point.1));
    let ((ax, ay), (bx, by), (x, y)) = (number(one), number(other), number(at));
    let long = squared(one, other).max(1);
    let along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)).clamp(0, long);
    let (nx, ny) = (ax + (bx - ax) * along / long, ay + (by - ay) * along / long);
    (x - nx).pow(2) + (y - ny).pow(2)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn covered(edges: &[Vec<MapPoint>], x: u16, y: u16) -> bool {
        let inside = edges.iter().filter(|edge| is_inside(edge, MapPoint(x, y)));
        inside.count() % 2 == 1
    }

    #[test]
    fn an_outline_goes_around_what_is_covered_and_around_holes() {
        // A ring, and one cell that only touches it at a corner.
        let ring = |x: u16, y: u16| {
            let far = (i32::from(x) - 64).pow(2) + (i32::from(y) - 64).pow(2);
            (400..1600).contains(&far) || (x, y) == (10, 10) || (x, y) == (11, 11)
        };
        let mask = MapMask::of(128, ring).unwrap();
        let edges = edges(&mask);
        let around = outlines(&mask).iter().map(Vec::len).sum::<usize>();
        assert_eq!(sides(&mask), around);
        assert_eq!(edges.len(), 4);
        assert!(edges.iter().all(|edge| edge.len() < 300));
        let mut wrong = 0;
        for y in 0..128 {
            for x in 0..128 {
                let inside = covered(&edges, x * 32 + 16, y * 32 + 16);
                wrong += usize::from(inside != ring(x, y));
            }
        }
        // Only along the edge, where it was made soft.
        assert!(wrong < 60, "{wrong}");
    }

    #[test]
    fn a_finger_paints_and_wipes() {
        let line = [MapPoint(500, 1000), MapPoint(2500, 1000)];
        let mut cells = Cells::new();
        cells.stroke(&line, 400);
        let covers = |cells: &Cells, x: u16, y: u16| {
            cells.mask().is_some_and(|mask| mask.covers(x / 32, y / 32))
        };
        assert!(covers(&cells, 1500, 1000) && covers(&cells, 1500, 1180));
        assert!(covers(&cells, 340, 1000) && !covers(&cells, 1500, 1250));
        let mut across = Cells::new();
        across.stroke(&[MapPoint(1500, 0), MapPoint(1500, 4095)], 200);
        assert!(across.touches(&cells));
        cells.wipe(&across);
        assert!(!covers(&cells, 1500, 1000) && covers(&cells, 1300, 1000));
        assert_eq!(edges(&cells.mask().unwrap()).len(), 2);
        let mut far = Cells::new();
        far.stroke(&[MapPoint(4000, 4000)], 1);
        assert!(!far.touches(&cells) && far.mask().is_some());
        cells.wipe(&Cells::of(&MapShape {
            id: uuid::Uuid::nil(),
            ground: None,
            points: vec![
                MapPoint(0, 0),
                MapPoint(4095, 0),
                MapPoint(4095, 4095),
                MapPoint(0, 4095),
            ],
            mask: None,
            line: false,
            width: 0,
            height: 0,
            name: String::new().into(),
            form: String::new().into(),
            colour: String::new().into(),
            theme: String::new().into(),
            floor: uuid::Uuid::nil(),
            belongs: None,
        }));
        assert!(cells.mask().is_none());
    }

    #[test]
    fn all_of_the_map_can_be_covered() {
        let all = edges(&MapMask::of(128, |_, _| true).unwrap());
        assert_eq!(all.len(), 1);
        assert!(covered(&all, 2000, 2000) && covered(&all, 100, 100));
        let one = edges(&MapMask::of(1, |_, _| true).unwrap());
        assert!(covered(&one, 2000, 2000));
    }
}
