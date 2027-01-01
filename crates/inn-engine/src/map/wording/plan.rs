//! A plan: an AI only says what is there, and the app lays it out.
//!
//! Small models can name the rooms of an inn, but not say where each of them lies. So no
//! line of a plan needs a spot, and none can be wrong because of one. Each line becomes
//! one change that the person can leave out.

use super::super::house::{is_laid_out, stairs_at};
use super::super::room::is_inside;
use super::super::steps::IN_ROOMS;
use super::super::words;
use super::*;
use std::cmp::Ordering;

/// How an AI writes a plan.
pub const PLAN_LINES: &str = "\
If the story plays in one building, ship, station or cave:
INSIDE Ferry Inn
FLOOR Cellar
Wine store | small | barrels
FLOOR Ground floor
Hall | large | fireplace, tables
Office | small | desk, chest
FLOOR Attic
Spare room | small | bed
AROUND IT
Yard | well, cart
END

A building or a wing that has rooms of its own gets an INSIDE of its own below that, with its name behind it:
INSIDE University
East wing | large
Library | large | shelves
INSIDE East wing
Lecture hall | large | benches
Laboratory | small | table
END

If it plays outdoors, or in more than one house, such as in a village, a city or a whole country:
OUTSIDE country
Ferry house | west | house, boat, lake
Old gate | middle | wall, rocks
Crow Wood | north | wood
RIVER north to south
ROAD Ferry house - Old gate
END
What the inside of one of these places has to show comes below that, as INSIDE with its name.

INSIDE: behind it stands the name of the building. Then every floor or deck from the lowest to the highest, each with its rooms. One is enough if there are no others. Write how large a room is, small, usual or large, and then what stands in it. AROUND IT only what lies around the building, if anything does.
OUTSIDE: behind it stands country, city, desert, snow, sea or space. Each place on a line of its own, then where it lies, north, north-east, east, south-east, south, south-west, west, north-west or middle, and then what is there: first the ground if it is sea, lake, wood, hill, field, square or sand, and then what stands on it, such as a house, chapel, shop, tower, bridge, boat, well or rocks. RIVER and ROAD only if there are any.
Never more than four things on a line, in one or two plain words each. No people.
Every place that the story knows already must be there once, under exactly the name that it has below. If one of them is the building itself, leave it out. Then add what the story says of the place, and what such a place cannot do without. Six to twelve places in all.";

/// More rooms and places than this are not read.
const PLACES: usize = 24;
/// How many things one line can have.
const THINGS: usize = 6;
/// How deep a room is, and a corridor with rooms on both sides.
const DEEP: i32 = 480;
const CORRIDOR: i32 = 240;
/// The widest that a floor can be, and the deepest, with places on both sides of it.
const WIDEST: i32 = 3_700;
const DEEPEST: i32 = 3_000;
/// The middle of the map.
const MIDDLE: i32 = 2_048;
/// How far a place in the west lies from one in the middle.
const APART: i32 = 1_150;

/// Which map a plan is for.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum PlanFor {
    /// The one that is looked at.
    Here,
    /// Another one that is there already.
    Map(Uuid),
    /// One inside this place, which has none yet.
    Inside(MapPlace),
}

private_debug!(PlanFor);

