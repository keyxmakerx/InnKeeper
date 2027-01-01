use super::*;

/// The names on the map of this place, or on the first one.
fn on(page: &Page, house: Option<&str>) -> Vec<String> {
    let house = house.map(MapPlace::loose);
    let map = page.maps.iter().find(|map| map.inside == house);
    let map = map.unwrap_or_else(|| panic!("no map: {house:?}"));
    let names = map.spots.iter().map(|spot| match &spot.place {
        MapPlace::Loose(name) => name.expose().clone(),
        MapPlace::Piece(_) => String::new(),
    });
    let mut names: Vec<String> = names.collect();
    names.sort();
    names
}

fn walls(page: &Page, house: Option<&str>, name: &str) -> Option<(MapGround, Area)> {
    let house = house.map(MapPlace::loose);
    let map = page.maps.iter().find(|map| map.inside == house)?;
    let place = MapPlace::loose(name);
    let mut shapes = map.shapes.iter();
    let own = shapes.find(|one| one.belongs.as_ref() == Some(&place))?;
    Some((own.ground?, Area::of(&own.points)))
}

const CITY: &str = "\
OUTSIDE city
Station | west | station
Market | middle | square, stalls
University | north | building
Park | south | park, trees
ROAD Station - University
INSIDE University
East wing | large
West wing | large
Library | large | shelves
INSIDE East wing
Lecture hall | large | benches
Laboratory | small | table
Corridor
INSIDE West wing
Lecture hall | large | benches
Office | small | desk
END";

#[test]
fn a_city_has_a_university_with_wings_and_rooms_in_them() {
    let mut page = Page::new(&[]);
    plan::drawn(&mut page, CITY);
    assert_eq!(on(&page, None), ["market", "park", "station", "university"]);
    assert_eq!(
        on(&page, Some("University")),
        ["east wing", "library", "west wing"]
    );
    assert_eq!(
        on(&page, Some("East wing")),
        ["corridor", "laboratory", "lecture hall"]
    );
    assert_eq!(on(&page, Some("West wing")), ["lecture hall 2", "office"]);
}

#[test]
fn every_building_of_a_plan_is_one_change() {
    let mut page = Page::new(&[]);
    let read = page.read(CITY);
    let lines: Vec<&str> = read.lines.iter().map(|line| &*line.line).collect();
    assert!(lines.contains(&"inside University: East wing, West wing, Library"));
    assert!(lines.contains(&"inside West wing: Lecture hall 2, Office"));
    // Without the university there is nothing to put the wings into, and nothing of them
    // comes to lie in the city.
    let kept = read
        .lines
        .iter()
        .filter(|line| !line.line.starts_with("University") && !line.line.starts_with("add road"));
    let steps = kept.flat_map(|line| &read.steps[line.first as usize..][..line.steps as usize]);
    let steps: Vec<MapStep> = steps.cloned().collect();
    let settings = MapSettings::default();
    let changed = change(STORY, &settings, &[], &page.seen(), page.looks_at, &steps);
    assert_eq!(changed.maps.len(), 1);
    assert_eq!(changed.maps[0].spots.len(), 3);
}

#[test]
fn a_building_that_is_not_there_yet_is_built_beside_the_others() {
    let mut page = Page::new(&["The Lantern", "Market"]);
    page.does("add building: The Lantern\nadd building: Market");
    let plan = "INSIDE University\nEast wing | large\nLibrary | large\nINSIDE East wing\nLecture hall | large";
    let names = page.names.clone();
    let here = MapPlace::loose("The Lantern");
    let to = plan_for(&page.seen(), page.looks_at, &names, Some(&here), plan);
    assert!(to == Some(PlanFor::Here));
    page.does(plan);
    assert_eq!(on(&page, None), ["market", "the lantern", "university"]);
    assert_eq!(on(&page, Some("University")), ["east wing", "library"]);
    assert_eq!(on(&page, Some("East wing")), ["lecture hall"]);
    let (_, own) = walls(&page, None, "University").unwrap();
    for other in ["Market", "The Lantern"] {
        assert!(!walls(&page, None, other).unwrap().1.meets(own));
    }
}

