use inn_protocol::{
    MapBrush, MapCalled, MapFloor, MapLaid, MapMade, MapMarker, MapMix, MapOwnThing, MapSown,
    MapStairs, MapThing, MapThingKind, MapWay, MapWithin, Private, Speaker, TogetherPlace,
};

use super::*;

const SHARED: Uuid = Uuid::from_u128(0x5000_0000);

fn new(id: Uuid) -> Uuid {
    if id.is_nil() {
        return id;
    }
    Uuid::from_u128(id.as_u128() ^ (0xabc << 100))
}

impl MapQuestion {
    /// With a new id for everything that may get one.
    fn hosted(mut self) -> Self {
        let own = self.people.iter().map(|one| one.id);
        let own = own.chain(self.pieces.iter().map(|one| one.id));
        let own = own.chain(self.pieces.iter().filter_map(|one| one.picture));
        let own = own.chain(self.messages.iter().map(|one| one.id));
        let own = own.chain(map_ids(self.story, &self.maps));
        self.shared_ids = own.map(|id| (id, new(id))).collect();
        self.shared_seed = Some(77);
        self
    }

    fn to_players(&self, personas: &[Uuid]) -> SharedMaps {
        self.shared(&everything(self, personas), SHARED)
    }

    /// What the browser of this persona's player asks, from what it got.
    fn of_player(&self, persona: Uuid, personas: &[Uuid]) -> MapQuestion {
        self.as_player(persona, &everything(self, personas))
    }

    fn as_player(&self, persona: Uuid, sent: &MapSent) -> MapQuestion {
        let SharedMaps {
            settings,
            maps,
            places,
        } = self.shared(sent, SHARED);
        let maps = maps.into_iter().map(|map| view_map(map).unwrap());
        let places = places.iter().map(|one| view_place(&one.place).unwrap());
        let mut question = MapQuestion {
            story: SHARED,
            persona: new(persona),
            settings: view_map_settings(settings),
            maps: maps.collect(),
            pieces: places.collect(),
            memories: Vec::new(),
            shared_ids: HashMap::new(),
            shared_seed: None,
            players: sent.players.iter().copied().map(new).collect(),
            told: (self.settings.everyone).then(|| self.whereabouts(sent)),
            ..self.clone()
        };
        for person in &mut question.people {
            person.id = new(person.id);
        }
        for message in &mut question.messages {
            message.id = new(message.id);
            if let Speaker::Persona(id) = &mut message.from {
                *id = new(*id);
            }
            if let Present::Known(ids) = &mut message.present {
                ids.iter_mut().for_each(|id| *id = new(*id));
            }
            message.ledger.changes.retain(|change| !change.secret);
            for change in &mut message.ledger.changes {
                change.whose = new(change.whose);
            }
        }
        if question.players.is_empty() {
            return question;
        }
        let PlayersMaps { maps, pieces, told } = question.for_player();
        question.pieces.retain(|one| pieces.contains(&one.id));
        MapQuestion {
            maps,
            told,
            ..question
        }
    }
}

fn text(given: &SharedMaps) -> String {
    let places: Vec<&TogetherPlace> = given.places.iter().map(|one| &one.place).collect();
    serde_json::to_string(&(&given.settings, &given.maps, places)).unwrap()
}

fn names(given: &SharedMaps) -> Vec<&str> {
    let mut names: Vec<&str> = given
        .places
        .iter()
        .map(|one| one.place.name.expose().as_str())
        .collect();
    names.sort_unstable();
    names
}

fn spot(place: MapPlace, x: u16, floor: Uuid) -> MapSpot {
    MapSpot {
        place,
        at: MapPoint(x, 1_000),
        floor,
    }
}

fn ground(number: u128, name: &str, floor: Uuid, belongs: Option<MapPlace>) -> MapShape {
    serde_json::from_value(json!({
        "id": id(number), "ground": "water", "points": [[0, 0], [900, 0], [900, 900]],
        "name": name, "floor": floor, "belongs": belongs,
    }))
    .unwrap()
}

/// The inn has a cellar with the den in it. Everything about the den, and everything
/// that is only for the host, is called QUILL.
fn full() -> MapQuestion {
    let mut question = question();
    let (cellar, plan) = (id(500), id(501));
    for piece in &mut question.pieces {
        if piece.id == id(DEN) {
            piece.name = "The QUILL Den".to_owned().into();
            piece.usage.words.any = vec!["QUILL mill".to_owned().into()];
            piece.picture = Some(id(900));
            piece.sections[0].text = "QUILL".to_owned().into();
        }
        piece.summary = format!("{} in short", piece.name.expose()).into();
        for section in &mut piece.sections[1..] {
            section.text = "QUILL".to_owned().into();
        }
    }
    let den = Some(on(DEN));
    let thing = |number, thing, belongs| MapThing {
        id: id(number),
        thing,
        form: Private::default(),
        colour: Private::default(),
        at: MapPoint(2_000, 2_000),
        size: 100,
        tall: 100,
        turn: 0,
        floor: Uuid::nil(),
        belongs,
    };
    let own = |number, name: &str, made| MapOwnThing {
        id: id(number),
        name: name.to_owned().into(),
        made,
    };
    let form = || MapMade::Form {
        form: Private::default(),
        colours: Vec::new(),
        size: 100,
        tall: 100,
    };
    let first = &mut question.maps[0];
    first.name = "Saltmarsh".to_owned().into();
    first.theme.name = "QUILL look".to_owned().into();
    first.spots = vec![spot(on(INN), 1_000, Uuid::nil())];
    first.shapes = vec![ground(510, "Sea", Uuid::nil(), None)];
    first.things = vec![
        thing(520, MapThingKind::Own(id(530)), None),
        thing(521, MapThingKind::Own(id(531)), den.clone()),
        thing(522, MapThingKind::Own(id(532)), None),
    ];
    first.sown = vec![MapSown {
        id: id(540),
        mix: vec![MapMix {
            thing: MapThingKind::Own(id(530)),
            form: Private::default(),
            colour: Private::default(),
            many: false,
        }],
        laid: vec![MapLaid(3_000, 3_000, 0, 100, 0)],
        floor: Uuid::nil(),
        belongs: None,
    }];
    first.own = vec![
        own(530, "Net", form()),
        own(531, "QUILL trap", form()),
        own(532, "QUILL picture", MapMade::Picture(id(901))),
    ];
    first.brushes = vec![MapBrush {
        id: id(550),
        name: "QUILL brush".to_owned().into(),
        mix: Vec::new(),
    }];
    first.markers = vec![MapMarker {
        id: id(560),
        sign: "danger".to_owned().into(),
        own: None,
        colour: Private::default(),
        note: "QUILL".to_owned().into(),
        at: MapPoint(5, 5),
        floor: Uuid::nil(),
        belongs: None,
    }];
    first.thought_of = vec![loose("quill lighthouse")];
    first.called = vec![MapCalled {
        place: loose("quill lighthouse"),
        name: "QUILL Lighthouse".to_owned().into(),
    }];
    first.left_off = vec![loose("quill tower"), loose("shed")];
    let mut inner = StoryMap::new(plan, "Plan of the inn".to_owned().into());
    inner.inside = Some(on(INN));
    inner.floors = vec![
        MapFloor {
            id: cellar,
            name: "QUILL cellar".to_owned().into(),
            picture: Some(id(902)),
        },
        MapFloor {
            name: "Ground floor".to_owned().into(),
            picture: Some(id(903)),
            ..MapFloor::default()
        },
    ];
    inner.spots = vec![
        spot(on(DEN), 1_000, cellar),
        spot(loose("common room"), 2_000, Uuid::nil()),
    ];
    inner.stairs = vec![MapStairs {
        id: id(570),
        kind: inn_protocol::MapStairsKind::Stairs,
        at: MapPoint(7, 7),
        floors: vec![cellar, Uuid::nil()],
        belongs: den.clone(),
    }];
    inner.shapes = vec![
        ground(511, "QUILL floor", cellar, den.clone()),
        ground(512, "Rug", Uuid::nil(), Some(loose("common room"))),
    ];
    inner.ways = vec![MapWay {
        from: loose("common room"),
        to: on(DEN),
        bends: vec![MapPoint(9, 9)],
        gone: false,
    }];
    question.maps.push(inner);
    question.settings.homes = vec![
        MapHome {
            who: MARA,
            place: on(DEN),
        },
        MapHome {
            who: DUKE,
            place: on(INN),
        },
    ];
    question
}

