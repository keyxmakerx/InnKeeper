//! A map in words, and changes to it in words, for the assistant.
//!
//! The list and the lines use the same names, so an AI can only name what it was
//! told of. It never hears of a spot, of a marker, or of a place that the caller did
//! not name. Whatever belongs to such a place is left out with it.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use inn_protocol::{
    MAP_LIMITS, MapFloor, MapGround, MapMix, MapPlace, MapPoint, MapStairsKind, MapTheme,
    MapThingKind, MapUsual, Private,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::ground::{Atlas, Ground, GroundShape, door_between};
use super::room::{Area, built, towards};
use super::steps::{
    MapApart, MapArea, MapItem, MapLooks, MapPaint, MapSide, MapSize, MapStep, MapWhere,
};
use crate::private_debug;

mod plan;
mod shelf;

pub use plan::{PLAN_LINES, PlanFor, plan_for};
use shelf::Shelf;

/// What an AI is told about how to write a change, one on each line.
pub const STEP_LINES: &str = "\
add floor above: NAME
add 3 rooms: NAME, NAME, NAME, on FLOOR
add room: NAME, in NAME
add stairs from FLOOR to FLOOR
add platform, in NAME
add place: NAME, north of NAME
add building: NAME, in the east
add large lake, south of NAME
add wood: NAME, behind NAME
add 2 beds, in NAME
add river from the north to the south
add road from NAME to NAME
scatter pines and rocks along NAME, loose
scatter trees in the west
paint red ground around NAME
paint sand in the south
clear trees between NAME and NAME
join NAME and NAME
part NAME and NAME
move NAME beside NAME
move NAME into NAME
move NAME out of NAME
rename NAME to NAME
copy NAME
remove NAME
raise NAME
sink NAME
colour NAME red
theme desert";

/// As the map's page calls a floor without a name.
const GROUND_FLOOR: &str = "Ground floor";
/// More lines than this are not read.
const LINES: usize = 20;
/// The most letters in one. Small models can repeat a word without an end.
const LETTERS: usize = 200;
/// The most parts in what says where, such as "beside the well, on the upper floor".
const WHERES: usize = 3;
/// How many of a thing one line can add.
const MANY: usize = 12;
/// How many of a kind are told for each floor.
const TOLD: usize = 80;
/// The same of what is in one building.
const TOLD_INSIDE: usize = 24;

/// A place that the AI may hear of, with the name that the user sees.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct NamedPlace {
    pub place: MapPlace,
    pub name: String,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ReadSteps {
    pub steps: Vec<MapStep>,
    /// One for each line that is not empty, in order.
    pub lines: Vec<ReadLine>,
}

/// Which steps a line became.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ReadLine {
    pub line: String,
    /// The first of its steps, counted from 0, and how many there are.
    pub first: u32,
    pub steps: u32,
    pub problem: Option<LineProblem>,
    /// Only for a hidden one: its steps if the name were free, with another name in its
    /// place. Try them where the others are tried, or the AI could tell the two apart by
    /// what cannot be done. Never save them.
    pub tried: Vec<MapStep>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum LineProblem {
    /// Not a line as in [`STEP_LINES`].
    Unclear,
    /// Nothing that the AI was told of has this name.
    Unknown(String),
    /// Something else has this name already.
    Taken(String),
    /// The name of a character, place or thing of the user's own changes on its page.
    OnItsPage(String),
    /// It would touch a place that the AI was not told of. Only the user may hear
    /// of this, never the AI.
    Hidden(String),
    /// More lines, or more things in one line, than are taken at once.
    TooMany,
    /// No map can show these.
    NoPicture(String),
}

private_debug!(NamedPlace, ReadSteps, ReadLine, LineProblem);

type Read<T> = Result<T, LineProblem>;
use LineProblem::{Hidden, NoPicture, OnItsPage, Taken, TooMany, Unclear, Unknown};

/// What the user has on their screen of this map, in words. A place that is not in
/// `names` is left out.
pub fn describe(seen: &Atlas, map: Uuid, names: &[NamedPlace]) -> String {
    let book = Book::new(seen, map, names, Uuid::nil());
    let empty = || format!("The map is empty. It has one floor: {GROUND_FLOOR}.");
    let mut text = Vec::new();
    let Some(ground) = book.ground else {
        return empty();
    };
    let blank = ground.name.is_empty() && ground.theme.from.expose().is_empty();
    if blank && book.things.is_empty() && ground.sown.is_empty() && book.floors.len() == 1 {
        return empty();
    }
    if !ground.name.is_empty() {
        text.push(format!("Map: {}", line(&ground.name)));
    }
    let theme = ground.theme.from.expose();
    if !theme.is_empty() {
        text.push(format!("Theme: {}", line(theme)));
    }
    text.extend(book.house_told());
    if book.floors.len() > 1 {
        let floors: Vec<&str> = book.floors.iter().map(|floor| &*floor.name).collect();
        text.push(format!("Floors, from the lowest: {}", floors.join(", ")));
    }
    for floor in &book.floors {
        text.push(format!("\nOn {}:", floor.name));
        let here: Vec<&Named> = book
            .things
            .iter()
            .filter(|one| one.floor == floor.id)
            .collect();
        if here.is_empty() {
            text.push("Nothing yet.".to_owned());
        }
        let places: Vec<&&Named> = here.iter().filter(|one| one.is_place()).collect();
        for (at, one) in places.iter().enumerate().take(TOLD) {
            text.push(book.about(one, &places[..at], &here));
        }
        if places.len() > TOLD {
            text.push(format!("- and {} more places", places.len() - TOLD));
        }
        let free = book.free_parts(&here);
        if !places.is_empty() && !free.is_empty() {
            text.push(format!("Free ground: {}", free.join(", ")));
        }
        let ground: Vec<String> = here
            .iter()
            .filter(|one| matches!(one.item, MapItem::Shape(_)))
            .map(|one| match part_of(one.area.middle()) {
                MapSide::Middle => format!("{} ({}, in the middle)", one.name, one.kind),
                side => format!("{} ({}, in the {})", one.name, one.kind, side_name(side)),
            })
            .collect();
        told(&mut text, "Ground and walls", ground);
        let things = here
            .iter()
            .filter(|one| matches!(one.item, MapItem::Thing(_)));
        told(&mut text, "Things", together(things.map(|one| &*one.name)));
        let sown = book.sown(floor.id);
        told(&mut text, "Scattered", sown);
        let stairs = here
            .iter()
            .filter(|one| matches!(one.item, MapItem::Stairs(_)));
        told(
            &mut text,
            "Stairs",
            stairs.map(|one| one.name.clone()).collect(),
        );
    }
    let inner: Vec<String> = ground
        .within
        .iter()
        .filter_map(|one| Some((book.place(&one.place)?, book.place(&one.inside)?)))
        .map(|(place, inside)| format!("{place} is inside {inside}"))
        .collect();
    if !inner.is_empty() {
        text.push(String::new());
        told(&mut text, "Without a spot of their own", inner);
    }
    text.join("\n")
}

/// Turns lines as in [`STEP_LINES`], or a plan as in [`PLAN_LINES`], into steps for
/// [`change`](super::change). `ids` are new, for what the
/// lines add. `floor` is the one that the user looks at. `hidden` are places that the
/// map does not show, so that a new one does not get the name of one of them. A line that cannot be read
/// is left out, and the others count all the same.
pub fn read_steps<'a>(
    seen: &'a Atlas,
    map: Uuid,
    names: &'a [NamedPlace],
    hidden: &'a [MapPlace],
    floor: Uuid,
    text: &str,
    ids: &[Uuid],
) -> ReadSteps {
    let mut shelf = Shelf::new(seen, (map, floor), names, hidden, text, ids);
    let mut read = ReadSteps {
        steps: Vec::new(),
        lines: Vec::new(),
    };
    // What lines would have added that met something hidden, and what that is called.
    let mut away: Vec<(String, String)> = Vec::new();
    let units = shelf.units(text);
    // A plan is cut where it is read.
    let most = if units.is_plan {
        units.all.len()
    } else {
        LINES
    };
    for (at, unit) in units.all.into_iter().enumerate() {
        let mut line = unit.line();
        let mut tried = Vec::new();
        let steps = if at < most && !units.is_plan && line.chars().count() > LETTERS {
            Err(Unclear)
        } else if at < most {
            // What a refused line would have added must not be named later.
            let before = shelf.clone();
            let steps = shelf.read_unit(&unit);
            let met = shelf.met();
            match steps {
                Err(problem) => {
                    shelf = before;
                    Err(problem)
                }
                // The lines after it are read as if the name had been free, or their
                // answers would tell the AI that it is not.
                Ok((label, steps)) => {
                    line = label.unwrap_or(line);
                    let named = named(&steps);
                    let met = met.or_else(|| {
                        let found = away.iter().find(|(one, _)| named.contains(one));
                        found.map(|(_, name)| name.clone())
                    });
                    if let Some(name) = met {
                        let new = shelf.new_since(&before);
                        away.extend(new.into_iter().map(|one| (one, name.clone())));
                        tried = steps;
                        Err(Hidden(name))
                    } else {
                        Ok(steps)
                    }
                }
            }
        } else if at == most {
            Err(TooMany)
        } else {
            break;
        };
        let first = read.steps.len() as u32;
        let (steps, problem) = match steps {
            Ok(steps) => (steps, None),
            Err(problem) => (Vec::new(), Some(problem)),
        };
        read.lines.push(ReadLine {
            line,
            first,
            steps: steps.len() as u32,
            problem,
            tried,
        });
        read.steps.extend(steps);
    }
    let first = read.steps.len() as u32;
    let problems = shelf.problems().into_iter();
    read.lines.extend(problems.map(|(line, problem)| ReadLine {
        line,
        first,
        steps: 0,
        problem: Some(problem),
        tried: Vec::new(),
    }));
    read
}

/// Every place and id in it.
fn named(what: &impl Serialize) -> HashSet<String> {
    fn within(value: serde_json::Value, all: &mut HashSet<String>) {
        match value {
            serde_json::Value::String(text) => {
                all.insert(text);
            }
            serde_json::Value::Array(some) => some.into_iter().for_each(|one| within(one, all)),
            serde_json::Value::Object(some) => {
                some.into_iter().for_each(|(_, one)| within(one, all));
            }
            _ => {}
        }
    }
    let mut all = HashSet::new();
    within(serde_json::to_value(what).unwrap_or_default(), &mut all);
    all
}

/// Something that a line can name.
#[derive(Clone)]
struct Named {
    name: String,
    /// Such as "building" or "tree". Empty for a place without walls.
    kind: &'static str,
    item: MapItem,
    floor: Uuid,
    area: Area,
    height: i8,
}

impl Named {
    fn is_place(&self) -> bool {
        matches!(self.item, MapItem::Place(_))
    }
}

#[derive(Clone)]
struct Book<'a> {
    seen: &'a Atlas,
    ground: Option<&'a Ground>,
    /// The place that this is a map of.
    house: Option<MapPlace>,
    /// Places on other maps, as [`key`] has them.
    elsewhere: HashSet<String>,
    /// Rooms that a line puts into a place on this map.
    deeper: Option<Deeper>,
    floors: Vec<FloorName>,
    things: Vec<Named>,
    places: HashMap<&'a MapPlace, String>,
    /// Places on any map that the user sees and the AI was not told of.
    hidden: HashSet<&'a MapPlace>,
    /// The name of one of them that the line would have used.
    met: RefCell<Option<String>>,
    /// What each hidden place is called instead, so that no two are the same.
    others: RefCell<HashMap<MapPlace, String>>,
    /// All lines, as [`key`] has them.
    text: String,
    /// Where something new goes if the line does not say.
    now: Uuid,
    /// What was there before this draft.
    before: Vec<MapItem>,
    ids: Vec<Uuid>,
    /// The user's own colours for a kind of thing, with those that the lines gave. A
    /// new theme keeps them.
    usual: Vec<MapUsual>,
    /// A tower is a block of flats there, and of old stone anywhere else.
    is_city: bool,
}