#[test]
fn rooms_go_into_a_building_and_not_onto_the_map_around_it() {
    let mut page = Page::new(&["School"]);
    page.does("add building: School\nadd 3 rooms: Dorms, Kitchen, Sick bay, in School");
    assert_eq!(on(&page, None), ["school"]);
    assert_eq!(on(&page, Some("School")), ["dorms", "kitchen", "sick bay"]);
    // From the same map again, and into a wing of it.
    page.does("add room: Gym, in the School\nadd 2 rooms: Red room, Blue room, in Dorms\nadd bed, in Red room");
    assert_eq!(
        on(&page, Some("School")),
        ["dorms", "gym", "kitchen", "sick bay"]
    );
    assert_eq!(on(&page, Some("Dorms")), ["blue room", "red room"]);
    let wing = page
        .maps
        .iter()
        .find(|map| map.inside == Some(MapPlace::loose("Dorms")));
    assert_eq!(wing.unwrap().things.len(), 1);
}

#[test]
fn a_room_that_lies_outdoors_goes_into_its_school() {
    let mut page = Page::new(&["School", "Sick bay"]);
    page.does("add building: School\nadd building: Sick bay\nadd bed, in Sick bay");
    page.does("add 2 rooms: Sick bay, Kitchen, in School");
    assert_eq!(on(&page, None), ["school"]);
    assert_eq!(on(&page, Some("School")), ["kitchen", "sick bay"]);
    assert!(walls(&page, None, "Sick bay").is_none());
    let school = page.maps.iter().find(|map| map.inside.is_some()).unwrap();
    assert_eq!(school.things.len(), 1);
}

#[test]
fn a_room_moves_out_of_its_building_and_back() {
    let mut page = Page::new(&["School", "Mill"]);
    page.does("add building: School\nadd building: Mill\nadd 2 rooms: Dorms, Kitchen, in School");
    for line in [
        "move Dorms out of School",
        "move the dorms outside of the main building",
        "move Dorms outside",
    ] {
        page.does(line);
        assert_eq!(on(&page, None), ["dorms", "mill", "school"], "{line}");
        assert_eq!(on(&page, Some("School")), ["kitchen"], "{line}");
        assert_eq!(walls(&page, None, "Dorms").unwrap().0, MapGround::Building);
        page.does("move Dorms into School");
        assert_eq!(on(&page, None), ["mill", "school"]);
        assert_eq!(on(&page, Some("School")), ["dorms", "kitchen"]);
    }
    page.does("move Dorms out of School, north of Mill");
    assert_eq!(page.side("Dorms", "Mill"), MapSide::North);
    // The same with the school's own map on the screen.
    page.does("move Mill into School");
    let school = page.maps.iter().find(|map| map.inside.is_some()).unwrap();
    page.looks_at = school.id;
    page.does("move Mill out of School\nadd bench, beside Mill");
    assert_eq!(on(&page, None), ["dorms", "mill", "school"]);
}

#[test]
fn what_an_ai_may_not_hear_of_stays_hidden_on_other_maps() {
    let mut page = Page::new(&["School"]);
    page.does("add building: School\nadd 2 rooms: Dorms, Vault, in School");
    page.names.retain(|one| one.name != "vault");
    let hidden = MapPlace::loose("Vault");
    assert!(page.problem("move Vault out of School") == Unknown(name("Vault")));
    assert!(page.problem("add bed, in Vault") == Unknown(name("Vault")));
    let read = page.read("add room: Vault, in School");
    assert!(read.lines[0].problem == Some(Hidden(name("Vault"))));
    assert_eq!((read.steps.len(), page.cannot(&read).len()), (0, 0));
    assert!(!said(&read).contains("\"vault\""));
    page.hidden.push(hidden);
    let read = page.read("INSIDE Vault\nCell | small");
    assert!(read.lines[0].problem == Some(Hidden(name("Vault"))));
    // Nor a house of which it was not told.
    page.names.retain(|one| one.name != "School");
    assert!(page.problem("add bed, in Dorms") == Unknown(name("Dorms")));
}