#[test]
fn nothing_that_only_the_host_knows_leaves() {
    let mut host = full();
    host.say("The Inn", &[TOM, MARA], "Rain.");
    host.say("Common room", &[TOM, MARA], "Rain.");
    // Nobody is there who plays.
    host.say("QUILL chapel", &[MARA, DUKE], "QUILL");
    heads(
        host.say("", &[TOM, MARA], "Rain."),
        TOM,
        Some("QUILL wharf"),
        true,
    );
    let mut host = host.hosted();
    host.shared_ids.remove(&host.messages[2].id);
    let given = host.to_players(&[TOM, ILSE]);
    let all = text(&given);
    assert!(!all.to_uppercase().contains("QUILL"), "{all}");
    assert_eq!(names(&given), ["The Inn"]);
    for own in host.shared_ids.keys().chain([&host.story]) {
        assert!(!all.contains(&own.to_string()), "{own} in {all}");
    }
    // A map's own id would tell the story's.
    let ids: Vec<Uuid> = given.maps.iter().map(|map| map.id).collect();
    assert_eq!(ids, [first_map(SHARED), new(id(501))]);
    let [first, inner] = &given.maps[..] else {
        panic!()
    };
    assert_eq!(first.name.expose(), "Saltmarsh");
    assert_eq!(first.shapes.len() + first.things.len(), 3);
    assert_eq!(first.own.len(), 1);
    assert_eq!(first.sown.len(), 1);
    assert_eq!(inner.floors.len(), 1);
    assert_eq!(inner.shapes.len(), 1);
    assert!(inner.stairs.is_empty() && inner.ways.is_empty());
    assert_eq!(given.settings.seed, 77);
    for map in given.maps {
        view_map(map).unwrap();
    }
}

#[test]
fn a_hidden_place_goes_along_by_name_and_then_with_all_that_belongs_to_it() {
    let mut host = full();
    host.say("Common room", &[TOM, MARA], "They speak of the QUILL Den.");
    let host_then = host.clone().hosted();
    let given = host_then.to_players(&[TOM]);
    let den = given.places.iter().find(|one| one.of == id(DEN)).unwrap();
    let den = &den.place;
    assert!(den.hidden && den.sections.is_empty() && den.picture.is_none());
    assert!(den.summary.expose().is_empty() && den.also.is_empty());
    assert!(!text(&given).contains("mill"));
    let inner = given.maps.iter().find(|map| map.id == new(id(501)));
    let inner = inner.unwrap();
    let floors: Vec<Uuid> = inner.floors.iter().map(|floor| floor.id).collect();
    assert_eq!(floors, [Uuid::nil()]);
    assert!(inner.spots.iter().all(|one| floors.contains(&one.floor)));
    assert_eq!(inner.spots.len(), 2);

    host.say("The QUILL Den", &[ILSE, MARA], "Dark.");
    let host = host.hosted();
    // Somebody else in the story was there, so it is on Tom's device and not on screen.
    let given = host.to_players(&[TOM, ILSE]);
    let den = given.places.iter().find(|one| one.of == id(DEN)).unwrap();
    assert_eq!(den.place.sections.len(), 1);
    assert_eq!(den.place.picture, Some(new(id(900))));
    assert!(den.place.summary.expose().is_empty());
    let [first, inner] = &given.maps[..] else {
        panic!()
    };
    assert_eq!((first.things.len(), first.own.len()), (3, 2));
    // Only Tom has been on the ground floor, and only Ilse in the den.
    assert_eq!((inner.ways.len(), inner.stairs.len()), (0, 0));
    assert!(inner.floors.iter().all(|floor| floor.picture.is_none()));

    let tom = host.of_player(TOM, &[TOM, ILSE]).json();
    assert!(!tom.contains("trap") && !tom.contains("Dark"));
    let ilse = host.of_player(ILSE, &[TOM, ILSE]).view();
    let den = ilse
        .places
        .iter()
        .find(|one| one.id == MapPlace::Piece(new(id(DEN))));
    assert_eq!(den.unwrap().known, MapKnown::Visited);

    let mut host = host;
    host.say("Common room", &[ILSE], "Light.");
    let given = host.hosted().to_players(&[TOM, ILSE]);
    let inner = &given.maps[1];
    assert_eq!(
        (inner.floors.len(), inner.stairs.len(), inner.ways.len()),
        (2, 1, 1)
    );
}

/// What the players have after Tom, whom one of them plays, has written the last of
/// these. The others were written by a character or the narrator.
fn after_tom(host: &MapQuestion) -> (SharedMaps, Vec<Whereabouts>) {
    let mut host = host.clone();
    host.settings.everyone = true;
    let host = host.hosted();
    let sent = MapSent {
        players: vec![TOM, ILSE],
        ..everything(&host, &[TOM, ILSE])
    };
    (host.shared(&sent, SHARED), host.whereabouts(&sent))
}