/// They belong on the map of that place.
#[derive(Clone)]
struct Deeper {
    house: MapPlace,
    new: New,
    names: Vec<Option<String>>,
    /// What the line calls the floor that they are on.
    floor: Option<String>,
}

#[derive(Clone)]
struct FloorName {
    id: Uuid,
    name: String,
}

impl<'a> Book<'a> {
    fn new(seen: &'a Atlas, map: Uuid, names: &'a [NamedPlace], now: Uuid) -> Self {
        let ground = seen.maps.iter().find(|ground| ground.map == map);
        let told: HashSet<&MapPlace> = names.iter().map(|one| &one.place).collect();
        let on_maps = seen.maps.iter().flat_map(|ground| {
            let spots = ground.spots.iter().map(|spot| &spot.place);
            spots.chain(ground.within.iter().map(|one| &one.place))
        });
        let mut book = Self {
            seen,
            ground,
            house: ground.and_then(|ground| ground.inside.clone()),
            elsewhere: HashSet::new(),
            deeper: None,
            floors: Vec::new(),
            things: Vec::new(),
            places: HashMap::new(),
            hidden: on_maps.filter(|place| !told.contains(place)).collect(),
            met: RefCell::default(),
            others: RefCell::default(),
            text: String::new(),
            now,
            before: Vec::new(),
            ids: Vec::new(),
            usual: ground.map_or_else(Vec::new, |ground| ground.theme.colours.clone()),
            is_city: ground.is_some_and(|ground| ground.theme.from.expose() == CITY),
        };
        let one = [MapFloor::default()];
        for floor in ground.map_or(&one[..], |ground| &ground.floors) {
            let name = match &*line(floor.name.expose()) {
                "" => GROUND_FLOOR.to_owned(),
                name => name.to_owned(),
            };
            let name = book.free(&name);
            book.floors.push(FloorName { id: floor.id, name });
        }
        if !book.floors.iter().any(|floor| floor.id == now) {
            book.now = book.floors[0].id;
        }
        // Names of places come first, so that nothing else takes them.
        for one in names {
            let name = line(&one.name);
            if !name.is_empty() && !book.places.contains_key(&one.place) {
                let name = book.free(&name);
                book.places.insert(&one.place, name);
            }
        }
        if let Some(ground) = ground {
            book.fill(seen, ground);
        }
        book.before = book.things.iter().map(|one| one.item.clone()).collect();
        book
    }

    fn fill(&mut self, seen: &Atlas, ground: &'a Ground) {
        let may = |belongs: &Option<MapPlace>, book: &Self| {
            belongs
                .as_ref()
                .is_none_or(|place| book.places.contains_key(place))
        };
        let walls = |place: &MapPlace| {
            let mut shapes = ground.shapes.iter().rev();
            shapes.find(|one| built(one.ground) && one.belongs.as_ref() == Some(place))
        };
        for spot in &ground.spots {
            let Some(name) = self.places.get(&spot.place).cloned() else {
                continue;
            };
            let walls = walls(&spot.place);
            self.things.push(Named {
                name,
                kind: walls.map_or("", |one| ground_word(one.ground, false)),
                item: MapItem::Place(spot.place.clone()),
                floor: spot.floor,
                area: walls.map_or_else(|| Area::around(spot.at, 460, 320), area),
                height: walls.map_or(0, |one| one.height),
            });
        }
        for shape in &ground.shapes {
            let own = shape.belongs.as_ref();
            let of_a_place = built(shape.ground)
                && own.is_some_and(|place| walls(place).is_some_and(|one| one.id == shape.id));
            if of_a_place || !may(&shape.belongs, self) {
                continue;
            }
            let kind = ground_word(shape.ground, shape.line);
            let named = line(&shape.name);
            let name = if named.is_empty() {
                self.number(kind)
            } else {
                self.free(&named)
            };
            self.things.push(Named {
                name,
                kind,
                item: MapItem::Shape(shape.id),
                floor: shape.floor,
                area: area(shape),
                height: shape.height,
            });
        }
        let rooms: Vec<Uuid> = ground
            .shapes
            .iter()
            .filter(|one| built(one.ground))
            .map(|one| one.id)
            .collect();
        // Doors that came by themselves say nothing, because all rooms that touch
        // have them.
        let doors: HashSet<Uuid> = rooms
            .iter()
            .enumerate()
            .flat_map(|(at, one)| {
                rooms[at + 1..]
                    .iter()
                    .map(|other| door_between(*one, *other))
            })
            .collect();
        for thing in &ground.things {
            if doors.contains(&thing.id) || !may(&thing.belongs, self) {
                continue;
            }
            let own = match thing.thing {
                MapThingKind::Own(id) => seen.own.iter().find(|own| own.id == id),
                _ => None,
            };
            let kind = thing_word(thing.thing);
            let word = match own {
                Some(own) => line(own.name.expose()),
                None => line(thing.form.expose()),
            };
            let name = self.number(if word.is_empty() { kind } else { &word });
            self.things.push(Named {
                name,
                kind,
                item: MapItem::Thing(thing.id),
                floor: thing.floor,
                area: Area::around(thing.at, 150, 150),
                height: 0,
            });
        }
        for stairs in &ground.stairs {
            if !may(&stairs.belongs, self) {
                continue;
            }
            let kind = stairs_word(stairs.kind);
            self.things.push(Named {
                name: self.number(kind),
                kind,
                item: MapItem::Stairs(stairs.id),
                floor: stairs.floors.first().copied().unwrap_or_default(),
                area: Area::around(stairs.at, 260, 260),
                height: 0,
            });
        }
    }

    /// What a brush laid on this floor. It has no names, and is cleared by where it is.
    fn sown(&self, floor: Uuid) -> Vec<String> {
        let sown = self.ground.into_iter().flat_map(|ground| &ground.sown);
        let here = sown.filter(|one| {
            let belongs = one.belongs.as_ref();
            one.floor == floor && belongs.is_none_or(|place| self.places.contains_key(place))
        });
        here.filter(|one| !one.laid.is_empty())
            .map(|one| {
                let words: Vec<String> = one.mix.iter().map(mix_word).collect();
                let spots: Vec<MapPoint> = one.laid.iter().map(|laid| laid.at()).collect();
                let side = part_of(Area::of(&spots).middle());
                let (many, what) = (one.laid.len(), words.join(" and "));
                format!("{many} of {what} (in the {})", side_name(side))
            })
            .collect()
    }

    fn uses(&self, name: &str) -> bool {
        let same = |other: &str| key(other) == key(name);
        self.things.iter().any(|one| same(&one.name))
            || self.floors.iter().any(|one| same(&one.name))
            || self.places.values().any(|one| same(one))
            || self.elsewhere.contains(&key(name))
    }

    /// The name, with a number behind it if something else has it.
    fn free(&self, name: &str) -> String {
        let more = (2..).map(|number| format!("{name} {number}"));
        let mut names = std::iter::once(name.to_owned()).chain(more);
        names.find(|name| !self.uses(name)).unwrap_or_default()
    }

    fn number(&self, kind: &str) -> String {
        let mut names = (1..).map(|number| format!("{kind} {number}"));
        names.find(|name| !self.uses(name)).unwrap_or_default()
    }

    fn place(&self, place: &MapPlace) -> Option<&str> {
        self.places.get(place).map(|name| &**name)
    }

    /// A place, with what lies around it. `before` are the places already told.
    fn about(&self, one: &Named, before: &[&&Named], here: &[&Named]) -> String {
        let middle = one.area.middle();
        let mut said = Vec::new();
        if !one.kind.is_empty() {
            said.push(one.kind.to_owned());
        }
        let around = here.iter().filter(|other| {
            matches!(other.kind, "room" | "building")
                && other.item != one.item
                && other.area.holds(middle)
        });
        let smallest =
            around.min_by_key(|other| i64::from(other.area.wide()) * i64::from(other.area.high()));
        let near = before.iter().min_by_key(|other| {
            let (x, y) = apart(other.area.middle(), middle);
            x * x + y * y
        });
        let part = match part_of(middle) {
            MapSide::Middle => "in the middle of the map".to_owned(),
            side => format!("in the {} of the map", side_name(side)),
        };
        match (smallest, near) {
            (Some(around), _) => said.push(format!("in {}", around.name)),
            (None, Some(near)) => {
                let (x, y) = apart(near.area.middle(), middle);
                said.push(part);
                said.push(format!("{} of {}", side_name(side(x, y)), near.name));
            }
            (None, None) => said.push(part),
        }
        // Without this, one draws it a second time.
        let under = here.iter().filter(|other| {
            matches!(other.item, MapItem::Shape(_))
                && !matches!(other.kind, "room" | "building" | "wall")
                && other.area.holds(middle)
        });
        let under: Vec<&str> = under.map(|other| &*other.name).collect();
        if !under.is_empty() {
            said.push(format!("on {}", under.join(" and ")));
        }
        let MapItem::Place(place) = &one.item else {
            return String::new();
        };
        let ways = self.ground.into_iter().flat_map(|ground| &ground.ways);
        let joined: Vec<&str> = ways
            .filter_map(|way| match () {
                () if way.from == *place => self.place(&way.to),
                () if way.to == *place => self.place(&way.from),
                () => None,
            })
            .collect();
        if !joined.is_empty() {
            said.push(format!("a way to {}", joined.join(" and ")));
        }
        if let Some(rooms) = self.rooms_told(place, MAP_LIMITS.deep) {
            said.push(format!("rooms in it: {rooms}"));
        }
        format!("- {}: {}", one.name, said.join(", "))
    }

    /// What is in a place that has a map of its own, and in those in turn.
    fn rooms_told(&self, house: &MapPlace, deep: u32) -> Option<String> {
        let mut maps = self.seen.maps.iter();
        let inner = maps.find(|ground| ground.inside.as_ref() == Some(house))?;
        let deep = deep.checked_sub(1)?;
        let told = inner.spots.iter().filter_map(|spot| {
            let name = self.place(&spot.place)?;
            Some(match self.rooms_told(&spot.place, deep) {
                Some(rooms) => format!("{name} ({rooms})"),
                None => name.to_owned(),
            })
        });
        let mut told: Vec<String> = told.collect();
        let more = told.len().saturating_sub(TOLD_INSIDE);
        told.truncate(TOLD_INSIDE);
        if more > 0 {
            told.push(format!("and {more} more"));
        }
        (!told.is_empty()).then(|| told.join(", "))
    }

    /// Which building this is a map of, and what lies around that.
    fn house_told(&self) -> Option<String> {
        let house = self.house.as_ref()?;
        let name = self.place(house)?;
        let around = self.seen.stands(house).map(|(around, _)| around);
        let others = around.into_iter().flat_map(|around| &around.spots);
        let others = others.filter(|spot| spot.place != *house);
        let names: Vec<&str> = others.filter_map(|spot| self.place(&spot.place)).collect();
        Some(if names.is_empty() {
            format!("This map is the inside of {name}")
        } else {
            let names = names[..names.len().min(TOLD_INSIDE)].join(", ");
            format!("This map is the inside of {name}. Around {name}, on a larger map: {names}")
        })
    }

