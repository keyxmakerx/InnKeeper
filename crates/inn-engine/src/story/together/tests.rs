use super::super::testing::{id, piece, section};
use super::*;

const WREN: u128 = 1;
/// Has not appeared yet.
const GUEST: u128 = 2;
const HOST: u128 = 3;
const TOM: u128 = 4;
/// What is added to an id for the shared story.
const NEW: u128 = 5_000;

fn private(text: &str) -> Private<String> {
    text.to_owned().into()
}

/// SECRET stands in all that must stay with whoever wrote it.
fn person(n: u128, name: &str) -> Piece {
    let own = |reader, at| section(n * 100 + at, "SECRET", "SECRET", reader);
    Piece {
        kind: KindRef::BuiltIn(BuiltInKind::Person),
        age: Some(30),
        summary: private(&format!("{name} in a line")),
        picture: Some(id(n + 70)),
        creator: private("SECRET"),
        tags: vec![private("SECRET")],
        kept: serde_json::from_value(serde_json::json!({ "SECRET": "SECRET" })).unwrap(),
        links: vec![id(906)],
        voice: Some(Voice {
            examples: private("SECRET"),
            called: private("SECRET"),
            ..Voice::default()
        }),
        sections: vec![
            section(
                n * 100,
                "Looks",
                &format!("{name} is tall."),
                Reader::Everyone,
            ),
            own(Reader::Character, 1),
            own(Reader::Narrator, 2),
            own(Reader::Nobody, 3),
        ],
        ..piece(n, name)
    }
}

fn model() -> Option<ModelRef> {
    Some(ModelRef {
        service: ServiceRef::Own(id(900)),
        model: private("SECRET"),
    })
}

fn aside(reader: MessageReader) -> Option<OutOfCharacter> {
    let standing = false;
    Some(OutOfCharacter { reader, standing })
}

const ALONE: MessageReader = MessageReader::Only(Audience::Outside);

fn message(n: u128, from: Speaker, text: &str) -> SavedMessage {
    SavedMessage {
        id: id(n),
        after: Some(id(907)),
        written: 1_234_567,
        from,
        name: private("Name"),
        text: private(text),
        revision: 7,
        hidden: false,
        present: Present::Known(vec![id(HOST), id(WREN), id(TOM)]),
        stamp: Some(MessageStamp {
            stamp: Stamp {
                time: private("Dusk"),
                place: private("The quay"),
            },
            by_hand: true,
        }),
        out_of_character: None,
        events: vec![EventChange {
            event: id(904),
            change: EventStep::Started,
        }],
        ledger: serde_json::from_value(serde_json::json!({ "read": 7, "changes": [
            { "whose": id(TOM), "line": { "other": "SECRET" }, "now": "SECRET", "secret": true },
        ]}))
        .unwrap(),
        mark: Some(MemoryMark::Hurt),
        model: model(),
        ended: ReplyEnd::Broken,
        opening: Some(id(901)),
        begins_stretch: true,
        picture: Some(MessagePicture {
            picture: id(75),
            description: private("SECRET"),
        }),
    }
}

fn story() -> SavedRoleplay {
    let member = |n, place| RoleplayMember {
        piece: id(n),
        place,
        muted: n == TOM,
        group: None,
        voice: VoiceSettings {
            model: model(),
            ..VoiceSettings::default()
        },
    };
    let mut story: SavedRoleplay = serde_json::from_value(serde_json::json!({
        "id": id(50), "name": "The ferry", "playing": id(HOST), "seed": 7,
        "personas": [
            { "id": id(HOST), "kind": "persona" }, { "id": id(TOM), "kind": "player" },
        ],
        "summary": "A crossing", "scene": id(902), "picture": id(70),
        "instructions": "SECRET", "closing": "SECRET", "nudges": ["SECRET"],
        "note": { "text": "SECRET", "below": 2 }, "books": [id(903)],
        "ledger": { "starts": [
            { "whose": id(WREN), "line": "feeling", "now": "SECRET", "secret": true },
        ]},
    }))
    .unwrap();
    story.cast = vec![
        member(WREN, Presence::Stage),
        member(GUEST, Presence::Away),
        member(TOM, Presence::Stage),
    ];
    story.narrator = Narrator {
        style: NarratorStyle::VoicesEveryone,
        instructions: private("SECRET"),
    };
    story.background_model = model();
    story.readers = vec![ServiceRef::Own(id(900))];
    story.sections = vec![
        section(51, "Now", "It rains.", Reader::Everyone),
        section(52, "SECRET", "SECRET", Reader::Narrator),
        section(53, "SECRET", "SECRET", Reader::Character),
        section(54, "SECRET", "SECRET", Reader::Nobody),
    ];
    story.openings = vec![SceneOpening {
        id: id(908),
        title: private("SECRET"),
        text: private("SECRET"),
        speaker: None,
        stage: Vec::new(),
        stamp: None,
    }];
    story
}