#[test]
fn what_a_player_writes_opens_no_hidden_place() {
    let mut host = full();
    host.say("Harbour", &[TOM, ILSE, MARA], "Rain.");
    let (before, _) = after_tom(&host);
    for (stamp, said) in [
        ("", "Is there a QUILL Den?"),
        ("The QUILL Den", "I go to the QUILL Den."),
        ("", "Dark in here."),
    ] {
        let tom = host.say(stamp, &[TOM, ILSE], said);
        tom.from = Speaker::Persona(TOM);
        heads(tom, ILSE, Some("The QUILL Den"), false);
        let (given, told) = after_tom(&host);
        assert_eq!(text(&given), text(&before));
        assert!(told.iter().all(|one| one.to.is_none()));
        // The host's own map shows it as ever.
        assert!(host.view().places.iter().any(|one| one.id == on(DEN)));
    }
    let (_, told) = after_tom(&host);
    assert!(
        told.iter()
            .any(|one| one.who == new(TOM) && one.at.is_none())
    );

    // Somebody of the host's says the name.
    let mut named = host.clone();
    named.say("Harbour", &[TOM], "They speak of the QUILL Den.");
    let tom = named.say("The QUILL Den", &[TOM], "I go to the QUILL Den.");
    tom.from = Speaker::Persona(TOM);
    let (given, told) = after_tom(&named);
    let den = given.places.iter().find(|one| one.of == id(DEN)).unwrap();
    assert!(den.place.hidden && den.place.sections.is_empty() && den.place.picture.is_none());
    let den = MapPlace::Piece(new(id(DEN)));
    assert!(told.iter().any(|one| one.at.as_ref() == Some(&den)));

    // The narrator answers there.
    host.say("", &[TOM, ILSE], "Dark.");
    let (given, _) = after_tom(&host);
    let den = given.places.iter().find(|one| one.of == id(DEN)).unwrap();
    assert_eq!(den.place.sections.len(), 1);
    assert_eq!(den.place.picture, Some(new(id(900))));
}

#[test]
fn what_a_player_writes_opens_nothing_that_lies_inside_a_hidden_place() {
    let mut host = full();
    for piece in &mut host.pieces {
        piece.spoiler = piece.id == id(INN);
    }
    host.maps[1].within = vec![MapWithin {
        place: on(MARKET),
        inside: loose("common room"),
    }];
    host.say("Harbour", &[TOM, ILSE], "Rain.");
    let (before, _) = after_tom(&host);
    for place in ["Common room", "The QUILL Den", "Market"] {
        let mut host = host.clone();
        let tom = host.say(place, &[TOM, ILSE], &format!("I go to the {place}."));
        tom.from = Speaker::Persona(TOM);
        let (given, told) = after_tom(&host);
        assert_eq!(text(&given), text(&before), "{place}");
        assert!(
            told.iter()
                .all(|one| one.at.is_none() || one.who != new(TOM))
        );
        host.say("", &[TOM, ILSE], "Dark.");
        assert_ne!(text(&after_tom(&host).0), text(&before), "{place}");
    }
    // Once the story has gone into the inn, it is a place as any other.
    host.say("The Inn", &[TOM, ILSE], "Warm.");
    let tom = host.say("Market", &[TOM, ILSE], "I go on.");
    tom.from = Speaker::Persona(TOM);
    let (given, _) = after_tom(&host);
    assert_eq!(names(&given), ["Harbour", "Market", "The Inn"]);
}

/// The map of Ilse's player. Tom is played by another one.
fn ilses(host: &MapQuestion) -> MapView {
    let host = host.clone().hosted();
    let sent = MapSent {
        players: vec![TOM, ILSE],
        ..everything(&host, &[TOM, ILSE])
    };
    host.as_player(ILSE, &sent).view()
}

fn says(host: &mut MapQuestion, who: Uuid, stamp: &str, text: &str) {
    let message = host.say(stamp, &[TOM, ILSE], text);
    message.from = Speaker::Persona(who);
}

#[test]
fn a_players_own_map_is_made_from_what_their_persona_was_told() {
    for (at_inn, everyone) in [(false, false), (true, false), (false, true), (true, true)] {
        let mut host = full();
        host.settings.everyone = everyone;
        if at_inn {
            // All of the inn is hidden, and its market too.
            for piece in &mut host.pieces {
                piece.spoiler = piece.id == id(INN);
            }
            host.maps[1].within = vec![MapWithin {
                place: on(MARKET),
                inside: loose("common room"),
            }];
        }
        host.say("Harbour", &[TOM, ILSE, MARA], "Rain.");
        let (mut with, mut without) = (host.clone(), host);
        let places: &[&str] = match at_inn {
            true => &["The Inn", "Market", "The QUILL Den", "Common room"],
            false => &["The QUILL Den"],
        };
        for place in places {
            with.say(place, &[TOM, MARA], "Dark.");
            // Nobody is there who plays.
            without.say(place, &[DUKE, MARA], "Dark.");
        }
        for host in [&mut with, &mut without] {
            host.say("Harbour", &[TOM], "Tom is back.");
        }
        assert!(ilses(&with) == ilses(&without));
        for name in [
            "The QUILL Den",
            "QUILL mill",
            "Den",
            "Inn",
            "Common room",
            "Market",
        ] {
            for (stamp, goes) in [("", false), ("", true), (name, false)] {
                let after = |host: &MapQuestion| {
                    let mut host = host.clone();
                    says(&mut host, ILSE, stamp, &format!("I go to the {name}."));
                    if goes {
                        heads(host.messages.last_mut().unwrap(), TOM, Some(name), false);
                    }
                    says(&mut host, TOM, "", "Me too.");
                    serde_json::to_string(&ilses(&host)).unwrap()
                };
                assert_eq!(after(&with), after(&without), "{name}, {stamp}, {goes}");
            }
        }
    }
}

