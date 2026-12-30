use serde_json::json;

use super::super::testing::{counter, id, piece, section};
use super::*;

const SAM: u128 = 2;
const MARTA: u128 = 3;
const PIM: u128 = 4;
const BOOK: u128 = 5;
const MILL: u128 = 6;
const EVENT: u128 = 7;

fn message(number: u128, from: serde_json::Value, name: &str, text: &str) -> serde_json::Value {
    json!({
        "id": id(number), "after": (number > 101).then(|| id(number - 1)), "revision": 0, "written": 0, "hidden": false,
        "out_of_character": null, "from": from, "name": name, "text": text,
        "present": { "known": [id(SAM), id(MARTA), id(PIM)] },
    })
}

fn story() -> Story {
    let mut event = piece(EVENT, "Something happens");
    event.kind = KindRef::BuiltIn(BuiltInKind::Event);
    event.sections = vec![section(
        70,
        "",
        "A cart runs into the mill.",
        Reader::Everyone,
    )];
    event.plan = Some(
        serde_json::from_value(json!({
            "starts": [{ "sometime": { "from": 3, "until": 9 } }], "outcomes": [],
        }))
        .unwrap(),
    );
    let mut mill = piece(MILL, "The mill");
    mill.sections = vec![section(
        60,
        "About",
        "It belongs to old Brandt.",
        Reader::Everyone,
    )];
    let mut branch = vec![
        message(101, json!("narrator"), "", "Rain falls on Hask."),
        message(
            102,
            json!("narrator"),
            "",
            "A cart crashes through the wall of the mill.",
        ),
        message(
            103,
            json!({ "persona": id(SAM) }),
            "Sam",
            "I run over to help Pim.",
        ),
        message(
            104,
            json!({ "character": id(MARTA) }),
            "Marta",
            "The wheel is gone, and it will never turn again!",
        ),
        message(
            105,
            json!("narrator"),
            "",
            "Pim holds the stump. The hand could not be saved.",
        ),
        message(106, json!("narrator"), "", "The next day is quiet."),
    ];
    branch[1]["events"] = json!([{ "event": id(EVENT), "change": "started" }]);
    branch[4]["events"] =
        json!([{ "event": id(EVENT), "change": { "ended": { "outcome": null } } }]);
    let story = json!({
        "roleplay": {
            "id": id(1), "name": "Hask", "seed": 7,
            "personas": [{ "id": id(SAM), "kind": "player" }], "playing": id(SAM),
            "cast": [{ "piece": id(MARTA), "place": "stage" }, { "piece": id(PIM), "place": "stage" }],
            "books": [id(BOOK)],
        },
        "branch": branch,
        "characters": [piece(SAM, "Sam"), piece(MARTA, "Marta"), piece(PIM, "Pim")],
        "books": [{
            "book": { "id": id(BOOK), "name": "Hask", "summary": "", "tags": [], "creator": "" },
            "pieces": [mill, event],
        }],
        "turn_seed": 0,
    });
    serde_json::from_value(story).unwrap()
}

fn change(kind: &str, who: &str, now: &str, quote: &str) -> serde_json::Value {
    json!({ "kind": kind, "who": who, "now": now, "quote": quote, "was": "As ever.", "lasts": "years" })
}

fn wheel() -> serde_json::Value {
    change(
        "place",
        "Mill",
        "Its wheel is gone for good.",
        "it will never turn again",
    )
}

fn hand() -> serde_json::Value {
    change(
        "body",
        "Pim",
        "He has lost a hand.",
        "The hand could not be saved.",
    )
}

fn said(changes: &[serde_json::Value]) -> String {
    json!({ "before": "", "after": "", "changes": changes }).to_string()
}

fn read_in(story: &Story, own: &[OwnPiece], changes: &[serde_json::Value]) -> Vec<OwnPiece> {
    let asked = ask_what_stays(story, id(EVENT)).unwrap();
    read_what_stays(story, own, &asked, &said(changes), 9, &mut counter())
}

fn added(version: &OwnPiece) -> (&str, Reader) {
    let last = version.piece_now().unwrap().sections.last().unwrap();
    assert_eq!(last.title.expose(), TITLE);
    (last.text.expose(), last.reader)
}

#[test]
fn only_what_happened_in_it_is_sent() {
    let asked = ask_what_stays(&story(), id(EVENT)).unwrap();
    let text = asked.text.expose();
    assert!(
        text.starts_with("The people: Sam, Marta, Pim.\n\n# The scene\nNarrator: A cart crashes")
    );
    // Its own text can be for the narrator only, and not all of it has to have come out.
    assert!(!text.contains("runs into the mill"));
    assert!(text.contains("\nSam: I run over") && text.contains("Narrator: Pim holds"));
    assert!(!text.contains("Rain falls") && !text.contains("next day"));
    assert_eq!(asked.messages.len(), 4);
    assert!(!format!("{asked:?}").contains("cart"));
}

