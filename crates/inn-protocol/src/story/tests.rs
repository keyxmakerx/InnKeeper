use serde::de::DeserializeOwned;
use serde_json::json;

use super::*;

fn text(value: &str) -> Private<String> {
    value.to_string().into()
}

fn read<T: DeserializeOwned>(value: Value) -> Result<T, serde_json::Error> {
    serde_json::from_value(value)
}

fn id(number: u128) -> Uuid {
    Uuid::from_u128(number)
}

fn stamp(value: &str) -> Option<Stamp> {
    Some(Stamp {
        time: text(value),
        place: text(value),
    })
}

fn one_trait() -> Trait {
    Trait {
        name: text("Dry MARKER"),
        text: text("Jokes when things go wrong. MARKER"),
    }
}

fn piece() -> Piece {
    Piece {
        id: id(1),
        kind: KindRef::BuiltIn(BuiltInKind::Person),
        name: text("Wren MARKER"),
        summary: text("Ferry pilot MARKER"),
        picture: None,
        accent: Some(Accent::Gold),
        tags: vec![text("MARKER")],
        creator: text("MARKER"),
        age: Some(34),
        nicknames: vec![text("Birdie MARKER")],
        sections: vec![Section {
            id: id(2),
            title: text("Secret MARKER"),
            text: text("Afraid of deep water. MARKER"),
            reader: Reader::Character,
            locked: true,
            place: Some(PromptPlace::AmongMessages { below: 4 }),
            shows: None,
            traits: vec![one_trait()],
        }],
        importance: Importance::Important,
        usage: Usage {
            words: Triggers {
                any: vec![text("MARKER")],
                ..Triggers::default()
            },
            ..Usage::default()
        },
        place: PromptPlace::Auto,
        links: vec![id(9)],
        ties: vec![Tie {
            id: id(10),
            to: Some(id(9)),
            name: text("Tobias MARKER"),
            what: text("brother MARKER"),
            line: text("Rows out for her in any weather. MARKER"),
            reader: Reader::Character,
        }],
        spoiler: false,
        voice: Some(Voice {
            examples: text("MARKER"),
            openings: vec![Opening {
                id: id(3),
                title: text("MARKER"),
                text: text("Ahoy. MARKER"),
                group: false,
                stamp: stamp("MARKER"),
            }],
            ..Voice::default()
        }),
        plan: Some(Plan {
            starts: vec![
                Start::Reached {
                    point: text("MARKER"),
                    watched: true,
                },
                Start::AfterEvent {
                    event: id(7),
                    outcome: None,
                },
            ],
            outcomes: vec![Outcome {
                id: id(4),
                point: text("MARKER"),
                fact: text("MARKER"),
                watched: true,
                unnoticed: false,
            }],
            ..Plan::default()
        }),
        kept: Map::from_iter([("note".to_string(), json!("MARKER"))]).into(),
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
        left_empty: Vec::new(),
        made: None,
        limits: vec![PlayerLimit {
            id: id(5),
            text: text("No spiders. MARKER"),
            firmness: Firmness::Never,
        }],
        wishes: vec![Wish {
            id: id(6),
            text: text("Would like to be asked to dance. MARKER"),
            on: true,
            covered: true,
            hints: vec![WishHint {
                id: id(8),
                text: text("There is music from somewhere near. MARKER"),
            }],
        }],
    }
}

fn scene() -> Scene {
    Scene {
        id: id(20),
        name: text("MARKER"),
        summary: text("MARKER"),
        picture: None,
        tags: Vec::new(),
        creator: text("MARKER"),
        sections: Vec::new(),
        cast: vec![CastMember {
            piece: id(1),
            importance: Some(Importance::Critical),
            group: Some(id(21)),
        }],
        groups: vec![CastGroup {
            id: id(21),
            name: text("MARKER"),
        }],
        books: vec![id(30)],
        narrator: Narrator {
            style: NarratorStyle::BesideCast {
                speaks: NarratorTurn::WhenNeeded,
            },
            instructions: text("MARKER"),
        },
        turns: Turns::default(),
        openings: vec![SceneOpening {
            id: id(22),
            title: text("MARKER"),
            text: text("MARKER"),
            speaker: None,
            stage: vec![id(1)],
            stamp: stamp("MARKER"),
        }],
        page: Page {
            accent: Accent::Teal,
            blocks: vec![
                Block::Heading {
                    text: text("MARKER"),
                    accent: None,
                },
                Block::Divider,
                Block::Picture {
                    picture: id(23),
                    description: text("MARKER"),
                },
            ],
        },
        level: Some(LibraryLevel::Nsfw),
        note: Some(AuthorNote {
            text: text("MARKER"),
            below: 4,
        }),
        drafted_from_private: false,
        drafted_from_outside: false,
        shipped: false,
        made: None,
    }
}

