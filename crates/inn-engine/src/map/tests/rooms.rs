use inn_protocol::{MapGround, MapSown, MapThingKind, Private};

use super::*;

/// Only what the stamps say, one after the other, with Tom in each.
fn story(stamps: &[&str]) -> MapQuestion {
    let mut question = question();
    question.maps.clear();
    question.pieces.clear();
    for stamp in stamps {
        question.say(stamp, &[TOM], "They look around.");
    }
    question
}

/// What the drawing has under each house, by name, and what lies around the houses.
fn drawn(question: &MapQuestion) -> (Vec<String>, Vec<(String, Vec<String>)>) {
    let view = question.view();
    let all = view.places.iter().chain(&view.drawn);
    let names: HashMap<&MapPlace, &str> = all.map(|one| (&one.id, &*one.name)).collect();
    let on = |ground: &Ground| -> Vec<String> {
        let spots = ground.spots.iter();
        spots.map(|spot| names[&spot.place].to_owned()).collect()
    };
    let (outer, houses): (Vec<&Ground>, Vec<&Ground>) = view
        .atlas
        .maps
        .iter()
        .partition(|ground| ground.inside.is_none());
    let mut houses: Vec<(String, Vec<String>)> = houses
        .into_iter()
        .map(|ground| {
            (
                names[ground.inside.as_ref().unwrap()].to_owned(),
                on(ground),
            )
        })
        .collect();
    houses.sort();
    (outer.into_iter().flat_map(on).collect(), houses)
}

fn house(name: &str, rooms: &[&str]) -> (String, Vec<String>) {
    let rooms = rooms.iter().map(|room| (*room).to_owned());
    (name.to_owned(), rooms.collect())
}

/// The walls of each room, by its place.
fn walls(question: &MapQuestion) -> HashMap<MapPlace, Vec<MapPoint>> {
    let maps = question.view().atlas.maps;
    let shapes = maps.into_iter().flat_map(|map| map.shapes);
    shapes
        .map(|shape| (shape.belongs.unwrap(), shape.edges[0].clone()))
        .collect()
}

#[test]
fn rooms_lie_in_their_house_and_not_in_open_country() {
    for (stamps, around, name, rooms) in [
        (
            &[
                "The Copper Kettle, taproom",
                "Kitchen, The Copper Kettle",
                "Upstairs corridor, The Copper Kettle",
                "Guest room 3",
                "Stable yard",
            ][..],
            &["The Copper Kettle", "Stable yard"][..],
            "The Copper Kettle",
            &["Taproom", "Kitchen", "Upstairs corridor", "Guest room 3"][..],
        ),
        (
            &["Kitchen, the flat", "Hallway", "Balcony", "Mira's room"],
            &["The flat"],
            "The flat",
            &["Kitchen", "Hallway", "Balcony", "Mira's room"],
        ),
        (
            &[
                "Main deck, the Halcyon",
                "Captain's cabin",
                "Galley",
                "Cargo hold",
            ],
            &["The Halcyon"],
            "The Halcyon",
            &["Main deck", "Captain's cabin", "Galley", "Cargo hold"],
        ),
        (
            &["Bridge, Kestrel Station", "Med bay", "Lab", "Crew quarters"],
            &["Kestrel Station"],
            "Kestrel Station",
            &["Bridge", "Med bay", "Lab", "Crew quarters"],
        ),
        // Nobody has said which house it is.
        (
            &["Classroom 2B", "Hallway", "Cafeteria", "School library"],
            &["Indoors"],
            "Indoors",
            &["Classroom 2B", "Hallway", "Cafeteria", "School library"],
        ),
        // Its name says that it is a house, so the rooms are no places of their own.
        (
            &[
                "The inn",
                "The dark kitchen",
                "The inn, upstairs",
                "The kitchen",
            ],
            &["The inn"],
            "The inn",
            &["Kitchen"],
        ),
        // The village around it stays what it is.
        (
            &[
                "Alderbrook, the market square",
                "The Lantern Inn, common room",
                "Kitchen",
                "The chapel",
                "Alderbrook harbour",
                "The Lantern Inn, cellar",
            ],
            &[
                "Alderbrook",
                "The Lantern Inn",
                "The chapel",
                "Alderbrook harbour",
            ],
            "The Lantern Inn",
            &["Common room", "Kitchen", "Cellar"],
        ),
    ] {
        let question = story(stamps);
        let (outer, houses) = drawn(&question);
        assert_eq!(outer, around, "{stamps:?}");
        assert_eq!(houses, [house(name, rooms)]);

        let maps = question.view().atlas.maps;
        let shapes: Vec<&GroundShape> = maps.iter().flat_map(|map| &map.shapes).collect();
        for one in &shapes {
            let others = shapes.iter().filter(|other| other.floor == one.floor);
            let others = others.filter(|other| other.id != one.id);
            let area = |shape: &GroundShape| room::Area::of(&shape.edges[0]);
            let others: Vec<room::Area> = others.map(|other| area(other)).collect();
            assert!(others.iter().all(|other| !area(one).meets(*other)));
            let touches = |other: &room::Area| room::shared_wall(area(one), *other).is_some();
            assert!(others.is_empty() || others.iter().any(touches));
        }
    }
}

#[test]
fn rather_a_plain_place_than_a_guessed_house() {
    for (stamps, around) in [
        (
            &["Market square", "Kitchen"][..],
            &["Market square", "Kitchen"][..],
        ),
        (
            &["The Lantern Inn", "The library", "The office"],
            &["The Lantern Inn", "The library", "The office"],
        ),
        (
            &["Port Verity, the docks", "Port Verity, kitchen"],
            &["Port Verity"],
        ),
        (
            &["Detective's office", "Central station", "Bakery"],
            &["Detective's office", "Central station", "Bakery"],
        ),
        (
            &[
                "The forest floor",
                "The river bed",
                "Ash Desert, by the well",
            ],
            &["The forest floor", "The river bed", "Ash Desert"],
        ),
        // Two houses may lie in what was one before.
        (
            &["Saltwick, kitchen", "Saltwick, the harbour"],
            &["Saltwick"],
        ),
    ] {
        let (outer, houses) = drawn(&story(stamps));
        assert_eq!(outer, around);
        assert_eq!(houses, [], "{stamps:?}");
    }
}

