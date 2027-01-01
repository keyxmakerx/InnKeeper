use inn_protocol::{MapHome, MapMade};

use super::*;
use crate::map::{KnownPlace, draw_to_change};

const STORY: Uuid = Uuid::from_u128(1);

fn id(number: u128) -> Uuid {
    Uuid::from_u128(number)
}

fn place(name: &str) -> MapPlace {
    MapPlace::loose(name)
}

fn known(names: &[&str]) -> Vec<KnownPlace> {
    let known = |name: &&str| KnownPlace {
        place: place(name),
        near: None,
        been: true,
        open: true,
        room: None,
        part: false,
    };
    names.iter().map(known).collect()
}

/// A story, as the page has it: what is stored, and who knows what.
struct Page {
    settings: MapSettings,
    maps: Vec<StoryMap>,
    known: Vec<KnownPlace>,
    map: Uuid,
}

impl Page {
    fn new(names: &[&str]) -> Self {
        Self {
            settings: MapSettings::default(),
            maps: Vec::new(),
            known: known(names),
            map: first_map(STORY),
        }
    }

    fn seen(&self) -> Atlas {
        draw_to_change(STORY, 7, &self.maps, &self.known, &[])
    }

    fn change(&mut self, steps: &[MapStep]) -> Vec<(u32, MapRefusal)> {
        let seen = self.seen();
        let changed = change(STORY, &self.settings, &self.maps, &seen, self.map, steps);
        for map in changed.maps {
            map.check().unwrap();
            self.maps.retain(|old| old.id != map.id);
            self.maps.push(map);
        }
        self.settings = changed.settings;
        changed.refused
    }

    fn done(&mut self, steps: &[MapStep]) {
        assert_eq!(self.change(steps), []);
    }

    fn stored(&self) -> &StoryMap {
        self.maps.iter().find(|map| map.id == self.map).unwrap()
    }

    fn at(&self, name: &str) -> MapPoint {
        self.seen().stands(&place(name)).unwrap().1.at
    }

    fn area(&self, id: Uuid) -> Area {
        let mut shapes = self.stored().shapes.iter();
        Area::of(&shapes.find(|shape| shape.id == id).unwrap().points)
    }

    fn doors(&self) -> Vec<Uuid> {
        let atlas = self.seen();
        let ground = atlas.maps.iter().find(|ground| ground.map == self.map);
        let things = ground.unwrap().things.iter();
        things
            .filter(|thing| thing.thing == MapThingKind::Door)
            .map(|thing| thing.id)
            .collect()
    }

    fn knows(&mut self, name: &str) {
        self.known.extend(known(&[name]));
    }
}

fn put(name: &str, at: MapWhere) -> MapStep {
    MapStep::Place {
        place: place(name),
        at,
        floor: Uuid::nil(),
    }
}

fn room(number: u128, name: &str, at: MapWhere) -> MapStep {
    MapStep::Ground {
        id: id(number),
        ground: MapGround::Room,
        size: MapSize::Usual,
        place: Some(place(name)),
        at,
        floor: Uuid::nil(),
    }
}

fn at(name: &str) -> MapItem {
    MapItem::Place(place(name))
}

fn paint(number: u128, ground: Option<MapGround>, colour: &str, points: &[(u16, u16)]) -> MapStep {
    MapStep::Paint {
        id: id(number),
        paint: MapPaint {
            ground,
            form: String::new(),
            colour: colour.to_owned(),
            wipe: false,
        },
        area: MapArea::Stroke {
            points: points.iter().map(|(x, y)| MapPoint(*x, *y)).collect(),
            width: 300,
        },
        floor: Uuid::nil(),
        belongs: None,
    }
}

fn wiped(step: MapStep) -> MapStep {
    match step {
        MapStep::Paint {
            id,
            paint,
            area: MapArea::Stroke { points, width },
            floor,
            belongs,
        } => MapStep::Paint {
            id,
            paint: MapPaint {
                wipe: true,
                ..paint
            },
            area: MapArea::Stroke {
                points,
                width: width * 2,
            },
            floor,
            belongs,
        },
        other => other,
    }
}

fn thing(number: u128, at: MapWhere) -> MapStep {
    MapStep::Thing {
        id: id(number),
        thing: MapThingKind::Seat,
        form: String::new(),
        at,
        floor: Uuid::nil(),
    }
}

#[test]
fn the_first_change_moves_nothing_else() {
    let mut page = Page::new(&["inn", "mill", "well"]);
    let before = [page.at("inn"), page.at("well")];
    page.done(&[MapStep::Move {
        item: at("mill"),
        to: MapWhere::Exactly(MapPoint(3000, 3000)),
    }]);
    assert_eq!(page.at("mill"), MapPoint(3000, 3000));
    assert_eq!([page.at("inn"), page.at("well")], before);
    assert_eq!(page.stored().spots.len(), 3);
    // Nothing to do, nothing to save.
    let seen = page.seen();
    let same = change(STORY, &page.settings, &page.maps, &seen, page.map, &[]);
    assert!(same.maps.is_empty());
}

#[test]
fn a_new_place_finds_a_free_spot_where_it_was_asked_for() {
    let mut page = Page::new(&["well"]);
    page.done(&[put("well", MapWhere::Exactly(MapPoint(2000, 2000)))]);
    for (name, side) in [
        ("north", MapSide::North),
        ("north too", MapSide::North),
        ("east", MapSide::East),
        ("south west", MapSide::SouthWest),
    ] {
        page.knows(name);
        page.done(&[put(name, MapWhere::Side(at("well"), side))]);
    }
    let [north, too, east, west] =
        ["north", "north too", "east", "south west"].map(|name| page.at(name));
    assert!(north.1 < 1800 && north.0.abs_diff(2000) < 300);
    assert!(too.1 < 1800 && too != north);
    assert!(east.0 > 2300 && east.1.abs_diff(2000) < 300);
    assert!(west.0 < 2000 && west.1 > 2000);
    let spots: Vec<_> = page.stored().spots.iter().map(|spot| spot.at).collect();
    for (n, one) in spots.iter().enumerate() {
        for other in &spots[n + 1..] {
            let apart = (one.0.abs_diff(other.0), one.1.abs_diff(other.1));
            assert!(apart.0 >= 400 || apart.1 >= 300, "{apart:?}");
        }
    }
}

#[test]
fn rooms_stand_wall_to_wall_and_get_their_doors() {
    let names = ["a", "b", "c", "d"];
    let mut page = Page::new(&names);
    let steps: Vec<_> = (1..)
        .zip(names)
        .map(|(n, name)| room(n, name, MapWhere::Anywhere))
        .collect();
    page.done(&steps);
    let areas: Vec<_> = (1..=4).map(|n| page.area(id(n))).collect();
    let touching = |one: &Area, other: &Area| crate::map::room::shared_wall(*one, *other).is_some();
    let pairs = |n: usize| {
        areas
            .iter()
            .filter(|other| touching(&areas[n], other))
            .count()
    };
    assert!((0..4).all(|n| pairs(n) > 0));
    assert!(page.doors().len() >= 3);
    for (name, area) in names.iter().zip(&areas) {
        assert_eq!(page.at(name), area.middle());
    }

    // Take one door off, and it stays away until the two are joined again.
    let door = page.doors()[0];
    let before = page.doors().len();
    page.done(&[MapStep::TakeOff {
        item: MapItem::Thing(door),
    }]);
    assert_eq!(page.doors().len(), before - 1);
    let way = page.stored().ways[0].clone();
    page.done(&[MapStep::Join {
        from: way.from,
        to: way.to,
        bends: Vec::new(),
    }]);
    assert_eq!(page.doors().len(), before);
    // Moved by hand, there is one and not two.
    let atlas = page.seen();
    let mut things = atlas.maps[0].things.iter();
    let MapPoint(x, y) = things.find(|thing| thing.id == door).unwrap().at;
    page.done(&[MapStep::Move {
        item: MapItem::Thing(door),
        to: MapWhere::Exactly(MapPoint(x + 30, y + 30)),
    }]);
    assert_eq!(page.doors().iter().filter(|one| **one == door).count(), 1);
    assert_eq!(page.doors().len(), before);
}

