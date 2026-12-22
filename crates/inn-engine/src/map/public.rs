//! Between the maps of one's own story and those of others: what a published map
//! takes along, and how a copy gets into a story.
//!
//! A stored map holds places that the story named, places that nobody should know
//! yet, and an id that gives away the story's. So the user picks what goes, by
//! [`offer`], and [`publish_maps`] builds the readable copy from nothing but that.

use std::collections::{HashMap, HashSet};

use inn_protocol::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::ground::{Atlas, Ground, KnownPlace, draw_to_change};
use crate::private_debug;
use crate::story::{Numbers, PublishError, Selection, Subject, publish};

/// A story's maps, with everything that is on them.
#[derive(Clone, Copy)]
pub struct WholeMaps<'a> {
    pub story: Uuid,
    pub seed: u32,
    /// All that are stored below the story.
    pub maps: &'a [StoryMap],
    /// Every place there is, also those that the persona does not know, in the order
    /// in which the map's page gives them. Otherwise they would lie elsewhere.
    pub places: &'a [KnownPlace],
    /// Those that the story itself shows.
    pub ways: &'a [[MapPlace; 2]],
    /// Every piece in the story's lorebooks.
    pub pieces: &'a [Piece],
}

/// What can go along with one map. Nothing of it is published by itself.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapOffer {
    /// The map itself, then those that lie in its places.
    pub maps: Vec<OfferedMap>,
    pub places: Vec<OfferedPlace>,
    pub ways: Vec<OfferedWay>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OfferedMap {
    pub map: Uuid,
    pub name: String,
    pub inside: Option<MapPlace>,
    /// Those with a picture. It can show what is hidden.
    pub pictures: Vec<MapFloor>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OfferedPlace {
    pub place: MapPlace,
    pub map: Uuid,
    pub name: String,
    pub source: PlaceSource,
    /// There is something written about it that others may read.
    pub has_text: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum PlaceSource {
    /// The user wrote or placed it.
    Own,
    /// A piece that is a spoiler.
    Spoiler,
    /// Only the story named it, so its name comes out of messages.
    Story,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OfferedWay {
    pub between: [MapPlace; 2],
    /// Stored on the map. Otherwise only the story shows it, and it tells who went
    /// where.
    pub drawn: bool,
}

/// What the user picked. What is not named here stays, whatever refers to it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapPick {
    pub map: Uuid,
    /// Maps that lie in its places, to go along.
    pub inner: Vec<Uuid>,
    pub places: Vec<MapPlace>,
    /// Those of the places whose text goes along. The others go by name.
    pub texts: Vec<MapPlace>,
    pub ways: Vec<[MapPlace; 2]>,
    /// Pictures under a floor.
    pub pictures: Vec<Uuid>,
}

private_debug!(
    WholeMaps<'_>,
    MapOffer,
    OfferedMap,
    OfferedPlace,
    OfferedWay,
    MapPick
);

pub struct PublishedMaps {
    pub story: PublicStory,
    /// As in [`Published`](crate::story::Published).
    pub pictures: Vec<Uuid>,
    /// Sections of the picked texts that stay behind because no AI may read them.
    pub left_out: Vec<Uuid>,
}

private_debug!(PublishedMaps);

const TOO_MANY: PublishError = PublishError::TooMany;

impl<'a> WholeMaps<'a> {
    fn draw(&self) -> Atlas {
        draw_to_change(self.story, self.seed, self.maps, self.places, self.ways)
    }

    fn piece(&self, place: &MapPlace) -> Option<&'a Piece> {
        let MapPlace::Piece(id) = place else {
            return None;
        };
        self.pieces.iter().find(|piece| piece.id == *id)
    }

    fn name(&self, place: &MapPlace) -> String {
        let called = || {
            let mut called = self.maps.iter().flat_map(|map| &map.called);
            called.find(|one| one.place == *place)
        };
        match place {
            MapPlace::Piece(_) => {
                let piece = self.piece(place);
                piece.map_or_else(String::new, |piece| piece.name.expose().clone())
            }
            MapPlace::Loose(name) => called().map_or(name, |one| &one.name).expose().clone(),
        }
    }

    fn stored(&self, id: Uuid) -> StoryMap {
        let stored = self.maps.iter().find(|map| map.id == id).cloned();
        stored.unwrap_or_else(|| StoryMap::new(id, Private::default()))
    }
}

fn on(ground: &Ground) -> impl Iterator<Item = &MapPlace> {
    let spots = ground.spots.iter().map(|spot| &spot.place);
    spots.chain(ground.within.iter().map(|one| &one.place))
}

/// The map and all that lie in places on it, the outer ones first.
fn inwards(atlas: &Atlas, map: Uuid) -> Vec<&Ground> {
    let mut found: Vec<&Ground> = atlas.maps.iter().filter(|one| one.map == map).collect();
    let mut at = 0;
    while let Some(outer) = found.get(at) {
        let places: HashSet<&MapPlace> = on(outer).collect();
        let lies = |one: &&Ground| {
            let inside = one.inside.as_ref();
            inside.is_some_and(|place| places.contains(place))
                && found.iter().all(|known| known.map != one.map)
        };
        let inner: Vec<&Ground> = atlas.maps.iter().filter(lies).collect();
        found.extend(inner);
        at += 1;
    }
    found
}

fn ends(from: &MapPlace, to: &MapPlace) -> [String; 2] {
    let mut ends = [from, to].map(|place| String::from(place.clone()));
    ends.sort_unstable();
    ends
}

/// Everything on this map and on those inside it that the user can pick.
pub fn offer(whole: WholeMaps, map: Uuid) -> MapOffer {
    let atlas = whole.draw();
    let own: HashSet<&MapPlace> = whole.maps.iter().flat_map(|map| &map.thought_of).collect();
    let mut offer = MapOffer {
        maps: Vec::new(),
        places: Vec::new(),
        ways: Vec::new(),
    };
    for ground in inwards(&atlas, map) {
        let stored = whole.stored(ground.map);
        offer.maps.push(OfferedMap {
            map: ground.map,
            name: ground.name.clone(),
            inside: ground.inside.clone(),
            pictures: ground
                .floors
                .iter()
                .filter(|floor| floor.picture.is_some())
                .cloned()
                .collect(),
        });
        for place in on(ground) {
            let piece = whole.piece(place);
            offer.places.push(OfferedPlace {
                place: place.clone(),
                map: ground.map,
                name: whole.name(place),
                source: match piece {
                    Some(piece) if piece.spoiler => PlaceSource::Spoiler,
                    Some(_) => PlaceSource::Own,
                    None if own.contains(place) => PlaceSource::Own,
                    None => PlaceSource::Story,
                },
                has_text: piece.is_some_and(|piece| {
                    let mut sections = piece.sections.iter();
                    !piece.summary.expose().is_empty()
                        || sections.any(|one| {
                            one.reader != Reader::Nobody && !one.text.expose().is_empty()
                        })
                }),
            });
        }
        let drawn: HashSet<[String; 2]> = stored
            .ways
            .iter()
            .filter(|way| !way.gone)
            .map(|way| ends(&way.from, &way.to))
            .collect();
        offer.ways.extend(ground.ways.iter().map(|way| OfferedWay {
            between: [way.from.clone(), way.to.clone()],
            drawn: drawn.contains(&ends(&way.from, &way.to)),
        }));
    }
    offer
}

/// A place whose text stays: only its name, and that it is a spoiler.
fn bare(piece: &Piece) -> Piece {
    let mut bare =
        crate::story::new_piece(KindRef::BuiltIn(BuiltInKind::Place), &[], &mut || piece.id);
    bare.name = piece.name.clone();
    bare.spoiler = piece.spoiler;
    bare.sections.clear();
    bare
}

/// The readable copy of what was picked. Every private type is taken apart without
/// `..`, so that a new field does not compile until somebody decides about it.
pub fn publish_maps(
    whole: WholeMaps,
    pick: &MapPick,
    kinds: &[Kind],
    numbers: &mut Numbers,
) -> Result<PublishedMaps, PublishError> {
    let MapPick {
        map: first,
        inner,
        places: picked,
        texts,
        ways,
        pictures,
    } = pick;
    let atlas = whole.draw();
    // Only maps that go along can bring a place, and only such places a map.
    let mut grounds: Vec<&Ground> = Vec::new();
    let mut places: Vec<&MapPlace> = Vec::new();
    for ground in inwards(&atlas, *first) {
        let goes = ground.map == *first
            || inner.contains(&ground.map)
                && ground
                    .inside
                    .as_ref()
                    .is_some_and(|inside| places.contains(&inside));
        if goes {
            grounds.push(ground);
            let house = |place: &MapPlace| {
                let mut within = ground.within.iter();
                within
                    .find(|one| one.place == *place)
                    .map(|one| &one.inside)
            };
            // A room goes only with its house. The drawing has no circles.
            let goes = |place: &&MapPlace| {
                let outwards = std::iter::successors(Some(*place), |place| house(place));
                outwards.into_iter().all(|place| picked.contains(place))
            };
            places.extend(on(ground).filter(goes));
        }
    }
    let at = |place: &MapPlace| {
        let at = places.iter().position(|known| *known == place);
        at.and_then(|at| u16::try_from(at).ok())
    };

    // Two places can have one name, and only pieces are told apart then.
    let mut named: HashSet<MapPlace> = HashSet::new();
    let mut pieces: Vec<Piece> = Vec::new();
    let mut left_out = Vec::new();
    let mut shown: Vec<Option<Uuid>> = Vec::new();
    for place in &places {
        let piece = whole.piece(place);
        let with_text = piece.filter(|_| texts.contains(place));
        let name = MapPlace::loose(&whole.name(place));
        let is_new = named.insert(name);
        let goes = match (with_text, piece) {
            (Some(piece), _) => {
                let hidden = piece.sections.iter();
                let hidden = hidden.filter(|one| one.reader == Reader::Nobody);
                left_out.extend(hidden.map(|one| one.id));
                Some(piece.clone())
            }
            (None, Some(piece)) if piece.spoiler || !is_new => Some(bare(piece)),
            _ => None,
        };
        shown.push(goes.as_ref().map(|piece| piece.id));
        pieces.extend(goes);
    }

    let mut out = Out {
        pictures: Vec::new(),
        own: Vec::new(),
        kinds: whole.maps.iter().flat_map(|map| &map.own).collect(),
    };
    let name = whole.stored(*first).name;
    let book = Book {
        id: Uuid::nil(),
        name: name.clone(),
        summary: Private::default(),
        picture: None,
        tags: Vec::new(),
        creator: Private::default(),
        look_back: None,
        drafted_from_private: false,
        kept: Private::default(),
    };
    let books = [(&book, &pieces[..])];
    let published = publish(
        Selection {
            subject: Subject::Lorebook,
            books: if pieces.is_empty() { &[] } else { &books },
            kinds,
            characters: &[],
        },
        numbers,
    )?;
    out.pictures = published.pictures;

    let hidden: HashSet<&MapPlace> = whole
        .places
        .iter()
        .map(|one| &one.place)
        .filter(|place| !places.contains(place))
        .collect();
    // Drawn once more without what stays, because a door can tell of a hidden room.
    let open: Vec<KnownPlace> = whole
        .places
        .iter()
        .filter(|one| !hidden.contains(&one.place))
        .cloned()
        .collect();
    let without = WholeMaps {
        places: &open,
        ..whole
    }
    .draw();
    let mut maps = Vec::new();
    for ground in &grounds {
        let mut stored = whole.stored(ground.map);
        stored.spots = ground.spots.clone();
        stored.within = ground.within.clone();
        let outermost = ground.map == *first;
        if outermost {
            // It lies in nothing now, and its name is its own.
            stored.inside = None;
        }
        // The engine adds doors by itself in a copy too.
        let drawn = without.maps.iter().find(|one| one.map == ground.map);
        let things = drawn.iter().flat_map(|one| &one.things);
        let things: HashSet<Uuid> = things.map(|thing| thing.id).collect();
        stored
            .things
            .retain(|thing| thing.thing != MapThingKind::Door || things.contains(&thing.id));
        let theme_name = stored.theme.name.clone();
        let mut only = stored.only(true, |place| places.contains(&place));
        only.theme.name = theme_name;
        only.ways = ground
            .ways
            .iter()
            .filter(|way| {
                let wanted = ends(&way.from, &way.to);
                ways.iter().any(|[from, to]| ends(from, to) == wanted)
                    && places.contains(&&way.from)
                    && places.contains(&&way.to)
            })
            .map(|way| MapWay {
                from: way.from.clone(),
                to: way.to.clone(),
                bends: way.points[1..way.points.len() - 1].to_vec(),
                gone: false,
            })
            .collect();
        for floor in &mut only.floors {
            let known = stored.floors.iter().find(|one| one.id == floor.id);
            let picture = known.and_then(|one| one.picture);
            floor.picture = picture.filter(|_| pictures.contains(&floor.id));
        }
        if stored.look == MapLook::Painted && only.floors.iter().any(|one| one.picture.is_some()) {
            only.look = MapLook::Painted;
        }
        maps.push(out.map(only, &at)?);
    }
    let own = std::mem::take(&mut out.own);
    let own = own.into_iter().map(|own| out.own_thing(own));
    let own = own.collect::<Result<_, _>>()?;
    let places = shown.into_iter().zip(&places).map(|(piece, place)| {
        match piece.and_then(|id| numbers.known(id)) {
            Some(number) => PublicMapPlace::Piece(number),
            None => PublicMapPlace::Named(whole.name(place).into()),
        }
    });
    Ok(PublishedMaps {
        story: PublicStory {
            body: PublicBody::Map(Box::new(PublicMaps {
                name,
                summary: Private::default(),
                picture: None,
                tags: Vec::new(),
                places: places.collect(),
                maps,
                own,
            })),
            ..published.story
        },
        pictures: out.pictures,
        left_out,
    })
}

struct Out<'a> {
    pictures: Vec<Uuid>,
    /// Those in use so far, by their numbers.
    own: Vec<&'a MapOwnThing>,
    kinds: Vec<&'a MapOwnThing>,
}