#[test]
fn two_houses_keep_two_kitchens() {
    let question = story(&[
        "The Grey Heron, kitchen",
        "The harbour",
        "The Copper Kettle, taproom",
        "The Copper Kettle, kitchen",
    ]);
    let houses = [
        house("The Copper Kettle", &["Taproom", "Kitchen"]),
        house("The Grey Heron", &["Kitchen"]),
    ];
    assert_eq!(drawn(&question).1, houses);

    // Also where the words alone would be one place.
    let mut question = story(&["The Grey Heron, galley", "Kitchen", "The harbour"]);
    question.say("The Copper Kettle, taproom", &[TOM], "Four.");
    let tom = question.say("Kitchen", &[TOM], "Five.").id;
    let houses = [
        house("The Copper Kettle", &["Taproom", "Kitchen"]),
        house("The Grey Heron", &["Galley", "Kitchen"]),
    ];
    assert_eq!(drawn(&question).1, houses);
    let view = question.view();
    let tom = view.people.iter().find(|one| {
        one.seen
            .as_ref()
            .is_some_and(|seen| seen.moment.message == tom)
    });
    let (ground, _) = view
        .atlas
        .stands(tom.unwrap().room.as_ref().unwrap())
        .unwrap();
    assert_eq!(ground.inside, Some(loose("copper kettle")));
}

#[test]
fn who_is_where_stays_and_only_the_drawing_says_which_room() {
    let mut question = story(&["The Copper Kettle, taproom"]);
    question.say("", &[TOM, MARA], "Two.");
    let mara = question.person(MARA).unwrap();
    assert_eq!(mara.at, Some(loose("copper kettle")));
    assert_eq!(mara.room, Some(loose("taproom, copper kettle")));
    assert_eq!(question.places(), [loose("copper kettle")]);
    let last = question.say("", &[TOM, MARA], "She gets up.");
    heads(last, MARA, Some("the harbour"), false);
    question.pass(2, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().room, None);
}

#[test]
fn a_new_room_moves_no_other() {
    let stamps = [
        "The Copper Kettle, taproom",
        "Kitchen, The Copper Kettle",
        "The harbour",
        "The Copper Kettle, cellar",
        "The Copper Kettle, guest room 1",
        "Greywether Pass",
        "The Copper Kettle, guest room 2",
        "The Copper Kettle, pantry",
        "The Copper Kettle, great hall",
        "The Copper Kettle, balcony",
    ];
    let mut before = walls(&story(&stamps[..1]));
    for count in 2..=stamps.len() {
        let question = story(&stamps[..count]);
        let now = walls(&question);
        assert!(before.iter().all(|(room, walls)| now[room] == *walls));
        assert!(now == walls(&question));
        before = now;
    }
    assert_eq!(before.len(), 8);
}

#[test]
fn a_room_that_somebody_does_not_know_leaves_no_trace() {
    let mut question = story(&["The Copper Kettle, taproom"]);
    question.say("The Copper Kettle, kitchen", &[TOM], "Two.");
    let mut without = question.clone();
    // Only Mara goes there, and what comes after must not lie around a gap.
    let secret = question.say("The Copper Kettle, QUILL cellar", &[MARA], "Three.");
    let secret = secret.id;
    without.say("", &[MARA], "Three.");
    for question in [&mut question, &mut without] {
        question.say("The Copper Kettle, guest room", &[TOM], "Four.");
    }
    assert_eq!(question.json(), without.json());
    assert!(!question.json().to_lowercase().contains("quill"));
    question.persona = MARA;
    let mara = question.view();
    assert!(mara.drawn.iter().any(|room| room.name == "QUILL cellar"));
    assert!(mara.people.iter().any(|one| {
        one.seen
            .as_ref()
            .is_some_and(|seen| seen.moment.message == secret)
    }));
    assert!(!question.json().contains("aproom"));

    // The editor sees them all, and nothing moves for it.
    question.persona = TOM;
    let was = walls(&question);
    question.hidden = true;
    let now = walls(&question);
    assert!(was.iter().all(|(room, walls)| now[room] == *walls));
    assert_eq!(now.len(), was.len() + 1);
}

#[test]
fn a_house_that_is_a_secret_shows_no_rooms() {
    let mut question = question();
    question.maps.clear();
    question.pieces[1].name = "The Grey House".to_owned().into();
    question.settings.everyone = true;
    question.say("Market", &[TOM, MARA], "One.");
    question.say("The Grey House, cellar", &[MARA], "Two.");
    question.say("Market", &[TOM], "They speak of The Grey House.");
    question.say("The cellar", &[TOM], "Four.");
    let view = question.view();
    assert_eq!(view.atlas.maps.len(), 1);
    assert_eq!(view.drawn.len(), 0);
}

#[test]
fn a_map_that_somebody_drew_stays_as_it_is() {
    let stamps = ["The Copper Kettle, taproom", "Kitchen, The Copper Kettle"];
    // They made a map of the house themselves.
    let mut question = story(&stamps);
    let mut inner = StoryMap::new(id(77), String::new().into());
    inner.inside = Some(loose("copper kettle"));
    inner.shapes = vec![MapShape {
        belongs: None,
        ..room("77")
    }];
    question.maps.push(inner);
    let view = question.view();
    let ground = view.atlas.maps.iter().find(|ground| ground.map == id(77));
    assert_eq!(ground.unwrap().shapes.len(), 1);
    assert_eq!((view.atlas.maps.len(), view.drawn.len()), (2, 0));

    // Or they put the kitchen somewhere.
    let mut question = story(&stamps);
    let mut first = StoryMap::new(first_map(id(50)), String::new().into());
    let spot = MapSpot {
        place: loose("kitchen"),
        at: MapPoint(500, 700),
        floor: Uuid::nil(),
    };
    first.spots = vec![spot.clone()];
    question.maps.push(first);
    let (outer, houses) = drawn(&question);
    assert_eq!(outer, ["The Copper Kettle", "Kitchen"]);
    assert_eq!(houses, [house("The Copper Kettle", &["Taproom"])]);
    assert!(question.view().atlas.maps[0].spots.contains(&spot));

    // Or took the house off.
    question.maps[0].left_off = vec![loose("copper kettle")];
    assert_eq!(drawn(&question), (vec!["Kitchen".to_owned()], vec![]));
}

