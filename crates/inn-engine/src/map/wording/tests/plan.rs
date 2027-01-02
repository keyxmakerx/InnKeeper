use super::super::plan::{Plan, plan_of};
use super::*;
use crate::map::{KnownRoom, RoomKind, Storey};

const INN: &str = "\
INSIDE
FLOOR Cellar
Wine cellar | small | barrels
FLOOR Ground floor
Taproom | large | old barrels, long benches, a mirror
Kitchen | usual | fire
FLOOR Upper floor
Upstairs corridor | usual | stairs
Guest room 1 | small | chest
Guest room 2 | small | chest
Guest room 3 | small | chest
AROUND IT
Stable yard | well, cart
END";

const VILLAGE: &str = "\
OUTSIDE sea
Harbour | south | sea, huts, boats
Market square | middle | square, well
Chapel | north-east | hill, chapel
Pine wood | north | wood
RIVER north to south
ROAD Harbour - Market square
END";

/// Every line but those that only say what has no picture.
pub(super) fn drawn(page: &mut Page, text: &str) -> Vec<String> {
    let read = page.read(text);
    let is_word = |line: &&ReadLine| matches!(line.problem, Some(LineProblem::NoPicture(_)));
    let lost: Vec<String> = read
        .lines
        .iter()
        .filter(is_word)
        .map(|one| one.line.clone())
        .collect();
    for line in &read.lines {
        assert!(line.problem.is_none() || is_word(&line), "{}", said(&read));
    }
    let settings = MapSettings::default();
    let changed = change(
        STORY,
        &settings,
        &page.maps,
        &page.seen(),
        page.looks_at,
        &read.steps,
    );
    let refused = changed
        .refused
        .iter()
        .map(|(at, _)| serde_json::to_string(&read.steps[*at as usize]).unwrap());
    assert_eq!(refused.collect::<Vec<_>>(), Vec::<String>::new(), "{text}");
    for map in changed.maps {
        map.check().unwrap();
        for spot in &map.spots {
            if let MapPlace::Loose(name) = &spot.place {
                page.knows(spot.place.clone(), Some(name.expose()));
            }
        }
        page.maps.retain(|old| old.id != map.id);
        page.maps.push(map);
    }
    lost
}

fn floor(page: &Page, name: &str) -> Uuid {
    if name == GROUND_FLOOR {
        return Uuid::nil();
    }
    let map = page.map();
    let floor = map.floors.iter().find(|floor| floor.name.expose() == name);
    floor
        .unwrap_or_else(|| panic!("{name}: {:?}", map.floors))
        .id
}

fn room(page: &Page, name: &str) -> Area {
    let place = MapPlace::loose(name);
    let shape = page
        .map()
        .shapes
        .iter()
        .find(|one| one.belongs.as_ref() == Some(&place));
    Area::of(&shape.unwrap_or_else(|| panic!("{name}")).points)
}

/// Rooms of one floor touch each other and never lie on each other.
fn is_house(page: &Page) {
    let map = page.map();
    let rooms: Vec<_> = map
        .shapes
        .iter()
        .filter(|one| one.ground == Some(MapGround::Room))
        .collect();
    assert!(rooms.len() > 1);
    for (at, one) in rooms.iter().enumerate() {
        let area = Area::of(&one.points);
        for other in &rooms[at + 1..] {
            let other_area = Area::of(&other.points);
            let wide = area.right.min(other_area.right) - area.left.max(other_area.left);
            let high = area.bottom.min(other_area.bottom) - area.top.max(other_area.top);
            assert!(
                one.floor != other.floor || wide <= 0 || high <= 0,
                "{one:?} {other:?}"
            );
        }
    }
}

#[test]
fn a_plan_is_told_from_lines() {
    assert_eq!(plan_of(INN), Some(Plan::Inside));
    assert_eq!(plan_of(VILLAGE), Some(Plan::Outside));
    assert_eq!(
        plan_of("```\nMAP\nINSIDE\nHall | large | table"),
        Some(Plan::Inside)
    );
    assert_eq!(plan_of("**INSIDE**"), Some(Plan::Inside));
    for lines in [
        "add room: Hall",
        "I would draw the INSIDE of it.",
        "Inside | large | bed",
        "",
    ] {
        assert_eq!(plan_of(lines), None, "{lines}");
    }
}

