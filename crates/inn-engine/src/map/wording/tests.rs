use inn_protocol::{MapMarker, MapSettings, StoryMap, first_map};

use super::*;
use crate::map::{KnownPlace, change, draw_to_change};

mod plan;
mod shelf;

const STORY: Uuid = Uuid::from_u128(1);

/// A story as the page has it, and what the AI may hear of.
struct Page {
    /// The one that is looked at.
    looks_at: Uuid,
    maps: Vec<StoryMap>,
    known: Vec<KnownPlace>,
    names: Vec<NamedPlace>,
    hidden: Vec<MapPlace>,
    next: u128,
}

impl Page {
    fn new(names: &[&str]) -> Self {
        let mut page = Self {
            looks_at: first_map(STORY),
            maps: Vec::new(),
            known: Vec::new(),
            names: Vec::new(),
            hidden: Vec::new(),
            next: 100,
        };
        names
            .iter()
            .for_each(|name| page.knows(MapPlace::loose(name), Some(name)));
        page
    }

    fn knows(&mut self, place: MapPlace, name: Option<&str>) {
        if self.known.iter().any(|one| one.place == place) {
            return;
        }
        self.known.push(KnownPlace {
            place: place.clone(),
            near: None,
            been: true,
            open: true,
            room: None,
            part: false,
        });
        self.names.extend(name.map(|name| NamedPlace {
            place,
            name: name.to_owned(),
        }));
    }

    fn seen(&self) -> Atlas {
        draw_to_change(STORY, 7, &self.maps, &self.known, &[])
    }

    fn told(&self) -> String {
        describe(&self.seen(), self.looks_at, &self.names)
    }

    fn read(&mut self, text: &str) -> ReadSteps {
        self.next += 100;
        let ids: Vec<Uuid> = (0..90).map(|id| Uuid::from_u128(self.next + id)).collect();
        read_steps(
            &self.seen(),
            self.looks_at,
            &self.names,
            &self.hidden,
            Uuid::nil(),
            text,
            &ids,
        )
    }

    /// Every line can be read and done.
    fn does(&mut self, text: &str) -> &mut Self {
        let read = self.read(text);
        let problems: Vec<_> = read
            .lines
            .iter()
            .filter(|line| line.problem.is_some())
            .collect();
        assert!(problems.is_empty(), "{}", said(&read));
        let settings = MapSettings::default();
        let changed = change(
            STORY,
            &settings,
            &self.maps,
            &self.seen(),
            self.looks_at,
            &read.steps,
        );
        assert_eq!(changed.refused, [], "{text}");
        for map in changed.maps {
            map.check().unwrap();
            let spots = map.spots.iter().map(|spot| spot.place.clone());
            for place in spots.collect::<Vec<_>>() {
                let MapPlace::Loose(name) = &place else {
                    continue;
                };
                let name = name.expose().clone();
                if !self.known.iter().any(|one| one.place == place) {
                    self.knows(place, Some(&name));
                    // Drawn here, so nobody has walked there yet.
                    self.known.last_mut().unwrap().been = false;
                }
            }
            self.maps.retain(|old| old.id != map.id);
            self.maps.push(map);
        }
        self
    }

    /// The lines that cannot be done, as the AI hears it.
    fn cannot(&self, read: &ReadSteps) -> Vec<usize> {
        let mut steps = Vec::new();
        let mut from = Vec::new();
        for (at, line) in read.lines.iter().enumerate() {
            let own = &read.steps[line.first as usize..][..line.steps as usize];
            for step in own.iter().chain(&line.tried) {
                steps.push(step.clone());
                from.push(at);
            }
        }
        let settings = MapSettings::default();
        let first = self.looks_at;
        let changed = change(STORY, &settings, &self.maps, &self.seen(), first, &steps);
        let refused = changed.refused.iter();
        let mut lines: Vec<usize> = refused.map(|(step, _)| from[*step as usize]).collect();
        lines.dedup();
        lines
    }

