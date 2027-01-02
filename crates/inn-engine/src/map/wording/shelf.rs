//! Words that are about more than one map: rooms go into a building, and a wing of a
//! university has rooms of its own.
//!
//! There is a [`Book`] for each map. A line is for the map that is looked at, unless it
//! names something that lies on another one.

use inn_protocol::{MapGround, MapPlace, MapPoint};
use uuid::Uuid;

use super::super::ground::Atlas;
use super::super::room::Area;
use super::super::steps::{MapCarry, MapItem, MapSize, MapStep, MapWhere};
use super::super::words;
use super::plan::{Block, Item, Plan, blocks, is_same_house};
use super::{
    Book, Deeper, Kind, LineProblem, Named, NamedPlace, New, Read, bare, cuts, key, named, spots_of,
};
use LineProblem::{TooMany, Unclear, Unknown};

/// What becomes one change.
pub(super) enum Unit {
    /// As in [`STEP_LINES`](super::STEP_LINES).
    Line(String),
    /// Of a plan for the map that is looked at.
    Item(Item),
    /// All of the plan for another map.
    Block(Block),
}

impl Unit {
    pub fn line(&self) -> String {
        match self {
            Self::Line(line) => line.clone(),
            Self::Item(item) => item.line.clone(),
            Self::Block(block) => {
                let house = block.house.clone().unwrap_or_default();
                inside(&house, &block.rooms())
            }
        }
    }
}

pub(super) struct Units {
    pub is_plan: bool,
    pub all: Vec<Unit>,
}

/// "Cabin 7" is one of a ship, and "Cabin" can stand in a wood.
fn is_room(name: &str) -> bool {
    name.ends_with(|c: char| c.is_ascii_digit()) || words::is_indoors(name)
}

fn inside(house: &str, rooms: &[String]) -> String {
    format!("inside {house}: {}", rooms.join(", "))
}

#[derive(Clone)]
struct Shelved<'a> {
    map: Uuid,
    book: Book<'a>,
}

/// A step, and the number of the map that it is for.
type For = (usize, MapStep);

#[derive(Clone)]
pub(super) struct Shelf<'a> {
    seen: &'a Atlas,
    names: &'a [NamedPlace],
    hidden: &'a [MapPlace],
    text: String,
    ids: Vec<Uuid>,
    /// The first is for the map that is looked at.
    all: Vec<Shelved<'a>>,
    /// The other maps are here too.
    is_open: bool,
    /// What a plan calls a room, and the name that was free for it.
    renamed: Vec<(String, String)>,
    /// The last building that a plan went into: a wing after it is one of its own.
    building: Option<String>,
    /// What was left out of the plan for another map.
    problems: Vec<(String, LineProblem)>,
}

impl<'a> Shelf<'a> {
    pub fn new(
        seen: &'a Atlas,
        (map, floor): (Uuid, Uuid),
        names: &'a [NamedPlace],
        hidden: &'a [MapPlace],
        text: &str,
        ids: &[Uuid],
    ) -> Self {
        let mut shelf = Self {
            seen,
            names,
            hidden,
            text: key(text),
            ids: ids.to_vec(),
            all: Vec::new(),
            is_open: false,
            renamed: Vec::new(),
            building: None,
            problems: Vec::new(),
        };
        shelf.open(map, floor);
        shelf
    }

    fn open(&mut self, map: Uuid, floor: Uuid) -> usize {
        let mut book = Book::new(self.seen, map, self.names, floor);
        book.hidden.extend(self.hidden);
        book.text.clone_from(&self.text);
        self.all.push(Shelved { map, book });
        self.all.len() - 1
    }

    /// The other maps, but none of a place that the AI was not told of.
    fn open_all(&mut self) {
        if std::mem::replace(&mut self.is_open, true) {
            return;
        }
        let told = |place: &MapPlace| self.names.iter().any(|one| one.place == *place);
        let others = self.seen.maps.iter().filter(|ground| {
            ground.map != self.all[0].map
                && !ground.somewhere
                && ground.inside.as_ref().is_none_or(told)
        });
        let others: Vec<Uuid> = others.map(|ground| ground.map).collect();
        for map in others {
            self.open(map, Uuid::nil());
        }
    }