/// None if the text is no plan, but lines as in [`STEP_LINES`]. A plan of a building goes
/// into the house that it names or in which the persona is, and `here` is that one. A
/// plan of a village goes onto the map around the house that is looked at.
pub fn plan_for(
    seen: &Atlas,
    map: Uuid,
    names: &[NamedPlace],
    here: Option<&MapPlace>,
    text: &str,
) -> Option<PlanFor> {
    let blocks = blocks(text);
    let Block { plan, text, .. } = blocks.first()?;
    let (plan, text) = (*plan, &**text);
    let book = Book::new(seen, map, names, Uuid::nil());
    let house = book.ground.and_then(|ground| ground.inside.as_ref());
    if plan == Plan::Outside {
        let around = house.and_then(|house| seen.stands(house));
        return Some(around.map_or(PlanFor::Here, |(around, _)| PlanFor::Map(around.map)));
    }
    let spots = book.ground.map_or(&[][..], |ground| &ground.spots);
    if house.is_some() || spots.is_empty() {
        return Some(PlanFor::Here);
    }
    let said = Said::read(text, plan, GROUND_FLOOR);
    let has = |place: &MapPlace| {
        let name = book.place(place).map(key);
        name.is_some_and(|name| said.rooms.iter().any(|room| key(&room.name) == name))
    };
    let is_house = |place: &MapPlace| {
        let name = book.place(place).unwrap_or_default();
        !name.is_empty() && words::inner(name).is_none()
    };
    let named = spots.iter().map(|spot| &spot.place).find(|place| {
        let name = book.place(place).map(key);
        name.is_some() && name == said.house.as_deref().map(key)
    });
    // Where the persona is can be a room itself. Then the plan has it among others.
    let is_room = |here: &MapPlace| {
        let mut others = spots
            .iter()
            .map(|spot| &spot.place)
            .filter(|one| *one != here);
        has(here) && (said.house.is_some() || others.any(has))
    };
    let here = here.filter(|here| spots.iter().any(|spot| spot.place == **here) && !is_room(here));
    // The house with the most rooms that the plan names.
    let rooms = |place: &MapPlace| {
        let inner = seen
            .maps
            .iter()
            .find(|map| map.inside.as_ref() == Some(place));
        let rooms = inner.map_or(&[][..], |map| &map.spots);
        rooms.iter().filter(|spot| has(&spot.place)).count()
    };
    let most = spots.iter().map(|spot| (rooms(&spot.place), &spot.place));
    let most = most.max_by_key(|(rooms, _)| *rooms);
    let most = most.filter(|(rooms, _)| *rooms > 0).map(|(_, place)| place);
    // One that the map does not have is new, unless it is only called otherwise.
    let is_here = |here: &&MapPlace| {
        let own = book.place(here).unwrap_or_default();
        let house = said.house.as_deref();
        house.is_none_or(|house| is_same_house(house, own))
    };
    let here = here.filter(is_here);
    let Some(house) = named.or(most).or(here).filter(|place| is_house(place)) else {
        return Some(PlanFor::Here);
    };
    let inner = seen
        .maps
        .iter()
        .find(|map| map.inside.as_ref() == Some(house));
    Some(inner.map_or_else(
        || PlanFor::Inside(house.clone()),
        |inner| PlanFor::Map(inner.map),
    ))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Plan {
    Inside,
    Outside,
}

pub(super) fn plan_of(text: &str) -> Option<Plan> {
    let mut lines = text.lines().map(bare).filter(|line| !line.is_empty());
    // A word such as "MAP" or "PLAN" can stand before it.
    lines.by_ref().take(3).find_map(|line| head(&line))
}

/// What an answer says of one map.
#[derive(Clone)]
pub(super) struct Block {
    pub plan: Plan,
    /// The name behind "INSIDE", if there is one.
    pub house: Option<String>,
    pub text: String,
}

/// A plan in its parts, one for each map. What lies outdoors comes first.
pub(super) fn blocks(text: &str) -> Vec<Block> {
    let mut all: Vec<Block> = Vec::new();
    if plan_of(text).is_none() {
        return all;
    }
    let mut at = None;
    let mut before = String::new();
    for raw in text.lines() {
        let line = bare(raw);
        // Below the end of a wing it goes on with its building.
        if let (Some(now), "END") = (at, &*line) {
            let is_wing = |one: &Block| one.house.as_deref().is_some_and(words::is_part);
            if is_wing(&all[now]) {
                let is_house = |one: &Block| one.plan == Plan::Inside && !is_wing(one);
                at = Some(all.iter().rposition(is_house).unwrap_or(now));
            }
            continue;
        }
        if let Some(plan) = head(&line) {
            let house = line.split_once("INSIDE").map(|(_, name)| bare(name));
            let house = house.map(|name| bare(name.trim_start_matches(':')));
            let house = house.filter(|name| plan == Plan::Inside && !name.is_empty());
            let same = |one: &Block| {
                let named = |name: &Option<String>| name.as_deref().map(key);
                one.plan == plan && (house.is_none() || named(&one.house) == named(&house))
            };
            let old = all.iter().rposition(same);
            at = Some(old.unwrap_or(all.len()));
            if old.is_none() {
                let text = std::mem::take(&mut before);
                all.push(Block { plan, house, text });
            }
        }
        let text = match at {
            Some(at) => &mut all[at].text,
            None => &mut before,
        };
        text.push_str(raw);
        text.push('\n');
    }
    all.sort_by_key(|one| one.plan == Plan::Inside);
    all
}

/// Whether two names can be meant for one house, such as "Lantern Inn" for "The Lantern"
/// or "Inn" for "The Lantern Inn".
pub(super) fn is_same_house(one: &str, other: &str) -> bool {
    let words = |name: &str| -> HashSet<String> {
        let name = key(name);
        let all = name.split([' ', ',']).filter(|word| word.len() > 2);
        all.map(str::to_owned).collect()
    };
    let (one, other) = (words(one), words(other));
    let own = |all: &HashSet<String>| -> HashSet<String> {
        let own = all.iter().filter(|word| !words::has_rooms(word));
        own.cloned().collect()
    };
    let (sure, sure_other) = (own(&one), own(&other));
    if sure.is_empty() || sure_other.is_empty() {
        // Only the word for its kind.
        return !one.is_disjoint(&other) || one.is_empty();
    }
    !sure.is_disjoint(&sure_other)
}

impl Block {
    /// The rooms that it names, as they are written.
    pub fn rooms(&self) -> Vec<String> {
        let said = Said::read(&self.text, self.plan, GROUND_FLOOR);
        said.rooms.into_iter().map(|room| room.name).collect()
    }
}

fn head(line: &str) -> Option<Plan> {
    let line = line.trim_start_matches("PLAN").trim_start();
    let word = line.split(|c: char| !c.is_alphabetic()).next()?;
    match word {
        _ if line.contains('|') => None,
        "INSIDE" => Some(Plan::Inside),
        "OUTSIDE" => Some(Plan::Outside),
        _ => None,
    }
}

/// One change of a plan.
#[derive(Clone)]
pub(super) struct Item {
    /// As the person reads it.
    pub line: String,
    part: Part,
}

#[derive(Clone)]
enum Part {
    /// As in [`STEP_LINES`].
    Line(String),
    /// The floor that every map begins with gets this name.
    Name(String),
    /// Next to the last one, or to the first.
    Floor {
        name: String,
        above: bool,
    },
    Room {
        name: String,
        on: String,
        lies: Lies,
        has: Vec<Put>,
    },
    Stairs {
        from: String,
        to: String,
        at: MapWhere,
        /// Those that the app put up, before the rooms got their new spots.
        instead: Vec<Uuid>,
    },
    Place {
        name: String,
        at: MapPoint,
        ground: Option<MapGround>,
        has: Vec<String>,
    },
    Sea(MapSide),
    Problem(LineProblem),
}

/// Where a room lies.
#[derive(Clone)]
enum Lies {
    /// The app lays out the whole house.
    At(Area, MapGround),
    /// Next to the rooms that somebody drew.
    Beside(MapSize),
    /// It is there already, and stays as it is.
    There,
}

#[derive(Clone)]
struct Put {
    word: String,
    /// Anywhere in the room if there is none.
    at: Option<MapPoint>,
}

struct Room {
    name: String,
    size: Option<MapSize>,
    floor: usize,
    /// Around the house and not in it.
    out: bool,
    has: Vec<String>,
}

struct Spot {
    name: String,
    side: Option<MapSide>,
    has: Vec<String>,
}

/// A river or a road.
struct Way {
    word: &'static str,
    /// A place or a side.
    ends: [String; 2],
}

impl Way {
    /// As in [`STEP_LINES`].
    fn line(&self) -> String {
        let end = |name: &String| {
            side_of(name).map_or(name.clone(), |side| format!("the {}", side_name(side)))
        };
        let [from, to] = self.ends.each_ref().map(end);
        format!("add {} from {from} to {to}", self.word)
    }
}

/// What the lines say, before anything has a spot.
#[derive(Default)]
struct Said {
    /// The name of the building.
    house: Option<String>,
    theme: Option<&'static str>,
    floors: Vec<String>,
    /// The floor that the next room is on.
    now: usize,
    rooms: Vec<Room>,
    spots: Vec<Spot>,
    ways: Vec<Way>,
    problems: Vec<(String, LineProblem)>,
}

fn size_word(word: &str) -> Option<MapSize> {
    match &*key(word) {
        "small" | "little" | "tiny" => Some(MapSize::Small),
        "usual" | "medium" | "normal" => Some(MapSize::Usual),
        "large" | "big" | "huge" | "wide" => Some(MapSize::Large),
        _ => None,
    }
}

/// "In the north", "to the North-East".
fn side_of(word: &str) -> Option<MapSide> {
    let word = bare(word).to_lowercase();
    let starts = ["in the ", "to the ", "on the ", "the ", "far "];
    let word = starts.iter().fold(&*word, |word, start| {
        word.strip_prefix(start).unwrap_or(word)
    });
    side_word(&word.replace(' ', "-"))
}

/// What comes behind "FLOOR", "DECK 2" and the like.
fn floor_of(line: &str) -> Option<String> {
    let (word, rest) = line.split_once([' ', ':']).unwrap_or((line, ""));
    if !["FLOOR", "DECK", "LEVEL"].contains(&word) {
        return None;
    }
    let name = bare(rest.trim_start_matches([':', ' ']));
    let is_number = !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_digit());
    Some(match (&*name, is_number) {
        ("", _) => GROUND_FLOOR.to_owned(),
        (_, true) => format!("{} {name}", titled(word)),
        _ => titled(&name),
    })
}

/// How high a floor of this name lies. None if the name does not say.
fn rank_of(name: &str) -> Option<i32> {
    let name = key(name);
    name.split(' ').find_map(|word| {
        Some(match word {
            "cellar" | "basement" | "crypt" | "dungeon" => -1,
            "ground" => 0,
            "first" => 1,
            "second" => 2,
            "third" => 3,
            "fourth" => 4,
            "fifth" => 5,
            "attic" | "loft" | "roof" | "rooftop" => 99,
            _ => return None,
        })
    })
}

/// None if the line is not about a river or a road.
fn way_of(line: &str) -> Option<Way> {
    let (word, rest) = line.split_once([' ', ':'])?;
    let word = match word {
        "RIVER" => "river",
        "ROAD" => "road",
        _ => return None,
    };
    let rest = rest.trim_start_matches([':', ' ']);
    let rest = after(rest, &["from "]).unwrap_or(rest);
    let between = [" - ", " – ", " — ", " -> ", " → ", " to ", " and ", "-"];
    let (from, to) = between.iter().find_map(|one| rest.split_once(one))?;
    let ends = [from, to].map(bare);
    Some(Way { word, ends })
}

/// "Road | north | snow" is no place, but a road from there.
fn is_way(name: &str) -> Option<&'static str> {
    match &*key(name) {
        "road" | "street" | "path" | "crossroads" => Some("road"),
        "river" | "stream" => Some("river"),
        _ => None,
    }
}

/// Models like to write names in capitals.
fn titled(name: &str) -> String {
    let is_loud = name.chars().count() > 3 && !name.chars().any(char::is_lowercase);
    if is_loud {
        return words::capital(&name.to_lowercase());
    }
    words::capital(name)
}

/// "DECK Main deck" is the main deck: models take the word before a floor for a form.
fn unmarked(name: &str) -> &str {
    let is_loud = |word: &str| word.len() > 3 && word.chars().all(char::is_uppercase);
    match name.split_once(' ') {
        Some((word, rest)) if is_loud(word) && rest.contains(char::is_lowercase) => {
            rest.trim_start()
        }
        _ => name,
    }
}

/// "4 guest rooms" as four of them.
fn each(name: &str) -> Vec<String> {
    let one = vec![name.to_owned()];
    let Some((count, rest)) = name.split_once(' ') else {
        return one;
    };
    let many = number(&count.to_lowercase()).filter(|many| (2..=8).contains(many));
    match (many, rest.strip_suffix('s')) {
        (Some(many), Some(rest)) => (1..=many)
            .map(|at| format!("{} {at}", words::capital(rest)))
            .collect(),
        _ => one,
    }
}

