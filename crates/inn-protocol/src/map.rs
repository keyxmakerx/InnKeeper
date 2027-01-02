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

mod public;

use std::collections::HashSet;
use std::fmt;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::roleplay::fits;
use crate::story::{count, unique, within};
use crate::text::is_line;
use crate::{Private, ROLEPLAY_LIMITS, STORY_LIMITS, StoryPart, StoryProblem};

pub use public::*;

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
    /// Shapes with a [`MapMask`], among the others.
    pub masks: u32,
    /// How many cells a mask may have along one side of the map.
    pub cells: u32,
    /// Patches of things laid with a brush, how many things are in one of them,
    /// and in all of them.
    pub sown: u32,
    pub laid: u32,
    pub laid_in_all: u32,
    /// Kinds of things that a brush can hold.
    pub mix: u32,
    /// Brushes that the user kept, in one story.
    pub brushes: u32,
    /// How wide a line can be.
    pub wide: u32,
    /// Kinds of things that the user made, in one story.
    pub own: u32,
    /// Solids that one of those is built from.
    pub solids: u32,
    pub markers: u32,
    /// What the user wrote to a marker, in Unicode characters.
    pub note: u32,
    /// Corners of a piece of ground or of an outline, or bends of a way.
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
    /// The largest number in a [`MapSolid`]. 100 is as wide as a usual thing.
    pub solid: u32,
    /// The size of a thing, in hundredths of the usual one.
    pub smallest: u32,
    pub largest: u32,
    /// How much is worked out for one drawing of all maps together. A stored map is
    /// small, but this can be a thousand times as much, and the map can come from
    /// somebody else. First the walls that two rooms share, where a door comes by
    /// itself.
    pub shared_walls: u32,
    /// Around everything painted. What is too much is drawn as its box.
    pub corners: u32,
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
    masks: 200,
    cells: 128,
    sown: 200,
    laid: 500,
    laid_in_all: 3_000,
    mix: 6,
    brushes: 20,
    wide: 1_000,
    own: 60,
    solids: 24,
    markers: 200,
    note: 1_000,
    points: 40,
    far: 4095,
    sunk: 4,
    raised: 8,
    name: 120,
    word: 40,
    changes: 60,
    solid: 400,
    smallest: 25,
    largest: 400,
    shared_walls: 800,
    corners: 100_000,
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

/// Tells the id of a floor that InnKeeper adds by itself from the id of its map.
const NEW_FLOOR: u128 = 0x666c_6f6f_0000_0000_0000_0000_0000_0000;

/// One map. A record of the kind `map` below its roleplay.
///
/// Two devices can each make something that does not go together. That is never an
/// error: the engine takes a place that is on two maps to be on the one with the
/// lower id, a map that lies in itself to lie in nothing, and what is on a floor
/// that is gone to be on another one that shows.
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
    /// Laid with a brush, so there are many and none matters by itself.
    #[serde(default)]
    pub sown: Vec<MapSown>,
    /// No AI is told of these.
    #[serde(default)]
    pub markers: Vec<MapMarker>,
    /// Kinds of things that the user made. Only on the first map, for all of them.
    #[serde(default)]
    pub own: Vec<MapOwnThing>,
    /// Kept by the user to use again. Only on the first map too.
    #[serde(default)]
    pub brushes: Vec<MapBrush>,
    /// Only on the first map too, for the places of all of them.
    #[serde(default)]
    pub called: Vec<MapCalled>,
    /// Places without a piece that the user thought of and no message named then.
    /// Everything else on a map comes from the story, and goes when the story takes it
    /// back. Only on the first map too.
    #[serde(default)]
    pub thought_of: Vec<MapPlace>,
    /// Those of them that an AI named and the user only kept. Its names can come out of
    /// the story, so they are not published like the user's own.
    #[serde(default)]
    pub suggested: Vec<MapPlace>,
    /// Places that are only a name and that the user wants to stay so: nobody asks for a
    /// description of them. Only on the first map too, for the user alone, and no AI is
    /// told. Left out when empty, so that an older version opens the map.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<MapPlace>>", optional)]
    pub plain_left: Vec<MapPlace>,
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

    pub fn check(&self) -> Checked {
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

/// What a place without a piece is called, in the user's own upper and lower case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapCalled {
    pub place: MapPlace,
    #[ts(as = "String")]
    pub name: Private<String>,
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
    /// None if it only colours what lies below it.
    #[serde(default)]
    pub ground: Option<MapGround>,
    /// The corners, in order. Empty if it has a mask.
    #[serde(default)]
    pub points: Vec<MapPoint>,
    /// What was painted with a finger, in place of corners.
    #[serde(default)]
    pub mask: Option<MapMask>,
    /// It runs along its points in place of filling what they enclose, like a
    /// river.
    #[serde(default)]
    pub line: bool,
    /// Of a line, in the numbers of a [`MapPoint`]. 0 means the usual width.
    #[serde(default)]
    pub width: u16,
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

/// Which cells of a grid over the whole map are covered. Only the box around them
/// is stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapMask {
    /// How many cells the grid has along each side.
    pub grid: u16,
    pub left: u16,
    pub top: u16,
    pub wide: u16,
    pub high: u16,
    /// Row by row, six cells to a letter, in the letters of base64.
    #[ts(as = "String")]
    pub cells: Private<String>,
}