fn messages() -> Vec<SavedMessage> {
    let (host, tom) = (Speaker::Persona(id(HOST)), Speaker::Persona(id(TOM)));
    let ooc = |message: SavedMessage, reader| SavedMessage {
        out_of_character: aside(reader),
        ..message
    };
    let narrator = MessageReader::Only(Audience::Narrator);
    vec![
        message(60, host, "Hello."),
        message(61, tom, "I am Tom."),
        SavedMessage {
            hidden: true,
            ..message(62, Speaker::Narrator, "SECRET")
        },
        // Without anybody there, somebody whom nobody has met.
        SavedMessage {
            present: Present::Known(vec![id(GUEST), id(WREN)]),
            ..message(63, Speaker::Character(id(GUEST)), "Soon.")
        },
        ooc(message(64, host, "SECRET"), ALONE),
        ooc(message(65, Speaker::Outside, "SECRET"), ALONE),
        ooc(message(66, host, "Slower, please."), narrator),
        ooc(message(67, Speaker::Outside, "SECRET"), narrator),
        ooc(
            message(68, tom, "What is a ferry?"),
            MessageReader::Everyone,
        ),
        ooc(message(69, Speaker::Outside, "A boat."), narrator),
        message(70, Speaker::Narrator, "Rain."),
    ]
}

fn ids(all: impl IntoIterator<Item = u128>) -> Ids {
    Ids(all.into_iter().map(|n| (id(n), id(n + NEW))).collect())
}

/// Everything but the guest, whom nobody has met.
fn known() -> Ids {
    ids([WREN, HOST, TOM, 50].into_iter().chain(60..80))
}

fn opened() -> Opened {
    Opened {
        explicit: true,
        so_far: private("They met.\u{200b}"),
        after: None,
    }
}

/// Neither a secret nor an id of the host's records.
fn leaves(sent: &impl Serialize) -> String {
    let text = serde_json::to_string(sent).unwrap();
    assert!(!text.contains("SECRET"), "{text}");
    let left = (1..NEW).find(|n| text.contains(&id(*n).to_string()));
    assert_eq!(left, None, "{text}");
    text
}

#[test]
fn nothing_of_the_hosts_leaves_with_the_story() {
    let story = story();
    let shared = shared_story(&story, &messages(), &opened(), &known()).unwrap();
    shared.check().unwrap();
    let text = leaves(&shared);
    assert!(text.contains("It rains.") && text.contains("They met.\""));
    assert_eq!(shared.stage, [WREN, TOM, HOST].map(|n| id(n + NEW)));

    for (n, name, is_person) in [(WREN, "Wren", false), (TOM, "Tom", true)] {
        let cast = cast_of(&person(n, name), &story, &known()).unwrap();
        cast.check(true).unwrap();
        assert!(leaves(&cast).contains("is tall."));
        assert_eq!(cast.person, is_person);
        assert_eq!(cast.sections.len(), 1);
    }
    let guest = cast_of(&person(GUEST, "Ilse"), &story, &known());
    assert_eq!(guest, Err(TogetherError::NoId));
}

#[test]
fn messages_leave_by_a_list() {
    let story = story();
    let shared = shared_messages(&story, &messages(), &[], &known()).unwrap();
    let sent: Vec<_> = shared
        .iter()
        .map(|one| (&one.message, &one.notes))
        .collect();
    leaves(&sent);
    let of: Vec<u128> = shared.iter().map(|one| one.of.as_u128()).collect();
    assert_eq!(of, [60, 61, 63, 66, 68, 69, 70]);
    for one in &shared {
        one.notes.check().unwrap();
        // The players' own came from their browsers.
        let by_tom = [61, 68].contains(&one.of.as_u128());
        assert_eq!(one.message.is_none(), by_tom);
    }
    let guests = shared[2].message.as_ref().unwrap();
    guests.check().unwrap();
    assert_eq!(guests.from, TogetherSpeaker::Unmet);
    assert_eq!(guests.name, Private::default());
    assert_eq!(shared[2].notes.present, Some(vec![id(WREN + NEW)]));
    let by_ai = |at: usize| shared[at].message.as_ref().unwrap().by_ai;
    assert!(!by_ai(0) && by_ai(2) && !by_ai(3) && by_ai(5));

    // The host may share an answer.
    let messages = messages();
    let more = shared_messages(&story, &messages, &[id(65), id(62)], &known()).unwrap();
    assert!(more.iter().any(|one| one.of == id(65)));
    assert!(more.iter().all(|one| one.of != id(62)), "still hidden");

    let mut story = story;
    story.stamps = Stamps::Background;
    let shared = shared_messages(&story, &messages, &[], &known()).unwrap();
    assert!(shared.iter().all(|one| one.notes.stamp.is_none()));
    // What has no new id stays behind.
    let few = shared_messages(&story, &messages, &[], &ids([HOST, 60])).unwrap();
    assert_eq!(few.len(), 1);
    assert_eq!(few[0].notes.present, Some(vec![id(HOST + NEW)]));
}