#[test]
fn a_room_takes_along_what_is_in_it() {
    let mut page = Page::new(&["hall", "cellar", "hatch"]);
    page.done(&[
        room(1, "hall", MapWhere::Exactly(MapPoint(1000, 1000))),
        room(2, "cellar", MapWhere::Exactly(MapPoint(3000, 3000))),
        thing(3, MapWhere::In(at("hall"))),
        thing(4, MapWhere::Beside(MapItem::Thing(id(3)))),
        thing(5, MapWhere::Beside(at("cellar"))),
        put("hatch", MapWhere::Exactly(MapPoint(1100, 1100))),
    ]);
    let hall = page.area(id(1));
    let things =
        |page: &Page| -> Vec<MapPoint> { page.stored().things.iter().map(|one| one.at).collect() };
    let before = things(&page);
    assert!(hall.holds(before[0]) && hall.holds(before[1]));
    assert!(page.area(id(2)).holds(before[2]));

    // The hatch is not known any more, and moves along all the same.
    page.known.pop();
    page.done(&[MapStep::Move {
        item: at("hall"),
        to: MapWhere::Exactly(MapPoint(1500, 2000)),
    }]);
    assert_eq!(page.at("hall"), MapPoint(1500, 2000));
    let after = things(&page);
    assert_eq!(
        (after[0].0, after[0].1),
        (before[0].0 + 500, before[0].1 + 1000)
    );
    assert_eq!(after[2], before[2]);
    page.knows("hatch");
    assert_eq!(page.at("hatch"), MapPoint(1600, 2100));

    // Close to the other one it snaps to it, and pulled at a corner too.
    let cellar = page.area(id(2));
    page.done(&[MapStep::Move {
        item: MapItem::Shape(id(1)),
        to: MapWhere::Exactly(point(cellar.left - 360 - 50, 3000 + 60)),
    }]);
    let hall = page.area(id(1));
    assert_eq!((hall.right, hall.top), (cellar.left, cellar.top));
    assert_eq!(page.doors().len(), 1);
    page.done(&[MapStep::Stretch {
        shape: id(2),
        wide: 1000,
        high: 100,
    }]);
    let cellar = page.area(id(2));
    assert_eq!((cellar.wide(), cellar.high()), (1000, 200));
    assert!(cellar.holds(page.at("cellar")));
}

#[test]
fn nothing_hidden_can_be_named_or_noticed() {
    let mut page = Page::new(&["inn", "cave"]);
    page.done(&[
        put("inn", MapWhere::Exactly(MapPoint(2000, 2000))),
        room(1, "cave", MapWhere::Exactly(MapPoint(2600, 2000))),
        MapStep::Look {
            item: MapItem::Shape(id(1)),
            looks: MapLooks {
                name: Some("lair".to_owned()),
                ..MapLooks::default()
            },
        },
    ]);
    let mut without = Page::new(&["inn"]);
    without.done(&[put("inn", MapWhere::Exactly(MapPoint(2000, 2000)))]);
    page.known.pop();
    let unknown = |n| (n, MapRefusal::Unknown);
    let refused = page.change(&[
        MapStep::TakeOff { item: at("cave") },
        MapStep::TakeOff {
            item: MapItem::Shape(id(1)),
        },
        put("mill", MapWhere::Beside(at("cave"))),
        MapStep::Join {
            from: place("inn"),
            to: place("cave"),
            bends: Vec::new(),
        },
    ]);
    assert_eq!(refused, [0, 1, 2, 3].map(unknown));
    // A new place lands on the same spot, with the cave or without it.
    for page in [&mut page, &mut without] {
        page.knows("mill");
        page.done(&[put("mill", MapWhere::Side(at("inn"), MapSide::East))]);
    }
    assert_eq!(page.at("mill"), without.at("mill"));
    // The brush does not touch it either.
    page.done(&[wiped(paint(
        2,
        Some(MapGround::Water),
        "",
        &[(0, 2000), (4095, 2000)],
    ))]);
    assert_eq!(page.stored().shapes.len(), 1);
}

#[test]
fn strokes_become_one_wood_and_can_be_wiped() {
    let growth = Some(MapGround::Growth);
    let mut page = Page::new(&["inn", "hall"]);
    page.done(&[
        room(9, "hall", MapWhere::Exactly(MapPoint(3500, 3500))),
        paint(1, growth, "", &[(500, 500), (1500, 500)]),
        paint(2, growth, "", &[(1500, 500), (1500, 1500)]),
        // Apart from it, in another colour, and only a colour on top.
        paint(3, growth, "", &[(3000, 500)]),
        paint(4, growth, "#8a5cd1", &[(500, 600)]),
        paint(5, None, "red", &[(1500, 1000)]),
        // In the room it lies on the floor of it.
        paint(6, Some(MapGround::Water), "", &[(3500, 3500)]),
    ]);
    let ids =
        |page: &Page| -> Vec<Uuid> { page.stored().shapes.iter().map(|one| one.id).collect() };
    assert_eq!(ids(&page), [1, 3, 4, 5, 9, 6].map(id));
    let wood = page.stored().shapes[0].mask.clone().unwrap();
    assert!(wood.covers(1000 / 32, 500 / 32) && wood.covers(1500 / 32, 1400 / 32));

    // The rubber for colour leaves the wood, and the one for ground takes all.
    let across = &[(1500, 0), (1500, 4095)];
    page.done(&[wiped(paint(7, None, "", across))]);
    assert_eq!(ids(&page), [1, 3, 4, 9, 6].map(id));
    page.done(&[wiped(paint(7, growth, "", &[(0, 550), (4095, 550)]))]);
    let wood = page.stored().shapes[0].mask.clone().unwrap();
    assert!(!wood.covers(1000 / 32, 500 / 32) && wood.covers(1500 / 32, 1400 / 32));
    assert_eq!(page.stored().shapes.len(), 3);
    // It moves and grows as a whole, and leaves nothing behind.
    page.done(&[MapStep::Move {
        item: MapItem::Shape(id(1)),
        to: MapWhere::Exactly(MapPoint(300, 3000)),
    }]);
    let mask = page.stored().shapes[0].mask.clone().unwrap();
    assert_eq!((mask.left, mask.wide), (4, wood.wide));
    page.done(&[MapStep::Stretch {
        shape: id(1),
        wide: 1200,
        high: 400,
    }]);
    let mask = page.stored().shapes[0].mask.clone().unwrap();
    assert!(mask.wide.abs_diff(1200 / 32) < 2 && mask.left == 4);
    let nothing = MapStep::Paint {
        id: id(8),
        paint: MapPaint {
            ground: None,
            form: String::new(),
            colour: String::new(),
            wipe: false,
        },
        area: MapArea::Stroke {
            points: vec![MapPoint(1, 1)],
            width: 100,
        },
        floor: Uuid::nil(),
        belongs: None,
    };
    assert_eq!(page.change(&[nothing]), [(0, MapRefusal::Impossible)]);
}

#[test]
fn a_place_can_be_taken_off_come_back_and_get_another_name() {
    let mut page = Page::new(&["inn", "mill", "nook"]);
    page.settings.homes = vec![MapHome {
        who: id(5),
        place: place("mill"),
    }];
    page.done(&[
        room(1, "mill", MapWhere::Anywhere),
        MapStep::Inside {
            place: place("nook"),
            inside: place("mill"),
        },
        MapStep::Join {
            from: place("inn"),
            to: place("mill"),
            bends: vec![MapPoint(1, 1)],
        },
        thing(2, MapWhere::Beside(at("mill"))),
        MapStep::Belongs {
            item: MapItem::Thing(id(2)),
            place: Some(place("mill")),
        },
    ]);
    assert_eq!(page.at("nook"), page.at("mill"));
    let circle = MapStep::Inside {
        place: place("mill"),
        inside: place("nook"),
    };
    assert_eq!(page.change(&[circle]), [(0, MapRefusal::Impossible)]);

    let piece = MapPlace::Piece(id(77));
    page.done(&[MapStep::Become {
        place: place("mill"),
        now: piece.clone(),
    }]);
    let json = serde_json::to_string(page.stored()).unwrap();
    assert!(!json.contains("mill"));
    assert_eq!(page.settings.homes[0].place, piece);
    page.known[1].place = piece.clone();
    let seen = page.seen();
    let ground = &seen.maps[0];
    assert_eq!(
        (ground.ways.len(), ground.within.len(), ground.things.len()),
        (1, 1, 1)
    );

    page.done(&[MapStep::TakeOff {
        item: MapItem::Place(piece.clone()),
    }]);
    let seen = page.seen();
    assert!(seen.stands(&piece).is_none());
    let ground = &seen.maps[0];
    assert_eq!(
        (ground.shapes.len(), ground.things.len(), ground.ways.len()),
        (0, 0, 0)
    );
    // What was in it is on the map now.
    assert!(seen.stands(&place("nook")).is_some());
    page.done(&[MapStep::Place {
        place: piece.clone(),
        at: MapWhere::Part(MapSide::NorthWest),
        floor: Uuid::nil(),
    }]);
    let (_, standing) = page.seen().stands(&piece).map(|(_, at)| ((), at)).unwrap();
    assert!(standing.at.0 < 1500 && standing.at.1 < 1500);
}