fn number(at: usize) -> Result<u16, PublishError> {
    u16::try_from(at).map_err(|_| TOO_MANY)
}

impl Out<'_> {
    fn picture(&mut self, picture: Uuid) -> Result<u16, PublishError> {
        let at = self.pictures.iter().position(|known| *known == picture);
        number(at.unwrap_or_else(|| {
            self.pictures.push(picture);
            self.pictures.len() - 1
        }))
    }

    /// One of the user's own that is gone is a plain mark on every map.
    fn thing(&mut self, thing: MapThingKind) -> Result<PublicThingKind, PublishError> {
        let MapThingKind::Own(id) = thing else {
            return Ok(PublicThingKind::App(thing));
        };
        let known = self.own.iter().position(|own| own.id == id);
        let at = known.or_else(|| {
            let own = self.kinds.iter().find(|own| own.id == id)?;
            self.own.push(own);
            Some(self.own.len() - 1)
        });
        match at {
            Some(at) => number(at).map(PublicThingKind::Own),
            None => Ok(PublicThingKind::App(MapThingKind::Other)),
        }
    }

    fn own_thing(&mut self, own: &MapOwnThing) -> Result<PublicOwnThing, PublishError> {
        let MapOwnThing { id: _, name, made } = own;
        Ok(PublicOwnThing {
            name: name.clone(),
            made: match made {
                MapMade::Picture(picture) => PublicMade::Picture(self.picture(*picture)?),
                made => PublicMade::Drawn(made.clone()),
            },
        })
    }

    /// From what [`StoryMap::only`] left.
    fn map(
        &mut self,
        map: StoryMap,
        place: &impl Fn(&MapPlace) -> Option<u16>,
    ) -> Result<PublicMap, PublishError> {
        let floors: Vec<Uuid> = map.floors.iter().map(|floor| floor.id).collect();
        let on = |floor: Uuid| {
            let known = floors.iter().position(|known| *known == map.floor(floor));
            number(known.unwrap_or_default())
        };
        let some = |place_: &Option<MapPlace>| place_.as_ref().and_then(place);
        let StoryMap {
            id: _,
            name,
            inside,
            distance,
            look,
            theme,
            floors: _,
            stairs,
            spots,
            within,
            // They name what the user took away.
            left_off: _,
            ways,
            shapes,
            things,
            sown,
            // The user's own, for nobody else.
            markers: _,
            // Those in use go along by themselves.
            own: _,
            brushes: _,
            // Already in the names.
            called: _,
            thought_of: _,
        } = &map;
        let mut public = PublicMap {
            name: name.clone(),
            inside: some(inside),
            distance: *distance,
            look: *look,
            theme: theme.clone(),
            floors: Vec::new(),
            stairs: Vec::new(),
            spots: Vec::new(),
            within: Vec::new(),
            ways: Vec::new(),
            shapes: Vec::new(),
            things: Vec::new(),
            sown: Vec::new(),
        };
        for MapFloor {
            id: _,
            name,
            picture,
        } in &map.floors
        {
            public.floors.push(PublicFloor {
                name: name.clone(),
                picture: picture.map(|picture| self.picture(picture)).transpose()?,
            });
        }
        if public.floors.is_empty() {
            public.floors.push(PublicFloor {
                name: Private::default(),
                picture: None,
            });
        }
        for MapStairs {
            id: _,
            kind,
            at,
            floors,
            belongs,
        } in stairs
        {
            public.stairs.push(PublicStairs {
                kind: *kind,
                at: *at,
                floors: floors
                    .iter()
                    .map(|floor| on(*floor))
                    .collect::<Result<_, _>>()?,
                belongs: some(belongs),
            });
        }
        for MapSpot {
            place: one,
            at,
            floor,
        } in spots
        {
            if let Some(place) = place(one) {
                public.spots.push(PublicSpot {
                    place,
                    at: *at,
                    floor: on(*floor)?,
                });
            }
        }
        // The outer ones first.
        let mut there: HashSet<&MapPlace> = spots.iter().map(|spot| &spot.place).collect();
        let mut left: Vec<&MapWithin> = within.iter().collect();
        while !left.is_empty() {
            let (next, later): (Vec<&MapWithin>, Vec<&MapWithin>) = left
                .iter()
                .copied()
                .partition(|one| there.contains(&one.inside));
            if next.is_empty() {
                break;
            }
            for one in next {
                there.insert(&one.place);
                if let Some((place, inside)) = place(&one.place).zip(place(&one.inside)) {
                    public.within.push(PublicWithin { place, inside });
                }
            }
            left = later;
        }
        for MapWay {
            from,
            to,
            bends,
            gone: _,
        } in ways
        {
            if let Some((from, to)) = place(from).zip(place(to)) {
                public.ways.push(PublicWay {
                    from,
                    to,
                    bends: bends.clone(),
                });
            }
        }
        for shape in shapes {
            let MapShape {
                id: _,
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
                floor,
                belongs,
            } = shape;
            public.shapes.push(PublicShape {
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
                floor: on(*floor)?,
                belongs: some(belongs),
            });
        }
        for one in things {
            let MapThing {
                id: _,
                thing,
                form,
                colour,
                at,
                size,
                tall,
                turn,
                floor,
                belongs,
            } = one;
            public.things.push(PublicThing {
                thing: self.thing(*thing)?,
                form: form.clone(),
                colour: colour.clone(),
                at: *at,
                size: *size,
                tall: *tall,
                turn: *turn,
                floor: on(*floor)?,
                belongs: some(belongs),
            });
        }
        for one in sown {
            let MapSown {
                id: _,
                mix,
                laid,
                floor,
                belongs,
            } = one;
            let mix = mix.iter().map(|one| {
                let MapMix {
                    thing,
                    form,
                    colour,
                    many,
                } = one;
                Ok(PublicMix {
                    thing: self.thing(*thing)?,
                    form: form.clone(),
                    colour: colour.clone(),
                    many: *many,
                })
            });
            public.sown.push(PublicSown {
                mix: mix.collect::<Result<_, _>>()?,
                laid: laid.clone(),
                floor: on(*floor)?,
                belongs: some(belongs),
            });
        }
        Ok(public)
    }
}