#[test]
fn a_players_own_map_has_no_room_of_a_hidden_house_before_they_are_told() {
    for (nesting, visited) in [
        ("spot", "The Inn"),
        ("spot", "Market"),
        ("spot", "Common room"),
        ("within", "The Inn"),
        ("within", "Market"),
        ("within", "Common room"),
        // An ordinary place between has no name for them either.
        ("between", "Market"),
        ("between", "Common room"),
    ] {
        let mut host = full();
        for piece in &mut host.pieces {
            piece.spoiler = piece.id == id(INN);
        }
        match nesting {
            "spot" => host.maps[1]
                .spots
                .push(spot(on(MARKET), 3_000, Uuid::nil())),
            _ => {
                host.maps[1].within = vec![MapWithin {
                    place: on(MARKET),
                    inside: loose("common room"),
                }];
            }
        }
        if nesting == "between" {
            let mut lane = StoryMap::new(id(502), "QUILL lane".to_owned().into());
            lane.inside = Some(loose("lane"));
            lane.spots = host.maps[1].spots.drain(..).collect();
            lane.within = host.maps[1].within.drain(..).collect();
            host.maps[1].spots = vec![spot(loose("lane"), 500, Uuid::nil())];
            lane.spots
                .iter_mut()
                .for_each(|one| one.floor = Uuid::nil());
            host.maps.push(lane);
        }
        host.say("Harbour", &[TOM, ILSE, MARA], "Rain.");
        let (mut with, mut without) = (host.clone(), host);
        with.say(visited, &[TOM, MARA], "Dark.");
        with.say("", &[TOM, MARA], "They speak of the market.");
        // Nobody is there who plays.
        without.say(visited, &[DUKE, MARA], "Dark.");
        without.say("", &[DUKE, MARA], "They speak of the market.");
        for host in [&mut with, &mut without] {
            host.say("Harbour", &[TOM, ILSE], "Back.");
        }
        assert_ne!(
            text(&after_tom(&with).0),
            text(&after_tom(&without).0),
            "{nesting}, {visited}"
        );
        let same = |with: &MapQuestion, without: &MapQuestion, what: &str| {
            let [with, without] =
                [with, without].map(|one| serde_json::to_string(&ilses(one)).unwrap());
            assert_eq!(with, without, "{nesting}, {visited}, {what}");
        };
        same(&with, &without, "");
        let words = ["the market", "the common room", "the inn", "the lane"];
        // The lane is on the map only where it lies between.
        let count = if nesting == "between" { 4 } else { 3 };
        for word in &words[..count] {
            for stamp in ["", word] {
                let after = |host: &MapQuestion| {
                    let mut host = host.clone();
                    says(&mut host, ILSE, stamp, &format!("I go to {word}."));
                    host
                };
                same(&after(&with), &after(&without), word);
            }
        }
        // Once the story goes there with her, she has it.
        with.say("Market", &[TOM, ILSE], "Warm.");
        let market = MapPlace::Piece(new(id(MARKET)));
        let known = |one: &ShownPlace| one.id == market && one.known == MapKnown::Visited;
        assert!(ilses(&with).places.iter().any(known));
    }
}

#[test]
fn a_hidden_place_comes_to_a_players_map_when_their_persona_is_told() {
    let mut host = full();
    host.say("Harbour", &[TOM, ILSE], "Rain.");
    host.say("The QUILL Den", &[TOM, MARA], "Dark.");
    host.say("Harbour", &[TOM, MARA], "They speak of the QUILL Den.");
    let den = |host: &MapQuestion| {
        let places = ilses(host).places.into_iter();
        let mut places = places.filter(|one| one.id == MapPlace::Piece(new(id(DEN))));
        places.next().map(|one| (one.known, one.sections.len()))
    };
    says(&mut host, TOM, "", "I was in the QUILL Den.");
    assert_eq!(den(&host), None);
    host.say("Harbour", &[TOM, ILSE], "Mara nods at the QUILL Den.");
    assert_eq!(den(&host), Some((MapKnown::Named, 0)));
    says(&mut host, ILSE, "The QUILL Den", "I go to the QUILL Den.");
    assert_eq!(den(&host), Some((MapKnown::Named, 0)));
    host.say("", &[TOM, ILSE], "Dark.");
    assert_eq!(den(&host), Some((MapKnown::Visited, 1)));
}

#[test]
fn a_player_sees_each_place_where_the_host_does() {
    let mut host = question();
    // Tom has heard of another one before.
    host.say("Old Gate", &[MARA], "Rain.");
    for stamp in [
        "The Inn",
        "The pier",
        "Market",
        "Old Mill",
        "Chapel, inside",
    ] {
        host.say(stamp, &[TOM, MARA], "Rain.");
    }
    heads(
        host.say("The Inn", &[TOM, MARA], "Bye."),
        MARA,
        Some("the pier"),
        false,
    );
    host.pass(2, &[TOM]);
    let mut host = host.hosted();
    host.shared_ids.remove(&host.messages[0].id);
    let player = host.of_player(TOM, &[TOM]);
    let spots = |view: &MapView| -> Vec<(String, MapPoint)> {
        let name = |place: &MapPlace| {
            let one = view.places.iter().find(|one| one.id == *place).unwrap();
            one.name.clone()
        };
        let spots = view.atlas.maps.iter().flat_map(|map| &map.spots);
        let mut spots: Vec<_> = spots.map(|one| (name(&one.place), one.at)).collect();
        spots.sort_by(|a, b| a.0.cmp(&b.0));
        spots
    };
    let (own, theirs) = (host.view(), player.view());
    assert_eq!(spots(&own), spots(&theirs));
    assert_eq!(theirs.places.len(), 5);
    // "The pier" is one of the harbour's trigger words, and nobody has seen the others.
    let harbour = host.to_players(&[TOM]);
    let harbour = harbour.places.iter().find(|one| one.of == id(HARBOUR));
    let also: Vec<&str> = harbour
        .unwrap()
        .place
        .also
        .iter()
        .map(|one| one.expose().as_str())
        .collect();
    assert_eq!(also, ["pier"]);
    // And the same walk.
    let walk = |view: &MapView, who| {
        let person = view.people.iter().find(|one| one.id == who).unwrap();
        let walk = person.walk.as_ref().map(|walk| (walk.begun, walk.takes));
        (walk, person.at.is_some())
    };
    assert_eq!(walk(&own, MARA), walk(&theirs, new(MARA)));
}

/// A place without a spot is given one, and that must not open the floor it comes to.
#[test]
fn a_floor_on_which_all_else_is_hidden_has_no_name_for_the_players_either() {
    let mut host = question();
    host.say("Old Mill", &[TOM, MARA], "Rain.");
    let first = &mut host.maps[0];
    first.spots.clear();
    first.floors = vec![MapFloor {
        id: id(500),
        name: "QUILL floor".to_owned().into(),
        picture: None,
    }];
    first.shapes = vec![ground(511, "QUILL", id(500), Some(on(DEN)))];
    let named = |host: &MapQuestion| {
        let floors = host
            .view()
            .atlas
            .maps
            .into_iter()
            .flat_map(|map| map.floors);
        let own: Vec<String> = floors.map(|one| one.name.expose().clone()).collect();
        let theirs = host.to_players(&[TOM]).maps;
        let theirs = theirs.iter().flat_map(|map| &map.floors);
        (
            own,
            theirs
                .map(|one| one.name.expose().clone())
                .collect::<Vec<_>>(),
        )
    };
    let mut host = host.hosted();
    assert_eq!(named(&host), (vec![String::new()], vec![String::new()]));
    // With something open on it, it has one.
    host.maps[0].spots = vec![spot(loose("old mill"), 1_000, id(500))];
    let name = || vec!["QUILL floor".to_owned()];
    assert_eq!(named(&host), (name(), name()));
}

