use serde_json::{Value, json};

use super::*;
use crate::{
    EventStep, Kept, KeptLine, LedgerChange, LedgerLine, LedgerRuns, MapHome, MapPlace,
    MapSettings, NarratorStyle, NarratorTurn, Reader,
};

fn text(value: &str) -> Private<String> {
    value.to_string().into()
}

fn id(number: u128) -> Uuid {
    Uuid::from_u128(number)
}

fn model() -> Option<ModelRef> {
    Some(ModelRef {
        service: ServiceRef::Own(id(90)),
        model: text("MARKER"),
    })
}

fn voice() -> VoiceSettings {
    VoiceSettings {
        model: model(),
        length: Some(ReplyLength::Short),
        settings: Tuning {
            temperature: Some(0.8),
            stop: Some(vec![text("MARKER")]),
            ..Tuning::default()
        },
    }
}

fn roleplay() -> SavedRoleplay {
    SavedRoleplay {
        id: id(1),
        name: text("The MARKER ferry"),
        summary: text("MARKER"),
        picture: Some(id(2)),
        scene: Some(id(3)),
        sections: vec![Section {
            id: id(4),
            title: text("MARKER"),
            text: text("A flooded valley. MARKER"),
            reader: Reader::Everyone,
            locked: false,
            place: None,
            shows: None,
            traits: Vec::new(),
        }],
        openings: vec![SceneOpening {
            id: id(5),
            title: text("MARKER"),
            text: text("The water is rising. MARKER"),
            speaker: Some(id(10)),
            stage: vec![id(10)],
            stamp: Some(Stamp {
                time: text("MARKER"),
                place: text("MARKER"),
            }),
        }],
        cast: vec![RoleplayMember {
            piece: id(10),
            place: Presence::Stage,
            muted: true,
            group: Some(id(20)),
            voice: voice(),
        }],
        groups: vec![RoleplayGroup {
            id: id(20),
            name: text("MARKER"),
            voice: voice(),
        }],
        books: vec![id(30)],
        adjusted: vec![AdjustedPiece {
            piece: id(10),
            importance: Some(Importance::Critical),
            usage: Some(Usage::default()),
        }],
        personas: vec![
            RoleplayPersona {
                id: id(40),
                kind: PersonaKind::Persona,
            },
            RoleplayPersona {
                id: id(41),
                kind: PersonaKind::Character,
            },
        ],
        playing: id(41),
        elsewhere: vec![Elsewhere {
            id: id(60),
            people: vec![id(40)],
        }],
        lore_fits: false,
        think_first: true,
        level: None,
        taste: None,
        short_lines: None,
        skip_dull: None,
        traits: None,
        moods: None,
        clothes_left: Vec::new(),
        close: Default::default(),
        colours: None,
        may_split: true,
        narrator: Narrator {
            style: NarratorStyle::BesideCast {
                speaks: NarratorTurn::WhenNeeded,
            },
            instructions: text("MARKER"),
        },
        narrator_voice: voice(),
        outside_voice: voice(),
        voice: voice(),
        background_model: model(),
        readers: vec![ServiceRef::Global(id(90))],
        turns: Turns::default(),
        talk: Talk::default(),
        director: SceneDirector {
            model: model(),
            nudges: false,
            marks: false,
        },
        nudges: vec![text("MARKER")],
        wishes: WishUse {
            on: false,
            dropped: vec![id(95)],
        },
        ledger: LedgerSettings {
            seen: Some(id(1)),
            starts: vec![LedgerChange {
                whose: Uuid::nil(),
                line: LedgerLine::Doing,
                now: Some("MARKER".into()),
                secret: false,
                by_hand: true,
            }],
            runs: LedgerRuns::OnRequest,
            kept: vec![KeptLine {
                whose: id(10),
                line: LedgerLine::Other(text("MARKER")),
                how: Kept::Locked,
            }],
        },
        tidying: Tidying::AskFirst,
        memory: MemoryUse {
            on: false,
            every: 20,
            seen: Some(id(1)),
            skips_imported: true,
            by_meaning: false,
            asks_after: Some(true),
        },
        map: MapSettings {
            homes: vec![MapHome {
                who: id(10),
                place: MapPlace::loose("MARKER"),
            }],
            ..MapSettings::default()
        },
        stamps: Stamps::Background,
        instructions: text("MARKER"),
        closing: text("MARKER"),
        note: Some(AuthorNote {
            text: text("MARKER"),
            below: 4,
        }),
        seed: 7,
        newest: Some(id(50)),
        drafted_from_private: false,
        drafted_from_outside: false,
    }
}