/// The story that a copy goes to.
#[derive(Clone, Copy)]
pub struct MapTarget<'a> {
    pub story: Uuid,
    /// All that are stored below it now. Read them just before.
    pub maps: &'a [StoryMap],
    /// It has places already, so the copy lies beside its first map. A new story
    /// begins with the copy.
    pub begun: bool,
    /// The places without a piece that it has, on a map or not.
    pub loose: &'a [MapPlace],
    /// Those of them that the user says are the same as in the copy.
    pub same: &'a [MapPlace],
}

/// Records to save below the story, all of them or none.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct TakenMaps {
    /// The one that the item is about.
    pub opens: Uuid,
    pub maps: Vec<StoryMap>,
    pub pictures: Vec<TakenPicture>,
}

/// See [`CopiedPicture`](crate::story::CopiedPicture).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct TakenPicture {
    pub number: u16,
    pub id: Uuid,
    pub record: Uuid,
}

private_debug!(MapTarget<'_>, TakenMaps);

/// The names of places in the item that the story has too, without a piece in
/// either. The user says whether each is the same.
pub fn met(maps: &PublicMaps, loose: &[MapPlace]) -> Vec<MapPlace> {
    let named = maps.places.iter().filter_map(|place| match place {
        PublicMapPlace::Named(name) => Some(MapPlace::loose(name.expose())),
        PublicMapPlace::Piece(_) => None,
    });
    named.filter(|place| loose.contains(place)).collect()
}

/// Puts published maps that have passed `check` into a story. `pieces` are the new
/// ids of the item's pieces by their numbers. Nothing that the story has already
/// moves. An error says which limit of the story would be broken, and then nothing
/// may be saved.
pub fn take_maps(
    maps: &PublicMaps,
    pieces: &HashMap<u16, Uuid>,
    into: MapTarget,
    new_id: &mut dyn FnMut() -> Uuid,
) -> Result<TakenMaps, StoryProblem> {
    let part = StoryPart::Map;
    let first = first_map(into.story);
    let mut kept: HashSet<MapPlace> = HashSet::new();
    let mut used: HashSet<MapPlace> = into.loose.iter().cloned().collect();
    used.extend(maps.places.iter().filter_map(|place| match place {
        PublicMapPlace::Named(name) => Some(MapPlace::loose(name.expose())),
        PublicMapPlace::Piece(_) => None,
    }));
    let mut called = Vec::new();
    let mut places = Vec::new();
    for place in &maps.places {
        places.push(match place {
            PublicMapPlace::Piece(number) => {
                let id = pieces.get(number).copied();
                MapPlace::Piece(id.ok_or(StoryProblem::Missing { part })?)
            }
            PublicMapPlace::Named(name) => {
                let mut name = name.expose().clone();
                let mut place = MapPlace::loose(&name);
                if into.loose.contains(&place) {
                    if into.same.contains(&place) {
                        kept.insert(place.clone());
                        places.push(place);
                        continue;
                    }
                    // Another one of that name.
                    let most = MAP_LIMITS.name as usize - 6;
                    let short: String = name.trim().chars().take(most).collect();
                    let names = (2..).map(|number| format!("{short} ({number})"));
                    let mut names = names.map(|name| (MapPlace::loose(&name), name));
                    if let Some(free) = names.find(|(place, _)| !used.contains(place)) {
                        (place, name) = free;
                        used.insert(place.clone());
                    }
                }
                called.push(MapCalled {
                    place: place.clone(),
                    name: name.into(),
                });
                place
            }
        });
    }

    let mut pictures = Vec::new();
    let mut fresh = Vec::new();
    let (mut taken, own) = {
        // Two callers of one maker of ids.
        let new = std::cell::RefCell::new(&mut *new_id);
        maps.stored(&mut MapIds {
            places,
            picture: &mut |number, record| {
                let id = (new.borrow_mut())();
                fresh.push((number, id, record));
                id
            },
            new: &mut || (new.borrow_mut())(),
        })?
    };
    let Some(outer) = taken.first_mut() else {
        return Err(StoryProblem::Missing { part });
    };
    let stored = into.maps.iter().find(|map| map.id == first);
    let begins = !into.begun && into.maps.is_empty();
    let was = outer.id;
    if begins {
        outer.id = first;
    }
    let opens = outer.id;
    for (number, id, record) in fresh {
        let record = match record {
            Some(record) if record == was => opens,
            Some(record) => record,
            None => first,
        };
        pictures.push(TakenPicture { number, id, record });
    }

    // What is already in the story stays where it is.
    for map in &mut taken {
        map.spots.retain(|spot| !kept.contains(&spot.place));
        map.within.retain(|one| !kept.contains(&one.place));
        let here = |place: &MapPlace| !kept.contains(place);
        map.ways.retain(|way| here(&way.from) && here(&way.to));
    }

    // Places, and things of one's own, are listed on the story's first map.
    let mut listing = if begins {
        taken.remove(0)
    } else {
        let blank = || StoryMap::new(first, Private::default());
        stored.cloned().unwrap_or_else(blank)
    };
    let is_new = |one: &&MapCalled| listing.thought_of.iter().all(|place| *place != one.place);
    let thought_of: Vec<MapPlace> = called
        .iter()
        .filter(is_new)
        .map(|one| one.place.clone())
        .collect();
    listing.thought_of.extend(thought_of);
    listing
        .called
        .retain(|one| called.iter().all(|new| new.place != one.place));
    listing.called.extend(called);
    // No two of them have one name, or nobody could tell them apart in a list.
    for mut one in own {
        let name = one.name.expose().clone();
        let short: String = name.chars().take(MAP_LIMITS.name as usize - 5).collect();
        let is_free = |name: &String| {
            let is_same =
                |own: &MapOwnThing| own.name.expose().to_lowercase() == name.to_lowercase();
            !listing.own.iter().any(is_same)
        };
        let mut names =
            std::iter::once(name).chain((2..).map(|number| format!("{short} {number}")));
        if let Some(free) = names.find(is_free) {
            one.name = free.into();
        }
        listing.own.push(one);
    }
    if begins {
        taken.insert(0, listing);
    } else {
        taken.push(listing);
    }
    let there = into
        .maps
        .iter()
        .filter(|map| taken.iter().all(|one| one.id != map.id));
    let most = MAP_LIMITS.maps;
    if there.count() + taken.len() > most as usize {
        return Err(StoryProblem::TooMany { part, most });
    }
    taken.iter().try_for_each(StoryMap::check)?;
    Ok(TakenMaps {
        opens,
        maps: taken,
        pictures,
    })
}

/// Published maps, ready to be drawn. The same for whoever publishes them and for
/// whoever reads them, so that both see what is really in the item.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShownMaps {
    pub atlas: Atlas,
    pub names: Vec<MapCalled>,
    /// Which number in the item each picture in the drawing has.
    pub pictures: Vec<TakenPicture>,
    /// Whether something was left out because it is a spoiler.
    pub spoilers: bool,
}