    /// The parts of the map in which there is room for a building.
    fn free_parts(&self, here: &[&Named]) -> Vec<&'static str> {
        const ALL: [MapSide; 9] = [
            MapSide::North,
            MapSide::NorthEast,
            MapSide::East,
            MapSide::SouthEast,
            MapSide::South,
            MapSide::SouthWest,
            MapSide::West,
            MapSide::NorthWest,
            MapSide::Middle,
        ];
        let is_free = |side: &MapSide| {
            let (x, y) = towards(*side);
            let middle = [2_048 + x * 1_365, 2_048 + y * 1_365];
            let tries = [-300, 0, 300];
            tries.iter().any(|x| {
                tries.iter().any(|y| {
                    let at = MapPoint((middle[0] + x) as u16, (middle[1] + y) as u16);
                    let area = Area::around(at, 700, 560);
                    here.iter().all(|one| !one.area.meets(area))
                })
            })
        };
        ALL.into_iter().filter(is_free).map(side_name).collect()
    }

    fn id(&mut self) -> Read<Uuid> {
        self.ids.pop().ok_or(TooMany)
    }

    fn floor(&self, name: &str) -> Option<Uuid> {
        let name = key(name);
        let same = |floor: &&FloorName| key(&floor.name) == name;
        let short = |floor: &&FloorName| key(&floor.name).strip_suffix(" floor") == Some(&*name);
        let floors = &self.floors;
        let found = floors
            .iter()
            .find(same)
            .or_else(|| floors.iter().find(short));
        found.map(|floor| floor.id)
    }

    /// For a new one, as the map's page names them.
    fn floor_name(&self, below: bool) -> String {
        let above = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"];
        let above = above.map(|word| format!("{word} floor"));
        let names = if below {
            vec!["Cellar".to_owned(), "Second cellar".to_owned()]
        } else {
            above.to_vec()
        };
        let free = names.iter().find(|name| !self.uses(name));
        free.cloned().unwrap_or_else(|| self.free("Floor"))
    }

    fn thing(&self, name: &str) -> Option<&Named> {
        let name = key(name);
        if name.is_empty() {
            return None;
        }
        if let Some(found) = self.things.iter().find(|one| key(&one.name) == name) {
            return Some(found);
        }
        // "The well" if there is only one.
        let numbered = |one: &&Named| {
            let own = key(&one.name);
            let rest = own
                .strip_prefix(&*name)
                .and_then(|rest| rest.strip_prefix(' '));
            !one.is_place()
                && rest.is_some_and(|rest| rest.bytes().all(|byte| byte.is_ascii_digit()))
        };
        let mut all = self.things.iter().filter(numbered);
        if let (Some(found), None) = (all.next(), all.next()) {
            return Some(found);
        }
        // "Wood: Fox Wood".
        if let Some((kind, own)) = name.split_once(": ") {
            return kind_of(kind).and_then(|_| self.thing(own));
        }
        // "The large lake", if there is only one, or only one in this draft.
        let alike = self.alike(&name);
        if let [one] = alike[..] {
            return Some(one);
        }
        let mut fresh = alike
            .into_iter()
            .filter(|one| !self.before.contains(&one.item));
        fresh.next().filter(|_| fresh.next().is_none())
    }

    fn form(&self, form: &'static str) -> &'static str {
        match form {
            "tower" if self.is_city => "block",
            _ => form,
        }
    }

    /// All of a kind, by one of the words for it.
    fn alike(&self, word: &str) -> Vec<&Named> {
        let kind = New::read(word).filter(|new| new.name.is_empty() && new.many == 1);
        let base = match kind.map(|new| new.kind) {
            Some(Kind::Ground(ground)) => ground_word(Some(ground), false),
            Some(Kind::Line(ground)) => ground_word(Some(ground), true),
            Some(Kind::Platform) => "platform",
            Some(Kind::Thing(thing, "")) => thing_word(thing),
            Some(Kind::Thing(_, form)) => self.form(form),
            Some(Kind::Place | Kind::Stairs(_)) | None => return Vec::new(),
        };
        let of = |base: &str| -> Vec<&Named> {
            let is = |one: &&Named| {
                let number = one.name.strip_prefix(base).map(str::trim_start);
                one.kind == base
                    || number.is_some_and(|rest| rest.bytes().all(|byte| byte.is_ascii_digit()))
            };
            self.things.iter().filter(is).collect()
        };
        let found = of(base);
        // One with a name was added as a building.
        if found.is_empty() && base == thing_word(MapThingKind::Dwelling) {
            return of(ground_word(Some(MapGround::Building), false));
        }
        found
    }

    fn known(&self, name: &str) -> Read<&Named> {
        self.thing(name).ok_or_else(|| Unknown(bare(name)))
    }

    fn read(&mut self, line: &str) -> Read<Vec<MapStep>> {
        let (verb, rest) = line.split_once([' ', ':']).ok_or(Unclear)?;
        let rest = bare(rest.trim_start_matches([':', ' ']));
        match &*verb.to_lowercase() {
            "add" | "put" | "build" | "create" | "place" | "draw" | "make" => self.add(&rest),
            "move" => self.move_to(&rest),
            "rename" | "name" | "call" => self.rename(&rest),
            "copy" => self.copy(&rest),
            "remove" | "delete" => self.remove(&rest),
            "scatter" | "strew" | "sow" | "plant" => self.scatter(&rest),
            "paint" => self.paint(&rest),
            "clear" => self.clear(&rest),
            "join" | "connect" | "link" => {
                Ok(vec![self.ends(&rest).map(|(from, to)| MapStep::Join {
                    from,
                    to,
                    bends: Vec::new(),
                })?])
            }
            "part" | "separate" | "disconnect" => {
                let (from, to) = self.ends(&rest)?;
                Ok(vec![MapStep::Part { from, to }])
            }
            "raise" => self.higher(&rest, 1),
            "sink" | "lower" => self.higher(&rest, -1),
            "colour" | "color" => self.colour(&rest),
            "theme" => {
                let from = theme(&rest).ok_or_else(|| Unknown(rest.clone()))?;
                self.is_city = from == CITY;
                Ok(vec![MapStep::Theme(MapTheme {
                    from: from.to_owned().into(),
                    name: Private::default(),
                    colours: self.usual.clone(),
                    forms: self
                        .ground
                        .map_or_else(Vec::new, |ground| ground.theme.forms.clone()),
                })])
            }
            _ => Err(Unclear),
        }
    }

    fn move_to(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let rest = rest.replace(':', ",");
        let rest = &*rest;
        let mut problem = None;
        for (name, place) in cuts(rest) {
            let Some(one) = self.thing(name) else {
                continue;
            };
            let there = match self.wheres(place) {
                Ok(there) => there,
                // "Dorms 2" where there are "Dorms" too.
                Err(one) => {
                    problem.get_or_insert(one);
                    continue;
                }
            };
            let (floor, item) = (one.floor, one.item.clone());
            let new = there.floor.unwrap_or(floor);
            let to = there.at.unwrap_or(MapWhere::Anywhere);
            if new == floor {
                return Ok(vec![MapStep::Move { item, to }]);
            }
            // Only what has no walls can go to another floor.
            let (MapItem::Place(place), "") = (&item, one.kind) else {
                return Err(Unclear);
            };
            let place = place.clone();
            let moved = self.things.iter_mut().find(|one| one.item == item);
            moved.into_iter().for_each(|one| one.floor = new);
            return Ok(vec![MapStep::Place {
                place,
                at: to,
                floor: new,
            }]);
        }
        let name = find_where(rest).map_or(rest, |at| &rest[..at]);
        Err(problem.unwrap_or_else(|| Unknown(bare(name))))
    }

    fn rename(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let mut unknown = None;
        for at in spots_of(rest, " to ") {
            let (name, new) = (bare(&rest[..at]), bare(&rest[at + 4..]));
            if new.is_empty() {
                return Err(Unclear);
            }
            if matches!(&*key(&name), "map" | "this map") {
                return Ok(vec![MapStep::Map {
                    name: Some(new),
                    distance: None,
                    look: None,
                }]);
            }
            if let Some(floor) = self.floor(&name) {
                self.untaken(&new, &name)?;
                let named = self.floors.iter_mut().find(|one| one.id == floor);
                named.into_iter().for_each(|one| one.name.clone_from(&new));
                return Ok(vec![MapStep::NameFloor { floor, name: new }]);
            }
            let Some(one) = self.thing(&name) else {
                unknown.get_or_insert(name);
                continue;
            };
            let item = one.item.clone();
            self.untaken(&new, &name)?;
            let (step, now) = match &item {
                MapItem::Place(MapPlace::Piece(_)) => return Err(OnItsPage(name)),
                MapItem::Place(_) => {
                    let now = self.loose(&new);
                    let looks = MapLooks {
                        name: Some(self.unhidden(&new)),
                        ..MapLooks::default()
                    };
                    let step = MapStep::Look {
                        item: item.clone(),
                        looks,
                    };
                    (step, MapItem::Place(now))
                }
                MapItem::Shape(_) => {
                    let looks = MapLooks {
                        name: Some(new.clone()),
                        ..MapLooks::default()
                    };
                    (
                        MapStep::Look {
                            item: item.clone(),
                            looks,
                        },
                        item.clone(),
                    )
                }
                _ => return Err(Unclear),
            };
            if let Some(one) = self.things.iter_mut().find(|one| one.item == item) {
                (one.name, one.item) = (new, now);
            }
            return Ok(vec![step]);
        }
        Err(unknown.map_or(Unclear, Unknown))
    }

    /// Nothing but what is being renamed has this name.
    fn untaken(&self, new: &str, old: &str) -> Read<()> {
        if self.uses(new) && key(new) != key(old) {
            return Err(Taken(new.to_owned()));
        }
        Ok(())
    }

    /// A new place of this name. For a hidden one it is another that nothing has, so that
    /// all else goes on as if the name were free.
    fn loose(&self, name: &str) -> MapPlace {
        if self.hidden.contains(&MapPlace::loose(name)) {
            self.met.borrow_mut().get_or_insert(name.to_owned());
        }
        MapPlace::loose(&self.unhidden(name))
    }

    /// The name, or for that of a hidden place one of the same length that is neither
    /// used nor in the lines.
    fn unhidden(&self, name: &str) -> String {
        let is_hidden = |name: &str| self.hidden.contains(&MapPlace::loose(name));
        if !is_hidden(name) {
            return name.to_owned();
        }
        let mut given = self.others.borrow_mut();
        if let Some(other) = given.get(&MapPlace::loose(name)) {
            return other.clone();
        }
        let is_given = |name: &str| given.values().any(|one| key(one) == key(name));
        let words: Vec<char> = line(name).chars().collect();
        let mut others = (1..).map(|number: u32| {
            let number = number.to_string();
            let kept = words.len().saturating_sub(number.len());
            words[..kept]
                .iter()
                .copied()
                .chain(number.chars())
                .collect()
        });
        let taken = |one: &str| is_hidden(one) || is_given(one) || self.uses(one);
        let other: String = others
            .find(|one: &String| !taken(one) && !self.text.contains(&key(one)))
            .unwrap_or_default();
        given.insert(MapPlace::loose(name), other.clone());
        other
    }

    fn copy(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        if let Some(floor) = self.floor(rest) {
            let id = self.id()?;
            let at = self
                .floors
                .iter()
                .position(|one| one.id == floor)
                .unwrap_or(0);
            let name = self.floor_name(false);
            self.floors.insert(
                at + 1,
                FloorName {
                    id,
                    name: name.clone(),
                },
            );
            self.now = id;
            return Ok(vec![
                MapStep::CopyFloor { floor, id },
                MapStep::NameFloor { floor: id, name },
            ]);
        }
        let one = self.known(rest)?.clone();
        let id = self.id()?;
        // There is only one of each place, but its walls can be copied.
        let shape = match &one.item {
            MapItem::Place(place) => MapItem::Shape(self.walls(place).ok_or(Unclear)?),
            item => item.clone(),
        };
        let new = match shape {
            MapItem::Shape(_) => MapItem::Shape(id),
            MapItem::Stairs(_) => MapItem::Stairs(id),
            _ => MapItem::Thing(id),
        };
        let name = self.number(one.kind);
        self.things.push(Named {
            name,
            item: new,
            ..one
        });
        Ok(vec![MapStep::Copy { item: shape, id }])
    }

    fn walls(&self, place: &MapPlace) -> Option<Uuid> {
        let mut shapes = self.ground?.shapes.iter().rev();
        let own = shapes.find(|one| built(one.ground) && one.belongs.as_ref() == Some(place));
        own.map(|shape| shape.id)
    }

    fn remove(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        if let Some(floor) = self.floor(rest) {
            self.floors.retain(|one| one.id != floor);
            self.things
                .retain(|one| one.floor != floor || one.is_place());
            if let (true, Some(first)) = (self.now == floor, self.floors.first()) {
                self.now = first.id;
            }
            return Ok(vec![MapStep::TakeOffFloor { floor }]);
        }
        let names = match self.thing(rest) {
            Some(_) => vec![rest.to_owned()],
            None => list(rest),
        };
        let mut steps = Vec::new();
        for name in names {
            let items = match self.known(&name) {
                Ok(one) => vec![one.item.clone()],
                Err(unknown) => {
                    let word = key(&name);
                    let word = word.strip_prefix("all ").unwrap_or(&word);
                    let word = word.strip_prefix("the ").unwrap_or(word);
                    let all = self.alike(word).into_iter().map(|one| one.item.clone());
                    let all: Vec<MapItem> = all.collect();
                    if all.is_empty() || !word.ends_with('s') {
                        return Err(unknown);
                    }
                    all
                }
            };
            for item in items {
                self.things.retain(|one| one.item != item);
                steps.push(MapStep::TakeOff { item });
            }
        }
        Ok(steps)
    }

    /// The two places of "the mill and the chapel".
    fn ends(&self, rest: &str) -> Read<(MapPlace, MapPlace)> {
        let mut unknown = None;
        for word in [" and ", " to ", " with ", " from ", ", "] {
            for at in spots_of(rest, word) {
                let (one, other) = (&rest[..at], &rest[at + word.len()..]);
                let other = [" with a ", " by a "]
                    .iter()
                    .find_map(|with| Some(&other[..*spots_of(other, with).first()?]))
                    .unwrap_or(other);
                match (self.thing(one), self.thing(other)) {
                    (
                        Some(Named {
                            item: MapItem::Place(from),
                            ..
                        }),
                        Some(Named {
                            item: MapItem::Place(to),
                            ..
                        }),
                    ) => {
                        return Ok((from.clone(), to.clone()));
                    }
                    (Some(_), Some(_)) => return Err(Unclear),
                    (None, _) => unknown.get_or_insert(bare(one)),
                    (_, None) => unknown.get_or_insert(bare(other)),
                };
            }
        }
        Err(unknown.map_or(Unclear, Unknown))
    }

    fn higher(&mut self, rest: &str, by: i8) -> Read<Vec<MapStep>> {
        let one = self.known(rest)?.clone();
        let height = one.height.saturating_add(by);
        let same = self.things.iter_mut().find(|other| other.item == one.item);
        same.into_iter().for_each(|one| one.height = height);
        let looks = MapLooks {
            height: Some(height),
            ..MapLooks::default()
        };
        Ok(vec![MapStep::Look {
            item: one.item,
            looks,
        }])
    }

    fn colour(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let (name, word) = cuts(rest)
            .into_iter()
            .find_map(|(name, word)| Some((name, colour(word)?)))
            .ok_or(Unclear)?;
        let name = bare(
            name.trim_end()
                .trim_end_matches(" in")
                .trim_end_matches(" to"),
        );
        let colour = Some(word);
        if let Some(one) = self.thing(&name) {
            let looks = MapLooks {
                colour,
                ..MapLooks::default()
            };
            return Ok(vec![MapStep::Look {
                item: one.item.clone(),
                looks,
            }]);
        }
        // Not one of them but all of a kind.
        let name = key(&name);
        let part =
            kind_of(name.strip_prefix("all ").unwrap_or(&name)).and_then(|kind| match kind {
                Kind::Ground(ground) => serde_json::to_value(ground).ok(),
                Kind::Thing(thing, _) => serde_json::to_value(thing).ok(),
                _ => None,
            });
        let part = part.and_then(|part| part.as_str().map(str::to_owned));
        let part = part.ok_or(Unknown(name))?;
        self.usual.retain(|one| *one.part.expose() != part);
        self.usual.extend(colour.iter().map(|word| MapUsual {
            part: part.clone().into(),
            word: word.clone().into(),
        }));
        Ok(vec![MapStep::Usual {
            part,
            form: None,
            colour,
        }])
    }

    fn add(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let (head, tail) = match rest.split_once(':') {
            Some((head, tail)) => (head, Some(tail)),
            None => (rest, None),
        };
        if let Some(steps) = self.add_floor(head, tail) {
            return steps;
        }
        if let Some(steps) = self.add_line(rest) {
            return steps;
        }
        let (what, there) = self.cut(head, false)?;
        let Some(new) = New::read(&what) else {
            // "Add Mill, in the north" after it was added without a place.
            return match self.thing(&what) {
                Some(one) if !self.before.contains(&one.item) => self.move_to(rest),
                _ => Err(Unknown(bare(&what))),
            };
        };
        if new.many > MANY && matches!(new.kind, Kind::Thing(..)) {
            // So many are laid with a brush, if the line says where.
            return self.scatter(rest).map_err(|_| TooMany);
        }
        if let Kind::Stairs(kind) = new.kind {
            return self.add_stairs(kind, rest);
        }
        let (names, more) = match tail {
            Some(tail) => self.cut(tail, true)?,
            None => (new.name.clone(), There::default()),
        };
        let mut more = more;
        let mut names = names;
        let small = matches!(new.kind, Kind::Thing(..) | Kind::Platform);
        // "Stage: Hall" is one in the hall.
        if let (true, None, Some(one)) = (small, &more.at, self.thing(&names)) {
            more = There {
                at: Some(MapWhere::In(one.item.clone())),
                floor: Some(one.floor),
                within: None,
            };
            names.clear();
        }
        let within = more.within.or(there.within);
        let at = more.at.or(there.at).unwrap_or(MapWhere::Anywhere);
        let floor_said = more.floor.or(there.floor);
        let floor = floor_said.unwrap_or(self.now);
        let mut names = if new.many > 1 || names.contains(',') {
            list(&names)
        } else {
            vec![bare(&names)]
        };
        names.retain(|name| !name.is_empty());
        let many = new.many.max(names.len());
        if many > MANY {
            return Err(TooMany);
        }
        let is_room = matches!(new.kind, Kind::Ground(MapGround::Room));
        let within = within.or_else(|| {
            let is_anywhere = matches!(at, MapWhere::Anywhere);
            self.only_house().filter(|_| is_room && is_anywhere)
        });
        if let (true, Some(house)) = (is_room, within) {
            if let Some(line) = self.no_room(&names, &house) {
                return self.add(&line);
            }
            let names = (0..many).map(|at| names.get(at).cloned()).collect();
            let floor = self.floors.iter().find(|one| Some(one.id) == floor_said);
            let floor = floor.map(|one| one.name.clone());
            self.deeper = Some(Deeper {
                house,
                new,
                names,
                floor,
            });
            return Err(Unclear);
        }
        let mut steps = Vec::new();
        for at_name in 0..many {
            let name = names.get(at_name).cloned();
            let name = name.map(|name| self.unrepeated(&new, name));
            self.add_one(&new, name, &at, floor, &mut steps)?;
        }
        Ok(steps)
    }

    /// What to add instead if this can be no room: a pond lies beside the dorms, and a
    /// university stands in a city.
    fn no_room(&self, names: &[String], house: &MapPlace) -> Option<String> {
        let [name] = names else { return None };
        let item = MapItem::Place(house.clone());
        let house = self.things.iter().find(|one| one.item == item)?;
        let own = key(name);
        let last = own.rsplit(' ').next().unwrap_or_default();
        if ["pond", "lake", "park", "forest", "meadow", "field", "hill"].contains(&last) {
            let named = if own == last {
                String::new()
            } else {
                format!(": {name}")
            };
            return Some(format!("{last}{named}, beside {}", house.name));
        }
        let is_town = house.kind.is_empty() && !super::words::has_rooms(&house.name);
        let has_map = |ground: &Ground| {
            ground
                .inside
                .as_ref()
                .is_some_and(|one| item == MapItem::Place(one.clone()))
        };
        let is_town = is_town && !self.seen.maps.iter().any(has_map);
        (is_town && super::words::is_large(name))
            .then(|| format!("building: {name}, beside {}", house.name))
    }

    /// The only building on a map without any walls: a room without a house is one of it.
    pub(super) fn only_house(&self) -> Option<MapPlace> {
        let is_open = self.house.is_none() && self.things.iter().all(|one| one.kind != "room");
        let mut houses = self.things.iter().filter_map(|one| match &one.item {
            MapItem::Place(place) if super::words::has_rooms(&one.name) => Some(place),
            _ => None,
        });
        let house = houses.next().filter(|_| is_open)?;
        houses.next().is_none().then(|| house.clone())
    }

    /// A school can have four classrooms, and each needs a name of its own.
    fn unrepeated(&self, new: &New, name: String) -> String {
        let is_room = matches!(new.kind, Kind::Ground(MapGround::Room));
        let is_new = |name: &str| {
            let mut things = self.things.iter().filter(|one| key(&one.name) == key(name));
            things.any(|one| one.kind == "room" && !self.before.contains(&one.item))
        };
        if !is_room || !is_new(&name) {
            return name;
        }
        let mut more = (2..).map(|number| format!("{name} {number}"));
        more.find(|name| !self.uses(name)).unwrap_or(name)
    }

    fn add_one(
        &mut self,
        new: &New,
        name: Option<String>,
        at: &MapWhere,
        floor: Uuid,
        steps: &mut Vec<MapStep>,
    ) -> Read<()> {
        let at = at.clone();
        let area = Area::around(MapPoint(2_048, 2_048), 460, 320);
        let named = |book: &mut Self, name: String, kind, item| {
            // It may have been there without walls.
            book.things.retain(|one| one.item != item);
            book.things.push(Named {
                name,
                kind,
                item,
                floor,
                area,
                height: 0,
            });
        };
        match new.kind {
            Kind::Place => {
                let name = name.ok_or(Unclear)?;
                let place = self.new_place(&name)?;
                named(self, name.clone(), "", MapItem::Place(place.clone()));
                let called = self.called(&place, &name);
                steps.push(MapStep::Place { place, at, floor });
                steps.extend(called);
            }
            Kind::Ground(ground) => {
                let kind = ground_word(Some(ground), false);
                let walls = matches!(ground, MapGround::Room | MapGround::Building);
                // A park for the place that is called "Park" lies around that.
                let same = name.as_ref().filter(|_| !walls);
                let same = same.and_then(|name| {
                    let mut places = self.things.iter().filter(|one| one.is_place());
                    places.find(|one| key(&one.name) == key(name))
                });
                let around = same.map(|one| (one.item.clone(), one.floor));
                if let Some((MapItem::Place(place), floor)) = around {
                    steps.push(MapStep::Paint {
                        id: self.id()?,
                        paint: MapPaint {
                            ground: Some(ground),
                            form: String::new(),
                            colour: String::new(),
                            wipe: false,
                        },
                        area: MapArea::Around(MapItem::Place(place.clone())),
                        floor,
                        belongs: Some(place),
                    });
                    return Ok(());
                }
                let id = self.id()?;
                let place = match &name {
                    Some(name) if walls => Some(self.new_place(name)?),
                    _ => None,
                };
                steps.push(MapStep::Ground {
                    id,
                    ground,
                    size: new.size,
                    place: place.clone(),
                    at,
                    floor,
                });
                let item = MapItem::Shape(id);
                let named_ground = name.clone().filter(|_| place.is_none());
                if let Some(name) = &named_ground {
                    self.untaken(name, "")?;
                }
                if named_ground.is_some() {
                    let looks = MapLooks {
                        name: named_ground,
                        ..MapLooks::default()
                    };
                    steps.push(MapStep::Look {
                        item: item.clone(),
                        looks,
                    });
                }
                if let (Some(place), Some(name)) = (&place, &name) {
                    steps.extend(self.called(place, name));
                }
                // Green ground alone would be a meadow.
                if ground == MapGround::Growth {
                    let tree = MapMix {
                        thing: MapThingKind::TallPlant,
                        form: Private::default(),
                        colour: Private::default(),
                        many: false,
                    };
                    steps.push(MapStep::Scatter {
                        id: self.id()?,
                        mix: vec![tree],
                        area: MapArea::In(item.clone()),
                        apart: MapApart::Usual,
                        alike: false,
                        floor,
                        belongs: None,
                    });
                }
                let item = place.map_or(item, MapItem::Place);
                let name = name.unwrap_or_else(|| self.number(kind));
                named(self, name, kind, item);
            }
            // One with a name is somewhere to go, and not only a thing.
            Kind::Thing(MapThingKind::Dwelling | MapThingKind::Landmark, _) if name.is_some() => {
                let new = New {
                    kind: ground(MapGround::Building),
                    many: new.many,
                    size: new.size,
                    name: String::new(),
                };
                return self.add_one(&new, name, &at, floor, steps);
            }
            Kind::Thing(thing, form) => {
                let form = self.form(form);
                let id = self.id()?;
                let word = if form.is_empty() {
                    thing_word(thing)
                } else {
                    form
                };
                // It has no name on the map, but later lines may call it that.
                let name = name.filter(|name| !self.uses(name));
                let name = name.unwrap_or_else(|| self.number(word));
                named(self, name, thing_word(thing), MapItem::Thing(id));
                steps.push(MapStep::Thing {
                    id,
                    thing,
                    form: form.to_owned(),
                    at,
                    floor,
                });
            }
            Kind::Platform => {
                let id = self.id()?;
                let name = name.filter(|name| !self.uses(name));
                let name = name.unwrap_or_else(|| self.number("platform"));
                let item = MapItem::Shape(id);
                named(self, name, "platform", item.clone());
                steps.push(MapStep::Ground {
                    id,
                    ground: MapGround::Ground,
                    size: MapSize::Small,
                    place: None,
                    at,
                    floor,
                });
                let looks = MapLooks {
                    height: Some(2),
                    ..MapLooks::default()
                };
                steps.push(MapStep::Look { item, looks });
            }
            Kind::Stairs(_) | Kind::Line(_) => return Err(Unclear),
        }
        Ok(())
    }

    /// A river, a road, or a wall from here to there. None if the line is about
    /// something else.
    fn add_line(&mut self, rest: &str) -> Option<Read<Vec<MapStep>>> {
        let found = [(" from ", " to "), (" between ", " and ")]
            .into_iter()
            .find_map(|(from, to)| Some((*spots_of(rest, from).first()?, from, to)));
        let what = found.map_or(rest, |(at, ..)| &rest[..at]);
        let (what, name) = what.split_once(':').unwrap_or((what, ""));
        let what = where_words(what).first().map_or(what, |at| &what[..*at]);
        let new = New::read(&bare(what))?;
        let ground = match new.kind {
            Kind::Line(ground) => ground,
            Kind::Ground(ground @ MapGround::Wall) if found.is_some() => ground,
            _ => return None,
        };
        Some(self.add_line_of(ground, &new, name, rest, found))
    }

    fn add_line_of(
        &mut self,
        ground: MapGround,
        new: &New,
        name: &str,
        rest: &str,
        found: Option<(usize, &str, &str)>,
    ) -> Read<Vec<MapStep>> {
        if new.many > 1 {
            return Err(Unclear);
        }
        let (from, to, floor) = match found {
            None => {
                // The usual way across the map, on the floor that the line names.
                let at = where_words(rest).first().copied().unwrap_or(rest.len());
                let there = self.wheres(&rest[at..])?;
                let (from, to) = match ground {
                    MapGround::Water => (MapSide::North, MapSide::South),
                    _ => (MapSide::West, MapSide::East),
                };
                if there.at.is_some() {
                    return Err(Unclear);
                }
                (MapWhere::Part(from), MapWhere::Part(to), there.floor)
            }
            Some((at, from, to)) => {
                let both = &rest[at + from.len()..];
                let mut unknown = bare(both);
                let ends = spots_of(both, to).into_iter().find_map(|at| {
                    let (one, other) = (&both[..at], &both[at + to.len()..]);
                    let from = self.line_end(one);
                    if from.is_some() {
                        unknown = bare(other);
                    } else {
                        unknown = bare(one);
                    }
                    let (from, floor) = from?;
                    let (to, more) = self.line_end(other)?;
                    Some((from, to, floor.or(more)))
                });
                ends.ok_or(Unknown(unknown))?
            }
        };
        let name = bare(name);
        let name = if name.is_empty() { &new.name } else { &name };
        let floor = floor.unwrap_or(self.now);
        let id = self.id()?;
        let width = match new.size {
            MapSize::Large => 280,
            MapSize::Small => 70,
            MapSize::Usual => 0,
        };
        let mut steps = vec![MapStep::Line {
            id,
            ground,
            from,
            to,
            width,
            floor,
        }];
        let kind = ground_word(Some(ground), true);
        let item = MapItem::Shape(id);
        let name = if name.is_empty() {
            self.number(kind)
        } else {
            self.untaken(name, "")?;
            let looks = MapLooks {
                name: Some(name.clone()),
                ..MapLooks::default()
            };
            steps.push(MapStep::Look {
                item: item.clone(),
                looks,
            });
            name.clone()
        };
        self.things.push(Named {
            name,
            kind,
            item,
            floor,
            area: Area::around(MapPoint(2_048, 2_048), 460, 320),
            height: 0,
        });
        Ok(steps)
    }

    /// Such as "the north", "the mill" or "south of the mill".
    fn line_end(&self, text: &str) -> Option<(MapWhere, Option<Uuid>)> {
        let text = bare(text);
        let side = key(&text);
        let side = side.strip_suffix(" edge").unwrap_or(&side);
        if let Some(side) = side_word(side.strip_suffix(" side").unwrap_or(side)) {
            return Some((MapWhere::Part(side), None));
        }
        if let Some(one) = self.thing(&text) {
            return Some((MapWhere::Beside(one.item.clone()), Some(one.floor)));
        }
        let there = self.wheres(&text).ok()?;
        Some((there.at?, there.floor))
    }

    fn scatter(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let (rest, apart, alike) = manner(rest);
        let (what, area, floor) = self.over(&rest)?;
        let mut mix = Vec::new();
        for word in list(&what.replace(" with ", ", ")) {
            let many = ["many ", "lots of "];
            let many = many.iter().any(|start| key(&word).starts_with(start));
            let new = New::read(word.trim_start_matches("lots of "));
            let (thing, form) = match new.map(|new| (new.kind, new.name.is_empty())) {
                Some((Kind::Thing(MapThingKind::Door | MapThingKind::WayOut, _), _)) => {
                    return Err(Unclear);
                }
                Some((Kind::Thing(thing, form), true)) => (thing, self.form(form)),
                Some((Kind::Ground(MapGround::Building), true)) => (MapThingKind::Dwelling, ""),
                Some((Kind::Ground(MapGround::Growth), true)) => (MapThingKind::TallPlant, ""),
                _ => return Err(Unknown(word)),
            };
            mix.push(MapMix {
                thing,
                form: form.to_owned().into(),
                colour: Private::default(),
                many,
            });
        }
        if mix.is_empty() {
            return Err(Unclear);
        }
        // As many of each unless the line says so.
        if mix.iter().all(|one| one.many) {
            mix.iter_mut().for_each(|one| one.many = false);
        }
        mix.truncate(MAP_LIMITS.mix as usize);
        Ok(vec![MapStep::Scatter {
            id: self.id()?,
            mix,
            area,
            apart,
            alike,
            floor,
            belongs: None,
        }])
    }

    fn paint(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let over = self.over(rest);
        let (what, area, floor) = match over {
            Ok(over) => over,
            // "Paint the lake red" is about the lake.
            Err(problem) => return self.colour(rest).map_err(|_| problem),
        };
        let word = |text: &str| match kind_of(&key(text)) {
            Some(Kind::Ground(ground) | Kind::Line(ground)) if !built(Some(ground)) => Some(ground),
            _ => None,
        };
        let painted = match (colour(&what), word(&what)) {
            (Some(colour), _) => Some((None, colour)),
            (None, Some(ground)) => Some((Some(ground), String::new())),
            // Both, as in "red ground".
            (None, None) => cuts(&what).into_iter().find_map(|(one, other)| {
                let either = |ground, own| Some((Some(word(ground)?), colour(own)?));
                either(other, one).or_else(|| either(one, other))
            }),
        };
        let Some((ground, colour)) = painted else {
            return self.colour(rest).map_err(|_| Unknown(what));
        };
        let paint = MapPaint {
            ground,
            form: String::new(),
            colour,
            wipe: false,
        };
        Ok(vec![MapStep::Paint {
            id: self.id()?,
            paint,
            area,
            floor,
            belongs: None,
        }])
    }

    /// What was scattered or painted somewhere. Otherwise it is a thing to remove.
    fn clear(&mut self, rest: &str) -> Read<Vec<MapStep>> {
        let (what, area, floor) = match self.over(rest) {
            Ok(over) => over,
            Err(problem) => return self.remove(rest).map_err(|_| problem),
        };
        let what = key(&what);
        let wiped = match &*what {
            "colour" | "color" | "colours" | "colors" | "paint" => Some(None),
            _ => match kind_of(&what) {
                Some(Kind::Ground(ground)) if !built(Some(ground)) => Some(Some(ground)),
                _ => None,
            },
        };
        let Some(ground) = wiped else {
            // Never more than was named: what lies there from a brush, or things by name.
            let all = ["", "all", "everything", "things", "all things"];
            let kind = New::read(&what).is_some_and(|new| new.name.is_empty());
            return if all.contains(&&*what) || (kind && self.thing(&what).is_none()) {
                Ok(vec![MapStep::Clear { area, floor }])
            } else {
                self.remove(&what)
            };
        };
        let paint = MapPaint {
            ground,
            form: String::new(),
            colour: String::new(),
            wipe: true,
        };
        Ok(vec![MapStep::Paint {
            id: self.id()?,
            paint,
            area,
            floor,
            belongs: None,
        }])
    }

    /// What comes before the words for a part of the map, and that part.
    fn over(&self, text: &str) -> Read<(String, MapArea, Uuid)> {
        let starts = std::iter::once(0).chain(text.match_indices(' ').map(|(at, _)| at + 1));
        let mut problem = Unclear;
        for at in starts {
            match self.area(&text[at..]) {
                Some(Ok((area, floor))) => {
                    return Ok((bare(&text[..at]), area, floor.unwrap_or(self.now)));
                }
                Some(Err(unknown)) if problem == Unclear => problem = unknown,
                _ => {}
            }
        }
        Err(problem)
    }

    /// None if the text does not begin with a word for an area.
    fn area(&self, text: &str) -> Option<Read<(MapArea, Option<Uuid>)>> {
        let text = text.trim_end_matches([' ', ',', '.']);
        let low = text.to_ascii_lowercase();
        if let Some(all) = ["everywhere", "all over", "over the whole map", "on the map"]
            .iter()
            .find(|word| low.starts_with(**word))
        {
            let there = self.wheres(&text[all.len()..]);
            return Some(Ok((MapArea::All, there.ok().and_then(|there| there.floor))));
        }
        if let Some(rest) = after(text, &["between "]) {
            return Some(self.two(rest).map(|(one, other)| {
                let floor = one.floor;
                (
                    MapArea::Between(one.item.clone(), other.item.clone()),
                    Some(floor),
                )
            }));
        }
        if let Some(rest) = after(
            text,
            &["along ", "beside ", "by ", "around ", "near ", "next to "],
        ) {
            // Along the way between two places.
            let way = after(
                rest,
                &[
                    "the way from ",
                    "the road from ",
                    "the way between ",
                    "the road between ",
                ],
            );
            if let Some(both) = way {
                return Some(
                    self.ends(both)
                        .map(|(from, to)| (MapArea::Along(from, to), None)),
                );
            }
            let found = self.known(rest);
            return Some(found.map(|one| (MapArea::Around(one.item.clone()), Some(one.floor))));
        }
        let (Relation::Within, _) = relation(text)? else {
            // Such as "north of the mill".
            let there = self.wheres(text);
            return Some(there.and_then(|there| match there.at {
                Some(MapWhere::Side(item, _)) => Ok((MapArea::Around(item), there.floor)),
                _ => Err(Unclear),
            }));
        };
        Some(self.wheres(text).map(|there| {
            let area = match there.at {
                Some(MapWhere::Part(side)) => MapArea::Part(side),
                Some(MapWhere::In(item) | MapWhere::Beside(item)) => MapArea::In(item),
                _ => MapArea::All,
            };
            (area, there.floor)
        }))
    }

    fn two(&self, text: &str) -> Read<(&Named, &Named)> {
        let word = " and ";
        let mut all = spots_of(text, word).into_iter();
        all.find_map(|at| {
            Some((
                self.thing(&text[..at])?,
                self.thing(&text[at + word.len()..])?,
            ))
        })
        .ok_or_else(|| Unknown(bare(text)))
    }

    /// The place of this name, or a new one. One that is on this map gets its walls,
    /// or is put somewhere else.
    fn new_place(&self, name: &str) -> Read<MapPlace> {
        if let Some(Named { item, .. }) = self.things.iter().find(|one| key(&one.name) == key(name))
        {
            return match item {
                MapItem::Place(place) => Ok(place.clone()),
                _ => Err(Taken(name.to_owned())),
            };
        }
        let told = self.places.iter().find(|(_, own)| key(own) == key(name));
        match told {
            Some((place, _)) => Ok((*place).clone()),
            None if self.floor(name).is_some() || self.elsewhere.contains(&key(name)) => {
                Err(Taken(name.to_owned()))
            }
            None => Ok(self.loose(name)),
        }
    }

    /// A place without a piece is stored in lower case, so its name needs a step of its
    /// own unless only the first letter is a capital, or the story calls it that already.
    fn called(&self, place: &MapPlace, name: &str) -> Option<MapStep> {
        let small = name.chars().skip(1).all(|letter| !letter.is_uppercase());
        let told = self.places.get(place).is_some_and(|own| *own == name);
        if small || told || !matches!(place, MapPlace::Loose(_)) {
            return None;
        }
        let looks = MapLooks {
            name: Some(self.unhidden(name)),
            ..MapLooks::default()
        };
        let item = MapItem::Place(place.clone());
        Some(MapStep::Look { item, looks })
    }

    /// None if the line is not about a floor.
    fn add_floor(&mut self, head: &str, tail: Option<&str>) -> Option<Read<Vec<MapStep>>> {
        let said = key(head);
        let words: Vec<&str> = said.split(' ').collect();
        let at = words.iter().position(|word| {
            matches!(
                *word,
                "floor" | "floors" | "storey" | "level" | "cellar" | "basement"
            )
        })?;
        // "Three rooms on the upper floor" is about rooms.
        let few = words[..at].iter().all(|word| {
            number(word).is_some()
                || matches!(
                    *word,
                    "new"
                        | "another"
                        | "top"
                        | "upper"
                        | "lower"
                        | "ground"
                        | "second"
                        | "third"
                        | "fourth"
                        | "fifth"
                )
        });
        if !few {
            return None;
        }
        let after = &words[at + 1..];
        let many = words[..at]
            .iter()
            .find_map(|word| number(word))
            .unwrap_or(1);
        let cellar = matches!(words[at], "cellar" | "basement");
        let below = cellar
            || after
                .iter()
                .any(|word| matches!(*word, "below" | "under" | "beneath"));
        let skip = after
            .iter()
            .take_while(|word| {
                matches!(
                    **word,
                    "above"
                        | "below"
                        | "under"
                        | "beneath"
                        | "called"
                        | "named"
                        | "on"
                        | "top"
                        | "of"
                )
            })
            .count();
        let beside = after[skip..].join(" ");
        let named = self.floor(&beside);
        let mut names = tail.map(list).unwrap_or_default();
        if names.is_empty() && named.is_none() && !beside.is_empty() {
            if !after.iter().any(|word| matches!(*word, "called" | "named")) {
                return Some(Err(Unknown(beside)));
            }
            names.push(beside);
        }
        if names.is_empty() && many == 1 && (cellar || at > 0 && number(words[0]).is_none()) {
            let mut name = said.clone();
            if let Some(first) = name.get(..1).map(str::to_uppercase) {
                name.replace_range(..1, &first);
            }
            let end = name
                .find(" above")
                .or_else(|| name.find(" below"))
                .unwrap_or(name.len());
            name.truncate(end);
            names.push(name);
        }
        let many = many.max(names.len());
        if many > MANY {
            return Some(Err(TooMany));
        }
        let mut next = named;
        let mut steps = Vec::new();
        for number in 0..many {
            let name = names.get(number).cloned();
            let name = name.unwrap_or_else(|| self.floor_name(below));
            if let Err(taken) = self.untaken(&name, "") {
                return Some(Err(taken));
            }
            let id = match self.id() {
                Ok(id) => id,
                Err(problem) => return Some(Err(problem)),
            };
            let end = if below {
                self.floors.first()
            } else {
                self.floors.last()
            };
            let beside = next.or(end.map(|floor| floor.id))?;
            let at = self.floors.iter().position(|floor| floor.id == beside)?;
            self.floors.insert(
                at + usize::from(!below),
                FloorName {
                    id,
                    name: name.clone(),
                },
            );
            steps.push(MapStep::Floor {
                id,
                name,
                beside,
                above: !below,
            });
            next = Some(id);
            self.now = id;
        }
        Some(Ok(steps))
    }

    fn add_stairs(&mut self, kind: MapStairsKind, rest: &str) -> Read<Vec<MapStep>> {
        let mut floors = Vec::new();
        let mut without = rest.to_owned();
        for (from, to) in [(" from ", " to "), (" between ", " and ")] {
            let Some(start) = spots_of(rest, from).first().copied() else {
                continue;
            };
            let both = &rest[start + from.len()..];
            let split = spots_of(both, to).into_iter().find_map(|at| {
                let one = self.floor(&both[..at])?;
                let other = &both[at + to.len()..];
                let ends = spots_of(other, ",").into_iter().chain([other.len()]);
                let (end, other) = ends
                    .filter_map(|end| Some((end, self.floor(&other[..end])?)))
                    .next()?;
                Some((vec![one, other], start + from.len() + at + to.len() + end))
            });
            let Some((both, end)) = split else {
                return Err(Unknown(bare(both)));
            };
            floors = both;
            without = format!("{}{}", &rest[..start], &rest[end..]);
        }
        let (_, there) = self.cut(&without, false)?;
        let floor = there.floor.unwrap_or(self.now);
        let place = |id: Uuid| self.floors.iter().position(|one| one.id == id);
        if floors.is_empty() {
            // To the floor below, or above if there is none.
            let at = place(floor).unwrap_or(0);
            let next = if at > 0 { at - 1 } else { 1 };
            let next = self.floors.get(next).ok_or(Unclear)?;
            floors = vec![floor, next.id];
        }
        floors.sort_by_key(|id| place(*id));
        floors.dedup();
        if floors.len() < 2 {
            return Err(Unclear);
        }
        let id = self.id()?;
        let word = stairs_word(kind);
        self.things.push(Named {
            name: self.number(word),
            kind: word,
            item: MapItem::Stairs(id),
            floor: floors[0],
            area: Area::around(MapPoint(2_048, 2_048), 260, 260),
            height: 0,
        });
        let at = there.at.unwrap_or(MapWhere::Anywhere);
        Ok(vec![MapStep::Stairs {
            id,
            kind,
            at,
            floors,
        }])
    }

    /// What comes before the words for a spot, and the spot. In a name, "in" and "on"
    /// only count if what follows is on the map, as in "House on the Hill".
    fn cut(&self, text: &str, is_name: bool) -> Read<(String, There)> {
        let mut problem = None;
        for at in where_words(text) {
            match self.wheres(&text[at..]) {
                Ok(there) => return Ok((bare(&text[..at]), there)),
                Err(why) => {
                    let after_a_comma = text[..at].trim_end().ends_with(',');
                    if !is_name || after_a_comma || !is_weak(&text[at..]) {
                        problem.get_or_insert(why);
                    }
                }
            }
        }
        match problem {
            Some(problem) => Err(problem),
            None => Ok((bare(text), There::default())),
        }
    }

    /// Such as "beside the well, on the upper floor". Nothing else may stand there.
    fn wheres(&self, text: &str) -> Read<There> {
        self.wheres_of(text, WHERES)
    }

    /// With at most so many parts. Each of them can be cut in several ways, so without
    /// an end a line that repeats itself would take forever.
    fn wheres_of(&self, text: &str, parts: usize) -> Read<There> {
        let text = text
            .trim_start_matches([' ', ',', ';'])
            .trim_end_matches([' ', ',', '.', ';']);
        if text.is_empty() {
            return Ok(There::default());
        }
        let parts = parts.checked_sub(1).ok_or(Unclear)?;
        let (relation, rest) = relation(text).ok_or(Unclear)?;
        // The longest name that is there.
        for (name, more) in cuts(rest).into_iter().rev() {
            let Some(mut there) = self.one_where(relation, name) else {
                continue;
            };
            let Ok(more) = self.wheres_of(more, parts) else {
                continue;
            };
            there.floor = there.floor.or(more.floor);
            there.at = there.at.or(more.at);
            there.within = there.within.or(more.within);
            return Ok(there);
        }
        let end = where_words(rest)
            .into_iter()
            .chain(spots_of(rest, ","))
            .filter(|at| *at > 0)
            .min();
        Err(Unknown(bare(&rest[..end.unwrap_or(rest.len())])))
    }

    fn one_where(&self, relation: Relation, name: &str) -> Option<There> {
        let floor = |floor| There {
            floor: Some(floor),
            ..There::default()
        };
        if relation == Relation::Within {
            if let Some(id) = self.floor(name) {
                return Some(floor(id));
            }
            let part = key(name);
            let part = part
                .strip_suffix(" of map")
                .or(part.strip_suffix(" of the map"))
                .unwrap_or(&part);
            let part = part
                .strip_suffix(" part")
                .or(part.strip_suffix(" side"))
                .unwrap_or(part);
            if let Some(side) = side_word(part) {
                return Some(There {
                    at: Some(MapWhere::Part(side)),
                    ..There::default()
                });
            }
            let middle = ["centre of ", "center of ", "middle of "];
            let middle = middle.iter().find_map(|word| part.strip_prefix(word));
            if let Some(there) = middle.and_then(|name| self.one_where(relation, name)) {
                return Some(there);
            }
        }
        let one = self.thing(name)?;
        let item = one.item.clone();
        let within = match &item {
            MapItem::Place(place) if relation == Relation::Within => Some(place.clone()),
            _ => None,
        };
        let at = match relation {
            Relation::Beside => MapWhere::Beside(item),
            Relation::Side(side) => MapWhere::Side(item, side),
            // Nothing lies in a thing, or in a place without walls.
            Relation::Within
                if one.kind.is_empty()
                    || matches!(item, MapItem::Thing(_) | MapItem::Stairs(_)) =>
            {
                MapWhere::Beside(item)
            }
            Relation::Within => MapWhere::In(item),
        };
        Some(There {
            at: Some(at),
            floor: Some(one.floor),
            within,
        })
    }
}