#[test]
fn a_place_goes_by_the_words_of_the_story() {
    let mut host = question();
    host.maps[0].thought_of = vec![
        loose("the mill, where the prince sleeps"),
        loose("the gate"),
    ];
    host.maps[0].called = vec![
        MapCalled {
            place: loose("the mill, where the prince sleeps"),
            name: "The Mill, where the prince sleeps".to_owned().into(),
        },
        MapCalled {
            place: loose("the gate"),
            name: "The Gate".to_owned().into(),
        },
        MapCalled {
            place: loose("yard"),
            name: "Yard".to_owned().into(),
        },
    ];
    host.maps[0].spots = vec![spot(
        loose("the mill, where the prince sleeps"),
        1_234,
        Uuid::nil(),
    )];
    host.say("Mill", &[TOM, MARA], "Rain.");
    host.say("yard", &[TOM, MARA], "Rain.");
    host.say("Gate", &[TOM, MARA], "Rain.");
    let host = host.hosted();
    let given = host.to_players(&[TOM]);
    assert!(!text(&given).contains("prince"));
    let [map] = &given.maps[..] else { panic!() };
    assert_eq!(map.spots[0].place, loose("mill"));
    // "The Gate" without its article is spelled as in the story.
    assert_eq!(map.called.len(), 1);
    assert_eq!(map.called[0].name.expose(), "Yard");
    let player = host.of_player(TOM, &[TOM]).view();
    let spots = &player.atlas.maps[0].spots;
    let mill = spots.iter().find(|one| one.place == loose("mill"));
    assert_eq!(mill.unwrap().at, MapPoint(1_234, 1_000));

    let mut shown = host.clone();
    shown.settings.everyone = true;
    let told = shown.whereabouts(&everything(&shown, &[TOM]));
    assert_eq!(told[1].at, Some(loose("gate")));
    shown.messages.truncate(1);
    let told = shown.whereabouts(&everything(&shown, &[TOM]));
    assert_eq!(told[1].at, Some(loose("mill")));
}

#[test]
fn a_map_inside_an_unknown_place_lies_somewhere() {
    let mut host = full();
    host.pieces.iter_mut().for_each(|piece| {
        if piece.id == id(INN) {
            piece.spoiler = true;
            piece.name = "QUILL Inn".to_owned().into();
        }
    });
    host.maps[1].name = "QUILL plan".to_owned().into();
    host.maps[1].spots.push(spot(on(INN), 100, Uuid::nil()));
    host.maps[0].spots.clear();
    host.say("Common room", &[TOM], "Rain.");
    let host = host.hosted();
    let given = host.to_players(&[TOM]);
    assert!(!text(&given).to_uppercase().contains("QUILL"));
    let inner = given
        .maps
        .iter()
        .find(|map| map.id == new(id(501)))
        .unwrap();
    assert!(inner.name.expose().is_empty());
    let player = host.of_player(TOM, &[TOM]).view();
    assert!(player.atlas.maps.iter().any(|map| map.somewhere));
}

#[test]
fn a_story_that_hides_its_stamps_names_no_place_by_them() {
    let mut host = question();
    host.say("QUILL chapel", &[TOM], "Rain at the Harbour.");
    let host = host.hosted();
    let sent = MapSent {
        user: "Sam".to_owned().into(),
        stamps: false,
        ..everything(&host, &[TOM])
    };
    let given = host.shared(&sent, SHARED);
    assert_eq!(names(&given), ["Harbour"]);
    assert!(!text(&given).to_uppercase().contains("QUILL"));
}

#[test]
fn names_are_filled_in_the_texts_of_a_place() {
    let mut host = question();
    for piece in &mut host.pieces {
        piece.summary = "{{user}} likes {{char}}.{{// QUILL}}".to_owned().into();
        piece.sections[0].text = "{{user}} sleeps here.{{// QUILL}}".to_owned().into();
    }
    host.say("Harbour", &[TOM], "Rain.");
    let given = host.hosted().to_players(&[TOM]);
    let [SharedPlace { place, .. }] = &given.places[..] else {
        panic!()
    };
    assert_eq!(place.summary.expose(), "Sam likes Harbour.");
    assert_eq!(place.sections[0].text.expose(), "Sam sleeps here.");
}

#[test]
fn a_story_in_which_nobody_has_been_anywhere_tells_nothing() {
    let mut host = question();
    host.say("", &[TOM], "Rain.");
    let given = host.hosted().to_players(&[TOM]);
    assert!(given.maps.is_empty() && given.places.is_empty());
}

#[test]
fn a_player_takes_no_record_of_who_is_where_that_the_map_cannot_hold() {
    let to = |done, takes| WayTo {
        place: loose("gate"),
        since: id(1),
        done,
        takes,
    };
    let one = |who, to| Whereabouts {
        who,
        at: Some(on(INN)),
        to,
    };
    let fine = vec![one(TOM, None), one(MARA, Some(to(1, 2)))];
    assert!(view_whereabouts(fine.clone()).unwrap() == fine);
    assert!(view_whereabouts(vec![one(TOM, None), one(TOM, None)]).is_err());
    assert!(view_whereabouts(vec![one(TOM, Some(to(3, 2)))]).is_err());
}

#[test]
fn the_look_of_a_map_holds_no_words_that_do_not_show() {
    let mut host = full();
    host.say("The Inn", &[TOM, MARA], "Rain.");
    let hidden = || Private::from("red\u{e0041}\u{200b}".to_owned());
    let usual = || {
        vec![inn_protocol::MapUsual {
            part: hidden(),
            word: hidden(),
        }]
    };
    let first = &mut host.maps[0];
    first.theme.from = hidden();
    (first.theme.colours, first.theme.forms) = (usual(), usual());
    let shape = &mut first.shapes[0];
    (shape.form, shape.colour, shape.theme) = (hidden(), hidden(), hidden());
    let mix = &mut first.sown[0].mix[0];
    (mix.form, mix.colour) = (hidden(), hidden());
    for thing in &mut first.things {
        (thing.form, thing.colour) = (hidden(), hidden());
    }
    first.own[0].made = MapMade::Form {
        form: hidden(),
        colours: usual(),
        size: 100,
        tall: 100,
    };
    first.own[2].made = MapMade::Outline {
        points: vec![MapPoint(1, 1), MapPoint(9, 1), MapPoint(9, 9)],
        colour: hidden(),
        upright: true,
        thick: 100,
    };
    let given = host.hosted().to_players(&[TOM]);
    assert_eq!(given.maps[0].own.len(), 2);
    let all = text(&given);
    assert!(all.contains("red"));
    assert!(!all.contains(['\u{e0041}', '\u{200b}']), "{all}");
}