fn room(name: &str) -> MapShape {
    serde_json::from_value(json!({
        "id": id(78), "ground": MapGround::Room, "points": [[0, 0], [900, 0], [900, 900]],
        "name": Private::from(name.to_owned()), "floor": Uuid::nil(),
    }))
    .unwrap()
}

/// As the page does it.
fn change_map(question: &mut MapQuestion, map: Uuid, steps: &[MapStep]) -> usize {
    let MapView { known, ways, .. } = question.view();
    let (story, settings) = (question.story, question.settings.clone());
    let seen = draw_to_change(story, settings.seed, &question.maps, &known, &ways);
    let changed = change(story, &settings, &question.maps, &seen, map, steps);
    assert_eq!(changed.refused, []);
    let count = changed.maps.len();
    for mut map in changed.maps {
        map.check().unwrap();
        if changed.houses.contains(&map.id) {
            map.id = id(7_000 + question.maps.len() as u128);
        }
        question.maps.retain(|old| old.id != map.id);
        question.maps.push(map);
    }
    count
}

#[test]
fn a_change_keeps_the_house_as_it_was_laid_out() {
    let mut question = story(&["The Copper Kettle, taproom", "Kitchen, The Copper Kettle"]);
    let was = walls(&question);
    let map = |question: &MapQuestion| {
        let maps = question.view().atlas.maps;
        maps.iter()
            .find(|ground| ground.inside.is_some())
            .unwrap()
            .map
    };
    let house = map(&question);
    // What is done outside does not store the house.
    let on_the_first = MapStep::Place {
        place: loose("copper kettle"),
        at: MapWhere::Exactly(MapPoint(1_000, 1_000)),
        floor: Uuid::nil(),
    };
    let first = first_map(question.story);
    assert_eq!(change_map(&mut question, first, &[on_the_first]), 1);
    assert!(question.maps[0].id == first && walls(&question) == was);

    let table = MapStep::Thing {
        id: id(900),
        thing: MapThingKind::Seat,
        form: String::new(),
        at: MapWhere::In(MapItem::Place(loose("kitchen"))),
        floor: Uuid::nil(),
    };
    assert_eq!(change_map(&mut question, house, &[table]), 1);
    // The id that it had tells of the name to whoever tries names.
    assert_ne!(map(&question), house);
    assert!(walls(&question) == was);
    let house = map(&question);
    let stored = question.maps.iter().find(|map| map.id == house).unwrap();
    assert_eq!((stored.shapes.len(), stored.spots.len()), (2, 2));

    // Rooms still come by themselves, and the others stay.
    question.say("The Copper Kettle, cellar", &[TOM], "Three.");
    let now = walls(&question);
    assert_eq!(now.len(), 3);
    assert!(was.iter().all(|(room, walls)| now[room] == *walls));
    assert!(
        question
            .view()
            .atlas
            .maps
            .iter()
            .all(|ground| ground.ways.is_empty())
    );
}

#[test]
fn a_piece_is_a_room_of_the_one_house_that_it_goes_with() {
    let mut question = question();
    question.maps.clear();
    question.pieces.push(place(20, "The Wine Cellar"));
    question.pieces[3].links = vec![id(20), id(HARBOUR)];
    let (_, houses) = drawn(&question);
    assert_eq!(houses, [house("The Inn", &["The Wine Cellar"])]);
    question.pieces[4].spoiler = true;
    assert_eq!(drawn(&question).1, []);
    question.pieces[4].spoiler = false;
    question.pieces.push(place(21, "Greywether Castle"));
    question.pieces[4].links = vec![id(21)];
    assert_eq!(drawn(&question).1, []);
}

#[test]
fn a_house_that_becomes_a_piece_keeps_its_rooms() {
    let mut question = story(&["The Copper Kettle, taproom", "The Copper Kettle, kitchen"]);
    let layout = |question: &MapQuestion| {
        let mut walls: Vec<Vec<MapPoint>> = walls(question).into_values().collect();
        walls.sort_by_key(|walls| walls[0].0);
        walls
    };
    let was = layout(&question);
    let now = on(20);
    let step = MapStep::Become {
        place: loose("copper kettle"),
        now: now.clone(),
    };
    let first = first_map(question.story);
    change_map(&mut question, first, &[step]);
    question.pieces.push(place(20, "The Copper Kettle"));
    assert!(layout(&question) == was);
    question.say("The Copper Kettle, cellar", &[TOM], "Three.");
    assert_eq!(layout(&question).len(), 3);

    // And if it turns out to be another place.
    let mut other = place(21, "The Kettle");
    other.links = Vec::new();
    question.pieces.push(other);
    question.pieces.retain(|piece| piece.id != id(20));
    question.pieces[0].usage.words.any = vec!["Copper Kettle".to_owned().into()];
    let same = crate::story::Same {
        piece: id(20),
        is: id(21),
    };
    maps_here(&mut question.maps, &mut Vec::new(), &[same]);
    let now = layout(&question);
    assert_eq!(now.len(), 3);
    assert!(was.iter().all(|walls| now.contains(walls)));
}

/// The house, once somebody has put a table into its taproom.
fn with_a_table(mut question: MapQuestion, table: u128) -> MapQuestion {
    let maps = question.view().atlas.maps;
    let house = maps.iter().find(|ground| ground.inside.is_some()).unwrap();
    let table = MapStep::Thing {
        id: id(table),
        thing: MapThingKind::Seat,
        form: String::new(),
        at: MapWhere::In(MapItem::Place(house.spots[0].place.clone())),
        floor: Uuid::nil(),
    };
    change_map(&mut question, house.map, &[table]);
    question
}

