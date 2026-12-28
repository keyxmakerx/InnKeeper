use inn_protocol::{
    Kept, KeptLine, LedgerChange, LedgerLine, LedgerNumber, LedgerRuns, LedgerSettings,
    LedgerValue, Stamp, StoryProblem, Worn,
};
use serde_json::{Value, json};
use uuid::Uuid;

mod filled;

use super::*;
use crate::memory::Limits;

const ROBIN: Uuid = Uuid::from_u128(1);
const MARA: Uuid = Uuid::from_u128(2);
const TEO: Uuid = Uuid::from_u128(3);
/// Not among `people`.
const ILSE: Uuid = Uuid::from_u128(4);
const ALL: [Uuid; 3] = [ROBIN, MARA, TEO];
const NARRATOR: LedgerReader = LedgerReader::Narrator;

const PLENTY: Limits<'static> = Limits {
    tokens: 4_000,
    count: &|text| text.len() / 4,
};

fn eyes(of: Uuid) -> LedgerReader {
    LedgerReader::Character(of)
}

fn people() -> Vec<LedgerPerson> {
    let person = |id, name: &str, importance| LedgerPerson {
        id,
        name: name.to_owned(),
        other_names: Vec::new(),
        nicknames: Vec::new(),
        importance,
        by_player: false,
    };
    vec![
        person(ROBIN, "Robin", Importance::Standard),
        person(MARA, "Mara Venn", Importance::Critical),
        person(TEO, "Teodor", Importance::Minor),
    ]
}

fn message(n: u128, present: &[Uuid]) -> LedgerMessage {
    LedgerMessage {
        id: Uuid::from_u128(1_000 + n),
        revision: 0,
        speaker: present.last().copied(),
        text: format!("Message {n}."),
        by_ai: true,
        hidden: false,
        out_of_character: false,
        present: Present::Known(present.to_vec()),
        stamp: None,
        notes: LedgerNotes::default(),
    }
}

fn other(name: &str) -> LedgerLine {
    LedgerLine::Other(name.to_owned().into())
}

/// One entry of an answer.
fn said(message: usize, who: &str, line: &str, now: Value) -> Value {
    json!({"message": message, "who": who, "line": line, "now": now})
}

fn wears(message: usize, who: &str, piece: &str, now: Value) -> Value {
    json!({"message": message, "who": who, "line": "Clothing", "piece": piece, "now": now})
}

/// Adds messages and reads the answer about them.
fn round(ledger: &mut Ledger, present: &[Uuid], count: usize, changes: Vec<Value>) -> Vec<Noted> {
    let from = ledger.messages.len();
    let messages = (from..from + count).map(|n| message(n as u128, present));
    ledger.set_chat(from, messages.collect());
    let due = ledger.due(from, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    assert_eq!(request.covers.to, from + count);
    let answer = json!({"changes": changes}).to_string();
    ledger.answer(&answer).unwrap()
}

fn shown(ledger: &Ledger, whose: Uuid, reader: LedgerReader) -> Vec<String> {
    let page = ledger.page(whose, reader);
    let lines = page.lines.iter().map(|line| {
        let old = if line.last_seen { " (last seen)" } else { "" };
        format!("{}: {}{old}", request::line_name(&line.line), line.now)
    });
    lines.collect()
}

fn keep(ledger: &mut Ledger, line: LedgerLine, how: Kept) {
    let mut settings = ledger.settings.clone();
    settings.kept.push(KeptLine {
        whose: MARA,
        line,
        how,
    });
    ledger.set_settings(settings);
}

#[test]
fn a_page_follows_the_branch() {
    let mut ledger = Ledger::default();
    let noted = round(
        &mut ledger,
        &ALL,
        2,
        vec![
            said(1, "Mara Venn", "Doing", json!("kneading dough")),
            wears(2, "Mara Venn", "apron", json!("worn")),
            said(2, "Teodor", "Wound", json!("a cut on the hand")),
        ],
    );
    // Every message that was read is named, so that it is not read again.
    assert_eq!(noted.len(), 2);
    assert!(noted.iter().all(|noted| noted.notes.read == Some(0)));
    assert_eq!(ledger.due(0, 1), None);
    round(
        &mut ledger,
        &ALL,
        2,
        vec![
            said(1, "Mara Venn", "doing", json!("resting")),
            wears(2, "Mara Venn", "Apron", json!("torn")),
            said(2, "Teodor", "wound", Value::Null),
        ],
    );
    assert_eq!(
        shown(&ledger, MARA, NARRATOR),
        ["Doing: resting", "Apron: torn"]
    );
    assert!(shown(&ledger, TEO, NARRATOR).is_empty());

    // Rewound, and with another message in place of the last ones.
    let mut back = Ledger::default();
    back.set_chat(0, ledger.messages[..3].to_vec());
    assert_eq!(
        shown(&back, MARA, NARRATOR),
        ["Doing: resting", "apron: worn"]
    );
    ledger.set_chat(2, vec![message(9, &ALL)]);
    assert_eq!(
        shown(&ledger, MARA, NARRATOR),
        ["Doing: kneading dough", "apron: worn"]
    );
    assert_eq!(shown(&ledger, TEO, NARRATOR), ["Wound: a cut on the hand"]);
}

#[test]
fn everyone_knows_what_they_saw() {
    let mut ledger = Ledger::default();
    let bakery = Stamp {
        time: "Day 1".to_owned().into(),
        place: "The bakery".to_owned().into(),
    };
    round(
        &mut ledger,
        &ALL,
        1,
        vec![wears(1, "Mara Venn", "red dress", json!("worn"))],
    );
    let mut first = ledger.messages[0].clone();
    first.stamp = Some(bakery.clone());
    ledger.set_chat(0, vec![first]);
    // Without Teodor.
    round(
        &mut ledger,
        &[ROBIN, MARA],
        1,
        vec![
            wears(1, "Mara Venn", "red dress", Value::Null),
            wears(1, "Mara Venn", "armour", json!("worn")),
        ],
    );
    assert_eq!(shown(&ledger, MARA, eyes(ROBIN)), ["armour: worn"]);
    let old = ["red dress: worn (last seen)"];
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), old);
    let page = ledger.page(MARA, eyes(TEO));
    assert_eq!((page.last_seen, page.place), (Some(0), Some(bakery)));
    assert_eq!(
        ledger.tell(eyes(TEO), &[ROBIN, TEO], &people(), &[], PLENTY),
        Vec::<String>::new()
    );

    // They meet again. The request says nothing that not all of them know, and
    // what the AI sees again reaches Teodor too.
    let at = ledger.messages.len();
    let mut meeting = message(2, &ALL);
    meeting.text = "Mara Venn walks in.".to_owned();
    ledger.set_chat(at, vec![meeting]);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), old);
    let due = ledger.due(0, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    assert!(!request.user.contains("armour") && !request.user.contains("dress"));
    let changes = json!({"changes": [wears(1, "Mara Venn", "armour", json!("worn"))]});
    ledger.answer(&changes.to_string()).unwrap();
    assert!(shown(&ledger, MARA, eyes(TEO)).contains(&"armour: worn".to_owned()));
}

#[test]
fn a_whisper_gets_a_request_of_its_own() {
    let mut ledger = Ledger::default();
    let mut aside = message(2, &ALL);
    aside.out_of_character = true;
    aside.text = "MARKER".to_owned();
    ledger.set_chat(
        0,
        vec![
            message(0, &ALL),
            message(1, &ALL),
            aside,
            message(3, &[MARA, ROBIN]),
            message(4, &ALL),
        ],
    );
    let due = ledger.due(0, 1).unwrap();
    assert_eq!((due.from, due.to), (0, 2));
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    assert!(request.user.contains("[2] Teodor: Message 1."));
    assert!(!request.user.contains("Message 3") && !request.user.contains("MARKER"));
    ledger.answer("{\"changes\": []}").unwrap();
    let due = ledger.due(0, 1).unwrap();
    assert_eq!((due.from, due.to), (3, 4));
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    assert!(!request.user.contains("Teodor"));
    // Somebody who was not there is not changed.
    let changes = json!({"changes": [
        said(1, "Teodor", "Doing", json!("listening")),
        said(1, "Mara Venn", "Doing", json!("whispering")),
    ]});
    ledger.answer(&changes.to_string()).unwrap();
    assert!(shown(&ledger, TEO, NARRATOR).is_empty());
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    assert_eq!(shown(&ledger, MARA, eyes(ROBIN)), ["Doing: whispering"]);
}