#[test]
fn each_player_gets_only_the_rooms_that_they_know() {
    let mut question = question();
    question.maps.clear();
    question.pieces.retain(|piece| piece.id == id(INN));
    question.say("The Inn, taproom", &[TOM, MARA], "One.");
    question.say("The Inn, QUILL cellar", &[MARA], "Two.");
    question.say("Main deck, the Halcyon", &[TOM, MARA], "Three.");
    question.say("Galley", &[TOM], "Four.");
    let question = question.hosted();
    let given = question.to_players(&[TOM, MARA]);
    // Nobody changed these houses, so each browser lays them out from its messages.
    assert_eq!(given.maps.len(), 1);
    assert!(given.maps[0].shapes.is_empty() && !text(&given).contains("QUILL"));

    let rooms = |persona| {
        let view = question.of_player(persona, &[TOM, MARA]).view();
        let mut ids: Vec<String> = view
            .atlas
            .maps
            .iter()
            .filter(|ground| ground.inside.is_some())
            .flat_map(|ground| &ground.spots)
            .map(|spot| String::from(spot.place.clone()))
            .collect();
        ids.sort_unstable();
        (ids, view)
    };
    let inn = new(id(INN));
    let taproom = format!("loose:taproom, {inn}");
    let (tom, view) = rooms(TOM);
    assert_eq!(tom, ["loose:galley", "loose:main deck", &*taproom]);
    let (mara, _) = rooms(MARA);
    assert_eq!(
        mara,
        [
            "loose:main deck",
            &*format!("loose:quill cellar, {inn}"),
            &*taproom
        ]
    );
    // The houses stand where the host sees them.
    let host = question.view();
    for (there, here) in [
        (MapPlace::Piece(inn), on(INN)),
        (loose("halcyon"), loose("halcyon")),
    ] {
        let there = view.atlas.stands(&there).unwrap().1.at;
        assert_eq!(there, host.atlas.stands(&here).unwrap().1.at);
    }
}

#[test]
fn a_house_that_the_host_changed_goes_along_without_unknown_rooms() {
    let mut question = question();
    question.maps.clear();
    question.pieces.retain(|piece| piece.id == id(INN));
    question.say("The Inn, taproom", &[TOM, MARA], "One.");
    question.say("The Inn, QUILL cellar", &[MARA], "Two.");
    question.persona = MARA;
    question.maps = question.view().atlas.houses;
    question.persona = TOM;
    assert_eq!(question.maps[0].shapes.len(), 2);
    let question = question.hosted();
    let given = question.to_players(&[TOM]);
    assert!(!text(&given).to_lowercase().contains("quill"));
    let house = given.maps.iter().find(|map| map.inside.is_some()).unwrap();
    let taproom = loose(&format!("taproom, {}", new(id(INN))));
    assert_eq!(house.shapes.len(), 1);
    assert_eq!(house.shapes[0].belongs, Some(taproom.clone()));
    let view = question.of_player(TOM, &[TOM]).view();
    let (ground, _) = view.atlas.stands(&taproom).unwrap();
    assert_eq!((ground.shapes.len(), ground.spots.len()), (1, 1));

    // A room that comes later has walls for the players too, and lies where it would if
    // there were no cellar.
    let mut question = question;
    question.say("The Inn, guest room", &[TOM], "Three.");
    let hosted = question.clone().hosted();
    let view = hosted.of_player(TOM, &[TOM]).view();
    let (ground, _) = view.atlas.stands(&taproom).unwrap();
    assert_eq!((ground.shapes.len(), ground.spots.len()), (2, 2));
    let tom = question.view();
    let here = loose(&format!("taproom, {}", id(INN)));
    let (own, _) = tom.atlas.stands(&here).unwrap();
    let at = |ground: &Ground| -> Vec<MapPoint> { ground.spots.iter().map(|one| one.at).collect() };
    assert_eq!(at(ground), at(own));
}

#[test]
fn a_house_that_is_only_drawn_goes_by_the_words_that_they_read() {
    let hosted = |stamps: &[&str], name: &str| {
        let mut question = question();
        question.maps.clear();
        question.pieces.clear();
        for stamp in stamps {
            question.say(stamp, &[TOM], "They look around.");
        }
        // The host thought of it, and called it something else at first.
        let mut first = StoryMap::new(first_map(question.story), String::new().into());
        first.thought_of = vec![loose("quill nook")];
        first.called = vec![inn_protocol::MapCalled {
            place: loose("quill nook"),
            name: name.to_owned().into(),
        }];
        question.maps.push(first);
        question.hosted()
    };
    for (stamps, name) in [
        (&["Kitchen, the Grey House"][..], "The Grey House"),
        (&["The Grey House, kitchen"], "The Grey House"),
        (&["Kitchen", "Hallway"], "Kitchen"),
    ] {
        let mut question = hosted(stamps, name);
        let drawn = question.view().atlas.houses;
        assert_eq!(drawn.len(), 1, "{stamps:?}");
        for is_changed in [false, true] {
            if is_changed {
                question.maps.extend(drawn.clone());
                question = question.hosted();
            }
            let given = question.to_players(&[TOM]);
            let sent = text(&given).to_lowercase();
            assert!(!sent.contains("quill"), "{sent}");
            // The player's own browser calls all of them the same.
            let view = question.of_player(TOM, &[TOM]).view();
            let known: Vec<&MapPlace> = view.known.iter().map(|one| &one.place).collect();
            let mut spots = given.maps.iter().flat_map(|map| &map.spots);
            assert!(spots.all(|spot| known.contains(&&spot.place)), "{sent}");
        }
    }
}

#[test]
fn a_room_lies_where_its_house_is_for_whoever_knows_only_the_room() {
    let mut question = question();
    question.maps.clear();
    question.pieces.retain(|piece| piece.id == id(DEN));
    question.say("Hallway", &[TOM, MARA], "One.");
    question.say("Kitchen", &[MARA], "Two.");
    // Something of the den is on each floor.
    let mut first = StoryMap::new(first_map(question.story), String::new().into());
    let floor = |id, name: &str| MapFloor {
        id,
        name: name.to_owned().into(),
        picture: None,
    };
    first.floors = vec![floor(Uuid::nil(), "Below"), floor(id(700), "Above")];
    first.shapes = vec![
        ground(701, "Pond", Uuid::nil(), None),
        ground(702, "", Uuid::nil(), Some(on(DEN))),
        ground(703, "Ditch", id(700), None),
        ground(704, "", id(700), Some(on(DEN))),
    ];
    question.maps.push(first);
    let question = question.hosted();
    for personas in [&[TOM][..], &[MARA], &[TOM, MARA]] {
        let sent = text(&question.to_players(personas));
        for word in ["Below", "Above", "Pond", "Ditch"] {
            assert!(!sent.contains(word), "{word} for {personas:?}: {sent}");
        }
    }
}