impl Said {
    fn read(text: &str, plan: Plan, floor: &str) -> Self {
        let mut said = Self::default();
        let mut out = plan == Plan::Outside;
        for raw in text.lines() {
            let line = bare(raw);
            let word = line.trim_end_matches(':');
            if line.is_empty() || matches!(word, "END" | "MAP" | "PLAN") {
                continue;
            }
            if line.chars().count() > LETTERS {
                said.problems.push((line, Unclear));
                continue;
            }
            if head(&line).is_some() {
                let mut words = line.split(|c: char| !c.is_alphabetic()).skip(1);
                said.theme = said.theme.or_else(|| words.find_map(theme));
                let name = line.split_once("INSIDE").map(|(_, name)| bare(name));
                let name = name.map(|name| bare(name.trim_start_matches(':')));
                let name = name.filter(|name| !name.is_empty());
                said.house = said.house.or(name);
                continue;
            }
            if word.starts_with("AROUND") {
                out = true;
                continue;
            }
            let cells: Vec<String> = line.split('|').map(bare).collect();
            if let (Some(name), [_], Plan::Inside) = (floor_of(&line), &cells[..], plan) {
                out = false;
                said.floor(name);
                continue;
            }
            if let Some(way) = way_of(&line) {
                said.ways.push(way);
                continue;
            }
            // A sentence, and no place.
            if cells.len() < 2 && (plan == Plan::Outside || line.split(' ').count() > 5) {
                said.problems.push((line, Unclear));
                continue;
            }
            let (name, cells) = (titled(unmarked(&cells[0])), &cells[1..]);
            if name.is_empty() || key(&name) == "end" {
                continue;
            }
            if said.rooms.len() + said.spots.len() >= PLACES {
                said.problems.push((line, TooMany));
                break;
            }
            let things = |from: bool| -> Vec<String> {
                let all = cells
                    .iter()
                    .skip(usize::from(from))
                    .flat_map(|one| list(one));
                let all = all.map(|one| {
                    let word = after(&one, &["a ", "an ", "the ", "some "]).map(str::to_owned);
                    word.unwrap_or(one)
                });
                let all = all.filter(|one| key(one) != "none" && key(one) != "nothing");
                all.take(THINGS).collect()
            };
            if plan == Plan::Outside {
                let side = cells.first().and_then(|one| side_of(one));
                let has = things(side.is_some());
                said.spots.push(Spot { name, side, has });
                continue;
            }
            // "Ground floor | large | hall, kitchen" is a floor, and what it has are rooms.
            if key(&name).ends_with(" floor") && !out {
                if cells.is_empty() {
                    said.floor(name);
                    continue;
                }
                let has = things(cells.first().and_then(|one| size_word(one)).is_some());
                let is_thing = |one: &str| is_plain(one) || kind_of(&key(one)).is_some();
                let rooms = has.iter().filter(|one| !is_thing(one));
                let rooms: Vec<String> = rooms.map(|one| words::capital(one)).collect();
                if !rooms.is_empty() {
                    said.floor(name);
                    said.rooms.extend(rooms.into_iter().map(|name| Room {
                        name,
                        size: None,
                        floor: said.now,
                        out,
                        has: Vec::new(),
                    }));
                    continue;
                }
            }
            // "FLOOR Rooftop | large" is both.
            let is_floor = floor_of(line.split('|').next().unwrap_or_default()).is_some();
            if is_floor && !out && storey(&name) != Ordering::Equal {
                said.floor(name.clone());
            }
            if said.floors.is_empty() {
                said.floor(floor.to_owned());
            }
            let size = cells.first().and_then(|one| size_word(one));
            for name in each(&name) {
                said.rooms.push(Room {
                    name,
                    size,
                    floor: said.now,
                    out,
                    has: things(size.is_some()),
                });
            }
        }
        said.sort();
        let entrance = said.entrance();
        for room in said.rooms.iter_mut().filter(|room| room.out) {
            room.floor = entrance;
        }
        said
    }

    fn floor(&mut self, name: String) {
        let at = self.floors.iter().position(|one| key(one) == key(&name));
        self.now = at.unwrap_or(self.floors.len());
        if at.is_none() {
            self.floors.push(name);
        }
    }

    /// From the lowest floor to the highest, if their names tell which is which.
    fn sort(&mut self) {
        let ranks: Option<Vec<i32>> = self.floors.iter().map(|name| rank_of(name)).collect();
        let Some(ranks) = ranks else { return };
        let mut order: Vec<usize> = (0..ranks.len()).collect();
        order.sort_by_key(|at| ranks[*at]);
        self.floors = order.iter().map(|at| self.floors[*at].clone()).collect();
        for room in &mut self.rooms {
            room.floor = order.iter().position(|at| *at == room.floor).unwrap_or(0);
        }
    }

    /// The floor on which one comes in.
    fn entrance(&self) -> usize {
        let has = |words: &'static [&str]| {
            move |name: &String| {
                let name = key(name);
                words.iter().any(|word| name.contains(word))
            }
        };
        let mut floors = self.floors.iter();
        let found = floors.clone().position(has(&["ground", "entrance"]));
        let found = found.or_else(|| floors.clone().position(has(&["main", "first"])));
        let below = has(&[
            "cellar", "basement", "below", "lower", "hold", "crypt", "dungeon",
        ]);
        let found = found.or_else(|| floors.position(|name| !below(name)));
        found.unwrap_or(0)
    }
}

/// Rows of about the same width, for what is this wide. As many as it takes for none to be
/// wider than a floor.
fn in_rows(wide: &[i32], least: usize) -> Vec<std::ops::Range<usize>> {
    const MOST: i32 = 10;
    let all: i32 = wide.iter().sum();
    let many = (all + WIDEST - 1) / WIDEST;
    let many = (many.min(MOST) as usize).max(least).min(wide.len()).max(1);
    let mut from = 0;
    let rows = (1..=many).map(|row| {
        let before = |at: &usize| wide[..*at].iter().sum::<i32>();
        let ideal = all * row as i32 / many as i32;
        let ends = from + 1..=wide.len() + row - many;
        let end = ends.min_by_key(|at| (before(at) - ideal).abs());
        let start = from;
        from = end.unwrap_or(wide.len());
        start..from
    });
    rows.collect()
}

/// Side by side in one row or two, with a corridor between them if there is one. All
/// rows are equally wide, so that a house has straight walls. Every room comes with the
/// width that it would like to have, and with whether it is a corridor.
fn laid(rooms: &[(i32, bool)]) -> Vec<Area> {
    let corridor = rooms.iter().position(|(_, is_corridor)| *is_corridor);
    let corridor = corridor.filter(|_| rooms.len() > 2);
    let others: Vec<usize> = (0..rooms.len())
        .filter(|at| Some(*at) != corridor)
        .collect();
    let wide = |row: &[usize]| -> i32 { row.iter().map(|at| rooms[*at].0).sum() };
    let least = if corridor.is_some() || others.len() > 3 {
        2
    } else {
        1
    };
    let sums: Vec<i32> = others.iter().map(|at| rooms[*at].0).collect();
    let rows = in_rows(&sums, least);
    let rows: Vec<&[usize]> = rows.into_iter().map(|row| &others[row]).collect();
    let all = rows.iter().map(|row| wide(row)).max();
    let all = all.unwrap_or_default().min(WIDEST);
    let left = MIDDLE - all / 2;
    let between = corridor.map_or(0, |_| CORRIDOR);
    let count = rows.len() as i32;
    let deep = DEEP.min((DEEPEST - between) / count);
    let first = MIDDLE - (count * deep + between) / 2;
    let hall = first + (count / 2) * deep;
    let mut areas = vec![Area::around(MapPoint(0, 0), 0, 0); rooms.len()];
    for (at, row) in (0..).zip(&rows) {
        let beyond = if at < count / 2 { 0 } else { between };
        let top = first + at * deep + beyond;
        let sum = wide(row).max(1);
        let mut before = 0;
        for at in *row {
            // From the sum, so that no gap comes from rounding.
            let from = left + before * all / sum;
            before += rooms[*at].0;
            areas[*at] = Area {
                left: from,
                top,
                right: left + before * all / sum,
                bottom: top + deep,
            };
        }
    }
    if let Some(at) = corridor {
        areas[at] = Area {
            left,
            top: hall,
            right: left + all,
            bottom: hall + between,
        };
    }
    areas
}