#[test]
fn floors_can_be_added_copied_and_taken_off() {
    let mut page = Page::new(&["hall", "attic"]);
    let floor = |number, beside, above| MapStep::Floor {
        id: id(number),
        name: "x".to_owned(),
        beside,
        above,
    };
    page.done(&[
        room(1, "hall", MapWhere::Exactly(MapPoint(1000, 1000))),
        thing(2, MapWhere::In(at("hall"))),
        floor(50, Uuid::nil(), true),
        floor(51, Uuid::nil(), false),
        MapStep::CopyFloor {
            floor: Uuid::nil(),
            id: id(52),
        },
        MapStep::Stairs {
            id: id(3),
            kind: MapStairsKind::Stairs,
            at: MapWhere::Beside(at("hall")),
            floors: vec![Uuid::nil(), id(50)],
        },
        MapStep::Place {
            place: place("attic"),
            at: MapWhere::Anywhere,
            floor: id(50),
        },
    ]);
    let floors =
        |page: &Page| -> Vec<Uuid> { page.stored().floors.iter().map(|one| one.id).collect() };
    assert_eq!(floors(&page), [id(51), Uuid::nil(), id(52), id(50)]);
    let on = |page: &Page, floor| {
        let map = page.stored();
        let shapes = map.shapes.iter().filter(|one| one.floor == floor).count();
        (
            shapes,
            map.things.iter().filter(|one| one.floor == floor).count(),
        )
    };
    assert_eq!(
        (on(&page, Uuid::nil()), on(&page, id(52))),
        ((1, 1), (1, 1))
    );
    // Also those with nothing on them yet.
    assert_eq!(page.seen().maps[0].floors.len(), 4);

    page.done(&[MapStep::TakeOffFloor { floor: id(50) }]);
    assert_eq!(page.seen().stands(&place("attic")).unwrap().1.floor, id(52));
    assert!(page.stored().stairs.is_empty());
    let mut flat = Page::new(&["hall"]);
    let only = MapStep::TakeOffFloor { floor: Uuid::nil() };
    assert_eq!(flat.change(&[only]), [(0, MapRefusal::Impossible)]);
}

#[test]
fn taking_a_floor_off_brings_up_no_hidden_one() {
    let floor = |number: u128, above| MapStep::Floor {
        id: id(number),
        name: format!("floor {number}"),
        beside: Uuid::nil(),
        above,
    };
    let on = |name: &str, number: u128| MapStep::Place {
        place: place(name),
        at: MapWhere::Anywhere,
        floor: id(number),
    };
    let mut page = Page::new(&["hall", "crypt", "nest"]);
    page.done(&[
        put("hall", MapWhere::Anywhere),
        floor(50, false),
        floor(60, true),
        on("crypt", 50),
        on("nest", 60),
    ]);
    let off = |floor| [MapStep::TakeOffFloor { floor }];
    let whole = page.maps.clone();

    // One hidden below and one above: this is the only floor that anybody sees.
    page.known = known(&["hall"]);
    let refused = page.change(&off(Uuid::nil()));
    assert_eq!(refused, [(0, MapRefusal::Impossible)]);

    // Only the one below is hidden, so the hall goes up.
    page.known = known(&["hall", "nest"]);
    page.done(&off(Uuid::nil()));
    let seen = page.seen();
    assert_eq!(seen.stands(&place("hall")).unwrap().1.floor, id(60));
    assert_eq!(seen.maps[0].floors.len(), 1);
    // What is new does not go down there either, and stays once the crypt shows.
    page.knows("mill");
    assert_eq!(page.seen().maps[0].floors.len(), 1);
    page.done(&[MapStep::NameFloor {
        floor: id(60),
        name: "loft".to_owned(),
    }]);
    page.knows("crypt");
    assert_eq!(page.seen().stands(&place("mill")).unwrap().1.floor, id(60));

    // Only the one above is hidden, so the hall goes down.
    page.maps = whole.clone();
    page.known = known(&["hall", "crypt"]);
    page.done(&off(Uuid::nil()));
    let seen = page.seen();
    assert_eq!(seen.stands(&place("hall")).unwrap().1.floor, id(50));
    assert_eq!(seen.maps[0].floors.len(), 1);

    // Another device took off the floor that the hall is on.
    page.maps = whole;
    page.maps[0].floors.retain(|floor| !floor.id.is_nil());
    page.known = known(&["hall", "nest"]);
    assert_eq!(page.seen().maps[0].floors.len(), 1);
    page.done(&[MapStep::NameFloor {
        floor: id(60),
        name: "loft".to_owned(),
    }]);
    let hall = page.stored().spots.iter();
    let hall = hall.clone().find(|spot| spot.place == place("hall"));
    assert_eq!(hall.unwrap().floor, id(60));
}

/// The ground floor of the house has the same id as the hidden one of the town.
#[test]
fn a_house_with_a_map_does_not_show_a_hidden_floor_of_the_town() {
    let mut page = Page::new(&["den", "mill"]);
    page.done(&[
        put("den", MapWhere::Anywhere),
        MapStep::Floor {
            id: id(60),
            name: "street".to_owned(),
            beside: Uuid::nil(),
            above: true,
        },
        MapStep::Place {
            place: place("mill"),
            at: MapWhere::Anywhere,
            floor: id(60),
        },
        MapStep::MapOf {
            place: place("mill"),
            id: id(30),
            name: String::new(),
        },
    ]);
    page.known = known(&["mill"]);
    assert_eq!(page.seen().maps.len(), 2);
    let refused = page.change(&[MapStep::TakeOffFloor { floor: id(60) }]);
    assert_eq!(refused, [(0, MapRefusal::Impossible)]);
}

#[test]
fn a_picture_lies_under_one_floor_and_a_copy_does_not_take_it() {
    let mut page = Page::new(&["hall"]);
    let under = |floor, picture| MapStep::Picture { floor, picture };
    page.done(&[
        under(Uuid::nil(), Some(id(7))),
        MapStep::CopyFloor {
            floor: Uuid::nil(),
            id: id(50),
        },
    ]);
    let pictures = |page: &Page| -> Vec<_> {
        let floors = page.stored().floors.iter();
        floors.map(|floor| floor.picture).collect()
    };
    assert_eq!(pictures(&page), [Some(id(7)), None]);
    page.done(&[under(Uuid::nil(), None)]);
    assert_eq!(pictures(&page), [None, None]);
    let refused = page.change(&[under(id(99), Some(id(7)))]);
    assert_eq!(refused, [(0, MapRefusal::Unknown)]);
}

#[test]
fn ground_reaches_no_further_than_its_box() {
    let mut page = Page::new(&["hall"]);
    page.done(&[paint(
        1,
        Some(MapGround::Growth),
        "",
        &[(900, 900), (1700, 1300)],
    )]);
    let painted = page.stored().shapes[0].clone();
    let line = |width, points: &[(u16, u16)]| MapShape {
        line: true,
        width,
        mask: None,
        points: points.iter().map(|(x, y)| MapPoint(*x, *y)).collect(),
        ..painted.clone()
    };
    let area = MapShape {
        line: false,
        ..line(0, &[(1000, 1000), (2010, 1007), (1500, 1999)])
    };
    let across = [(700, 700), (1900, 1010)];
    let all = [
        painted.clone(),
        line(0, &across),
        line(1, &across),
        line(400, &across),
        area,
    ];
    for shape in all {
        let cells = Cells::of(&shape).area().unwrap();
        let most = ground_box(&shape);
        assert!(most.left <= cells.left && most.right >= cells.right);
        assert!(most.top <= cells.top && most.bottom >= cells.bottom);
    }
}

#[test]
fn a_place_gets_a_map_and_a_map_gets_a_world_around_it() {
    let mut page = Page::new(&["inn", "kitchen", "mill"]);
    let map_of = |number, name: &str| MapStep::MapOf {
        place: place(name),
        id: id(number),
        name: name.to_owned(),
    };
    page.done(&[
        MapStep::Inside {
            place: place("kitchen"),
            inside: place("inn"),
        },
        MapStep::Theme(MapTheme {
            from: "desert".to_owned().into(),
            ..MapTheme::default()
        }),
        map_of(60, "inn"),
    ]);
    let seen = page.seen();
    assert_eq!(seen.stands(&place("kitchen")).unwrap().0.map, id(60));
    assert_eq!(seen.maps[1].theme.from.expose(), "desert");
    assert_eq!(
        page.change(&[map_of(61, "inn")]),
        [(0, MapRefusal::Impossible)]
    );

    page.knows("saltmarsh");
    page.done(&[MapStep::Around {
        place: place("saltmarsh"),
        id: id(62),
        name: "world".to_owned(),
    }]);
    let seen = page.seen();
    assert_eq!(seen.stands(&place("saltmarsh")).unwrap().0.map, id(62));
    let route = seen.route(&place("kitchen"), &place("saltmarsh")).unwrap();
    assert_eq!(route.legs.len(), 2);
    // Not into itself.
    page.map = id(60);
    let refused = page.change(&[
        put("saltmarsh", MapWhere::Anywhere),
        put("inn", MapWhere::Anywhere),
    ]);
    assert_eq!(
        refused,
        [(0, MapRefusal::Impossible), (1, MapRefusal::Impossible)]
    );
    // The mill moves in, and is gone from the town.
    page.done(&[put("mill", MapWhere::Beside(at("kitchen")))]);
    assert_eq!(page.seen().stands(&place("mill")).unwrap().0.map, id(60));
    page.map = first_map(STORY);
    assert!(
        page.stored()
            .spots
            .iter()
            .all(|spot| spot.place != place("mill"))
    );
}