fn public_piece(number: u16) -> PublicPiece {
    PublicPiece {
        number,
        kind: PublicKindRef::BuiltIn(BuiltInKind::Person),
        name: text("Wren"),
        summary: text("Ferry pilot"),
        picture: None,
        accent: None,
        tags: Vec::new(),
        age: Some(34),
        nicknames: vec![text("Birdie")],
        sections: vec![PublicSection {
            title: text("Looks"),
            text: text("Wind-burned."),
            reader: PublicReader::Everyone,
            place: None,
            shows: Some(Shows::Hint),
            traits: vec![one_trait()],
        }],
        importance: Importance::Standard,
        usage: Usage::default(),
        place: PromptPlace::Auto,
        links: Vec::new(),
        ties: Vec::new(),
        spoiler: false,
        voice: Some(PublicVoice {
            called: text(""),
            openings: Vec::new(),
            examples: text(""),
            talkativeness: 50,
            wordiness: Wordiness::FewWords,
            playable: true,
        }),
        plan: None,
    }
}

fn event(number: u16, starts: Vec<Start<u16>>) -> PublicPiece {
    PublicPiece {
        kind: PublicKindRef::BuiltIn(BuiltInKind::Event),
        age: None,
        voice: None,
        plan: Some(Plan {
            starts,
            outcomes: vec![Outcome {
                id: 1,
                point: text("The storm passes."),
                fact: text(""),
                watched: true,
                unnoticed: false,
            }],
            ..Plan::default()
        }),
        ..public_piece(number)
    }
}

fn public_scene() -> PublicStory {
    PublicStory {
        body: PublicBody::Scene(Box::new(PublicScene {
            name: text("The last ferry"),
            summary: text("A storm, a crossing."),
            picture: Some(0),
            tags: vec![text("cosy")],
            sections: Vec::new(),
            cast: vec![PublicCastMember {
                piece: public_piece(1),
                importance: None,
                group: Some(1),
            }],
            groups: vec![PublicCastGroup {
                number: 1,
                name: text("Crew"),
            }],
            narrator: Narrator::default(),
            turns: Turns::default(),
            openings: vec![PublicSceneOpening {
                title: text("At the quay"),
                text: text("Rain."),
                speaker: Some(1),
                stage: vec![1],
                stamp: stamp("Dusk"),
            }],
            page: Page {
                accent: Accent::Blue,
                blocks: vec![Block::Picture {
                    picture: 1,
                    description: text("A map"),
                }],
            },
            map: None,
        })),
        kinds: vec![PublicKind {
            number: 1,
            name: text("Weather"),
            accent: Accent::Teal,
            icon: Icon::Moon,
            people: false,
        }],
        books: vec![PublicBook {
            name: text("The strait"),
            summary: text(""),
            picture: None,
            tags: Vec::new(),
            look_back: Some(4),
            owner: Some(1),
            pieces: vec![
                PublicPiece {
                    links: vec![1],
                    ..event(2, vec![Start::Chance { percent: 10 }])
                },
                PublicPiece {
                    kind: PublicKindRef::Own(1),
                    ..event(
                        3,
                        vec![Start::AfterEvent {
                            event: 2,
                            outcome: Some(1),
                        }],
                    )
                },
            ],
        }],
    }
}

fn scene_of(story: &mut PublicStory) -> &mut PublicScene {
    match &mut story.body {
        PublicBody::Scene(scene) => scene,
        _ => unreachable!("the example is a scene"),
    }
}

/// Every object inside a value, by its JSON pointer.
fn objects(value: &Value, at: String, found: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            found.push(at.clone());
            for (name, inner) in map {
                objects(inner, format!("{at}/{name}"), found);
            }
        }
        Value::Array(items) => {
            for (index, inner) in items.iter().enumerate() {
                objects(inner, format!("{at}/{index}"), found);
            }
        }
        _ => {}
    }
}

/// Every text inside a value, by its JSON pointer.
fn texts(value: &Value, at: String, found: &mut Vec<String>) {
    match value {
        Value::Object(map) => map
            .iter()
            .for_each(|(name, inner)| texts(inner, format!("{at}/{name}"), found)),
        Value::Array(items) => items
            .iter()
            .enumerate()
            .for_each(|(index, inner)| texts(inner, format!("{at}/{index}"), found)),
        Value::String(_) => found.push(at),
        _ => {}
    }
}