/// Free spots in a room, the best first: the corners, then along the walls. Never under
/// the name of the room, nor in front of a door in the middle of a wall.
fn free_in(room: Area, taken: &[MapPoint]) -> Vec<MapPoint> {
    const FROM_WALL: i32 = 110;
    const STEP: i32 = 185;
    let (left, right) = (room.left + FROM_WALL, room.right - FROM_WALL);
    let (top, bottom) = (room.top + FROM_WALL, room.bottom - FROM_WALL);
    let middle = (room.left + room.right) / 2;
    let mut spots = vec![(left, bottom), (right, bottom), (left, top), (right, top)];
    let along = (left..right).step_by(STEP as usize).skip(1);
    let along = along.filter(|x| right - x >= STEP);
    let aside = along.clone().filter(|x| (x - middle).abs() > 90);
    spots.extend(aside.map(|x| (x, bottom)));
    if room.high() > 400 {
        spots.extend(along.map(|x| (x, bottom - STEP)));
    }
    let far = |x: i32, y: i32| {
        taken
            .iter()
            .all(|one| (i32::from(one.0) - x).abs() > 190 || (i32::from(one.1) - y).abs() > 170)
    };
    let mut seen = HashSet::new();
    spots.retain(|(x, y)| far(*x, *y) && seen.insert((*x, *y)));
    spots
        .into_iter()
        .map(|(x, y)| MapPoint(x as u16, y as u16))
        .collect()
}

/// Words that stand for a thing in a plan. In a line they can be the name of a place.
const SAME: [(&str, &str); 8] = [
    ("mill", "windmill"),
    ("bar", "counter"),
    ("box", "crate"),
    ("boxe", "crate"),
    ("screen", "control desk"),
    ("viewscreen", "control desk"),
    ("mansion", "house"),
    ("bunk bed", "bed"),
];

/// What a word in a plan stands for, with how many of it, also behind other words, as in
/// "long tables".
fn thing_of(word: &str) -> Option<New> {
    let words: Vec<&str> = word.split(' ').collect();
    (0..words.len()).find_map(|from| {
        let text = words[from..].join(" ");
        let one = key(&text);
        let same = SAME
            .iter()
            .find(|(word, _)| one == *word || one.strip_suffix('s') == Some(word));
        let new = New::read(same.map_or(&*text, |(_, thing)| thing))?;
        // "Barrel of ale" is one, and "well-kept" is none.
        let is_plural = words[from..]
            .iter()
            .any(|word| word.len() > 3 && word.ends_with('s'));
        let many = if new.many == 1 && is_plural {
            2
        } else {
            new.many
        };
        Some(New { many, ..new })
    })
}

/// What is not worth a word if a map does not show it, or shows it by itself.
fn is_plain(word: &str) -> bool {
    let word = key(word);
    let last = word.rsplit(' ').next().unwrap_or_default();
    let last = last.strip_suffix('s').unwrap_or(last);
    [
        "door",
        "window",
        "stair",
        "stairway",
        "staircase",
        "wall",
        "floor",
        "way",
        "path",
        "road",
        "corridor",
        "hallway",
        "building",
        "view",
        "long",
        "narrow",
        "wide",
        "dark",
        "all",
        "around",
        "outside",
        "open",
    ]
    .contains(&last)
        || side_of(&word).is_some()
}

/// The ground that a place lies on or at.
fn ground_of(word: &str) -> Option<MapGround> {
    let word = key(word);
    let last = word.rsplit(' ').next()?;
    let last = last.strip_suffix('s').unwrap_or(last);
    Some(match last {
        "sea" | "ocean" | "lake" | "pond" | "water" | "lagoon" | "bay" => MapGround::Water,
        "wood" | "forest" | "tree" | "pine" | "grove" | "jungle" => MapGround::Growth,
        "field" | "meadow" | "garden" | "farmland" | "orchard" | "pasture" | "grass" => {
            MapGround::Open
        }
        "hill" | "mountain" | "cliff" | "ridge" | "peak" => MapGround::Rise,
        "square" | "plaza" | "courtyard" | "yard" | "paving" => MapGround::Paved,
        "sand" | "beach" | "dune" | "shore" | "coast" => MapGround::Ground,
        _ => return None,
    })
}

fn is_sea(word: &str) -> bool {
    let word = key(word);
    let last = word.rsplit(' ').next().unwrap_or_default();
    ["sea", "ocean", "bay", "coast"].contains(&last)
}

/// Puts a place on its side of the map, and away from the others. One that the plan gave
/// no side goes where there is the most room.
struct Country {
    seas: Vec<MapSide>,
    taken: Vec<(MapSide, MapPoint)>,
}

impl Country {
    const AROUND: [MapSide; 9] = [
        MapSide::Middle,
        MapSide::East,
        MapSide::NorthWest,
        MapSide::South,
        MapSide::NorthEast,
        MapSide::West,
        MapSide::SouthEast,
        MapSide::North,
        MapSide::SouthWest,
    ];

    fn towards(side: MapSide) -> (i32, i32) {
        let name = side_name(side);
        let part = |less: &str, more: &str| {
            i32::from(name.contains(more)) - i32::from(name.contains(less))
        };
        (part("west", "east"), part("north", "south"))
    }

    fn put(&mut self, side: Option<MapSide>) -> MapPoint {
        const TRIES: [(i32, i32); 9] = [
            (0, 0),
            (520, 160),
            (-520, -160),
            (160, -480),
            (-160, 480),
            (560, -420),
            (-560, 420),
            (520, 600),
            (-520, -600),
        ];
        let count = |side: &MapSide| self.taken.iter().filter(|(one, _)| one == side).count();
        let side = side
            .or_else(|| Self::AROUND.into_iter().min_by_key(count))
            .unwrap_or(MapSide::Middle);
        let (x, y) = Self::towards(side);
        // What lies at the sea stands on its shore.
        let shore = |x: i32, y: i32| {
            self.seas.iter().any(|sea| {
                let sea = Self::towards(*sea);
                (x != 0 && x == sea.0 && sea.1 == 0) || (y != 0 && y == sea.1 && sea.0 == 0)
            })
        };
        let far = |by: i32, is_shore: bool| by * if is_shore { APART * 2 / 5 } else { APART };
        let (x, y) = (MIDDLE + far(x, shore(x, 0)), MIDDLE + far(y, shore(0, y)));
        let on = |(dx, dy): (i32, i32)| {
            let on = |at: i32| at.clamp(420, 2 * MIDDLE - 420) as u16;
            MapPoint(on(x + dx), on(y + dy))
        };
        let is_free = |at: &MapPoint| {
            self.taken
                .iter()
                .all(|(_, one)| one.0.abs_diff(at.0) > 440 || one.1.abs_diff(at.1) > 380)
        };
        let at = TRIES.into_iter().map(on).find(is_free);
        let at = at.unwrap_or_else(|| on((0, 0)));
        self.taken.push((side, at));
        at
    }
}

fn with(name: &str, more: &str, has: &[String]) -> String {
    let more = if more.is_empty() {
        String::new()
    } else {
        format!(", {more}")
    };
    let has = if has.is_empty() {
        String::new()
    } else {
        format!(": {}", has.join(", "))
    };
    format!("{name}{more}{has}")
}

fn size_name(size: MapSize) -> &'static str {
    match size {
        MapSize::Small => "small",
        MapSize::Usual => "",
        MapSize::Large => "large",
    }
}