#[test]
fn a_step_that_cannot_be_done_leaves_nothing_behind() {
    let mut page = Page::new(&["inn"]);
    let looks = |looks| MapStep::Look {
        item: MapItem::Thing(id(1)),
        looks,
    };
    let refused = page.change(&[
        thing(1, MapWhere::Anywhere),
        thing(1, MapWhere::Anywhere),
        looks(MapLooks {
            size: Some(9),
            ..MapLooks::default()
        }),
        looks(MapLooks {
            size: Some(200),
            colour: Some("gold".to_owned()),
            ..MapLooks::default()
        }),
        MapStep::Copy {
            item: MapItem::Thing(id(1)),
            id: id(2),
        },
        MapStep::Usual {
            part: "seat".to_owned(),
            form: Some("stool".to_owned()),
            colour: None,
        },
        MapStep::Usual {
            part: "seat".to_owned(),
            form: Some(String::new()),
            colour: None,
        },
        thing(3, MapWhere::Beside(MapItem::Thing(id(9)))),
        MapStep::NameFloor {
            floor: id(9),
            name: String::new(),
        },
    ]);
    let numbers: Vec<_> = refused.iter().map(|(number, _)| *number).collect();
    assert_eq!(numbers, [1, 2, 7, 8]);
    let map = page.stored();
    assert_eq!((map.things.len(), map.things[1].size), (2, 200));
    assert!(map.theme.forms.is_empty() && map.floors.is_empty());
}

#[test]
fn a_full_map_says_so_and_still_finds_a_spot() {
    let mut page = Page::new(&["inn"]);
    let many: Vec<_> = (0..805)
        .map(|n| thing(n + 10, MapWhere::Anywhere))
        .collect();
    let quick: Vec<_> = many.iter().take(120).cloned().collect();
    page.done(&quick);
    let mut full = page.stored().clone();
    let one = full.things[0].clone();
    full.things = (0..800)
        .map(|n| MapThing {
            id: id(n + 10),
            ..one.clone()
        })
        .collect();
    page.maps = vec![full];
    let refused = page.change(&many[800..801]);
    assert_eq!(refused, [(0, MapRefusal::Full)]);
}

#[test]
fn a_place_is_called_as_the_user_writes_it() {
    let mut page = Page::new(&["inn"]);
    let call = |place: MapPlace, name: &str| MapStep::Look {
        item: MapItem::Place(place),
        looks: MapLooks {
            name: Some(name.to_owned()),
            ..MapLooks::default()
        },
    };
    let mill = place("mckay's mill");
    page.done(&[put("mill", MapWhere::Anywhere)]);
    page.knows("mill");
    page.known[1].been = false;
    page.done(&[call(place("mill"), "McKay's Mill")]);
    // Only the map names it now.
    page.known = known(&["inn", "mckay's mill"]);
    let seen = page.seen();
    assert!(seen.called[0].place == mill);
    assert_eq!(seen.called[0].name.expose(), "McKay's Mill");
    assert!(seen.stands(&place("mill")).is_none());

    // One name for each place at most, also when another map is open.
    let many: Vec<MapCalled> = (0..MAP_LIMITS.within)
        .map(|number| MapCalled {
            place: place(&format!("place {number}")),
            name: format!("Place {number}").into(),
        })
        .collect();
    let mut full = Page::new(&["inn", "mill"]);
    full.done(&[MapStep::MapOf {
        place: place("inn"),
        id: id(60),
        name: "inn".to_owned(),
    }]);
    // What a message named keeps its name, or it would come back beside it.
    let other = full.change(&[call(place("mill"), "Old Mill")]);
    assert_eq!(other, [(0, MapRefusal::Impossible)]);
    let first = full.maps.iter_mut();
    let first = first.max_by_key(|map| map.id == first_map(STORY));
    first.unwrap().called = many;
    full.map = id(60);
    let refused = full.change(&[call(place("mill"), "Mill")]);
    assert_eq!(refused, [(0, MapRefusal::Full)]);

    // Two places cannot have one name, and a piece has its own.
    let two = page.change(&[call(place("inn"), "mckay's  mill")]);
    assert_eq!(two, [(0, MapRefusal::Impossible)]);
    let piece = MapPlace::Piece(id(9));
    page.done(&[MapStep::Become {
        place: mill,
        now: piece.clone(),
    }]);
    assert!(page.stored().called.is_empty());
    page.known[1].place = piece.clone();
    assert_eq!(page.change(&[call(piece, "Mill")]).len(), 1);
}

#[test]
fn only_what_the_user_thought_of_counts_as_their_own() {
    let mut page = Page::new(&["inn", "crypt"]);
    let own = |page: &Page| {
        let mut maps = page.maps.iter();
        let first = maps.find(|map| map.id == first_map(STORY));
        first.unwrap().thought_of.clone()
    };
    // The first change puts both on the stored map, and they stay the story's.
    page.done(&[
        room(1, "crypt", MapWhere::Anywhere),
        put("inn", MapWhere::Anywhere),
        MapStep::TakeOff { item: at("inn") },
    ]);
    page.done(&[put("inn", MapWhere::Anywhere)]);
    assert_eq!(page.stored().spots.len(), 2);
    assert_eq!(own(&page), []);

    page.done(&[
        put("mill", MapWhere::Anywhere),
        room(2, "barn", MapWhere::Anywhere),
        MapStep::Around {
            place: place("land"),
            id: id(60),
            name: String::new(),
        },
    ]);
    assert_eq!(own(&page), [place("mill"), place("barn"), place("land")]);
    // Taken off, it can be put back.
    for name in ["mill", "barn"] {
        page.knows(name);
        page.known.last_mut().unwrap().been = false;
    }
    page.done(&[MapStep::TakeOff { item: at("mill") }]);
    assert!(own(&page).contains(&place("mill")));
    // A piece says by itself who knows it.
    page.done(&[MapStep::Become {
        place: place("barn"),
        now: MapPlace::Piece(id(9)),
    }]);
    assert_eq!(own(&page), [place("mill"), place("land")]);
}

#[test]
fn a_map_with_only_secret_floors_has_one_to_begin_on() {
    let mut page = Page::new(&["inn", "crypt", "vault"]);
    page.done(&[MapStep::MapOf {
        place: place("inn"),
        id: id(60),
        name: String::new(),
    }]);
    page.map = id(60);
    let floor = |number| MapStep::Floor {
        id: id(number),
        name: "HUSHED".to_owned(),
        beside: Uuid::nil(),
        above: true,
    };
    let on = |name: &str, floor| MapStep::Place {
        place: place(name),
        at: MapWhere::Anywhere,
        floor,
    };
    page.done(&[floor(50), on("crypt", id(50)), on("vault", Uuid::nil())]);
    page.known = known(&["inn"]);
    let ground = |page: &Page| {
        let mut maps = page.seen().maps.into_iter();
        maps.find(|ground| ground.map == id(60)).unwrap()
    };
    let seen = ground(&page);
    assert_eq!((seen.floors.len(), seen.spots.len()), (1, 0));
    assert_eq!(seen.floors[0].name.expose(), "");
    let new = seen.floors[0].id;
    page.done(&[on("den", new)]);
    page.knows("den");
    let seen = ground(&page);
    assert_eq!((seen.floors.len(), seen.spots.len()), (1, 1));
    assert_eq!(seen.floors[0].id, new);
    page.knows("crypt");
    assert_eq!(ground(&page).floors.len(), 2);
}

#[test]
fn a_new_map_leaves_no_gap_for_a_hidden_place() {
    let inside = |name: &str| MapStep::Inside {
        place: place(name),
        inside: place("inn"),
    };
    let new = |names: &[&str]| {
        let mut page = Page::new(&["inn", "crypt", "bar"]);
        page.done(&names.iter().map(|name| inside(name)).collect::<Vec<_>>());
        page.known = known(&["inn", "bar"]);
        page.done(&[MapStep::MapOf {
            place: place("inn"),
            id: id(60),
            name: String::new(),
        }]);
        page.at("bar")
    };
    assert_eq!(new(&["crypt", "bar"]), new(&["bar"]));
}

#[test]
fn a_platform_is_as_square_as_the_room_it_stands_in() {
    let mut page = Page::new(&[]);
    let ground = |number: u128, ground: MapGround, at: MapWhere| MapStep::Ground {
        id: id(number),
        ground,
        size: MapSize::Small,
        place: None,
        at,
        floor: Uuid::nil(),
    };
    let room = MapItem::Shape(id(1));
    page.done(&[
        ground(1, MapGround::Room, MapWhere::Anywhere),
        ground(2, MapGround::Ground, MapWhere::In(room)),
    ]);
    let shapes = &page.stored().shapes;
    assert_eq!((shapes[1].id, shapes[1].points.len()), (id(2), 4));
}

fn mix(thing: MapThingKind, many: bool) -> MapMix {
    MapMix {
        thing,
        form: Private::default(),
        colour: Private::default(),
        many,
    }
}