#[derive(Default)]
struct There {
    at: Option<MapWhere>,
    floor: Option<Uuid>,
    /// The place that it is in, also if that has no walls.
    within: Option<MapPlace>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Relation {
    Beside,
    Side(MapSide),
    Within,
}

/// The longer ones first. The last ones are also common in names.
const RELATIONS: [(&str, Relation); 24] = [
    ("next to", Relation::Beside),
    ("close to", Relation::Beside),
    ("beside", Relation::Beside),
    ("along", Relation::Beside),
    ("near", Relation::Beside),
    ("in front of", Relation::Side(MapSide::South)),
    ("behind", Relation::Side(MapSide::North)),
    ("left of", Relation::Side(MapSide::West)),
    ("right of", Relation::Side(MapSide::East)),
    ("north-east of", Relation::Side(MapSide::NorthEast)),
    ("northeast of", Relation::Side(MapSide::NorthEast)),
    ("south-east of", Relation::Side(MapSide::SouthEast)),
    ("southeast of", Relation::Side(MapSide::SouthEast)),
    ("south-west of", Relation::Side(MapSide::SouthWest)),
    ("southwest of", Relation::Side(MapSide::SouthWest)),
    ("north-west of", Relation::Side(MapSide::NorthWest)),
    ("northwest of", Relation::Side(MapSide::NorthWest)),
    ("north of", Relation::Side(MapSide::North)),
    ("east of", Relation::Side(MapSide::East)),
    ("south of", Relation::Side(MapSide::South)),
    ("west of", Relation::Side(MapSide::West)),
    ("inside", Relation::Within),
    ("in", Relation::Within),
    ("on", Relation::Within),
];

fn relation(text: &str) -> Option<(Relation, &str)> {
    let low = text.to_ascii_lowercase();
    let before = ["to the ", "at the ", "on the ", "the ", "to ", ""];
    let found = before.iter().find_map(|before| {
        let rest = low.strip_prefix(before)?;
        let (word, relation) = RELATIONS.iter().find(|(word, _)| {
            rest.strip_prefix(word)
                .is_some_and(|rest| rest.starts_with(' '))
        })?;
        Some((*relation, &text[before.len() + word.len() + 1..]))
    });
    // "To the north" is in the north.
    found.or_else(|| {
        let start = ["to the ", "at the ", "to "]
            .iter()
            .find(|start| low.starts_with(**start))?;
        let side = low[start.len()..].split([' ', ',']).next()?;
        side_word(side).map(|_| (Relation::Within, &text[start.len()..]))
    })
}

/// What stands behind one of these words, in any case.
fn after<'a>(text: &'a str, words: &[&str]) -> Option<&'a str> {
    let low = text.to_ascii_lowercase();
    let word = words.iter().find(|word| low.starts_with(**word))?;
    Some(&text[word.len()..])
}