const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn six(letter: u8) -> Option<u8> {
    match letter {
        b'A'..=b'Z' => Some(letter - b'A'),
        b'a'..=b'z' => Some(letter - b'a' + 26),
        b'0'..=b'9' => Some(letter - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

impl MapMask {
    /// None if no cell is covered.
    pub fn of(grid: u16, covers: impl Fn(u16, u16) -> bool) -> Option<Self> {
        let all = (0..grid).flat_map(|y| (0..grid).map(move |x| (x, y)));
        let covered = all.filter(|(x, y)| covers(*x, *y));
        let (left, top, right, bottom) = covered.fold(None, |sides, (x, y)| {
            let (left, top, right, bottom) = sides.unwrap_or((x, y, x, y));
            Some((left.min(x), top.min(y), right.max(x), bottom.max(y)))
        })?;
        let (wide, high) = (right - left + 1, bottom - top + 1);
        let mut sixes = vec![0u8; (usize::from(wide) * usize::from(high)).div_ceil(6)];
        let cells = (top..=bottom).flat_map(|y| (left..=right).map(move |x| (x, y)));
        for (at, _) in cells.enumerate().filter(|(_, (x, y))| covers(*x, *y)) {
            sixes[at / 6] |= 1 << (at % 6);
        }
        let letters = sixes.into_iter().map(|six| LETTERS[usize::from(six)]);
        Some(Self {
            grid,
            left,
            top,
            wide,
            high,
            cells: letters.map(char::from).collect::<String>().into(),
        })
    }

    /// Whether this cell of the grid is covered.
    pub fn covers(&self, x: u16, y: u16) -> bool {
        let (Some(x), Some(y)) = (x.checked_sub(self.left), y.checked_sub(self.top)) else {
            return false;
        };
        if x >= self.wide || y >= self.high {
            return false;
        }
        let at = usize::from(y) * usize::from(self.wide) + usize::from(x);
        let letter = self.cells.expose().as_bytes().get(at / 6).copied();
        letter
            .and_then(six)
            .is_some_and(|six| six >> (at % 6) & 1 == 1)
    }

    fn check(&self) -> Checked {
        within(PART, self.grid.into(), 1, MAP_LIMITS.cells)?;
        let grid = u32::from(self.grid);
        within(PART, self.wide.into(), 1, grid)?;
        within(PART, self.high.into(), 1, grid)?;
        within(PART, self.left.into(), 0, grid - u32::from(self.wide))?;
        within(PART, self.top.into(), 0, grid - u32::from(self.high))?;
        let cells = self.cells.expose().as_bytes();
        let letters = (usize::from(self.wide) * usize::from(self.high)).div_ceil(6);
        // One that covers nothing could not be seen or taken away.
        let some = cells.iter().any(|letter| *letter != LETTERS[0]);
        if cells.len() != letters || !some || cells.iter().any(|letter| six(*letter).is_none()) {
            return RANGE;
        }
        Ok(())
    }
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
    /// How wide and how tall, in hundredths of the usual size.
    #[serde(default = "usual_size")]
    pub size: u16,
    #[serde(default = "usual_size")]
    pub tall: u16,
    /// In degrees, to the right as seen from above.
    #[serde(default)]
    pub turn: u16,
    #[serde(default)]
    pub floor: Uuid,
    /// As in [`MapShape::belongs`].
    #[serde(default)]
    pub belongs: Option<MapPlace>,
}

fn usual_size() -> u16 {
    100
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

/// Things that one or more strokes of a brush laid down. The engine leaves out of
/// the drawing what lies under something that is shown. It is stored all the same,
/// because a gap would give away what the persona does not know.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapSown {
    pub id: Uuid,
    pub mix: Vec<MapMix>,
    pub laid: Vec<MapLaid>,
    #[serde(default)]
    pub floor: Uuid,
    /// As in [`MapShape::belongs`].
    #[serde(default)]
    pub belongs: Option<MapPlace>,
}

/// One kind of thing that a brush lays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapMix {
    pub thing: MapThingKind,
    /// As in [`MapThing`], like the colour.
    #[serde(default)]
    #[ts(as = "String")]
    pub form: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub colour: Private<String>,
    /// More of these than of the others.
    #[serde(default)]
    pub many: bool,
}

/// `[x, y, which of the mix, size, turn]` in JSON. Size and turn as in [`MapThing`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MapLaid(pub u16, pub u16, pub u8, pub u16, pub u16);

impl MapLaid {
    pub fn at(self) -> MapPoint {
        MapPoint(self.0, self.1)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapBrush {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    pub mix: Vec<MapMix>,
}

/// A kind of thing that the user made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapOwnThing {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    pub made: MapMade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum MapMade {
    /// One of the app's, changed.
    Form {
        #[ts(as = "String")]
        form: Private<String>,
        /// By role, such as "roof".
        colours: Vec<MapUsual>,
        /// As in [`MapThing`].
        size: u16,
        tall: u16,
    },
    /// Put together. The app's own things are lists of the same solids.
    Solids(Vec<MapSolid>),
    /// Drawn with a finger, on a sheet as large as a map.
    Outline {
        points: Vec<MapPoint>,
        #[ts(as = "String")]
        colour: Private<String>,
        /// It stands, like a sign. Otherwise it lies on the ground.
        upright: bool,
        /// As in [`MapSolid`].
        thick: u16,
    },
    /// An encrypted picture that belongs to the first map's record. It stands.
    Picture(Uuid),
}

/// A part of a thing. Its numbers are hundredths of the width of a usual thing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapSolid {
    pub solid: MapSolidKind,
    /// The middle of its underside, before it is turned: how far right of the
    /// thing's middle, how far up, and how far to the front.
    pub at: [i16; 3],
    /// How wide, how tall and how deep.
    pub size: [u16; 3],
    /// In degrees around the three axes, in the order of `at`.
    #[serde(default)]
    pub turn: [i16; 3],
    /// A role that the theme has a colour for, such as "wall" or "leaf", or a
    /// colour of its own such as "#8a5cd1".
    #[serde(default)]
    #[ts(as = "String")]
    pub colour: Private<String>,
    /// Enough to know the thing by, so that the plain look draws it too.
    #[serde(default)]
    pub main: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MapSolidKind {
    Block,
    Cylinder,
    Cone,
    Dome,
    /// Flat and round.
    Disc,
    /// With two slopes. Its ridge runs from left to right.
    Roof,
    Ball,
}

/// A pin that the user put on the map for themselves. It keeps its size.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MapMarker {
    pub id: Uuid,
    /// Such as "danger". One that the app does not know is drawn as a plain pin.
    #[ts(as = "String")]
    pub sign: Private<String>,
    /// One of [`StoryMap::own`] of the first map, in place of the sign.
    #[serde(default)]
    pub own: Option<Uuid>,
    #[serde(default)]
    #[ts(as = "String")]
    pub colour: Private<String>,
    #[serde(default)]
    #[ts(as = "String")]
    pub note: Private<String>,
    pub at: MapPoint,
    #[serde(default)]
    pub floor: Uuid,
    /// As in [`MapShape::belongs`].
    #[serde(default)]
    pub belongs: Option<MapPlace>,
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
        [&self.colours, &self.forms]
            .into_iter()
            .try_for_each(|changed| usual(changed))
    }
}

fn usual(changed: &[MapUsual]) -> Checked {
    count(PART, changed.len(), MAP_LIMITS.changes)?;
    unique(PART, changed.iter().map(|one| one.part.expose()))?;
    words(changed.iter().flat_map(|one| [&one.part, &one.word]))
}

fn mix(mix: &[MapMix]) -> Checked {
    count(PART, mix.len(), MAP_LIMITS.mix)?;
    words(mix.iter().flat_map(|one| [&one.form, &one.colour]))?;
    if mix.is_empty() { RANGE } else { Ok(()) }
}

fn size(sizes: [u16; 2]) -> Checked {
    let [least, most] = [MAP_LIMITS.smallest, MAP_LIMITS.largest];
    let mut sizes = sizes.into_iter();
    sizes.try_for_each(|one| within(PART, one.into(), least, most))
}

impl MapMade {
    fn check(&self) -> Checked {
        let most = MAP_LIMITS.solid;
        match self {
            Self::Form {
                form,
                colours,
                size: wide,
                tall,
            } => {
                words([form])?;
                usual(colours)?;
                size([*wide, *tall])
            }
            Self::Solids(solids) => {
                count(PART, solids.len(), MAP_LIMITS.solids)?;
                words(solids.iter().map(|one| &one.colour))?;
                let far = |number: &i16| u32::from(number.unsigned_abs());
                for one in solids {
                    let mut far = one.at.iter().map(far);
                    far.try_for_each(|number| within(PART, number, 0, most))?;
                    let mut size = one.size.iter();
                    size.try_for_each(|number| within(PART, (*number).into(), 1, most))?;
                    let mut turn = one.turn.iter().map(|turn| turn.unsigned_abs());
                    turn.try_for_each(|turn| within(PART, turn.into(), 0, 359))?;
                }
                // Otherwise there would be nothing to see or to tap on.
                if solids.is_empty() { RANGE } else { Ok(()) }
            }
            Self::Outline {
                points: corners,
                colour,
                thick,
                ..
            } => {
                points(corners)?;
                words([colour])?;
                within(PART, (*thick).into(), 0, most)?;
                if corners.len() < 3 { RANGE } else { Ok(()) }
            }
            Self::Picture(_) => Ok(()),
        }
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
        self.mask.iter().try_for_each(MapMask::check)?;
        within(PART, self.width.into(), 0, MAP_LIMITS.wide)?;
        name(&self.name)?;
        words([&self.form, &self.colour, &self.theme])?;
        belongs(&self.belongs)?;
        // Less than this draws nothing, so nobody could take it away.
        let least = if self.line { 2 } else { 3 };
        let built = matches!(
            self.ground,
            Some(MapGround::Building | MapGround::Wall | MapGround::Room)
        );
        let drawn = match self.mask {
            Some(_) => self.points.is_empty() && !self.line && !built,
            None => self.points.len() >= least,
        };
        let shows = self.ground.is_some() || !self.colour.expose().is_empty();
        let heights = -(MAP_LIMITS.sunk as i32)..=MAP_LIMITS.raised as i32;
        if !drawn || !shows || !heights.contains(&self.height.into()) {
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
            markers: Vec::new(),
            sown: Vec::new(),
            own: Vec::new(),
            brushes: Vec::new(),
            called: Vec::new(),
            thought_of: Vec::new(),
            suggested: Vec::new(),
            plain_left: Vec::new(),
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
        let all = self.on_floors().into_iter();
        all.filter(|(place, _)| place.is_some_and(&known))
            .map(|(_, floor)| self.floor(floor))
            .collect()
    }

    /// Everything that lies on one floor: the place that it belongs to, and the floor
    /// that it names.
    fn on_floors(&self) -> Vec<(Option<&MapPlace>, Uuid)> {
        let spots = self.spots.iter();
        let mut all: Vec<_> = spots.map(|one| (Some(&one.place), one.floor)).collect();
        all.extend(
            self.shapes
                .iter()
                .map(|one| (one.belongs.as_ref(), one.floor)),
        );
        all.extend(
            self.things
                .iter()
                .map(|one| (one.belongs.as_ref(), one.floor)),
        );
        all.extend(
            self.sown
                .iter()
                .map(|one| (one.belongs.as_ref(), one.floor)),
        );
        all.extend(
            self.markers
                .iter()
                .map(|one| (one.belongs.as_ref(), one.floor)),
        );
        all
    }

    /// The floors of which nothing may be told: something hidden is on them, and
    /// nothing known stands there by its own floor.
    pub fn secret_floors(&self, hidden: impl Fn(&MapPlace) -> bool) -> HashSet<Uuid> {
        let known = self.on_floors().into_iter();
        let known = known.filter(|(place, _)| place.is_some_and(|place| !hidden(place)));
        let known: HashSet<Uuid> = known.map(|(_, floor)| floor).collect();
        let secret = self.floors_with(&hidden).into_iter();
        secret.filter(|floor| !known.contains(floor)).collect()
    }

    /// The floor for whatever names none that is there: the one that the map began
    /// with, or else the lowest, among those that show. On a hidden one it would
    /// bring that up. None if they are all hidden.
    pub fn landing(&self, hidden: impl Fn(&MapPlace) -> bool) -> Option<Uuid> {
        let secret = self.secret_floors(hidden);
        let floors = self.floors.iter().map(|floor| floor.id);
        let open: Vec<Uuid> = floors.filter(|floor| !secret.contains(floor)).collect();
        let began = open.iter().find(|floor| floor.is_nil());
        began.or(open.first()).copied()
    }

    /// The same map with room for what shows. Two devices can take a floor off and put
    /// something on it: that goes to a floor that shows. If every floor is a secret, an
    /// empty one is added, because no floor at all would tell of them. None if nothing
    /// has to change.
    pub fn opened(&self, hidden: impl Fn(&MapPlace) -> bool) -> Option<Self> {
        if self.floors.len() < 2 {
            return None;
        }
        let there: HashSet<Uuid> = self.floors.iter().map(|floor| floor.id).collect();
        let is_lost = |place: Option<&MapPlace>, floor: Uuid| {
            !there.contains(&floor) && !place.is_some_and(&hidden)
        };
        let mut settled = self.clone();
        let landing = match self.landing(&hidden) {
            Some(landing) => {
                let mut all = self.on_floors().into_iter();
                if !all.any(|(place, floor)| is_lost(place, floor)) {
                    return None;
                }
                landing
            }
            None => {
                // The same one with every drawing, until a change stores it.
                let id = (1..).map(|number| self.id.as_u128() ^ NEW_FLOOR ^ number);
                let mut id = id.map(Uuid::from_u128);
                let id = id.find(|id| !there.contains(id)).unwrap_or_default();
                settled.floors.push(MapFloor {
                    id,
                    ..MapFloor::default()
                });
                id
            }
        };
        let settle = |place: Option<&MapPlace>, floor: &mut Uuid| {
            if is_lost(place, *floor) {
                *floor = landing;
            }
        };
        let spots = settled.spots.iter_mut();
        spots.for_each(|one| settle(Some(&one.place), &mut one.floor));
        let shapes = settled.shapes.iter_mut();
        shapes.for_each(|one| settle(one.belongs.as_ref(), &mut one.floor));
        let things = settled.things.iter_mut();
        things.for_each(|one| settle(one.belongs.as_ref(), &mut one.floor));
        let sown = settled.sown.iter_mut();
        sown.for_each(|one| settle(one.belongs.as_ref(), &mut one.floor));
        let markers = settled.markers.iter_mut();
        markers.for_each(|one| settle(one.belongs.as_ref(), &mut one.floor));
        Some(settled)
    }

    /// What belongs to the places that `known` says yes to, for a copy that must
    /// not give away the others. `been` says whether whoever gets it was on this map,
    /// because only then do they see ground that belongs to no place.
    ///
    /// The pictures stay behind, because nobody can say what they show, and so do the
    /// markers, which the user put there for themselves, and the names of what they
    /// made: add those of [`own`](Self::own) that the copies still use. The name goes
    /// if it lies in a place that is not known.
    ///
    /// **All ids stay the same.** The first map's gives away the story's, so whoever
    /// makes the copy gives everything in it a new one, as they do with messages.
    #[must_use]
    pub fn only(&self, been: bool, known: impl Fn(&MapPlace) -> bool) -> Self {
        if let Some(settled) = self.opened(|place| !known(place)) {
            return settled.only(been, known);
        }
        let shows = |belongs: &Option<MapPlace>| belongs.as_ref().map_or(been, &known);
        let floors = self.floors_with(&known);
        let secret = self.secret_floors(|place| !known(place));
        let here = |floor| self.floors.is_empty() || floors.contains(&self.floor(floor));
        let placed = self.inside.as_ref().is_none_or(&known);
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
                    id: floor.id,
                    // It is only here because everything has to be on some floor.
                    name: if secret.contains(&floor.id) {
                        Private::default()
                    } else {
                        floor.name.clone()
                    },
                    picture: None,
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
            sown: kept(&self.sown, |one| shows(&one.belongs) && here(one.floor)),
            left_off: kept(&self.left_off, &known),
            called: kept(&self.called, |one| known(&one.place)),
            thought_of: kept(&self.thought_of, &known),
            suggested: kept(&self.suggested, &known),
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
        let masks = self.shapes.iter().filter(|shape| shape.mask.is_some());
        count(PART, masks.count(), limits.masks)?;
        count(PART, self.things.len(), limits.things)?;
        unique(PART, self.things.iter().map(|thing| thing.id))?;
        for thing in &self.things {
            thing.at.check()?;
            words([&thing.form, &thing.colour])?;
            size([thing.size, thing.tall])?;
            within(PART, thing.turn.into(), 0, 359)?;
            belongs(&thing.belongs)?;
        }
        count(PART, self.sown.len(), limits.sown)?;
        unique(PART, self.sown.iter().map(|sown| sown.id))?;
        let laid = self.sown.iter().map(|sown| sown.laid.len()).sum();
        count(PART, laid, limits.laid_in_all)?;
        for sown in &self.sown {
            belongs(&sown.belongs)?;
            mix(&sown.mix)?;
            count(PART, sown.laid.len(), limits.laid)?;
            if sown.laid.is_empty() {
                return RANGE;
            }
            for one in &sown.laid {
                one.at().check()?;
                size([one.3, 100])?;
                within(PART, one.4.into(), 0, 359)?;
                if usize::from(one.2) >= sown.mix.len() {
                    return RANGE;
                }
            }
        }
        count(PART, self.markers.len(), limits.markers)?;
        unique(PART, self.markers.iter().map(|marker| marker.id))?;
        for marker in &self.markers {
            marker.at.check()?;
            words([&marker.sign, &marker.colour])?;
            if marker.note.expose().chars().count() > limits.note as usize {
                let most = limits.note;
                return Err(StoryProblem::TooLong { part: PART, most });
            }
            belongs(&marker.belongs)?;
        }
        count(PART, self.own.len(), limits.own)?;
        unique(PART, self.own.iter().map(|own| own.id))?;
        for own in &self.own {
            name(&own.name)?;
            own.made.check()?;
        }
        count(PART, self.brushes.len(), limits.brushes)?;
        unique(PART, self.brushes.iter().map(|brush| brush.id))?;
        for brush in &self.brushes {
            name(&brush.name)?;
            mix(&brush.mix)?;
        }
        count(PART, self.called.len(), limits.within)?;
        unique(PART, self.called.iter().map(|one| &one.place))?;
        for one in &self.called {
            // Nothing but the upper and lower case may differ.
            one.place.check()?;
            name(&one.name)?;
            if MapPlace::loose(one.name.expose()) != one.place {
                return RANGE;
            }
        }
        count(PART, self.thought_of.len(), limits.within)?;
        unique(PART, self.thought_of.iter())?;
        for one in &self.thought_of {
            one.check()?;
            if matches!(one, MapPlace::Piece(_)) {
                return RANGE;
            }
        }
        count(PART, self.suggested.len(), limits.within)?;
        unique(PART, self.suggested.iter())?;
        if !self
            .suggested
            .iter()
            .all(|one| self.thought_of.contains(one))
        {
            return RANGE;
        }
        count(PART, self.plain_left.len(), limits.within)?;
        unique(PART, self.plain_left.iter())?;
        for one in &self.plain_left {
            one.check()?;
            // A piece says so itself.
            if matches!(one, MapPlace::Piece(_)) {
                return RANGE;
            }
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
    const CAVE: &str = "loose:hushed cave";

    fn id(number: u128) -> Uuid {
        Uuid::from_u128(number)
    }

    fn map(mut value: Value) -> Result<StoryMap, serde_json::Error> {
        value["id"] = json!(id(0));
        value["name"] = json!("HUSHED map");
        serde_json::from_value(value)
    }

    fn full() -> StoryMap {
        map(json!({
            "inside": CAVE, "distance": "near", "look": "painted",
            "theme": { "from": "desert", "name": "HUSHED dunes", "colours": [{ "part": "water", "word": "#00ffee" }],
                "forms": [{ "part": "tall_plant", "word": "dead tree" }] },
            "floors": [
                { "id": id(9), "name": "HUSHED cellar", "picture": id(1) },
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
            "within": [{ "place": "loose:hushed nook", "inside": INN }],
            "left_off": ["loose:hushed field"],
            "thought_of": ["loose:hushed field"],
            "suggested": ["loose:hushed field"],
            "plain_left": ["loose:hushed field"],
            "ways": [{ "from": INN, "to": CAVE, "bends": [[1, 2]], "gone": false }],
            "shapes": [
                { "id": id(1), "ground": "water", "points": [[0, 0], [9, 9]], "line": true, "height": -4 },
                { "id": id(2), "ground": "rise", "points": [[0, 0], [9, 9], [0, 9]], "height": 8,
                  "name": "HUSHED hill", "form": "dune", "colour": "gold", "theme": "snow", "belongs": CAVE },
                { "id": id(3), "ground": "room", "points": [[0, 0], [9, 9], [0, 9]], "floor": id(9) },
            ],
            "things": [
                { "id": id(1), "thing": { "own": id(7) }, "at": [3, 4], "floor": id(8), "belongs": INN },
                { "id": id(2), "thing": "way_out", "at": [3, 4], "belongs": CAVE },
            ],
            "sown": [
                { "id": id(1), "mix": [{ "thing": "rock", "form": "pebble" }, { "thing": { "own": id(7) }, "many": true }],
                  "laid": [[1, 2, 1, 90, 359], [3, 4, 0, 110, 0]], "belongs": INN },
                { "id": id(2), "mix": [{ "thing": "rock", "form": "hushed" }], "laid": [[1, 2, 0, 100, 0]], "belongs": CAVE },
            ],
            "brushes": [{ "id": id(1), "name": "HUSHED mix", "mix": [{ "thing": "rock" }] }],
            "markers": [
                { "id": id(1), "sign": "danger", "colour": "red", "note": "HUSHED: here?", "at": [3, 4], "belongs": INN },
                { "id": id(2), "sign": "", "own": id(7), "at": [3, 4] },
            ],
            "own": [
                { "id": id(4), "name": "HUSHED lamp", "made": { "form": { "form": "street lamp",
                    "colours": [{ "part": "metal", "word": "red" }], "size": 50, "tall": 400 } } },
                { "id": id(5), "name": "HUSHED flag", "made": { "outline": { "points": [[0, 0], [9, 9], [0, 9]],
                    "colour": "red", "upright": true, "thick": 5 } } },
                { "id": id(6), "name": "HUSHED face", "made": { "picture": id(3) } },
                { "id": id(7), "name": "HUSHED altar", "made": { "solids": [
                    { "solid": "disc", "at": [0, -400, 0], "size": [1, 400, 9], "turn": [0, -359, 0], "colour": "wall", "main": true },
                ] } },
            ],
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
        assert!(!format!("{map:?}").to_lowercase().contains("hushed"));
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
        for text in ["mill", "piece:HUSHED", "loose", ""] {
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
    fn a_copy_puts_what_lost_its_floor_on_one_that_is_known() {
        let inn = MapPlace::try_from(INN.to_owned()).unwrap();
        let mut map = full();
        for spot in map.spots.iter_mut().filter(|spot| spot.place == inn) {
            spot.floor = id(77);
        }
        let copy = map.only(true, |place| *place == inn);
        copy.check().unwrap();
        assert_eq!(copy.spots[0].floor, id(0));
        assert!(copy.floors.iter().all(|floor| floor.id != id(9)));

        // With only secret ones left, it gets one of its own.
        let secret = full();
        map.spots.iter_mut().for_each(|spot| {
            if spot.place != inn {
                spot.floor = id(9);
            }
        });
        map.floors.truncate(1);
        map.floors.push(MapFloor {
            id: id(66),
            ..secret.floors[0].clone()
        });
        map.shapes.truncate(1);
        map.shapes[0].floor = id(66);
        map.shapes[0].belongs = Some(MapPlace::loose("cellar"));
        (map.things, map.sown, map.markers, map.stairs) = Default::default();
        let copy = map.only(true, |place| *place == inn);
        copy.check().unwrap();
        assert_eq!((copy.floors.len(), copy.spots.len()), (1, 1));
        assert_eq!(copy.floors[0].id, copy.spots[0].floor);
        assert_eq!(copy.floors[0].name.expose(), "");
    }

    #[test]
    fn nothing_of_a_place_left_out_stays() {
        let inn = MapPlace::try_from(INN.to_owned()).unwrap();
        let copy = full().only(true, |place| *place == inn);
        copy.check().unwrap();
        // The cellar is gone, with the ladder and the room in it.
        let floors: Vec<_> = copy.floors.iter().map(|floor| floor.id).collect();
        assert_eq!(floors, [id(0), id(8)]);
        assert!(copy.floors.iter().all(|floor| floor.picture.is_none()));
        assert_eq!(copy.stairs.len(), 1);
        assert_eq!(copy.stairs[0].floors, [id(0), id(8)]);
        assert_eq!(
            (
                copy.spots.len(),
                copy.shapes.len(),
                copy.things.len(),
                copy.sown.len()
            ),
            (1, 1, 1, 1)
        );
        assert_eq!(
            (copy.ways.len(), copy.within.len(), &copy.inside),
            (0, 0, &None)
        );
        assert_eq!(copy.look, MapLook::Drawn);
        assert!(copy.theme.name.expose().is_empty() && copy.own.is_empty());
        assert!(copy.markers.is_empty() && copy.brushes.is_empty());
        let json = serde_json::to_string(&copy).unwrap();
        assert!(!json.to_lowercase().contains("hushed"));
        assert!(!json.contains(&id(9).to_string()));

        let all = full().only(true, |_| true);
        assert_eq!((&all.name, all.floors.len()), (&full().name, 3));
        // A map with one floor keeps what is on it.
        let mut flat = full();
        flat.floors.clear();
        assert_eq!(flat.only(true, |place| *place == inn).shapes.len(), 2);
        // Whoever only heard of the inn does not see the river beside it.
        let heard = flat.only(false, |place| *place == inn);
        assert_eq!((heard.shapes.len(), heard.things.len()), (0, 1));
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
        let mask = |grid: u16, left: u16, cells: &str| {
            let mask = json!({ "grid": grid, "left": left, "top": 0, "wide": 2, "high": 4, "cells": cells });
            json!({ "shapes": [{ "id": id(1), "ground": "water", "mask": mask }] })
        };
        let sown = |which: u8, size: u16, n: usize| {
            let laid = vec![json!([1, 1, which, size, 0]); n];
            json!({ "id": id(which.into()), "mix": [{ "thing": "rock" }], "laid": laid })
        };
        let own = |name: &str, made: Value| json!({ "own": [{ "id": id(1), "name": name, "made": made }] });
        let solids = |n: usize, wide: u16| {
            let one = json!({ "solid": "block", "at": [0, 0, 0], "size": [wide, 1, 1] });
            json!({ "solids": vec![one; n] })
        };
        for (value, problem) in [
            (spot(INN, 4096), range),
            (spot("loose:The Inn", 1), range),
            (spot("loose:", 1), hidden),
            (json!({ "inside": "loose:a\u{200b}b" }), hidden),
            (json!({ "left_off": [CAVE, CAVE] }), twice),
            (json!({ "thought_of": ["loose:a", "loose:a"] }), twice),
            (json!({ "thought_of": [format!("piece:{}", id(1))] }), range),
            (json!({ "suggested": ["loose:a"] }), range),
            (json!({ "plain_left": [INN] }), range),
            (json!({ "plain_left": ["loose:a", "loose:a"] }), twice),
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
            (mask(129, 0, "AB"), range),
            (mask(4, 3, "AB"), range),
            (mask(4, 0, "AA"), range),
            (mask(4, 0, "A"), range),
            (mask(4, 0, "A\""), range),
            (
                json!({ "shapes": [{ "id": id(1), "points": [[1, 1], [1, 2], [2, 2]] }] }),
                range,
            ),
            (
                json!({ "shapes": [{ "id": id(1), "ground": "water" }] }),
                range,
            ),
            (json!({ "sown": [sown(1, 100, 1)] }), range),
            (json!({ "sown": [sown(0, 401, 1)] }), range),
            (json!({ "sown": [sown(0, 100, 0)] }), range),
            (json!({ "sown": [sown(0, 100, 501)] }), too_many(500)),
            (json!({ "sown": vec![sown(0, 100, 1); 2] }), twice),
            (
                json!({ "brushes": [{ "id": id(1), "name": "", "mix": [] }] }),
                range,
            ),
            (own("a\nb", solids(1, 1)), hidden),
            (own("", solids(0, 1)), range),
            (own("", solids(25, 1)), too_many(24)),
            (own("", solids(1, 0)), range),
            (own("", solids(1, 401)), range),
            (
                own(
                    "",
                    json!({ "outline": { "points": [[1, 1]], "colour": "", "upright": false, "thick": 0 } }),
                ),
                range,
            ),
            (
                own(
                    "",
                    json!({ "form": { "form": "red;", "colours": [], "size": 100, "tall": 100 } }),
                ),
                hidden,
            ),
            (
                own(
                    "",
                    json!({ "form": { "form": "", "colours": [], "size": 100, "tall": 24 } }),
                ),
                range,
            ),
            (
                json!({ "things": [{ "id": id(1), "thing": "rock", "at": [1, 1], "turn": 360 }] }),
                range,
            ),
            (
                json!({ "markers": [{ "id": id(1), "sign": "", "at": [1, 1], "note": "a".repeat(1_001) }] }),
                StoryProblem::TooLong { part, most: 1_000 },
            ),
            (json!({ "things": [tree(1), tree(1)] }), twice),
            (json!({ "theme": { "from": "a\"b" } }), hidden),
            (
                json!({ "theme": { "forms": [{ "part": "rock", "word": "Rock" }] } }),
                hidden,
            ),
            (json!({ "theme": { "colours": [red, red] } }), twice),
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
        let unknown = map(spot("HUSHED", 1)).unwrap_err();
        assert!(!unknown.to_string().contains("HUSHED"));
    }

    #[test]
    fn a_mask_keeps_what_was_painted() {
        let drop = |x: u16, y: u16| (x + 2 * y).is_multiple_of(5) && (3..20).contains(&x) && y > 7;
        let mask = MapMask::of(128, drop).unwrap();
        mask.check().unwrap();
        assert_eq!((mask.left, mask.top, mask.wide, mask.high), (3, 8, 17, 120));
        for y in 0..130 {
            for x in 0..130 {
                assert_eq!(mask.covers(x, y), x < 128 && y < 128 && drop(x, y));
            }
        }
        assert!(MapMask::of(128, |_, _| false).is_none());
        let all = MapMask::of(128, |_, _| true).unwrap();
        all.check().unwrap();
        assert!(all.cells.expose().len() < 3_000);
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
