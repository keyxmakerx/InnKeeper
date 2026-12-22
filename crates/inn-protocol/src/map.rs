//! The maps of a story: where places lie, the ways between them, and the ground
//! around them.
//!
//! Each map is a record of its own below its story, and can lie inside a place of
//! another one. Only what the user moved, drew or chose is stored. Which places
//! there are, who knows of them and where everyone is, the engine works out from
//! the story each time. So a story without any stored map has one too, the
//! [first](first_map).
//!
//! All of it is private and lives in encrypted records. It holds places that the
//! persona may not know, so no screen draws from it directly: the engine says
//! first what may be seen.
//!
//! The map says what something is, such as a tall plant. How that looks comes from
//! a theme, which is a table in the app. Forms, colours and themes are stored as
//! short words and not as a list, so that the app can learn new ones: a word that
//! it does not know means the usual one.

use std::collections::HashSet;
use std::fmt;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::roleplay::fits;
use crate::story::{count, unique, within};
use crate::text::is_line;
use crate::{Private, ROLEPLAY_LIMITS, STORY_LIMITS, StoryPart, StoryProblem};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct MapLimits {
    /// In one story.
    pub maps: u32,
    /// Maps inside each other, counting the outermost.
    pub deep: u32,
    /// Each of the next is for one map.
    pub floors: u32,
    pub places: u32,
    /// Places inside others that have no map of their own.
    pub within: u32,
    pub ways: u32,
    pub stairs: u32,
    /// Pieces of ground, on all floors together.
    pub shapes: u32,
    pub things: u32,
    /// Kinds of things that the user made, in one story.
    pub own: u32,
    /// Corners of a piece of ground, or bends of a way.
    pub points: u32,
    /// The largest number in a [`MapPoint`].
    pub far: u32,
    /// How many steps ground can be sunk or raised.
    pub sunk: u32,
    pub raised: u32,
    /// Any name on a map, in Unicode characters. As long as a line in the Ledger,
    /// which can name a place.
    pub name: u32,
    /// A form, a colour or a theme, in letters.
    pub word: u32,
    /// What the user changed in a theme.
    pub changes: u32,
}

pub const MAP_LIMITS: MapLimits = MapLimits {
    maps: 30,
    deep: 5,
    floors: 12,
    places: 300,
    within: 600,
    ways: 600,
    stairs: 60,
    shapes: 800,
    things: 800,
    own: 60,
    points: 40,
    far: 4095,
    sunk: 4,
    raised: 8,
    name: 120,
    word: 40,
    changes: 60,
};

/// What goes for all maps of a story. Part of the roleplay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct MapSettings {
    /// Whether this story has maps at all.
    pub on: bool,
    /// Decides where places lie until the user moves them, and how long people
    /// stay where they walked to. 0 in stories from before there were maps.
    pub seed: u32,
    /// The user wants to see where people really are, and not only what the
    /// persona knows. Changes the screen and nothing that an AI is told.
    pub everyone: bool,
    /// Where people go when they have nothing else to do.
    pub homes: Vec<MapHome>,
}