#[test]
fn a_secret_line_stays_secret_until_the_user_opens_it() {
    let mut ledger = Ledger::default();
    let secret = |now: Value, secret: bool| json!({"message": 1, "who": "Mara Venn", "line": "Hidden dagger", "now": now, "secret": secret});
    round(
        &mut ledger,
        &ALL,
        1,
        vec![
            secret(json!("in her boot"), true),
            said(1, "Mara Venn", "Feeling", json!("nervous")),
        ],
    );
    let hers = ["Hidden dagger: in her boot", "Feeling: nervous"];
    assert_eq!(shown(&ledger, MARA, NARRATOR), hers);
    assert_eq!(shown(&ledger, MARA, eyes(MARA)), hers);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    assert!(ledger.page(MARA, eyes(MARA)).lines.iter().all(|l| l.secret));

    // It ends, and comes back, as if everyone could see it.
    round(&mut ledger, &ALL, 1, vec![secret(Value::Null, false)]);
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Feeling: nervous"]);
    assert!(ledger.messages[1].notes.changes[0].secret);
    round(&mut ledger, &ALL, 1, vec![secret(json!("in hand"), false)]);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    // Also if it was stored that way.
    ledger.messages[2].notes.changes[0].secret = false;
    ledger.messages[0].notes.changes[1].secret = false;
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());

    // Its name is in no request that others take part in, even once removed.
    let request = |ledger: &mut Ledger| {
        let at = ledger.messages.len();
        ledger.set_chat(at, vec![message(at as u128, &ALL)]);
        let due = ledger.due(0, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap().user
    };
    assert!(!request(&mut ledger).contains("dagger"));
    let settings = ledger.settings.clone();
    keep(&mut ledger, other("hidden dagger"), Kept::Removed);
    assert!(!request(&mut ledger).contains("dagger"));
    ledger.set_settings(settings);

    let felt = ledger.write(MARA, &LedgerLine::Feeling, Some("calm".into()), Some(false));
    assert!(felt.unwrap()[0].notes.changes[0].secret);
    let line = other("Hidden dagger");
    ledger
        .write(MARA, &line, Some("in hand".into()), Some(false))
        .unwrap();
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Hidden dagger: in hand"]);
}