#[test]
fn an_id_of_the_hosts_never_stands_for_itself() {
    let same = |a, b| Ids(HashMap::from([(id(1), id(a)), (id(2), id(b))]));
    let bad = Err(TogetherError::BadIds);
    for ids in [same(1, 9), same(2, 9), same(9, 9)] {
        let shared = shared_messages(&story(), &messages(), &[], &ids);
        assert_eq!(shared.map(|_| ()), bad);
        let shared = shared_story(&story(), &messages(), &opened(), &ids);
        assert_eq!(shared.map(|_| ()), bad);
        let shared = cast_of(&person(WREN, "Wren"), &story(), &ids);
        assert_eq!(shared.map(|_| ()), bad);
    }
}

#[test]
fn somebody_is_met_once_a_persona_is_there_too() {
    let (mut story, mut messages) = (story(), messages());
    assert_eq!(met_in(&story, &messages), [WREN, TOM].map(id));
    story.cast[0].place = Presence::Away;
    assert_eq!(met_in(&story, &[]), [id(TOM)]);
    messages[0].present = Present::Known(vec![id(GUEST), id(HOST)]);
    assert_eq!(met_in(&story, &messages), [WREN, GUEST, TOM].map(id));
    messages[0].hidden = true;
    assert_eq!(met_in(&story, &messages), [WREN, TOM].map(id));
}

#[test]
fn a_persona_leaves_without_its_notes_for_no_ai() {
    let tom = person(TOM, "Tom");
    let sent = persona_to_send(&tom, Some(id(74 + NEW)));
    sent.check(true).unwrap();
    let text = serde_json::to_string(&sent).unwrap();
    assert_eq!(text.matches("SECRET").count(), 4, "two sections of three");
    let taken = take_persona(&sent, id(TOM), true).unwrap();
    assert!(taken.voice.is_none() && !taken.creator.expose().is_empty());
    let readers: Vec<Reader> = taken.sections.iter().map(|one| one.reader).collect();
    let kept = [Reader::Everyone, Reader::Character, Reader::Narrator];
    assert_eq!(readers, kept);
    assert_eq!(take_persona(&sent, id(TOM), true), Ok(taken));

    for (age, problem) in [
        (Some(17), StoryProblem::Underage),
        (None, StoryProblem::AgeNeeded),
    ] {
        let young = PlayerPersona {
            age,
            ..sent.clone()
        };
        assert_eq!(take_persona(&young, id(TOM), true), Err(problem));
        assert!(take_persona(&young, id(TOM), false).is_ok());
    }
}

#[test]
fn a_player_decides_nothing_but_their_words() {
    let arrived = Arrived {
        id: id(61),
        after: Some(id(60)),
        written: 5,
    };
    let given = serde_json::json!({
        "text": "I am Tom.", "out_of_character": "narrator", "picture": null,
    });
    let take = |given: &serde_json::Value| {
        let given: PlayerMessage = serde_json::from_value(given.clone()).ok()?;
        let present = Present::Known(vec![id(TOM)]);
        take_message(&given, id(TOM), &private("Tom"), arrived, present).ok()
    };
    let message = take(&given).unwrap();
    assert_eq!(message.from, Speaker::Persona(id(TOM)));
    assert_eq!(message.name, private("Tom"));
    let mark = message.out_of_character.unwrap();
    assert!(!mark.standing);
    assert_eq!(mark.reader, MessageReader::Only(Audience::Narrator));

    let with = |field: &str, value: serde_json::Value| {
        let mut given = given.clone();
        given[field] = value;
        take(&given)
    };
    for field in [
        "from", "name", "present", "stamp", "ledger", "events", "mark",
    ] {
        assert_eq!(with(field, serde_json::Value::Null), None, "{field}");
    }
    assert_eq!(with("text", " ".into()), None);
    assert_eq!(with("text", "a\u{200b}b".into()), None);
    let most = STORY_LIMITS.text as usize;
    assert!(with("text", "a".repeat(most).into()).is_some());
    assert_eq!(with("text", "a".repeat(most + 1).into()), None);
}

