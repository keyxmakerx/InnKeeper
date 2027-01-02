//! What people have stored has to open in every later version.
//!
//! `stored/0.1.0.json` holds made-up records as 0.1.0 writes them, with every field
//! filled in, and the files of the test versions as each of them did.
//! **Never edit them.** When a field or a word is added, copy the newest
//! to a file named after the new version, add what is new to the copy, and name both here: the
//! older one still has to open, and the newest one has to hold everything there is.
//! The rules are in `docs/vault-format.md`, "What is in a record".

use inn_engine::memory;
use inn_protocol::*;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use uuid::Uuid;

const NEWEST: &str = include_str!("stored/0.1.0.json");
/// Every version, the newest included.
const ALL: &[&str] = &[
    include_str!("stored/0.1.0-beta.1.json"),
    include_str!("stored/0.1.0-beta.2.json"),
    include_str!("stored/0.1.0-beta.3.json"),
    include_str!("stored/0.1.0-beta.4.json"),
    include_str!("stored/0.1.0-beta.5.json"),
    include_str!("stored/0.1.0-beta.6.json"),
    include_str!("stored/0.1.0-beta.7.json"),
    include_str!("stored/0.1.0-beta.8.json"),
    include_str!("stored/0.1.0-beta.9.json"),
    include_str!("stored/0.1.0-beta.10.json"),
    NEWEST,
];

/// Whether everything in `old` is still in `new`, which may hold more.
fn holds(new: &Value, old: &Value) -> bool {
    match (new, old) {
        (Value::Object(new), Value::Object(old)) => old
            .iter()
            .all(|(name, old)| new.get(name).is_some_and(|new| holds(new, old))),
        (Value::Array(new), Value::Array(old)) => {
            new.len() == old.len() && new.iter().zip(old).all(|(new, old)| holds(new, old))
        }
        (Value::Number(new), Value::Number(old)) => same_number(new, old),
        _ => new == old,
    }
}

/// Some settings have the precision of an `f32`.
#[allow(clippy::cast_possible_truncation)]
fn same_number(new: &serde_json::Number, old: &serde_json::Number) -> bool {
    new == old || new.as_f64().map(|one| one as f32) == old.as_f64().map(|one| one as f32)
}

fn opens<T: DeserializeOwned + Serialize>(at: &str) {
    for file in ALL {
        let file: Value = serde_json::from_str(file).unwrap();
        let Some(records) = file.pointer(at) else {
            continue;
        };
        for old in records.as_array().unwrap() {
            let opened: T =
                serde_json::from_value(old.clone()).unwrap_or_else(|error| panic!("{at}: {error}"));
            let again = serde_json::to_value(&opened).unwrap();
            assert!(holds(&again, old), "{at} lost something:\n{again}\n{old}");
        }
    }
    let newest: Value = serde_json::from_str(NEWEST).unwrap();
    for record in newest.pointer(at).unwrap().as_array().unwrap() {
        let opened: T = serde_json::from_value(record.clone()).unwrap();
        let again = serde_json::to_value(&opened).unwrap();
        assert!(
            holds(record, &again),
            "{at} has something new. Add it to a new file:\n{again}"
        );
    }
}

/// The same, for what a page that is older than a record refuses to touch. It has to
/// notice, or it would save the record without what is new.
fn opens_whole<T: DeserializeOwned + Serialize>(at: &str) {
    opens::<T>(at);
    let newest: Value = serde_json::from_str(NEWEST).unwrap();
    for record in newest.pointer(at).unwrap().as_array().unwrap() {
        let mut newer = record.clone();
        add_a_field(&mut newer, &mut |newer| {
            assert!(
                serde_json::from_value::<T>(newer.clone()).is_err(),
                "{at} overlooks a field that it does not know:\n{newer}"
            );
        });
    }
}

/// Calls back with a field too many in each object, one after the other.
fn add_a_field(whole: &mut Value, tell: &mut dyn FnMut(&Value)) {
    fn paths(value: &Value, here: &str, found: &mut Vec<String>) {
        match value {
            Value::Object(fields) => {
                found.push(here.to_owned());
                for (name, value) in fields {
                    // These hold what somebody else's file said, whatever it was.
                    if name != "kept" || value.is_array() {
                        paths(value, &format!("{here}/{name}"), found);
                    }
                }
            }
            Value::Array(values) => {
                for (at, value) in values.iter().enumerate() {
                    paths(value, &format!("{here}/{at}"), found);
                }
            }
            _ => {}
        }
    }
    let mut found = Vec::new();
    paths(whole, "", &mut found);
    for path in found {
        let object = |whole: &mut Value, add: bool| {
            let object = whole.pointer_mut(&path).unwrap().as_object_mut().unwrap();
            if add {
                object.insert("from_a_newer_version".to_owned(), json!(1));
            } else {
                object.remove("from_a_newer_version");
            }
        };
        object(whole, true);
        tell(whole);
        object(whole, false);
    }
}

#[test]
fn records_of_every_version_open_and_lose_nothing() {
    opens_whole::<Piece>("/character");
    opens_whole::<Piece>("/persona");
    opens_whole::<Piece>("/lore");
    opens_whole::<Book>("/lorebook");
    opens_whole::<Scene>("/scene");
    opens_whole::<Kind>("/kind");
    opens_whole::<SavedRoleplay>("/chat");
    opens_whole::<SavedMessage>("/message");
    opens_whole::<OwnPiece>("/own");
    opens_whole::<StoryMap>("/map");
    // What a reading made overlooks what it does not know: see the document.
    opens::<memory::Record>("/memory");
    opens_whole::<Preset>("/preset");
    opens_whole::<ModelTuning>("/model_settings");
    opens_whole::<KeptShare>("/share");
}