impl Book<'_> {
    /// Nobody has drawn on this map yet, so the app may lay it out as a whole.
    fn is_blank(&self) -> bool {
        self.ground.is_none_or(|ground| {
            let own = ground.shapes.iter().all(|shape| is_laid_out(shape.id));
            ground.laid_out
                || (own
                    && ground.shapes.is_empty()
                    && ground.things.is_empty()
                    && ground.sown.is_empty())
        })
    }

    /// The floor on which one comes in, on this map.
    fn landing(&self) -> usize {
        let nil = self.floors.iter().position(|floor| floor.id.is_nil());
        nil.unwrap_or_default()
    }

    /// The map has floors already, because the story named rooms on them. Those of the plan
    /// are the same ones, by their names or counted from the entrance.
    fn join_floors(&self, said: &mut Said, entrance: usize) -> usize {
        let mut landing = self.landing();
        let mut all: Vec<String> = self.floors.iter().map(|one| one.name.clone()).collect();
        let like = |all: &[String], name: &str| {
            let same = all.iter().position(|one| key(one) == key(name));
            let says = words::storey(name);
            let like = all.iter().position(|one| words::storey(one) == says);
            same.or(like.filter(|_| says != words::Storey::Entrance))
        };
        let (below, above) = said.floors.split_at(entrance);
        let mut on = vec![landing];
        for name in &above[1..] {
            let next = on[on.len() - 1] + 1;
            let found = like(&all, name).filter(|at| *at > next);
            on.push(found.unwrap_or(next));
            if next == all.len() {
                all.push(name.clone());
            }
        }
        for name in below.iter().rev() {
            if on[0] == 0 {
                all.insert(0, name.clone());
                on.iter_mut().for_each(|at| *at += 1);
                landing += 1;
            }
            let next = on[0] - 1;
            let found = like(&all, name).filter(|at| *at < next);
            on.insert(0, found.unwrap_or(next));
        }
        for room in &mut said.rooms {
            room.floor = on[room.floor];
        }
        said.floors = all;
        landing
    }

    /// The changes of a plan, in the order in which they have to be done.
    pub(super) fn plan(&self, text: &str, plan: Plan) -> Vec<Item> {
        let mut said = Said::read(text, plan, &self.floors[self.landing()].name);
        let mut items = Vec::new();
        let mut lost: Vec<String> = Vec::new();
        self.name_all(&mut said);
        said.rooms.retain(|room| !self.stands_elsewhere(&room.name));
        match plan {
            Plan::Inside => self.plan_inside(&mut said, &mut items, &mut lost),
            Plan::Outside => self.plan_outside(&mut said, &mut items, &mut lost),
        }
        let mut seen = HashSet::new();
        lost.retain(|word| seen.insert(key(word)));
        if !lost.is_empty() {
            let line = lost.join(", ");
            let part = Part::Problem(NoPicture(line.clone()));
            items.push(Item { line, part });
        }
        let problems = said.problems.into_iter();
        items.extend(problems.map(|(line, problem)| Item {
            line,
            part: Part::Problem(problem),
        }));
        items
    }

    /// The name that a place has on the map already, or this one. "Captain's cabin, the
    /// Halcyon" is the cabin.
    fn name_here(&self, name: &str) -> String {
        let house = self.house_name().map(|name| key(&name));
        let own = |name: &str| {
            let mut told = self.places.values();
            told.find(|one| key(one) == key(name)).cloned()
        };
        if let Some(found) = own(name) {
            return found;
        }
        let without = name.split_once(", ").and_then(|(one, other)| {
            let is_house = |name: &str| Some(key(name)) == house;
            is_house(other)
                .then_some(one)
                .or(is_house(one).then_some(other))
        });
        let name = without.unwrap_or(name);
        own(name).unwrap_or_else(|| words::capital(name))
    }

    /// Gives everything the name under which the story knows it. "Corridor" is the
    /// upstairs corridor if the plan has no other.
    fn name_all(&self, said: &mut Said) {
        let mut names: Vec<&mut String> = Vec::new();
        names.extend(said.rooms.iter_mut().map(|room| &mut room.name));
        names.extend(said.spots.iter_mut().map(|spot| &mut spot.name));
        let ways = said.ways.iter_mut().flat_map(|way| &mut way.ends);
        names.extend(ways.filter(|end| side_of(end).is_none()));
        for name in &mut names {
            **name = self.name_here(name);
        }
        let told: Vec<String> = self.places.values().map(|name| key(name)).collect();
        let written: Vec<String> = names.iter().map(|name| key(name)).collect();
        for (name, own) in names.iter_mut().zip(&written) {
            if told.contains(own) {
                continue;
            }
            let longer = |one: &&String| {
                let one = key(one);
                let rest = one.strip_suffix(&**own);
                rest.is_some_and(|rest| rest.ends_with(' ')) && !written.contains(&one)
            };
            // The hall of the gym is not the entrance hall of the school.
            let near = |one: &&String| longer(one) && !self.is_away(one);
            let mut same = self.places.values().filter(near);
            if let (Some(one), None) = (same.next(), same.next()) {
                name.clone_from(one);
            }
        }
        // Small models copy the example.
        let is_copied = |name: &str| {
            let name = key(name);
            !told.contains(&name) && ["crow wood", "ferry house", "old gate"].contains(&&*name)
        };
        said.spots.retain(|spot| !is_copied(&spot.name));
        said.ways
            .retain(|way| !way.ends.iter().any(|end| is_copied(end)));
    }

    /// What stands in this room, with its form.
    fn things_in(&self, name: &str) -> Vec<(MapThingKind, String)> {
        let Some(ground) = self.ground else {
            return Vec::new();
        };
        let is_it = |place: &MapPlace| self.place(place).is_some_and(|one| key(one) == key(name));
        let mut shapes = ground.shapes.iter();
        let room = shapes.find(|shape| shape.belongs.as_ref().is_some_and(is_it));
        let things = ground.things.iter().filter(|thing| {
            let is_in = |room: &GroundShape| {
                let outline = room.edges.first();
                room.floor == thing.floor && outline.is_some_and(|all| is_inside(all, thing.at))
            };
            thing.belongs.as_ref().is_some_and(is_it) || room.is_some_and(is_in)
        });
        things
            .map(|thing| (thing.thing, thing.form.expose().clone()))
            .collect()
    }

    /// Whether the story knows rooms in it.
    fn is_house(&self, name: &str) -> bool {
        let is_it = |place: &MapPlace| self.place(place).is_some_and(|one| key(one) == key(name));
        self.seen.maps.iter().any(|map| {
            let is_room = |shape: &GroundShape| shape.ground == Some(MapGround::Room);
            map.inside.as_ref().is_some_and(is_it) && map.shapes.iter().any(is_room)
        })
    }

    /// What the place is called that this is a map of.
    pub(super) fn house_name(&self) -> Option<String> {
        let house = self.house.as_ref()?;
        let loose = || Some(String::from(house.clone()));
        let is_loose = matches!(house, MapPlace::Loose(_));
        let own = self.place(house).map(str::to_owned);
        own.or_else(|| loose().filter(|_| is_loose))
    }

    /// The place of this name lies in another house, or is a room of one.
    pub(super) fn is_away(&self, name: &str) -> bool {
        let mut places = self.places.iter();
        let place = places.find(|(_, one)| key(one) == key(name));
        let Some((on, _)) = place.and_then(|(place, _)| self.seen.stands(place)) else {
            return false;
        };
        let house = self.house.as_ref();
        let around = house.and_then(|house| self.seen.stands(house));
        let is_here = self.ground.is_some_and(|ground| ground.map == on.map);
        let is_around = around.is_some_and(|(around, _)| around.map == on.map);
        on.inside.is_some() && !is_here && !is_around
    }

    /// It has walls on another map. Somebody may have moved it there, so a plan of this one
    /// leaves it where it is.
    fn stands_elsewhere(&self, name: &str) -> bool {
        let is_it = |place: &MapPlace| self.place(place).is_some_and(|one| key(one) == key(name));
        let mut others = self.seen.maps.iter().filter(|ground| {
            !ground.laid_out && self.ground.is_none_or(|here| here.map != ground.map)
        });
        others.any(|ground| {
            let mut shapes = ground.shapes.iter();
            shapes.any(|shape| {
                let is_walled = matches!(shape.ground, Some(MapGround::Room | MapGround::Building));
                is_walled && shape.belongs.as_ref().is_some_and(is_it)
            })
        })
    }

    fn plan_inside(&self, said: &mut Said, items: &mut Vec<Item>, lost: &mut Vec<String>) {
        let is_blank = self.is_blank();
        let house = self.house_name().map(|name| key(&name));
        let here: Vec<String> = self.ground.map_or_else(Vec::new, |ground| {
            let spots = ground.spots.iter().map(|spot| &spot.place);
            spots
                .filter_map(|place| self.place(place))
                .map(key)
                .collect()
        });
        let elsewhere = |name: &str| {
            !here.contains(&key(name)) && self.places.values().any(|one| key(one) == key(name))
        };
        let told = |name: &str| self.places.values().any(|one| key(one) == key(name));
        let mut seen: HashSet<String> = HashSet::new();
        said.rooms.retain_mut(|room| {
            // The building itself, and what lies around it on the larger map.
            let is_named = said.house.as_deref().map(key) == Some(key(&room.name));
            if is_named && words::inner(&room.name).is_none() {
                return false;
            }
            if Some(key(&room.name)) == house || (room.out && elsewhere(&room.name)) {
                return false;
            }
            // Somebody drew this house already, and a yard is no room of it.
            if room.out && !is_blank && !here.contains(&key(&room.name)) {
                return false;
            }
            let name = room.name.clone();
            let mut numbers = 2..;
            // There can be a kitchen in each house.
            while self.is_away(&room.name)
                || self.elsewhere.contains(&key(&room.name)) && !told(&room.name)
                || !seen.insert(key(&room.name))
            {
                room.name = format!("{name} {}", numbers.next().unwrap_or(0));
            }
            true
        });
        // A single floor needs no name, and keeps the one that it has.
        let mut entrance = said.entrance();
        if said.floors.len() < 2 {
            said.floors = vec![self.floors[self.landing()].name.clone()];
        }
        if is_blank && self.floors.len() > 1 {
            entrance = self.join_floors(said, entrance);
        }
        // "FLOOR Rooftop" with a place of that name on it.
        let top = said.floors.len() - 1;
        let has_decks = said.floors.iter().any(|name| key(name).ends_with("deck"));
        for (at, name) in said.floors.iter_mut().enumerate() {
            let is_room = |room: &Room| key(&room.name) == key(name);
            let is_known = self.places.values().any(|one| key(one) == key(name));
            let has_own = said.rooms.iter().any(is_room);
            // "FLOOR Ring corridor", with nothing but the other rooms below it.
            if !has_own && is_blank && (is_known || is_corridor(name)) {
                let name = self.name_here(name);
                seen.insert(key(&name));
                said.rooms.push(Room {
                    name,
                    size: None,
                    floor: at,
                    out: false,
                    has: Vec::new(),
                });
            }
            if has_own || is_known || is_corridor(name) {
                *name = match at {
                    _ if has_decks => format!("Deck {}", at + 1),
                    _ if at == entrance => GROUND_FLOOR.to_owned(),
                    _ if at == top => "Top floor".to_owned(),
                    0 => "Lowest floor".to_owned(),
                    _ => format!("Floor {}", at + 1),
                };
            }
        }
        let is_new = |name: &str| self.floor(name).is_none();
        // All that a plan has for a floor can be there already, on another one.
        let is_empty = |name: &str| {
            let at = said.floors.iter().position(|one| one == name);
            !is_blank && is_new(name) && !said.rooms.iter().any(|room| Some(room.floor) == at)
        };
        let empty: HashSet<String> = said
            .floors
            .iter()
            .filter(|name| is_empty(name))
            .cloned()
            .collect();
        if is_blank {
            // What the story knows and the plan forgot still has to be somewhere.
            let known = self.ground.map_or(&[][..], |ground| &ground.spots);
            let rooms = |at: usize| {
                let here = said.rooms.iter().filter(|room| room.floor == at);
                here.count()
            };
            let most = (0..said.floors.len()).max_by_key(|at| (rooms(*at), *at == entrance));
            let most = most.unwrap_or(entrance);
            for spot in known {
                let Some(name) = self.place(&spot.place) else {
                    continue;
                };
                if seen.insert(key(name)) {
                    let is_room = house.is_some() || words::inner(name).is_some();
                    let on = self.floors.iter().position(|floor| floor.id == spot.floor);
                    let on = on.filter(|on| *on != self.landing());
                    let on = on.map(|on| key(&self.floors[on].name));
                    let on = on.and_then(|on| said.floors.iter().position(|one| key(one) == on));
                    let floor = match storey(name) {
                        _ if on.is_some() => on.unwrap_or(entrance),
                        Ordering::Less => entrance.saturating_sub(1),
                        Ordering::Equal => most,
                        Ordering::Greater => (entrance + 1).min(top),
                    };
                    said.rooms.push(Room {
                        name: name.to_owned(),
                        size: None,
                        floor,
                        out: !is_room,
                        has: Vec::new(),
                    });
                }
            }
        }
        let is_first = |name: &str| key(name) == key(&self.floors[0].name);
        let named = &said.floors[entrance];
        if is_blank && self.floors.len() == 1 && !is_first(named) {
            items.push(Item {
                line: format!("floor: {named}"),
                part: Part::Name(named.clone()),
            });
        }
        let below = said.floors[..entrance]
            .iter()
            .rev()
            .map(|name| (name, false));
        let above = said.floors[entrance + 1..].iter().map(|name| (name, true));
        let new = below.chain(above).filter(|(name, _)| is_new(name));
        for (name, above) in new.filter(|(name, _)| !empty.contains(*name)) {
            items.push(Item {
                line: format!("floor: {name}"),
                part: Part::Floor {
                    name: name.clone(),
                    above,
                },
            });
        }

        let mut areas: Vec<Option<(Area, bool)>> = said.rooms.iter().map(|_| None).collect();
        if is_blank {
            for floor in 0..said.floors.len() {
                lay_floor(&said.rooms, floor, &mut areas);
            }
        }
        let mut taken: Vec<Vec<MapPoint>> = vec![Vec::new(); said.floors.len()];
        let mut stairs = Vec::new();
        let old = self
            .ground
            .filter(|_| is_blank)
            .map(|ground| &ground.stairs);
        let mut old: Vec<Uuid> = old.into_iter().flatten().map(|one| one.id).collect();
        for below in 0..said.floors.len() - 1 {
            let (from, to) = (&said.floors[below], &said.floors[below + 1]);
            let on = |floor: usize| -> Vec<(Area, bool)> {
                let rooms = said.rooms.iter().zip(&areas);
                let rooms = rooms.filter(|(room, _)| room.floor == floor && !room.out);
                rooms.filter_map(|(_, area)| *area).collect()
            };
            if !is_blank && !is_new(from) && !is_new(to) {
                continue;
            }
            if empty.contains(from) || empty.contains(to) {
                continue;
            }
            let at = stairs_at(&on(below), &on(below + 1), below % 2 == 1);
            if let Some(at) = at {
                taken[below].push(at);
                taken[below + 1].push(at);
            }
            stairs.push(Item {
                line: format!("stairs from {from} to {to}"),
                part: Part::Stairs {
                    from: from.clone(),
                    to: to.clone(),
                    at: at.map_or(MapWhere::Anywhere, MapWhere::Exactly),
                    instead: std::mem::take(&mut old),
                },
            });
        }
        for (room, area) in said.rooms.iter().zip(&areas) {
            let is_there = here.contains(&key(&room.name));
            let mut free =
                area.map_or_else(Vec::new, |(area, _)| free_in(area, &taken[room.floor]));
            free.reverse();
            let mut has = Vec::new();
            let mut shown = Vec::new();
            // What stands there already is not drawn a second time.
            let there = if is_there && !is_blank {
                self.things_in(&room.name)
            } else {
                Vec::new()
            };
            for word in room.has.iter().filter(|word| !is_plain(word)) {
                let new = thing_of(word)
                    .filter(|new| matches!(new.kind, Kind::Thing(..) | Kind::Platform));
                let Some(new) = new else {
                    lost.push(word.clone());
                    continue;
                };
                let is_same = |one: &(MapThingKind, String)| matches!(new.kind, Kind::Thing(kind, form) if one.0 == kind && one.1 == self.form(form));
                if there.iter().any(is_same) {
                    continue;
                }
                shown.push(word.clone());
                for _ in 0..new.many.min(THINGS) {
                    let at = free.pop();
                    // A full room is full.
                    if at.is_some() || area.is_none() {
                        has.push(Put {
                            word: word.clone(),
                            at,
                        });
                    }
                }
            }
            if !is_blank && is_there && has.is_empty() {
                continue;
            }
            let size = room.size.unwrap_or_default();
            let lies = match area {
                Some((area, _)) => Lies::At(*area, ground_in(room)),
                None if is_there => Lies::There,
                None => Lies::Beside(size),
            };
            let more = if is_there && !is_blank {
                ""
            } else {
                size_name(size)
            };
            items.push(Item {
                line: with(&room.name, more, &shown),
                part: Part::Room {
                    name: room.name.clone(),
                    on: said.floors[room.floor].clone(),
                    lies,
                    has,
                },
            });
        }
        items.extend(stairs);
    }

    fn plan_outside(&self, said: &mut Said, items: &mut Vec<Item>, lost: &mut Vec<String>) {
        let is_blank = self.is_blank();
        let line = |line: String| Item {
            line: line.clone(),
            part: Part::Line(line),
        };
        if let Some(theme) = said.theme.filter(|_| is_blank) {
            items.push(line(format!("theme {theme}")));
        }
        let told = |spot: &Spot| {
            self.places
                .values()
                .any(|name| key(name) == key(&spot.name))
        };
        let is_built = |spot: &&Spot| words::has_rooms(&spot.name);
        let middle = said
            .spots
            .iter()
            .find(is_built)
            .map(|spot| spot.name.clone());
        for spot in &said.spots {
            let Some(word) = is_way(&spot.name).filter(|_| !told(spot)) else {
                continue;
            };
            let from = spot.side.filter(|side| *side != MapSide::Middle);
            if from.is_none() && said.ways.iter().any(|way| way.word == word) {
                continue;
            }
            let from = side_name(from.unwrap_or(MapSide::West)).to_owned();
            let across = |from: &str| {
                let turn = [
                    ("north", "south"),
                    ("south", "north"),
                    ("west", "east"),
                    ("east", "west"),
                ];
                let parts = from.split('-').map(|part| {
                    let other = turn.iter().find(|(one, _)| *one == part);
                    other.map_or(part, |(_, other)| other)
                });
                parts.collect::<Vec<_>>().join("-")
            };
            let to = middle.clone().filter(|_| word == "road");
            let to = to.unwrap_or_else(|| across(&from));
            let ends = [from, to];
            let is_there = |way: &Way| way.word == word && way.ends == ends;
            if !said.ways.iter().any(is_there) {
                said.ways.push(Way { word, ends });
            }
        }
        said.spots
            .retain(|spot| is_way(&spot.name).is_none() || told(spot));
        if is_blank {
            // What the plan forgot is drawn like the rest.
            let known = self.ground.map_or(&[][..], |ground| &ground.spots);
            for name in known.iter().filter_map(|spot| self.place(&spot.place)) {
                if said.spots.iter().all(|spot| key(&spot.name) != key(name)) {
                    said.spots.push(Spot {
                        name: name.to_owned(),
                        side: None,
                        has: Vec::new(),
                    });
                }
            }
        }
        let said = &*said;
        let mut seas: Vec<MapSide> = Vec::new();
        // The sea is no place, but what lies on one side.
        let is_only_sea =
            |spot: &Spot| is_sea(&spot.name) && !key(&spot.name).contains(' ') && !told(spot);
        for spot in said.spots.iter().filter(|spot| is_only_sea(spot)) {
            if is_blank && seas.is_empty() {
                let side = spot.side.filter(|side| *side != MapSide::Middle);
                seas.push(side.unwrap_or(MapSide::South));
            }
        }
        for spot in &said.spots {
            if spot.has.iter().any(|word| is_sea(word)) && is_blank && seas.is_empty() {
                let side = spot.side.filter(|side| *side != MapSide::Middle);
                seas.push(side.unwrap_or(MapSide::South));
            }
        }
        for side in &seas {
            items.push(Item {
                line: format!("sea in the {}", side_name(*side)),
                part: Part::Sea(*side),
            });
        }
        let (rivers, roads): (Vec<&Way>, Vec<&Way>) =
            said.ways.iter().partition(|way| way.word == "river");
        items.extend(rivers.into_iter().map(|way| line(way.line())));

        let mut country = Country {
            seas,
            taken: Vec::new(),
        };
        let here = self.ground.map_or(&[][..], |ground| &ground.spots);
        if !is_blank {
            country.taken = here.iter().map(|spot| (MapSide::Middle, spot.at)).collect();
        }
        let mut seen = HashSet::new();
        // Those with a side first, so that the others find room.
        let (sure, free): (Vec<&Spot>, Vec<&Spot>) = said
            .spots
            .iter()
            .filter(|spot| !is_only_sea(spot))
            .partition(|spot| spot.side.is_some());
        for spot in sure.into_iter().chain(free) {
            let name = spot.name.clone();
            if !seen.insert(key(&name)) {
                continue;
            }
            let is_here = here.iter().any(|one| {
                self.place(&one.place)
                    .is_some_and(|own| key(own) == key(&name))
            });
            // On a map that somebody drew, a place stays where it is. A room stays in its
            // house.
            if (!is_blank && is_here) || self.is_away(&name) {
                continue;
            }
            // "Crow Wood" is one, whatever stands behind it.
            let mut ground = ground_of(&name).filter(|_| !is_sea(&name));
            let mut has: Vec<String> = Vec::new();
            for word in &spot.has {
                match (ground_of(word), thing_of(word)) {
                    _ if is_sea(word) => {}
                    (Some(own), _) if ground.is_none() => ground = Some(own),
                    // A bakery is no oven.
                    (_, Some(new)) if is_for_rooms(new.kind) => {}
                    (_, Some(new)) if matches!(new.kind, Kind::Thing(..)) => has.push(word.clone()),
                    (Some(_), _) => {}
                    _ if is_plain(word) || is_way(word).is_some() => {}
                    // "Hill University | north | university".
                    _ if words::has_rooms(word) => has.push("house".to_owned()),
                    _ => lost.push(word.clone()),
                }
            }
            let is_built = |word: &String| {
                let kind = thing_of(word).map(|new| new.kind);
                matches!(
                    kind,
                    Some(Kind::Thing(
                        MapThingKind::Dwelling | MapThingKind::Landmark,
                        _
                    ))
                )
            };
            let is_house = words::has_rooms(&name) || self.is_house(&name);
            if is_house && !has.iter().any(is_built) {
                has.push("house".to_owned());
            }
            let side = spot
                .side
                .map_or(String::new(), |side| format!("in the {}", side_name(side)));
            items.push(Item {
                line: with(&name, &side, &spot.has),
                part: Part::Place {
                    name,
                    at: country.put(spot.side),
                    ground,
                    has,
                },
            });
        }
        items.extend(roads.into_iter().map(|way| line(way.line())));
    }

    /// The rooms that these changes add.
    pub(super) fn rooms_of(items: &[Item]) -> Vec<String> {
        let rooms = items.iter().filter_map(|item| match &item.part {
            Part::Room { name, .. } => Some(name.clone()),
            _ => None,
        });
        rooms.collect()
    }

    pub(super) fn read_item(&mut self, item: &Item) -> Read<Vec<MapStep>> {
        match &item.part {
            Part::Line(line) => self.read(line),
            Part::Problem(problem) => Err(problem.clone()),
            Part::Sea(side) => {
                let (x, y) = Country::towards(*side);
                let far = APART * 3 / 2;
                let at = MapPoint((MIDDLE + x * far) as u16, (MIDDLE + y * far) as u16);
                let sea = New {
                    kind: Kind::Ground(MapGround::Water),
                    many: 1,
                    size: MapSize::Large,
                    name: String::new(),
                };
                let mut steps = Vec::new();
                self.add_one(&sea, None, &MapWhere::Exactly(at), self.now, &mut steps)?;
                Ok(steps)
            }
            Part::Name(name) => {
                self.untaken(name, "")?;
                let floor = &mut self.floors[0];
                floor.name.clone_from(name);
                Ok(vec![MapStep::NameFloor {
                    floor: floor.id,
                    name: name.clone(),
                }])
            }
            Part::Floor { name, above } => {
                self.untaken(name, "")?;
                let id = self.id()?;
                let end = if *above { self.floors.len() } else { 0 };
                let beside = if *above {
                    self.floors.last()
                } else {
                    self.floors.first()
                };
                let beside = beside.ok_or(Unclear)?.id;
                let new = FloorName {
                    id,
                    name: name.clone(),
                };
                self.floors.insert(end, new);
                Ok(vec![MapStep::Floor {
                    id,
                    name: name.clone(),
                    beside,
                    above: *above,
                }])
            }
            Part::Room {
                name,
                on,
                lies,
                has,
            } => self.read_room(name, on, lies, has),
            Part::Stairs {
                from,
                to,
                at,
                instead,
            } => {
                let floors = [from, to].map(|name| self.floor(name).ok_or(Unclear));
                let [from, to] = floors;
                let old = instead.iter().map(|id| MapStep::TakeOff {
                    item: MapItem::Stairs(*id),
                });
                let mut steps: Vec<MapStep> = old.collect();
                steps.push(MapStep::Stairs {
                    id: self.id()?,
                    kind: MapStairsKind::Stairs,
                    at: at.clone(),
                    floors: vec![from?, to?],
                });
                Ok(steps)
            }
            Part::Place {
                name,
                at,
                ground,
                has,
            } => {
                let floor = self.now;
                let place = self.new_place(name)?;
                let item = MapItem::Place(place.clone());
                let mut steps = Vec::new();
                if let Some(ground) = ground {
                    self.lay_under(*ground, *at, floor, &mut steps)?;
                }
                let new = New {
                    kind: Kind::Place,
                    many: 1,
                    size: MapSize::Usual,
                    name: String::new(),
                };
                self.add_one(
                    &new,
                    Some(name.clone()),
                    &MapWhere::Exactly(*at),
                    floor,
                    &mut steps,
                )?;
                for new in has.iter().filter_map(|word| thing_of(word)) {
                    let at = MapWhere::Beside(item.clone());
                    for _ in 0..new.many.min(4) {
                        self.add_one(&new, None, &at, floor, &mut steps)?;
                    }
                }
                go_with(&place, &mut steps);
                Ok(steps)
            }
        }
    }

    /// The ground at a place. A lake lies beside it, and everything else around it.
    fn lay_under(
        &mut self,
        ground: MapGround,
        at: MapPoint,
        floor: Uuid,
        steps: &mut Vec<MapStep>,
    ) -> Read<()> {
        let size = if ground == MapGround::Paved {
            MapSize::Small
        } else {
            MapSize::Usual
        };
        let up = if ground == MapGround::Water { 460 } else { 0 };
        let at = MapWhere::Exactly(MapPoint(at.0, at.1.saturating_sub(up).max(420)));
        let new = New {
            kind: Kind::Ground(ground),
            many: 1,
            size,
            name: String::new(),
        };
        self.add_one(&new, None, &at, floor, steps)
    }

    fn read_room(&mut self, name: &str, on: &str, lies: &Lies, has: &[Put]) -> Read<Vec<MapStep>> {
        let floor = self.floor(on).ok_or(Unclear)?;
        let place = self.new_place(name)?;
        let item = MapItem::Place(place.clone());
        let mut steps = Vec::new();
        match lies {
            Lies::At(area, ground) => {
                steps.push(MapStep::Room {
                    id: self.id()?,
                    ground: *ground,
                    place: place.clone(),
                    corners: [
                        MapPoint(area.left as u16, area.top as u16),
                        MapPoint(area.right as u16, area.bottom as u16),
                    ],
                    floor,
                });
                steps.extend(self.called(&place, name));
                self.things.retain(|one| one.item != item);
                self.things.push(Named {
                    name: name.to_owned(),
                    kind: ground_word(Some(*ground), false),
                    item: item.clone(),
                    floor,
                    area: *area,
                    height: 0,
                });
            }
            Lies::Beside(size) => {
                let new = New {
                    kind: Kind::Ground(MapGround::Room),
                    many: 1,
                    size: *size,
                    name: String::new(),
                };
                self.add_one(
                    &new,
                    Some(name.to_owned()),
                    &MapWhere::Anywhere,
                    floor,
                    &mut steps,
                )?;
            }
            Lies::There => {}
        }
        for Put { word, at } in has {
            let Some(new) = thing_of(word) else { continue };
            let at = at.map_or_else(|| MapWhere::In(item.clone()), MapWhere::Exactly);
            // One that was there keeps the floor that it is on.
            let there = self.things.iter().find(|one| one.item == item);
            let floor = there.map_or(floor, |one| one.floor);
            self.add_one(&new, None, &at, floor, &mut steps)?;
        }
        go_with(&place, &mut steps);
        Ok(steps)
    }
}