#[test]
fn debug_output_holds_nothing_private() {
    let kind = Kind {
        id: id(5),
        name: text("MARKER"),
        accent: Accent::Red,
        icon: Icon::Star,
        people: false,
        starts_with: KindStart {
            sections: vec![SectionStart {
                title: text("MARKER"),
                reader: Reader::Everyone,
                shows: None,
            }],
            ..KindStart::default()
        },
    };
    let book = Book {
        id: id(30),
        name: text("MARKER"),
        summary: text("MARKER"),
        picture: None,
        tags: vec![text("MARKER")],
        creator: text("MARKER"),
        look_back: None,
        kept: Map::from_iter([("note".to_string(), json!("MARKER"))]).into(),
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
    };
    let printed = format!("{:?} {:?} {kind:?} {book:?}", piece(), scene());
    assert!(!printed.contains("MARKER"));
    let printed = format!("{:?}", public_scene());
    for word in ["Wren", "ferry", "Rain", "storm", "Weather", "strait"] {
        assert!(!printed.contains(word), "{word}");
    }
}

#[test]
fn everything_survives_saving() {
    let value = serde_json::to_value(piece()).unwrap();
    assert_eq!(read::<Piece>(value).unwrap(), piece());
    let value = serde_json::to_value(scene()).unwrap();
    assert_eq!(read::<Scene>(value).unwrap(), scene());
    let value = serde_json::to_value(public_scene()).unwrap();
    assert_eq!(read::<PublicStory>(value).unwrap(), public_scene());
}

#[test]
fn a_short_piece_gets_sensible_defaults() {
    let piece: Piece = read(json!({
        "id": id(1), "kind": { "built_in": "place" }, "name": "The quay",
    }))
    .unwrap();
    assert_eq!(piece.importance, Importance::Standard);
    assert!(piece.usage.enabled && !piece.usage.when_it_fits);
    assert_eq!(piece.usage.chance, 100);
    piece.check().unwrap();
}

#[test]
fn a_section_must_say_who_may_read_it() {
    let section = json!({ "id": id(1), "title": "Secret", "text": "Afraid of water." });
    assert!(read::<Section>(section).is_err());
}

/// Fails if any type in a published item stops refusing unknown fields.
#[test]
fn unknown_fields_are_refused_at_every_level() {
    let whole = serde_json::to_value(public_scene()).unwrap();
    let mut places = Vec::new();
    objects(&whole, String::new(), &mut places);
    assert!(places.len() > 20);
    for place in places {
        let mut changed = whole.clone();
        let object = changed.pointer_mut(&place).unwrap().as_object_mut();
        object.unwrap().insert("model".into(), json!("mine"));
        assert!(read::<PublicStory>(changed).is_err(), "{place}");
    }
}

#[test]
fn a_private_record_cannot_pass_as_a_public_one() {
    assert!(read::<PublicPiece>(serde_json::to_value(piece()).unwrap()).is_err());
    let hidden = json!({ "title": "", "text": "", "reader": "nobody", "place": null });
    assert!(read::<PublicSection>(hidden).is_err());
}

#[test]
fn limits_are_checked() {
    piece().check().unwrap();
    scene().check().unwrap();

    let mut long = piece();
    // Counted in characters, not bytes.
    long.name = text(&"é".repeat(200));
    long.check().unwrap();
    long.name = text(&"é".repeat(201));
    let part = StoryPart::Name;
    assert_eq!(long.check(), Err(StoryProblem::TooLong { part, most: 200 }));
    long.name = text("  ");
    assert_eq!(long.check(), Err(StoryProblem::NoName));

    let mut many = piece();
    many.links = vec![id(1); 201];
    let part = StoryPart::Links;
    assert_eq!(many.check(), Err(StoryProblem::TooMany { part, most: 200 }));

    let mut many = piece();
    let tie = many.ties[0].clone();
    many.ties = (0..41)
        .map(|n| Tie {
            id: id(100 + n),
            ..tie.clone()
        })
        .collect();
    let part = StoryPart::Ties;
    assert_eq!(many.check(), Err(StoryProblem::TooMany { part, most: 40 }));
    many.ties = vec![tie.clone(), tie.clone()];
    assert_eq!(many.check(), Err(StoryProblem::Repeated { part }));
    many.ties = vec![Tie {
        line: text("One line.\nAnd another."),
        ..tie.clone()
    }];
    assert_eq!(many.check(), Err(StoryProblem::NotOneLine { part }));
    many.ties = vec![Tie {
        what: text(&"a".repeat(61)),
        ..tie
    }];
    assert_eq!(many.check(), Err(StoryProblem::TooLong { part, most: 60 }));

    let mut twice = piece();
    twice.sections.push(twice.sections[0].clone());
    let part = StoryPart::Sections;
    assert_eq!(twice.check(), Err(StoryProblem::Repeated { part }));

    let mut chance = piece();
    chance.usage.chance = 101;
    assert!(matches!(
        chance.check(),
        Err(StoryProblem::OutOfRange { .. })
    ));
}