fn scatter(number: u128, area: MapArea) -> MapStep {
    MapStep::Scatter {
        id: id(number),
        mix: vec![
            mix(MapThingKind::TallPlant, true),
            mix(MapThingKind::Rock, false),
        ],
        area,
        apart: MapApart::Usual,
        alike: false,
        floor: Uuid::nil(),
        belongs: None,
    }
}

fn stroke(points: &[(u16, u16)], width: u16) -> MapArea {
    MapArea::Stroke {
        points: points.iter().map(|(x, y)| MapPoint(*x, *y)).collect(),
        width,
    }
}

fn laid(page: &Page) -> Vec<MapPoint> {
    let sown = page.stored().sown.iter();
    sown.flat_map(|one| one.laid.iter().map(|one| one.at()))
        .collect()
}

fn apart(one: MapPoint, other: MapPoint) -> i64 {
    super::super::paint::squared(one, other).isqrt()
}

#[test]
fn a_brush_lays_things_with_room_between_them_and_the_same_ones_again() {
    let mut page = Page::new(&["mill"]);
    let line = [(500, 500), (2000, 500)];
    page.done(&[scatter(1, stroke(&line, 600))]);
    let wood = laid(&page);
    assert!(wood.len() > 12, "{}", wood.len());
    for (at, one) in wood.iter().enumerate() {
        assert!(one.1 <= 802 && one.0 <= 2302);
        for other in &wood[at + 1..] {
            assert!(apart(*one, *other) >= 110, "{one:?} {other:?}");
        }
    }
    let rocks = page.stored().sown[0].laid.iter().filter(|one| one.2 == 1);
    let rocks = rocks.count();
    assert!(rocks > 0 && rocks * 2 < wood.len());

    // A longer stroke begins with the same things, so that nothing jumps.
    let mut longer = Page::new(&["mill"]);
    let line = [(500, 500), (2000, 500), (2000, 2000)];
    longer.done(&[scatter(1, stroke(&line, 600))]);
    assert_eq!(laid(&longer)[..wood.len()], wood);

    // Painting on fills gaps and piles nothing up. The wood stays one patch.
    page.done(&[scatter(2, stroke(&[(500, 500), (2000, 500)], 600))]);
    let more = laid(&page);
    assert_eq!(more[..wood.len()], wood);
    assert!(more.len() < wood.len() * 3 / 2);
    assert_eq!(page.stored().sown.len(), 1);

    // A tap lays one thing under the finger.
    page.done(&[scatter(3, stroke(&[(3500, 3500)], 100))]);
    assert_eq!(laid(&page).last(), Some(&MapPoint(3500, 3500)));
}

#[test]
fn the_rubber_takes_only_what_was_laid_and_one_thing_can_be_lifted_out() {
    let mut page = Page::new(&["mill"]);
    let tree = MapStep::Thing {
        id: id(9),
        thing: MapThingKind::TallPlant,
        form: String::new(),
        at: MapWhere::Exactly(MapPoint(1000, 1000)),
        floor: Uuid::nil(),
    };
    page.done(&[tree, scatter(1, stroke(&[(600, 1000), (3000, 1000)], 500))]);
    // Not on top of the tree that was there.
    assert!(
        laid(&page)
            .iter()
            .all(|at| apart(*at, MapPoint(1000, 1000)) > 150)
    );

    let one = laid(&page)[0];
    page.done(&[MapStep::Lift {
        sown: id(1),
        at: one,
        id: id(5),
    }]);
    let lifted = page.stored().things.iter().find(|thing| thing.id == id(5));
    assert_eq!(lifted.unwrap().at, one);
    assert!(!laid(&page).contains(&one));

    page.done(&[MapStep::Clear {
        area: stroke(&[(0, 1000), (4000, 1000)], 1000),
        floor: Uuid::nil(),
    }]);
    assert_eq!(laid(&page), []);
    assert_eq!(page.stored().things.len(), 2);
}

#[test]
fn whoever_hides_a_wood_hides_its_trees() {
    let mut page = Page::new(&["mill"]);
    let wood = MapItem::Shape(id(1));
    page.done(&[
        MapStep::Ground {
            id: id(1),
            ground: MapGround::Growth,
            size: MapSize::Usual,
            place: None,
            at: MapWhere::Anywhere,
            floor: Uuid::nil(),
        },
        scatter(2, MapArea::In(wood.clone())),
        MapStep::Belongs {
            item: wood,
            place: Some(place("mill")),
        },
    ]);
    assert!(page.stored().sown[0].belongs == Some(place("mill")));
}

/// Two woods beside each other, with trees from one brush in both and between them.
fn two_woods() -> Page {
    let mut page = Page::new(&["mill"]);
    let wood = |number: u128, x: u16| MapStep::Ground {
        id: id(number),
        ground: MapGround::Growth,
        size: MapSize::Usual,
        place: None,
        at: MapWhere::Exactly(MapPoint(x, 1000)),
        floor: Uuid::nil(),
    };
    page.done(&[
        wood(1, 1000),
        wood(2, 2600),
        scatter(3, MapArea::In(MapItem::Shape(id(1)))),
        scatter(4, MapArea::In(MapItem::Shape(id(2)))),
        scatter(5, stroke(&[(1000, 1000), (2600, 1000)], 300)),
    ]);
    page
}

#[test]
fn of_two_woods_one_takes_only_its_own_trees() {
    let wood = MapItem::Shape(id(1));
    let mill = || Some(place("mill"));
    let page = two_woods();
    assert_eq!(page.stored().sown.len(), 1);
    let covers = |page: &Page, number: u128| {
        let shapes = page.stored().shapes.clone();
        Cells::of(shapes.iter().find(|one| one.id == id(number)).unwrap())
    };
    let (first, second) = (covers(&page, 1), covers(&page, 2));
    let all = laid(&page);
    let in_first = all.iter().filter(|at| first.holds(**at)).count();
    let in_second = all.iter().filter(|at| second.holds(**at)).count();
    assert!(in_first > 5 && in_second > 5 && in_first + in_second < all.len());

    let mut hidden = two_woods();
    hidden.done(&[MapStep::Belongs {
        item: wood.clone(),
        place: mill(),
    }]);
    let open = |page: &Page| -> Vec<MapPoint> {
        let sown = page.stored().sown.clone();
        let open = sown.iter().filter(|one| one.belongs.is_none());
        open.flat_map(|one| one.laid.iter().map(|one| one.at()))
            .collect()
    };
    let left = open(&hidden);
    assert!(left.iter().all(|at| !first.holds(*at)));
    assert_eq!(
        left.iter().filter(|at| second.holds(**at)).count(),
        in_second
    );
    assert_eq!(laid(&hidden).len(), all.len());
    // A brush goes over both again. What it lays in the hidden one is hidden with it.
    hidden.done(&[
        scatter(6, stroke(&[(1000, 900), (2600, 900)], 400)),
        MapStep::Belongs {
            item: wood.clone(),
            place: mill(),
        },
    ]);
    assert!(open(&hidden).iter().all(|at| !first.holds(*at)));
    hidden.done(&[MapStep::Belongs {
        item: wood.clone(),
        place: None,
    }]);
    assert_eq!(open(&hidden).len(), laid(&hidden).len());

    let mut gone = two_woods();
    gone.done(&[MapStep::TakeOff { item: wood.clone() }]);
    assert!(laid(&gone).iter().all(|at| !first.holds(*at)));
    assert_eq!(
        laid(&gone).iter().filter(|at| second.holds(**at)).count(),
        in_second
    );

    let mut moved = two_woods();
    moved.done(&[MapStep::Move {
        item: wood.clone(),
        to: MapWhere::Exactly(MapPoint(1000, 3000)),
    }]);
    let there = covers(&moved, 1);
    assert_eq!(laid(&moved).len(), all.len());
    assert!(
        laid(&moved)
            .iter()
            .filter(|at| there.wider(40).holds(**at))
            .count()
            >= in_first
    );
    assert!(laid(&moved).iter().all(|at| !first.holds(*at)));

    let mut twice = two_woods();
    twice.done(&[MapStep::Copy {
        item: wood,
        id: id(9),
    }]);
    let now = laid(&twice);
    assert!(all.iter().all(|at| now.contains(at)));
    let more = now.len() - all.len();
    assert!(more >= in_first && more < all.len(), "{more}");
}

#[test]
fn what_a_rubber_left_of_a_wood_hides_its_trees_too() {
    let mut page = two_woods();
    page.done(&[
        MapStep::Paint {
            id: id(7),
            paint: MapPaint {
                ground: Some(MapGround::Growth),
                form: String::new(),
                colour: String::new(),
                wipe: true,
            },
            area: stroke(&[(1000, 800), (1000, 801)], 100),
            floor: Uuid::nil(),
            belongs: None,
        },
        MapStep::Belongs {
            item: MapItem::Shape(id(1)),
            place: Some(place("mill")),
        },
    ]);
    let shapes = page.stored().shapes.clone();
    let wood = shapes.iter().find(|one| one.id == id(1)).unwrap();
    assert!(wood.mask.is_some());
    let covers = Cells::of(wood);
    let sown = page.stored().sown.clone();
    let open = sown.iter().filter(|one| one.belongs.is_none());
    let mut open = open.flat_map(|one| one.laid.iter().map(|one| one.at()));
    assert!(open.all(|at| !covers.holds(at)));
}