#[test]
fn the_map_of_a_house_is_named_for_whoever_sees_what_the_host_put_on_it() {
    let floor = |id, name: &str| MapFloor {
        id,
        name: name.to_owned().into(),
        picture: None,
    };
    let floors = [floor(Uuid::nil(), "Below"), floor(id(801), "Above")];
    let sent = |place: &str, change: &dyn Fn(&mut StoryMap)| {
        let mut question = question();
        question.maps.clear();
        let mut plan = StoryMap::new(id(800), "The Plan".to_owned().into());
        plan.inside = Some(on(INN));
        plan.shapes = vec![ground(802, "", Uuid::nil(), Some(on(DEN)))];
        change(&mut plan);
        question.maps.push(plan);
        question.say(place, &[TOM], "One.");
        text(&question.hosted().to_players(&[TOM]))
    };
    let hidden = [
        sent("The Inn, taproom", &|_| ()),
        sent("The Inn, taproom", &|plan| plan.floors = floors.to_vec()),
    ];
    for sent in &hidden {
        let names = ["The Plan", "Below", "Above"];
        assert!(names.iter().all(|name| !sent.contains(name)), "{sent}");
    }
    // Something that belongs to no place, for whoever was in the house.
    let seen = sent("The Inn", &|plan| plan.shapes[0].belongs = None);
    assert!(seen.contains("The Plan"), "{seen}");
    // A room that the host put there.
    let put = sent("The Inn, taproom", &|plan| {
        plan.floors = floors.to_vec();
        plan.spots = vec![spot(
            loose(&format!("taproom, {}", id(INN))),
            1_000,
            Uuid::nil(),
        )];
    });
    assert!(put.contains("The Plan") && put.contains("Below"), "{put}");
    assert!(!put.contains("Above"), "{put}");
}

#[test]
fn a_drawn_room_goes_along_once_the_story_was_there() {
    let mut host = question();
    host.maps.clear();
    host.pieces.clear();
    host.say("The Lantern Inn, taproom", &[TOM, MARA], "One.");
    let plain = super::rooms::with_a_drawn_house(host.clone(), &["QUILL cellar"]);
    let host = super::rooms::with_a_drawn_house(host, &["QUILL cellar", "Kitchen", "Blue room"]);
    let given = |question: &MapQuestion| {
        let question = question.clone().hosted();
        let sent = MapSent {
            players: vec![TOM],
            ..everything(&question, &[TOM])
        };
        (question.shared(&sent, SHARED), question.whereabouts(&sent))
    };
    let guessed = |question: &MapQuestion, stamp: &str| {
        let mut question = question.clone();
        let tom = question.say(stamp, &[TOM], "I go to the kitchen.");
        tom.from = Speaker::Persona(TOM);
        question
    };
    // Some names stand for a place by themselves, and it is the same with those.
    let mut with_a_map = host.clone();
    with_a_map.maps.push(StoryMap {
        inside: Some(loose("blue room")),
        shapes: vec![ground(830, "", Uuid::nil(), None)],
        ..StoryMap::new(id(801), "QUILL nook".to_owned().into())
    });
    for stamp in [
        "Blue room, The Lantern Inn",
        "Blue room, The Grey House",
        "Blue room",
    ] {
        let (maps, told) = given(&guessed(&with_a_map, stamp));
        let without = given(&guessed(&plain, stamp));
        assert!(
            told == without.1 && text(&maps) == text(&without.0),
            "{stamp}"
        );
        let mut question = guessed(&with_a_map, stamp);
        question.say("", &[TOM], "Blue everywhere.");
        let house = given(&question).0.maps;
        let mut shapes = house.iter().flat_map(|map| &map.shapes);
        assert!(
            shapes.any(|one| one.belongs == Some(loose("blue room"))),
            "{stamp}"
        );
    }

    let kitchen = loose("kitchen, lantern inn");
    for stamp in ["The Lantern Inn, kitchen", "Kitchen"] {
        let guess = guessed(&host, stamp);
        let (maps, told) = given(&guess);
        let house = maps.maps.iter().find(|map| map.id == new(id(800)));
        let house = house.unwrap();
        assert!(house.spots.len() == 1 && house.shapes.len() == 1 && house.things.is_empty());
        assert!(!text(&maps).contains("kitchen"));
        let without = given(&guessed(&plain, stamp));
        assert!(told == without.1 && text(&maps) == text(&without.0));

        // Then the narrator writes there.
        for next in ["", stamp] {
            let mut question = guess.clone();
            question.say(next, &[TOM], "Steam everywhere.");
            let (maps, _) = given(&question);
            let house = maps.maps.iter().find(|map| map.id == new(id(800)));
            let house = house.unwrap();
            let spots: Vec<&MapPlace> = house.spots.iter().map(|spot| &spot.place).collect();
            assert_eq!(spots, [&loose("taproom, lantern inn"), &kitchen]);
            let belongs = Some(kitchen.clone());
            assert!(house.shapes.len() == 2 && house.shapes[1].belongs == belongs);
            assert!(house.things.len() == 1 && house.things[0].belongs == belongs);
            assert!(!text(&maps).to_lowercase().contains("quill"));

            // Their own browser shows it once, with what stands in it.
            let view = question.hosted().of_player(TOM, &[TOM]).view();
            let grounds = view.atlas.maps.iter();
            let on = grounds
                .flat_map(|ground| &ground.spots)
                .map(|spot| &spot.place);
            let on: Vec<&MapPlace> = on.filter(|one| **one == kitchen).collect();
            assert_eq!(on.len(), 1);
            let (ground, _) = view.atlas.stands(&kitchen).unwrap();
            assert_eq!(ground.things.len(), 1);
            let tom = view.people.iter().find(|one| one.id == new(TOM)).unwrap();
            assert_eq!(tom.room.as_ref(), Some(&kitchen));
        }
    }
}