#[test]
fn a_stored_house_has_no_gap_for_a_room_that_somebody_does_not_know() {
    let tom = |has_secret: bool| {
        let mut question = story(&["The Copper Kettle, taproom", "The Copper Kettle, kitchen"]);
        question.say("The Copper Kettle, kitchen", &[MARA, TOM], "Three.");
        let place = ["", "The Copper Kettle, pantry"][usize::from(has_secret)];
        question.say(place, &[MARA], "Four.");
        question.persona = MARA;
        let mut question = with_a_table(question, 900);
        question.persona = TOM;
        question.say("The Copper Kettle, guest room", &[TOM], "Five.");
        question
    };
    let question = tom(true);
    let house = |question: &MapQuestion| {
        let maps = question.view().atlas.maps;
        maps.into_iter().find(|ground| ground.inside.is_some())
    };
    assert!(house(&question).unwrap().shapes == house(&tom(false)).unwrap().shapes);
    assert_eq!(walls(&question).len(), 3);

    // Whoever knows both sees them side by side, also when Tom's house was changed since.
    let mut question = with_a_table(question, 901);
    assert_eq!(walls(&question).len(), 3);
    question.say("The Copper Kettle, pantry", &[TOM], "Six.");
    let mut corners: Vec<_> = walls(&question).into_values().map(|room| room[0]).collect();
    corners.sort_unstable_by_key(|at| (at.0, at.1));
    corners.dedup();
    assert_eq!(corners.len(), 4);
}

#[test]
fn a_walk_takes_as_long_as_in_a_house_that_somebody_drew() {
    for (stamps, to, takes) in [
        (&["Main deck, the Halcyon", "Galley"][..], "Main deck", 1),
        (&["Main deck, the Halcyon", "Galley"], "The harbour", 2),
        (
            &["Galley, the Halcyon", "Galley", "The harbour"],
            "Galley",
            2,
        ),
    ] {
        let mut question = story(&["The harbour"]);
        for stamp in stamps {
            question.say(stamp, &[TOM, MARA], "They look around.");
        }
        let last = question.messages.last_mut().unwrap();
        heads(last, MARA, Some(to), false);
        let mut took = 0;
        while question.person(MARA).unwrap().walk.is_some() || took == 0 {
            question.pass(1, &[TOM]);
            took += 1;
            assert!(took < 9, "{stamps:?} {to}");
        }
        assert_eq!(took, takes, "{stamps:?} {to}");
    }
}

#[test]
fn what_grows_in_a_room_that_somebody_does_not_know_tells_nothing() {
    let house = |has_plants: bool| {
        let mut question = story(&["Market"]);
        question.say("The Copper Kettle, cellar", &[MARA], "Two.");
        question.persona = MARA;
        question.maps = question.view().atlas.houses;
        if has_plants {
            question.maps[0].sown = vec![MapSown {
                id: id(950),
                mix: Vec::new(),
                laid: Vec::new(),
                belongs: Some(loose("cellar, copper kettle")),
                floor: Uuid::nil(),
            }];
        }
        question.persona = TOM;
        question.say("The Copper Kettle, taproom", &[TOM], "Three.");
        walls(&question)
    };
    assert_eq!(house(false).len(), 1);
    assert!(house(true) == house(false));
}

/// The rooms on each floor of the house, from the lowest.
fn floors(question: &MapQuestion) -> Vec<(String, Vec<String>)> {
    let view = question.view();
    let maps = view.atlas.maps.iter();
    let house = maps.clone().find(|ground| ground.inside.is_some());
    let house = house.unwrap();
    let all = || view.places.iter().chain(&view.drawn);
    let on = |floor: Uuid| {
        let spots = house.spots.iter().filter(|spot| spot.floor == floor);
        spots
            .map(|spot| all().find(|one| one.id == spot.place).unwrap().name.clone())
            .collect()
    };
    let floors = house.floors.iter();
    floors
        .map(|floor| (floor.name.expose().clone(), on(floor.id)))
        .collect()
}

fn floor(name: &str, rooms: &[&str]) -> (String, Vec<String>) {
    house(name, rooms)
}

#[test]
fn rooms_lie_on_the_floor_that_their_names_say() {
    for (stamps, wanted) in [
        (
            &[
                "The Lantern Inn, common room",
                "Upstairs corridor",
                "Guest room 3",
                "Kitchen",
                "The Lantern Inn, cellar",
                "Attic",
            ][..],
            vec![
                floor("Below", &["Cellar"]),
                floor("", &["Common room", "Kitchen"]),
                floor("Upstairs", &["Upstairs corridor", "Guest room 3"]),
                floor("Top floor", &["Attic"]),
            ],
        ),
        // Nobody has said that there is an upper floor.
        (
            &["Kitchen, the flat", "Bedroom", "Mira's room"],
            vec![floor("", &["Kitchen", "Bedroom", "Mira's room"])],
        ),
        (
            &["Classroom 2B", "Hallway", "Rooftop"],
            vec![
                floor("", &["Classroom 2B", "Hallway"]),
                floor("Top floor", &["Rooftop"]),
            ],
        ),
    ] {
        let question = story(stamps);
        let mut found = floors(&question);
        if let [only] = &mut found[..] {
            only.0.clear();
        }
        assert_eq!(found, wanted, "{stamps:?}");
        // Each has stairs to the next, which end in a room on both.
        let maps = question.view().atlas.maps;
        let house = maps.iter().find(|ground| ground.inside.is_some()).unwrap();
        assert_eq!(house.stairs.len(), wanted.len() - 1);
        for stairs in &house.stairs {
            for floor in &stairs.floors {
                let mut on = house.shapes.iter().filter(|shape| shape.floor == *floor);
                assert!(on.any(|shape| room::is_inside(&shape.edges[0], stairs.at)));
            }
        }
    }
}