#[test]
fn an_inn_gets_its_floors_rooms_and_stairs() {
    let mut page = Page::new(&[]);
    assert_eq!(drawn(&mut page, INN), ["mirror"]);
    is_house(&page);
    let map = page.map();
    assert_eq!(map.floors.len(), 3);
    assert_eq!(map.floors[1].id, Uuid::nil());
    for (name, on) in [
        ("Wine cellar", "Cellar"),
        ("Taproom", "Ground floor"),
        ("Upstairs corridor", "Upper floor"),
        ("Guest room 3", "Upper floor"),
        ("Stable yard", "Ground floor"),
    ] {
        let spot = map
            .spots
            .iter()
            .find(|spot| spot.place == MapPlace::loose(name));
        assert_eq!(spot.unwrap().floor, floor(&page, on), "{name}");
    }
    let stairs = map.stairs.len();
    assert_eq!(stairs, 2);
    assert!(room(&page, "Taproom").wide() > room(&page, "Kitchen").wide());
    // The yard lies in front of the house and not in it.
    assert!(room(&page, "Stable yard").top >= room(&page, "Kitchen").bottom);
}

#[test]
fn a_village_gets_its_places_ground_and_ways() {
    let mut page = Page::new(&["Market square"]);
    assert_eq!(drawn(&mut page, VILLAGE), Vec::<String>::new());
    let map = page.map();
    assert_eq!(map.theme.from.expose(), "sea");
    assert_eq!(map.spots.len(), 4, "{:?}", map.spots);
    assert!(map.floors.len() < 2);
    assert_eq!(page.side("Pine wood", "Market square"), MapSide::North);
    assert_eq!(page.side("Harbour", "Market square"), MapSide::South);
    let has = |ground| {
        page.map()
            .shapes
            .iter()
            .any(|one| one.ground == Some(ground))
    };
    for ground in [
        MapGround::Water,
        MapGround::Growth,
        MapGround::Paved,
        MapGround::Rise,
    ] {
        assert!(has(ground), "{ground:?}");
    }
    assert!(!has(MapGround::Room));
}

#[test]
fn names_that_the_story_knows_are_not_drawn_twice() {
    let mut page = Page::new(&["Taproom", "Guest room 3", "The attic", "Stable yard"]);
    drawn(&mut page, INN);
    for name in ["Taproom", "Guest room 3", "Stable yard"] {
        let place = MapPlace::loose(name);
        let spots = page.map().spots.iter().filter(|spot| spot.place == place);
        assert_eq!(spots.count(), 1, "{name}");
    }
    // The plan forgot it, and it still gets walls, on a floor above.
    room(&page, "The attic");
    let attic = page
        .map()
        .spots
        .iter()
        .find(|spot| spot.place == MapPlace::loose("The attic"));
    assert_eq!(attic.unwrap().floor, floor(&page, "Upper floor"));
    is_house(&page);
}

#[test]
fn a_plan_adds_to_what_somebody_drew() {
    let mut page = Page::new(&["Hall"]);
    page.does("add room: Hall\nadd barrel, in Hall");
    let before = page.map().clone();
    drawn(
        &mut page,
        "INSIDE\nHall | large | chest\nLibrary | usual | crate\nEND",
    );
    let map = page.map();
    for shape in &before.shapes {
        assert!(map.shapes.contains(shape));
    }
    for thing in &before.things {
        assert!(map.things.contains(thing));
    }
    assert_eq!(map.spots.len(), 2);
    room(&page, "Library");

    let mut page = Page::new(&["Mill"]);
    page.does("add building: Mill, in the west");
    let before = page.map().spots.clone();
    drawn(
        &mut page,
        "OUTSIDE country\nMill | east | house\nOld oak | east | tree\nEND",
    );
    assert_eq!(
        page.map()
            .spots
            .iter()
            .find(|one| one.place == before[0].place),
        before.first()
    );
    assert_eq!(page.map().spots.len(), 2);
}

#[test]
fn a_plan_can_be_drawn_again() {
    let mut page = Page::new(&[]);
    drawn(&mut page, INN);
    let before = page.map().clone();
    drawn(&mut page, INN);
    let map = page.map();
    assert_eq!(map.floors, before.floors);
    assert_eq!(map.spots, before.spots);
    assert_eq!(map.shapes, before.shapes);
}