    fn problem(&mut self, text: &str) -> LineProblem {
        let mut read = self.read(text);
        assert!(
            read.lines.last().is_some_and(|line| line.steps == 0),
            "{text}"
        );
        read.lines.pop().unwrap().problem.unwrap()
    }

    fn map(&self) -> &StoryMap {
        &self.maps[0]
    }

    fn side(&self, one: &str, of: &str) -> MapSide {
        let atlas = self.seen();
        let at = |name| atlas.stands(&MapPlace::loose(name)).unwrap().1.at;
        let (x, y) = apart(at(of), at(one));
        side(x, y)
    }
}

fn said(read: &ReadSteps) -> String {
    serde_json::to_string(read).unwrap()
}

fn name(text: &str) -> String {
    text.to_owned()
}

#[test]
fn a_second_floor_with_four_rooms_and_stairs() {
    let mut page = Page::new(&["Hall"]);
    page.does("add floor above: Upper floor\nadd 4 rooms: Red room, Blue room, Attic, Bath\nadd stairs from Ground floor to Upper floor");
    let map = page.map();
    let upper = map.floors[1].id;
    assert_eq!(map.floors[1].name.expose(), "Upper floor");
    assert_eq!(
        map.shapes.iter().filter(|room| room.floor == upper).count(),
        4
    );
    assert_eq!(map.stairs[0].floors, [map.floors[0].id, upper]);
    let told = page.told();
    assert!(
        told.contains("Floors, from the lowest: Ground floor, Upper floor"),
        "{told}"
    );
    for part in [
        "On Upper floor:\n- ",
        "- red room: room",
        "- hall: ",
        "Stairs: stairs 1",
    ] {
        assert!(
            told.to_lowercase().contains(&part.to_lowercase()),
            "{part}\n{told}"
        );
    }
    // The same without a colon, and as a model may put it.
    page.does("1. Add a cellar\n- **add** room Wine store, in the west\nadd ladder");
    assert_eq!(page.map().floors[0].name.expose(), "Cellar");
}

#[test]
fn what_is_added_lies_where_the_line_says() {
    let mut page = Page::new(&["Chapel", "Mill"]);
    page.does("move Mill north of the Chapel");
    assert_eq!(page.side("Mill", "Chapel"), MapSide::North);
    page.does("add building: The Old Forge, east of Chapel\nadd large wood behind the chapel\nadd place: House on the Heath, in the south-west");
    assert_eq!(page.side("The Old Forge", "Chapel"), MapSide::East);
    assert!(
        page.known
            .iter()
            .any(|one| one.place == MapPlace::loose("House on the Heath"))
    );
    page.does("add 3 trees\nadd a well beside the old forge")
        .told();
}

#[test]
fn a_line_can_name_what_a_line_before_it_added() {
    let mut page = Page::new(&["Inn"]);
    page.does("add building: Smithy\nadd well, beside Smithy\nadd water: Silver Lake, in the east\nadd bench beside Silver Lake\njoin Inn and Smithy\nraise Smithy\ncolour Silver Lake dark blue\ncolour trees red\nmove the well beside the Inn\ntheme snow");
    let map = page.map();
    assert_eq!(map.ways.len(), 1);
    let lake = map
        .shapes
        .iter()
        .find(|shape| shape.name.expose() == "Silver Lake")
        .unwrap();
    assert_eq!(lake.colour.expose(), "#22406b");
    assert!(map.shapes.iter().any(|shape| shape.height == 1));
    assert_eq!(map.theme.from.expose(), "snow");
    assert_eq!(map.theme.colours[0].part.expose(), "tall_plant");
    page.does("theme under water");
    let theme = &page.map().theme;
    assert_eq!((&**theme.from.expose(), theme.colours.len()), ("sea", 1));
    let told = page.told();
    assert!(told.contains("Silver Lake (water, in the east)"), "{told}");
    assert!(told.contains("Things: well 1, bench 1"), "{told}");
    assert!(told.contains("a way to "), "{told}");
}