fn sometime(piece: &mut Piece, since: u32, from: u32, until: u32) {
    let start = Start::Sometime { since, from, until };
    piece.plan.as_mut().unwrap().starts.push(start);
}

fn starts_at(piece: &mut Piece, day: Option<u16>, time: Option<TimeOfDay>) {
    let start = Start::AtTime { day, time };
    piece.plan.as_mut().unwrap().starts.push(start);
}

#[test]
fn numbers_that_can_cost_money_have_limits() {
    type Change<T> = fn(&mut T);
    let pieces: [Change<Piece>; 15] = [
        |p| p.usage.words.look_back = Some(1_001),
        |p| p.place = PromptPlace::AmongMessages { below: 100_001 },
        |p| p.sections[0].place = Some(PromptPlace::AmongMessages { below: 100_001 }),
        |p| p.plan.as_mut().unwrap().lasts = Some(100_001),
        |p| p.plan.as_mut().unwrap().lasts = Some(0),
        |p| p.plan.as_mut().unwrap().again = Again::AfterPause { messages: 100_001 },
        |p| {
            let start = Start::AfterMessages { messages: 100_001 };
            p.plan.as_mut().unwrap().starts.push(start);
        },
        |p| sometime(p, 100_001, 1, 1),
        |p| sometime(p, 0, 0, 1),
        |p| sometime(p, 0, 2, 1),
        |p| sometime(p, 0, 1, 100_001),
        |p| starts_at(p, None, None),
        |p| starts_at(p, Some(0), None),
        |p| starts_at(p, Some(10_000), None),
        |p| {
            let time = TimeOfDay::Clock {
                hour: 24,
                minute: 0,
            };
            starts_at(p, Some(1), Some(time));
        },
    ];
    for (at, change) in pieces.into_iter().enumerate() {
        let mut changed = piece();
        change(&mut changed);
        let problem = changed.check();
        assert!(
            matches!(problem, Err(StoryProblem::OutOfRange { .. })),
            "{at}"
        );
    }

    let part = StoryPart::Turns;
    for order in [TurnOrder::Natural, TurnOrder::List, TurnOrder::Pooled] {
        for (most, accepted) in [(0, false), (1, true), (10, true), (11, false)] {
            let turns = Turns {
                order,
                most,
                repeat: true,
            };
            let expected = accepted
                .then_some(())
                .ok_or(StoryProblem::OutOfRange { part });
            let mut private = scene();
            private.turns = turns;
            assert_eq!(private.check(), expected);
            let mut public = public_scene();
            scene_of(&mut public).turns = turns;
            assert_eq!(public.check(true, 2), expected);
        }
    }

    let mut public = public_scene();
    public.books[0].look_back = Some(1_001);
    assert!(public.check(true, 2).is_err());
    let mut public = public_scene();
    let below = PromptPlace::AmongMessages { below: 100_001 };
    public.books[0].pieces[0].sections[0].place = Some(below);
    assert!(public.check(true, 2).is_err());
}

#[test]
fn a_time_and_place_are_one_short_line_each() {
    let part = StoryPart::Stamp;
    let of = |time: &str, place: &str| {
        Some(Stamp {
            time: text(time),
            place: text(place),
        })
    };
    let too_long = |most| Err(StoryProblem::TooLong { part, most });
    let not_one_line = Err(StoryProblem::NotOneLine { part });
    // Somebody can go to any place that has a name.
    for (stamp, result) in [
        (of(&"a".repeat(60), &"\u{3042}".repeat(200)), Ok(())),
        (of("a\nb", ""), not_one_line),
        (of("", "a\nb"), not_one_line),
        (of(&"a".repeat(61), ""), too_long(60)),
        (of("", &"a".repeat(201)), too_long(200)),
    ] {
        let mut private = piece();
        private.voice.as_mut().unwrap().openings[0].stamp = stamp.clone();
        assert_eq!(private.check(), result);
        let mut private = scene();
        private.openings[0].stamp = stamp.clone();
        assert_eq!(private.check(), result);
        let mut public = public_scene();
        scene_of(&mut public).openings[0].stamp = stamp;
        assert_eq!(public.check(true, 2), result);
    }
}