#[test]
fn a_hidden_name_in_a_plan_is_only_told_to_the_user() {
    let mut page = Page::new(&[]);
    page.hidden.push(MapPlace::loose("Wine cellar"));
    let read = page.read(INN);
    let hidden: Vec<&ReadLine> = read
        .lines
        .iter()
        .filter(|line| matches!(&line.problem, Some(LineProblem::Hidden(_))))
        .collect();
    assert_eq!(hidden.len(), 1, "{}", said(&read));
    assert!(!hidden[0].tried.is_empty());
    // What stays has walls without a trace of it, and all of it can be done.
    assert_eq!(page.cannot(&read), Vec::<usize>::new());
}

#[test]
fn what_small_models_make_of_a_plan_is_understood() {
    let mut page = Page::new(&[]);
    let lost = drawn(
        &mut page,
        "```\nINSIDE\n**DECK 1**\n- 3 cabins | small | 1 chest, door\n* GALLEY | usual | none\nDECK 2\nBridge | large |\n```",
    );
    assert!(lost.is_empty());
    let map = page.map();
    assert_eq!(map.spots.len(), 5);
    room(&page, "Cabin 3");
    room(&page, "Galley");
    is_house(&page);
    for odd in [
        "INSIDE",
        "OUTSIDE",
        "INSIDE\nEND",
        "OUTSIDE nowhere\n|||\n| | |",
        "INSIDE\nFLOOR\nFLOOR\n|",
    ] {
        Page::new(&["Hall"]).read(odd);
    }
    let many: String = (0..80)
        .map(|at| format!("Room no {at} | large | bed, bed, bed, bed\n"))
        .collect();
    let read = Page::new(&[]).read(&format!("INSIDE\n{many}"));
    assert!(
        read.lines
            .iter()
            .any(|line| line.problem == Some(LineProblem::TooMany))
    );
}

#[test]
fn a_plan_finds_the_map_that_it_is_for() {
    let page = Page::new(&["Lantern Inn", "Old mill", "Hall", "Kitchen"]);
    let whose = |here: Option<&str>, text: &str| {
        let here = here.map(MapPlace::loose);
        plan_for(
            &page.seen(),
            page.looks_at,
            &page.names,
            here.as_ref(),
            text,
        )
        .unwrap()
    };
    let inn = PlanFor::Inside(MapPlace::loose("Lantern Inn"));
    assert_eq!(whose(None, "INSIDE The Lantern Inn\nBar | large"), inn);
    assert_eq!(whose(Some("Lantern Inn"), "INSIDE\nBar | large"), inn);
    assert_eq!(
        whose(
            Some("Lantern Inn"),
            "INSIDE\nLantern Inn | large\nBar | large"
        ),
        inn
    );
    // Where the persona is does not count if the plan is of another house.
    assert_eq!(
        whose(Some("Old mill"), "INSIDE Lantern Inn\nBar | large"),
        inn
    );
    // A room is no house.
    assert_eq!(whose(Some("Kitchen"), "INSIDE\nBar | large"), PlanFor::Here);
    let school = "INSIDE Westbrook School\nHall | large";
    assert_eq!(whose(Some("Hall"), school), PlanFor::Here);
    assert_eq!(
        whose(Some("Old mill"), "INSIDE\nOld mill | large\nHall | large"),
        PlanFor::Here
    );
    assert_eq!(whose(None, "INSIDE Somewhere\nBar | large"), PlanFor::Here);
    assert_eq!(whose(Some("Lantern Inn"), VILLAGE), PlanFor::Here);
    let none = plan_for(
        &page.seen(),
        page.looks_at,
        &page.names,
        None,
        "add room: Bar",
    );
    assert!(none.is_none());
}

#[test]
fn a_floor_does_not_take_the_name_of_a_place() {
    let mut page = Page::new(&["Rooftop"]);
    drawn(
        &mut page,
        "INSIDE\nFLOOR Ground floor\nLibrary | usual\nHall | large\nFLOOR Rooftop\nRooftop | large\nEND",
    );
    let floor = floor(&page, "Top floor");
    let spots = &page.map().spots;
    assert!(
        spots
            .iter()
            .any(|spot| spot.place == MapPlace::loose("Rooftop") && spot.floor == floor)
    );
}

