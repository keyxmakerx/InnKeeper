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

        let walls: Vec<room::Area> = walls(&question)
            .values()
            .map(|walls| room::Area::of(walls))
            .collect();
        for (at, one) in walls.iter().enumerate() {
            let others = || walls.iter().enumerate().filter(|(other, _)| *other != at);
            assert!(others().all(|(_, other)| !one.meets(*other)));
            let touches = |other: room::Area| room::shared_wall(*one, other).is_some();
            assert!(walls.len() == 1 || others().any(|(_, other)| touches(*other)));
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
        let place = ["", "The Copper Kettle, cellar"][usize::from(has_secret)];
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
    question.say("The Copper Kettle, cellar", &[TOM], "Six.");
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

/// Since 0.1.0-beta.6 houses are stored with such walls, so the mark may never change:
/// their walls would turn into walls that somebody drew by hand.
#[test]
fn walls_that_an_older_version_laid_out_are_still_known() {
    use super::super::house::is_laid_out;
    let known = |text: &str| is_laid_out(text.parse().unwrap());
    assert!(known("5d1f7c02-93ab-8e41-a6c0-2b7f90d3e815"));
    assert!(!known("5d1f7c02-93ab-4e41-a6c0-2b7f90d3e815"));
}