/// An older page must not save an event without the time that it can't read.
#[test]
fn an_event_refuses_a_way_to_start_that_it_does_not_know() {
    let start = |start: Value| serde_json::from_value::<Start<Uuid>>(start);
    assert!(start(json!({ "at_time": { "day": 3 } })).is_ok());
    assert!(start(json!({ "at_time": { "time": { "part": "teatime" } } })).is_err());
    assert!(start(json!({ "from_a_newer_version": { "day": 3 } })).is_err());
}

/// What the person said about a memory, such as who is not told it.
#[test]
fn a_note_on_a_memory_refuses_what_it_does_not_know() {
    let newest: Value = serde_json::from_str(NEWEST).unwrap();
    let records = newest["memory"].as_array().unwrap();
    let note = records.iter().find(|one| one["type"] == "note").unwrap();
    for place in ["", "/edits/0", "/told/0"] {
        let mut newer = note.clone();
        let fields = newer.pointer_mut(place).unwrap().as_object_mut().unwrap();
        fields.insert("from_a_newer_version".to_owned(), json!(1));
        let read = serde_json::from_value::<memory::Record>(newer);
        assert!(read.is_err(), "overlooks a new field in {place:?}");
    }
}

#[test]
fn shared_and_published_copies_of_every_version_open() {
    opens_whole::<Share>("/shared_copy");
    opens_whole::<PublicStory>("/published");
    opens_whole::<TogetherStory>("/together/story");
    opens_whole::<TogetherCast>("/together/cast");
    opens_whole::<TogetherMessage>("/together/message");
    opens_whole::<TogetherNotes>("/together/notes");
    opens_whole::<PlayerMessage>("/together/player_message");
    opens_whole::<PlayerPersona>("/together/player_persona");
    opens_whole::<TogetherMaps>("/together/maps");
    opens_whole::<TogetherPlace>("/together/place");
}

/// A scene can bring its map since the version after beta 10. One that brings none is written as before.
#[test]
fn a_published_scene_without_a_map_does_not_change() {
    for file in &ALL[..ALL.len() - 1] {
        let file: Value = serde_json::from_str(file).unwrap();
        let shared = file["shared_copy"].as_array().into_iter().flatten();
        let shared = shared.map(|one| &one["story"]);
        let published = file["published"].as_array().into_iter().flatten();
        for old in published.chain(shared) {
            let opened: PublicStory = serde_json::from_value(old.clone()).unwrap();
            let again = serde_json::to_value(&opened).unwrap();
            assert!(again.pointer("/body/scene/map").is_none());
        }
    }
}

/// The words that a list of choices takes, as its reader names them when it is given
/// another.
fn words<T: DeserializeOwned>() -> Vec<String> {
    let Err(error) = serde_json::from_value::<T>(json!("no such word")) else {
        panic!("takes any word");
    };
    let error = error.to_string();
    let (_, words) = error.split_once(", expected ").unwrap();
    let words = words.split('`').skip(1).step_by(2);
    words.map(str::to_owned).collect()
}

macro_rules! choices {
    ($($name:ident $(<$of:ty>)?),* $(,)?) => {
        Value::Object([$((stringify!($name).to_owned(), json!(words::<$name $(<$of>)?>()))),*].into_iter().collect())
    };
}

#[test]
fn every_word_that_was_stored_is_still_known() {
    use memory::{Kind as MemoryKind, Knowers, LinkKind, LinkState, LinkedBy};
    let known = choices![
        Accent,
        Again,
        AlsoRule,
        Audience,
        Block<Uuid>,
        BuiltInKind,
        Collection,
        DayPart,
        Destination,
        EventStep,
        Firmness,
        HintStep,
        Icon,
        Importance,
        Kept,
        KeptShare,
        KindRef,
        Knowers,
        LedgerLine,
        LedgerRuns,
        LinkKind,
        LinkState,
        LinkedBy,
        MapDistance,
        MapGround,
        MapLook,
        MapMade,
        MapSolidKind,
        MapStairsKind,
        MapThingKind,
        MemoryKind,
        MemoryMark,
        MessageReader,
        NarratorStyle,
        NarratorTurn,
        OwnBy,
        OwnChange,
        OwnContent,
        OwnKind,
        OwnState,
        PersonaKind,
        Presence,
        Present,
        PromptPlace,
        PublicBody,
        PublicKindRef,
        PublicMade,
        PublicMapPlace,
        PublicReader,
        PublicThingKind,
        Reader,
        ReasoningEffort,
        ReplyEnd,
        ReplyLength,
        ServiceRef,
        SharedSpeaker,
        Shows,
        Speaker,
        Stamps,
        Start<Uuid>,
        Tidying,
        TimeOfDay,
        TogetherAuthor,
        TogetherReader,
        TogetherSpeaker,
        TurnOrder,
        Wordiness,
    ];
    for file in ALL {
        let file: Value = serde_json::from_str(file).unwrap();
        for (name, words) in file["words"].as_object().unwrap() {
            for word in words.as_array().unwrap() {
                let known = known[name].as_array().unwrap();
                assert!(known.contains(word), "{name} no longer knows {word}");
            }
        }
    }
    let newest: Value = serde_json::from_str(NEWEST).unwrap();
    assert_eq!(
        known, newest["words"],
        "add new words to a new file:\n{known:#}"
    );
}