#[test]
fn nothing_is_asked_where_nobody_wants_it() {
    let changes: [fn(&mut Story); 8] = [
        |story| story.roleplay.tidying = Tidying::Off,
        |story| story.roleplay.memory.on = false,
        |story| story.branch[4].events.clear(),
        |story| story.branch[1].events.clear(),
        |story| story.books[0].pieces[1].plan = None,
        |story| story.branch[2].text = "No. Stop.".to_owned().into(),
        |story| {
            let plan = story.books[0].pieces[1].plan.as_mut().unwrap();
            plan.starts = vec![Start::AfterMessages { messages: 3 }];
        },
        |story| {
            let group = json!([{ "id": id(9), "people": [id(PIM)] }]);
            story.roleplay.elsewhere = serde_json::from_value(group).unwrap();
        },
    ];
    for (at, change) in changes.into_iter().enumerate() {
        let mut story = story();
        change(&mut story);
        assert!(ask_what_stays(&story, id(EVENT)).is_none(), "{at}");
    }
}

#[test]
fn what_stays_waits_for_a_yes_below_what_was_there() {
    let story = story();
    let new = read_in(&story, &[], &[wheel(), hand()]);
    let [mill, pim] = new.as_slice() else {
        panic!("{}", new.len());
    };
    assert_eq!(
        (mill.piece, mill.what, mill.book),
        (id(MILL), OwnKind::Lore, Some(id(BOOK)))
    );
    assert_eq!(
        (pim.piece, pim.what, pim.book),
        (id(PIM), OwnKind::Character, None)
    );
    assert_ne!(mill.change, pim.change);
    for one in [mill, pim] {
        assert_eq!(
            (one.state, one.by, one.from),
            (OwnState::Waits, OwnBy::Ai, Some(id(105)))
        );
        assert!(one.original.is_some() && one.piece_now().unwrap().drafted_from_private);
    }
    let messages: Vec<Uuid> = mill.because.iter().map(|one| one.message).collect();
    assert_eq!(messages, [id(104), id(105)]);
    assert_eq!(
        added(mill).0,
        "Its wheel is gone for good. (Sam, Marta and Pim were there.)"
    );
    assert_eq!(
        mill.piece_now().unwrap().sections[0].text.expose(),
        "It belongs to old Brandt."
    );
}

#[test]
fn a_model_that_thinks_or_wraps_its_answer_is_read_too() {
    let story = story();
    let asked = ask_what_stays(&story, id(EVENT)).unwrap();
    let read = |text: &str| read_what_stays(&story, &[], &asked, text, 9, &mut counter()).len();
    let answer = said(&[wheel()]);
    assert_eq!(
        read(&format!(
            "<think>{{\"changes\": no}}</think>\n```json\n{answer}\n```"
        )),
        1
    );
    assert_eq!(read(&format!("Is it {{gone}}?\n</thinking>\n{answer}")), 1);
    assert_eq!(read("Nothing has changed."), 0);
    assert_eq!(read("}{"), 0);
}

#[test]
fn what_is_not_shown_or_does_not_last_is_left_out() {
    let story = story();
    let with = |key: &str, value: &str| {
        let mut one = wheel();
        one[key] = json!(value);
        one
    };
    for one in [
        with("quote", "the roof has burned down"),
        with("quote", "The wheel"),
        with("quote", "The next day is quiet"),
        with("lasts", "days"),
        with("lasts", ""),
        with("kind", "other"),
        with("was", "Its wheel is gone, for good"),
        with("now", ""),
        with("now", &"very ".repeat(60)),
        with("who", "Sam"),
        with("who", "You"),
        with("now", "Sam feels guilty about the mill."),
    ] {
        assert!(
            read_in(&story, &[], std::slice::from_ref(&one)).is_empty(),
            "{one}"
        );
    }
}

#[test]
fn nobody_learns_what_they_did_not_hear() {
    let mut story = story();
    let new = read_in(&story, &[], &[wheel(), hand()]);
    let text = "Its wheel is gone for good. (Sam, Marta and Pim were there.)";
    assert_eq!(added(&new[0]), (text, Reader::Narrator));
    let text = "He has lost a hand. (Sam and Marta were there.)";
    assert_eq!(added(&new[1]), (text, Reader::Character));

    // The model has read all of it, so what it says can come from the message that Pim
    // did not hear, whatever it quotes.
    story.branch[3].present = Present::Known(vec![id(SAM)]);
    let new = read_in(&story, &[], &[hand()]);
    let text = "He has lost a hand. (Sam and Marta were there.)";
    assert_eq!(added(&new[0]), (text, Reader::Narrator));
    // Nor does whoever plays Sam find it in the list without a warning.
    story.branch[3].present = Present::Known(vec![id(MARTA)]);
    let new = read_in(&story, &[], &[hand()]);
    assert!(new[0].because.iter().any(|one| one.message == id(104)));
    // It is not known who heard an imported message.
    story.branch[4].present = Present::Unknown;
    let new = read_in(&story, &[], &[hand()]);
    assert_eq!(added(&new[0]), ("He has lost a hand.", Reader::Narrator));

    // Without a narrator nobody would read it.
    story.roleplay.narrator.style = NarratorStyle::None;
    assert!(read_in(&story, &[], &[wheel(), hand()]).is_empty());
}