#[test]
fn a_drawn_place_outdoors_goes_along_once_the_story_was_there() {
    let given = |has_cove: bool, after: Option<&str>| {
        let mut host = question();
        host.pieces.clear();
        host.say("Harbour", &[TOM, MARA], "One.");
        if has_cove {
            let cove = loose("hidden cove");
            let map = &mut host.maps[0];
            map.thought_of.push(cove.clone());
            map.spots.push(MapSpot {
                place: cove.clone(),
                at: MapPoint(3000, 3000),
                floor: Uuid::nil(),
            });
            map.shapes.push(ground(870, "", Uuid::nil(), Some(cove)));
        }
        let tom = host.say("Hidden cove", &[TOM, MARA], "I go to the cove.");
        tom.from = Speaker::Persona(TOM);
        if let Some(stamp) = after {
            host.say(stamp, &[TOM, MARA], "Waves.");
        }
        let host = host.hosted();
        let sent = MapSent {
            players: vec![TOM],
            ..everything(&host, &[TOM])
        };
        let maps = host.shared(&sent, SHARED);
        (text(&maps), host.whereabouts(&sent), maps.maps)
    };
    for after in [None, Some("Harbour")] {
        let (with, without) = (given(true, after), given(false, after));
        assert!(with.0 == without.0 && with.1 == without.1, "{after:?}");
    }
    // Once the story was there, it goes along.
    let (_, _, maps) = given(true, Some("Hidden cove"));
    let mut shapes = maps.iter().flat_map(|map| &map.shapes);
    assert!(shapes.any(|one| one.belongs == Some(loose("hidden cove"))));
}

#[test]
fn whoever_was_there_too_hears_nothing_of_another_room_of_that_name() {
    for room in ["Taproom", "Galley", "Kitchen"] {
        let told = |secret: &str| {
            let mut question = question();
            question.maps.clear();
            question.pieces.clear();
            question.settings.everyone = true;
            question.say(secret, &[MARA], "One.");
            question.say(&format!("The Lantern Inn, {room}"), &[TOM, MARA], "Two.");
            question.say(room, &[TOM, MARA], "Three.");
            let question = question.hosted();
            question.whereabouts(&everything(&question, &[TOM]))
        };
        let without = told("");
        assert!(told(room) == without, "{room}");
        assert!(without.iter().all(|one| one.at.is_some()), "{room}");
    }
}

#[test]
fn a_room_outside_of_its_house_goes_along_once_the_story_was_there() {
    let shared = |is_put: bool, was_there: bool| {
        let mut question = question();
        question.maps.clear();
        question.pieces.clear();
        question.say("The Lantern Inn, taproom", &[TOM, MARA], "Rain.");
        let mut map = StoryMap::new(first_map(question.story), String::new().into());
        let spot = |name: &str, x: u16| MapSpot {
            place: loose(name),
            at: MapPoint(x, 2_000),
            floor: Uuid::nil(),
        };
        map.spots.push(spot("lantern inn", 1_000));
        if is_put {
            map.spots.push(spot("kitchen, lantern inn", 3_000));
        }
        question.maps.push(map);
        let message = question.say("The Lantern Inn, kitchen", &[TOM, MARA], "Wind.");
        if !was_there {
            message.from = Speaker::Persona(TOM);
        }
        let question = question.hosted();
        let sent = MapSent {
            players: vec![TOM],
            ..everything(&question, &[TOM])
        };
        text(&question.shared(&sent, SHARED))
    };
    assert_eq!(shared(true, false), shared(false, false));
    assert_ne!(shared(true, true), shared(false, true));
}

#[test]
fn making_room_does_not_tell_of_a_small_building_that_is_hidden() {
    use inn_protocol::MapGround;
    let mut question = question();
    question.maps.clear();
    question.say("Harbour", &[TOM, MARA], "Rain.");
    let first = first_map(question.story);
    let den = MapPlace::Piece(id(DEN));
    let mut map = StoryMap::new(first, String::new().into());
    map.spots.push(MapSpot {
        place: den.clone(),
        at: MapPoint(3_000, 3_000),
        floor: Uuid::nil(),
    });
    let mut hut = ground(870, "", Uuid::nil(), Some(den));
    hut.ground = Some(MapGround::Building);
    let corners = [
        (2_920, 2_920),
        (3_080, 2_920),
        (3_080, 3_080),
        (2_920, 3_080),
    ];
    hut.points = corners.map(|(x, y)| MapPoint(x, y)).to_vec();
    map.shapes.push(hut);
    question.maps.push(map);
    for _ in 0..40 {
        let MapView { known, ways, .. } = question.view();
        let seen = draw_to_change(
            question.story,
            question.settings.seed,
            &question.maps,
            &known,
            &ways,
        );
        assert!(seen.maps[0].shapes.is_empty());
        let steps = [MapStep::MakeRoom];
        let changed = change(
            question.story,
            &question.settings,
            &question.maps,
            &seen,
            first,
            &steps,
        );
        assert_eq!(changed.refused, []);
        // Once nothing gets smaller any more, no map has changed.
        if let [map] = &changed.maps[..] {
            assert!(map.check().is_ok());
            question.maps = changed.maps;
        }
    }
}

#[test]
fn making_room_leaves_a_hidden_floor_with_its_picture() {
    use inn_protocol::MapFloor;
    let mut question = question();
    question.maps.clear();
    question.say("Harbour", &[TOM, MARA], "Rain.");
    let first = first_map(question.story);
    let den = MapPlace::Piece(id(DEN));
    let floor = |id: Uuid, picture: Option<Uuid>| MapFloor {
        id,
        name: String::new().into(),
        picture,
    };
    let mut map = StoryMap::new(first, String::new().into());
    let cellar = id(880);
    map.floors = vec![floor(Uuid::nil(), None), floor(cellar, Some(id(881)))];
    let at = MapPoint(3_000, 3_000);
    map.spots.push(MapSpot {
        place: MapPlace::Piece(id(HARBOUR)),
        at,
        floor: Uuid::nil(),
    });
    map.spots.push(MapSpot {
        place: den.clone(),
        at,
        floor: cellar,
    });
    question.maps.push(map);
    let room = |question: &MapQuestion| {
        let MapView { known, ways, .. } = question.view();
        let seed = question.settings.seed;
        let seen = draw_to_change(question.story, seed, &question.maps, &known, &ways);
        assert_eq!(seen.maps[0].floors.len(), 1);
        let steps = [MapStep::MakeRoom];
        let (settings, maps) = (&question.settings, &question.maps);
        change(question.story, settings, maps, &seen, first, &steps)
    };
    let changed = room(&question);
    assert_eq!(changed.refused, []);
    let spot = |place: &MapPlace| {
        let mut spots = changed.maps[0].spots.iter();
        spots.find(|spot| spot.place == *place).unwrap().at
    };
    assert_eq!(spot(&den), at);
    assert_eq!(spot(&MapPlace::Piece(id(HARBOUR))), MapPoint(2_762, 2_762));
    // Where the picture shows, there is no way to make room.
    question.maps[0].floors[0].picture = Some(id(882));
    let refused = room(&question).refused;
    assert_eq!(refused, [(0, MapRefusal::Impossible)]);
}