#[test]
fn a_floor_shows_to_nobody_who_knows_no_room_on_it() {
    let tom = |has_cellar: bool| {
        let mut question = story(&["The Copper Kettle, taproom", "The Copper Kettle, kitchen"]);
        question.say("The Copper Kettle, kitchen", &[MARA, TOM], "Three.");
        let place = ["", "The Copper Kettle, cellar"][usize::from(has_cellar)];
        question.say(place, &[MARA], "Four.");
        question.persona = MARA;
        let seen = question.view().atlas.maps;
        let seen = seen.iter().find(|ground| ground.inside.is_some()).unwrap();
        assert_eq!(seen.floors.len(), 1 + usize::from(has_cellar));
        let mut question = with_a_table(question, 900);
        question.persona = TOM;
        question
    };
    let house = |question: &MapQuestion| {
        let maps = question.view().atlas.maps;
        maps.into_iter().find(|ground| ground.inside.is_some())
    };
    let (with, without) = (house(&tom(true)).unwrap(), house(&tom(false)).unwrap());
    assert_eq!(with.floors.len(), 1);
    assert!(with.stairs.is_empty());
    assert!(with.shapes == without.shapes && with.spots == without.spots);
    let names = |ground: &Ground| ground.floors[0].name.expose().clone();
    assert_eq!(names(&with), names(&without));

    // Once he was there too, it is the same floor and no second one.
    let mut question = tom(true);
    question.say("The Copper Kettle, cellar", &[TOM], "Five.");
    assert_eq!(floors(&question).len(), 2);
    question.say("The Copper Kettle, wine cellar", &[TOM], "Six.");
    assert_eq!(floors(&question)[0].1.len(), 2);
}

/// The floors of the house by name, also while it is changed, and its stairs.
fn storeys(question: &MapQuestion) -> (Vec<String>, Vec<String>, Vec<(MapPoint, usize)>) {
    let MapView {
        known, ways, atlas, ..
    } = question.view();
    let (story, seed) = (question.story, question.settings.seed);
    let changing = draw_to_change(story, seed, &question.maps, &known, &ways);
    let house = |atlas: Atlas| {
        let mut maps = atlas.maps.into_iter();
        maps.find(|ground| ground.inside.is_some()).unwrap()
    };
    let names = |ground: &Ground| -> Vec<String> {
        let floors = ground.floors.iter();
        floors.map(|floor| floor.name.expose().clone()).collect()
    };
    let (seen, changing) = (house(atlas), house(changing));
    let stairs = seen.stairs.iter();
    let stairs = stairs.map(|one| (one.at, one.floors.len())).collect();
    (names(&seen), names(&changing), stairs)
}

#[test]
fn a_stored_floor_that_somebody_does_not_know_tells_nothing() {
    for (secret, own) in [
        ("upstairs corridor", "upstairs study"),
        ("upstairs corridor", "attic"),
        ("cellar", "wine cellar"),
        ("attic", "rooftop"),
    ] {
        let tom = |has_secret: bool| {
            let mut question = story(&["The Copper Kettle, taproom", "The Copper Kettle, kitchen"]);
            question.say("The Copper Kettle, kitchen", &[MARA, TOM], "Three.");
            question.persona = MARA;
            let mut question = with_a_table(question, 900);
            let place = format!("The Copper Kettle, {secret}");
            question.say(if has_secret { &place } else { "" }, &[MARA], "Four.");
            let mut question = with_a_table(question, 901);
            question.persona = TOM;
            question
        };
        let (mut with, mut without) = (tom(true), tom(false));
        assert_eq!(storeys(&with), storeys(&without), "{secret}");
        assert_eq!(storeys(&with).1.len(), 1, "{secret}");
        // Nor does it once he hears of a room there himself, before and after it is stored.
        for question in [&mut with, &mut without] {
            question.say(&format!("The Copper Kettle, {own}"), &[TOM], "Five.");
        }
        assert_eq!(storeys(&with), storeys(&without), "{secret}, {own}");
        let (mut with, without) = (with_a_table(with, 902), with_a_table(without, 902));
        assert_eq!(storeys(&with), storeys(&without), "{secret}, {own}");
        let (seen, changing, stairs) = storeys(&with);
        assert_eq!((seen.len(), changing.len(), stairs.len()), (2, 2, 1));
        // And his is a secret from her.
        with.persona = MARA;
        assert_eq!(storeys(&with).1.len(), 2, "{secret}, {own}");
    }
}

#[test]
fn a_room_has_a_door_to_the_deck_or_balcony_beside_it() {
    let doors = |question: &MapQuestion| -> Vec<MapPoint> {
        let maps = question.view().atlas.maps;
        let house = maps.iter().find(|ground| ground.inside.is_some()).unwrap();
        let doors = house.things.iter();
        doors
            .filter(|one| one.thing == MapThingKind::Door)
            .map(|one| one.at)
            .collect()
    };
    assert_eq!(doors(&story(&["Kitchen, the flat", "Balcony"])).len(), 1);
    // Nobody needs a door from one deck to the next.
    let decks = story(&["Main deck, the Halcyon", "The Halcyon, sun deck"]);
    assert!(doors(&decks).is_empty());

    // Not to one that the reader does not know, also if somebody put a door there.
    let mut question = story(&["Kitchen, the flat"]);
    question.say("Kitchen, the flat", &[MARA, TOM], "Two.");
    question.say("Balcony", &[MARA], "Three.");
    question.persona = MARA;
    let at = doors(&question)[0];
    let maps = question.view().atlas.maps;
    let house = maps.iter().find(|ground| ground.inside.is_some()).unwrap();
    let door = MapStep::Thing {
        id: id(900),
        thing: MapThingKind::Door,
        form: String::new(),
        at: MapWhere::Exactly(at),
        floor: Uuid::nil(),
    };
    change_map(&mut question, house.map, &[door]);
    assert_eq!(doors(&question), [at]);
    question.persona = TOM;
    assert!(doors(&question).is_empty());
}

