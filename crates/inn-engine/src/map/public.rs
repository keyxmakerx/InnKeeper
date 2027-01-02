//! Between the maps of one's own story and those of others: what a published map
//! takes along, and how a copy gets into a story.
//!
//! A stored map holds places that the story named, places that nobody should know
//! yet, and an id that gives away the story's. So the user picks what goes, by
//! [`offer`], and [`publish_maps`] builds the readable copy from nothing but that.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use inn_protocol::text::is_line;
use inn_protocol::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::ground::{Atlas, Ground, KnownPlace, draw_to_change};
use crate::library::Prepared;
use crate::private_debug;
use crate::story::share::for_no_ai;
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
    /// The map lies in a place that is a spoiler. In the library it lies in nothing, so
    /// everybody sees it.
    pub in_spoiler: bool,
    /// The map itself, then those that lie in its places.
    pub maps: Vec<OfferedMap>,
    pub places: Vec<OfferedPlace>,
    pub ways: Vec<OfferedWay>,
    pub names: Vec<OfferedName>,
}

/// A name that is no place's. It goes along only if it is picked.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OfferedName {
    pub map: Uuid,
    /// The ground, the floor or the map itself. Floors of two maps can have one id.
    pub id: Uuid,
    pub name: String,
    pub on: NamedPart,
    /// It goes only with this place.
    pub belongs: Option<MapPlace>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum NamedPart {
    Ground,
    Floor,
    /// One that lies in a place. The outermost goes by the item's name.
    Map,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OfferedMap {
    pub map: Uuid,
    pub name: String,
    pub inside: Option<MapPlace>,
    /// Those with a picture. It never gets into the library.
    pub pictures: Vec<MapFloor>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OfferedPlace {
    pub place: MapPlace,
    pub map: Uuid,
    pub name: String,
    pub source: PlaceSource,
    /// It lies in a spoiler, or on a map inside one, so others see it only with that.
    pub in_spoiler: bool,
    /// There is something written about it that others may read.
    pub has_text: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum PlaceSource {
    /// The user wrote or placed it.
    Own,
    /// The same, and a spoiler, or in one.
    Spoiler,
    /// Only the story or an AI named it, so its name comes out of messages. It can lie
    /// in a spoiler too.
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
    /// Each a map and what on it keeps its name, see [`OfferedName`]. The rest goes
    /// along without one.
    pub names: Vec<[Uuid; 2]>,
    /// Floors whose picture goes along, only into another story of the user's own.
    pub pictures: Vec<Uuid>,
}

private_debug!(
    WholeMaps<'_>,
    MapOffer,
    OfferedMap,
    OfferedPlace,
    OfferedWay,
    OfferedName,
    MapPick
);

pub struct PublishedMaps {
    pub story: PublicStory,
    /// As in [`Published`](crate::story::Published).
    pub pictures: Vec<Uuid>,
    /// Sections and ties of the picked texts that stay behind because no AI may read them.
    pub left_out: Vec<Uuid>,
    /// As in [`Published`](crate::story::Published).
    pub ties_left_out: Vec<Uuid>,
    pub beside: MapBeside,
}

/// What the item leaves out, for another story of the user's own. It never gets into
/// the library.
#[derive(Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapBeside {
    /// The picked pictures under floors.
    pub under: Vec<UnderFloor>,
    /// Places, by their numbers in the item, that are not in the user's words: only the
    /// story or an AI named them, or an AI wrote the piece whose name they go by.
    pub suggested: Vec<u16>,
    /// Pieces, by their numbers, that an AI wrote after it had read private things, see
    /// [`Piece::drafted_from_private`].
    pub drafted: Vec<u16>,
}

/// A picture under one floor of the item, both counted from 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct UnderFloor {
    pub map: u16,
    pub floor: u16,
    pub picture: Uuid,
    /// The map shows the picture and not the drawing.
    pub shows: bool,
}

private_debug!(PublishedMaps, MapBeside);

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
            MapPlace::Loose(name) => called().map_or_else(
                || super::rooms::told(name.expose(), self.is_drawn(place)),
                |one| one.name.expose().clone(),
            ),
        }
    }

    /// Whether it is only drawn, and the story has no such place.
    fn is_drawn(&self, place: &MapPlace) -> bool {
        self.places
            .iter()
            .any(|one| one.part && one.place == *place)
    }

    /// `atlas` has the houses that nobody has changed yet.
    fn stored(&self, id: Uuid, atlas: &Atlas) -> StoryMap {
        let mut stored = atlas.houses.iter().chain(self.maps);
        let stored = stored.find(|map| map.id == id).cloned();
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

/// All that lies in one of these, all the way in. `lies` has pairs of what lies in what.
/// The one rule for it: what lies in a spoiler is one.
fn all_in<P: Clone + Eq + Hash>(
    from: HashSet<P>,
    lies: impl Iterator<Item = (P, P)>,
) -> HashSet<P> {
    let mut holds: HashMap<P, Vec<P>> = HashMap::new();
    for (place, inside) in lies {
        holds.entry(inside).or_default().push(place);
    }
    let mut left: Vec<P> = from.into_iter().collect();
    let mut found = HashSet::new();
    while let Some(outer) = left.pop() {
        for place in holds.remove(&outer).unwrap_or_default() {
            left.push(place.clone());
            found.insert(place);
        }
    }
    found
}

/// Places in or on something that is a spoiler.
fn in_spoilers<'a>(whole: WholeMaps<'a>, maps: &'a [Ground]) -> HashSet<&'a MapPlace> {
    let spoilers = maps.iter().flat_map(on).filter(|place| {
        let piece = whole.piece(place);
        piece.is_some_and(|piece| piece.spoiler)
    });
    let lies = maps.iter().flat_map(|ground| {
        let within = ground.within.iter().map(|one| (&one.place, &one.inside));
        let inside = ground.inside.as_ref();
        let here = inside
            .into_iter()
            .flat_map(|inside| on(ground).map(move |one| (one, inside)));
        within.chain(here)
    });
    all_in(spoilers.collect(), lies)
}

/// Places that the user made in their own words. Those that they only kept are not.
fn in_own_words(maps: &[StoryMap]) -> HashSet<&MapPlace> {
    let suggested: HashSet<&MapPlace> = maps.iter().flat_map(|map| &map.suggested).collect();
    let own = maps.iter().flat_map(|map| &map.thought_of);
    own.filter(|place| !suggested.contains(place)).collect()
}

fn ends(from: &MapPlace, to: &MapPlace) -> [String; 2] {
    let mut ends = [from, to].map(|place| String::from(place.clone()));
    ends.sort_unstable();
    ends
}

/// Everything on this map and on those inside it that the user can pick.
pub fn offer(whole: WholeMaps, map: Uuid) -> MapOffer {
    let atlas = whole.draw();
    let own = in_own_words(whole.maps);
    let deep = in_spoilers(whole, &atlas.maps);
    let is_spoiler = |place| {
        let piece = whole.piece(place);
        deep.contains(place) || piece.is_some_and(|piece| piece.spoiler)
    };
    let outer = atlas.maps.iter().find(|one| one.map == map);
    let outer = outer.and_then(|one| one.inside.as_ref());
    let in_spoiler = outer.is_some_and(is_spoiler);
    // The item knows nothing of what is around its map.
    let grounds = inwards(&atlas, map);
    let mut inner: Vec<Ground> = grounds.iter().map(|one| (*one).clone()).collect();
    if let Some(first) = inner.first_mut() {
        first.inside = None;
    }
    let deep = in_spoilers(whole, &inner);
    let mut offer = MapOffer {
        in_spoiler,
        maps: Vec::new(),
        places: Vec::new(),
        ways: Vec::new(),
        names: Vec::new(),
    };
    for ground in grounds {
        let stored = whole.stored(ground.map, &atlas);
        let itself =
            (ground.map != map).then_some((ground.map, &stored.name, NamedPart::Map, None));
        let floors = stored.floors.iter();
        let floors = floors.map(|one| (one.id, &one.name, NamedPart::Floor, None));
        let shapes = stored.shapes.iter();
        let shapes = shapes.map(|one| (one.id, &one.name, NamedPart::Ground, one.belongs.clone()));
        let names = itself.into_iter().chain(floors).chain(shapes);
        let names = names.filter(|(_, name, ..)| !name.expose().is_empty());
        offer
            .names
            .extend(names.map(|(id, name, on, belongs)| OfferedName {
                map: ground.map,
                id,
                name: name.expose().clone(),
                on,
                belongs,
            }));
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
                    None if !own.contains(place) => PlaceSource::Story,
                    Some(piece) if piece.spoiler => PlaceSource::Spoiler,
                    _ if deep.contains(place) => PlaceSource::Spoiler,
                    _ => PlaceSource::Own,
                },
                in_spoiler: deep.contains(place),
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

/// Any name as a map can have it: one that is not too long, with no space at its ends.
pub fn map_name(name: &str) -> String {
    let short: String = name.trim().chars().take(MAP_LIMITS.name as usize).collect();
    short.trim_end().to_owned()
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
        names,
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

    // Nothing trims the name of a piece, and a map takes only a clean line.
    let name_of = |place: &MapPlace| whole.name(place).trim().to_owned();
    // Two places can have one name, and only pieces are told apart then.
    let loose = places.iter().filter(|place| whole.piece(place).is_none());
    let mut named: HashSet<MapPlace> = loose
        .map(|place| MapPlace::loose(&name_of(place)))
        .collect();
    let mut pieces: Vec<Piece> = Vec::new();
    let mut left_out = Vec::new();
    let mut shown: Vec<Option<Uuid>> = Vec::new();
    for place in &places {
        let piece = whole.piece(place);
        let with_text = piece.filter(|_| texts.contains(place));
        let name = name_of(place);
        let is_line = is_line(&name, 1, MAP_LIMITS.name as usize);
        let by_name = piece.is_some() && is_line && named.insert(MapPlace::loose(&name));
        let goes = match (with_text, piece) {
            (Some(piece), _) => {
                left_out.extend(for_no_ai([piece]));
                Some(piece.clone())
            }
            (None, Some(piece)) if piece.spoiler || !by_name => Some(bare(piece)),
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
    let name = whole.stored(*first, &atlas).name;
    let book = Book {
        id: Uuid::nil(),
        // As the item is called in the end, and so is its first map.
        name: Private::default(),
        summary: Private::default(),
        picture: None,
        tags: Vec::new(),
        creator: Private::default(),
        look_back: None,
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
        kept: Private::default(),
    };
    let books = [(&book, &pieces[..])];
    let published = publish(
        Selection {
            subject: Subject::Lorebook,
            books: if pieces.is_empty() { &[] } else { &books },
            kinds,
            characters: &[],
            ties: &[],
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
    let mut under = Vec::new();
    for ground in &grounds {
        let mut stored = whole.stored(ground.map, &atlas);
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
        let unnamed = |id: Uuid| !names.contains(&[ground.map, id]);
        if outermost || unnamed(ground.map) {
            only.name = Private::default();
        }
        for floor in only.floors.iter_mut().filter(|one| unnamed(one.id)) {
            floor.name = Private::default();
        }
        for shape in only.shapes.iter_mut().filter(|one| unnamed(one.id)) {
            shape.name = Private::default();
        }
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
        for (at, floor) in only.floors.iter().enumerate() {
            let mut known = stored
                .floors
                .iter()
                .filter(|one| pictures.contains(&one.id));
            let known = known.find(|one| one.id == floor.id);
            if let Some(picture) = known.and_then(|one| one.picture) {
                under.push(UnderFloor {
                    map: number(maps.len())?,
                    floor: number(at)?,
                    picture,
                    shows: stored.look == MapLook::Painted,
                });
            }
        }
        maps.push(out.map(only, &at)?);
    }
    let own = std::mem::take(&mut out.own);
    let own = own.into_iter().map(|own| out.own_thing(own));
    let own = own.collect::<Result<_, _>>()?;
    let in_own_words = in_own_words(whole.maps);
    let mut suggested = Vec::new();
    let mut drafted = Vec::new();
    for (at, (place, shown)) in places.iter().zip(&shown).enumerate() {
        let by_ai = whole.piece(place).map(|piece| piece.drafted_from_private);
        match (shown.and_then(|id| numbers.known(id)), by_ai) {
            (Some(number), Some(true)) => drafted.push(number),
            (None, Some(true)) => suggested.push(self::number(at)?),
            (None, None) if !in_own_words.contains(place) => suggested.push(self::number(at)?),
            _ => {}
        }
    }
    let places = shown.into_iter().zip(&places).map(|(piece, place)| {
        match piece.and_then(|id| numbers.known(id)) {
            Some(number) => PublicMapPlace::Piece(number),
            None => PublicMapPlace::Named(name_of(place).into()),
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
        ties_left_out: published.ties_left_out,
        beside: MapBeside {
            under,
            suggested,
            drafted,
        },
    })
}

/// Adds the map of a scene to the scene's own readable copy. The `texts` of the pick
/// say nothing here: what is written about a place goes along with the lorebook that
/// the user ticked. A hidden place out of another lorebook comes in one after the
/// others, with only its name.
pub fn publish_with_scene(
    whole: WholeMaps,
    pick: &MapPick,
    kinds: &[Kind],
    scene: &mut Prepared,
) -> Result<(), PublishError> {
    let books = scene.story.books.iter();
    let there: HashSet<u16> = books
        .flat_map(|book| &book.pieces)
        .map(|piece| piece.number)
        .collect();
    let goes = |place: &&MapPlace| {
        let piece = whole.piece(place);
        let number = piece.and_then(|piece| scene.numbers.known(piece.id));
        number.is_some_and(|number| there.contains(&number))
    };
    let pick = MapPick {
        texts: pick.places.iter().filter(goes).cloned().collect(),
        ..pick.clone()
    };
    let made = publish_maps(whole, &pick, kinds, &mut scene.numbers)?;
    let PublicBody::Map(mut maps) = made.story.body else {
        return Ok(());
    };
    // The scene has a name of its own.
    maps.name = Private::default();
    for own in &mut maps.own {
        if let PublicMade::Picture(picture) = &mut own.made {
            let id = made.pictures[usize::from(*picture)];
            let known = scene.pictures.iter().position(|known| *known == id);
            *picture = number(known.unwrap_or_else(|| {
                scene.pictures.push(id);
                scene.pictures.len() - 1
            }))?;
        }
    }
    for mut book in made.story.books {
        book.pieces.retain(|piece| !there.contains(&piece.number));
        if !book.pieces.is_empty() {
            scene.story.books.push(book);
        }
    }
    if let PublicBody::Scene(scene) = &mut scene.story.body {
        scene.map = Some(maps);
    }
    Ok(())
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
            // Where a name comes from, which the offer has said to the user.
            thought_of: _,
            suggested: _,
            plain_left: _,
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
            // It stays with whoever has it, and others get the drawing.
            picture: _,
        } in &map.floors
        {
            public.floors.push(PublicFloor { name: name.clone() });
        }
        if public.floors.is_empty() {
            let name = Private::default();
            public.floors.push(PublicFloor { name });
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
    /// See [`MapBeside::suggested`].
    pub suggested: &'a [u16],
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
    let mut suggested = Vec::new();
    let mut places = Vec::new();
    for (at, place) in (0..).zip(&maps.places) {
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
                if into.suggested.contains(&at) {
                    suggested.push(place.clone());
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
    let (mut taken, own) = {
        // Two callers of one maker of ids.
        let new = std::cell::RefCell::new(&mut *new_id);
        maps.stored(&mut MapIds {
            places,
            // Only things of one's own have one, and they are kept on the first map.
            picture: &mut |number| {
                let id = (new.borrow_mut())();
                let record = first;
                pictures.push(TakenPicture { number, id, record });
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
    if begins {
        outer.id = first;
    }
    let opens = outer.id;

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
    suggested.retain(|place| !listing.suggested.contains(place));
    listing.suggested.extend(suggested);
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

/// None if the item has no maps, or breaks a rule. The ids in it are only good for
/// this drawing.
pub fn show_maps(story: &PublicStory, with_spoilers: bool) -> Option<ShownMaps> {
    let maps = story.maps()?;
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
        suggested: &[],
    };
    let taken = take_maps(maps, &ids, into, &mut new).ok()?;
    let hidden = map_secrets(story)?.places;
    let mut names = Vec::new();
    let mut places = Vec::new();
    for (place, is_hidden) in maps.places.iter().zip(&hidden) {
        let (place, name) = match place {
            PublicMapPlace::Named(name) => (MapPlace::loose(name.expose()), name.clone()),
            PublicMapPlace::Piece(number) => {
                let piece = pieces.get(number)?;
                (MapPlace::Piece(*ids.get(number)?), piece.name.clone())
            }
        };
        if *is_hidden && !with_spoilers {
            continue;
        }
        places.push(KnownPlace {
            place: place.clone(),
            near: None,
            been: true,
            open: true,
            room: None,
            part: false,
        });
        names.push(MapCalled { place, name });
    }
    Some(ShownMaps {
        atlas: draw_to_change(nowhere, 0, &taken.maps, &places, &[]),
        names,
        pictures: taken.pictures,
        spoilers: !with_spoilers && hidden.contains(&true),
    })
}

/// What of an item's maps is only for those who ask for the spoilers. Each list is
/// in the order of the item's own.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapSecrets {
    /// Spoilers, and all that lies in one or on a map inside one.
    pub places: Vec<bool>,
    /// Those that lie in such a place.
    pub maps: Vec<bool>,
    /// For each map, the floors on which nothing else is.
    pub floors: Vec<Vec<bool>>,
    /// Kinds of things that stand nowhere else.
    pub own: Vec<bool>,
}

private_debug!(MapSecrets);

/// None if the item has no maps. It takes also what breaks a rule.
pub fn map_secrets(story: &PublicStory) -> Option<MapSecrets> {
    let all = story.maps()?;
    let spoilers: HashSet<u16> = story
        .pieces()
        .filter(|piece| piece.spoiler)
        .map(|piece| piece.number)
        .collect();
    let is_spoiler = |place: &PublicMapPlace| match place {
        PublicMapPlace::Piece(number) => spoilers.contains(number),
        PublicMapPlace::Named(_) => false,
    };
    let known: Vec<(u16, &PublicMapPlace)> = (0..).zip(&all.places).collect();
    let from: HashSet<u16> = known
        .iter()
        .filter(|(_, place)| is_spoiler(place))
        .map(|(at, _)| *at)
        .collect();
    let lies = all.maps.iter().flat_map(|map| {
        let within = map.within.iter().map(|one| (one.place, one.inside));
        let on = map.spots.iter().map(|spot| spot.place);
        let on = on.chain(map.within.iter().map(|one| one.place));
        let here = map.inside.into_iter();
        let here = here.flat_map(move |inside| on.clone().map(move |place| (place, inside)));
        within.chain(here)
    });
    let mut hidden = all_in(from.clone(), lies);
    hidden.extend(from);
    let hides = |place: &u16| hidden.contains(place);

    let mut maps = Vec::new();
    let mut floors = Vec::new();
    let mut shown: HashSet<u16> = HashSet::new();
    for map in &all.maps {
        let is_hidden = map.inside.as_ref().is_some_and(hides);
        maps.push(is_hidden);
        let spots = map.spots.iter().map(|one| (Some(one.place), one.floor));
        let shapes = map.shapes.iter().map(|one| (one.belongs, one.floor));
        let things = map.things.iter().map(|one| (one.belongs, one.floor));
        let sown = map.sown.iter().map(|one| (one.belongs, one.floor));
        // As `StoryMap::secret_floors` has it.
        let mut open = HashSet::new();
        let mut secret = HashSet::new();
        for (belongs, floor) in spots.chain(shapes).chain(things).chain(sown) {
            match belongs {
                Some(place) if hidden.contains(&place) => secret.insert(floor),
                Some(_) => open.insert(floor),
                None => false,
            };
        }
        let is_secret = |floor: &u16| secret.contains(floor) && !open.contains(floor);
        let count = u16::try_from(map.floors.len()).unwrap_or(u16::MAX);
        floors.push((0..count).map(|floor| is_secret(&floor)).collect());
        if is_hidden {
            continue;
        }
        let shows = |belongs: &Option<u16>, floor: &u16| {
            !belongs.as_ref().is_some_and(hides) && !is_secret(floor)
        };
        let things = map.things.iter();
        let things = things.filter(|one| shows(&one.belongs, &one.floor));
        let things = things.map(|one| one.thing);
        let sown = map.sown.iter();
        let sown = sown.filter(|one| shows(&one.belongs, &one.floor));
        let sown = sown.flat_map(|one| one.mix.iter().map(|one| one.thing));
        shown.extend(things.chain(sown).filter_map(|thing| match thing {
            PublicThingKind::Own(number) => Some(number),
            PublicThingKind::App(_) => None,
        }));
    }
    Some(MapSecrets {
        places: known.iter().map(|(at, _)| hides(at)).collect(),
        maps,
        floors,
        own: (0..)
            .zip(&all.own)
            .map(|(at, _)| !shown.contains(&at))
            .collect(),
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
            open: true,
            room: None,
            part: false,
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
            "called": [{ "place": "loose:old oak", "name": "Old Oak" }, { "place": "loose:pantry", "name": "Pantry" },
                { "place": "loose:hushed ford", "name": "HUSHED ford" }],
            "thought_of": ["loose:old oak", "loose:pantry", "loose:hushed ford"],
            "suggested": ["loose:hushed ford"],
            "plain_left": ["loose:hushed ford"],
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
                MapPlace::loose("hushed ford"),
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
                names: Vec::new(),
                pictures: Vec::new(),
            }
        }

        fn publish(&self, pick: &MapPick) -> PublishedMaps {
            let mut numbers = Numbers::default();
            let mut made = publish_maps(self.whole(), pick, &[], &mut numbers).unwrap();
            // The page gives them the item's.
            for book in &mut made.story.books {
                book.name = "Coast".to_owned().into();
            }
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
                // An AI named it, and the user only kept it.
                ("HUSHED ford", PlaceSource::Story),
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
    fn whatever_a_place_is_called_the_item_can_be_shown_and_taken() {
        let mut told = told();
        // Nothing trims them, and the second is called as a loose place is.
        for (piece, name) in told
            .pieces
            .iter_mut()
            .zip(["Inn ", "old  oak", "Cave\u{a0}"])
        {
            piece.name = name.to_owned().into();
            piece.spoiler = false;
        }
        let mut pick = told.usual();
        pick.places.push(place(3));
        // `publish` checks it too.
        let made = told.publish(&pick);
        let named = |place: &PublicMapPlace| match place {
            PublicMapPlace::Named(name) => name.expose().clone(),
            PublicMapPlace::Piece(number) => {
                let mut pieces = made.story.pieces();
                let piece = pieces.find(|one| one.number == *number).unwrap();
                format!("piece {:?}", piece.name.expose())
            }
        };
        let mut names: Vec<_> = body(&made.story).places.iter().map(named).collect();
        names.sort();
        let expected = ["Cave", "Inn", "Old Oak", "Pantry", "piece \"old  oak\""];
        assert_eq!(names, expected);
        assert!(show_maps(&made.story, false).is_some());
        let into = MapTarget {
            story: id(0xaaaa),
            maps: &[],
            begun: false,
            loose: &[],
            same: &[],
            suggested: &[],
        };
        assert!(take(&made.story, into).1.is_ok());
    }

    #[test]
    fn names_on_the_ground_stay_unless_they_are_picked() {
        let mut told = told();
        told.maps[0].name = "HUSHED coast".to_owned().into();
        told.maps[0].floors[0].name = "HUSHED beach".to_owned().into();
        told.maps[0].shapes[0].name = "HUSHED river".to_owned().into();
        let offer = offer(told.whole(), first_map(STORY));
        let offered: Vec<_> = offer
            .names
            .iter()
            .map(|one| (&one.name[..], one.on))
            .collect();
        let first = |on, name| offered.contains(&(name, on));
        assert!(first(NamedPart::Floor, "HUSHED beach"));
        assert!(first(NamedPart::Ground, "HUSHED river"));
        // It belongs to a place, and goes only with that.
        let hill = offer.names.iter().find(|one| one.name == "HUSHED hill");
        assert_eq!(hill.unwrap().belongs, Some(place(3)));
        assert!(first(NamedPart::Map, "HUSHED rooms"));
        // The item has a name of its own.
        assert!(!offered.iter().any(|(name, _)| *name == "HUSHED coast"));

        let mut pick = told.usual();
        pick.inner = vec![id(20)];
        pick.places.push(MapPlace::loose("hushed attic"));
        let text = |pick: &MapPick| {
            let made = told.publish(pick);
            let maps = &body(&made.story).maps;
            assert_eq!((maps.len(), maps[0].shapes.len()), (2, 1));
            serde_json::to_string(maps).unwrap()
        };
        assert!(!text(&pick).contains("HUSHED"));
        pick.names = vec![[first_map(STORY), id(50)]];
        let one = text(&pick);
        assert!(one.contains("HUSHED river") && !one.contains("HUSHED beach"));
        // The same id on another map is something else.
        pick.names = vec![[id(20), id(50)]];
        assert!(!text(&pick).contains("HUSHED"));
        let all = offer.names.iter().map(|one| [one.map, one.id]);
        pick.names = all.collect();
        let all = text(&pick);
        for name in ["beach", "river", "rooms"] {
            assert!(all.contains(&format!("HUSHED {name}")), "{name}");
        }
        assert!(!all.contains("HUSHED hill") && !all.contains("HUSHED coast"));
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
        // The picture under the map stays here, and others get the drawing.
        assert_eq!(maps.maps[0].look, MapLook::Drawn);
        let (map, floor, picture) = (0, 0, id(80));
        let shows = true;
        let under = UnderFloor {
            map,
            floor,
            picture,
            shows,
        };
        assert_eq!(made.beside.under, [under]);
        assert!(!made.pictures.contains(&id(80)));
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
        assert_eq!(made.pictures.len(), 2);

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

    /// A cave that is a spoiler, with a crypt in it and a map of its own, on which there
    /// is a well with a map too. None of the others is marked.
    fn caves() -> Told {
        let (inn, cave, crypt) = (place(1), place(3), place(4));
        let well = MapPlace::loose("HUSHED well");
        let first = json!({
            "id": first_map(STORY), "name": "Saltmarsh",
            "floors": [{ "id": id(90), "name": "Ground" }, { "id": id(91), "name": "HUSHED deep" }],
            "spots": [{ "place": inn, "at": [500, 600], "floor": id(90) }, { "place": cave, "at": [9, 9], "floor": id(91) }],
            "within": [{ "place": crypt, "inside": cave }, { "place": "loose:hushed shelf", "inside": crypt }],
            "ways": [{ "from": inn, "to": cave }],
            "shapes": [{ "id": id(51), "ground": "room", "points": [[0, 0], [9, 9], [0, 9]], "name": "HUSHED hall", "form": "hushed",
                "floor": id(91), "belongs": crypt }],
            "things": [{ "id": id(41), "thing": { "own": id(31) }, "at": [3, 4], "floor": id(91), "belongs": crypt }],
            "own": [{ "id": id(31), "name": "HUSHED altar", "made": { "form": { "form": "stone", "colours": [], "size": 100, "tall": 100 } } }],
            "called": [{ "place": "loose:hushed shelf", "name": "HUSHED shelf" }, { "place": "loose:hushed well", "name": "HUSHED well" },
                { "place": "loose:hushed gate", "name": "HUSHED gate" }],
            "thought_of": ["loose:hushed shelf", "loose:hushed well"],
        });
        let inside = json!({
            "id": id(20), "name": "HUSHED halls", "inside": cave,
            "spots": [{ "place": well, "at": [5, 5], "floor": id(0) }],
            "shapes": [{ "id": id(52), "ground": "water", "points": [[0, 0], [9, 9]], "line": true, "name": "HUSHED stream", "floor": id(0) }],
        });
        let deeper = json!({
            "id": id(21), "name": "HUSHED depths", "inside": well,
            "spots": [{ "place": "loose:hushed gate", "at": [5, 5], "floor": id(0) }],
        });
        Told {
            maps: [first, inside, deeper]
                .into_iter()
                .map(|map| serde_json::from_value(map).unwrap())
                .collect(),
            places: [
                inn,
                cave,
                crypt,
                well,
                MapPlace::loose("hushed shelf"),
                MapPlace::loose("hushed gate"),
            ]
            .map(known)
            .into(),
            ways: Vec::new(),
            pieces: vec![
                piece(1, "The Inn", ""),
                Piece {
                    spoiler: true,
                    ..piece(3, "HUSHED cave", "")
                },
                piece(4, "HUSHED crypt", "HUSHED about the crypt"),
            ],
        }
    }

    #[test]
    fn what_lies_in_a_spoiler_is_one_all_the_way_in() {
        let told = caves();
        let offered = offer(told.whole(), first_map(STORY));
        let found: Vec<_> = offered
            .places
            .iter()
            .map(|one| (&one.name[..], one.source, one.in_spoiler))
            .collect();
        assert_eq!(
            found,
            [
                ("The Inn", PlaceSource::Own, false),
                ("HUSHED cave", PlaceSource::Spoiler, false),
                ("HUSHED crypt", PlaceSource::Spoiler, true),
                ("HUSHED shelf", PlaceSource::Spoiler, true),
                ("HUSHED well", PlaceSource::Spoiler, true),
                // Whoever looks at the names out of the story sees that beside it.
                ("HUSHED gate", PlaceSource::Story, true),
            ]
        );
        assert!(!offered.in_spoiler);

        let pick = MapPick {
            map: first_map(STORY),
            inner: vec![id(20), id(21)],
            places: offered.places.iter().map(|one| one.place.clone()).collect(),
            texts: vec![place(4)],
            ways: offered.ways.iter().map(|way| way.between.clone()).collect(),
            names: offered.names.iter().map(|one| [one.map, one.id]).collect(),
            pictures: Vec::new(),
        };
        let made = told.publish(&pick);
        assert_eq!(body(&made.story).maps.len(), 3);
        let secrets = map_secrets(&made.story).unwrap();
        assert_eq!(secrets.places, [false, true, true, true, true, true]);
        assert_eq!(secrets.maps, [false, true, true]);
        assert_eq!(secrets.floors, [vec![false, true], vec![true], vec![true]]);
        assert_eq!(secrets.own, [true]);

        // No name of any of it and no sign without asking, and all of it with asking.
        let shown = show_maps(&made.story, false).unwrap();
        let json = serde_json::to_string(&shown).unwrap();
        assert!(!json.to_lowercase().contains("hushed"), "{json}");
        assert!(shown.spoilers && shown.names.len() == 1);
        let [map] = &shown.atlas.maps[..] else {
            panic!("another map shows")
        };
        assert_eq!((map.spots.len(), map.floors.len()), (1, 1));
        assert!(map.within.is_empty() && map.ways.is_empty() && !map.somewhere && !map.cut);
        assert!(map.shapes.is_empty() && map.things.is_empty() && shown.atlas.own.is_empty());
        let shown = show_maps(&made.story, true).unwrap();
        assert_eq!((shown.names.len(), shown.atlas.maps.len()), (6, 3));
        let json = serde_json::to_string(&shown).unwrap();
        for name in [
            "cave", "crypt", "shelf", "well", "gate", "halls", "depths", "deep", "altar",
        ] {
            assert!(json.contains(&format!("HUSHED {name}")), "{name}");
        }

        // On its own, the map of the cave is no secret, and the user is told so.
        let alone = offer(told.whole(), id(20));
        assert!(alone.in_spoiler);
        assert!(alone.places.iter().all(|one| !one.in_spoiler));
    }

    #[test]
    fn places_in_a_circle_are_worked_out_too() {
        let told = caves();
        let mut pick = told.usual();
        pick.places = told.places.iter().map(|one| one.place.clone()).collect();
        let mut made = told.publish(&pick);
        let PublicBody::Map(maps) = &mut made.story.body else {
            panic!("no map")
        };
        let (place, inside) = (1, 2);
        maps.maps[0].within.push(PublicWithin { place, inside });
        maps.maps[0].inside = Some(2);
        // No honest server sends this, and nothing of it is drawn.
        assert!(made.story.check(true, 0).is_err());
        let secrets = map_secrets(&made.story).unwrap();
        assert!(secrets.places.iter().all(|one| *one) && secrets.maps[0]);
    }

    /// Everything that a stranger's item may hold.
    #[test]
    fn a_heavy_map_of_a_stranger_stays_a_small_drawing() {
        let mask = MapMask::of(128, |x, y| (x + y) % 2 == 0);
        let shape = |n: u128, mask: Option<MapMask>| MapShape {
            id: id(1_000 + n),
            ground: Some(MapGround::Water),
            points: Vec::new(),
            mask,
            line: false,
            width: 0,
            height: 0,
            name: Private::default(),
            form: Private::default(),
            colour: Private::default(),
            theme: Private::default(),
            floor: Uuid::nil(),
            belongs: None,
        };
        let heavy = |shapes: u32| {
            let shapes = (0..shapes).map(|n| shape(n.into(), mask.clone()));
            let mut told = told();
            told.maps = vec![StoryMap {
                shapes: shapes.collect(),
                ..StoryMap::new(first_map(STORY), "Lake".to_owned().into())
            }];
            told
        };
        let made = heavy(MAP_LIMITS.masks);
        let made = made.publish(&made.usual());
        let shown = show_maps(&made.story, true).unwrap();
        assert!(shown.atlas.maps[0].cut);
        assert!(serde_json::to_string(&shown).unwrap().len() < 5_000_000);
        // One more is refused before anything of it is drawn, and by the server too.
        let heavy = heavy(MAP_LIMITS.masks + 1);
        let pick = heavy.usual();
        let made = publish_maps(heavy.whole(), &pick, &[], &mut Numbers::default()).unwrap();
        assert!(made.story.check(true, 0).is_err());
        assert!(show_maps(&made.story, true).is_none());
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
    fn a_scene_takes_its_map_along_with_the_ticked_lore_and_no_other() {
        let told = told();
        let book: Book = serde_json::from_value(serde_json::json!({
            "id": id(0x500), "name": "The coast", "summary": "", "picture": null, "tags": [],
            "creator": "", "look_back": null, "kept": {}
        }))
        .unwrap();
        let scene: Scene =
            serde_json::from_value(serde_json::json!({ "id": id(0x502), "name": "Low tide" }))
                .unwrap();
        // One of the three places, and something that is on no map.
        let salt = Piece {
            id: id(0x501),
            name: "Salt".to_owned().into(),
            ..told.pieces[0].clone()
        };
        let lore = [told.pieces[0].clone(), salt];
        let books = [(&book, &lore[..])];
        let what = crate::library::ToPublish::Scene(&scene, &[]);
        let made = crate::library::prepare(what, &books, &[], &[], &[], Numbers::default());
        let mut made = made.unwrap();
        let before = made.story.clone();
        let mut pick = told.usual();
        pick.places.push(place(3));
        publish_with_scene(told.whole(), &pick, &[], &mut made).unwrap();
        for book in &mut made.story.books[1..] {
            book.name = "Places on the map".to_owned().into();
        }
        made.story.check(true, made.pictures.len()).unwrap();

        let maps = made.story.maps().unwrap();
        let number = |wanted: u128| made.numbers.known(id(wanted)).unwrap();
        let has = |place: &PublicMapPlace| maps.places.contains(place);
        assert!(has(&PublicMapPlace::Piece(number(1))));
        // Its lorebook stays, and so does what is written there.
        assert!(has(&PublicMapPlace::Named("Mill".to_owned().into())));
        // Only a piece can say that it is a spoiler, so its name comes in one.
        assert!(has(&PublicMapPlace::Piece(number(3))));
        let [coast, others] = &made.story.books[..] else {
            panic!("{} books", made.story.books.len());
        };
        let [cave] = &others.pieces[..] else {
            panic!("{} pieces", others.pieces.len());
        };
        assert!(cave.spoiler && cave.sections.is_empty() && cave.number == number(3));
        let json = serde_json::to_string(&made.story).unwrap();
        assert!(!json.contains("about the mill") && !json.contains("about the cave"));
        assert!(!json.contains("0000-0000"));

        assert!(show_maps(&made.story, false).unwrap().spoilers);
        let secrets = map_secrets(&made.story).unwrap();
        assert_eq!(secrets.places.iter().filter(|one| **one).count(), 1);

        // The scene itself and its lorebook are as without the map.
        assert_eq!(*coast, before.books[0]);
        if let PublicBody::Scene(scene) = &mut made.story.body {
            scene.map = None;
        }
        assert_eq!(made.story.body, before.body);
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
            suggested: &[],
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
    fn what_an_ai_wrote_or_named_stays_so_in_another_story() {
        let mut told = told();
        for piece in &mut told.pieces {
            piece.drafted_from_private = piece.id != id(2);
        }
        let mut pick = told.usual();
        // Its text goes, that of the inn stays, and the cave is a spoiler.
        pick.places
            .extend([place(3), MapPlace::loose("hushed ford")]);
        let bare = told.publish(&pick);
        pick.texts = vec![place(1)];
        let made = told.publish(&pick);
        let names = |made: &PublishedMaps| -> [Vec<String>; 2] {
            let places = &body(&made.story).places;
            let beside = &made.beside;
            let pieces = made.story.pieces();
            let drafted = pieces.filter(|one| beside.drafted.contains(&one.number));
            let suggested = beside.suggested.iter();
            let suggested = suggested.map(|at| match &places[usize::from(*at)] {
                PublicMapPlace::Named(name) => name.expose().clone(),
                PublicMapPlace::Piece(_) => panic!("a piece has its own mark"),
            });
            [
                drafted.map(|one| one.name.expose().clone()).collect(),
                suggested.collect(),
            ]
        };
        let own = |names: &[&str]| {
            names
                .iter()
                .map(|one| (*one).to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            names(&bare),
            [own(&["HUSHED cave"]), own(&["The Inn", "HUSHED ford"])]
        );
        assert_eq!(
            names(&made),
            [own(&["The Inn", "HUSHED cave"]), own(&["HUSHED ford"])]
        );
        // Nothing of it is in what others would get.
        let json = serde_json::to_string(&made.story).unwrap();
        assert!(!json.contains("drafted") && !json.contains("suggested"));

        let story = id(0xaaaa);
        let into = MapTarget {
            story,
            maps: &[],
            begun: false,
            loose: &[],
            same: &[],
            suggested: &made.beside.suggested,
        };
        let map = take(&made.story, into).1.unwrap().maps.remove(0);
        assert_eq!(map.suggested, [MapPlace::loose("hushed ford")]);
        assert!(map.thought_of.contains(&map.suggested[0]));
        // The same under a new name, where the story has one of that name.
        let loose = [MapPlace::loose("hushed ford")];
        let into = MapTarget {
            begun: true,
            loose: &loose,
            ..into
        };
        let maps = take(&made.story, into).1.unwrap().maps;
        let suggested = maps.iter().flat_map(|map| &map.suggested);
        assert!(suggested.eq(&[MapPlace::loose("hushed ford (2)")]));
        // From there it goes to nobody by itself either.
        let there = WholeMaps {
            story,
            maps: std::slice::from_ref(&map),
            places: &[known(MapPlace::loose("hushed ford"))],
            ways: &[],
            ..told.whole()
        };
        let offer = offer(there, map.id);
        let ford = offer.places.iter().find(|one| one.name == "HUSHED ford");
        assert_eq!(ford.unwrap().source, PlaceSource::Story);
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
            suggested: &[],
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