#[test]
fn things_are_renamed_copied_and_taken_off() {
    let mut page = Page::new(&["Mill"]);
    page.does("add building: Inn");
    let piece = MapPlace::Piece(Uuid::from_u128(9));
    page.knows(piece, Some("Abbey"));
    page.does("add 3 trees\nadd room: Kitchen\nadd wood");
    page.does("rename Inn to The Lantern\nrename wood 1 to Fox Wood\ncopy tree 1\nremove tree 2 and tree 3\nremove Mill\nrename map to Village");
    let told = page.told();
    assert!(told.contains("Map: Village"), "{told}");
    assert!(told.contains("Fox Wood (wood"), "{told}");
    assert!(told.contains("Things: tree 1 to tree 2"), "{told}");
    assert!(!told.contains("Mill"), "{told}");
    assert!(
        page.map()
            .spots
            .iter()
            .any(|spot| spot.place == MapPlace::loose("the lantern"))
    );
    assert!(page.problem("rename Abbey to Priory") == OnItsPage(name("Abbey")));
    assert!(page.problem("rename Fox Wood to Abbey") == Taken(name("Abbey")));
}

#[test]
fn what_cannot_be_read_is_left_out_and_said() {
    let mut page = Page::new(&["Inn", "Mill"]);
    let unknown = |text: &str| Unknown(name(text));
    for (line, problem) in [
        ("The village looks lovely now", Unclear),
        ("", Unclear),
        ("add place", Unclear),
        ("add dread", unknown("dread")),
        ("add well beside the Chappel", unknown("the Chappel")),
        ("add room: Hall, beside Chappel", unknown("Chappel")),
        ("move Chapel beside Inn", unknown("Chapel")),
        ("move Inn beside Chapel", unknown("Chapel")),
        ("join Inn and Chapel", unknown("Chapel")),
        ("remove Chapel", unknown("Chapel")),
        ("rename Chapel to Abbey", unknown("Chapel")),
        ("theme candy", unknown("candy")),
        ("colour Inn sparkling", Unclear),
        ("add 500 trees", TooMany),
        ("add stairs", Unclear),
    ] {
        if line.is_empty() {
            assert!(page.read(line).lines.is_empty());
        } else {
            assert!(
                page.problem(line) == problem,
                "{line}: {}",
                said(&page.read(line))
            );
        }
    }
    // The good line between two bad ones counts, and nothing of a bad one stays.
    let read = page.read("add 20 rooms\nadd tree\nadd bench beside room 1");
    assert_eq!((read.steps.len(), read.lines[1].steps), (1, 1));
    assert!(read.lines[2].problem == Some(unknown("room 1")));
    let read = page.read(&"add tree\n".repeat(50));
    assert_eq!((read.steps.len(), read.lines.len()), (LINES, LINES + 1));
    assert!(read.lines[LINES].problem == Some(TooMany));
}

#[test]
fn an_ai_never_hears_of_what_it_was_not_told_of() {
    let mut page = Page::new(&["Inn"]);
    page.does("add building: Inn\nadd tree\nadd bench\nadd wood: Fox Wood");
    let secret = MapPlace::loose("Smugglers' Cave");
    page.knows(secret.clone(), None);
    let before = page.told();
    let map = &mut page.maps[0];
    map.things[0].belongs = Some(secret.clone());
    map.shapes.last_mut().unwrap().belongs = Some(secret.clone());
    map.sown[0].belongs = Some(secret.clone());
    map.shapes[0].belongs = Some(secret.clone());
    map.markers.push(MapMarker {
        id: Uuid::from_u128(5),
        sign: name("danger").into(),
        own: None,
        colour: Default::default(),
        note: name("MARKER").into(),
        at: MapPoint(5, 5),
        floor: Uuid::nil(),
        belongs: None,
    });
    let told = page.told();
    assert_ne!(told, before);
    for word in ["Cave", "Fox", "tree", "danger", "MARKER"] {
        assert!(!told.contains(word), "{word}: {told}");
    }
    assert!(
        !told.chars().any(|c| c.is_ascii_digit() && !"1".contains(c)),
        "{told}"
    );
    for line in [
        "remove tree 1",
        "move Fox Wood in the east",
        "join Inn and Smugglers' Cave",
    ] {
        assert!(matches!(page.problem(line), Unknown(_)), "{line}");
    }
    // Only the user hears that the name is taken.
    for line in [
        "add place: Smugglers' Cave",
        "rename Inn to smugglers' cave",
    ] {
        assert!(matches!(page.problem(line), Hidden(_)), "{line}");
    }
}