    pub fn units(&self, text: &str) -> Units {
        let mut blocks = blocks(text).into_iter();
        let Some(first) = blocks.next() else {
            let lines = text.lines().map(bare).filter(|line| !line.is_empty());
            return Units {
                is_plan: false,
                all: lines.map(Unit::Line).collect(),
            };
        };
        let mut all = Vec::new();
        if self.is_deeper(&first) {
            all.push(Unit::Block(first));
        } else {
            let items = self.all[0].book.plan(&first.text, first.plan);
            all.extend(items.into_iter().map(Unit::Item));
        }
        all.extend(blocks.map(Unit::Block));
        Units { is_plan: true, all }
    }

    /// Whether this plan is for a building on the map that is looked at, and not for that
    /// map.
    fn is_deeper(&self, block: &Block) -> bool {
        let book = &self.all[0].book;
        let (Some(name), Plan::Inside) = (&block.house, block.plan) else {
            return false;
        };
        let places: Vec<&Named> = book.things.iter().filter(|one| one.is_place()).collect();
        if places.is_empty() {
            return false;
        }
        let is_here = |name: &str| places.iter().any(|one| key(&one.name) == key(name));
        match book.house_name() {
            Some(house) if key(&house) == key(name) => false,
            _ if is_here(name) => true,
            Some(house) => {
                // Called otherwise, but with the rooms of this one.
                let is_this = is_same_house(name, &house);
                !is_this && !block.rooms().iter().any(|room| is_here(room))
            }
            // A map with nothing but rooms is one of a building already.
            None => !places.iter().all(|one| is_room(&one.name)),
        }
    }

    pub fn met(&mut self) -> Option<String> {
        let met = self.all.iter_mut().filter_map(|one| one.book.met.take());
        met.collect::<Vec<_>>().into_iter().next()
    }

    pub fn problems(&mut self) -> Vec<(String, LineProblem)> {
        std::mem::take(&mut self.problems)
    }

    /// Everything that was added since.
    pub fn new_since(&self, before: &Self) -> Vec<String> {
        let mut new = Vec::new();
        for (at, one) in self.all.iter().enumerate() {
            let old = before.all.get(at).map(|old| &old.book);
            let is_new = |thing: &&Named| {
                old.is_none_or(|old| old.things.iter().all(|one| one.item != thing.item))
            };
            let items = one.book.things.iter().filter(is_new).map(|one| &one.item);
            new.extend(named(&items.collect::<Vec<_>>()));
            let floors = one.book.floors.iter().filter(|floor| {
                old.is_some_and(|old| old.floors.iter().all(|one| one.id != floor.id))
            });
            new.extend(floors.map(|floor| floor.id.to_string()));
            if old.is_none() {
                new.push(one.map.to_string());
            }
        }
        new
    }

    /// With what the line is called, if that is only known now.
    pub fn read_unit(&mut self, unit: &Unit) -> Read<(Option<String>, Vec<MapStep>)> {
        let mut label = None;
        let steps = match unit {
            Unit::Line(line) => self.read(line)?,
            Unit::Item(item) => self.on(0, |book| book.read_item(item))?,
            Unit::Block(block) => {
                let (name, steps) = self.read_block(block)?;
                label = Some(name);
                steps
            }
        };
        Ok((label, self.with_ways_between(steps)))
    }