#[test]
fn a_version_never_rests_on_more_than_can_be_stored() {
    let mut story = story();
    for number in 90..97 {
        let mut line = story.branch[0].clone();
        line.id = id(number);
        story.branch.insert(0, line);
    }
    let mut before = read_in(&story, &[], &[wheel()]);
    before[0].state = OwnState::Holds;
    before[0].now = OwnContent::Piece(Box::new(story.books[0].pieces[0].clone()));
    let mut rest_on = |count: usize| {
        let lines = story.branch.iter().take(count);
        before[0].because = lines.map(because).collect();
        read_in(&story, &before, &[wheel()])
    };
    assert_eq!(rest_on(6)[0].because.len(), 8);
    assert!(rest_on(7).is_empty());
}

#[test]
fn who_somebody_is_goes_only_to_them_and_is_not_said_twice() {
    let mut story = story();
    let twins = change(
        "identity",
        "Marta and Pim",
        "They are twins.",
        "it will never turn again",
    );
    let new = read_in(&story, &[], std::slice::from_ref(&twins));
    assert_eq!(new.len(), 2);
    assert_eq!(
        added(&new[0]),
        (
            "Marta and Pim: They are twins. (Sam and Pim were there.)",
            Reader::Character
        )
    );

    // The event has brought it out, so it stands on Marta's sheet.
    let mut secret = section(30, "Secret", "Marta is Pim's twin.", Reader::Character);
    secret.locked = true;
    story.characters[1].sections = vec![secret];
    let plan = story.books[0].pieces[1].plan.as_mut().unwrap();
    plan.reveals =
        Some(serde_json::from_value(json!({ "piece": id(MARTA), "section": id(30) })).unwrap());
    let new = read_in(&story, &[], &[twins]);
    assert_eq!(
        new.iter().map(|one| one.piece).collect::<Vec<_>>(),
        [id(PIM)]
    );
}

#[test]
fn nobody_is_asked_twice_and_covered_things_are_not_named() {
    let story = story();
    let mut new = read_in(&story, &[], &[wheel()]);
    assert!(read_in(&story, &new, &[wheel()]).is_empty());
    let other = change(
        "place",
        "The mill",
        "It has a hole in the wall.",
        "it will never turn again",
    );
    assert!(read_in(&story, &new, std::slice::from_ref(&other)).is_empty());
    // Turned down: this one never again, another one may be asked about.
    new[0].state = OwnState::Undone;
    assert!(read_in(&story, &new, &[wheel()]).is_empty());
    assert_eq!(read_in(&story, &new, std::slice::from_ref(&other)).len(), 1);
    // Both in one go are one question.
    let both = read_in(&story, &[], &[wheel(), other]);
    assert_eq!(both.len(), 1);
    assert_eq!(
        added(&both[0]).0,
        "Its wheel is gone for good. (Sam, Marta and Pim were there.)\nIt has a hole in the wall. (Sam, Marta and Pim were there.)"
    );

    let mut covered = story;
    covered.books[0].pieces[0].spoiler = true;
    assert!(read_in(&covered, &[], &[wheel()]).is_empty());
}

#[test]
fn what_the_story_had_nothing_about_becomes_an_entry_of_its_own() {
    let story = story();
    let one = change(
        "body",
        "Old Brandt",
        "He is dead.",
        "The hand could not be saved",
    );
    let mut new = read_in(&story, &[], std::slice::from_ref(&one));
    assert_eq!((new[0].what, new[0].book), (OwnKind::Lore, None));
    assert!(new[0].original.is_none());
    let piece = new[0].piece_now().unwrap();
    assert_eq!(piece.name.expose(), "Old Brandt");
    assert_eq!(piece.sections.len(), 1);
    new[0].state = OwnState::Undone;
    assert!(read_in(&story, &new, &[one]).is_empty());
}

#[test]
fn an_answer_counts_only_for_the_story_that_was_sent() {
    let story = story();
    let asked = ask_what_stays(&story, id(EVENT)).unwrap();
    let changes: [fn(&mut Story); 4] = [
        |story| story.branch[3].revision = 1,
        |story| story.branch[3].hidden = true,
        |story| story.branch.truncate(4),
        |story| story.roleplay.tidying = Tidying::Off,
    ];
    for change in changes {
        let mut now = story.clone();
        change(&mut now);
        let new = read_what_stays(&now, &[], &asked, &said(&[hand()]), 9, &mut counter());
        assert!(new.is_empty());
    }
}

#[test]
fn what_does_not_count_takes_no_place() {
    let story = story();
    let other = change(
        "other",
        "Marta",
        "She is tired.",
        "it will never turn again",
    );
    let three = [other.clone(), other.clone(), other, wheel()];
    assert_eq!(read_in(&story, &[], &three).len(), 1);
}