/// The persona has only heard the Den's name, so its name is all that is told.
#[test]
fn of_a_secret_that_was_only_heard_of_an_ai_hears_the_name() {
    let mut page = Page::new(&["Chapel", "Den"]);
    page.does("move Den east of the Chapel\nadd 2 chests\njoin Den and Chapel");
    let den = Some(MapPlace::loose("Den"));
    page.maps[0]
        .things
        .iter_mut()
        .for_each(|one| one.belongs = den.clone());
    let all = page.told();
    assert!(
        all.contains("a way to Den") && all.contains("chest 1"),
        "{all}"
    );
    page.known[1].been = false;
    page.known[1].open = false;
    let told = page.told();
    let den = told.lines().find(|line| line.starts_with("- Den: "));
    assert!(
        den.is_some_and(|den| den.ends_with(" of the map, east of Chapel")),
        "{told}"
    );
    assert!(
        !told.contains("a way to") && !told.contains("chest"),
        "{told}"
    );
}

#[test]
fn two_places_of_one_name_can_be_told_apart() {
    let mut page = Page::new(&["Inn"]);
    let other = MapPlace::Piece(Uuid::from_u128(9));
    page.knows(other.clone(), Some("Inn"));
    page.does("remove Inn 2");
    assert_eq!(page.map().left_off, [other]);
}

#[test]
fn an_empty_map_can_be_drawn_on() {
    let mut page = Page::new(&[]);
    assert!(page.told().starts_with("The map is empty"));
    page.does("add 2 floors above: First, Second\nadd place: Gate, on Ground floor");
    assert_eq!(page.map().floors.len(), 3);
    assert_eq!(page.map().spots[0].floor, Uuid::nil());
}

#[test]
fn every_word_leads_to_something_that_can_be_stored() {
    let mut page = Page::new(&["Inn"]);
    page.does("add floor above\nadd room: Attic");
    for (word, _) in KINDS {
        let mut page = Page {
            looks_at: first_map(STORY),
            maps: page.maps.clone(),
            known: page.known.clone(),
            names: page.names.clone(),
            hidden: Vec::new(),
            next: 9_000,
        };
        page.does(&format!(
            "add {word}: {}",
            if matches!(kind_of(word), Some(Kind::Place)) {
                "Gate"
            } else {
                ""
            }
        ));
    }
    for (word, _) in COLOURS {
        page.does(&format!("colour water {word}"));
    }
}

#[test]
fn odd_text_is_no_trouble() {
    let mut page = Page::new(&["Inn", "Übersee İzmir"]);
    for text in [
        "add",
        "add :",
        ":",
        "move",
        "move Inn",
        "rename to",
        "rename Inn to ",
        "join and",
        "add floor floor",
        "add room: ,,,",
        "colour",
        "colour İ red",
        "add stairs from to",
        "add stairs between Inn and",
        "add wood in",
        "in the",
        "copy",
        "add 4 rooms: a, b, c, d, e, in",
        "ä: ß",
        "move Übersee İzmir north of Inn",
        "add 0 trees",
        "add 99999999999999999999 trees",
        "theme",
        "add place: İ İ on İ",
        "remove Ground floor",
    ] {
        page.read(text);
    }
}