impl Default for MapSettings {
    fn default() -> Self {
        Self {
            on: true,
            seed: 0,
            everyone: false,
            homes: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapHome {
    /// A character, or a persona who is not being played.
    pub who: Uuid,
    pub place: MapPlace,
}

/// The id of the map that a story begins with, whether it is stored or not. Worked
/// out, so that two devices that change it first change the same record.
pub fn first_map(story: Uuid) -> Uuid {
    // Leaves the digits alone that say which kind of id it is.
    Uuid::from_u128(story.as_u128() ^ 0x6d61_7000_0000_0000_0000_0000_0000_0001)
}

/// One map. A record of the kind `map` below its roleplay.
///
/// Two devices can each make something that does not go together. That is never an
/// error: the engine takes a place that is on two maps to be on the one with the
/// lower id, a map that lies in itself to lie in nothing, and what is on a floor
/// that is gone to be on the first one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct StoryMap {
    /// The same as the id of the record that holds it.
    pub id: Uuid,
    /// Empty if whoever reads this copy does not know where they are.
    #[ts(as = "String")]
    pub name: Private<String>,
    /// The place that it is a map of, which is on another map. None if it lies in
    /// nothing.
    #[serde(default)]
    pub inside: Option<MapPlace>,
    #[serde(default)]
    pub distance: MapDistance,
    #[serde(default)]
    pub look: MapLook,
    #[serde(default)]
    pub theme: MapTheme,
    /// From the lowest to the highest. Empty means one, without a name or a
    /// picture, whose id is all zeros. That one keeps its id when others are added.
    #[serde(default)]
    pub floors: Vec<MapFloor>,
    #[serde(default)]
    pub stairs: Vec<MapStairs>,
    /// The places on it. One that is on no map yet gets a spot from the engine.
    #[serde(default)]
    pub spots: Vec<MapSpot>,
    /// Places that lie inside another place here, which has no map of its own.
    #[serde(default)]
    pub within: Vec<MapWithin>,
    /// Places that the user took off, so that the story does not bring them back.
    /// They are on no map, whichever one of the story names them here.
    #[serde(default)]
    pub left_off: Vec<MapPlace>,
    /// Beside those that the engine finds in the story.
    #[serde(default)]
    pub ways: Vec<MapWay>,
    /// The first lies lowest.
    #[serde(default)]
    pub shapes: Vec<MapShape>,
    #[serde(default)]
    pub things: Vec<MapThing>,
    /// Kinds of things that the user made. Only on the first map, for all of them.
    #[serde(default)]
    pub own: Vec<MapOwnThing>,
}

/// How far apart things are, which decides how long a walk takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapDistance {
    Near,
    #[default]
    SomeWay,
    Far,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapLook {
    /// Seen from above.
    #[default]
    Drawn,
    /// With height, seen at a slant.
    Raised,
    /// The places and people on top of a picture. A floor without one is drawn.
    Painted,
}

/// How the parts of a map look.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct MapTheme {
    /// One of the app's, such as "countryside". Empty until one is chosen.
    #[ts(as = "String")]
    pub from: Private<String>,
    /// The user's own name for it, once they changed something.
    #[ts(as = "String")]
    pub name: Private<String>,
    pub colours: Vec<MapUsual>,
    pub forms: Vec<MapUsual>,
}

/// What the user wants for a part, in place of what the theme says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapUsual {
    /// As a [`MapGround`] or a [`MapThingKind`] is written, or something else that
    /// a theme has, such as "background".
    #[ts(as = "String")]
    pub part: Private<String>,
    #[ts(as = "String")]
    pub word: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapFloor {
    pub id: Uuid,
    #[serde(default)]
    #[ts(as = "String")]
    pub name: Private<String>,
    /// An encrypted picture that belongs to this record, for
    /// [`MapLook::Painted`]. It can show what the persona does not know.
    #[serde(default)]
    pub picture: Option<Uuid>,
}

/// Something that joins floors, at the same spot on each.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapStairs {
    pub id: Uuid,
    pub kind: MapStairsKind,
    pub at: MapPoint,
    /// At least two.
    pub floors: Vec<Uuid>,
    /// As in [`MapShape::belongs`].
    #[serde(default)]
    pub belongs: Option<MapPlace>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapStairsKind {
    Stairs,
    Lift,
    Ladder,
}

/// A place on the map. In JSON it is one text: `piece:` and the id, or `loose:`
/// and the name.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(try_from = "String", into = "String")]
#[ts(export, type = "`piece:${string}` | `loose:${string}`")]
pub enum MapPlace {
    Piece(Uuid),
    /// One that so far only the story names. Make it with [`loose`](Self::loose).
    Loose(Private<String>),
}

impl MapPlace {
    /// Upper and lower case and extra spaces make no difference.
    pub fn loose(name: &str) -> Self {
        let words: Vec<&str> = name.split_whitespace().collect();
        Self::Loose(words.join(" ").to_lowercase().into())
    }