private_debug!(ShownMaps);

/// None if the item is about something else, or breaks a rule. The ids in it are
/// only good for this drawing.
pub fn show_maps(story: &PublicStory, with_spoilers: bool) -> Option<ShownMaps> {
    let PublicBody::Map(maps) = &story.body else {
        return None;
    };
    let mut last = 0;
    let mut new = || {
        last += 1;
        Uuid::from_u128(last)
    };
    let pieces: HashMap<u16, &PublicPiece> =
        story.pieces().map(|piece| (piece.number, piece)).collect();
    let ids: HashMap<u16, Uuid> = pieces.keys().map(|number| (*number, new())).collect();
    let nowhere = Uuid::nil();
    let into = MapTarget {
        story: nowhere,
        maps: &[],
        begun: false,
        loose: &[],
        same: &[],
    };
    let taken = take_maps(maps, &ids, into, &mut new).ok()?;
    let mut names = Vec::new();
    let mut places = Vec::new();
    let mut spoilers = false;
    for place in &maps.places {
        let (place, name) = match place {
            PublicMapPlace::Named(name) => (MapPlace::loose(name.expose()), name.clone()),
            PublicMapPlace::Piece(number) => {
                let piece = pieces.get(number)?;
                if piece.spoiler && !with_spoilers {
                    spoilers = true;
                    continue;
                }
                (MapPlace::Piece(*ids.get(number)?), piece.name.clone())
            }
        };
        places.push(KnownPlace {
            place: place.clone(),
            near: None,
            been: true,
        });
        names.push(MapCalled { place, name });
    }
    Some(ShownMaps {
        atlas: draw_to_change(nowhere, 0, &taken.maps, &places, &[]),
        names,
        pictures: taken.pictures,
        spoilers,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::story::{CopiedSubject, copy_story, new_piece};

    const STORY: Uuid = Uuid::from_u128(0x5707);

    fn id(number: u128) -> Uuid {
        Uuid::from_u128(number)
    }

    fn piece(number: u128, name: &str, text: &str) -> Piece {
        let mut last = 1_000 * number;
        let mut ids = || {
            last += 1;
            id(last)
        };
        let mut piece = new_piece(KindRef::BuiltIn(BuiltInKind::Place), &[], &mut ids);
        piece.id = id(number);
        piece.name = name.to_owned().into();
        piece.summary = text.to_owned().into();
        piece
    }

    fn place(number: u128) -> MapPlace {
        MapPlace::Piece(id(number))
    }

    fn known(place: MapPlace) -> KnownPlace {
        KnownPlace {
            place,
            near: None,
            been: true,
        }
    }

    /// Whatever must not leave says HUSHED, and so does every text that has to be
    /// picked first.
    struct Told {
        maps: Vec<StoryMap>,
        places: Vec<KnownPlace>,
        ways: Vec<[MapPlace; 2]>,
        pieces: Vec<Piece>,
    }

    fn told() -> Told {
        let (inn, mill, cave) = (place(1), place(2), place(3));
        let own = MapPlace::loose("Old Oak");
        let spoken = MapPlace::loose("HUSHED harbour");
        let first = json!({
            "id": first_map(STORY), "name": "Saltmarsh",
            "theme": { "from": "desert", "name": "Dunes", "colours": [], "forms": [] },
            "look": "painted",
            "floors": [{ "id": id(90), "name": "Ground", "picture": id(80) },
                { "id": id(91), "name": "HUSHED deep", "picture": null }],
            "stairs": [{ "id": id(70), "kind": "stairs", "at": [1, 1], "floors": [id(90), id(91)] }],
            "spots": [{ "place": inn, "at": [500, 600], "floor": id(90) }, { "place": cave, "at": [9, 9], "floor": id(91) }],
            "within": [{ "place": "loose:pantry", "inside": inn }],
            "left_off": ["loose:hushed bog"],
            "ways": [{ "from": inn, "to": mill, "bends": [[7, 8]] }, { "from": inn, "to": "loose:hushed bog", "gone": true }],
            "shapes": [
                { "id": id(50), "ground": "water", "points": [[0, 0], [9, 9]], "line": true, "name": "River", "floor": id(90) },
                { "id": id(51), "ground": "rise", "points": [[0, 0], [9, 9], [0, 9]], "name": "HUSHED hill", "floor": id(90), "belongs": cave },
            ],
            "things": [
                { "id": id(40), "thing": { "own": id(30) }, "at": [3, 4], "floor": id(90) },
                { "id": id(41), "thing": { "own": id(31) }, "at": [3, 4], "floor": id(90), "belongs": cave },
                { "id": id(42), "thing": { "own": id(99) }, "at": [3, 4], "floor": id(90) },
            ],
            "sown": [{ "id": id(60), "mix": [{ "thing": "rock" }], "laid": [[500, 600, 0, 100, 0], [3, 4, 0, 100, 0]], "floor": id(90) }],
            "markers": [{ "id": id(61), "sign": "danger", "note": "HUSHED note", "at": [3, 4], "floor": id(90) }],
            "own": [
                { "id": id(30), "name": "Lamp", "made": { "picture": id(81) } },
                { "id": id(31), "name": "HUSHED altar", "made": { "picture": id(82) } },
            ],
            "brushes": [{ "id": id(62), "name": "HUSHED brush", "mix": [{ "thing": "rock" }] }],
            "called": [{ "place": "loose:old oak", "name": "Old Oak" }, { "place": "loose:pantry", "name": "Pantry" }],
            "thought_of": ["loose:old oak", "loose:pantry"],
        });
        let inside = json!({
            "id": id(20), "name": "HUSHED rooms", "inside": inn,
            "spots": [{ "place": "loose:hushed attic", "at": [5, 5], "floor": id(0) }],
        });
        Told {
            maps: [first, inside]
                .into_iter()
                .map(|map| serde_json::from_value(map).unwrap())
                .collect(),
            places: [
                inn.clone(),
                mill.clone(),
                cave,
                own,
                spoken.clone(),
                MapPlace::loose("pantry"),
                MapPlace::loose("hushed attic"),
            ]
            .map(known)
            .into(),
            ways: vec![[mill, spoken]],
            pieces: vec![
                piece(1, "The Inn", "HUSHED about the inn"),
                piece(2, "Mill", "HUSHED about the mill"),
                Piece {
                    spoiler: true,
                    ..piece(3, "HUSHED cave", "HUSHED about the cave")
                },
            ],
        }
    }

    impl Told {
        fn whole(&self) -> WholeMaps<'_> {
            WholeMaps {
                story: STORY,
                seed: 77_001,
                maps: &self.maps,
                places: &self.places,
                ways: &self.ways,
                pieces: &self.pieces,
            }
        }

        fn usual(&self) -> MapPick {
            let offer = offer(self.whole(), first_map(STORY));
            let places = offer.places.iter();
            let places =
                places.filter(|one| one.source == PlaceSource::Own && one.map == first_map(STORY));
            let ways = offer.ways.iter().filter(|way| way.drawn);
            MapPick {
                map: first_map(STORY),
                inner: Vec::new(),
                places: places.map(|one| one.place.clone()).collect(),
                texts: Vec::new(),
                ways: ways.map(|way| way.between.clone()).collect(),
                pictures: Vec::new(),
            }
        }

        fn publish(&self, pick: &MapPick) -> PublishedMaps {
            let mut numbers = Numbers::default();
            let made = publish_maps(self.whole(), pick, &[], &mut numbers).unwrap();
            made.story.check(true, made.pictures.len()).unwrap();
            made
        }
    }

    fn body(story: &PublicStory) -> &PublicMaps {
        match &story.body {
            PublicBody::Map(maps) => maps,
            _ => panic!("no map"),
        }
    }

    #[test]
    fn an_offer_says_what_each_place_and_way_would_tell() {
        let told = told();
        let offer = offer(told.whole(), first_map(STORY));
        let sources: Vec<_> = offer
            .places
            .iter()
            .map(|one| (&one.name[..], one.source))
            .collect();
        assert_eq!(
            sources,
            [
                ("The Inn", PlaceSource::Own),
                ("Mill", PlaceSource::Own),
                ("HUSHED cave", PlaceSource::Spoiler),
                ("Old Oak", PlaceSource::Own),
                ("hushed harbour", PlaceSource::Story),
                ("Pantry", PlaceSource::Own),
                ("hushed attic", PlaceSource::Story),
            ]
        );
        assert_eq!(offer.maps.len(), 2);
        assert_eq!(offer.maps[0].pictures[0].id, id(90));
        let drawn: Vec<bool> = offer.ways.iter().map(|way| way.drawn).collect();
        assert_eq!(drawn, [true, false]);
    }

    #[test]
    fn nothing_leaves_that_was_not_picked() {
        let told = told();
        let made = told.publish(&told.usual());
        let json = serde_json::to_string(&made.story).unwrap();
        assert!(!json.to_lowercase().contains("hushed"), "{json}");
        assert!(!json.contains("77001"));
        // No id at all, whatever it stands for.
        assert!(!json.contains("0000-0000"));
        let maps = body(&made.story);
        assert_eq!(made.pictures, [id(81)]);
        assert_eq!(maps.places.len(), 4);
        let map = &maps.maps[0];
        assert_eq!(
            (map.look, map.floors.len(), map.stairs.len()),
            (MapLook::Drawn, 1, 0)
        );
        assert_eq!(map.ways[0].bends, [MapPoint(7, 8)]);
        // A gap where a place lies would tell of one that stays.
        assert_eq!(map.sown[0].laid.len(), 2);
        // The one that is gone, and the one that nobody made.
        let things: Vec<_> = map.things.iter().map(|one| one.thing).collect();
        assert_eq!(
            things,
            [
                PublicThingKind::Own(0),
                PublicThingKind::App(MapThingKind::Other)
            ]
        );
        // Where the story's own drawing has it, though nobody moved it.
        let drawn = told.whole().draw();
        let mill = drawn.stands(&place(2)).unwrap().1.at;
        assert!(map.spots.iter().any(|spot| spot.at == mill));
    }

    #[test]
    fn what_is_picked_goes_along_and_a_spoiler_stays_one() {
        let told = told();
        let mut pick = told.usual();
        pick.places
            .extend([place(3), MapPlace::loose("hushed attic")]);
        pick.inner = vec![id(20)];
        pick.texts = vec![place(1)];
        pick.pictures = vec![id(90)];
        let made = told.publish(&pick);
        let maps = body(&made.story);
        assert_eq!(maps.maps.len(), 2);
        assert_eq!(maps.maps[0].look, MapLook::Painted);
        assert_eq!(maps.maps[0].floors.len(), 2);
        let pieces = &made.story.books[0].pieces;
        assert_eq!(pieces.len(), 2);
        assert_eq!(pieces[0].summary.expose(), "HUSHED about the inn");
        assert!(pieces[1].spoiler && pieces[1].summary.expose().is_empty());
        assert!(
            !serde_json::to_string(&made.story)
                .unwrap()
                .contains("about the cave")
        );
        assert_eq!(made.pictures.len(), 3);

        // A reader sees the cave only after asking for it.
        let shown = [false, true].map(|with| show_maps(&made.story, with).unwrap());
        assert_eq!(shown.each_ref().map(|one| one.names.len()), [5, 6]);
        assert_eq!(shown.each_ref().map(|one| one.spoilers), [true, false]);
        let hills = shown.map(|one| one.atlas.maps[0].shapes.len());
        assert_eq!(hills, [1, 2]);

        // The rooms of a house that stays are not even mentioned.
        pick.places.retain(|one| *one != place(1));
        let maps = told.publish(&pick);
        let maps = body(&maps.story);
        assert_eq!((maps.maps.len(), maps.places.len()), (1, 3));
    }

    fn take(story: &PublicStory, into: MapTarget) -> (Vec<Piece>, Result<TakenMaps, StoryProblem>) {
        let mut last = 0xf000;
        let mut ids = || {
            last += 1;
            id(last)
        };
        let copied = copy_story(story, "Ada", &[], &mut ids);
        assert!(copied.subject == CopiedSubject::Map);
        let pieces: Vec<Piece> = copied
            .books
            .into_iter()
            .flat_map(|one| one.pieces)
            .collect();
        let by_number = pieces
            .iter()
            .map(|one| (copied.numbers.known(one.id).unwrap(), one.id));
        let taken = take_maps(body(story), &by_number.collect(), into, &mut ids);
        (pieces, taken)
    }

    #[test]
    fn a_new_story_begins_with_the_copy() {
        let told = told();
        let mut pick = told.usual();
        pick.texts = vec![place(1)];
        let made = told.publish(&pick);
        let story = id(0xaaaa);
        let into = MapTarget {
            story,
            maps: &[],
            begun: false,
            loose: &[],
            same: &[],
        };
        let (pieces, taken) = take(&made.story, into);
        let taken = taken.unwrap();
        assert_eq!(taken.opens, first_map(story));
        assert_eq!(taken.maps.len(), 1);
        let map = &taken.maps[0];
        assert_eq!(map.id, first_map(story));
        assert_eq!((map.own.len(), map.thought_of.len()), (1, 3));
        assert!(
            map.spots
                .iter()
                .any(|spot| spot.place == MapPlace::Piece(pieces[0].id))
        );
        assert_eq!(taken.pictures[0].record, map.id);
    }

    #[test]
    fn nothing_that_the_story_has_moves() {
        let told = told();
        let made = told.publish(&told.usual());
        let oak = MapPlace::loose("old oak");
        let loose = [
            oak.clone(),
            MapPlace::loose("pantry"),
            MapPlace::loose("pantry (2)"),
        ];
        assert_eq!(met(body(&made.story), &loose).len(), 2);
        let into = MapTarget {
            story: STORY,
            maps: &told.maps,
            begun: true,
            loose: &loose,
            same: std::slice::from_ref(&oak),
        };
        let taken = take(&made.story, into).1.unwrap();
        // The copy, and the first map with its lists.
        assert_eq!(taken.maps.len(), 2);
        let [copy, first] = &taken.maps[..] else {
            panic!("not two");
        };
        assert_eq!(taken.opens, copy.id);
        assert!(copy.inside.is_none() && copy.id != first.id);
        assert!(copy.spots.iter().all(|spot| spot.place != oak));
        assert_eq!(copy.within[0].place, MapPlace::loose("pantry (3)"));
        assert_eq!(first.spots, told.maps[0].spots);
        assert_eq!(first.markers, told.maps[0].markers);
        assert_eq!(first.own.len(), 3);
        let mut names: Vec<_> = first.own.iter().map(|own| own.name.expose()).collect();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), 3);
        assert!(names.iter().any(|name| name.ends_with(" 2")));
        assert_eq!(taken.pictures[0].record, first.id);
        assert!(copy.own.is_empty() && copy.thought_of.is_empty());

        // Too many of something, so nothing arrives.
        let many: Vec<StoryMap> = (0..30)
            .map(|n| StoryMap::new(id(n), Private::default()))
            .collect();
        let full = MapTarget {
            maps: &many,
            ..into
        };
        let most = MAP_LIMITS.maps;
        let part = StoryPart::Map;
        assert_eq!(
            take(&made.story, full).1,
            Err(StoryProblem::TooMany { part, most })
        );
    }
}