/// How things are scattered, and the line without the words for that.
fn manner(text: &str) -> (String, MapApart, bool) {
    let (mut apart, mut alike) = (MapApart::Usual, false);
    let kept = text.split(',').filter(|part| {
        match &*key(part) {
            "loose" | "loosely" | "far apart" | "sparse" => apart = MapApart::Loose,
            "close" | "closely" | "dense" | "densely" | "close together" => apart = MapApart::Close,
            "all alike" | "alike" => alike = true,
            "usual" => {}
            _ => return true,
        }
        false
    });
    let kept: Vec<&str> = kept.collect();
    (kept.join(","), apart, alike)
}

fn mix_word(one: &MapMix) -> String {
    let form = one.form.expose();
    let word = KINDS.iter().find(|(_, kind)| match kind {
        Kind::Thing(thing, own) => *thing == one.thing && *own == form.as_str(),
        _ => false,
    });
    let word = word.map_or_else(|| thing_word(one.thing), |(word, _)| word);
    if word.ends_with('h') || word.ends_with('s') {
        return format!("{word}es");
    }
    format!("{word}s")
}

fn is_weak(text: &str) -> bool {
    let first = text.split(' ').next().unwrap_or_default().to_lowercase();
    matches!(&*first, "in" | "on") && !matches!(relation(text), Some((Relation::Side(_), _)))
}