#[test]
fn rivers_roads_and_brushes() {
    let mut page = Page::new(&["Mill", "Harbour"]);
    page.does(
        "add river: Silver Run, from the north to the south
add road from Mill to Harbour
scatter pines and rocks along Silver Run, loose
scatter many bushes and flowers around Mill
add 60 trees, in the west
paint sand in the south
paint red ground around Harbour",
    );
    let map = page.map();
    let lines = map.shapes.iter().filter(|shape| shape.line).count();
    assert!(lines >= 2, "{lines}");
    assert!(map.sown.len() >= 3, "{}", map.sown.len());
    let mix = &map.sown[1].mix;
    assert!(mix[0].many && !mix[1].many);
    let told = page.told();
    assert!(told.contains("Silver Run (river"), "{told}");
    assert!(told.contains("of pines and rocks"), "{told}");

    let before = page
        .map()
        .sown
        .iter()
        .map(|one| one.laid.len())
        .sum::<usize>();
    page.does("clear trees along Silver Run\nclear colour in the south");
    let after = page
        .map()
        .sown
        .iter()
        .map(|one| one.laid.len())
        .sum::<usize>();
    assert!(after < before, "{after} of {before}");
}

#[test]
fn a_house_is_a_thing_until_it_has_a_name() {
    let mut page = Page::new(&["Mill"]);
    page.does("add 2 houses, north of Mill\nadd house: Smithy, east of Mill");
    assert_eq!(page.map().things.len(), 2);
    assert_eq!(page.map().shapes.len(), 1);
    page.does("remove the houses");
    assert_eq!(page.map().things.len(), 0);
    assert_eq!(page.map().shapes.len(), 1);
    page.does("add bench, beside the house");
}

#[test]
fn a_wood_has_trees_that_go_where_it_goes() {
    let mut page = Page::new(&["Mill"]);
    let trees = |page: &Page| -> Vec<MapPoint> {
        let map = page.map();
        map.sown
            .iter()
            .flat_map(|one| one.laid.iter().map(|one| one.at()))
            .collect()
    };
    page.does("add wood: Fox Wood, east of Mill");
    let before = trees(&page);
    assert!(before.len() > 3, "{}", before.len());
    page.does("move Fox Wood west of Mill");
    let after = trees(&page);
    assert_eq!(before.len(), after.len());
    let mill = page.map().spots[0].at;
    let middle =
        |all: &[MapPoint]| all.iter().map(|at| usize::from(at.0)).sum::<usize>() / all.len();
    assert!(middle(&before) > usize::from(mill.0));
    assert!(middle(&after) < usize::from(mill.0));
    page.does("copy Fox Wood");
    assert_eq!(trees(&page).len(), 2 * before.len());
    assert!(after.iter().all(|at| trees(&page).contains(at)));
    page.does("remove Fox Wood 2");
    page.does("scatter pines around Mill\nremove Fox Wood");
    let left = trees(&page);
    assert!(!left.is_empty() && after.iter().all(|at| !left.contains(at)));
    // Green ground from a brush is a meadow.
    page.does("clear trees around Mill\npaint forest in the south");
    assert!(trees(&page).iter().all(|at| !after.contains(at)));
}

#[test]
fn a_place_keeps_its_letters_when_it_is_renamed() {
    let mut page = Page::new(&[]);
    page.does("add place: Mill");
    let read = page.read("rename Mill to Old Mill");
    assert!(
        matches!(&read.steps[..], [MapStep::Look { .. }]),
        "{}",
        said(&read)
    );
    page.does("rename Mill to Old Mill\nadd bench beside Old Mill");
    assert_eq!(&**page.map().called[0].name.expose(), "Old Mill");
}

#[test]
fn a_hidden_place_is_only_told_to_the_user() {
    let mut page = Page::new(&["Mill"]);
    page.hidden.push(MapPlace::loose("Crypt"));
    let problem = page.problem("add place: Crypt, south of Mill");
    assert_eq!(problem, LineProblem::Hidden(name("Crypt")));
    assert!(!page.told().contains("rypt"));
}