#[test]
fn an_ai_is_told_what_is_in_a_building_and_where_there_is_room() {
    let mut page = Page::new(&["School", "Park"]);
    page.does("add building: School, in the west\nadd building: Park, in the east");
    page.does("add 2 rooms: Dorms, Vault, in School\nadd 2 rooms: Red room, Blue room, in Dorms");
    let line = |page: &Page, name: &str| {
        let told = page.told();
        let start = format!("- {name}: ");
        let line = told.lines().find(|line| line.starts_with(&start));
        line.unwrap_or_else(|| panic!("{told}")).to_owned()
    };
    let school = line(&page, "School");
    assert!(
        school.ends_with("rooms in it: dorms (red room, blue room), vault"),
        "{school}"
    );
    page.names.retain(|one| one.name != "vault");
    assert!(!page.told().contains("vault"));
    // What is moved by hand is told from where it is now.
    let step = MapStep::Move {
        item: MapItem::Place(MapPlace::loose("Park")),
        to: MapWhere::Exactly(MapPoint(700, 3_500)),
    };
    let settings = MapSettings::default();
    let seen = page.seen();
    let changed = change(STORY, &settings, &page.maps, &seen, page.looks_at, &[step]);
    for map in changed.maps {
        page.maps.retain(|old| old.id != map.id);
        page.maps.push(map);
    }
    assert!(line(&page, "Park").contains("in the south-west of the map"));
    let told = page.told();
    let free = told.lines().find(|line| line.starts_with("Free ground: "));
    let free = free.unwrap_or_else(|| panic!("{told}"));
    assert!(free.contains("north-east") && !free.contains("south-west"));
    page.does("add large park, beside Park");
    assert!(page.told().contains("Ground and walls: "));
    // Inside of it, one hears of what lies around it.
    let school = MapPlace::loose("School");
    let inner = page
        .maps
        .iter()
        .find(|map| map.inside.as_ref() == Some(&school));
    page.looks_at = inner.unwrap().id;
    let told = page.told();
    assert!(
        told.contains("This map is the inside of School. Around School, on a larger map: Park"),
        "{told}"
    );
}

#[test]
fn ground_under_a_place_is_told_with_it() {
    let mut page = Page::new(&["Dorms"]);
    page.does("add building: Dorms\npaint grass around Dorms");
    let told = page.told();
    assert!(
        told.contains("on grass 1") || told.contains("on field 1"),
        "{told}"
    );
}

#[test]
fn a_room_without_a_house_is_one_of_the_only_building() {
    let mut page = Page::new(&["Brook Vale School", "Well"]);
    page.does("add place: Brook Vale School\nadd place: Well\nadd 2 rooms: Sick bay, Library");
    assert_eq!(on(&page, None), ["brook vale school", "well"]);
    let school = Some("Brook Vale School");
    assert_eq!(on(&page, school), ["library", "sick bay"]);
    // With another building there, nobody can tell which one is meant.
    page.does("add building: Mill\nadd room: Pantry");
    assert!(on(&page, None).contains(&"pantry".to_owned()));
}

#[test]
fn rooms_of_the_same_kind_get_a_number() {
    let mut page = Page::new(&["School"]);
    page.does("add building: School\nadd 3 rooms: Classroom, Hall, Classroom, in School\nadd 2 rooms: Classroom, Classroom, in School");
    assert_eq!(
        on(&page, Some("School")),
        [
            "classroom",
            "classroom 2",
            "classroom 3",
            "classroom 4",
            "hall"
        ]
    );
}

#[test]
fn a_wing_belongs_to_the_building_before_it() {
    let mut page = Page::new(&["Port Alder"]);
    page.does("OUTSIDE city\nMarket | middle | square, stalls\nUniversity | north | house\nINSIDE University\nGround floor | large | hall, stairs\nINSIDE North wing\nGround floor | usual | lecture room, office\nUpper floor | usual | library, study\nINSIDE South wing\nGround floor\nLaboratory | small | table\nEND");
    let city = on(&page, None);
    assert!(!city.iter().any(|name| name.contains("wing")), "{city:?}");
    assert_eq!(
        on(&page, Some("University")),
        ["hall", "north wing", "south wing"]
    );
    assert_eq!(
        on(&page, Some("North wing")),
        ["lecture room", "library", "office", "study"]
    );
    assert_eq!(on(&page, Some("South wing")), ["laboratory"]);
}

#[test]
fn floors_of_the_only_building_are_its_own() {
    let mut page = Page::new(&["Brook Vale School"]);
    page.does("add place: Brook Vale School\nadd room: Sick bay, in Brook Vale School\nadd floor above: Upper floor\nadd 2 rooms: Dorms, Dorms, on Upper floor\nadd room: Library, on Ground floor\nadd stairs from Ground floor to Upper floor");
    let floors = |inside: bool| {
        let map = page.maps.iter().find(|map| map.inside.is_some() == inside);
        map.unwrap().floors.len()
    };
    assert_eq!(floors(true), 2);
    assert!(floors(false) < 2);
    let school = Some("Brook Vale School");
    assert_eq!(
        on(&page, school),
        ["dorms", "dorms 2", "library", "sick bay"]
    );
    let map = page.maps.iter().find(|map| map.inside.is_some()).unwrap();
    let floor = |name: &str| {
        let mut shapes = map.shapes.iter();
        let shape = shapes.find(|shape| shape.belongs == Some(MapPlace::loose(name)));
        shape.unwrap().floor
    };
    assert_eq!(floor("sick bay"), floor("library"));
    assert_ne!(floor("dorms"), floor("library"));
}