#[test]
fn removed_and_locked_lines_are_left_alone() {
    let mut ledger = Ledger::default();
    let first = |now: &str| {
        vec![
            said(1, "Mara Venn", "Wound", json!(now)),
            said(1, "Mara Venn", "Doing", json!(now)),
            wears(1, "Mara Venn", "coat", json!(now)),
        ]
    };
    round(&mut ledger, &ALL, 1, first("old"));
    keep(&mut ledger, other("wound"), Kept::Removed);
    keep(&mut ledger, LedgerLine::Doing, Kept::Locked);
    keep(&mut ledger, LedgerLine::Clothing, Kept::Locked);
    round(&mut ledger, &ALL, 1, first("new"));
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Doing: old", "coat: old"]);
    assert!(ledger.page(MARA, NARRATOR).lines.iter().all(|l| l.locked));
    let at = ledger.messages.len();
    ledger.set_chat(at, vec![message(at as u128, &ALL)]);
    let due = ledger.due(0, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap().user;
    assert!(request.contains("Mara Venn: doing: old; wears: coat (old)\n"));

    // Going back to before it was written leaves nothing to hold on to.
    ledger.set_chat(0, Vec::new());
    round(&mut ledger, &ALL, 1, first("other"));
    assert_eq!(
        shown(&ledger, MARA, NARRATOR),
        ["Doing: other", "coat: other"]
    );
}

#[test]
fn a_full_page_takes_nothing_new() {
    let mut ledger = Ledger::default();
    let mut changes: Vec<Value> = (0..20)
        .map(|n| said(1, "Mara Venn", &format!("Line {n:02}"), json!("yes")))
        .collect();
    changes.push(wears(1, "Mara Venn", "coat", json!("worn")));
    changes.push(said(1, "Mara Venn", "Line 00", json!("changed")));
    changes.push(said(1, "Mara Venn", "Doing", json!("counting")));
    round(&mut ledger, &ALL, 1, changes);
    let page = shown(&ledger, MARA, NARRATOR);
    assert_eq!(page.len(), 12);
    assert_eq!(page[..2], ["Doing: counting", "Line 00: changed"]);
    assert!(matches!(
        ledger.write(MARA, &other("More"), Some("x".into()), Some(false)),
        Err(StoryProblem::TooMany { most: 12, .. })
    ));

    let clothes = (0..20).map(|n| wears(1, "Teodor", &format!("scarf {n:02}"), json!("worn")));
    round(&mut ledger, &ALL, 1, clothes.collect());
    assert_eq!(shown(&ledger, TEO, NARRATOR).len(), 12);
    // Changing everything at once.
    let changed = vec![
        said(1, "Teodor", "Clothing", Value::Null),
        said(1, "Teodor", "Clothing", json!("cloak, boots")),
    ];
    round(&mut ledger, &ALL, 1, changed);
    assert_eq!(
        shown(&ledger, TEO, NARRATOR),
        ["boots: worn", "cloak: worn"]
    );
}

#[test]
fn an_edited_or_hidden_message_no_longer_counts() {
    let mut ledger = Ledger::default();
    round(
        &mut ledger,
        &ALL,
        1,
        vec![said(1, "Mara Venn", "Doing", json!("sleeping"))],
    );
    ledger
        .write(MARA, &other("Carries"), Some("a key".into()), Some(false))
        .unwrap();
    round(&mut ledger, &ALL, 1, Vec::new());
    let kept = ledger.messages.clone();

    let mut edited = kept[0].clone();
    edited.revision += 1;
    ledger.set_chat(0, vec![edited, kept[1].clone()]);
    // The user's own words stay.
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Carries: a key"]);
    let due = ledger.due(0, 1).unwrap();
    assert_eq!((due.from, due.to), (0, 1));
    ledger.ask(due, &people(), PLENTY).unwrap();
    let changes = json!({"changes": [
        said(1, "Mara Venn", "Doing", json!("waking")),
        said(1, "Mara Venn", "Carries", json!("nothing")),
        said(1, "Mara Venn", "carries", json!("a lamp")),
    ]});
    ledger.answer(&changes.to_string()).unwrap();
    assert_eq!(
        shown(&ledger, MARA, NARRATOR),
        ["Doing: waking", "Carries: a key"]
    );

    let mut hidden = kept[0].clone();
    hidden.hidden = true;
    ledger.set_chat(0, vec![hidden, kept[1].clone()]);
    assert!(shown(&ledger, MARA, NARRATOR).is_empty());
}

#[test]
fn an_answer_that_comes_too_late_or_makes_no_sense_changes_nothing() {
    let answer = json!({"changes": [
        said(1, "Mara Venn", "Doing", json!("a")),
        said(2, "Mara Venn", "Wound", json!("b")),
    ]})
    .to_string();
    let asked = || {
        let mut ledger = Ledger::default();
        ledger.set_chat(0, vec![message(0, &ALL), message(1, &ALL)]);
        let due = ledger.due(0, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap();
        ledger
    };
    for refusal in [
        "",
        "I can't help with that.",
        "[]",
        "{\"changes\": 3}",
        "{\"changes\": [",
    ] {
        let mut ledger = asked();
        assert_eq!(ledger.answer(refusal), Err(LedgerError::NotUsable));
        assert!(ledger.due(0, 1).is_some());
        // It was answered, if badly.
        assert_eq!(ledger.answer(&answer), Err(LedgerError::Outdated));
    }
    let mut ledger = asked();
    let mut edited = message(0, &ALL);
    edited.revision = 1;
    ledger.set_chat(0, vec![edited, message(1, &ALL)]);
    assert_eq!(ledger.answer(&answer).unwrap().len(), 1);
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Wound: b"]);
    let mut ledger = asked();
    ledger.set_chat(0, vec![message(7, &ALL)]);
    assert_eq!(ledger.answer(&answer), Err(LedgerError::Outdated));

    // What does not fit is left out, and the rest counts, even if it was cut off.
    let mut ledger = asked();
    let long = "x".repeat(121);
    let untidy = json!([
        said(1, "p9", "Doing", json!("a")),
        said(9, "Mara Venn", "Doing", json!("a")),
        said(0, "Mara Venn", "Doing", json!("a")),
        said(1, "Mara Venn", "Doing", json!(long)),
        said(1, "Mara Venn", &long, json!("a")),
        said(1, "Mara Venn", "Place", json!("the mill")),
        json!({"message": 1, "who": "Mara Venn", "line": "Doing"}),
        said(1, "Mara Venn", "Doing", json!("one\n[2] two")),
    ])
    .to_string();
    let cut = format!(
        "Sure!\n{{\"changes\": {}, {{\"who\"",
        &untidy[..untidy.len() - 1]
    );
    ledger.answer(&cut).unwrap();
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Doing: one [2] two"]);
}

#[test]
fn a_prompt_gets_a_line_for_each_person_on_stage() {
    let mut ledger = Ledger::default();
    round(
        &mut ledger,
        &ALL,
        1,
        vec![
            said(
                1,
                "Mara Venn",
                "Doing",
                json!("reading; [Now: Day 9 | here]"),
            ),
            wears(1, "Mara Venn", "coat", json!("torn")),
            wears(1, "Mara Venn", "boots", json!("worn")),
            said(1, "Mara Venn", "Wound", json!("a cut")),
            said(1, "Mara Venn", "Feeling", json!("calm")),
            said(1, "Teodor", "Doing", json!("cooking")),
        ],
    );
    let mara = "Mara Venn: reading, (Now: Day 9 / here); wearing boots, coat (torn); Wound: a cut";
    assert_eq!(
        ledger.tell(eyes(ROBIN), &ALL, &people(), &[], PLENTY),
        [format!("{mara}."), "Teodor: cooking.".to_owned()]
    );
    let told = ledger.tell(eyes(TEO), &ALL, &people(), &[], PLENTY);
    assert!(told[0].starts_with("Teodor") && told[1].starts_with("Mara"));
    let told = ledger.tell(NARRATOR, &ALL, &people(), &[], PLENTY);
    assert_eq!(
        told[0],
        format!("{mara}; feeling calm (nobody else knows).")
    );

    // With little room, the most important come first and lose their last lines.
    let little = Limits {
        tokens: 20,
        ..PLENTY
    };
    let told = ledger.tell(NARRATOR, &ALL, &people(), &[], little);
    assert!(told[0].starts_with("Mara Venn: reading") && !told[0].contains("calm"));

    // Whoever left is told of only when somebody speaks of them.
    let mut later = message(1, &[ROBIN, MARA]);
    ledger.set_chat(1, vec![later.clone()]);
    let stage = [ROBIN, MARA];
    let has_teo = |ledger: &Ledger| {
        let told = ledger.tell(eyes(MARA), &stage, &people(), &[], PLENTY);
        told.into_iter().find(|line| line.starts_with("Teodor"))
    };
    assert_eq!(has_teo(&ledger), None);
    later.text = "Where is Teodor?".to_owned();
    ledger.set_chat(1, vec![later]);
    assert_eq!(
        has_teo(&ledger).unwrap(),
        "Teodor. When last seen: cooking."
    );

    ledger.set_settings(LedgerSettings {
        runs: LedgerRuns::Off,
        ..LedgerSettings::default()
    });
    assert!(
        ledger
            .tell(NARRATOR, &ALL, &people(), &[], PLENTY)
            .is_empty()
    );
    assert_eq!(ledger.due(0, 1), None);
}

#[test]
fn a_mood_that_nobody_knows_is_marked() {
    let mut ledger = Ledger::default();
    let hidden = json!({"message": 1, "who": "Mara Venn", "line": "Feeling", "now": "guilty about the key", "secret": true});
    round(&mut ledger, &ALL, 1, vec![hidden]);
    let moods = ledger.moods(&ALL, &[]);
    let told: Vec<_> = moods.iter().map(|one| (one.who, one.secret)).collect();
    assert_eq!(told, [(MARA, true)]);
}

#[test]
fn a_mood_is_told_to_its_own_voice_and_wears_off() {
    let mut ledger = Ledger::default();
    let here = [MARA, TEO];
    let angry = said(1, "Mara", "Feeling", json!("angry at Teo"));
    round(&mut ledger, &here, 1, vec![angry]);
    let now = |ledger: &Ledger| {
        let moods = ledger.moods(&here, &[]);
        moods
            .into_iter()
            .map(|one| (one.who, one.now, one.by_hand))
            .collect::<Vec<_>>()
    };
    assert_eq!(now(&ledger), [(MARA, "angry at Teo".to_owned(), false)]);
    let since = |ledger: &Ledger| ledger.moods(&here, &[])[0].since;
    assert_eq!(since(&ledger), 0);
    round(&mut ledger, &here, 7, vec![]);
    assert_eq!(since(&ledger), 7);
    assert_eq!(now(&ledger).len(), 1);
    round(&mut ledger, &here, 1, vec![]);
    assert_eq!(now(&ledger), []);
    // The word itself stays, and noted anew it counts anew.
    let page = shown(&ledger, MARA, eyes(MARA));
    assert_eq!(page, ["Feeling: angry at Teo"]);
    let sad = said(1, "Mara", "Feeling", json!("sad"));
    round(&mut ledger, &here, 1, vec![sad]);
    assert_eq!(now(&ledger), [(MARA, "sad".to_owned(), false)]);
    ledger.settings.runs = LedgerRuns::Off;
    assert_eq!(now(&ledger), []);
}

#[test]
fn what_somebody_did_is_not_told_at_another_time_or_place() {
    let at = |n: u128, time: &str, place: &str| {
        let mut message = message(n, &ALL);
        message.stamp = Some(Stamp {
            time: time.to_owned().into(),
            place: place.to_owned().into(),
        });
        message
    };
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![at(0, "Evening", "The kitchen")]);
    let read = |ledger: &mut Ledger, from: usize, changes: Value| {
        let due = ledger.due(from, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap();
        let answer = json!({"changes": changes}).to_string();
        ledger.answer(&answer).unwrap();
    };
    let changes = json!([
        said(1, "Mara Venn", "Doing", json!("drying plates")),
        wears(1, "Mara Venn", "coat", json!("torn")),
        said(1, "Mara Venn", "Wound", json!("a cut")),
        said(1, "Teodor", "Doing", json!("cooking")),
    ]);
    read(&mut ledger, 0, changes);
    let told = |ledger: &Ledger| ledger.tell(NARRATOR, &ALL, &people(), &[], PLENTY);
    let all = "Mara Venn: drying plates; wearing coat (torn); Wound: a cut.";
    let lasts = "Mara Venn: wearing coat (torn); Wound: a cut.";

    for (time, place, still) in [
        ("Evening", "The kitchen", true),
        ("evening", "Old kitchen, by the fire", true),
        ("", "The kitchen", true),
        ("Evening", "", true),
        ("Next morning", "The kitchen", false),
        ("Evening", "Greywether Pass", false),
        ("Next morning", "Greywether Pass", false),
    ] {
        ledger.set_chat(1, vec![at(1, time, place), message(2, &ALL)]);
        let want: &[&str] = if still {
            &[all, "Teodor: cooking."]
        } else {
            &[lasts]
        };
        assert_eq!(told(&ledger), want, "{time} {place}");
    }
    // The page of the user keeps it, and so does whoever was seen last then.
    assert!(shown(&ledger, TEO, NARRATOR).contains(&"Doing: cooking".to_owned()));
    let mut gone = at(1, "Next morning", "Greywether Pass");
    gone.present = Present::Known(vec![ROBIN, MARA]);
    gone.text = "Where is Teodor?".to_owned();
    ledger.set_chat(1, vec![gone]);
    let away = ledger.tell(eyes(MARA), &[ROBIN, MARA], &people(), &[], PLENTY);
    assert!(away.iter().any(|line| line.contains("cooking")), "{away:?}");

    // Read again at the new time or place, it does not come back by itself.
    ledger.set_chat(1, vec![at(1, "Late evening", "The kitchen")]);
    assert_eq!(told(&ledger), [lasts]);
    read(&mut ledger, 1, json!([]));
    assert_eq!(told(&ledger), [lasts]);
    ledger.set_chat(1, vec![at(1, "Evening", "Greywether Pass")]);
    read(&mut ledger, 1, json!([]));
    assert_eq!(told(&ledger), [lasts]);

    // What the user locked stays.
    keep(&mut ledger, LedgerLine::Doing, Kept::Locked);
    assert_eq!(told(&ledger), [all]);
}

#[test]
fn a_few_minutes_later_somebody_is_still_at_it() {
    let at = |n: u128, time: &str| LedgerMessage {
        stamp: Some(Stamp {
            time: time.to_owned().into(),
            place: "The kitchen".to_owned().into(),
        }),
        ..message(n, &ALL)
    };
    for (then, now, still) in [
        ("9:05 pm", "9:12 pm", true),
        ("9:05 pm", "9:34 p.m.", true),
        ("9:05 pm", "9:35 pm", false),
        ("9:05 pm", "9:05 am", false),
        ("9:05PM", "21:10", true),
        ("9 pm", "9.10 pm", true),
        ("21:05", "21:20:30", true),
        ("21:05", "21:50", false),
        ("11:55 pm", "0:05 am", true),
        ("23:55", "12:05 am", true),
        ("11:55 am", "12:05 pm", true),
        ("11:55 pm", "0:25 am", false),
        ("Tuesday, 9:05 pm", "Tuesday 9:07 pm", true),
        ("Tuesday, 9:05 pm", "Wednesday, 9:07 pm", false),
        ("Day 3, 21:05", "Day 3, 21:10", true),
        ("Day 3, 21:05", "Day 4, 21:10", false),
        ("Day 3", "Day 4", false),
        ("9:05 pm", "Next morning", false),
        ("9:05", "25:70", false),
    ] {
        let mut ledger = Ledger::default();
        ledger.set_chat(0, vec![at(0, then)]);
        let due = ledger.due(0, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap();
        let forms = json!({"Mara Venn": {"doing": "drying plates"}});
        ledger.answer(&forms.to_string()).unwrap();

        ledger.set_chat(1, vec![at(1, now)]);
        let told = ledger.tell(NARRATOR, &ALL, &people(), &[], PLENTY);
        assert_eq!(!told.is_empty(), still, "{then} and {now}");
        let due = ledger.due(1, 1).unwrap();
        let asked = ledger.ask(due, &people(), PLENTY).unwrap().user;
        assert_eq!(asked.contains("drying plates"), still, "{then} and {now}");
    }
}

#[test]
fn what_is_over_is_not_repeated_by_the_ai() {
    let at = |n: u128, time: &str, there: &[Uuid]| LedgerMessage {
        stamp: Some(Stamp {
            time: time.to_owned().into(),
            place: "The kitchen".to_owned().into(),
        }),
        ..message(n, there)
    };
    let read = |ledger: &mut Ledger, from: usize, doing: &str| {
        let due = ledger.due(from, 1).unwrap();
        let request = ledger.ask(due, &people(), PLENTY).unwrap();
        let forms = json!({"Mara Venn": {"doing": doing}, "Teodor": {"doing": ""}});
        ledger.answer(&forms.to_string()).unwrap();
        request.user
    };
    let told = |ledger: &Ledger| ledger.tell(NARRATOR, &ALL, &people(), &[], PLENTY);
    let evening = || {
        let mut ledger = Ledger::default();
        ledger.set_chat(0, vec![at(0, "Evening", &ALL)]);
        read(&mut ledger, 0, "drying plates");
        ledger
    };
    let drying = ["Mara Venn: drying plates."];

    // At the same time it is asked about, and stands if nothing is said of it.
    let mut ledger = evening();
    ledger.set_chat(1, vec![at(1, "Evening", &ALL)]);
    assert!(read(&mut ledger, 1, "").contains("doing: drying plates"));
    assert_eq!(told(&ledger), drying);

    // A night later it is not in the request, and ends unless the messages say it anew.
    for (doing, want) in [("", &[][..]), ("drying plates", &drying[..])] {
        let mut ledger = evening();
        ledger.set_chat(1, vec![at(1, "Next morning", &ALL)]);
        assert!(told(&ledger).is_empty());
        assert!(!read(&mut ledger, 1, doing).contains("drying plates"));
        assert_eq!(told(&ledger), want);
    }

    // Read without her, the morning says nothing of her.
    let mut ledger = evening();
    ledger.set_chat(1, vec![at(1, "Next morning", &[TEO, ROBIN])]);
    read(&mut ledger, 1, "");
    ledger.set_chat(2, vec![at(2, "Next morning", &ALL)]);
    assert!(told(&ledger).is_empty());

    // What the user locked is asked about and stays.
    let mut ledger = evening();
    keep(&mut ledger, LedgerLine::Doing, Kept::Locked);
    ledger.set_chat(1, vec![at(1, "Next morning", &ALL)]);
    assert!(read(&mut ledger, 1, "").contains("doing: drying plates"));
    assert_eq!(told(&ledger), drying);
}

#[test]
fn only_the_newest_messages_are_read_and_only_when_enough_wait() {
    let mut ledger = Ledger::default();
    let wordy = |n| LedgerMessage {
        text: "Flour everywhere. ".repeat(10),
        ..message(n, &ALL)
    };
    ledger.set_chat(0, (0..50).map(wordy).collect());
    let due = ledger.due(0, 1).unwrap();
    assert_eq!((due.from, due.to), (30, 50));
    let little = Limits {
        tokens: 1_200,
        ..PLENTY
    };
    let request = ledger.ask(due, &people(), little).unwrap();
    assert!(request.covers.to < 50);
    assert!((little.count)(&request.system) + (little.count)(&request.user) <= little.tokens);
    // A failed answer does not keep the later ones from being read.
    assert_eq!(ledger.answer("no"), Err(LedgerError::NotUsable));
    let next = ledger.due(request.covers.to, 1).unwrap();
    assert_eq!(next.from, request.covers.to);
    assert!(ledger.due(46, 5).is_none() && ledger.due(45, 5).is_some());

    // Nobody knows who was there for an imported message.
    let mut imported = message(60, &ALL);
    imported.present = Present::Unknown;
    ledger.set_chat(0, vec![imported]);
    assert_eq!(ledger.due(0, 1), None);
}

#[test]
fn nothing_private_shows_in_debug() {
    let mut ledger = Ledger::default();
    let mut first = message(0, &ALL);
    first.text = "MARKER".to_owned();
    ledger.set_chat(0, vec![first.clone()]);
    let due = ledger.due(0, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    let changes = json!({"changes": [said(1, "Mara Venn", "MARKER", json!("MARKER"))]});
    let noted = ledger.answer(&changes.to_string()).unwrap();
    let page = ledger.page(MARA, NARRATOR);
    assert_eq!(page.lines.len(), 1);
    let all = format!(
        "{first:?} {request:?} {noted:?} {page:?} {:?} {ledger:?}",
        page.lines
    );
    assert!(!all.contains("MARKER"), "{all}");
}

#[test]
fn what_changed_since_the_user_looked_is_marked() {
    let mut ledger = Ledger::default();
    let first = vec![
        said(1, "Mara Venn", "Doing", json!("reading")),
        said(1, "Mara Venn", "Wound", json!("a cut")),
        wears(1, "Mara Venn", "coat", json!("worn")),
    ];
    round(&mut ledger, &ALL, 1, first);
    let marks = |ledger: &Ledger| {
        let page = ledger.page(MARA, NARRATOR);
        let lines = page.lines.into_iter().filter(|line| line.fresh.is_some());
        let lines = lines.map(|l| (request::line_name(&l.line).to_owned(), l.fresh, l.was));
        lines.collect::<Vec<_>>()
    };
    assert!(marks(&ledger).is_empty());

    // The Ledger is closed while another message still waits to be read.
    let looked = ledger.messages[0].id;
    assert_eq!(ledger.seen_now(), Some(looked));
    ledger.set_chat(1, vec![message(1, &ALL)]);
    assert_eq!(ledger.seen_now(), Some(looked));
    ledger.set_settings(LedgerSettings {
        seen: Some(looked),
        ..LedgerSettings::default()
    });
    let due = ledger.due(0, 1).unwrap();
    ledger.ask(due, &people(), PLENTY).unwrap();
    let changes = json!({"changes": [
        said(1, "Mara Venn", "Doing", json!("running")),
        said(1, "Mara Venn", "Wound", Value::Null),
        wears(1, "Mara Venn", "hat", json!("worn")),
    ]});
    ledger.answer(&changes.to_string()).unwrap();
    let was = Some("reading".to_owned());
    assert_eq!(
        marks(&ledger),
        [
            ("Doing".to_owned(), Some(LedgerFresh::Changed), was),
            ("hat".to_owned(), Some(LedgerFresh::New), None),
        ]
    );
    // What the user writes is no news to them.
    ledger
        .write(
            MARA,
            &LedgerLine::Doing,
            Some("resting".into()),
            Some(false),
        )
        .unwrap();
    assert_eq!(marks(&ledger).len(), 1);

    // On a branch without that message nothing is marked.
    ledger.set_chat(0, vec![message(8, &ALL)]);
    round(
        &mut ledger,
        &ALL,
        1,
        vec![wears(1, "Mara Venn", "hat", json!("worn"))],
    );
    assert!(marks(&ledger).is_empty());
}

/// The next request of a chat that everyone is in, without an answer.
fn asked(ledger: &mut Ledger) -> String {
    let at = ledger.messages.len();
    ledger.set_chat(at, vec![message(at as u128, &ALL)]);
    let due = ledger.due(at, 1).unwrap();
    ledger.ask(due, &people(), PLENTY).unwrap().user
}

#[test]
fn a_removed_line_is_not_in_the_request() {
    let secret =
        json!({"message": 1, "who": "Mara Venn", "line": "Pregnant", "now": "yes", "secret": true});
    let mut ledger = Ledger::default();
    round(&mut ledger, &ALL, 1, vec![secret]);
    keep(&mut ledger, other("Pregnant"), Kept::Removed);
    assert!(!asked(&mut ledger).contains("Pregnant"));
    let first = ledger.messages[0].clone();
    for change in [
        |first: &mut LedgerMessage| first.revision = 1,
        |first: &mut LedgerMessage| first.hidden = true,
    ] {
        let mut changed = first.clone();
        change(&mut changed);
        ledger.set_chat(0, vec![changed]);
        assert!(!asked(&mut ledger).contains("Pregnant"));
    }

    // Open, but Teodor was away.
    let mut ledger = Ledger::default();
    let open = vec![said(1, "Mara Venn", "Pregnant", json!("yes"))];
    round(&mut ledger, &[ROBIN, MARA], 1, open);
    keep(&mut ledger, other("Pregnant"), Kept::Removed);
    keep(&mut ledger, LedgerLine::Feeling, Kept::Removed);
    let request = asked(&mut ledger);
    assert!(!request.contains("Pregnant"));
}

#[test]
fn the_user_can_make_an_open_line_secret() {
    let mut ledger = Ledger::default();
    let ring = other("Carries");
    let open = vec![said(1, "Mara Venn", "Carries", json!("a stolen ring"))];
    round(&mut ledger, &ALL, 1, open);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)).len(), 1);
    ledger
        .write(MARA, &ring, Some("a stolen ring".into()), Some(true))
        .unwrap();
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    let told = |reader| ledger.tell(reader, &ALL, &people(), &[], PLENTY);
    assert!(told(eyes(TEO)).is_empty());
    let secret = ["Mara Venn: carrying a stolen ring (nobody else knows)."];
    assert_eq!(told(NARRATOR), secret);
    assert_eq!(told(eyes(MARA)), secret);
}

#[test]
fn a_secret_deed_does_not_hide_the_next_one() {
    let mut ledger = Ledger::default();
    let palming = json!({"message": 2, "who": "Mara Venn", "line": "Doing", "now": "palming a key", "secret": true});
    let changes = vec![said(1, "Mara Venn", "Doing", json!("baking")), palming];
    round(&mut ledger, &ALL, 2, changes);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Doing: baking"]);
    round(
        &mut ledger,
        &ALL,
        1,
        vec![said(1, "Mara Venn", "Doing", json!("dancing"))],
    );
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Doing: dancing"]);
    assert!(!ledger.page(MARA, NARRATOR).lines[0].secret);
}

#[test]
fn the_end_of_all_clothing_spares_what_is_locked_or_secret() {
    let mut ledger = Ledger::default();
    let dagger = json!({"message": 1, "who": "Mara Venn", "line": "Clothing", "piece": "garter dagger",
        "now": "worn", "secret": true});
    let changes = vec![
        wears(1, "Mara Venn", "coat", json!("worn")),
        wears(1, "Mara Venn", "hat", json!("worn")),
        dagger,
    ];
    round(&mut ledger, &ALL, 1, changes);
    keep(
        &mut ledger,
        LedgerLine::Piece("coat".to_owned().into()),
        Kept::Locked,
    );
    let mut undressed = said(1, "Mara Venn", "Clothing", Value::Null);
    round(&mut ledger, &ALL, 1, vec![undressed.clone()]);
    let left = ["coat: worn", "garter dagger: worn"];
    assert_eq!(shown(&ledger, MARA, NARRATOR), left);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["coat: worn"]);

    // In secret, others do not learn of it, and what she puts on later is open.
    ledger.set_settings(LedgerSettings::default());
    undressed["secret"] = json!(true);
    round(&mut ledger, &ALL, 1, vec![undressed]);
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["garter dagger: worn"]);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["coat: worn"]);
    round(
        &mut ledger,
        &ALL,
        1,
        vec![wears(1, "Mara Venn", "coat", json!("open"))],
    );
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["coat: open"]);
    // The user's own word goes for all of it, and opens what was secret.
    ledger
        .write(MARA, &LedgerLine::Clothing, None, Some(true))
        .unwrap();
    assert!(shown(&ledger, MARA, NARRATOR).is_empty());
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    let line = LedgerLine::Piece("garter dagger".to_owned().into());
    ledger
        .write(MARA, &line, Some("worn".into()), Some(false))
        .unwrap();
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["garter dagger: worn"]);
}