/// Where words for a spot could begin.
fn where_words(text: &str) -> Vec<usize> {
    let starts = std::iter::once(0).chain(text.match_indices([' ', ',']).map(|(at, _)| at + 1));
    starts
        .filter(|at| relation(&text[*at..]).is_some())
        .collect()
}

fn find_where(text: &str) -> Option<usize> {
    where_words(text).into_iter().find(|at| *at > 0)
}

/// Every way to cut a text in two between words, the shortest first part first.
fn cuts(text: &str) -> Vec<(&str, &str)> {
    let at = text.match_indices([' ', ',']).map(|(at, _)| at);
    let at = at.chain([text.len()]);
    at.map(|at| text.split_at(at)).collect()
}

/// Where a word stands, in any case. Only ASCII is looked at, so the numbers fit.
fn spots_of(text: &str, word: &str) -> Vec<usize> {
    let low = text.to_ascii_lowercase();
    low.match_indices(word).map(|(at, _)| at).collect()
}

/// "The kitchen, the hall and the cellar" as three.
fn list(text: &str) -> Vec<String> {
    let text = text.replace(" and ", ", ");
    let names = text.split([',', ';']).map(bare);
    names.filter(|name| !name.is_empty()).collect()
}

fn line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Without what models put around a line or a name.
fn bare(text: &str) -> String {
    let quote = |c: char| "\"“”„`*".contains(c);
    let text = line(&text.replace(quote, ""));
    let text = text.trim_start_matches(['-', '•', '#', ',', ' ']);
    let number = text.trim_start_matches(|c: char| c.is_ascii_digit());
    let text = match number.strip_prefix(['.', ')']) {
        Some(rest) if number.len() < text.len() => rest,
        _ => text,
    };
    text.trim_matches([' ', ',', ';', '.', '\'']).to_owned()
}