#[test]
fn a_house_that_was_stored_has_each_floor_once_and_tells_of_no_other() {
    let tom = |secret: &str, later: &[&str]| {
        let mut question = story(&["The Copper Kettle, taproom"]);
        question.say("The Copper Kettle, taproom", &[MARA, TOM], "Two.");
        question.say(secret, &[MARA], "Three.");
        question.persona = MARA;
        let mut question = with_a_table(question, 900);
        question.persona = TOM;
        for (at, room) in (901..).zip(later) {
            question.say(&format!("The Copper Kettle, {room}"), &[TOM], "Later.");
            question = with_a_table(question, at);
            question.maps.iter().for_each(|map| map.check().unwrap());
        }
        question
    };
    let house = |question: &MapQuestion| {
        let maps = question.view().atlas.maps;
        let house = maps.into_iter().find(|ground| ground.inside.is_some());
        let house = house.unwrap();
        let name = |id: Uuid| house.floors.iter().find(|floor| floor.id == id).unwrap();
        let name = |id: &Uuid| name(*id).name.expose().clone();
        let stairs = house.stairs.iter();
        let stairs = stairs.map(|one| (one.at, one.floors.iter().map(name).collect::<Vec<_>>()));
        (
            floors(question),
            stairs.collect::<Vec<_>>(),
            walls(question),
        )
    };
    for (secret, later) in [
        ("cellar", &["wine cellar", "basement"][..]),
        ("upstairs corridor", &["attic", "loft"]),
        ("loft", &["attic", "yard"]),
        ("balcony", &["study", "terrace"]),
    ] {
        let question = tom(&format!("The Copper Kettle, {secret}"), later);
        assert!(house(&question) == house(&tom("", later)), "{secret}");
        let mut names: Vec<String> = floors(&question).into_iter().map(|one| one.0).collect();
        let count = names.len();
        names.dedup();
        assert_eq!(names.len(), count, "{secret}");
    }
}

/// Since 0.1.0-beta.6 houses are stored with such walls, so the mark may never change:
/// their walls would turn into walls that somebody drew by hand.
#[test]
fn walls_that_an_older_version_laid_out_are_still_known() {
    use super::super::house::is_laid_out;
    let known = |text: &str| is_laid_out(text.parse().unwrap());
    assert!(known("5d1f7c02-93ab-8e41-a6c0-2b7f90d3e815"));
    assert!(!known("5d1f7c02-93ab-4e41-a6c0-2b7f90d3e815"));
}

/// Since 0.1.0-beta.7 houses are stored with floors of these names, and the name says which
/// one it is. If one of them meant something else, a house could get that floor twice.
#[test]
fn floors_that_an_older_version_laid_out_are_still_known() {
    use super::super::words::{Storey, storey};
    assert!(storey("Below") == Storey::Below);
    assert!(storey("Upstairs") == Storey::Above);
    assert!(storey("Top floor") == Storey::Top);
}

/// As "Draw this place" keeps it: these rooms side by side on a map of the Lantern Inn,
/// each with a seat in it.
pub(super) fn with_a_drawn_house(mut question: MapQuestion, rooms: &[&str]) -> MapQuestion {
    let inside = Some(loose("lantern inn"));
    let laid = question.view().atlas.houses;
    // The story can have laid rooms there before.
    let mut map = match laid.into_iter().find(|map| map.inside == inside) {
        Some(map) => map,
        None => StoryMap {
            inside,
            ..StoryMap::new(id(800), String::new().into())
        },
    };
    map.id = id(800);
    question.maps.push(map);
    let steps = rooms.iter().zip(0..).flat_map(|(name, at): (_, u16)| {
        let left = 200 + at * 700;
        let room = MapStep::Room {
            id: id(810 + u128::from(at)),
            ground: MapGround::Room,
            place: MapPlace::loose(name),
            corners: [MapPoint(left, 200), MapPoint(left + 600, 700)],
            floor: Uuid::nil(),
        };
        let seat = MapStep::Thing {
            id: id(820 + u128::from(at)),
            thing: MapThingKind::Seat,
            form: String::new(),
            at: MapWhere::In(MapItem::Place(MapPlace::loose(name))),
            floor: Uuid::nil(),
        };
        let goes_with = MapStep::Belongs {
            item: MapItem::Thing(id(820 + u128::from(at))),
            place: Some(MapPlace::loose(name)),
        };
        [room, seat, goes_with]
    });
    change_map(&mut question, id(800), &steps.collect::<Vec<_>>());
    question
}

#[test]
fn the_story_goes_to_the_room_that_somebody_drew() {
    let before = with_a_drawn_house(story(&["The Lantern Inn"]), &["Taproom", "Kitchen"]);
    let rooms = house("The Lantern Inn", &["Taproom", "Kitchen"]);
    let was = walls(&before);
    for stamps in [
        &["The Lantern Inn, the kitchen"][..],
        &["The Lantern Inn, kitchen"],
        &["Kitchen, The Lantern Inn"],
        &["Kitchen"],
        &["The kitchen"],
        &[
            "The Lantern Inn, kitchen",
            "The harbour",
            "The Lantern Inn, the kitchen",
        ],
        &["The Lantern Inn, taproom", "Kitchen"],
        &["Taproom", "The Lantern Inn, kitchen", "", "Kitchen"],
    ] {
        let mut question = before.clone();
        for stamp in stamps {
            question.say(stamp, &[TOM, MARA], "They look around.");
        }
        let (_, houses) = drawn(&question);
        let [(name, found)] = &houses[..] else {
            panic!("{stamps:?}")
        };
        let mut found: Vec<String> = found.iter().map(|room| words::capital(room)).collect();
        found.sort_by_key(|room| room != "Taproom");
        assert_eq!((name.clone(), found), rooms, "{stamps:?}");
        assert!(walls(&question) == was, "{stamps:?}");
        for who in [TOM, MARA] {
            let there = question.person(who).unwrap();
            assert_eq!(there.at, Some(loose("lantern inn")), "{stamps:?}");
            assert_eq!(there.room, Some(loose("kitchen")), "{stamps:?}");
        }
        // Each place is told of once.
        let view = question.view();
        let all = view.places.iter().chain(&view.drawn).map(|one| &one.id);
        let all: Vec<&MapPlace> = all.collect();
        assert_eq!(all.iter().collect::<HashSet<_>>().len(), all.len());
        assert_eq!(view.known.len(), all.len());

        // Without the drawing, the room is where it would have been.
        question.maps.clear();
        let kitchen = question.person(TOM).unwrap().room;
        assert_eq!(kitchen, Some(loose("kitchen, lantern inn")), "{stamps:?}");
        assert!(walls(&question).contains_key(&kitchen.unwrap()));
    }
}