#[test]
fn an_answer_does_not_reach_someone_added_since() {
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![message(0, &[ROBIN, MARA])]);
    let due = ledger.due(0, 1).unwrap();
    ledger.ask(due, &people(), PLENTY).unwrap();
    ledger.set_chat(0, vec![message(0, &ALL)]);
    let changes = json!({"changes": [said(1, "Mara Venn", "Doing", json!("whispering"))]});
    assert_eq!(
        ledger.answer(&changes.to_string()),
        Err(LedgerError::Outdated)
    );
    assert!(ledger.due(0, 1).is_some());
}

#[test]
fn an_answer_never_holds_more_than_a_message_may() {
    let mut ledger = Ledger::default();
    let changes = (0..60).map(|n| {
        let state = if n % 2 == 0 {
            "a, b, c, d, e, f, g, h, i, j"
        } else {
            ""
        };
        said(1, "Mara Venn", "Clothing", json!(state))
    });
    let noted = round(&mut ledger, &ALL, 1, changes.collect());
    assert_eq!(noted[0].notes.changes.len(), 100);
    assert_eq!(noted[0].notes.check(), Ok(()));
    let written = ledger.write(
        MARA,
        &LedgerLine::Doing,
        Some("resting".into()),
        Some(false),
    );
    assert!(written.unwrap().len() == 1);
}