#[test]
fn later_lines_do_not_tell_a_hidden_name_from_a_free_one() {
    for text in [
        "add place: Crypt\nadd bench, beside Crypt\nadd lamp beside bench",
        "add 2 rooms: Crypt, Attic\nadd bench in Attic\nremove Attic",
        "add room: Crypt\nadd stage: Crypt\njoin Mill and Crypt",
        "rename Mill to Crypt\nadd bench beside Mill\nadd bench beside Crypt",
        "add place: Crypt\nadd place: Crypt\nrename Crypt to Vault\nadd bench beside Vault",
        "add place: Crypt\nmove Crypt to the north\nscatter trees around Crypt\nadd bench beside Mill",
        "add place: Crypt, on the moon\nadd bench beside Crypt",
        "add river from Mill to Crypt\nremove Crypt",
        // These cannot be done, whatever the name.
        "rename Mill to Crypt",
        "add 2 rooms: Crypt, Crypt",
        "add 2 buildings: Crypt, Crypt",
        "add 2 rooms: Crypt, The  Crypt\nadd bench in Crypt",
        "add building: Crypt\nadd building: Crypt\nrename Crypt to Old Crypt",
        "add 2 rooms: Crypt, Cryp1\nadd 2 rooms: Cryp2, Cryp3",
    ] {
        let read = |hides: bool| {
            let mut page = Page::new(&["Mill"]);
            if hides {
                page.hidden.push(MapPlace::loose("Crypt"));
            }
            let read = page.read(text);
            let cannot = page.cannot(&read);
            (read, cannot)
        };
        let ((free, cannot), (hidden, cannot_either)) = (read(false), read(true));
        assert_eq!(cannot, cannot_either, "{text}");
        // The AI hears nothing of a hidden one.
        let told = |read: &ReadSteps| -> Vec<Option<LineProblem>> {
            let problems = read.lines.iter().map(|line| line.problem.clone());
            let told = |problem: &LineProblem| !matches!(problem, LineProblem::Hidden(_));
            problems.map(|problem| problem.filter(told)).collect()
        };
        assert_eq!(told(&free), told(&hidden), "{text}");
        // And no step is left that needs it.
        let steps = serde_json::to_string(&hidden.steps).unwrap();
        assert!(!steps.to_lowercase().contains("crypt"), "{steps}");
        assert!(
            !steps.contains("attic") && !steps.contains("vault"),
            "{steps}"
        );
    }
    let mut page = Page::new(&["Mill"]);
    page.hidden.push(MapPlace::loose("Crypt"));
    let read = page.read("add place: Crypt\nadd bench beside Crypt\nadd lamp beside Mill");
    assert_eq!(read.steps.len(), 1);
    assert_eq!(
        read.lines[1].problem,
        Some(LineProblem::Hidden(name("Crypt")))
    );
}

#[test]
fn what_cannot_be_done_with_a_hidden_name_is_told_like_with_a_free_one() {
    for text in ["rename Mill to Crypt", "add 2 buildings: Crypt, Crypt"] {
        let mut page = Page::new(&["Mill"]);
        page.hidden.push(MapPlace::loose("Crypt"));
        let read = page.read(text);
        assert_eq!(read.lines[0].problem, Some(Hidden(name("Crypt"))));
        assert!(read.steps.is_empty());
        assert_eq!(page.cannot(&read), [0], "{text}");
        let tried = serde_json::to_string(&read.lines[0].tried).unwrap();
        assert!(!tried.to_lowercase().contains("crypt"), "{tried}");
    }
}

/// Or a refusal would say that both are hidden.
#[test]
fn two_hidden_names_that_are_almost_the_same_stay_two() {
    for hidden in [&[][..], &["cave a"], &["cave a", "cave b"]] {
        let mut page = Page::new(&["Mill"]);
        let places = hidden.iter().map(|name| MapPlace::loose(name));
        page.hidden.extend(places);
        for text in [
            "add 2 rooms: Cave A, Cave B",
            "add place: Cave A\nadd place: Cave B\njoin Cave A and Cave B",
        ] {
            let read = page.read(text);
            assert!(page.cannot(&read).is_empty(), "{text} {hidden:?}");
        }
        let twice = page.read("add 2 buildings: Cave A, Cave A");
        assert_eq!(page.cannot(&twice), [0]);
        let numbered = page.read("add 2 rooms: Cave A, Cave A");
        assert!(page.cannot(&numbered).is_empty());
    }
}