/// Whoever does not know a place must not see what stands in it or lies under it: a bed
/// without its room would tell of the room.
fn go_with(place: &MapPlace, steps: &mut Vec<MapStep>) {
    let added = steps.iter().filter_map(|step| match step {
        MapStep::Thing { id, .. } => Some(MapItem::Thing(*id)),
        MapStep::Ground {
            id, place: None, ..
        } => Some(MapItem::Shape(*id)),
        _ => None,
    });
    let added: Vec<MapItem> = added.collect();
    steps.extend(added.into_iter().map(|item| MapStep::Belongs {
        item,
        place: Some(place.clone()),
    }));
}

/// Whether the name of a room says that it lies above or below the others.
fn storey(name: &str) -> Ordering {
    let name = key(name);
    let has = |all: &[&str]| name.split(' ').any(|word| all.contains(&word));
    if has(&["upstairs", "upper", "attic", "loft", "rooftop", "roof"]) {
        Ordering::Greater
    } else if has(&[
        "downstairs",
        "cellar",
        "basement",
        "dungeon",
        "crypt",
        "lower",
    ]) {
        Ordering::Less
    } else {
        Ordering::Equal
    }
}

/// A bakery has an oven, and none stands in the street.
fn is_for_rooms(kind: Kind) -> bool {
    matches!(kind, Kind::Thing(_, form) if IN_ROOMS.contains(&form))
}