#[test]
fn a_room_goes_to_what_lies_on_another_map() {
    for line in [
        "move Dorms beside Park",
        "move Dorms into Park",
        "move Dorms, north of Park",
    ] {
        let mut page = Page::new(&["School"]);
        page.does("add building: School\nadd 2 rooms: Dorms, Kitchen, in School\nadd place: Park, south of School");
        page.does(line);
        assert_eq!(on(&page, None), ["dorms", "park", "school"], "{line}");
        assert_eq!(on(&page, Some("School")), ["kitchen"], "{line}");
    }
}

#[test]
fn a_pond_is_no_room_and_a_university_stands_in_its_city() {
    let mut page = Page::new(&["Port Alder"]);
    page.does("add place: Port Alder\nadd room: University, in Port Alder\nadd room: East wing, in University\nadd room: Pond, in University");
    assert_eq!(on(&page, None), ["port alder", "university"]);
    assert_eq!(on(&page, Some("University")), ["east wing"]);
}

#[test]
fn a_plan_leaves_what_somebody_moved_out_where_it_is() {
    let mut page = Page::new(&["School"]);
    page.does("add building: School\nadd building: Gym\nadd 3 rooms: Dorms, Kitchen, Entrance hall, in School\nmove Dorms out of School");
    page.does("INSIDE School\nDorms | large | beds\nKitchen | small | stove\nLibrary | large | shelves\nINSIDE Gym\nHall | large | benches\nEND");
    assert_eq!(on(&page, None), ["dorms", "gym", "school"]);
    assert_eq!(
        on(&page, Some("School")),
        ["entrance hall", "kitchen", "library"]
    );
    assert_eq!(on(&page, Some("Gym")), ["hall"]);
}

#[test]
fn a_plan_goes_on_with_the_building_below_the_end_of_a_wing() {
    let mut page = Page::new(&["Port Alder"]);
    page.does("OUTSIDE city\nUniversity | north | house\nEND\nINSIDE University\nNorth wing | large\nINSIDE North wing\nHall | large | benches\nEND\nSouth wing | large\nINSIDE South wing\nStudy | small | desk\nEND\nCloakroom | small\nEND");
    assert_eq!(
        on(&page, Some("University")),
        ["cloakroom", "north wing", "south wing"]
    );
    assert_eq!(on(&page, Some("North wing")), ["hall"]);
    assert_eq!(on(&page, Some("South wing")), ["study"]);
}

#[test]
fn a_plan_for_a_drawn_house_adds_no_empty_floor_and_no_yard_to_it() {
    let mut page = Page::new(&["School"]);
    page.does("add building: School\nadd 3 rooms: Dorms, Dorms, Kitchen, in School");
    page.does("move Dorms out of School\nmove Dorms beside School\nmove Dorms 2 out of School\nmove Dorms 2 beside School");
    page.does("INSIDE School\nFLOOR Ground floor\nKitchen | small | stove\nLibrary | large | shelves\nFLOOR First floor\nDorms | large | beds\nAROUND IT\nYard | well\nEND");
    assert_eq!(on(&page, Some("School")), ["kitchen", "library"]);
    let school = page.maps.iter().find(|map| map.inside.is_some()).unwrap();
    assert!(school.floors.len() < 2);
    assert!(school.stairs.is_empty());
}

/// Or the AI could work out where a hidden place is.
#[test]
fn free_ground_is_told_as_if_a_hidden_place_were_not_there() {
    let mut page = Page::new(&["Mill"]);
    page.does("add building: Mill, in the south");
    let told = page.told();
    assert!(told.contains("Free ground: north,"), "{told}");
    page.does("add large building: Crypt, in the north\nadd 2 rooms: Vault, Tomb, in Crypt");
    assert!(!page.told().contains("Free ground: north,"));
    page.names.retain(|one| one.name == "Mill");
    assert_eq!(page.told(), told);
}