#[test]
fn brushes_with_words_nobody_knows_are_left_out() {
    let mut page = Page::new(&["Mill"]);
    for text in [
        "scatter dragons around Mill",
        "scatter trees around the moon",
        "scatter trees",
        "add river from the north to the moon",
        "paint glory in the south",
        "clear",
    ] {
        page.problem(text);
    }
}

#[test]
fn what_small_models_write_is_understood() {
    let mut page = Page::new(&["Mill"]);
    page.does("add building: Hall\nadd stage: Hall\nadd 3 pines\nadd wood: Fox Wood");
    let map = page.map();
    assert!(map.shapes.iter().any(|one| one.height == 2));
    page.does(
        "add large lake, south of Mill\nadd boat: Gull, in the large lake\nadd bench beside Gull",
    );
    page.does(
        "move Mill: in the west\nadd fountain: in the centre of Hall\nadd bench beside the forest",
    );
    page.does("remove the pines");
    page.does("remove wood: Fox Wood");
    page.does("add road from north to south");
    page.does("add road from west to east\nadd 2 lamps, on road");
    let told = page.told();
    assert!(!told.contains("pine"), "{told}");
    page.does("add 2 lakes");
    assert_eq!(
        page.problem("add boat in the lake"),
        LineProblem::Unknown(name("the lake"))
    );
}

#[test]
fn clearing_takes_only_what_was_named() {
    let mut page = Page::new(&["Mill"]);
    page.does("add 2 pines, in the north\nadd lamp, in the north\nscatter rocks in the north");
    page.does("clear pine 1, pine 2, in the north");
    let told = page.told();
    assert!(told.contains("lamp") && !told.contains("pine"), "{told}");
    page.problem("clear dragons, in the north");
    page.does("clear everything everywhere");
    assert!(!page.told().contains("rock"), "{}", page.told());
}

#[test]
fn a_place_can_be_said_later_and_a_colour_after_the_ground() {
    let mut page = Page::new(&["Mill"]);
    page.does("add 2 places: Graveyard, Chapel\nadd Graveyard, behind Mill");
    page.does("paint ground yellow, around Mill");
    page.does("move Mill to the south\nmove Graveyard to the north");
    page.does("add road from Mill to Graveyard\nadd 3 lamps, along the road");
    page.problem("add Mill, in the north");
}

#[test]
fn a_line_that_repeats_itself_does_not_hold_up_the_page() {
    // With many names on the map too.
    let mut names: Vec<String> = (0..150).map(|at| format!("Place {at}")).collect();
    names.extend(["Inn".to_owned(), "and to".to_owned()]);
    let names: Vec<&str> = names.iter().map(|name| &**name).collect();
    let mut page = Page::new(&names);
    let lines = |times: usize| {
        let again = |word: &str| word.repeat(times);
        [
            format!("add tree {}beside nothing", again("beside Inn, ")),
            format!("add tree {}", again("beside Inn, ")),
            format!("move Inn {}beside nothing", again("beside Inn ")),
            format!("add tree {}", again("in ")),
            format!("add 2 trees: {}", again("in Inn on Inn ")),
            format!("add river from {}", again("Inn to ")),
            format!("add road between {}", again("Inn and ")),
            format!("scatter trees {}", again("around Inn in Inn ")),
            format!("paint {}", again("red ground near Inn ")),
            format!("clear {}", again("everything, in Inn ")),
            format!("join {}", again("to and ")),
            format!("rename {}", again("Inn to ")),
            format!("add stairs from {}", again("Ground floor to ")),
            format!("remove {}", again("the all the ")),
            format!("add {}", again("wood: ")),
            again("add "),
        ]
    };
    for times in [3, 10, 15, 20, 400, 1_600] {
        for line in lines(times) {
            let began = std::time::Instant::now();
            page.read(&line);
            let took = began.elapsed();
            let start: String = line.chars().take(40).collect();
            assert!(took.as_secs() < 5, "{times} times {start}: {took:?}");
        }
    }
    let long = format!("add tree {}", "x".repeat(300));
    assert_eq!(page.problem(&long), LineProblem::Unclear);
    page.does("add room: Hall\nadd bench beside Inn, in the north, on Ground floor");
}