#[test]
fn a_river_goes_around_a_house() {
    for river in 1..12 {
        let mut page = Page::new(&[]);
        let middle = MapPoint(2048, 2048);
        page.done(&[
            MapStep::Thing {
                id: id(99),
                thing: MapThingKind::Dwelling,
                form: String::new(),
                at: MapWhere::Exactly(middle),
                floor: Uuid::nil(),
            },
            MapStep::Line {
                id: id(river),
                ground: MapGround::Water,
                from: MapWhere::Exactly(MapPoint(2048, 600)),
                to: MapWhere::Exactly(MapPoint(2048, 3500)),
                width: 160,
                floor: Uuid::nil(),
            },
        ]);
        let water = Cells::of(&page.stored().shapes[0]).wider(80);
        assert!(!water.holds(middle), "{river}");
    }
}

#[test]
fn a_brush_goes_where_words_say() {
    let mut page = Page::new(&["mill", "harbour"]);
    let river = MapStep::Line {
        id: id(1),
        ground: MapGround::Water,
        from: MapWhere::Part(MapSide::North),
        to: MapWhere::Part(MapSide::South),
        width: 160,
        floor: Uuid::nil(),
    };
    page.done(&[river]);
    let river = MapItem::Shape(id(1));
    let shape = page.stored().shapes[0].clone();
    assert!(shape.line && shape.points.len() == 4);

    page.done(&[scatter(2, MapArea::Around(river.clone()))]);
    let bank = laid(&page);
    assert!(bank.len() > 10);
    let water = Cells::of(&shape);
    assert!(bank.iter().all(|at| !water.holds(*at)));
    assert!(bank.iter().all(|at| water.wider(420).holds(*at)));

    let clear = MapStep::Clear {
        area: MapArea::All,
        floor: Uuid::nil(),
    };
    page.done(&[clear.clone(), scatter(3, MapArea::In(river))]);
    let mut wet = laid(&page).into_iter();
    assert!(wet.all(|at| water.wider(30).holds(at)));

    let [mill, harbour] = ["mill", "harbour"].map(|name| MapItem::Place(place(name)));
    page.done(&[
        clear.clone(),
        scatter(4, MapArea::Between(mill.clone(), harbour)),
    ]);
    let (from, to) = (page.at("mill"), page.at("harbour"));
    let mut between = laid(&page).into_iter();
    assert!(between.all(|at| super::super::paint::beside(from, to, at) < 340 * 340));

    page.done(&[clear.clone(), scatter(5, MapArea::Part(MapSide::East))]);
    let least = laid(&page).iter().map(|at| at.0).min().unwrap();
    assert!(least > from.0.min(to.0));

    // A way is one only while it is there.
    let along = |number| scatter(number, MapArea::Along(place("mill"), place("harbour")));
    assert_eq!(page.change(&[along(6)]), [(0, MapRefusal::Unknown)]);
    let join = MapStep::Join {
        from: place("mill"),
        to: place("harbour"),
        bends: Vec::new(),
    };
    page.done(&[clear, join, along(7)]);
    assert!(!laid(&page).is_empty());

    let ground = MapStep::Paint {
        id: id(8),
        paint: MapPaint {
            ground: Some(MapGround::Growth),
            form: String::new(),
            colour: String::new(),
            wipe: false,
        },
        area: MapArea::Around(mill),
        floor: Uuid::nil(),
        belongs: None,
    };
    page.done(&[ground]);
    assert_eq!(page.stored().shapes.len(), 2);
}

#[test]
fn a_brush_neither_finds_nor_touches_what_is_hidden() {
    let mut page = Page::new(&["mill", "crypt"]);
    let mut secret = scatter(1, stroke(&[(1000, 1000), (2000, 1000)], 500));
    if let MapStep::Scatter { belongs, .. } = &mut secret {
        *belongs = Some(place("crypt"));
    }
    page.done(&[secret]);
    let hidden = laid(&page);
    page.known = known(&["mill"]);

    // The same wood as if there were none, and in a patch of its own.
    let again = scatter(2, stroke(&[(1000, 1000), (2000, 1000)], 500));
    page.done(std::slice::from_ref(&again));
    let mut fresh = Page::new(&["mill"]);
    fresh.done(&[again]);
    assert_eq!(laid(&page)[hidden.len()..], laid(&fresh));

    let all = |area| MapStep::Clear {
        area,
        floor: Uuid::nil(),
    };
    page.done(&[all(MapArea::All)]);
    assert_eq!(laid(&page), hidden);
    let lift = MapStep::Lift {
        sown: id(1),
        at: hidden[0],
        id: id(3),
    };
    let around = scatter(4, MapArea::Around(MapItem::Place(place("crypt"))));
    let unknown = |number| (number, MapRefusal::Unknown);
    assert_eq!(page.change(&[lift, around]), [unknown(0), unknown(1)]);
}

#[test]
fn a_large_wood_is_kept_in_several_patches_and_a_mix_can_be_kept() {
    let mut page = Page::new(&["mill"]);
    for number in 0..10 {
        let mut step = scatter(100 + number, MapArea::Part(MapSide::Middle));
        if let MapStep::Scatter { area, apart, .. } = &mut step {
            let y = 200 + 400 * number as u16;
            *area = stroke(&[(100, y), (4000, y)], 400);
            *apart = MapApart::Close;
        }
        page.change(&[step]);
    }
    let count = laid(&page).len();
    assert!(count > 500, "{count}");
    assert_eq!(page.stored().sown.len(), 2);
    assert_eq!(page.stored().sown[0].laid.len(), 500);

    let wood = MapBrush {
        id: id(1),
        name: "Old wood".to_owned().into(),
        mix: vec![mix(MapThingKind::TallPlant, true)],
    };
    page.done(&[MapStep::Brush(wood.clone())]);
    assert_eq!(page.stored().brushes, [wood]);
    page.done(&[MapStep::TakeOffBrush(id(1))]);
    assert_eq!(page.stored().brushes, []);
}

#[test]
fn what_an_ai_named_is_told_apart_until_the_user_names_it() {
    let mut page = Page::new(&["inn"]);
    let suggested = |page: &Page| {
        let mut maps = page.maps.iter();
        let first = maps.find(|map| map.id == first_map(STORY));
        first.unwrap().suggested.clone()
    };
    page.done(&[put("tower", MapWhere::Anywhere)]);
    let all = ["inn", "mill", "barn", "nowhere"].map(place);
    page.done(&[
        put("mill", MapWhere::Anywhere),
        put("barn", MapWhere::Anywhere),
        MapStep::Suggested(all.to_vec()),
    ]);
    // Neither what the story named nor what is not there.
    assert_eq!(suggested(&page), [place("mill"), place("barn")]);
    for name in ["tower", "mill", "barn"] {
        page.knows(name);
        page.known.last_mut().unwrap().been = false;
    }
    let call = |old: &str, new: &str| MapStep::Look {
        item: at(old),
        looks: MapLooks {
            name: Some(new.to_owned()),
            ..MapLooks::default()
        },
    };
    page.done(&[call("mill", "Black Mill"), call("barn", "Barn")]);
    assert_eq!(suggested(&page), []);
}

#[test]
fn what_the_user_made_is_kept_on_the_first_map_and_can_stand_on_all_of_them() {
    let mut page = Page::new(&["mill"]);
    let flag = |name: &str| MapOwnThing {
        id: id(9),
        name: name.to_owned().into(),
        made: MapMade::Picture(id(10)),
    };
    page.done(&[MapStep::MapOf {
        place: place("mill"),
        id: id(1),
        name: String::new(),
    }]);
    page.map = id(1);
    let looks = |looks: MapLooks| MapStep::Look {
        item: MapItem::Marker(id(3)),
        looks,
    };
    page.done(&[
        MapStep::Own(flag("Flag")),
        MapStep::Thing {
            id: id(2),
            thing: MapThingKind::Own(id(9)),
            form: String::new(),
            at: MapWhere::Anywhere,
            floor: Uuid::nil(),
        },
        MapStep::Marker {
            id: id(3),
            sign: "star".to_owned(),
            at: MapWhere::Anywhere,
            floor: Uuid::nil(),
        },
        looks(MapLooks {
            own: Some(id(9)),
            ..MapLooks::default()
        }),
    ]);
    assert_eq!(page.stored().own, []);
    assert_eq!(page.stored().markers[0].own, Some(id(9)));
    assert_eq!(page.seen().own, [flag("Flag")]);

    // A note says nothing about its sign.
    page.done(&[looks(MapLooks {
        note: Some("Beware".to_owned()),
        ..MapLooks::default()
    })]);
    assert_eq!(page.stored().markers[0].own, Some(id(9)));
    page.done(&[looks(MapLooks {
        sign: Some("heart".to_owned()),
        ..MapLooks::default()
    })]);
    assert_eq!(page.stored().markers[0].own, None);

    // All of them change at once, and stay as plain marks when it is gone.
    page.done(&[MapStep::Own(flag("Banner"))]);
    assert_eq!(page.seen().own, [flag("Banner")]);
    page.done(&[MapStep::TakeOffOwn(id(9))]);
    assert_eq!(page.seen().own, []);
    assert_eq!(page.stored().things.len(), 1);
    let unknown = [(0, MapRefusal::Unknown)];
    assert_eq!(page.change(&[MapStep::TakeOffOwn(id(9))]), unknown);
}