#[test]
fn nothing_is_published_that_the_item_does_not_show() {
    let part = StoryPart::Pictures;
    let unused = Err(StoryProblem::Unused { part });
    assert_eq!(public_scene().check(true, 3), unused);

    let mut story = public_scene();
    story.kinds.push(PublicKind {
        number: 2,
        ..story.kinds[0].clone()
    });
    let part = StoryPart::Kinds;
    assert_eq!(story.check(true, 2), Err(StoryProblem::Unused { part }));

    let mut story = public_scene();
    let scene = scene_of(&mut story);
    scene.groups.push(PublicCastGroup {
        number: 2,
        ..scene.groups[0].clone()
    });
    let part = StoryPart::Groups;
    assert_eq!(story.check(true, 2), Err(StoryProblem::Unused { part }));
}

#[test]
fn a_name_must_be_visible() {
    for name in ["", " ", "\u{2800}", "\u{200d}"] {
        let mut story = public_scene();
        scene_of(&mut story).name = text(name);
        assert_eq!(story.check(true, 2), Err(StoryProblem::NoName));
    }
}

#[test]
fn the_whole_piece_has_a_limit_too() {
    let most = STORY_LIMITS.record_bytes;
    let mut large = piece();
    large.sections = (0..7)
        .map(|number| Section {
            id: id(number),
            text: text(&"a".repeat(STORY_LIMITS.text as usize)),
            ..piece().sections[0].clone()
        })
        .collect();
    assert_eq!(large.check(), Err(StoryProblem::TooBig { most }));

    let mut kept = piece();
    let rest = json!("a".repeat(most as usize));
    kept.kept = Map::from_iter([("rest".to_string(), rest)]).into();
    assert_eq!(kept.check(), Err(StoryProblem::TooBig { most }));
}

#[test]
fn a_published_scene_is_complete_in_itself() {
    let story = public_scene();
    story.check(true, 2).unwrap();
    assert_eq!(
        story.pieces().map(|p| p.number).collect::<Vec<_>>(),
        [1, 2, 3]
    );
    // The page uses the second picture.
    assert!(story.check(true, 1).is_err());

    type Change = fn(&mut PublicStory);
    let broken: [(&str, Change); 11] = [
        ("owner of a book", |s| s.books[0].owner = Some(2)),
        ("link", |s| s.books[0].pieces[0].links = vec![9]),
        ("tie", |s| {
            s.books[0].pieces[0].ties = vec![PublicTie {
                to: Some(9),
                name: text("Tobias"),
                what: text("brother"),
                line: text(""),
                reader: PublicReader::Everyone,
            }];
        }),
        ("same number", |s| s.books[0].pieces[0].number = 1),
        ("kind", |s| s.kinds.clear()),
        ("group", |s| scene_of(s).groups.clear()),
        ("speaker", |s| scene_of(s).openings[0].speaker = Some(2)),
        ("stage", |s| scene_of(s).openings[0].stage = vec![1, 3]),
        ("silent cast", |s| scene_of(s).cast[0].piece.voice = None),
        ("event", |s| {
            let after = Start::AfterEvent {
                event: 1,
                outcome: None,
            };
            s.books[0].pieces[1] = event(3, vec![after]);
        }),
        ("outcome", |s| {
            let after = Start::AfterEvent {
                event: 2,
                outcome: Some(8),
            };
            s.books[0].pieces[1] = event(3, vec![after]);
        }),
    ];
    for (what, change) in broken {
        let mut story = public_scene();
        change(&mut story);
        assert!(story.check(true, 2).is_err(), "{what}");
    }
}

#[test]
fn an_explicit_item_holds_adults_only() {
    for (age, problem) in [
        (None, StoryProblem::AgeNeeded),
        (Some(17), StoryProblem::Underage),
    ] {
        let mut story = public_scene();
        scene_of(&mut story).cast[0].piece.age = age;
        story.check(false, 2).unwrap();
        assert_eq!(story.check(true, 2), Err(problem));

        // So do people of a kind the user made.
        let mut story = public_scene();
        story.kinds[0].people = true;
        story.books[0].pieces[1].age = age;
        assert_eq!(story.check(true, 2), Err(problem));

        // A bystander in a lorebook counts too.
        let mut story = public_scene();
        story.books[0].pieces.push(PublicPiece {
            age,
            voice: None,
            ..public_piece(4)
        });
        assert_eq!(story.check(true, 2), Err(problem));
    }
}