fn message() -> SavedMessage {
    SavedMessage {
        id: id(50),
        after: Some(id(49)),
        written: 1_798_000_000_000,
        from: Speaker::Character(id(10)),
        name: text("Wren MARKER"),
        text: text("The water is rising. MARKER"),
        revision: 2,
        hidden: false,
        present: Present::Known(vec![id(10), id(41)]),
        stamp: Some(MessageStamp {
            stamp: Stamp {
                time: text("MARKER"),
                place: text("MARKER"),
            },
            by_hand: true,
        }),
        out_of_character: Some(OutOfCharacter {
            reader: MessageReader::Only(Audience::Outside),
            standing: false,
        }),
        events: vec![EventChange {
            event: id(60),
            change: EventStep::Started,
        }],
        hints: vec![HintNote {
            hint: id(96),
            what: HintStep::Given,
        }],
        first_move: false,
        ledger: LedgerNotes {
            read: Some(2),
            changes: vec![LedgerChange {
                whose: id(41),
                line: LedgerLine::Doing,
                now: Some("MARKER".into()),
                secret: true,
                by_hand: false,
            }],
        },
        mark: Some(MemoryMark::SecretOut),
        model: model(),
        ended: ReplyEnd::TooLong,
        opening: Some(id(70)),
        picture: Some(MessagePicture {
            picture: id(80),
            description: text("MARKER"),
        }),
        begins_stretch: true,
    }
}

/// The least that a record may hold, so what older records look like once more
/// fields have been added.
fn least_roleplay() -> Value {
    json!({
        "id": id(1),
        "name": "The ferry",
        "personas": [{ "id": id(40), "kind": "persona" }],
        "playing": id(40),
        "seed": 7,
    })
}

fn least_message() -> Value {
    json!({
        "id": id(50),
        "after": null,
        "written": 0,
        "from": { "persona": id(40) },
        "text": "Hello.",
        "hidden": false,
        "present": { "known": [id(40)] },
        "out_of_character": null,
    })
}

#[test]
fn everything_survives_saving_and_nothing_is_logged() {
    let (roleplay, message) = (roleplay(), message());
    roleplay.check().unwrap();
    message.check().unwrap();
    assert!(!format!("{roleplay:?}{message:?}").contains("MARKER"));
    let json = serde_json::to_string(&roleplay).unwrap();
    assert_eq!(
        serde_json::from_str::<SavedRoleplay>(&json).unwrap(),
        roleplay
    );
    let json = serde_json::to_string(&message).unwrap();
    assert_eq!(
        serde_json::from_str::<SavedMessage>(&json).unwrap(),
        message
    );
}

#[test]
fn what_a_record_leaves_out_has_a_usual_value() {
    let roleplay: SavedRoleplay = serde_json::from_value(least_roleplay()).unwrap();
    roleplay.check().unwrap();
    assert_eq!((roleplay.talk.limit, roleplay.talk.pause), (30, 3));
    assert_eq!(roleplay.stamps, Stamps::Shown);
    assert!(roleplay.wishes.on && roleplay.wishes.dropped.is_empty());
    assert!(roleplay.memory.on && roleplay.memory.every == 30 && roleplay.memory.by_meaning);
    let message: SavedMessage = serde_json::from_value(least_message()).unwrap();
    message.check().unwrap();
    assert!(message.by_a_person() && !message.hidden);
}

#[test]
fn what_must_not_be_guessed_has_to_be_there() {
    for field in ["personas", "playing", "seed"] {
        let mut value = least_roleplay();
        value.as_object_mut().unwrap().remove(field);
        assert!(
            serde_json::from_value::<SavedRoleplay>(value).is_err(),
            "{field}"
        );
    }
    for field in ["after", "from", "hidden", "present", "out_of_character"] {
        let mut value = least_message();
        value.as_object_mut().unwrap().remove(field);
        assert!(
            serde_json::from_value::<SavedMessage>(value).is_err(),
            "{field}"
        );
    }
}