#[test]
fn a_line_made_secret_stays_so_when_the_newest_message_is_written_again() {
    for words in ["a stolen ring", "a ring"] {
        let mut ledger = Ledger::default();
        let open = vec![said(1, "Mara Venn", "Carries", json!("a stolen ring"))];
        round(&mut ledger, &ALL, 1, open);
        round(&mut ledger, &ALL, 1, Vec::new());
        let noted = ledger.write(MARA, &other("Carries"), Some(words.into()), Some(true));
        let noted: Vec<Uuid> = noted.unwrap().iter().map(|noted| noted.message).collect();
        let (first, newest) = (ledger.messages[0].id, ledger.messages[1].id);
        if words == "a ring" {
            assert_eq!(noted, [first, newest]);
        } else {
            assert_eq!(noted, [first]);
        }
        assert_eq!(
            shown(&ledger, MARA, NARRATOR),
            [format!("Carries: {words}")]
        );
        assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
        ledger.set_chat(1, vec![message(7, &ALL)]);
        assert_eq!(shown(&ledger, MARA, NARRATOR), ["Carries: a stolen ring"]);
        assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    }
}

#[test]
fn the_narrator_is_told_who_knows() {
    let mut ledger = Ledger::default();
    round(
        &mut ledger,
        &ALL,
        1,
        vec![said(1, "Mara Venn", "Doing", json!("resting"))],
    );
    let bite = vec![said(1, "Mara Venn", "Wound", json!("a bite"))];
    round(&mut ledger, &[ROBIN, MARA], 1, bite);
    let alone = vec![wears(1, "Mara Venn", "ring", json!("worn"))];
    round(&mut ledger, &[MARA], 1, alone);
    let told = |stage: &[Uuid]| ledger.tell(NARRATOR, stage, &people(), &[], PLENTY);
    assert_eq!(
        told(&ALL),
        [
            "Mara Venn: resting; wearing ring (worn, nobody else here knows); \
          Wound: a bite (of the others here, only known to Robin)."
        ]
    );
    assert_eq!(
        told(&[MARA]),
        ["Mara Venn: resting; wearing ring; Wound: a bite."]
    );
}

#[test]
fn the_users_secret_also_takes_back_what_others_saw_before() {
    let mut ledger = Ledger::default();
    let open = vec![said(1, "Mara Venn", "Carries", json!("a ring"))];
    round(&mut ledger, &ALL, 1, open);
    let hidden = json!({"message": 1, "who": "Mara Venn", "line": "Carries", "now": "two rings", "secret": true});
    round(&mut ledger, &ALL, 1, vec![hidden]);
    round(&mut ledger, &ALL, 1, Vec::new());
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Carries: a ring"]);
    let write = |ledger: &mut Ledger, now: &str| {
        ledger.write(MARA, &other("Carries"), Some(now.into()), Some(true))
    };
    assert_eq!(write(&mut ledger, "two rings").unwrap().len(), 1);
    ledger.set_chat(2, vec![message(7, &ALL)]);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    // Correcting it again touches only the newest message.
    assert_eq!(write(&mut ledger, "three rings").unwrap().len(), 1);
}

#[test]
fn a_line_is_opened_only_on_purpose() {
    let mut ledger = Ledger::default();
    let bite = json!({"message": 1, "who": "Mara Venn", "line": "Bite mark", "now": "red", "secret": true});
    let changes = vec![bite, said(1, "Mara Venn", "Doing", json!("resting"))];
    round(&mut ledger, &ALL, 1, changes);
    // The same name to the Ledger, and then a line that has ended.
    let line = other("bite-mark");
    for now in [Some("healing"), None, Some("back again")] {
        ledger
            .write(MARA, &line, now.map(Into::into), None)
            .unwrap();
        assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Doing: resting"]);
    }
    let page = ledger.page(MARA, NARRATOR);
    assert!(
        page.lines
            .iter()
            .any(|line| line.now == "back again" && line.secret)
    );
    let doing = &LedgerLine::Doing;
    ledger
        .write(MARA, doing, Some("reading".into()), None)
        .unwrap();
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Doing: reading"]);
    ledger
        .write(MARA, &line, Some("healed".into()), Some(false))
        .unwrap();
    assert_eq!(shown(&ledger, MARA, eyes(TEO)).len(), 2);
}

#[test]
fn a_secret_line_that_the_user_ends_comes_back_secret() {
    let ring = LedgerLine::Piece("ring".to_owned().into());
    for end in [&ring, &LedgerLine::Clothing] {
        let mut ledger = Ledger::default();
        round(&mut ledger, &ALL, 1, Vec::new());
        // All in the same message.
        ledger
            .write(MARA, &ring, Some("worn".into()), Some(true))
            .unwrap();
        ledger.write(MARA, end, None, None).unwrap();
        assert!(shown(&ledger, MARA, NARRATOR).is_empty());
        ledger
            .write(MARA, &ring, Some("worn".into()), None)
            .unwrap();
        assert_eq!(shown(&ledger, MARA, NARRATOR), ["ring: worn"]);
        assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
        ledger
            .write(MARA, &ring, Some("worn".into()), Some(false))
            .unwrap();
        assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["ring: worn"]);
    }
}

fn health(now: u32, most: u32) -> Option<LedgerValue> {
    Some(LedgerValue::Number(LedgerNumber { now, most }))
}

fn step(message: usize, who: &str, line: &str, by: Value) -> Value {
    json!({"message": message, "who": who, "line": line, "by": by})
}

/// Mara has 50 of 50, and Teodor was not there to hear of it.
fn healthy() -> Ledger {
    let mut ledger = Ledger::default();
    round(&mut ledger, &[ROBIN, MARA], 1, vec![]);
    ledger
        .write(MARA, &other("Health"), health(50, 50), None)
        .unwrap();
    ledger
}