#[test]
fn a_stated_age_under_18_counts_whatever_the_kind() {
    let mut story = public_scene();
    story.check(true, 2).unwrap();
    story.books[0].pieces[1].age = Some(17);
    assert_eq!(story.check(true, 2), Err(StoryProblem::Underage));
}

#[test]
fn a_kind_must_say_whether_it_means_people() {
    let kind = json!({ "id": id(1), "name": "Townsfolk", "accent": "red", "icon": "dot" });
    assert!(read::<Kind>(kind).is_err());
}

/// Fails if a text is added that the check does not look at.
#[test]
fn hidden_characters_are_refused_in_every_published_text() {
    let mut story = public_scene();
    scene_of(&mut story).page.blocks.extend([
        Block::Heading {
            text: text("The strait"),
            accent: None,
        },
        Block::Text {
            text: text("Cold and wide."),
            accent: None,
        },
    ]);
    let starts = &mut story.books[0].pieces[0].plan.as_mut().unwrap().starts;
    starts.push(Start::Reached {
        point: text("Clouds gather."),
        watched: true,
    });
    starts.push(Start::Words(Triggers {
        any: vec![text("thunder")],
        also: vec![text("sea")],
        ..Triggers::default()
    }));
    let voice = scene_of(&mut story).cast[0].piece.voice.as_mut().unwrap();
    voice.openings.push(PublicOpening {
        title: text("Dawn"),
        text: text("Ahoy."),
        group: false,
        stamp: stamp("Dawn"),
    });
    story.check(true, 2).unwrap();
    let whole = serde_json::to_value(&story).unwrap();
    let mut places = Vec::new();
    texts(&whole, String::new(), &mut places);

    let mut checked = 0;
    for place in places {
        let mut changed = whole.clone();
        let value = changed.pointer_mut(&place).unwrap();
        *value = format!("{}\u{200b}", value.as_str().unwrap()).into();
        // Words from a fixed set, such as an accent, are refused when read.
        let Ok(changed) = read::<PublicStory>(changed) else {
            continue;
        };
        checked += 1;
        assert!(
            matches!(changed.check(true, 2), Err(StoryProblem::Hidden { .. })),
            "{place}"
        );
    }
    assert!(checked > 30, "{checked}");

    // An imported file may hold them, so a private piece may too.
    let mut private = piece();
    private.name = text("Wren\u{200b}");
    private.check().unwrap();
}

#[test]
fn a_listing_shows_the_items_own_words() {
    let mut story = public_scene();
    let listing = story.listing().unwrap();
    assert_eq!(listing.name, &text("The last ferry"));
    assert_eq!(listing.picture, Some(0));
    story.body = PublicBody::Lorebook;
    assert_eq!(story.listing().unwrap().name, &text("The strait"));
    story.books.clear();
    assert!(story.listing().is_none());
}

#[test]
fn a_lorebook_or_character_needs_its_subject() {
    let empty = |body| PublicStory {
        body,
        kinds: Vec::new(),
        books: Vec::new(),
    };
    assert!(empty(PublicBody::Lorebook).check(false, 0).is_err());
    let mut character = public_piece(1);
    let ok = empty(PublicBody::Character(Box::new(character.clone())));
    ok.check(false, 0).unwrap();
    character.voice = None;
    let lore = empty(PublicBody::Character(Box::new(character)));
    assert!(lore.check(false, 0).is_err());
}

fn shared_message(from: SharedSpeaker) -> SharedMessage {
    SharedMessage {
        from,
        name: text("MARKER"),
        text: text("Is the ferry late? MARKER"),
        present: Some(vec![SharedSpeaker::Person(0), SharedSpeaker::Character(1)]),
        stamp: stamp("Dusk MARKER"),
    }
}