#[test]
fn a_drawn_room_decides_nothing_of_who_meets_whom() {
    for [tom, mara] in [
        ["The Lantern Inn, kitchen", "Kitchen"],
        ["The Lantern Inn, kitchen", "The Lantern Inn, taproom"],
        ["Kitchen", "Taproom"],
        ["Kitchen", "The kitchen"],
        ["Kitchen", "The Lantern Inn"],
        ["The Copper Kettle, kitchen", "The Lantern Inn, kitchen"],
    ] {
        let mut question = story(&[]);
        question.say("The Lantern Inn", &[TOM, MARA], "They sit down.");
        question.say(tom, &[TOM], "One.");
        question.say(mara, &[MARA], "Two.");
        let is_same = question.is_same_place(MARA);
        let drawn = with_a_drawn_house(question, &["Taproom", "Kitchen"]);
        assert_eq!(drawn.is_same_place(MARA), is_same, "{tom} and {mara}");
    }
}

#[test]
fn only_the_one_room_that_can_be_meant_counts() {
    let count = |question: &MapQuestion| walls(question).len();
    // The kitchen of another house is another one.
    let question = with_a_drawn_house(story(&["The Lantern Inn"]), &["Taproom", "Kitchen"]);
    let mut other = question.clone();
    other.say("The Grey House, taproom", &[TOM], "One.");
    let room = other.person(TOM).unwrap().room;
    assert_eq!(room, Some(loose("taproom, grey house")));
    // And so is the one that the story goes to by its name alone from there.
    other.say("Kitchen", &[TOM], "Two.");
    let room = other.person(TOM).unwrap().room;
    assert_eq!(room, Some(loose("kitchen, grey house")));
    assert_eq!(count(&other), 4);

    // Two that are called the same: it stays with a room of its own.
    let two = ["Kitchen", "The kitchen"];
    let mut two = with_a_drawn_house(story(&["The Lantern Inn"]), &two);
    two.say("The Lantern Inn, kitchen", &[TOM], "One.");
    let room = two.person(TOM).unwrap().room;
    assert_eq!(room, Some(loose("kitchen, lantern inn")));

    // One that has a spot already keeps it.
    let laid = story(&["The Lantern Inn, taproom", "The Lantern Inn, kitchen"]);
    let mut both = question.clone();
    let mut house = laid.view().atlas.houses.remove(0);
    house.id = id(801);
    let spot = house.spots.remove(1);
    let map = both.maps.iter_mut().find(|map| map.id == id(800)).unwrap();
    map.spots.push(spot);
    both.say("The Lantern Inn, kitchen", &[TOM], "One.");
    let room = both.person(TOM).unwrap().room;
    assert_eq!(room, Some(loose("kitchen, lantern inn")));
}

#[test]
fn a_drawn_room_that_was_taken_off_does_not_come_back() {
    let mut question = with_a_drawn_house(story(&["The Lantern Inn"]), &["Taproom", "Kitchen"]);
    question.say("The Lantern Inn, kitchen", &[TOM], "One.");
    let off = MapStep::TakeOff {
        item: MapItem::Place(loose("kitchen")),
    };
    change_map(&mut question, id(800), &[off]);
    assert_eq!(walls(&question).len(), 1);
    question.say("The Lantern Inn, the kitchen", &[TOM], "Two.");
    assert_eq!(walls(&question).len(), 1);
    assert_eq!(question.person(TOM).unwrap().room, None);
}

#[test]
fn a_room_by_its_name_alone_is_the_one_that_the_story_named_with_its_house() {
    for (stamps, name, rooms) in [
        (
            &["The Lantern Inn, taproom", "Taproom"][..],
            "The Lantern Inn",
            &["Taproom"][..],
        ),
        (
            &[
                "The Copper Kettle, taproom",
                "Kitchen",
                "The taproom",
                "Kitchen",
            ],
            "The Copper Kettle",
            &["Taproom", "Kitchen"],
        ),
        (
            &["The Halcyon, galley", "Galley", "Cargo hold", "Galley"],
            "The Halcyon",
            &["Galley", "Cargo hold"],
        ),
    ] {
        let all = drawn(&story(stamps));
        assert_eq!(all, (vec![name.to_owned()], vec![house(name, rooms)]));
    }
    let room = |stamps| story(stamps).person(TOM).unwrap().room;
    let there = room(&["The Lantern Inn, taproom"]);
    assert_eq!(room(&["The Lantern Inn, taproom", "Taproom"]), there);

    // Somewhere else, the word alone says too little.
    let question = story(&["The Lantern Inn, taproom", "Greywether Pass", "Taproom"]);
    let (outer, _) = drawn(&question);
    assert_eq!(outer, ["The Lantern Inn", "Greywether Pass", "Taproom"]);
}

#[test]
fn a_room_by_its_name_alone_is_no_other_room_of_the_house() {
    for (other, is_same) in [
        ("The Copper Kettle, taproom", true),
        ("The Copper Kettle", false),
        ("The Copper Kettle, cellar", false),
    ] {
        let mut question = question();
        question.maps.clear();
        question.pieces.clear();
        question.say("The Copper Kettle, taproom", &[TOM], "One.");
        question.say("Taproom", &[TOM], "Two.");
        question.say(other, &[MARA], "Three.");
        question.persona = TOM;
        assert_eq!(question.is_same_place(MARA), is_same, "{other}");
    }
}

#[test]
fn a_drawn_house_does_not_decide_who_is_in_the_same_room() {
    let mut plain = question();
    plain.maps.clear();
    plain.pieces.clear();
    plain.say("The Lantern Inn, taproom", &[MARA], "One.");
    plain.say("Taproom", &[TOM, MARA], "Two.");
    plain.say("The Lantern Inn, taproom", &[TOM], "Three.");
    plain.persona = TOM;
    assert!(plain.is_same_place(MARA));
    let drawn = with_a_drawn_house(plain, &["Taproom", "Kitchen"]);
    assert!(drawn.is_same_place(MARA));
}