    fn check(&self) -> Checked {
        match self {
            Self::Loose(name) if !is_line(name.expose(), 1, MAP_LIMITS.name as usize) => {
                Err(StoryProblem::Hidden { part: PART })
            }
            Self::Loose(name) if Self::loose(name.expose()) != *self => RANGE,
            _ => Ok(()),
        }
    }
}

impl From<MapPlace> for String {
    fn from(place: MapPlace) -> Self {
        match place {
            MapPlace::Piece(id) => format!("piece:{id}"),
            MapPlace::Loose(name) => format!("loose:{}", name.expose()),
        }
    }
}

/// The text names no place. Does not quote it.
#[derive(Debug)]
pub struct NoPlace;

impl fmt::Display for NoPlace {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("not a place")
    }
}

impl TryFrom<String> for MapPlace {
    type Error = NoPlace;

    fn try_from(text: String) -> Result<Self, NoPlace> {
        if let Some(name) = text.strip_prefix("loose:") {
            return Ok(Self::Loose(name.to_owned().into()));
        }
        let id = text.strip_prefix("piece:").ok_or(NoPlace)?;
        Uuid::try_parse(id).map(Self::Piece).map_err(|_| NoPlace)
    }
}

/// How far right and how far down, each from 0 to 4095. `[x, y]` in JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MapPoint(pub u16, pub u16);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapSpot {
    pub place: MapPlace,
    pub at: MapPoint,
    #[serde(default)]
    pub floor: Uuid,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapWithin {
    pub place: MapPlace,
    /// The outer one, which may lie in another itself.
    pub inside: MapPlace,
}

/// A way between two places on the same floor. It shows only while both of them
/// do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapWay {
    pub from: MapPlace,
    pub to: MapPlace,
    /// Where it turns, on the way from the first to the second.
    #[serde(default)]
    pub bends: Vec<MapPoint>,
    /// The user took it away, so it does not come back from the story either.
    #[serde(default)]
    pub gone: bool,
}

/// A piece of ground.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapShape {
    pub id: Uuid,
    pub ground: MapGround,
    /// The corners, in order.
    pub points: Vec<MapPoint>,
    /// It runs along its points in place of filling what they enclose, like a
    /// river.
    #[serde(default)]
    pub line: bool,
    /// How many steps it is raised, or sunk if it is below 0.
    #[serde(default)]
    pub height: i8,
    /// The user's own word for it. Empty if there is none.
    #[serde(default)]
    #[ts(as = "String")]
    pub name: Private<String>,
    /// Empty means the usual one, here and for the next two.
    #[serde(default)]
    #[ts(as = "String")]
    pub form: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub colour: Private<String>,
    /// For this area and what stands on it.
    #[serde(default)]
    #[ts(as = "String")]
    pub theme: Private<String>,
    #[serde(default)]
    pub floor: Uuid,
    /// It shows only while this place does. None means always.
    #[serde(default)]
    pub belongs: Option<MapPlace>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapGround {
    Ground,
    Paved,
    Water,
    /// Such as a wood, or kelp under water.
    Growth,
    /// Such as a field.
    Open,
    /// Such as a hill.
    Rise,
    /// Seen from outside, with a roof.
    Building,
    Wall,
    /// Seen from inside, with walls around it.
    Room,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapThing {
    pub id: Uuid,
    pub thing: MapThingKind,
    /// Such as "cactus". Empty means the usual one, here and for the colour.
    #[serde(default)]
    #[ts(as = "String")]
    pub form: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub colour: Private<String>,
    pub at: MapPoint,
    #[serde(default)]
    pub floor: Uuid,
    /// As in [`MapShape::belongs`].
    #[serde(default)]
    pub belongs: Option<MapPlace>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapThingKind {
    /// Whoever leaves this map goes to one of these, or to the edge if there is
    /// none.
    WayOut,
    /// Between two rooms.
    Door,
    TallPlant,
    LowPlant,
    Rock,
    Light,
    Seat,
    Vehicle,
    Container,
    Sign,
    Landmark,
    Dwelling,
    Machine,
    /// Such as a bridge.
    Crossing,
    Fire,
    Other,
    /// One of [`StoryMap::own`] of the first map. If that is gone, a plain mark.
    Own(Uuid),
}

/// A kind of thing that the user made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapOwnThing {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub form: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub colour: Private<String>,
    /// In place of the form. An encrypted picture that belongs to this record.
    #[serde(default)]
    pub picture: Option<Uuid>,
}

type Checked = Result<(), StoryProblem>;
const PART: StoryPart = StoryPart::Map;
const RANGE: Checked = Err(StoryProblem::OutOfRange { part: PART });

impl MapPoint {
    fn check(self) -> Checked {
        let mut both = [self.0, self.1].into_iter();
        both.try_for_each(|one| within(PART, one.into(), 0, MAP_LIMITS.far))
    }
}

fn points(points: &[MapPoint]) -> Checked {
    count(PART, points.len(), MAP_LIMITS.points)?;
    points.iter().try_for_each(|point| point.check())
}

/// Any but the name of a loose place may be empty.
fn name(name: &Private<String>) -> Checked {
    if is_line(name.expose(), 0, MAP_LIMITS.name as usize) {
        Ok(())
    } else {
        Err(StoryProblem::Hidden { part: PART })
    }
}

/// One that the app may look up in a table. It comes back in a drawing, so nothing
/// else fits. A colour may also be a number, such as "#8a5cd1".
fn words<'a>(words: impl IntoIterator<Item = &'a Private<String>>) -> Checked {
    let fits = |word: &&Private<String>| {
        let word = word.expose();
        let letter = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || "#_- ".contains(c);
        word.len() <= MAP_LIMITS.word as usize && word.chars().all(letter)
    };
    if words.into_iter().all(|word| fits(&word)) {
        Ok(())
    } else {
        Err(StoryProblem::Hidden { part: PART })
    }
}