fn share() -> Share {
    Share {
        explicit: true,
        adults_in_messages: true,
        story: public_scene(),
        play: Some(SharedPlay {
            lore_fits: false,
            people: vec![SharedPerson {
                name: text("Robin MARKER"),
                age: Some(29),
                character: None,
            }],
            places: vec![SharedPlace {
                character: 1,
                place: crate::Presence::Stage,
            }],
            messages: vec![
                shared_message(SharedSpeaker::Person(0)),
                shared_message(SharedSpeaker::Gone),
            ],
            note: Some(crate::AuthorNote {
                text: text("Slow. MARKER"),
                below: 3,
            }),
            instructions: text("MARKER"),
            closing: text("MARKER"),
        }),
        pictures: vec![text("TUFSS0VS"), text("TUFSS0VS")],
    }
}

fn with_play(change: impl Fn(&mut SharedPlay)) -> Share {
    let mut share = share();
    change(share.play.as_mut().unwrap());
    share
}

#[test]
fn a_share_says_what_the_sender_stated_and_logs_nothing() {
    let whole = share();
    let statement = whole.check().unwrap();
    assert_eq!(
        (statement.explicit, statement.ages, statement.without_age),
        (true, vec![29, 34], 0)
    );
    assert_eq!(statement.messages, 2);
    let json = serde_json::to_value(&whole).unwrap();
    assert_eq!(read::<Share>(json).unwrap(), whole);
    let logged = format!("{whole:?}");
    assert!(
        !logged.contains("MARKER") && !logged.contains("TUFS"),
        "{logged}"
    );
}

#[test]
fn a_share_refuses_what_it_does_not_know_and_never_guesses() {
    let json = serde_json::to_value(share()).unwrap();
    for place in [
        "",
        "/play",
        "/play/people/0",
        "/play/places/0",
        "/play/messages/0",
    ] {
        let mut more = json.clone();
        more.pointer_mut(place).unwrap()["model"] = json!("MARKER");
        assert!(read::<Share>(more).is_err(), "{place}");
    }
    for (place, field) in [
        ("", "explicit"),
        ("", "adults_in_messages"),
        ("", "play"),
        ("/play", "note"),
        ("/play/messages/0", "present"),
        ("/play/messages/0", "from"),
        ("/play/messages/0", "stamp"),
        ("/play/people/0", "age"),
        ("/play/people/0", "character"),
    ] {
        let mut less = json.clone();
        let object = less.pointer_mut(place).unwrap().as_object_mut().unwrap();
        object.remove(field);
        assert!(read::<Share>(less).is_err(), "{field}");
    }
    // A chat can never pass as a published item.
    assert!(read::<PublicStory>(json).is_err());
}

#[test]
fn an_explicit_share_needs_adults_only() {
    let person = |age| with_play(|play| play.people[0].age = age);
    assert_eq!(person(Some(17)).check(), Err(StoryProblem::Underage));
    assert_eq!(person(None).check(), Err(StoryProblem::AgeNeeded));
    let mut unsure = share();
    unsure.adults_in_messages = false;
    assert_eq!(unsure.check(), Err(StoryProblem::AgeNeeded));
    unsure.explicit = false;
    unsure.play.as_mut().unwrap().people[0].age = None;
    let statement = unsure.check().unwrap();
    assert_eq!((statement.ages, statement.without_age), (vec![34], 1));

    let mut story = share();
    let PublicBody::Scene(scene) = &mut story.story.body else {
        unreachable!()
    };
    scene.cast[0].piece.age = Some(17);
    assert_eq!(story.check(), Err(StoryProblem::Underage));
}

#[test]
fn a_share_that_does_not_hold_together_is_refused() {
    let missing = |part| Err(StoryProblem::Missing { part });
    let of = |change: &dyn Fn(&mut SharedPlay)| with_play(change).check().map(|_| ());
    assert_eq!(
        of(&|play| play.messages[0].from = SharedSpeaker::Person(1)),
        missing(StoryPart::Personas)
    );
    assert_eq!(
        of(&|play| play.messages[0].from = SharedSpeaker::Character(2)),
        missing(StoryPart::Cast)
    );
    assert_eq!(
        of(&|play| play.messages[0].present = Some(vec![SharedSpeaker::Character(2)])),
        missing(StoryPart::Cast)
    );
    assert_eq!(
        of(&|play| play.places[0].character = 2),
        missing(StoryPart::Cast)
    );
    // Something the sender did not see on the screen.
    assert_eq!(
        of(&|play| play.messages.clear()),
        Err(StoryProblem::Unused {
            part: StoryPart::Personas
        })
    );
    assert_eq!(
        of(&|play| play.messages[1].text = text("a\u{200b}b")),
        Err(StoryProblem::Hidden {
            part: StoryPart::Message
        })
    );
    let open = SharedPerson {
        name: text(""),
        age: Some(30),
        character: None,
    };
    assert_eq!(
        of(&|play| play.people = vec![open.clone(), open.clone()]),
        Err(StoryProblem::Repeated {
            part: StoryPart::Personas
        })
    );

    // Only a whole story has messages.
    let mut character = share();
    character.story = PublicStory {
        body: PublicBody::Character(Box::new(public_piece(1))),
        kinds: Vec::new(),
        books: Vec::new(),
    };
    character.pictures.clear();
    assert_eq!(character.check().map(|_| ()), missing(StoryPart::Cast));
    character.play = None;
    assert!(character.check().is_ok());

    let mut large = share();
    large.pictures[0] = "a".repeat(SHARE_LIMITS.picture_bytes as usize).into();
    assert!(matches!(large.check(), Err(StoryProblem::TooBig { .. })));
}