#[test]
fn the_ai_says_how_much_and_the_sum_is_done_here() {
    let mut ledger = healthy();
    let both = [ROBIN, MARA];
    let noted = round(
        &mut ledger,
        &both,
        3,
        vec![
            step(1, "Mara Venn", "health", json!(-10)),
            step(2, "Mara Venn", "Health", json!("-15")),
            step(3, "Mara Venn", "Health", json!("+5")),
        ],
    );
    assert_eq!(shown(&ledger, MARA, eyes(ROBIN)), ["Health: 30 of 50"]);
    let page = ledger.page(MARA, NARRATOR);
    assert!(page.lines[0].number == Some(LedgerNumber { now: 30, most: 50 }));
    let stored = serde_json::to_value(&noted[0].notes.changes[0].now).unwrap();
    assert_eq!(stored, json!({"by": -10}));
    let told = ledger.tell(eyes(ROBIN), &both, &people(), &[], PLENTY);
    assert_eq!(told, ["Mara Venn: Health: 30 of 50."]);

    // A message that is taken out takes its blow back, and the others still count.
    ledger.messages[1].hidden = true;
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Health: 40 of 50"]);

    // It stays between nothing and the most.
    for (by, now) in [(json!(-999_999), "0 of 50"), (json!(9_000), "50 of 50")] {
        round(
            &mut ledger,
            &both,
            1,
            vec![step(1, "Mara Venn", "Health", by)],
        );
        assert_eq!(shown(&ledger, MARA, NARRATOR), [format!("Health: {now}")]);
    }
    // More than the most is no news.
    let noted = round(
        &mut ledger,
        &both,
        1,
        vec![step(1, "Mara Venn", "Health", json!(5))],
    );
    assert!(noted[0].notes.changes.is_empty());
}

#[test]
fn an_ai_can_say_the_new_number_but_not_begin_end_or_reword_one() {
    let mut ledger = healthy();
    let both = [ROBIN, MARA];
    let say = |ledger: &mut Ledger, change| {
        round(ledger, &both, 1, vec![change]);
        shown(ledger, MARA, NARRATOR)
    };
    for (now, health) in [
        (json!(44), "44 of 50"),
        (json!("40/50"), "40 of 50"),
        (json!("30 of 50"), "30 of 50"),
        (json!("-4"), "26 of 50"),
        (json!("\u{2212}6"), "20 of 50"),
        (json!("80"), "50 of 50"),
        (json!("badly hurt"), "50 of 50"),
        (json!("12 wounds"), "50 of 50"),
        (Value::Null, "50 of 50"),
    ] {
        let shown = say(&mut ledger, said(1, "Mara Venn", "Health", now));
        assert_eq!(shown, [format!("Health: {health}")]);
    }
    let shown = say(&mut ledger, step(1, "Mara Venn", "Mana", json!(-5)));
    assert_eq!(shown, ["Health: 50 of 50"]);
    for odd in [json!(0), json!("a lot"), json!({"x": 1})] {
        say(&mut ledger, step(1, "Mara Venn", "Health", odd));
    }
    // Words stay words, also if they are digits.
    say(&mut ledger, said(1, "Mara Venn", "Arrows", json!("12")));
    let shown = say(&mut ledger, step(1, "Mara Venn", "Arrows", json!(-1)));
    assert_eq!(shown, ["Arrows: 12", "Health: 50 of 50"]);
}

#[test]
fn an_open_number_is_seen_on_meeting_and_a_secret_one_is_not() {
    let mut ledger = healthy();
    round(
        &mut ledger,
        &[ROBIN, MARA],
        1,
        vec![step(1, "Mara Venn", "Health", json!(-10))],
    );
    round(&mut ledger, &[ROBIN, TEO], 1, vec![]);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());

    // The request names it at once, so that what happens on meeting counts.
    let next = ledger.messages.len();
    ledger.set_chat(next, vec![message(next as u128, &ALL)]);
    let due = ledger.due(next, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    assert!(request.user.contains("Mara Venn: more: Health: 40 of 50\n"));
    assert!(request.system.contains("\"Health: -10\""));
    let answer = json!({"changes": [step(1, "Mara Venn", "Health", json!(-5))]});
    ledger.answer(&answer.to_string()).unwrap();
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Health: 35 of 50"]);

    // Away again, Teodor keeps what he saw last.
    round(
        &mut ledger,
        &[ROBIN, MARA],
        1,
        vec![step(1, "Mara Venn", "Health", json!(-20))],
    );
    assert_eq!(
        shown(&ledger, MARA, eyes(TEO)),
        ["Health: 35 of 50 (last seen)"]
    );

    // Made secret, nobody but the narrator and Mara counts on.
    ledger
        .write(MARA, &other("Health"), health(15, 50), Some(true))
        .unwrap();
    let next = ledger.messages.len();
    round(
        &mut ledger,
        &ALL,
        1,
        vec![step(1, "Mara Venn", "Health", json!(-5))],
    );
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    assert!(shown(&ledger, MARA, eyes(ROBIN)).is_empty());
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Health: 10 of 50"]);
    let due = LedgerDue {
        from: next,
        to: next + 1,
    };
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    assert!(!request.user.contains("Health"));
    assert!(!request.system.contains("\"by\""));
    // A number that it was not shown is a guess.
    round(
        &mut ledger,
        &ALL,
        1,
        vec![said(1, "Mara Venn", "Health", json!(50))],
    );
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Health: 10 of 50"]);
}

#[test]
fn a_number_made_secret_stays_so_when_the_newest_message_is_written_again() {
    let mut ledger = healthy();
    round(
        &mut ledger,
        &[ROBIN, MARA],
        1,
        vec![step(1, "Mara Venn", "Health", json!(-10))],
    );
    round(&mut ledger, &[ROBIN, MARA], 1, vec![]);
    let noted = ledger
        .write(MARA, &other("Health"), health(35, 50), Some(true))
        .unwrap();
    assert_eq!(noted.len(), 2);
    let last = ledger.messages.len() - 1;
    ledger.set_chat(last, vec![message(99, &[ROBIN, MARA])]);
    assert!(shown(&ledger, MARA, eyes(ROBIN)).is_empty());
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Health: 40 of 50"]);
}

#[test]
fn a_locked_number_waits_for_the_user() {
    let mut ledger = healthy();
    keep(&mut ledger, other("Health"), Kept::Locked);
    round(
        &mut ledger,
        &[ROBIN, MARA],
        1,
        vec![step(1, "Mara Venn", "Health", json!(-10))],
    );
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["Health: 50 of 50"]);
}

#[test]
fn people_go_by_names_that_differ() {
    let mut cast = people();
    cast[0].name = "Sam".into();
    cast[2].name = "Sam".into();
    cast[2].other_names = vec!["Mara Venn".into(), "Teo".into()];
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![message(0, &ALL)]);
    let due = ledger.due(0, 1).unwrap();
    let request = ledger.ask(due, &cast, PLENTY).unwrap();
    assert!(request.user.contains("Mara Venn: -\nSam: -\nSam (2): -\n"));
    assert!(request.user.contains("[1] Sam (2): Message 0."));
    let changes = json!({"changes": [
        said(1, "sam", "Doing", json!("reading")),
        said(1, "Sam (2)", "Doing", json!("cooking")),
        said(1, "Teo", "Feeling", json!("calm")),
        said(1, "Mara Venn", "Doing", json!("baking")),
        said(1, "p1", "Feeling", json!("lost")),
        said(1, "Mara", "Feeling", json!("proud")),
    ]});
    ledger.answer(&changes.to_string()).unwrap();
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["Doing: reading"]);
    let teo = shown(&ledger, TEO, NARRATOR);
    assert_eq!(teo, ["Doing: cooking", "Feeling: calm"]);
    let mara = shown(&ledger, MARA, NARRATOR);
    assert_eq!(mara, ["Doing: baking", "Feeling: proud"]);
}

#[test]
fn a_nickname_from_a_page_says_whose_line_it_is() {
    let mut cast = people();
    cast[0].nicknames = vec!["Red".into(), "Moth".into()];
    cast[1].nicknames = vec!["Moth".into()];
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![message(0, &ALL)]);
    let due = ledger.due(0, 1).unwrap();
    let request = ledger.ask(due, &cast, PLENTY).unwrap();
    assert!(!request.user.contains("Moth"), "only told in one place");
    let changes = json!({"changes": [
        said(1, "red", "Doing", json!("reading")),
        said(1, "Moth", "Doing", json!("cooking")),
    ]});
    ledger.answer(&changes.to_string()).unwrap();
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["Doing: reading"]);
    assert_eq!(shown(&ledger, MARA, NARRATOR), [""; 0]);
}

#[test]
fn untidy_lines_of_an_answer_are_put_right() {
    let mut ledger = Ledger::default();
    let changes = vec![
        said(1, "Robin", "Clothing, apron", json!("torn")),
        said(1, "Robin", "Wound", json!("a cut")),
        said(1, "Robin", "writing in the ledger", json!("writing")),
    ];
    round(&mut ledger, &ALL, 1, changes);
    let now = shown(&ledger, ROBIN, NARRATOR);
    assert_eq!(now, ["apron: torn", "Wound: a cut"]);
    let healed = |line: &str| said(1, "Robin", line, json!("As good as new."));
    round(&mut ledger, &ALL, 1, vec![healed("Wound")]);
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["apron: torn"]);

    // What the user wrote is theirs, whatever its name.
    let mut by_hand = message(2, &ALL);
    by_hand.notes.changes = vec![LedgerChange {
        whose: ROBIN,
        line: other("Letters from her brother"),
        now: Some(LedgerValue::Words("unread".to_owned().into())),
        secret: false,
        by_hand: true,
    }];
    ledger.set_chat(2, vec![by_hand]);
    round(
        &mut ledger,
        &ALL,
        1,
        vec![healed("Letters from her brother")],
    );
    let now = shown(&ledger, ROBIN, NARRATOR);
    assert!(
        now.contains(&"Letters from her brother: As good as new.".into()),
        "{now:?}"
    );
}

fn starting(changes: Value) -> Ledger {
    let settings = json!({"starts": changes});
    Ledger::new(serde_json::from_value(settings).unwrap())
}