impl MapTheme {
    fn check(&self) -> Checked {
        name(&self.name)?;
        words([&self.from])?;
        for changed in [&self.colours, &self.forms] {
            count(PART, changed.len(), MAP_LIMITS.changes)?;
            unique(PART, changed.iter().map(|one| one.part.expose()))?;
            words(changed.iter().flat_map(|one| [&one.part, &one.word]))?;
        }
        Ok(())
    }
}

fn belongs(place: &Option<MapPlace>) -> Checked {
    place.iter().try_for_each(MapPlace::check)
}

impl MapSettings {
    /// For the roleplay that holds it, before saving.
    pub fn check(&self) -> Checked {
        let people = STORY_LIMITS.cast + ROLEPLAY_LIMITS.personas;
        count(PART, self.homes.len(), people)?;
        unique(PART, self.homes.iter().map(|home| home.who))?;
        self.homes.iter().try_for_each(|home| home.place.check())
    }
}

impl MapShape {
    fn check(&self) -> Checked {
        points(&self.points)?;
        name(&self.name)?;
        words([&self.form, &self.colour, &self.theme])?;
        belongs(&self.belongs)?;
        // Less than this draws nothing, so nobody could take it away.
        let least = if self.line { 2 } else { 3 };
        let heights = -(MAP_LIMITS.sunk as i32)..=MAP_LIMITS.raised as i32;
        if self.points.len() < least || !heights.contains(&self.height.into()) {
            return RANGE;
        }
        Ok(())
    }
}

impl StoryMap {
    pub fn new(id: Uuid, name: Private<String>) -> Self {
        Self {
            id,
            name,
            inside: None,
            distance: MapDistance::default(),
            look: MapLook::default(),
            theme: MapTheme::default(),
            floors: Vec::new(),
            stairs: Vec::new(),
            spots: Vec::new(),
            within: Vec::new(),
            left_off: Vec::new(),
            ways: Vec::new(),
            shapes: Vec::new(),
            things: Vec::new(),
            own: Vec::new(),
        }
    }

    /// The floor on which something is that names this one.
    pub fn floor(&self, id: Uuid) -> Uuid {
        match self.floors.first() {
            Some(first) if self.floors.iter().all(|floor| floor.id != id) => first.id,
            Some(_) => id,
            None => Uuid::nil(),
        }
    }