#[test]
fn a_player_plays_from_what_they_got() {
    let new = |n| id(n + NEW);
    let (story, known) = (story(), known());
    let views = Views {
        id: id(9_000),
        story: shared_story(&story, &messages(), &opened(), &known).unwrap(),
        cast: [(WREN, "Wren"), (HOST, "Sam"), (TOM, "Tom")]
            .map(|(n, name)| cast_of(&person(n, name), &story, &known).unwrap())
            .into(),
        playing: new(TOM),
        persona: persona_to_send(&person(TOM, "Tom"), None),
        newest: Some(new(70)),
    };
    let ViewedStory { roleplay, pieces } = view_story(&views).unwrap();
    assert!(roleplay.readers.is_empty() && roleplay.voice.model.is_none());
    assert_eq!(roleplay.playing, new(TOM));
    let kinds: Vec<_> = roleplay.personas.iter().map(|p| (p.id, p.kind)).collect();
    let (own, player) = (PersonaKind::Persona, PersonaKind::Player);
    assert_eq!(kinds, [(new(TOM), own), (new(HOST), player)]);
    let voices: Vec<bool> = pieces.iter().map(|one| one.voice.is_some()).collect();
    assert_eq!(voices, [true, false, false]);
    assert_eq!(pieces[2].sections.len(), 3, "their own secrets too");
    assert_eq!(roleplay.sections[1].text, private("They met."));

    let shared = shared_messages(&story, &messages(), &[], &known).unwrap();
    let arrived = Arrived {
        id: new(63),
        after: None,
        written: 1,
    };
    let sent = shared[2].message.as_ref().unwrap();
    let covered = view_message(sent, arrived).unwrap();
    assert_eq!(covered.present, Present::Known(Vec::new()));
    let seen = with_notes(&covered, &shared[2].notes, &[]).unwrap();
    assert_eq!(seen.present, Present::Known(vec![new(WREN)]));
    assert_eq!(seen.stamp.unwrap().stamp.time, private("Dusk"));

    // Whoever sent it.
    let mut notes = shared[2].notes.clone();
    notes.ledger = serde_json::from_value(serde_json::json!([
        { "whose": id(1), "line": "doing", "now": "Hides", "secret": true },
    ]))
    .unwrap();
    assert!(with_notes(&covered, &notes, &[]).is_err());
}

#[test]
fn only_open_ledger_lines_leave_and_ones_own_secrets() {
    let story = story();
    let mut messages = messages();
    let line = |whose: u128, name: &str, now: &str, secret: bool| serde_json::json!({ "whose": id(whose), "line": { "other": name }, "now": now, "secret": secret });
    messages[0].ledger = serde_json::from_value(serde_json::json!({ "read": 7, "changes": [
        { "whose": id(WREN), "line": "heading", "now": "the pier", "secret": false },
        line(WREN, "SECRET", "SECRET", true),
        line(GUEST, "Cloak", "SECRET", false),
        line(TOM, "Ring", "hidden", true),
    ]}))
    .unwrap();
    // The AI forgets that these are secret.
    messages[1].ledger = serde_json::from_value(serde_json::json!({ "read": 7, "changes": [
        line(WREN, "secret", "SECRET", false),
        line(TOM, "ring", "worn", false),
    ]}))
    .unwrap();
    let shared = shared_messages(&story, &messages, &[], &known()).unwrap();
    let open: Vec<_> = shared.iter().map(|one| &one.notes).collect();
    let text = leaves(&open);
    assert!(text.contains("the pier"));
    assert!(!text.to_lowercase().contains("ring\"") && !text.contains("hidden"));
    assert_eq!(shared[0].notes.ledger.len(), 1);
    assert_eq!(shared[1].notes.ledger.len(), 0);
    for (at, now) in [(0, "hidden"), (1, "worn")] {
        let [secret] = shared[at].secrets.as_slice() else {
            panic!("one player has a secret");
        };
        assert_eq!(secret.persona, id(TOM));
        assert_eq!(
            secret.ledger,
            [LedgerChange {
                whose: id(TOM + NEW),
                line: secret.ledger[0].line.clone(),
                now: Some(now.into()),
                secret: true,
                by_hand: false,
            }]
        );
    }
    // Opened in the middle, everybody sees what is open then.
    let opened = Opened {
        after: Some(id(61)),
        ..opened()
    };
    let shared = shared_story(&story, &messages, &opened, &known()).unwrap();
    let text = leaves(&shared);
    assert!(text.contains("the pier") && !text.to_lowercase().contains("ring\""));
}