#[test]
fn a_road_leads_all_the_way() {
    let mut page = Page::new(&["mill", "harbour", "inn"]);
    let ground = |at: u128, name: &str, ground: MapGround| MapStep::Room {
        id: id(at),
        ground,
        place: place(name),
        corners: [
            MapPoint(1000 * at as u16, 1000),
            MapPoint(1000 * at as u16 + 800, 1400),
        ],
        floor: Uuid::nil(),
    };
    page.done(&[
        ground(1, "harbour", MapGround::Paved),
        ground(3, "inn", MapGround::Building),
    ]);
    let road = |at: u128, from: &str, to: &str| MapStep::Line {
        id: id(at),
        ground: MapGround::Paved,
        from: MapWhere::Beside(MapItem::Place(place(from))),
        to: MapWhere::Beside(MapItem::Place(place(to))),
        width: 160,
        floor: Uuid::nil(),
    };
    page.done(&[road(10, "mill", "harbour"), road(11, "harbour", "inn")]);
    let map = page.stored();
    let spot = |name: &str| {
        map.spots
            .iter()
            .find(|one| one.place == place(name))
            .unwrap()
            .at
    };
    let ends = |at: u128| {
        let line = map.shapes.iter().find(|one| one.id == id(at)).unwrap();
        (line.points[0], *line.points.last().unwrap())
    };
    assert_eq!(ends(10), (spot("mill"), spot("harbour")));
    // And only up to the walls.
    assert_eq!(ends(11), (spot("harbour"), MapPoint(3000, 1200)));
}

const TOWN: Uuid = Uuid::from_u128(500);
const SCHOOL: Uuid = Uuid::from_u128(501);

fn building(number: u128, name: &str) -> MapStep {
    let MapStep::Ground {
        id,
        size,
        place,
        at,
        floor,
        ..
    } = room(number, name, MapWhere::Anywhere)
    else {
        panic!()
    };
    let ground = MapGround::Building;
    MapStep::Ground {
        id,
        ground,
        size,
        place,
        at,
        floor,
    }
}

fn map_of(name: &str, id: Uuid) -> MapStep {
    MapStep::MapOf {
        place: place(name),
        id,
        name: name.to_owned(),
    }
}

fn carry(name: &str, to: Uuid, walls: Option<MapGround>, number: u128) -> MapStep {
    MapStep::Carry(MapCarry {
        place: place(name),
        to,
        at: MapWhere::Anywhere,
        floor: Uuid::nil(),
        walls,
        size: None,
        id: id(number),
    })
}

/// Thought of by a step, and known from then on.
fn thinks(page: &mut Page, steps: &[MapStep], names: &[&str]) {
    page.done(steps);
    names.iter().for_each(|name| page.knows(name));
}

fn thing_in(number: u128, name: &str) -> MapStep {
    thing(number, MapWhere::In(at(name)))
}

fn join(from: &str, to: &str) -> MapStep {
    MapStep::Join {
        from: place(from),
        to: place(to),
        bends: Vec::new(),
    }
}

/// A school with a dormitory and a kitchen, a shop, and the ways between them.
fn school() -> Page {
    let mut page = Page::new(&["school", "shop"]);
    let first = page.map;
    page.done(&[
        building(1, "school"),
        building(2, "shop"),
        join("school", "shop"),
        map_of("school", SCHOOL),
        MapStep::Go(SCHOOL),
        room(3, "dorms", MapWhere::Anywhere),
        room(4, "kitchen", MapWhere::Anywhere),
        thing_in(5, "dorms"),
        thing_in(6, "kitchen"),
        MapStep::Go(first),
    ]);
    page.knows("dorms");
    page.knows("kitchen");
    page
}

impl Page {
    fn on(&self, map: Uuid) -> &StoryMap {
        self.maps.iter().find(|one| one.id == map).unwrap()
    }

    fn names_on(&self, map: Uuid) -> Vec<String> {
        let spots = self.on(map).spots.iter();
        let mut names: Vec<String> = spots
            .map(|spot| match &spot.place {
                MapPlace::Loose(name) => name.expose().clone(),
                MapPlace::Piece(_) => String::new(),
            })
            .collect();
        names.sort();
        names
    }
}

#[test]
fn steps_for_another_map_change_only_that_one() {
    let page = school();
    assert_eq!(page.names_on(page.map), ["school", "shop"]);
    assert_eq!(page.names_on(SCHOOL), ["dorms", "kitchen"]);
    assert_eq!(page.on(SCHOOL).things.len(), 2);
}

#[test]
fn steps_for_a_map_that_is_not_there_land_nowhere_else() {
    let mut page = school();
    let first = page.map;
    let before = page.maps.clone();
    let refused = page.change(&[
        MapStep::Go(TOWN),
        room(20, "bath", MapWhere::Anywhere),
        MapStep::Go(first),
        room(21, "chapel", MapWhere::Anywhere),
    ]);
    assert_eq!(
        refused,
        [(0, MapRefusal::Unknown), (1, MapRefusal::Unknown)]
    );
    assert_eq!(page.names_on(first), ["chapel", "school", "shop"]);
    let school = |maps: &[StoryMap]| maps.iter().find(|map| map.id == SCHOOL).cloned();
    assert!(school(&page.maps) == school(&before));
}

#[test]
fn a_room_goes_out_of_its_house_with_all_that_is_in_it() {
    let mut page = school();
    let first = page.map;
    let shop = page.at("shop");
    page.done(&[carry("dorms", first, Some(MapGround::Building), 30)]);
    assert_eq!(page.names_on(first), ["dorms", "school", "shop"]);
    assert_eq!(page.names_on(SCHOOL), ["kitchen"]);
    assert_eq!(page.at("shop"), shop);
    let map = page.on(first);
    let walls = walls_of(map, &place("dorms")).unwrap();
    assert_eq!(walls.ground, Some(MapGround::Building));
    assert_eq!(map.things.len(), 1);
    assert!(is_inside(&walls.points, map.things[0].at));
    assert_eq!(page.on(SCHOOL).things.len(), 1);
    // It has a building of its own, on free ground.
    let own = Area::of(&walls.points);
    for other in ["school", "shop"] {
        let other = walls_of(map, &place(other)).unwrap();
        assert!(!own.meets(Area::of(&other.points)));
    }
}

#[test]
fn a_building_goes_into_another_one_and_back() {
    let mut page = school();
    let first = page.map;
    page.done(&[carry("shop", SCHOOL, Some(MapGround::Room), 30)]);
    assert_eq!(page.names_on(first), ["school"]);
    assert_eq!(page.names_on(SCHOOL), ["dorms", "kitchen", "shop"]);
    let map = page.on(SCHOOL);
    let walls = walls_of(map, &place("shop")).unwrap();
    assert_eq!(walls.ground, Some(MapGround::Room));
    let own = Area::of(&walls.points).wider(-8);
    for other in ["dorms", "kitchen"] {
        let other = walls_of(map, &place(other)).unwrap();
        assert!(!own.meets(Area::of(&other.points)));
    }
    page.done(&[carry("shop", first, Some(MapGround::Building), 31)]);
    assert_eq!(page.names_on(first), ["school", "shop"]);
}

#[test]
fn ways_lead_to_the_house_that_a_place_went_into() {
    let mut page = school();
    let first = page.map;
    page.knows("well");
    page.done(&[put("well", MapWhere::Anywhere), join("shop", "well")]);
    page.done(&[carry("shop", SCHOOL, Some(MapGround::Room), 30)]);
    let ways = |page: &Page, map: Uuid| -> Vec<(MapPlace, MapPlace)> {
        let ways = page.on(map).ways.iter().filter(|way| !way.gone);
        ways.map(|way| (way.from.clone(), way.to.clone())).collect()
    };
    assert!(ways(&page, first) == [(place("school"), place("well"))]);
    page.done(&[MapStep::Go(SCHOOL), join("shop", "kitchen")]);
    page.done(&[carry("shop", first, Some(MapGround::Building), 31)]);
    let now = ways(&page, first);
    assert!(now.contains(&(place("shop"), place("school"))));
    assert!(ways(&page, SCHOOL).is_empty());
}

#[test]
fn a_place_takes_its_own_map_along() {
    let mut page = school();
    let wing = id(502);
    let steps = [
        MapStep::Go(SCHOOL),
        map_of("dorms", wing),
        MapStep::Go(wing),
        room(40, "bedroom", MapWhere::Anywhere),
    ];
    thinks(&mut page, &steps, &["bedroom"]);
    let before = page.on(wing).clone();
    page.done(&[carry("dorms", page.map, Some(MapGround::Building), 30)]);
    assert!(*page.on(wing) == before);
    assert!(page.on(wing).inside == Some(place("dorms")));
}