#[test]
fn a_share_holds_nothing_that_no_screen_would_show() {
    use SharedSpeaker::{Character, Gone, Narrator, Person};
    let of = |change: &dyn Fn(&mut SharedPlay)| with_play(change).check().map(|_| ());
    let unused = |part| Err(StoryProblem::Unused { part });
    let played = |name: &str, age| {
        let name = text(name);
        of(&move |play| {
            play.people[0] = SharedPerson {
                name: name.clone(),
                age,
                character: Some(1),
            };
        })
    };
    assert_eq!(played("", None), Ok(()));
    assert_eq!(played("MARKER", None), unused(StoryPart::Personas));
    assert_eq!(played("", Some(9)), unused(StoryPart::Personas));

    assert_eq!(
        of(&|play| play.messages[0].from = Narrator),
        unused(StoryPart::Name)
    );
    assert_eq!(
        of(&|play| play.people[0].name = text("")),
        unused(StoryPart::Name)
    );
    let present = |who: &[SharedSpeaker]| {
        let who = Some(who.to_vec());
        of(&move |play| play.messages[0].present = who.clone())
    };
    assert_eq!(present(&[Person(0), Character(1)]), Ok(()));
    for who in [Gone, Narrator] {
        let part = StoryPart::Cast;
        assert_eq!(present(&[who]), Err(StoryProblem::Missing { part }));
    }
    assert!(matches!(
        present(&[Person(0), Person(0)]),
        Err(StoryProblem::Repeated { .. })
    ));
}

#[test]
fn a_share_leaves_room_for_the_longest_name() {
    let most = STORY_LIMITS.text as usize;
    let with = |count: usize| {
        let marks = USER_MARK.repeat(count);
        with_play(|play| play.messages[0].text = text(&marks)).check()
    };
    let fits = most / STORY_LIMITS.name as usize;
    with(fits).unwrap();
    assert!(matches!(with(fits + 1), Err(StoryProblem::TooLong { .. })));

    // Every message fits, but not all of them together.
    let marks = USER_MARK.repeat(fits);
    let count = SHARE_LIMITS.text_bytes as usize / most + 1;
    let many = with_play(|play| {
        let mut message = play.messages[0].clone();
        message.text = text(&marks);
        play.messages = vec![message; count];
    });
    assert!(matches!(many.check(), Err(StoryProblem::TooBig { .. })));
}

#[test]
fn a_record_from_before_a_field_was_added_still_opens() {
    let mut saved = json!(piece());
    let fields = saved.as_object_mut().unwrap();
    for later in ["drafted_from_private", "drafted_from_outside", "for_story"] {
        fields.remove(later).unwrap();
    }
    let opened: Piece = serde_json::from_value(saved).unwrap();
    assert!(!opened.drafted_from_private && !opened.drafted_from_outside);
    assert!(!opened.for_story && opened.left_empty.is_empty());
}

#[test]
fn a_part_is_left_empty_once_and_nothing_is_stored_without_one() {
    assert!(json!(piece()).get("left_empty").is_none());
    let mut left = piece();
    left.left_empty = vec![
        EmptyPart::Appearance,
        EmptyPart::WayOfTalking,
        EmptyPart::Ties,
        EmptyPart::Home,
    ];
    assert_eq!(left.check(), Ok(()));
    let saved = json!(left);
    assert_eq!(
        saved["left_empty"],
        json!(["appearance", "way_of_talking", "ties", "home"])
    );
    assert_eq!(serde_json::from_value::<Piece>(saved).unwrap(), left);
    left.left_empty.push(EmptyPart::Appearance);
    let part = StoryPart::Sections;
    assert_eq!(left.check(), Err(StoryProblem::Repeated { part }));
}