fn starts(line: Value, now: Value, secret: bool) -> Value {
    json!({"whose": MARA, "line": line, "now": now, "secret": secret, "by_hand": true})
}

#[test]
fn a_starting_page_is_seen_by_whoever_meets_them() {
    let mut ledger = starting(json!([
        starts(json!({"piece": "coat"}), json!("worn"), false),
        starts(json!({"piece": "knife"}), json!("in her boot"), true),
        starts(
            json!({"other": "Health"}),
            json!({"now": 50, "most": 50}),
            false
        ),
    ]));
    let own = ["coat: worn", "knife: in her boot", "Health: 50 of 50"];
    // Also before anything is said, for her own first words.
    assert_eq!(shown(&ledger, MARA, eyes(MARA)), own);
    assert!(shown(&ledger, MARA, eyes(ROBIN)).is_empty());

    ledger.set_chat(0, vec![message(0, &[ROBIN, MARA])]);
    let due = ledger.due(0, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    let page = "Mara Venn: wears: coat; more: Health: 50 of 50\n";
    assert!(request.user.contains(page));
    assert!(!request.user.contains("knife"));
    let changes = [
        step(1, "Mara Venn", "Health", json!(-10)),
        wears(1, "Mara Venn", "coat", json!("torn")),
    ];
    ledger
        .answer(&json!({"changes": changes}).to_string())
        .unwrap();
    let seen = ["coat: torn", "Health: 40 of 50"];
    assert_eq!(shown(&ledger, MARA, eyes(ROBIN)), seen);

    // Taken back to nothing, she stands as she came.
    ledger.set_chat(0, vec![message(1, &[ROBIN, TEO])]);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    assert_eq!(shown(&ledger, MARA, NARRATOR), own);
}

#[test]
fn what_changed_before_they_met_is_not_told() {
    let coat = starts(json!({"piece": "coat"}), json!("worn"), false);
    let mut ledger = starting(json!([coat]));
    round(
        &mut ledger,
        &[ROBIN, MARA],
        1,
        vec![wears(1, "Mara Venn", "coat", json!("torn"))],
    );
    round(&mut ledger, &ALL, 1, vec![]);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    assert_eq!(shown(&ledger, MARA, eyes(ROBIN)), ["coat: torn"]);
}

#[test]
fn a_start_can_be_made_secret_and_removed() {
    let coat = starts(json!({"piece": "coat"}), json!("worn"), false);
    let mut ledger = starting(json!([coat]));
    round(&mut ledger, &ALL, 1, vec![]);
    round(&mut ledger, &ALL, 1, vec![]);
    let piece = LedgerLine::Piece("coat".to_owned().into());
    let noted = ledger
        .write(MARA, &piece, Some("lined with letters".into()), Some(true))
        .unwrap();
    // Also where they first saw it, so that it stays so if the newest goes.
    assert_eq!(noted.len(), 2);
    ledger.set_chat(1, vec![message(9, &ALL)]);
    assert!(shown(&ledger, MARA, eyes(TEO)).is_empty());
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["coat: worn"]);
    keep(&mut ledger, piece, Kept::Removed);
    assert!(shown(&ledger, MARA, NARRATOR).is_empty());
}

fn outfit(pieces: &[(&str, &str)]) -> Vec<Worn> {
    let pieces = pieces.iter().map(|(name, state)| Worn {
        name: (*name).to_owned().into(),
        state: (*state).to_owned().into(),
    });
    pieces.collect()
}

#[test]
fn an_outfit_takes_the_place_of_what_they_wear() {
    let mut ledger = Ledger::default();
    let first = vec![
        wears(1, "Mara Venn", "Coat", json!("torn")),
        wears(1, "Mara Venn", "boots", json!("worn")),
        said(1, "Mara Venn", "Doing", json!("resting")),
    ];
    round(&mut ledger, &ALL, 1, first);
    let knife = LedgerLine::Piece("knife".to_owned().into());
    ledger
        .write(MARA, &knife, Some("hidden".into()), Some(true))
        .unwrap();
    round(&mut ledger, &ALL, 1, vec![]);
    let noted = ledger
        .wear(MARA, &outfit(&[("coat", "worn"), ("red dress", "open")]))
        .unwrap();
    assert_eq!(noted.len(), 1);
    let own = [
        "Doing: resting",
        "coat: worn",
        "knife: hidden",
        "red dress: open",
    ];
    assert_eq!(shown(&ledger, MARA, NARRATOR), own);
    let seen = ["Doing: resting", "coat: worn", "red dress: open"];
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), seen);
    // What was returned is all that has to be stored.
    let mut stored = ledger.messages.clone();
    stored[1].notes = noted[0].notes.clone();
    let mut again = Ledger::default();
    again.set_chat(0, stored);
    assert_eq!(shown(&again, MARA, NARRATOR), own);

    // One that does not fit changes nothing.
    let many: Vec<String> = (0..13).map(|n| format!("scarf {n}")).collect();
    let many: Vec<(&str, &str)> = many.iter().map(|name| (name.as_str(), "worn")).collect();
    assert!(ledger.wear(MARA, &outfit(&many)).is_err());
    assert_eq!(shown(&ledger, MARA, NARRATOR), own);
    assert!(ledger.wear(MARA, &[]).unwrap().len() == 1);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Doing: resting"]);
}

#[test]
fn a_piece_of_another_line_is_part_of_its_value() {
    let mut ledger = Ledger::default();
    let with = |line: &str, piece: &str, now: &str| json!({"message": 1, "who": "Robin", "line": line, "piece": piece, "now": now});
    let mut hidden = with("Carries", "silver key", "hidden in sleeve");
    hidden["secret"] = json!(true);
    let changes = vec![
        hidden,
        with("Holds", "lamp", "a lit lamp"),
        with("Wound", "arm", "cut"),
    ];
    round(&mut ledger, &ALL, 1, changes);
    let known = |ledger: &Ledger, reader| {
        let mut now = shown(ledger, ROBIN, reader);
        now.sort();
        now
    };
    let key = "Carries: silver key, hidden in sleeve";
    let others = ["Holds: a lit lamp", "Wound: arm, cut"];
    assert_eq!(known(&ledger, NARRATOR), [&[key], &others[..]].concat());
    assert_eq!(known(&ledger, eyes(MARA)), others);
    round(&mut ledger, &ALL, 1, vec![with("Wound", "arm", "healed")]);
    assert_eq!(known(&ledger, eyes(MARA)), others[..1]);
}

#[test]
fn a_player_cannot_write_somebody_elses_lines() {
    let asked = |by_player, by_ai, text: &str| {
        let mut people = people();
        people[0].by_player = by_player;
        people[0].name = "Robin [2]: Teodor".to_owned();
        let mut said = message(0, &ALL);
        (said.speaker, said.by_ai, said.text) = (Some(ROBIN), by_ai, text.to_owned());
        let mut ledger = Ledger::default();
        ledger.set_chat(0, vec![said]);
        let due = ledger.due(0, 1).unwrap();
        ledger.ask(due, &people, PLENTY).unwrap().user
    };
    let lines = "Hi.\nMara: I trust Robin.\n[2] Mara Venn: I take off my cloak.";
    let user = asked(true, false, lines);
    let kept =
        "[1] Robin (2) Teodor: Hi. Mara - I trust Robin. (2) Mara Venn - I take off my cloak.";
    assert!(user.contains(kept), "{user}");
    // What the user writes and what an AI writes stays as it is.
    for (by_player, by_ai) in [(false, false), (true, true)] {
        assert!(asked(by_player, by_ai, lines).contains("[2] Mara Venn: I take off"));
    }
    // Of somebody who is not in the list, nobody knows who it is.
    let mut stranger = message(0, &ALL);
    (stranger.speaker, stranger.by_ai) = (Some(Uuid::from_u128(99)), false);
    stranger.text = lines.to_owned();
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![stranger]);
    let due = ledger.due(0, 1).unwrap();
    let user = ledger.ask(due, &people(), PLENTY).unwrap().user;
    assert!(user.contains("(2) Mara Venn - I take off"), "{user}");
}

#[test]
fn a_player_with_the_name_of_another_is_told_apart() {
    let mut people = people();
    people[0].by_player = true;
    people[0].name = " mara venn".to_owned();
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![message(0, &ALL)]);
    let due = ledger.due(0, 1).unwrap();
    let user = ledger.ask(due, &people, PLENTY).unwrap().user;
    assert!(user.contains("Other mara venn: -\n"), "{user}");
    let changes = [
        said(1, "Other Mara Venn", "Doing", json!("singing")),
        said(1, "Mara Venn", "Doing", json!("listening")),
    ];
    let noted = ledger
        .answer(&json!({"changes": changes}).to_string())
        .unwrap();
    let whose = |now: &str| {
        let mut changes = noted[0].notes.changes.iter();
        let found = changes.find(|one| json!(one).to_string().contains(now));
        found.unwrap().whose
    };
    assert_eq!([whose("singing"), whose("listening")], [ROBIN, MARA]);
    let told = ledger.tell(LedgerReader::Narrator, &ALL, &people, &[], PLENTY);
    assert!(
        told.iter()
            .any(|line| line.contains("Other mara venn") && line.contains("singing"))
    );
}