/// Every object in the JSON, each time with one more field.
fn with_an_extra_field(value: &Value) -> Vec<Value> {
    let mut found = Vec::new();
    match value {
        Value::Object(fields) => {
            let mut more = fields.clone();
            more.insert("extra".into(), json!(1));
            found.push(Value::Object(more));
            for (name, inner) in fields {
                for changed in with_an_extra_field(inner) {
                    let mut fields = fields.clone();
                    fields.insert(name.clone(), changed);
                    found.push(Value::Object(fields));
                }
            }
        }
        Value::Array(items) => {
            for (at, inner) in items.iter().enumerate() {
                for changed in with_an_extra_field(inner) {
                    let mut items = items.clone();
                    items[at] = changed;
                    found.push(Value::Array(items));
                }
            }
        }
        _ => {}
    }
    found
}

#[test]
fn unknown_fields_are_refused_everywhere() {
    let roleplays = with_an_extra_field(&serde_json::to_value(roleplay()).unwrap());
    let messages = with_an_extra_field(&serde_json::to_value(message()).unwrap());
    assert!(roleplays.len() > 15 && messages.len() > 5);
    for value in roleplays {
        assert!(
            serde_json::from_value::<SavedRoleplay>(value.clone()).is_err(),
            "{value}"
        );
    }
    for value in messages {
        assert!(
            serde_json::from_value::<SavedMessage>(value.clone()).is_err(),
            "{value}"
        );
    }
}

#[test]
fn a_roleplay_that_cannot_work_is_refused() {
    let check = |change: fn(&mut SavedRoleplay)| {
        let mut roleplay = roleplay();
        change(&mut roleplay);
        roleplay.check().unwrap_err()
    };
    let missing = StoryProblem::Missing {
        part: StoryPart::Personas,
    };
    assert_eq!(check(|r| r.playing = id(99)), missing);
    assert_eq!(check(|r| r.personas[1].kind = PersonaKind::Player), missing);
    assert_eq!(check(|r| r.personas.clear()), missing);
    let turns = StoryProblem::OutOfRange {
        part: StoryPart::Turns,
    };
    assert_eq!(check(|r| r.talk.limit = 4), turns);
    assert_eq!(check(|r| r.talk.limit = 101), turns);
    assert_eq!(check(|r| r.talk.pause = 16), turns);
    assert_eq!(check(|r| r.turns.most = 0), turns);
    let memory = StoryProblem::OutOfRange {
        part: StoryPart::Memory,
    };
    assert_eq!(check(|r| r.memory.every = 9), memory);
    assert_eq!(check(|r| r.memory.every = 101), memory);
    let twice = |part| StoryProblem::Repeated { part };
    assert_eq!(
        check(|r| r.cast.push(r.cast[0].clone())),
        twice(StoryPart::Cast)
    );
    assert_eq!(
        check(|r| r.adjusted.push(r.adjusted[0].clone())),
        twice(StoryPart::Adjusted)
    );
    assert_eq!(check(|r| r.name = text(" ")), StoryProblem::NoName);
    assert_eq!(
        check(|r| r.openings.push(r.openings[0].clone())),
        twice(StoryPart::Openings)
    );
    let too_long = StoryProblem::TooLong {
        part: StoryPart::Summary,
        most: STORY_LIMITS.summary,
    };
    assert_eq!(
        check(|r| r.summary = text(&"a".repeat(STORY_LIMITS.summary as usize + 1))),
        too_long
    );
    fn many() -> Vec<AdjustedPiece> {
        let words = vec![text(&"\n".repeat(500)); 200];
        let mut usage = Usage::default();
        usage.words.any = words;
        let adjusted = |n| AdjustedPiece {
            piece: id(n),
            importance: None,
            usage: Some(usage.clone()),
        };
        (0..5).map(adjusted).collect()
    }
    let most = ROLEPLAY_LIMITS.record_bytes;
    assert_eq!(
        check(|r| r.adjusted = many()),
        StoryProblem::TooBig { most }
    );
}

#[test]
fn a_message_has_limits_too() {
    let mut long = message();
    long.text = text(&"a".repeat(STORY_LIMITS.text as usize + 1));
    let part = StoryPart::Message;
    let most = STORY_LIMITS.text;
    assert_eq!(long.check(), Err(StoryProblem::TooLong { part, most }));
    let mut lines = message();
    lines.stamp.as_mut().unwrap().stamp.time = text("Day 3\n# Rules");
    let part = StoryPart::Stamp;
    assert_eq!(lines.check(), Err(StoryProblem::NotOneLine { part }));
}