    /// The floors on which there is something that belongs to a known place. The
    /// others must not even be named, because a cellar can be a secret.
    pub fn floors_with(&self, known: impl Fn(&MapPlace) -> bool) -> HashSet<Uuid> {
        let spots = self
            .spots
            .iter()
            .map(|spot| (Some(&spot.place), spot.floor));
        let shapes = self
            .shapes
            .iter()
            .map(|one| (one.belongs.as_ref(), one.floor));
        let things = self
            .things
            .iter()
            .map(|one| (one.belongs.as_ref(), one.floor));
        let all = spots.chain(shapes).chain(things);
        all.filter(|(place, _)| place.is_some_and(&known))
            .map(|(_, floor)| self.floor(floor))
            .collect()
    }

    /// What belongs to the places that `known` says yes to, for a copy that must
    /// not give away the others. Ground that belongs to no place comes along if its
    /// floor does. The pictures stay behind, because nobody can say what they show,
    /// and so do the names of what the user made: add those of [`own`](Self::own)
    /// that the copies still use. The name goes if it lies in a place that is not
    /// known.
    #[must_use]
    pub fn only(&self, known: impl Fn(&MapPlace) -> bool) -> Self {
        let shows = |belongs: &Option<MapPlace>| belongs.as_ref().is_none_or(&known);
        let floors = self.floors_with(&known);
        let here = |floor| self.floors.is_empty() || floors.contains(&self.floor(floor));
        let placed = shows(&self.inside);
        Self {
            name: if placed {
                self.name.clone()
            } else {
                Private::default()
            },
            inside: self.inside.clone().filter(&known),
            distance: self.distance,
            look: match self.look {
                MapLook::Painted => MapLook::default(),
                look => look,
            },
            theme: MapTheme {
                name: Private::default(),
                ..self.theme.clone()
            },
            floors: self
                .floors
                .iter()
                .filter(|floor| here(floor.id))
                .map(|floor| MapFloor {
                    picture: None,
                    ..floor.clone()
                })
                .collect(),
            stairs: self
                .stairs
                .iter()
                .filter(|stairs| shows(&stairs.belongs))
                .map(|stairs| MapStairs {
                    floors: kept(&stairs.floors, |floor| floors.contains(floor)),
                    ..stairs.clone()
                })
                .filter(|stairs| stairs.floors.len() > 1)
                .collect(),
            spots: kept(&self.spots, |spot| known(&spot.place)),
            within: kept(&self.within, |one| known(&one.place) && known(&one.inside)),
            ways: kept(&self.ways, |way| known(&way.from) && known(&way.to)),
            shapes: kept(&self.shapes, |one| shows(&one.belongs) && here(one.floor)),
            things: kept(&self.things, |one| shows(&one.belongs) && here(one.floor)),
            ..Self::new(self.id, Private::default())
        }
    }