    /// Lets one of the books read. What it would have added by a line that it cannot read
    /// is forgotten.
    fn ask<T>(&mut self, at: usize, read: impl FnOnce(&mut Book<'a>) -> Read<T>) -> Read<T> {
        let elsewhere = self.all.iter().enumerate().filter(|(one, _)| *one != at);
        let elsewhere = elsewhere
            .flat_map(|(_, one)| one.book.things.iter())
            .filter(|one| one.is_place())
            .map(|one| key(&one.name))
            .collect();
        let before = self.all[at].book.clone();
        let book = &mut self.all[at].book;
        book.elsewhere = elsewhere;
        book.ids = std::mem::take(&mut self.ids);
        let steps = read(book);
        self.ids = std::mem::take(&mut book.ids);
        if steps.is_err() {
            let deeper = book.deeper.take();
            *book = before;
            book.deeper = deeper;
        }
        steps
    }

    /// Steps for the map of this book.
    fn on(
        &mut self,
        at: usize,
        read: impl FnOnce(&mut Book<'a>) -> Read<Vec<MapStep>>,
    ) -> Read<Vec<For>> {
        let steps = self.ask(at, read)?;
        Ok(steps.into_iter().map(|step| (at, step)).collect())
    }

    /// Goes to the map of each step, and back in the end, so that every change can be left
    /// out alone.
    fn with_ways_between(&self, steps: Vec<For>) -> Vec<MapStep> {
        let mut now = 0;
        let mut all = Vec::new();
        for (at, step) in steps {
            if at != now {
                all.push(MapStep::Go(self.all[at].map));
                now = at;
            }
            all.push(self.carried(at, step));
        }
        if now != 0 {
            all.push(MapStep::Go(self.all[0].map));
        }
        all
    }

    /// A place that has walls on another map takes them along, with what is in them.
    fn carried(&self, to: usize, step: MapStep) -> MapStep {
        let to = self.all[to].map;
        let is_away = |place: &MapPlace| {
            self.seen.maps.iter().any(|ground| {
                ground.map != to
                    && !ground.laid_out
                    && ground.spots.iter().any(|spot| spot.place == *place)
            })
        };
        match step {
            MapStep::Ground {
                id,
                ground,
                place: Some(place),
                at,
                floor,
                ..
            } if is_away(&place) => MapStep::Carry(MapCarry {
                place,
                to,
                at,
                floor,
                walls: Some(ground),
                size: None,
                id,
            }),
            MapStep::Room {
                id,
                ground,
                place,
                corners,
                floor,
            } if is_away(&place) => {
                let area = Area::of(&corners);
                MapStep::Carry(MapCarry {
                    place,
                    to,
                    at: MapWhere::Exactly(area.middle()),
                    floor,
                    walls: Some(ground),
                    size: Some((area.wide() as u16, area.high() as u16)),
                    id,
                })
            }
            step => step,
        }
    }

    fn read(&mut self, line: &str) -> Read<Vec<For>> {
        if let Some(steps) = self.carry_line(line) {
            return steps;
        }
        // An upper floor or stairs, with a school in open country: they are the school's.
        let said = key(line);
        let is_floor = [
            "add floor",
            "add cellar",
            "add basement",
            "add stair",
            "add lift",
            "add elevator",
            "add ladder",
        ];
        if is_floor.iter().any(|word| said.starts_with(word))
            && let Some(house) = self.all[0].book.only_house()
        {
            let mut steps = Vec::new();
            let inner = self.inner(0, &house, &mut steps)?;
            steps.extend(self.on(inner, |book| book.read(line))?);
            return Ok(steps);
        }
        let problem = match self.read_on(0, line) {
            Err(problem @ Unknown(_)) => problem,
            read => return read,
        };
        self.open_all();
        let mut others = 1..self.all.len();
        let found = others.find_map(|at| self.read_on(at, line).ok());
        found.ok_or(problem)
    }

    fn read_on(&mut self, at: usize, line: &str) -> Read<Vec<For>> {
        let steps = self.on(at, |book| book.read(line));
        match self.all[at].book.deeper.take() {
            Some(deeper) => self.add_rooms(at, deeper),
            None => steps,
        }
    }

    /// The map of this place, which lies on that one. It is made if there is none.
    fn inner(&mut self, at: usize, house: &MapPlace, steps: &mut Vec<For>) -> Read<usize> {
        self.open_all();
        let mut books = self.all.iter();
        if let Some(inner) = books.position(|one| one.book.house.as_ref() == Some(house)) {
            return Ok(inner);
        }
        let id = self.ids.pop().ok_or(TooMany)?;
        steps.push((
            at,
            MapStep::MapOf {
                place: house.clone(),
                id,
                name: String::new(),
            },
        ));
        let inner = self.open(id, Uuid::nil());
        self.all[inner].book.house = Some(house.clone());
        Ok(inner)
    }

    /// Rooms that a line puts into a building.
    fn add_rooms(&mut self, at: usize, deeper: Deeper) -> Read<Vec<For>> {
        let mut steps = Vec::new();
        let inner = self.inner(at, &deeper.house, &mut steps)?;
        for name in deeper.names {
            let name = name.map(|name| self.free_in(inner, &name));
            let new = &deeper.new;
            steps.extend(self.on(inner, |book| {
                let mut steps = Vec::new();
                let said = deeper.floor.as_deref().and_then(|name| book.floor(name));
                let floor = said.unwrap_or(book.now);
                let name = name.map(|name| book.unrepeated(new, name));
                book.add_one(new, name, &MapWhere::Anywhere, floor, &mut steps)?;
                Ok(steps)
            })?);
        }
        Ok(steps)
    }

    /// There can be a kitchen in each house, and each needs a name of its own.
    fn free_in(&mut self, inner: usize, name: &str) -> String {
        let there = |book: &Book| {
            let mut things = book.things.iter().filter(|one| one.is_place());
            things.any(|one| key(&one.name) == key(name))
        };
        let book = &self.all[inner].book;
        let is_told = book.places.values().any(|one| key(one) == key(name));
        let is_new = |one: &Shelved| there(&one.book) && !is_told;
        if there(book) || !(book.is_away(name) || self.all.iter().any(is_new)) {
            return name.to_owned();
        }
        let more = (2..).map(|number| format!("{name} {number}"));
        let is_used = |name: &str| {
            let is_it = |one: &Named| key(&one.name) == key(name);
            book.uses(name) || self.all.iter().any(|one| one.book.things.iter().any(is_it))
        };
        let mut free = more.into_iter().filter(|name| !is_used(name));
        let free = free.next().unwrap_or_default();
        self.renamed.push((key(name), free.clone()));
        free
    }

    /// Where a place of this name lies: the number of the map, and the place.
    fn find(&mut self, name: &str) -> Option<(usize, Named)> {
        self.open_all();
        let renamed = self.renamed.iter().rev().find(|(old, _)| *old == key(name));
        let name = renamed.map_or(name.to_owned(), |(_, new)| new.clone());
        let is_it = |one: &&Named| one.is_place() && key(&one.name) == key(&name);
        let mut books = self.all.iter().enumerate();
        let sure = books.find_map(|(at, one)| {
            let found = one.book.things.iter().find(is_it);
            found.map(|found| (at, found.clone()))
        });
        sure.or_else(|| {
            let mut books = self.all.iter().enumerate();
            books.find_map(|(at, one)| {
                let found = one.book.thing(&name).filter(|one| one.is_place());
                found.map(|found| (at, found.clone()))
            })
        })
    }

    /// "Move the dorms out of the school", "move the shop into the school".
    fn carry_line(&mut self, line: &str) -> Option<Read<Vec<For>>> {
        let (verb, rest) = line.split_once([' ', ':'])?;
        if !matches!(&*verb.to_lowercase(), "move" | "put" | "take" | "bring") {
            return None;
        }
        let rest = bare(rest);
        let out = [" out of ", " outside of ", " outside ", " out"];
        let cut = |words: &[&str]| {
            let word = words.iter().find_map(|word| {
                let at = *spots_of(&rest, word).first()?;
                Some((bare(&rest[..at]), bare(&rest[at + word.len()..])))
            });
            word.filter(|(name, _)| !name.is_empty())
        };
        if let Some((name, from)) = cut(&out).or_else(|| {
            let name = rest.strip_suffix(" outside")?;
            Some((bare(name), String::new()))
        }) {
            let name = name.strip_suffix(" to").unwrap_or(&name).to_owned();
            let found = self.find(&name).ok_or(Unknown(name));
            return Some(found.and_then(|(at, one)| self.carry_out(at, &one, &from)));
        }
        let Some((name, to)) = cut(&[" into ", " inside of ", " inside ", " in "]) else {
            return self.carry_beside(&rest);
        };
        let (at, one) = self.find(&name)?;
        // "In the east, beside the mill" is no building.
        let (inner, house) = self.find(&to)?;
        if one.item == house.item {
            return Some(Err(Unclear));
        }
        let has_map = self.all.iter().any(|one| {
            let inside = one.book.house.as_ref();
            inside.is_some_and(|inside| house.item == MapItem::Place(inside.clone()))
        });
        let has_rooms = has_map || !house.kind.is_empty() || words::has_rooms(&house.name);
        if has_rooms {
            return Some(self.carry_in(at, &one, inner, &house));
        }
        // The dorms cannot go into a park, but stand there.
        (at != inner).then(|| self.carry_to(at, &one, inner, MapWhere::Beside(house.item)))
    }

    /// "The dorms beside the park" when they lie on two maps.
    fn carry_beside(&mut self, rest: &str) -> Option<Read<Vec<For>>> {
        for (name, more) in cuts(rest).into_iter().rev() {
            if more.is_empty() {
                continue;
            }
            let Some((at, one)) = self.find(name) else {
                continue;
            };
            if self.all[at].book.wheres(more).is_ok() {
                return None;
            }
            let mut maps = self.all.iter().enumerate();
            let there = maps.find_map(|(on, one)| {
                let there = one.book.wheres(more).ok()?.at?;
                Some((on, there))
            });
            let (on, there) = there?;
            return Some(self.carry_to(at, &one, on, there));
        }
        None
    }

    fn carry_in(&mut self, at: usize, one: &Named, around: usize, house: &Named) -> Read<Vec<For>> {
        let MapItem::Place(place) = &house.item else {
            return Err(Unclear);
        };
        let mut steps = Vec::new();
        let inner = self.inner(around, place, &mut steps)?;
        if inner == at {
            return Err(Unclear);
        }
        let step = self.carry(at, one, inner, MapWhere::Anywhere, Some(MapGround::Room))?;
        steps.push((inner, step));
        Ok(steps)
    }

    /// Out of the building with this name, or the one that it is in. More can stand behind
    /// the name, such as "north of the mill".
    fn carry_out(&mut self, at: usize, one: &Named, from: &str) -> Read<Vec<For>> {
        let from = from.replace(':', ",");
        let mut named = cuts(&from).into_iter().rev();
        let named = named.find_map(|(name, more)| {
            let (on, house) = self.find(name)?;
            Some((on, house, more.to_owned()))
        });
        let (to, house, more) = match named {
            Some((on, house, more)) if on != at || self.all[at].book.house.is_none() => {
                (on, house, more)
            }
            // "The main building" is the one that it is in.
            _ => {
                let house = self.all[at].book.house.clone().ok_or(Unclear)?;
                let item = MapItem::Place(house);
                let on = self.all.iter().enumerate().find_map(|(on, one)| {
                    let mut things = one.book.things.iter();
                    Some((on, things.find(|one| one.item == item)?.clone()))
                });
                let (on, house) = on.ok_or(Unclear)?;
                (on, house, String::new())
            }
        };
        let beside = MapWhere::Beside(house.item.clone());
        let there = self.all[to].book.wheres(&more).ok().and_then(|one| one.at);
        let where_to = there.unwrap_or(beside);
        if to == at {
            let item = one.item.clone();
            return Ok(vec![(at, MapStep::Move { item, to: where_to })]);
        }
        self.carry_to(at, one, to, where_to)
    }

    /// To this spot on another map.
    fn carry_to(&mut self, at: usize, one: &Named, to: usize, there: MapWhere) -> Read<Vec<For>> {
        let walls = match self.all[to].book.house {
            Some(_) => MapGround::Room,
            None => MapGround::Building,
        };
        let walls = (!one.kind.is_empty()).then_some(walls);
        let step = self.carry(at, one, to, there, walls)?;
        Ok(vec![(to, step)])
    }

    fn carry(
        &mut self,
        from: usize,
        one: &Named,
        to: usize,
        at: MapWhere,
        walls: Option<MapGround>,
    ) -> Read<MapStep> {
        let MapItem::Place(place) = one.item.clone() else {
            return Err(Unclear);
        };
        let id = self.ids.pop().ok_or(TooMany)?;
        self.all[from]
            .book
            .things
            .retain(|other| other.item != one.item);
        let there = &mut self.all[to].book;
        let floor = there.now;
        there.things.push(Named {
            kind: walls.map_or("", |ground| super::ground_word(Some(ground), false)),
            floor,
            area: Area::around(MapPoint(2_048, 2_048), 460, 320),
            ..one.clone()
        });
        Ok(MapStep::Carry(MapCarry {
            place,
            to: self.all[to].map,
            at,
            floor,
            walls,
            size: None,
            id,
        }))
    }

    /// All rooms of a building that lies on one of the maps, or a new one with them.
    fn read_block(&mut self, block: &Block) -> Read<(String, Vec<For>)> {
        let name = block.house.clone().ok_or(Unclear)?;
        let mut steps = Vec::new();
        let (at, house) = match self.find(&name) {
            Some(found) => found,
            None => {
                let building = self.building.clone().filter(|_| words::is_part(&name));
                let around = match building.and_then(|name| self.find(&name)) {
                    Some((at, house)) => match &house.item {
                        MapItem::Place(place) => self.inner(at, place, &mut steps)?,
                        _ => 0,
                    },
                    None => 0,
                };
                let ground = match self.all[around].book.house {
                    Some(_) => MapGround::Room,
                    None => MapGround::Building,
                };
                let new = New {
                    kind: Kind::Ground(ground),
                    many: 1,
                    size: MapSize::Large,
                    name: String::new(),
                };
                let own = words::capital(&name);
                steps.extend(self.on(around, |book| {
                    let mut steps = Vec::new();
                    let floor = book.now;
                    book.add_one(&new, Some(own), &MapWhere::Anywhere, floor, &mut steps)?;
                    Ok(steps)
                })?);
                self.find(&name).ok_or(Unclear)?
            }
        };
        let MapItem::Place(place) = &house.item else {
            return Err(Unclear);
        };
        if !words::is_part(&house.name) {
            self.building = Some(house.name.clone());
        }
        let inner = self.inner(at, place, &mut steps)?;
        // Its rooms are looked up among those of the other maps.
        let items = self.ask(inner, |book| Ok(book.plan(&block.text, Plan::Inside)))?;
        for item in &items {
            match self.on(inner, |book| book.read_item(item)) {
                Ok(some) => steps.extend(some),
                Err(problem) => self.problems.push((item.line.clone(), problem)),
            }
        }
        let rooms = Book::rooms_of(&items);
        self.renamed.extend(renamed(&block.rooms(), &rooms));
        Ok((inside(&house.name, &rooms), steps))
    }
}

/// Which of the rooms got a number, because another house has one of that name.
fn renamed(written: &[String], rooms: &[String]) -> Vec<(String, String)> {
    let numbered = |name: &String| {
        let is_it = |room: &&String| {
            let rest = key(room);
            let rest = rest.strip_prefix(&key(name)).map(str::to_owned);
            rest.and_then(|rest| rest.strip_prefix(' ').map(str::to_owned))
                .is_some_and(|rest| rest.bytes().all(|byte| byte.is_ascii_digit()))
        };
        if rooms.iter().any(|room| key(room) == key(name)) {
            return None;
        }
        rooms
            .iter()
            .find(is_it)
            .map(|room| (key(name), room.clone()))
    };
    written.iter().filter_map(numbered).collect()
}