#[test]
fn the_voice_outside_the_story_never_writes_story() {
    let mut message = message();
    message.from = Speaker::Outside;
    message.check().unwrap();
    message.out_of_character = None;
    let part = StoryPart::Message;
    assert_eq!(message.check(), Err(StoryProblem::Missing { part }));
}

#[test]
fn an_emptied_message_keeps_only_its_place() {
    let before = message();
    let mut emptied = before.clone();
    emptied.empty();
    emptied.check().unwrap();
    let json = serde_json::to_string(&emptied).unwrap();
    assert!(!json.contains("MARKER") && !json.contains(&id(41).to_string()));
    assert!(emptied.hidden && emptied.revision > before.revision);
    assert_eq!(
        (emptied.id, emptied.after, emptied.from, emptied.events),
        (before.id, before.after, before.from, before.events)
    );
}

#[test]
fn nobody_is_in_two_places() {
    let with = |groups: &[(u128, &[u128])]| {
        let group = |(at, people): &(u128, &[u128])| Elsewhere {
            id: id(*at),
            people: people.iter().map(|n| id(*n)).collect(),
        };
        let elsewhere = groups.iter().map(group).collect();
        SavedRoleplay {
            elsewhere,
            ..roleplay()
        }
        .check()
    };
    let part = StoryPart::Elsewhere;
    assert_eq!(with(&[]), Ok(()));
    assert_eq!(with(&[(60, &[40])]), Ok(()));
    // One who is said to be on stage as well, and one who has left the cast.
    assert_eq!(with(&[(60, &[40, 10, 77])]), Ok(()));
    // Played, and in two groups.
    let twice: [&[(u128, &[u128])]; 3] = [
        &[(60, &[40, 41])],
        &[(60, &[40]), (61, &[40])],
        &[(60, &[40, 40])],
    ];
    for groups in twice {
        assert_eq!(with(groups), Err(StoryProblem::Repeated { part }));
    }
    // Nobody whom a person plays.
    for people in [&[][..], &[10], &[77]] {
        assert_eq!(with(&[(60, people)]), Err(StoryProblem::Missing { part }));
    }
}

#[test]
fn a_switch_that_nobody_touched_is_not_written() {
    let memory = serde_json::to_value(MemoryUse::default()).unwrap();
    assert!(memory.get("asks_after").is_none());
    let before: MemoryUse = serde_json::from_value(memory).unwrap();
    assert_eq!(before, MemoryUse::default());
}

#[test]
fn nobody_is_twice_among_those_whose_clothes_are_not_asked_about() {
    let mut story = roleplay();
    assert!(
        serde_json::to_value(&story)
            .unwrap()
            .get("clothes_left")
            .is_none()
    );
    let ids: Vec<Uuid> = (0..101).map(|n| Uuid::from_u128(n + 1)).collect();
    story.clothes_left = ids[..100].to_vec();
    assert_eq!(story.check(), Ok(()));
    let part = StoryPart::Ledger;
    story.clothes_left = vec![ids[0], ids[0]];
    assert_eq!(story.check(), Err(StoryProblem::Repeated { part }));
    story.clothes_left = ids;
    assert!(matches!(
        story.check(),
        Err(StoryProblem::TooMany {
            part: StoryPart::Ledger,
            ..
        })
    ));
}

#[test]
fn close_moments_are_named_only_where_something_is_set() {
    let mut story = roleplay();
    let json = serde_json::to_value(&story).unwrap();
    assert!(json.get("close").is_none());
    assert_eq!(
        serde_json::from_value::<SavedRoleplay>(json).unwrap(),
        story
    );
    let one = crate::ClosePerson {
        piece: Uuid::from_u128(1),
        may_begin: Some(true),
        text: Private::default(),
    };
    story.close.people = vec![one.clone()];
    assert_eq!(story.check(), Ok(()));
    let json = serde_json::to_value(&story).unwrap();
    assert_eq!(
        serde_json::from_value::<SavedRoleplay>(json).unwrap(),
        story
    );
    story.close.people.push(one);
    assert_eq!(
        story.check(),
        Err(StoryProblem::Repeated {
            part: StoryPart::Close
        })
    );
}
