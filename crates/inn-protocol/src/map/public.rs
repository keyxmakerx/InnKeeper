//! The maps in a published item. Like [`PublicStory`](crate::PublicStory), this is
//! a list of what may be published, not of what is left out.
//!
//! Everything goes by its position in a list. A private id would be more than that
//! says, because the id of a story's first map gives away the story's.

use std::collections::HashSet;

use super::*;
use crate::story::Meter;

/// Never here: who is where and walks where, who lives where, the story's seed, the
/// user's markers and brushes, the picture under a floor, and what they took off a map.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicMaps {
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    /// Counted from 0 among the pictures published with the item, like all of them.
    pub picture: Option<u16>,
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    /// Each of them is on one of the maps.
    pub places: Vec<PublicMapPlace>,
    /// The first is what the item is about. Each of the others lies in a place on
    /// one before it.
    pub maps: Vec<PublicMap>,
    /// The kinds of things the user made that are on the maps, and no others.
    pub own: Vec<PublicOwnThing>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum PublicMapPlace {
    /// Only its name.
    Named(#[ts(as = "String")] Private<String>),
    /// The number of a piece in one of the item's lorebooks. Every place that is a spoiler
    /// is one, because a name alone could not say so.
    Piece(u16),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicMap {
    #[ts(as = "String")]
    pub name: Private<String>,
    /// Counted from 0 among the places of the item, here and wherever a place is
    /// named.
    pub inside: Option<u16>,
    pub distance: MapDistance,
    pub look: MapLook,
    pub theme: MapTheme,
    /// At least one, from the lowest to the highest.
    pub floors: Vec<PublicFloor>,
    pub stairs: Vec<PublicStairs>,
    /// Written out for every place, because the story's seed stays private.
    pub spots: Vec<PublicSpot>,
    /// The outer place is on this map, by its spot or further up in this list.
    pub within: Vec<PublicWithin>,
    pub ways: Vec<PublicWay>,
    pub shapes: Vec<PublicShape>,
    pub things: Vec<PublicThing>,
    pub sown: Vec<PublicSown>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicFloor {
    #[ts(as = "String")]
    pub name: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicStairs {
    pub kind: MapStairsKind,
    pub at: MapPoint,
    /// Counted from 0 among the floors of this map, here and below.
    pub floors: Vec<u16>,
    pub belongs: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicSpot {
    pub place: u16,
    pub at: MapPoint,
    pub floor: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicWithin {
    pub place: u16,
    pub inside: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicWay {
    pub from: u16,
    pub to: u16,
    pub bends: Vec<MapPoint>,
}

/// See [`MapShape`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicShape {
    pub ground: Option<MapGround>,
    pub points: Vec<MapPoint>,
    pub mask: Option<MapMask>,
    pub line: bool,
    pub width: u16,
    pub height: i8,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub form: Private<String>,
    #[ts(as = "String")]
    pub colour: Private<String>,
    #[ts(as = "String")]
    pub theme: Private<String>,
    pub floor: u16,
    pub belongs: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum PublicThingKind {
    /// Any of the app's, so never [`MapThingKind::Own`].
    App(MapThingKind),
    /// Counted from 0 among the user's own in the item.
    Own(u16),
}

/// See [`MapThing`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicThing {
    pub thing: PublicThingKind,
    #[ts(as = "String")]
    pub form: Private<String>,
    #[ts(as = "String")]
    pub colour: Private<String>,
    pub at: MapPoint,
    pub size: u16,
    pub tall: u16,
    pub turn: u16,
    pub floor: u16,
    pub belongs: Option<u16>,
}

/// See [`MapSown`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicSown {
    pub mix: Vec<PublicMix>,
    pub laid: Vec<MapLaid>,
    pub floor: u16,
    pub belongs: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicMix {
    pub thing: PublicThingKind,
    #[ts(as = "String")]
    pub form: Private<String>,
    #[ts(as = "String")]
    pub colour: Private<String>,
    pub many: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicOwnThing {
    #[ts(as = "String")]
    pub name: Private<String>,
    pub made: PublicMade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum PublicMade {
    /// Never [`MapMade::Picture`].
    Drawn(MapMade),
    Picture(u16),
}

/// The ids for a copy of published maps.
pub struct MapIds<'a> {
    /// For each place of the item, in their order.
    pub places: Vec<MapPlace>,
    /// The id for the picture with this number, of one of the user's own things.
    pub picture: &'a mut dyn FnMut(u16) -> Uuid,
    pub new: &'a mut dyn FnMut() -> Uuid,
}

const MISSING: Checked = Err(StoryProblem::Missing { part: PART });
const UNUSED: Checked = Err(StoryProblem::Unused { part: PART });

fn at<T: Clone>(all: &[T], number: u16) -> Result<T, StoryProblem> {
    let one = all.get(usize::from(number)).cloned();
    one.ok_or(StoryProblem::Missing { part: PART })
}

impl PublicMaps {
    /// The same as stored maps, and the user's own kinds of things, which belong on
    /// the first map of the story that they go to. The first of these maps lies in
    /// nothing. An error if something names what is not there.
    pub fn stored(
        &self,
        ids: &mut MapIds,
    ) -> Result<(Vec<StoryMap>, Vec<MapOwnThing>), StoryProblem> {
        let place = |number: u16| at(&ids.places, number);
        let some = |number: Option<u16>| number.map(place).transpose();
        let mut own = Vec::new();
        for PublicOwnThing { name, made } in &self.own {
            own.push(MapOwnThing {
                id: (ids.new)(),
                name: name.clone(),
                made: match made {
                    PublicMade::Drawn(MapMade::Picture(_)) => {
                        return Err(StoryProblem::OutOfRange { part: PART });
                    }
                    PublicMade::Drawn(made) => made.clone(),
                    PublicMade::Picture(number) => MapMade::Picture((ids.picture)(*number)),
                },
            });
        }
        let kind = |thing: PublicThingKind| match thing {
            PublicThingKind::App(MapThingKind::Own(_)) => {
                Err(StoryProblem::OutOfRange { part: PART })
            }
            PublicThingKind::App(thing) => Ok(thing),
            PublicThingKind::Own(number) => at(&own, number).map(|own| MapThingKind::Own(own.id)),
        };
        let mut maps = Vec::new();
        for map in &self.maps {
            let PublicMap {
                name,
                inside,
                distance,
                look,
                theme,
                floors,
                stairs,
                spots,
                within,
                ways,
                shapes,
                things,
                sown,
            } = map;
            let mut stored = StoryMap::new((ids.new)(), name.clone());
            stored.inside = some(*inside)?;
            stored.distance = *distance;
            stored.look = *look;
            stored.theme = theme.clone();
            for PublicFloor { name } in floors {
                stored.floors.push(MapFloor {
                    id: (ids.new)(),
                    name: name.clone(),
                    picture: None,
                });
            }
            let named: Vec<Uuid> = stored.floors.iter().map(|floor| floor.id).collect();
            let floor = |number: u16| at(&named, number);
            for one in stairs {
                let floors = one.floors.iter().map(|number| floor(*number));
                stored.stairs.push(MapStairs {
                    id: (ids.new)(),
                    kind: one.kind,
                    at: one.at,
                    floors: floors.collect::<Result<_, _>>()?,
                    belongs: some(one.belongs)?,
                });
            }
            for one in spots {
                stored.spots.push(MapSpot {
                    place: place(one.place)?,
                    at: one.at,
                    floor: floor(one.floor)?,
                });
            }
            for one in within {
                stored.within.push(MapWithin {
                    place: place(one.place)?,
                    inside: place(one.inside)?,
                });
            }
            for PublicWay { from, to, bends } in ways {
                stored.ways.push(MapWay {
                    from: place(*from)?,
                    to: place(*to)?,
                    bends: bends.clone(),
                    gone: false,
                });
            }
            for shape in shapes {
                let PublicShape {
                    ground,
                    points,
                    mask,
                    line,
                    width,
                    height,
                    name,
                    form,
                    colour,
                    theme,
                    floor: on,
                    belongs,
                } = shape;
                stored.shapes.push(MapShape {
                    id: (ids.new)(),
                    ground: *ground,
                    points: points.clone(),
                    mask: mask.clone(),
                    line: *line,
                    width: *width,
                    height: *height,
                    name: name.clone(),
                    form: form.clone(),
                    colour: colour.clone(),
                    theme: theme.clone(),
                    floor: floor(*on)?,
                    belongs: some(*belongs)?,
                });
            }
            for one in things {
                stored.things.push(MapThing {
                    id: (ids.new)(),
                    thing: kind(one.thing)?,
                    form: one.form.clone(),
                    colour: one.colour.clone(),
                    at: one.at,
                    size: one.size,
                    tall: one.tall,
                    turn: one.turn,
                    floor: floor(one.floor)?,
                    belongs: some(one.belongs)?,
                });
            }
            for one in sown {
                let mix = one.mix.iter().map(|mix| {
                    Ok(MapMix {
                        thing: kind(mix.thing)?,
                        form: mix.form.clone(),
                        colour: mix.colour.clone(),
                        many: mix.many,
                    })
                });
                stored.sown.push(MapSown {
                    id: (ids.new)(),
                    mix: mix.collect::<Result<_, _>>()?,
                    laid: one.laid.clone(),
                    floor: floor(one.floor)?,
                    belongs: some(one.belongs)?,
                });
            }
            maps.push(stored);
        }
        Ok((maps, own))
    }

    /// Every picture that the maps show, beside the item's own.
    pub(crate) fn pictures(&self) -> impl Iterator<Item = u16> {
        self.own.iter().filter_map(|own| match own.made {
            PublicMade::Picture(number) => Some(number),
            PublicMade::Drawn(_) => None,
        })
    }

    /// `pieces` are the numbers of the pieces in the item's lorebooks. If the item is
    /// about these maps, `all` of them have to be places here.
    pub(crate) fn check(&self, meter: &mut Meter, pieces: &[u16], all: bool) -> Checked {
        let limits = MAP_LIMITS;
        count(PART, self.maps.len(), limits.maps)?;
        count(PART, self.own.len(), limits.own)?;
        count(PART, self.places.len(), limits.within)?;
        let Some(first) = self.maps.first() else {
            return MISSING;
        };
        if first.inside.is_some() {
            return RANGE;
        }

        // Somebody reads these, so nothing may hide in them. A stored map takes only
        // clean lines, so another item could be neither shown nor taken.
        let line = |meter: &mut Meter, text| {
            meter.text(PART, text, limits.name)?;
            super::name(text)
        };
        for map in &self.maps {
            line(meter, &map.name)?;
            line(meter, &map.theme.name)?;
            map.floors
                .iter()
                .try_for_each(|floor| line(meter, &floor.name))?;
            map.shapes
                .iter()
                .try_for_each(|shape| line(meter, &shape.name))?;
        }
        self.own.iter().try_for_each(|own| line(meter, &own.name))?;

        let mut places = Vec::new();
        for place in &self.places {
            places.push(match place {
                PublicMapPlace::Named(name) => {
                    line(meter, name)?;
                    MapPlace::loose(name.expose())
                }
                PublicMapPlace::Piece(number) if pieces.contains(number) => {
                    MapPlace::Piece(Uuid::from_u128(u128::from(*number)))
                }
                PublicMapPlace::Piece(_) => return MISSING,
            });
        }
        unique(PART, places.iter())?;
        places.iter().try_for_each(MapPlace::check)?;
        let on_a_map = |number: &&u16| {
            let mut places = self.places.iter();
            places.any(|place| *place == PublicMapPlace::Piece(**number))
        };
        if all && !pieces.iter().all(|number| on_a_map(&number)) {
            return UNUSED;
        }

        self.placed()?;

        let mut last = 0;
        let mut new = || {
            last += 1;
            Uuid::from_u128(last)
        };
        let (stored, own) = self.stored(&mut MapIds {
            places,
            picture: &mut |_| Uuid::nil(),
            new: &mut new,
        })?;
        stored.iter().try_for_each(StoryMap::check)?;
        // As in a story, where the first map has them.
        StoryMap {
            own,
            ..StoryMap::new(Uuid::nil(), Private::default())
        }
        .check()?;
        self.own_are_used()?;
        fits(self)
    }

    /// Each place is on one map, and each map in a place on one before it.
    fn placed(&self) -> Checked {
        let mut there: HashSet<u16> = HashSet::new();
        let mut deep: Vec<u32> = Vec::new();
        let mut on: Vec<HashSet<u16>> = Vec::new();
        for (number, map) in self.maps.iter().enumerate() {
            if map.floors.is_empty() {
                return RANGE;
            }
            let depth = match map.inside {
                None if number == 0 => 1,
                None => return RANGE,
                Some(place) => match on.iter().position(|on| on.contains(&place)) {
                    Some(outer) => deep[outer] + 1,
                    None => return MISSING,
                },
            };
            within(PART, depth, 1, MAP_LIMITS.deep)?;
            deep.push(depth);
            let mut here: HashSet<u16> = HashSet::new();
            for spot in &map.spots {
                if !there.insert(spot.place) {
                    return Err(StoryProblem::Repeated { part: PART });
                }
                here.insert(spot.place);
            }
            for one in &map.within {
                if !here.contains(&one.inside) {
                    return MISSING;
                }
                if !there.insert(one.place) {
                    return Err(StoryProblem::Repeated { part: PART });
                }
                here.insert(one.place);
            }
            let mut ends = map.ways.iter().flat_map(|way| [way.from, way.to]);
            if !ends.all(|place| here.contains(&place)) {
                return MISSING;
            }
            on.push(here);
        }
        let inside = self.maps.iter().filter_map(|map| map.inside);
        unique(PART, inside)?;
        // Its name would go out unseen.
        if there.len() < self.places.len() {
            return UNUSED;
        }
        Ok(())
    }

    fn own_are_used(&self) -> Checked {
        let things = self.maps.iter().flat_map(|map| {
            let sown = map.sown.iter().flat_map(|sown| &sown.mix);
            let things = map.things.iter().map(|one| one.thing);
            things.chain(sown.map(|one| one.thing))
        });
        let used: HashSet<u16> = things
            .filter_map(|thing| match thing {
                PublicThingKind::Own(number) => Some(number),
                PublicThingKind::App(_) => None,
            })
            .collect();
        if used.len() < self.own.len() {
            UNUSED
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::{PublicBody, PublicStory};

    fn maps() -> Value {
        let theme = json!({ "from": "desert", "name": "", "colours": [], "forms": [] });
        let map = |inside: Value, spots: Value| {
            json!({ "name": "Saltmarsh", "inside": inside, "distance": "near", "look": "drawn", "theme": theme,
                "floors": [{ "name": "Hall" }], "stairs": [], "spots": spots, "within": [],
                "ways": [], "shapes": [], "things": [], "sown": [] })
        };
        let mut town = map(
            json!(null),
            json!([{ "place": 0, "at": [5, 6], "floor": 0 }, { "place": 1, "at": [7, 8], "floor": 0 }]),
        );
        town["ways"] = json!([{ "from": 0, "to": 1, "bends": [[1, 2]] }]);
        town["floors"] = json!([{ "name": "Hall" }, { "name": "Roof" }]);
        town["stairs"] = json!([{ "kind": "lift", "at": [1, 1], "floors": [0, 1], "belongs": 1 }]);
        town["shapes"] = json!([{ "ground": "water", "points": [[0, 0], [9, 9]], "mask": null, "line": true,
            "width": 0, "height": 0, "name": "Salt river", "form": "", "colour": "", "theme": "", "floor": 1, "belongs": null }]);
        town["things"] = json!([{ "thing": { "own": 0 }, "form": "", "colour": "", "at": [3, 4], "size": 100,
            "tall": 100, "turn": 0, "floor": 0, "belongs": 0 }]);
        town["sown"] = json!([{ "mix": [{ "thing": { "app": "rock" }, "form": "", "colour": "", "many": false }],
            "laid": [[1, 2, 0, 100, 0]], "floor": 0, "belongs": null }]);
        let inn = map(json!(0), json!([{ "place": 2, "at": [5, 6], "floor": 0 }]));
        json!({ "name": "Saltmarsh", "summary": "", "picture": null, "tags": [],
            "places": [{ "named": "The Inn" }, { "named": "Mill" }, { "named": "Cellar" }],
            "maps": [town, inn],
            "own": [{ "name": "Lamp", "made": { "drawn": { "form": { "form": "lamp", "colours": [], "size": 50, "tall": 100 } } } }] })
    }

    fn check(maps: &Value) -> Result<(), StoryProblem> {
        let maps: PublicMaps = serde_json::from_value(maps.clone()).unwrap();
        let story = PublicStory {
            body: PublicBody::Map(Box::new(maps)),
            kinds: Vec::new(),
            books: Vec::new(),
        };
        story.check(true, 0)
    }

    #[test]
    fn maps_can_be_published_and_say_nothing_in_debug() {
        check(&maps()).unwrap();
        let maps: PublicMaps = serde_json::from_value(maps()).unwrap();
        let debug = format!("{maps:?}");
        assert!(!debug.contains("Saltmarsh") && !debug.contains("Mill"));
    }

    #[test]
    fn a_scene_can_bring_its_map() {
        let mut scene = json!({ "name": "Marsh", "summary": "", "picture": null, "tags": [], "sections": [], "cast": [],
            "groups": [], "narrator": crate::Narrator::default(), "turns": crate::Turns::default(), "openings": [],
            "page": { "accent": "blue", "blocks": [] } });
        let story = |scene: &Value| {
            let story = json!({ "body": { "scene": scene }, "kinds": [], "books": [] });
            serde_json::from_value::<PublicStory>(story).unwrap()
        };
        // Without one, it reads and is written as it always was.
        let plain = story(&scene);
        assert!(plain.maps().is_none());
        assert_eq!(
            serde_json::to_value(&plain).unwrap()["body"]["scene"],
            scene
        );

        scene["map"] = maps();
        scene["map"]["name"] = json!("");
        story(&scene).check(true, 0).unwrap();
        let unused = StoryProblem::Unused { part: PART };
        let missing = StoryProblem::Missing { part: PART };
        for (path, value, problem) in [
            // The page shows those of the scene, so nobody would see these.
            ("/map/name", json!("Marsh"), unused),
            ("/map/summary", json!("Wet"), unused),
            ("/map/tags", json!(["wet"]), unused),
            ("/map/picture", json!(0), unused),
            // What a published map may not hold, this one may not either.
            ("/map/places/1", json!({ "piece": 4 }), missing),
        ] {
            let mut changed = scene.clone();
            *changed.pointer_mut(path).unwrap() = value;
            assert_eq!(story(&changed).check(true, 0), Err(problem), "{path}");
        }
        let share = json!({ "story": { "body": { "scene": scene }, "kinds": [], "books": [] },
            "explicit": false, "adults_in_messages": false, "pictures": [], "play": null });
        let share: crate::Share = serde_json::from_value(share).unwrap();
        // A link takes it along with its scene, and a check of the link looks at it, too.
        assert!(share.check().is_ok());
        let mut named = share;
        let PublicBody::Scene(scene) = &mut named.story.body else {
            panic!("a scene");
        };
        scene.map.as_mut().unwrap().name = "Marsh".to_owned().into();
        assert_eq!(named.check(), Err(unused));
    }

    #[test]
    fn a_map_alone_cannot_come_with_a_link() {
        let share = json!({ "story": { "body": { "map": maps() }, "kinds": [], "books": [] },
            "explicit": false, "adults_in_messages": false, "pictures": [], "play": null });
        let share: crate::Share = serde_json::from_value(share).unwrap();
        assert_eq!(share.check(), Err(StoryProblem::Unused { part: PART }));
    }

    #[test]
    fn nothing_goes_along_that_is_private_or_that_nobody_would_see() {
        let part = PART;
        let missing = StoryProblem::Missing { part };
        let range = StoryProblem::OutOfRange { part };
        let unused = StoryProblem::Unused { part };
        let twice = StoryProblem::Repeated { part };
        let hidden = StoryProblem::Hidden { part };
        let id = Uuid::from_u128(7);
        for (path, value, problem) in [
            (
                "/maps/0/things/0/thing",
                json!({ "app": { "own": id } }),
                range,
            ),
            (
                "/maps/0/sown/0/mix/0/thing",
                json!({ "app": { "own": id } }),
                range,
            ),
            ("/own/0/made", json!({ "drawn": { "picture": id } }), range),
            ("/maps/0/things/0/thing", json!({ "app": "rock" }), unused),
            ("/maps/0/things/0/thing", json!({ "own": 1 }), missing),
            ("/maps/0/things/0/belongs", json!(3), missing),
            ("/maps/0/things/0/floor", json!(2), missing),
            ("/maps/0/ways/0/to", json!(2), missing),
            ("/maps/0/inside", json!(1), range),
            ("/maps/1/inside", json!(null), range),
            ("/maps/1/inside", json!(2), missing),
            ("/maps/1/spots/0/place", json!(1), twice),
            ("/maps/1/spots", json!([]), unused),
            ("/maps/1/floors", json!([]), range),
            (
                "/maps/1/within",
                json!([{ "place": 0, "inside": 2 }]),
                twice,
            ),
            (
                "/maps/1/within",
                json!([{ "place": 2, "inside": 0 }]),
                missing,
            ),
            ("/places/1", json!({ "named": "the  inn" }), twice),
            ("/places/1", json!({ "piece": 4 }), missing),
            (
                "/places/1",
                json!({ "named": "a\u{200b}b" }),
                StoryProblem::Hidden { part },
            ),
            ("/places/1", json!({ "named": "Mill " }), hidden),
            ("/maps/0/name", json!(" Marsh"), hidden),
            ("/maps/0/floors/0/name", json!("Up\ndown"), hidden),
            (
                "/maps/0/shapes/0/name",
                json!("a\u{202e}b"),
                StoryProblem::Hidden { part },
            ),
            ("/maps", json!([]), missing),
        ] {
            let mut changed = maps();
            *changed.pointer_mut(path).unwrap() = value.clone();
            assert_eq!(check(&changed), Err(problem), "{path} {value}");
        }
        for (path, field) in [
            ("", "seed"),
            ("/maps/0", "markers"),
            ("/maps/0", "id"),
            ("/maps/0", "left_off"),
            ("/maps/0", "called"),
            ("/maps/0", "thought_of"),
            ("/maps/0", "plain_left"),
            ("/maps/0", "suggested"),
            ("/maps/0", "brushes"),
            // It stays with whoever has it.
            ("/maps/0/floors/0", "picture"),
            ("", "homes"),
        ] {
            let mut changed = maps();
            changed.pointer_mut(path).unwrap()[field] = json!(1);
            assert!(
                serde_json::from_value::<PublicMaps>(changed).is_err(),
                "{field}"
            );
        }
    }
}