/// How a room is drawn that the app lays out.
fn ground_in(room: &Room) -> MapGround {
    let is_open = words::inner(&room.name) == Some(words::RoomKind::Open);
    match ground_of(&room.name) {
        Some(ground @ (MapGround::Open | MapGround::Growth | MapGround::Water)) if room.out => {
            ground
        }
        _ if room.out || is_open => MapGround::Paved,
        _ => MapGround::Room,
    }
}

fn is_corridor(name: &str) -> bool {
    let name = key(name);
    let last = name.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ');
    let last = last.rsplit(' ').next().unwrap_or_default();
    ["corridor", "hallway", "passage", "passageway", "landing"].contains(&last)
}

/// The rooms of one floor, and below them what lies around the house.
fn lay_floor(rooms: &[Room], floor: usize, areas: &mut [Option<(Area, bool)>]) {
    /// Between what lies around a house.
    const GAP: i32 = 40;
    let wide = |room: &Room| match (room.size, words::inner(&room.name)) {
        (Some(MapSize::Small), _) | (None, Some(words::RoomKind::Small)) => 420,
        (Some(MapSize::Large), _) | (None, Some(words::RoomKind::Large)) => 840,
        _ => 560,
    };
    let on = |out: bool| -> Vec<usize> {
        let here = |at: &usize| rooms[*at].floor == floor && rooms[*at].out == out;
        (0..rooms.len()).filter(here).collect()
    };
    let inside = on(false);
    let all: Vec<(i32, bool)> = inside
        .iter()
        .map(|at| (wide(&rooms[*at]), is_corridor(&rooms[*at].name)))
        .collect();
    let (mut top, mut bottom) = (MIDDLE - DEEP / 2, MIDDLE - DEEP / 2);
    for (at, area) in inside.iter().zip(laid(&all)) {
        (top, bottom) = (top.min(area.top), bottom.max(area.bottom));
        areas[*at] = Some((area, is_corridor(&rooms[*at].name)));
    }
    // Below the house, then above it, then further below.
    let around = on(true);
    let sums: Vec<i32> = around.iter().map(|at| wide(&rooms[*at])).collect();
    let rows = in_rows(&sums, 1);
    let sides = [
        rows.len().div_ceil(2) as i32,
        (rows.len() / 2).max(1) as i32,
    ];
    let free = [2 * MIDDLE - 20 - bottom, top - 20];
    for (at, row) in rows.into_iter().enumerate() {
        let (side, out) = (at % 2, (at / 2) as i32);
        let deep = DEEP.min(free[side] / sides[side] - GAP);
        let away = GAP + out * (deep + GAP);
        let top = [bottom + away, top - away - deep][side];
        let sum: i32 = sums[row.clone()].iter().sum();
        let all = sum.min(WIDEST);
        let mut left = MIDDLE - all / 2;
        for at in row {
            let right = left + sums[at] * all / sum;
            let area = Area {
                left,
                top,
                right: right - GAP,
                bottom: top + deep,
            };
            areas[around[at]] = Some((area, false));
            left = right;
        }
    }
}