#[test]
fn words_that_a_model_puts_before_a_name_do_not_count() {
    let mut page = Page::new(&["Main deck", "Galley"]);
    drawn(
        &mut page,
        "INSIDE\nDECK Main deck | large\nGALLEY Galley | small\nFLOOR Ring corridor | usual\nEND | none",
    );
    assert_eq!(page.map().spots.len(), 3, "{:?}", page.map().spots);
    room(&page, "Ring corridor");

    let mut page = Page::new(&[]);
    drawn(
        &mut page,
        "OUTSIDE city\nSea | west | ships\nFox Wood | north\nRoad | middle\nROAD west to Fox Wood\nEND",
    );
    assert_eq!(page.map().spots.len(), 1);
    let has = |ground| {
        page.map()
            .shapes
            .iter()
            .any(|one| one.ground == Some(ground))
    };
    assert!(has(MapGround::Water) && has(MapGround::Growth));
}

#[test]
fn a_floor_can_be_a_place_as_well() {
    let mut page = Page::new(&["Main deck"]);
    drawn(
        &mut page,
        "INSIDE Halcyon\nFLOOR Below deck\nCargo hold | large | crates\nCrew quarters | usual | bunks\nFLOOR Main deck\nGalley | usual | stove\nEND",
    );
    let map = page.map();
    let deck = |name: &str| {
        let place = MapPlace::loose(name);
        map.spots
            .iter()
            .find(|spot| spot.place == place)
            .unwrap()
            .floor
    };
    assert_eq!(deck("Main deck"), deck("Galley"));
    assert_ne!(deck("Main deck"), deck("Cargo hold"));

    let mut page = Page::new(&[]);
    drawn(
        &mut page,
        "INSIDE\nFLOOR Ground floor\nHall | large\nLibrary | usual\nFLOOR Rooftop | large | bench\nEND",
    );
    assert_eq!(page.map().floors.len(), 2);
    room(&page, "Rooftop");
}

#[test]
fn a_plan_uses_the_names_of_the_story() {
    let mut page = Page::new(&["Alderbrook harbour", "Upstairs corridor"]);
    drawn(
        &mut page,
        "OUTSIDE country\nHarbour | south | boats\nInn | middle | stove\nCrow Wood | north | wood\nRoad | west | snow\nROAD Harbour - Inn\nEND",
    );
    let map = page.map();
    let has = |name: &str| {
        map.spots
            .iter()
            .any(|spot| spot.place == MapPlace::loose(name))
    };
    assert!(has("Alderbrook harbour") && has("Inn"));
    // The first is a copy of the example, and the other is no place.
    assert!(!has("Harbour") && !has("Crow Wood") && !has("Road"));
    assert_eq!(map.shapes.iter().filter(|shape| shape.line).count(), 2);
    // An inn is a house, and its stove stands inside.
    let count = |thing| map.things.iter().filter(|one| one.thing == thing).count();
    assert_eq!(
        (count(MapThingKind::Dwelling), count(MapThingKind::Fire)),
        (1, 0)
    );

    let mut page = Page::new(&["Upstairs corridor"]);
    drawn(
        &mut page,
        "INSIDE\nCorridor | usual\nBedroom | small | bed\nBath | small\nEND",
    );
    assert_eq!(page.map().spots.len(), 3);
    room(&page, "Upstairs corridor");
}

#[test]
fn floors_lie_as_their_names_say() {
    let mut page = Page::new(&["Balcony"]);
    drawn(
        &mut page,
        "INSIDE\nFLOOR Third floor\nHallway | usual\nBath | small\nFLOOR Ground floor\nStairwell | usual\nEND",
    );
    let map = page.map();
    let third = floor(&page, "Third floor");
    let at = |id: Uuid| map.floors.iter().position(|floor| floor.id == id);
    assert!(at(third) > at(Uuid::nil()));
    // What the plan forgot lies where most rooms are.
    let balcony = map
        .spots
        .iter()
        .find(|spot| spot.place == MapPlace::loose("Balcony"));
    assert_eq!(balcony.unwrap().floor, third);
}

#[test]
fn a_village_has_every_place_that_the_story_knows() {
    let mut page = Page::new(&["The inn", "Well square"]);
    drawn(&mut page, "OUTSIDE snow\nFrozen lake | west | lake\nEND");
    let map = page.map();
    assert_eq!(map.spots.len(), 3);
    let houses = map
        .things
        .iter()
        .filter(|one| one.thing == MapThingKind::Dwelling);
    assert_eq!(houses.count(), 1);
}