/// What makes two names the same.
fn key(name: &str) -> String {
    let name = bare(name).to_lowercase();
    let short = ["the ", "a ", "an "]
        .iter()
        .find_map(|word| name.strip_prefix(word));
    short.map_or(name.clone(), str::to_owned)
}

fn told(text: &mut Vec<String>, what: &str, mut all: Vec<String>) {
    if all.is_empty() {
        return;
    }
    if all.len() > TOLD {
        let more = all.len() - TOLD;
        all.truncate(TOLD);
        all.push(format!("and {more} more"));
    }
    text.push(format!("{what}: {}", all.join(", ")));
}

/// "Tree 1, tree 2, tree 3" as "tree 1 to tree 3".
fn together<'a>(names: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut runs: Vec<(&str, u32, u32)> = Vec::new();
    for name in names {
        let (word, number) = name.rsplit_once(' ').unwrap_or((name, "0"));
        let number = number.parse().unwrap_or(0);
        match runs
            .iter_mut()
            .find(|(own, _, last)| *own == word && last + 1 == number)
        {
            Some(run) => run.2 = number,
            None => runs.push((word, number, number)),
        }
    }
    let run = |(word, first, last): (&str, u32, u32)| {
        if first == last {
            format!("{word} {first}")
        } else {
            format!("{word} {first} to {word} {last}")
        }
    };
    runs.into_iter().map(run).collect()
}

fn area(shape: &GroundShape) -> Area {
    Area::of(&shape.edges.concat())
}

fn apart(from: MapPoint, to: MapPoint) -> (i64, i64) {
    (
        i64::from(to.0) - i64::from(from.0),
        i64::from(to.1) - i64::from(from.1),
    )
}

fn part_of(at: MapPoint) -> MapSide {
    let third = |at: u16| i64::from(at / 1_366) - 1;
    side(third(at.0), third(at.1))
}

/// Right and down.
fn side(x: i64, y: i64) -> MapSide {
    // Straight if it is more than twice as far one way as the other.
    let x_only = x.abs() > 2 * y.abs();
    let y_only = y.abs() > 2 * x.abs();
    let x = if y_only { 0 } else { x.signum() };
    let y = if x_only { 0 } else { y.signum() };
    match (x, y) {
        (0, -1) => MapSide::North,
        (1, -1) => MapSide::NorthEast,
        (1, 0) => MapSide::East,
        (1, 1) => MapSide::SouthEast,
        (0, 1) => MapSide::South,
        (-1, 1) => MapSide::SouthWest,
        (-1, 0) => MapSide::West,
        (-1, -1) => MapSide::NorthWest,
        _ => MapSide::Middle,
    }
}

const SIDES: [(&str, MapSide); 14] = [
    ("middle", MapSide::Middle),
    ("north", MapSide::North),
    ("north-east", MapSide::NorthEast),
    ("east", MapSide::East),
    ("south-east", MapSide::SouthEast),
    ("south", MapSide::South),
    ("south-west", MapSide::SouthWest),
    ("west", MapSide::West),
    ("north-west", MapSide::NorthWest),
    ("centre", MapSide::Middle),
    ("center", MapSide::Middle),
    ("northeast", MapSide::NorthEast),
    ("southeast", MapSide::SouthEast),
    ("southwest", MapSide::SouthWest),
];

fn side_name(side: MapSide) -> &'static str {
    let mut sides = SIDES.iter();
    sides
        .find(|(_, own)| *own == side)
        .map_or("", |(name, _)| name)
}

fn side_word(word: &str) -> Option<MapSide> {
    if word == "northwest" {
        return Some(MapSide::NorthWest);
    }
    let mut sides = SIDES.iter();
    sides.find(|(name, _)| *name == word).map(|(_, side)| *side)
}

fn number(word: &str) -> Option<usize> {
    const WORDS: [&str; 12] = [
        "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
        "twelve",
    ];
    match word {
        "a" | "an" => Some(1),
        "some" | "several" | "few" => Some(3),
        "many" => Some(50),
        _ => match WORDS.iter().position(|own| *own == word) {
            Some(at) => Some(at + 1),
            None => word.parse().ok().filter(|number| *number > 0),
        },
    }
}