    /// Call before saving.
    pub fn check(&self) -> Checked {
        let limits = MAP_LIMITS;
        name(&self.name)?;
        belongs(&self.inside)?;
        self.theme.check()?;

        count(PART, self.floors.len(), limits.floors)?;
        unique(PART, self.floors.iter().map(|floor| floor.id))?;
        self.floors.iter().try_for_each(|floor| name(&floor.name))?;
        count(PART, self.stairs.len(), limits.stairs)?;
        unique(PART, self.stairs.iter().map(|stairs| stairs.id))?;
        for stairs in &self.stairs {
            stairs.at.check()?;
            belongs(&stairs.belongs)?;
            count(PART, stairs.floors.len(), limits.floors)?;
            unique(PART, stairs.floors.iter())?;
            if stairs.floors.len() < 2 {
                return RANGE;
            }
        }

        count(PART, self.spots.len(), limits.places)?;
        unique(PART, self.spots.iter().map(|spot| &spot.place))?;
        for spot in &self.spots {
            spot.place.check()?;
            spot.at.check()?;
        }
        count(PART, self.within.len(), limits.within)?;
        unique(PART, self.within.iter().map(|one| &one.place))?;
        for one in &self.within {
            one.place.check()?;
            one.inside.check()?;
        }
        count(PART, self.left_off.len(), limits.within)?;
        unique(PART, self.left_off.iter())?;
        self.left_off.iter().try_for_each(MapPlace::check)?;

        count(PART, self.ways.len(), limits.ways)?;
        let ends = |way: &MapWay| {
            let mut ends = [String::from(way.from.clone()), way.to.clone().into()];
            ends.sort_unstable();
            ends
        };
        unique(PART, self.ways.iter().map(ends))?;
        for way in &self.ways {
            way.from.check()?;
            way.to.check()?;
            points(&way.bends)?;
            if way.from == way.to {
                return RANGE;
            }
        }

        count(PART, self.shapes.len(), limits.shapes)?;
        unique(PART, self.shapes.iter().map(|shape| shape.id))?;
        self.shapes.iter().try_for_each(MapShape::check)?;
        count(PART, self.things.len(), limits.things)?;
        unique(PART, self.things.iter().map(|thing| thing.id))?;
        for thing in &self.things {
            thing.at.check()?;
            words([&thing.form, &thing.colour])?;
            belongs(&thing.belongs)?;
        }
        count(PART, self.own.len(), limits.own)?;
        unique(PART, self.own.iter().map(|own| own.id))?;
        for own in &self.own {
            name(&own.name)?;
            words([&own.form, &own.colour])?;
        }
        fits(self)
    }
}