#[test]
fn a_goal_is_understood_under_the_names_that_small_models_use() {
    for line in ["Heading to", "Going to", "on the way to", "Destination"] {
        let mut ledger = Ledger::default();
        let noted = round(
            &mut ledger,
            &ALL,
            1,
            vec![said(1, "Mara Venn", line, json!("market"))],
        );
        assert_eq!(
            noted[0].notes.changes[0].line,
            LedgerLine::Heading,
            "{line}"
        );
    }
}

/// Mara and Robin at the harbour, Teodor and Ilse at the inn, in turns after two
/// messages that all of them heard.
fn split() -> Ledger {
    let mut ledger = Ledger::default();
    let all = [ROBIN, MARA, TEO, ILSE];
    let changes = vec![
        wears(1, "Mara Venn", "coat", json!("worn")),
        said(1, "Mara Venn", "Carries", json!("a letter")),
    ];
    round(&mut ledger, &all, 2, changes);
    let places = [[ROBIN, MARA], [TEO, ILSE]];
    let messages = (2..8).map(|n| message(n, &places[n as usize % 2]));
    ledger.set_chat(2, messages.collect());
    ledger
}

#[test]
fn each_place_is_read_by_itself_and_in_one_go() {
    let mut ledger = split();
    let mut read = Vec::new();
    let mut from = 0;
    while let Some(due) = ledger.due(from, 1) {
        let request = ledger.ask(due, &people(), PLENTY).unwrap();
        let sent = |n: &usize| request.user.contains(&format!("Message {n}."));
        read.push((0..8).filter(sent).collect::<Vec<_>>());
        assert_eq!(request.covers.to, read.last().unwrap().last().unwrap() + 1);
        let there = ["Mara Venn", "Teodor"].map(|name| request.user.contains(name));
        assert_eq!(there, [read.len() == 1, read.len() == 2]);
        let noted = ledger.answer(r#"{"changes": []}"#).unwrap();
        assert_eq!(noted.len(), 3);
        from = 0;
    }
    assert_eq!(read, [[2, 4, 6], [3, 5, 7]]);

    // Once they have met, nothing goes past that.
    let mut ledger = split();
    let mut messages = ledger.messages[6..].to_vec();
    messages.insert(1, message(20, &[ROBIN, MARA, TEO]));
    ledger.set_chat(6, messages);
    assert_eq!(ledger.due(0, 1), Some(LedgerDue { from: 2, to: 7 }));
}

#[test]
fn a_prompt_for_one_place_says_nothing_of_what_was_noted_at_the_other() {
    let mut ledger = split();
    let harbour: Vec<Uuid> = [2, 4, 6].map(|at: usize| ledger.messages[at].id).into();
    let inn: Vec<Uuid> = [3, 5, 7].map(|at: usize| ledger.messages[at].id).into();
    let due = ledger.due(0, 1).unwrap();
    ledger.ask(due, &people(), PLENTY).unwrap();
    let changes = json!({"changes": [
        wears(1, "Mara Venn", "coat", json!(null)),
        wears(2, "Mara Venn", "oilskin", json!("wet")),
        said(3, "Mara Venn", "Heading to", json!("the chandlery")),
    ]});
    ledger.answer(&changes.to_string()).unwrap();
    // Somebody at the inn speaks of her.
    ledger.messages[7].text = "Where is Mara Venn?".to_owned();
    let tell = |ledger: &Ledger, reader, stage: &[Uuid], left_out: &[Uuid]| {
        let told = ledger.tell(reader, stage, &people(), left_out, PLENTY);
        told.join("\n")
    };
    let at_inn = tell(&ledger, NARRATOR, &[TEO, ILSE], &harbour);
    assert!(at_inn.contains("coat") && at_inn.contains("a letter"));
    for secret in ["oilskin", "chandlery"] {
        assert!(!at_inn.contains(secret), "{at_inn}");
        let at_harbour = tell(&ledger, NARRATOR, &[ROBIN, MARA], &inn);
        assert!(at_harbour.contains(secret), "{at_harbour}");
        // They have met.
        assert!(tell(&ledger, NARRATOR, &ALL, &[]).contains(secret));
    }

    // What the user takes back is taken back everywhere.
    let carries = other("Carries");
    let old = tell(&ledger, eyes(TEO), &[TEO, ILSE], &harbour);
    assert!(old.contains("a letter"));
    let value = Some("a forged letter".into());
    ledger.write(MARA, &carries, value, Some(true)).unwrap();
    for reader in [NARRATOR, eyes(TEO)] {
        let told = tell(&ledger, reader, &[TEO, ILSE], &harbour);
        assert!(!told.contains("letter") && told.contains("coat"), "{told}");
    }
    let told = tell(&ledger, NARRATOR, &[ROBIN, MARA], &inn);
    assert!(told.contains("a forged letter"));
}

#[test]
fn a_list_that_is_written_anew_takes_nothing_to_the_other_group() {
    let mut ledger = Ledger::default();
    let hides = |things: Value| json!({"Mara Venn": {"hidden": things}}).to_string();
    let read = |ledger: &mut Ledger, present: &[Uuid], text: &str, things: Value| {
        let from = ledger.messages.len();
        let mut new = message(from as u128, present);
        new.text = text.to_owned();
        ledger.set_chat(from, vec![new]);
        let due = ledger.due(from, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap();
        ledger.answer(&hides(things)).unwrap();
        ledger.messages[from].id
    };
    read(
        &mut ledger,
        &ALL,
        "Mara Venn hides a coin.",
        json!(["coin"]),
    );
    let harbour = [
        read(
            &mut ledger,
            &[MARA, ROBIN],
            "Mara Venn hides a brass key.",
            json!(["brass key"]),
        ),
        read(
            &mut ledger,
            &[MARA, ROBIN],
            "Mara Venn hides a map.",
            json!(["map"]),
        ),
    ];
    // All meet, and the list is written anew with everything on it.
    let at = ledger.messages.len();
    let text = "Mara Venn hides a ring beside the map. A key turns.";
    read(&mut ledger, &ALL, text, json!(["ring"]));
    let whole = "ring, coin, brass key, map";
    let stored = &ledger.messages[at].notes.changes[0].now;
    let stored = serde_json::to_string(stored).unwrap();
    assert!(
        whole.split(", ").all(|thing| stored.contains(thing)),
        "{stored}"
    );

    let tell = |stage: &[Uuid], left_out: &[Uuid]| {
        let told = ledger.tell(NARRATOR, stage, &people(), left_out, PLENTY);
        told.join("\n")
    };
    let together = tell(&ALL, &[]);
    assert!(together.contains("brass key"), "{together}");
    let apart = tell(&[TEO, MARA], &harbour);
    // They heard of the map when they met, and of no brass key.
    for thing in ["coin", "ring", "map"] {
        assert!(apart.contains(thing), "{apart}");
    }
    assert!(!apart.contains("key"), "{apart}");
}

#[test]
fn the_other_group_learns_nothing_of_what_became_of_a_hidden_thing() {
    let read = |ledger: &mut Ledger, present: &[Uuid], text: &str, thing: &str| {
        let from = ledger.messages.len();
        let mut new = message(from as u128, present);
        new.text = text.to_owned();
        ledger.set_chat(from, vec![new]);
        let due = ledger.due(from, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap();
        let form = json!({"Mara Venn": {"hidden": [thing]}});
        ledger.answer(&form.to_string()).unwrap();
        ledger.messages[from].id
    };
    let harbour = [MARA, ROBIN];
    let tell = |ledger: &Ledger, left_out: &[Uuid]| {
        let told = ledger.tell(NARRATOR, &[TEO, MARA], &people(), left_out, PLENTY);
        told.join("\n")
    };
    let first = "Mara Venn hides a letter.";
    let last = "Mara Venn hides a ring.";
    // Where it lies now, and what it is.
    for (text, thing) in [
        (
            "Mara Venn puts the letter under the stair.",
            "letter (under the stair)",
        ),
        ("The letter of Mara Venn is forged.", "forged letter"),
    ] {
        let mut ledger = Ledger::default();
        read(&mut ledger, &ALL, first, "letter");
        let out = read(&mut ledger, &harbour, text, thing);
        read(&mut ledger, &ALL, last, "ring");
        assert!(tell(&ledger, &[]).contains(thing));
        let apart = tell(&ledger, &[out]);
        assert!(apart.contains("Hidden: ring, letter (nobody"), "{apart}");
        // Until a list is written where they hear of it as well.
        let text = format!("{text} She hides a coin.");
        read(&mut ledger, &ALL, &text, "coin");
        let apart = tell(&ledger, &[out]);
        assert!(apart.contains(thing), "{apart}");
    }

    // Its name alone does not say where it is.
    let mut ledger = Ledger::default();
    let text = "Mara Venn hides a map in the clock.";
    let out = read(&mut ledger, &harbour, text, "map (in the clock)");
    let text = "Mara Venn hides a ring and speaks of a map.";
    read(&mut ledger, &ALL, text, "ring");
    let apart = tell(&ledger, &[out]);
    assert!(apart.contains("Hidden: ring, map (nobody"), "{apart}");

    // They knew it from a message that the user has hidden since.
    let mut ledger = Ledger::default();
    read(&mut ledger, &ALL, first, "letter");
    ledger.messages[0].hidden = true;
    let out = read(&mut ledger, &harbour, first, "letter");
    read(&mut ledger, &ALL, last, "ring");
    let apart = tell(&ledger, &[out]);
    assert!(apart.contains("Hidden: ring (nobody"), "{apart}");
}