#[derive(Clone, Copy)]
enum Kind {
    Place,
    Stairs(MapStairsKind),
    Ground(MapGround),
    /// A part of a room that lies higher.
    Platform,
    /// A river or a road.
    Line(MapGround),
    /// With its form, which is empty for the usual one.
    Thing(MapThingKind, &'static str),
}

/// What a line adds, such as "2 large ponds".
#[derive(Clone)]
struct New {
    kind: Kind,
    many: usize,
    size: MapSize,
    /// What stands behind it, as in "room Kitchen".
    name: String,
}

impl New {
    fn read(text: &str) -> Option<Self> {
        let mut words: Vec<&str> = text.split(' ').filter(|word| !word.is_empty()).collect();
        let (mut many, mut size) = (1, MapSize::Usual);
        while let Some(first) = words.first().map(|word| word.to_lowercase()) {
            if let Some(number) = number(&first) {
                many = many.max(number);
            } else {
                match &*first {
                    "small" | "little" | "tiny" => size = MapSize::Small,
                    "large" | "big" | "huge" | "wide" => size = MapSize::Large,
                    "new" | "another" | "more" | "the" | "of" => {}
                    _ => break,
                }
            }
            words.remove(0);
        }
        let ends = (1..=words.len().min(3)).rev();
        let (end, kind) = ends
            .filter_map(|end| Some((end, kind_of(&words[..end].join(" ").to_lowercase())?)))
            .next()?;
        let mut name = &words[end..];
        if let Some(rest) = name
            .strip_prefix(&["called"])
            .or(name.strip_prefix(&["named"]))
        {
            name = rest;
        }
        Some(Self {
            kind,
            many,
            size,
            name: name.join(" "),
        })
    }
}

fn kind_of(word: &str) -> Option<Kind> {
    let one = |word: &str| {
        KINDS
            .iter()
            .find(|(own, _)| *own == word)
            .map(|(_, kind)| *kind)
    };
    let short = [("", ""), ("s", ""), ("es", ""), ("ies", "y")];
    short
        .iter()
        .find_map(|(end, new)| one(&format!("{}{new}", word.strip_suffix(end)?)))
}

const fn ground(ground: MapGround) -> Kind {
    Kind::Ground(ground)
}

const fn thing(thing: MapThingKind, form: &'static str) -> Kind {
    Kind::Thing(thing, form)
}

const KINDS: &[(&str, Kind)] = &[
    // The first word of a form is what the AI is told.
    ("place", Kind::Place),
    ("spot", Kind::Place),
    ("stair", Kind::Stairs(MapStairsKind::Stairs)),
    ("staircase", Kind::Stairs(MapStairsKind::Stairs)),
    ("lift", Kind::Stairs(MapStairsKind::Lift)),
    ("elevator", Kind::Stairs(MapStairsKind::Lift)),
    ("ladder", Kind::Stairs(MapStairsKind::Ladder)),
    ("room", ground(MapGround::Room)),
    ("building", ground(MapGround::Building)),
    ("house", thing(MapThingKind::Dwelling, "")),
    ("wall", ground(MapGround::Wall)),
    ("ground", ground(MapGround::Ground)),
    ("platform", Kind::Platform),
    ("stage", Kind::Platform),
    ("sand", ground(MapGround::Ground)),
    ("paved ground", ground(MapGround::Paved)),
    ("square", ground(MapGround::Paved)),
    ("courtyard", ground(MapGround::Paved)),
    ("plaza", ground(MapGround::Paved)),
    ("water", ground(MapGround::Water)),
    ("lake", ground(MapGround::Water)),
    ("pond", ground(MapGround::Water)),
    ("sea", ground(MapGround::Water)),
    ("wood", ground(MapGround::Growth)),
    ("forest", ground(MapGround::Growth)),
    ("grove", ground(MapGround::Growth)),
    ("field", ground(MapGround::Open)),
    ("meadow", ground(MapGround::Open)),
    ("clearing", ground(MapGround::Open)),
    ("park", ground(MapGround::Open)),
    ("garden", ground(MapGround::Open)),
    ("lawn", ground(MapGround::Open)),
    ("grass", ground(MapGround::Open)),
    ("hill", ground(MapGround::Rise)),
    ("mountain", ground(MapGround::Rise)),
    ("river", Kind::Line(MapGround::Water)),
    ("stream", Kind::Line(MapGround::Water)),
    ("brook", Kind::Line(MapGround::Water)),
    ("road", Kind::Line(MapGround::Paved)),
    ("street", Kind::Line(MapGround::Paved)),
    ("path", Kind::Line(MapGround::Paved)),
    ("door", thing(MapThingKind::Door, "")),
    ("way out", thing(MapThingKind::WayOut, "")),
    ("exit", thing(MapThingKind::WayOut, "")),
    ("tree", thing(MapThingKind::TallPlant, "")),
    ("leafy tree", thing(MapThingKind::TallPlant, "leafy")),
    ("oak", thing(MapThingKind::TallPlant, "leafy")),
    ("round tree", thing(MapThingKind::TallPlant, "round")),
    ("pine", thing(MapThingKind::TallPlant, "pine")),
    ("pine tree", thing(MapThingKind::TallPlant, "pine")),
    ("fir", thing(MapThingKind::TallPlant, "pine")),
    ("palm", thing(MapThingKind::TallPlant, "palm")),
    ("palm tree", thing(MapThingKind::TallPlant, "palm")),
    ("cactus", thing(MapThingKind::TallPlant, "cactus")),
    ("cacti", thing(MapThingKind::TallPlant, "cactus")),
    ("coral", thing(MapThingKind::TallPlant, "coral")),
    ("greenhouse", thing(MapThingKind::TallPlant, "glass")),
    ("bush", thing(MapThingKind::LowPlant, "")),
    ("shrub", thing(MapThingKind::LowPlant, "")),
    ("hedge", thing(MapThingKind::LowPlant, "")),
    ("flower", thing(MapThingKind::LowPlant, "flowers")),
    ("rock", thing(MapThingKind::Rock, "")),
    ("stone", thing(MapThingKind::Rock, "")),
    ("boulder", thing(MapThingKind::Rock, "")),
    ("lamp", thing(MapThingKind::Light, "")),
    ("street lamp", thing(MapThingKind::Light, "")),
    ("lantern", thing(MapThingKind::Light, "")),
    ("traffic light", thing(MapThingKind::Light, "lights")),
    ("bench", thing(MapThingKind::Seat, "")),
    ("seat", thing(MapThingKind::Seat, "")),
    ("hut", thing(MapThingKind::Dwelling, "")),
    ("tent", thing(MapThingKind::Dwelling, "tent")),
    ("cottage", thing(MapThingKind::Dwelling, "")),
    ("barn", thing(MapThingKind::Dwelling, "barn")),
    ("stable", thing(MapThingKind::Dwelling, "barn")),
    ("tower block", thing(MapThingKind::Dwelling, "block")),
    ("skyscraper", thing(MapThingKind::Dwelling, "block")),
    ("tower", thing(MapThingKind::Dwelling, "tower")),
    ("shop", thing(MapThingKind::Dwelling, "shop")),
    ("dome", thing(MapThingKind::Dwelling, "dome")),
    ("flat roof", thing(MapThingKind::Dwelling, "flat")),
    ("landmark", thing(MapThingKind::Landmark, "")),
    ("monument", thing(MapThingKind::Landmark, "")),
    ("statue", thing(MapThingKind::Landmark, "")),
    ("fountain", thing(MapThingKind::Landmark, "fountain")),
    ("windmill", thing(MapThingKind::Landmark, "mill")),
    ("lighthouse", thing(MapThingKind::Landmark, "lighthouse")),
    ("ruin", thing(MapThingKind::Landmark, "ruin")),
    ("chapel", thing(MapThingKind::Landmark, "chapel")),
    ("church", thing(MapThingKind::Landmark, "chapel")),
    ("temple", thing(MapThingKind::Landmark, "chapel")),
    ("market stall", thing(MapThingKind::Landmark, "stall")),
    ("stall", thing(MapThingKind::Landmark, "stall")),
    ("well", thing(MapThingKind::Landmark, "well")),
    ("sign", thing(MapThingKind::Sign, "")),
    ("signpost", thing(MapThingKind::Sign, "")),
    ("chair", thing(MapThingKind::Seat, "chair")),
    ("stool", thing(MapThingKind::Seat, "chair")),
    ("armchair", thing(MapThingKind::Seat, "chair")),
    ("sofa", thing(MapThingKind::Seat, "sofa")),
    ("couch", thing(MapThingKind::Seat, "sofa")),
    ("table", thing(MapThingKind::Other, "table")),
    ("desk", thing(MapThingKind::Other, "table")),
    ("workbench", thing(MapThingKind::Other, "table")),
    ("bed", thing(MapThingKind::Other, "bed")),
    ("bunk", thing(MapThingKind::Other, "bed")),
    ("cot", thing(MapThingKind::Other, "bed")),
    ("hammock", thing(MapThingKind::Other, "bed")),
    ("counter", thing(MapThingKind::Other, "counter")),
    ("bath", thing(MapThingKind::Other, "bath")),
    ("bathtub", thing(MapThingKind::Other, "bath")),
    ("tub", thing(MapThingKind::Other, "bath")),
    ("fireplace", thing(MapThingKind::Fire, "hearth")),
    ("hearth", thing(MapThingKind::Fire, "hearth")),
    ("stove", thing(MapThingKind::Fire, "stove")),
    ("oven", thing(MapThingKind::Fire, "stove")),
    ("shelf", thing(MapThingKind::Container, "shelf")),
    ("shelves", thing(MapThingKind::Container, "shelf")),
    ("bookshelf", thing(MapThingKind::Container, "shelf")),
    ("bookshelves", thing(MapThingKind::Container, "shelf")),
    ("bookcase", thing(MapThingKind::Container, "shelf")),
    ("cupboard", thing(MapThingKind::Container, "cupboard")),
    ("wardrobe", thing(MapThingKind::Container, "cupboard")),
    ("cabinet", thing(MapThingKind::Container, "cupboard")),
    ("locker", thing(MapThingKind::Container, "cupboard")),
    ("chest", thing(MapThingKind::Container, "chest")),
    ("crate", thing(MapThingKind::Container, "crate")),
    ("barrel", thing(MapThingKind::Container, "barrel")),
    ("bin", thing(MapThingKind::Container, "bin")),
    ("vehicle", thing(MapThingKind::Vehicle, "")),
    ("cart", thing(MapThingKind::Vehicle, "cart")),
    ("wagon", thing(MapThingKind::Vehicle, "cart")),
    ("car", thing(MapThingKind::Vehicle, "car")),
    ("bus", thing(MapThingKind::Vehicle, "bus")),
    ("boat", thing(MapThingKind::Vehicle, "boat")),
    ("ship", thing(MapThingKind::Vehicle, "boat")),
    ("machine", thing(MapThingKind::Machine, "")),
    ("control desk", thing(MapThingKind::Machine, "console")),
    ("console", thing(MapThingKind::Machine, "console")),
    ("controls", thing(MapThingKind::Machine, "console")),
    ("control panel", thing(MapThingKind::Machine, "console")),
    ("computer", thing(MapThingKind::Machine, "console")),
    ("crane", thing(MapThingKind::Machine, "crane")),
    ("bridge", thing(MapThingKind::Crossing, "")),
    ("campfire", thing(MapThingKind::Fire, "")),
    ("fire", thing(MapThingKind::Fire, "")),
    ("fence", thing(MapThingKind::Other, "fence")),
    ("haystack", thing(MapThingKind::Other, "hay")),
];

fn ground_word(ground: Option<MapGround>, line: bool) -> &'static str {
    match (ground, line) {
        (None, _) => "colour",
        (Some(MapGround::Ground), _) => "ground",
        (Some(MapGround::Paved), false) => "paved ground",
        (Some(MapGround::Paved), true) => "road",
        (Some(MapGround::Water), false) => "water",
        (Some(MapGround::Water), true) => "river",
        (Some(MapGround::Growth), _) => "wood",
        (Some(MapGround::Open), _) => "field",
        (Some(MapGround::Rise), _) => "hill",
        (Some(MapGround::Building), _) => "building",
        (Some(MapGround::Wall), _) => "wall",
        (Some(MapGround::Room), _) => "room",
    }
}

fn thing_word(thing: MapThingKind) -> &'static str {
    match thing {
        MapThingKind::WayOut => "way out",
        MapThingKind::Door => "door",
        MapThingKind::TallPlant => "tree",
        MapThingKind::LowPlant => "bush",
        MapThingKind::Rock => "rock",
        MapThingKind::Light => "lamp",
        MapThingKind::Seat => "bench",
        MapThingKind::Vehicle => "vehicle",
        MapThingKind::Container => "chest",
        MapThingKind::Sign => "sign",
        MapThingKind::Landmark => "landmark",
        MapThingKind::Dwelling => "hut",
        MapThingKind::Machine => "machine",
        MapThingKind::Crossing => "bridge",
        MapThingKind::Fire => "fire",
        MapThingKind::Other | MapThingKind::Own(_) => "thing",
    }
}

fn stairs_word(kind: MapStairsKind) -> &'static str {
    match kind {
        MapStairsKind::Stairs => "stairs",
        MapStairsKind::Lift => "lift",
        MapStairsKind::Ladder => "ladder",
    }
}

/// The theme whose buildings are new and high.
const CITY: &str = "city";

fn theme(word: &str) -> Option<&'static str> {
    let word = key(word);
    Some(match word.strip_prefix("to ").unwrap_or(&word) {
        "countryside" | "village" | "country" => "country",
        "modern city" | "city" | "modern" | "town" => CITY,
        "desert" => "desert",
        "snow" | "winter" | "ice" => "snow",
        "under water" | "underwater" | "sea" | "ocean" => "sea",
        "space" | "space station" => "space",
        "plain" => "plain",
        _ => return None,
    })
}

const COLOURS: [(&str, &str); 40] = [
    ("red", "#b03a2e"),
    ("dark red", "#7b241c"),
    ("light red", "#d98880"),
    ("pink", "#d98cb3"),
    ("rose", "#c76b86"),
    ("orange", "#d9822b"),
    ("rust", "#a0522d"),
    ("brown", "#7a5230"),
    ("dark brown", "#4a3120"),
    ("light brown", "#a98258"),
    ("tan", "#c8a97e"),
    ("beige", "#d9c9a8"),
    ("sand", "#d8bf8a"),
    ("red sand", "#b5533c"),
    ("cream", "#efe6cf"),
    ("yellow", "#dcc04a"),
    ("gold", "#c79a2e"),
    ("green", "#4f8a4c"),
    ("dark green", "#2f5d3a"),
    ("light green", "#8fbf7f"),
    ("olive", "#7d7f3a"),
    ("lime", "#a4c639"),
    ("mint", "#9fd8bd"),
    ("teal", "#2f8583"),
    ("turquoise", "#46b3ad"),
    ("cyan", "#58c4d6"),
    ("blue", "#3b6ea8"),
    ("dark blue", "#22406b"),
    ("light blue", "#8db8dc"),
    ("navy", "#1d2f52"),
    ("purple", "#77509a"),
    ("dark purple", "#4b2f68"),
    ("violet", "#8a5cd1"),
    ("magenta", "#b5449a"),
    ("white", "#f4f4f2"),
    ("light grey", "#c4c6c8"),
    ("grey", "#8d9194"),
    ("dark grey", "#4d5256"),
    ("silver", "#b3b9bf"),
    ("black", "#1e1f21"),
];

fn colour(word: &str) -> Option<String> {
    let word = key(word).replace("gray", "grey");
    let digits = word.strip_prefix('#').unwrap_or(&word);
    if digits.len() == 6 && digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Some(format!("#{digits}"));
    }
    let mut colours = COLOURS.iter();
    colours
        .find(|(name, _)| *name == word)
        .map(|(_, colour)| (*colour).to_owned())
}

#[cfg(test)]
mod tests;