fn kept<T: Clone>(all: &[T], keep: impl Fn(&T) -> bool) -> Vec<T> {
    all.iter().filter(|one| keep(one)).cloned().collect()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    const INN: &str = "piece:00000000-0000-0000-0000-000000000001";
    const CAVE: &str = "loose:marker cave";

    fn id(number: u128) -> Uuid {
        Uuid::from_u128(number)
    }

    fn map(mut value: Value) -> Result<StoryMap, serde_json::Error> {
        value["id"] = json!(id(0));
        value["name"] = json!("MARKER map");
        serde_json::from_value(value)
    }

    fn full() -> StoryMap {
        map(json!({
            "inside": CAVE, "distance": "near", "look": "painted",
            "theme": { "from": "desert", "name": "MARKER dunes", "colours": [{ "part": "water", "word": "#00ffee" }],
                "forms": [{ "part": "tall_plant", "word": "dead tree" }] },
            "floors": [
                { "id": id(9), "name": "MARKER cellar", "picture": id(1) },
                { "id": id(0), "name": "Hall", "picture": id(2) },
                { "id": id(8), "name": "Roof", "picture": null },
            ],
            "stairs": [
                { "id": id(1), "kind": "ladder", "at": [1, 1], "floors": [id(9), id(0)], "belongs": null },
                { "id": id(2), "kind": "lift", "at": [1, 1], "floors": [id(9), id(0), id(8)] },
                { "id": id(3), "kind": "stairs", "at": [1, 1], "floors": [id(0), id(8)], "belongs": CAVE },
            ],
            "spots": [
                { "place": INN, "at": [0, 4095], "floor": id(0) },
                { "place": CAVE, "at": [5, 6], "floor": id(9) },
            ],
            "within": [{ "place": "loose:marker nook", "inside": INN }],
            "left_off": ["loose:marker field"],
            "ways": [{ "from": INN, "to": CAVE, "bends": [[1, 2]], "gone": false }],
            "shapes": [
                { "id": id(1), "ground": "water", "points": [[0, 0], [9, 9]], "line": true, "height": -4 },
                { "id": id(2), "ground": "rise", "points": [[0, 0], [9, 9], [0, 9]], "height": 8,
                  "name": "MARKER hill", "form": "dune", "colour": "gold", "theme": "snow", "belongs": CAVE },
                { "id": id(3), "ground": "room", "points": [[0, 0], [9, 9], [0, 9]], "floor": id(9) },
            ],
            "things": [
                { "id": id(1), "thing": { "own": id(7) }, "at": [3, 4], "floor": id(8), "belongs": INN },
                { "id": id(2), "thing": "way_out", "at": [3, 4], "belongs": CAVE },
            ],
            "own": [{ "id": id(7), "name": "MARKER altar", "form": "disc", "colour": "red", "picture": id(3) }],
        }))
        .unwrap()
    }

    #[test]
    fn the_json_is_as_agreed_and_shows_nothing_in_debug() {
        let map = full();
        map.check().unwrap();
        let json = serde_json::to_value(&map).unwrap();
        let spot = json!({ "place": INN, "at": [0, 4095], "floor": id(0) });
        assert_eq!(json["spots"][0], spot);
        assert_eq!(serde_json::from_value::<StoryMap>(json).unwrap(), map);
        assert!(!format!("{map:?}").to_lowercase().contains("marker"));
    }

    #[test]
    fn what_is_left_out_has_a_usual_value() {
        let settings: MapSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(settings, MapSettings::default());
        assert!(settings.on && !settings.everyone);
        settings.check().unwrap();
        let least = map(json!({})).unwrap();
        least.check().unwrap();
        assert_eq!(least, StoryMap::new(least.id, least.name.clone()));
        assert!(serde_json::from_value::<StoryMap>(json!({ "id": id(0) })).is_err());
    }

    #[test]
    fn the_first_map_is_the_same_everywhere_and_no_other_storys() {
        let story = Uuid::parse_str("11111111-1111-4111-8111-111111111111").unwrap();
        let first = first_map(story);
        assert_eq!(first.to_string(), "7c706111-1111-4111-8111-111111111110");
        assert_eq!(first.get_version_num(), 4);
        assert_eq!(first_map(first), story);
    }

    #[test]
    fn a_name_is_the_same_place_however_it_is_written() {
        let place = MapPlace::loose("  The Old\tMill ");
        assert_eq!(String::from(place), "loose:the old mill");
        for text in ["mill", "piece:MARKER", "loose", ""] {
            let refused = MapPlace::try_from(text.to_owned()).unwrap_err();
            assert_eq!(refused.to_string(), "not a place");
        }
    }

    #[test]
    fn a_floor_that_is_gone_is_the_first_one() {
        let map = full();
        assert_eq!(
            [id(8), id(77)].map(|floor| map.floor(floor)),
            [id(8), id(9)]
        );
        let one = StoryMap::new(id(0), Private::default());
        assert_eq!(one.floor(id(77)), id(0));
    }

    #[test]
    fn nothing_of_a_place_left_out_stays() {
        let inn = MapPlace::try_from(INN.to_owned()).unwrap();
        let copy = full().only(|place| *place == inn);
        copy.check().unwrap();
        // The cellar is gone, with the ladder and the room in it.
        let floors: Vec<_> = copy.floors.iter().map(|floor| floor.id).collect();
        assert_eq!(floors, [id(0), id(8)]);
        assert!(copy.floors.iter().all(|floor| floor.picture.is_none()));
        assert_eq!(copy.stairs.len(), 1);
        assert_eq!(copy.stairs[0].floors, [id(0), id(8)]);
        assert_eq!(
            (copy.spots.len(), copy.shapes.len(), copy.things.len()),
            (1, 1, 1)
        );
        assert_eq!(
            (copy.ways.len(), copy.within.len(), &copy.inside),
            (0, 0, &None)
        );
        assert_eq!(copy.look, MapLook::Drawn);
        assert!(copy.theme.name.expose().is_empty() && copy.own.is_empty());
        let json = serde_json::to_string(&copy).unwrap();
        assert!(!json.to_lowercase().contains("marker"));
        assert!(!json.contains(&id(9).to_string()));

        let all = full().only(|_| true);
        assert_eq!((&all.name, all.floors.len()), (&full().name, 3));
        // A map with one floor keeps what is on it.
        let mut flat = full();
        flat.floors.clear();
        assert_eq!(flat.only(|place| *place == inn).shapes.len(), 2);
    }

    #[test]
    fn what_does_not_fit_is_refused() {
        let part = PART;
        let too_many = |most| StoryProblem::TooMany { part, most };
        let range = StoryProblem::OutOfRange { part };
        let hidden = StoryProblem::Hidden { part };
        let twice = StoryProblem::Repeated { part };
        let way = |from: &str, to: &str| json!({ "from": from, "to": to });
        let spot = |place: &str, x: u16| json!({ "spots": [{ "place": place, "at": [x, 0] }] });
        let nook = json!({ "place": CAVE, "inside": INN });
        let shape = |points: usize, height: i32| {
            let points = vec![[1, 1]; points];
            json!({ "shapes": [{ "id": id(1), "ground": "growth", "points": points, "height": height }] })
        };
        let tree = |n| json!({ "id": id(n), "thing": "tall_plant", "at": [1, 1] });
        let red = json!({ "part": "rock", "word": "red" });
        let stairs = |floors: Value| json!({ "stairs": [{ "id": id(1), "kind": "lift", "at": [1, 1], "floors": floors }] });
        for (value, problem) in [
            (spot(INN, 4096), range),
            (spot("loose:The Inn", 1), range),
            (spot("loose:", 1), hidden),
            (json!({ "inside": "loose:a\u{200b}b" }), hidden),
            (json!({ "left_off": [CAVE, CAVE] }), twice),
            (json!({ "within": [nook, nook] }), twice),
            (json!({ "ways": [way(INN, INN)] }), range),
            (json!({ "ways": [way(INN, CAVE), way(CAVE, INN)] }), twice),
            (shape(2, 0), range),
            (shape(3, 9), range),
            (shape(3, -5), range),
            (shape(41, 0), too_many(40)),
            (stairs(json!([id(1)])), range),
            (stairs(json!([id(1), id(1)])), twice),
            (
                json!({ "floors": [{ "id": id(1) }, { "id": id(1) }] }),
                twice,
            ),
            (
                json!({ "floors": [{ "id": id(1), "name": "a\nb" }] }),
                hidden,
            ),
            (json!({ "own": [{ "id": id(1), "name": "a\nb" }] }), hidden),
            (json!({ "things": [tree(1), tree(1)] }), twice),
            (json!({ "theme": { "from": "a\"b" } }), hidden),
            (
                json!({ "theme": { "forms": [{ "part": "rock", "word": "Rock" }] } }),
                hidden,
            ),
            (json!({ "theme": { "colours": [red, red] } }), twice),
            (
                json!({ "own": [{ "id": id(1), "name": "", "colour": "red;" }] }),
                hidden,
            ),
            (
                json!({ "things": (0..801).map(tree).collect::<Vec<_>>() }),
                too_many(800),
            ),
        ] {
            assert_eq!(map(value).unwrap().check(), Err(problem));
        }
        let home = || MapHome {
            who: id(0),
            place: MapPlace::loose("inn"),
        };
        let settings = MapSettings {
            homes: vec![home(), home()],
            ..MapSettings::default()
        };
        assert_eq!(settings.check(), Err(twice));
        let unknown = map(spot("MARKER", 1)).unwrap_err();
        assert!(!unknown.to_string().contains("MARKER"));
    }

    #[test]
    fn a_map_with_everything_that_the_limits_allow_fits_in_a_record() {
        let far = MapPoint(4095, 4095);
        let place = |n: usize| MapPlace::loose(&format!("place {n:0>24}"));
        let mut map = full();
        map.spots = (0..300)
            .map(|n| MapSpot {
                place: place(n),
                at: far,
                floor: id(9),
            })
            .collect();
        map.shapes = (0..800)
            .map(|n| MapShape {
                id: id(n),
                points: vec![far; 40],
                belongs: Some(place(0)),
                ..map.shapes[1].clone()
            })
            .collect();
        map.things = (0..800)
            .map(|n| MapThing {
                id: id(n),
                ..map.things[0].clone()
            })
            .collect();
        map.check().unwrap();
        // Only with very long names everywhere is it too much.
        let long = MapPlace::loose(&"\u{4e2d}".repeat(120));
        for shape in &mut map.shapes {
            shape.belongs = Some(long.clone());
        }
        let most = ROLEPLAY_LIMITS.record_bytes;
        assert_eq!(map.check(), Err(StoryProblem::TooBig { most }));
    }
}