#[test]
fn nothing_goes_into_itself_or_too_deep() {
    let mut page = school();
    let first = page.map;
    let wing = id(502);
    let steps = [
        MapStep::Go(SCHOOL),
        map_of("dorms", wing),
        MapStep::Go(wing),
        room(40, "bedroom", MapWhere::Anywhere),
    ];
    thinks(&mut page, &steps, &["bedroom"]);
    let before = page.maps.clone();
    let room = Some(MapGround::Room);
    let itself = [
        carry("school", SCHOOL, room, 30),
        carry("school", wing, room, 30),
        carry("dorms", wing, room, 30),
    ];
    for step in itself {
        assert_eq!(page.change(&[step]), [(0, MapRefusal::Impossible)]);
    }
    assert!(page.maps == before);
    // The shop has as many maps in each other as there can be.
    let mut steps = Vec::new();
    let mut outer = "shop".to_owned();
    for deep in 0..MAP_LIMITS.deep as u128 - 1 {
        let map = id(600 + deep);
        let next = format!("room {deep}");
        steps.extend([
            map_of(&outer, map),
            MapStep::Go(map),
            self::room(700 + deep, &next, MapWhere::Anywhere),
        ]);
        outer = next;
    }
    page.done(&steps);
    (0..MAP_LIMITS.deep - 1).for_each(|deep| page.knows(&format!("room {deep}")));
    let before = page.maps.clone();
    let refused = page.change(&[carry("shop", SCHOOL, room, 30)]);
    assert_eq!(refused, [(0, MapRefusal::Full)]);
    assert!(page.maps == before);
    assert_eq!(page.names_on(first), ["school", "shop"]);
}

#[test]
fn what_cannot_be_seen_goes_along_and_is_not_in_the_way() {
    let mut page = school();
    let first = page.map;
    let count = page.on(SCHOOL).spots.len();
    let mut dorms = walls_of(page.on(SCHOOL), &place("dorms"))
        .unwrap()
        .points
        .clone();
    let hidden = MapSpot {
        place: place("secret cellar"),
        at: Area::of(&dorms).middle(),
        floor: Uuid::nil(),
    };
    dorms.clear();
    let mut school = page.on(SCHOOL).clone();
    school.spots.push(hidden);
    page.maps.retain(|map| map.id != SCHOOL);
    page.maps.push(school);
    page.done(&[carry("dorms", first, Some(MapGround::Building), 30)]);
    assert_eq!(page.on(SCHOOL).spots.len(), count - 1);
    assert!(page.names_on(first).contains(&"secret cellar".to_owned()));
}

#[test]
fn new_ground_is_laid_beside_a_place_and_never_on_it() {
    let mut page = Page::new(&["dorms", "school"]);
    page.done(&[building(1, "school"), building(2, "dorms")]);
    let ground = |number: u128, ground: MapGround, at: MapWhere| MapStep::Ground {
        id: id(number),
        ground,
        size: MapSize::Usual,
        place: None,
        at,
        floor: Uuid::nil(),
    };
    let beside = MapWhere::Beside(at("dorms"));
    page.done(&[ground(3, MapGround::Open, beside.clone())]);
    page.done(&[ground(4, MapGround::Paved, MapWhere::Anywhere)]);
    page.done(&[ground(
        5,
        MapGround::Growth,
        MapWhere::Side(at("dorms"), MapSide::North),
    )]);
    let map = page.stored();
    for new in [3, 4, 5] {
        for spot in &map.spots {
            assert!(!page.area(id(new)).holds(spot.at));
        }
        for house in [1, 2] {
            assert!(!page.area(id(new)).meets(page.area(id(house))));
        }
    }
}

#[test]
fn a_full_map_takes_no_more_ground_on_top_of_places() {
    let names: Vec<String> = (0..100).map(|n| format!("place {n}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut page = Page::new(&names);
    let steps = names.iter().enumerate().map(|(n, name)| {
        let at = MapPoint(200 + (n % 10) as u16 * 400, 200 + (n / 10) as u16 * 400);
        put(name, MapWhere::Exactly(at))
    });
    page.done(&steps.collect::<Vec<_>>());
    let green = MapStep::Ground {
        id: id(3),
        ground: MapGround::Open,
        size: MapSize::Usual,
        place: None,
        at: MapWhere::Anywhere,
        floor: Uuid::nil(),
    };
    assert_eq!(page.change(&[green]), [(0, MapRefusal::Full)]);
}

#[test]
fn walls_that_are_dropped_on_other_walls_land_beside_them() {
    let mut page = Page::new(&["school", "shop"]);
    page.done(&[building(1, "school"), building(2, "shop")]);
    let on = MapPoint(page.at("school").0 + 200, page.at("school").1);
    page.done(&[MapStep::Move {
        item: at("shop"),
        to: MapWhere::Exactly(on),
    }]);
    assert!(!page.area(id(1)).meets(page.area(id(2))));
}

#[test]
fn a_map_makes_room_at_its_edge() {
    let mut page = school();
    page.done(&[MapStep::Move {
        item: at("shop"),
        to: MapWhere::Exactly(MapPoint(4_095, 2_048)),
    }]);
    let before = page.area(id(2));
    assert_eq!(before.right, 4_095);
    page.done(&[MapStep::MakeRoom]);
    let after = page.area(id(2));
    assert!(after.right < 3_600 && after.wide() < before.wide());
    let map = page.stored();
    let walls = walls_of(map, &place("shop")).unwrap();
    assert!(is_inside(&walls.points, page.at("shop")));
    assert!(!page.area(id(1)).meets(after));
    // It ends before anything is too small to be picked.
    let refused = (0..12).find_map(|_| page.change(&[MapStep::MakeRoom]).pop());
    assert_eq!(refused, Some((0, MapRefusal::Full)));
}

#[test]
fn ground_around_a_place_does_not_go_under_the_one_beside_it() {
    let mut page = Page::new(&["park", "dorms"]);
    page.done(&[
        building(1, "dorms"),
        put("park", MapWhere::Side(at("dorms"), MapSide::East)),
    ]);
    let green = MapStep::Paint {
        id: id(3),
        paint: MapPaint {
            ground: Some(MapGround::Open),
            form: String::new(),
            colour: String::new(),
            wipe: false,
        },
        area: MapArea::Around(at("park")),
        floor: Uuid::nil(),
        belongs: Some(place("park")),
    };
    page.done(&[green]);
    let map = page.stored();
    let green = map.shapes.iter().find(|shape| shape.id == id(3)).unwrap();
    let cells = Cells::of(green);
    assert!(cells.holds(page.at("park")));
    assert!(!cells.holds(page.at("dorms")));
    let dorms = page.area(id(1));
    assert!(dorms.corners().iter().all(|corner| !cells.holds(*corner)));
}

#[test]
fn what_stays_empty_goes_with_the_name_it_was_said_of() {
    let left = |page: &Page| {
        let first = page.maps.iter().find(|map| map.id == first_map(STORY));
        first.unwrap().left_empty.clone()
    };
    let leave = |names: &[&str], empty| MapStep::LeaveEmpty {
        places: names.iter().map(|name| place(name)).collect(),
        empty,
    };
    let mut page = Page::new(&["inn", "mill"]);
    page.done(&[
        put("barn", MapWhere::Anywhere),
        leave(&["inn", "mill", "barn"], true),
    ]);
    page.knows("barn");
    page.known.last_mut().unwrap().been = false;
    page.done(&[leave(&["inn"], true)]);
    assert_eq!(left(&page), [place("mill"), place("barn"), place("inn")]);
    page.done(&[leave(&["inn"], false)]);

    // Another name takes it along, and a page of its own ends it.
    let looks = MapLooks {
        name: Some("Old barn".into()),
        ..MapLooks::default()
    };
    page.done(&[MapStep::Look {
        item: at("barn"),
        looks,
    }]);
    assert_eq!(left(&page), [place("mill"), place("old barn")]);
    page.known.retain(|one| one.place != place("barn"));
    page.knows("old barn");
    let now = MapPlace::Piece(id(9));
    page.done(&[MapStep::Become {
        place: place("old barn"),
        now: now.clone(),
    }]);
    assert_eq!(left(&page), [place("mill")]);

    // Only for what can be seen and is nothing but a name.
    let hidden = (0, MapRefusal::Unknown);
    assert_eq!(page.change(&[leave(&["cave"], true)]), [hidden]);

    // The message that named it was written again. The next change forgets it.
    page.known.retain(|one| one.place != place("mill"));
    page.done(&[put("well", MapWhere::Anywhere)]);
    assert_eq!(left(&page), []);

    page.done(&[leave(&["inn"], true)]);
    page.done(&[MapStep::TakeOff { item: at("inn") }]);
    assert_eq!(left(&page), []);
}