#[test]
fn rooms_of_the_same_name_in_two_houses_are_two_rooms() {
    for (one, other) in [
        ("Taproom, The Copper Kettle", "Taproom, The Lantern Inn"),
        ("Galley, The Halcyon", "Galley, The Meridian"),
        ("Taproom", "Taproom, The Copper Kettle"),
        ("The Galley, back table", "The Galley, front door"),
    ] {
        let mut question = question();
        question.maps.clear();
        question.pieces.clear();
        question.say(one, &[TOM], "One.");
        question.say(other, &[MARA], "Two.");
        question.persona = TOM;
        assert!(!question.is_same_place(MARA), "{one} and {other}");
    }
}

#[test]
fn one_room_is_enough_for_a_house_that_is_known_to_have_it() {
    let school = "Brook Vale School";
    for (stamps, around, name, rooms) in [
        (
            &[school, "Sick bay"][..],
            &[school][..],
            school,
            &["Sick bay"][..],
        ),
        // Also for whoever comes from elsewhere, if there is only one.
        (
            &["Station", school, "River bank", "Sick bay", "Hallway"],
            &["Station", school, "River bank"],
            school,
            &["Sick bay", "Hallway"],
        ),
        (
            &[school, "Brook Vale School sick bay"],
            &[school],
            school,
            &["Brook Vale School sick bay"],
        ),
        (
            &[school, "The gym", "The library", "Headmaster's office"],
            &[school],
            school,
            &["The gym", "The library", "Headmaster's office"],
        ),
        (
            &["St Mary's Hospital", "Ward 3", "Operating theatre"],
            &["St Mary's Hospital"],
            "St Mary's Hospital",
            &["Ward 3", "Operating theatre"],
        ),
        (
            &["The police station", "Holding cell"],
            &["The police station"],
            "The police station",
            &["Holding cell"],
        ),
        (
            &["Harlow Office Tower", "Meeting room"],
            &["Harlow Office Tower"],
            "Harlow Office Tower",
            &["Meeting room"],
        ),
    ] {
        let (outer, houses) = drawn(&story(stamps));
        assert_eq!(outer, around, "{stamps:?}");
        assert_eq!(houses, [house(name, rooms)]);
    }
    // Nobody can say in which one, or whether in one at all.
    for stamps in [
        &["Station", "Sick bay"][..],
        &["School gate", "Sick bay"],
        &["Hill School", "Wood Academy", "The park", "Sick bay"],
        &[school, "The park", "The gym"],
    ] {
        let (outer, houses) = drawn(&story(stamps));
        assert_eq!(outer, stamps);
        assert_eq!(houses, []);
    }
}

/// Where everything lies on the map around the houses.
fn spots(question: &MapQuestion) -> HashMap<MapPlace, MapPoint> {
    let maps = question.view().atlas.maps;
    let outer = maps.into_iter().filter(|ground| ground.inside.is_none());
    let spots = outer.flat_map(|ground| ground.spots);
    spots.map(|spot| (spot.place, spot.at)).collect()
}

#[test]
fn a_room_that_somebody_put_outdoors_stays_there() {
    let bay = loose("sick bay");
    let mut question = story(&["Hill School", "River bank", "Sick bay", "Station"]);
    let mut map = StoryMap::new(first_map(question.story), String::new().into());
    map.spots = vec![MapSpot {
        place: bay.clone(),
        at: MapPoint(3_000, 700),
        floor: Uuid::nil(),
    }];
    question.maps.push(map);
    assert_eq!(spots(&question)[&bay], MapPoint(3_000, 700));
    assert_eq!(drawn(&question).1, []);
}

#[test]
fn a_school_that_nobody_may_know_of_takes_no_rooms() {
    let mut question = question();
    question.maps.clear();
    question.pieces[1].name = "Hill School".to_owned().into();
    question.say("Market", &[TOM, MARA], "One.");
    question.say("Market", &[TOM], "They speak of the Hill School.");
    question.say("Sick bay", &[TOM], "Three.");
    let view = question.view();
    assert_eq!(view.atlas.maps.len(), 1);
    assert_eq!(view.drawn.len(), 0);
}

#[test]
fn a_room_that_somebody_put_outside_of_its_house_stays_there() {
    let mut question = story(&["The Lantern Inn, taproom", "The Lantern Inn, kitchen"]);
    let kitchen = loose("kitchen, lantern inn");
    let first = first_map(question.story);
    let mut outside = StoryMap::new(first, String::new().into());
    outside.spots.push(MapSpot {
        place: kitchen.clone(),
        at: MapPoint(3_000, 3_000),
        floor: Uuid::nil(),
    });
    question.maps.push(outside);
    let atlas = question.view().atlas;
    let on = |map: &Ground| map.spots.iter().any(|spot| spot.place == kitchen);
    let maps: Vec<Uuid> = atlas
        .maps
        .iter()
        .filter(|map| on(map))
        .map(|map| map.map)
        .collect();
    assert_eq!(maps, [first]);
}

/// What somebody put on a map before rooms knew their house stays where it is.
#[test]
fn a_map_from_beta_8_stays_as_it_was() {
    let stored = include_str!("../../../tests/stored/0.1.0-beta.8.json");
    let stored: serde_json::Value = serde_json::from_str(stored).unwrap();
    let map: StoryMap = serde_json::from_value(stored["map"][0].clone()).unwrap();
    let spots = map.spots.iter().map(|spot| spot.place.clone());
    let known: Vec<KnownPlace> = spots
        .map(|place| KnownPlace {
            place,
            near: None,
            been: true,
            open: true,
            room: None,
            part: false,
        })
        .collect();
    let drawn = draw_to_change(
        Uuid::from_u128(1),
        7,
        std::slice::from_ref(&map),
        &known,
        &[],
    );
    let ground = drawn.maps.iter().find(|one| one.map == map.id).unwrap();
    assert_eq!(ground.shapes.len(), map.shapes.len());
    assert_eq!(ground.things.len(), map.things.len());
    for spot in &map.spots {
        let mut all = ground.spots.iter();
        let now = all.find(|one| one.place == spot.place).unwrap();
        assert_eq!(now.at, spot.at);
    }
}