#[test]
fn a_house_with_rooms_that_the_plan_forgot_is_drawn_as_a_house() {
    let mut page = Page::new(&["Harbour", "The Copper Kettle", "Taproom", "Kitchen"]);
    for room in &mut page.known[2..] {
        room.room = Some(KnownRoom {
            house: MapPlace::loose("The Copper Kettle"),
            kind: RoomKind::Usual,
            storey: Storey::Entrance,
            by_kind: false,
        });
    }
    drawn(
        &mut page,
        "OUTSIDE village\nHarbour | south | lighthouse\nOld mill | west | mill\nEND",
    );
    let map = page.map();
    assert_eq!(map.spots.len(), 3);
    let has = |kind: MapThingKind| map.things.iter().filter(|one| one.thing == kind).count();
    assert_eq!(has(MapThingKind::Dwelling), 1);
}

#[test]
fn a_town_is_no_sea() {
    let mut page = Page::new(&["Swansea", "Ravencoast"]);
    drawn(
        &mut page,
        "OUTSIDE country\nSwansea | west | house, boat\nChelsea | north | house\nSaltbay | east | house\nThe sea | south\nEND",
    );
    let map = page.map();
    for name in ["Swansea", "Ravencoast", "Chelsea", "Saltbay"] {
        let place = MapPlace::loose(name);
        assert!(map.spots.iter().any(|spot| spot.place == place), "{name}");
    }
    assert_eq!(map.spots.len(), 4);
    let is_water = |shape: &&inn_protocol::MapShape| shape.ground == Some(MapGround::Water);
    assert_eq!(map.shapes.iter().filter(is_water).count(), 1);

    // One that the story knows is a place, whatever it is called.
    let mut page = Page::new(&["The bay"]);
    drawn(&mut page, "OUTSIDE country\nThe bay | west\nEND");
    assert_eq!(page.map().spots.len(), 1);
}

#[test]
fn no_room_is_lost_on_a_very_full_floor() {
    let names = |many: usize| -> Vec<String> { (1..=many).map(|n| format!("Cabin {n}")).collect() };
    for known in [0, 1, 7, 20, 40] {
        let names = names(known);
        let mut page = Page::new(&names.iter().map(|name| &**name).collect::<Vec<_>>());
        let around: Vec<String> = (1..=16).map(|n| format!("Yard {n} | usual")).collect();
        let text = format!(
            "INSIDE The Halcyon\nPantry | small | shelf\nHallway | long\nAROUND IT\n{}\nEND",
            around.join("\n")
        );
        // Nothing is refused in there.
        drawn(&mut page, &text);
        let map = page.map();
        assert_eq!(map.spots.len(), known + 18);
        for (at, one) in map.shapes.iter().enumerate() {
            let one = Area::of(&one.points);
            let mut others = map.shapes[at + 1..].iter();
            assert!(!others.any(|other| one.meets(Area::of(&other.points))));
        }
    }
}

#[test]
fn what_a_plan_puts_at_a_place_goes_with_it() {
    let mut page = Page::new(&[]);
    drawn(&mut page, INN);
    assert!(!page.map().things.is_empty());
    assert!(page.map().things.iter().all(|one| one.belongs.is_some()));

    let mut page = Page::new(&[]);
    drawn(
        &mut page,
        "OUTSIDE country\nCove | north | hill, tower\nEND",
    );
    let map = page.map();
    let cove = Some(MapPlace::loose("Cove"));
    assert!(map.things.len() == 1 && map.shapes.len() == 1);
    assert!(map.things.iter().all(|one| one.belongs == cove));
    assert!(map.shapes.iter().all(|one| one.belongs == cove));
}

#[test]
fn a_tower_is_a_block_of_flats_only_in_a_city() {
    for (start, wanted) in [("country", "tower"), ("snow", "tower"), ("city", "block")] {
        let mut page = Page::new(&[]);
        let plan = format!("OUTSIDE {start}\nThe hill | north | tower\nEND");
        drawn(&mut page, &plan);
        let forms = |page: &Page| {
            let things = page.map().things.iter();
            let forms = things.map(|one| (one.thing, one.form.expose().clone()));
            forms.collect::<Vec<_>>()
        };
        let one = (MapThingKind::Dwelling, wanted.to_owned());
        assert_eq!(forms(&page), [one], "{start}");
        // Drawn again it is the same one, and by hand and by its name it is no other.
        assert!(page.read(&plan).steps.is_empty(), "{start}");
        page.does("add tower\nadd tower block");
        let found = forms(&page);
        assert_eq!((&*found[1].1, &*found[2].1), (wanted, "block"));
    }
}

#[test]
fn a_second_plan_adds_only_what_is_new() {
    let mut page = Page::new(&[]);
    drawn(&mut page, INN);
    let before = page.map().clone();
    assert!(!before.things.is_empty());
    assert!(page.read(INN).steps.is_empty());
    drawn(
        &mut page,
        "INSIDE\nTaproom | large | 1 harpsichord, chest\nEND",
    );
    assert_eq!(page.map().things.len(), before.things.len() + 1);
    assert_eq!(page.map().spots.len(), before.spots.len());
}

#[test]
fn a_plan_uses_the_floors_that_the_story_named() {
    let inn = MapPlace::loose("The Copper Kettle");
    let kettle = |rooms: &[(&str, Storey)]| {
        let mut page = Page::new(&["The Copper Kettle"]);
        for (name, storey) in rooms {
            page.knows(MapPlace::loose(name), Some(name));
            page.known.last_mut().unwrap().room = Some(KnownRoom {
                house: inn.clone(),
                kind: RoomKind::Usual,
                storey: *storey,
                by_kind: false,
            });
        }
        let maps = page.seen().maps;
        page.looks_at = maps.iter().find(|map| map.inside.is_some()).unwrap().map;
        page
    };
    // It gets another id once it is stored.
    let draw = |page: &mut Page, text: &str| {
        drawn(page, text);
        page.maps.retain(|map| map.inside.as_ref() == Some(&inn));
        page.looks_at = page.maps[0].id;
    };
    let floors = |page: &Page| -> Vec<String> {
        let floors = page.map().floors.iter();
        floors.map(|floor| floor.name.expose().clone()).collect()
    };
    let on = |page: &Page, name: &str| {
        let map = page.map();
        let place = MapPlace::loose(name);
        let spot = map.spots.iter().find(|spot| spot.place == place).unwrap();
        let at = map.floors.iter().position(|floor| floor.id == spot.floor);
        at.unwrap()
    };

    let mut page = kettle(&[
        ("Taproom", Storey::Entrance),
        ("Upstairs corridor", Storey::Above),
        ("Old cellar", Storey::Below),
        ("Mara's room", Storey::Above),
    ]);
    draw(&mut page, INN);
    is_house(&page);
    assert_eq!(floors(&page), ["Below", "", "Upstairs"]);
    for (name, floor) in [
        ("Wine cellar", 0),
        ("Old cellar", 0),
        ("Taproom", 1),
        ("Kitchen", 1),
        ("Upstairs corridor", 2),
        ("Guest room 2", 2),
        ("Mara's room", 2),
    ] {
        assert_eq!(on(&page, name), floor, "{name}");
    }
    assert_eq!(page.map().stairs.len(), 2);

    // One floor that the plan forgot, and one that is new.
    let mut page = kettle(&[("Taproom", Storey::Entrance), ("Attic", Storey::Top)]);
    draw(
        &mut page,
        "INSIDE\nFLOOR Cellar\nVault | small | chest\nFLOOR Ground floor\nTaproom | large\nEND",
    );
    assert_eq!(floors(&page), ["Cellar", "", "Top floor"]);
    assert_eq!(
        [on(&page, "Vault"), on(&page, "Taproom"), on(&page, "Attic")],
        [0, 1, 2]
    );
    assert_eq!(page.map().stairs.len(), 2);

    // A plan without floors is about the one where one comes in.
    let mut page = kettle(&[("Taproom", Storey::Entrance), ("Old cellar", Storey::Below)]);
    draw(
        &mut page,
        "INSIDE\nTaproom | large\nKitchen | usual | fire\nEND",
    );
    assert_eq!([on(&page, "Kitchen"), on(&page, "Old cellar")], [1, 0]);
}

#[test]
fn what_a_place_is_needs_no_picture_of_its_own() {
    let mut page = Page::new(&[]);
    let text = "OUTSIDE\nRiver Street | south | street\nHill | north | university\nMill | east | harp\nEND";
    assert_eq!(drawn(&mut page, text), ["harp"]);
}
