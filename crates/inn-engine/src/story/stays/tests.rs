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
    read_what_stays(story, own, &asked, &said(changes), 9, &mut counter()).unwrap()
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
    let read = |text: &str| {
        let new = read_what_stays(&story, &[], &asked, text, 9, &mut counter());
        new.map(|new| new.len())
    };
    let answer = said(&[wheel()]);
    assert_eq!(
        read(&format!(
            "<think>{{\"changes\": no}}</think>\n```json\n{answer}\n```"
        )),
        Some(1)
    );
    assert_eq!(
        read(&format!("Is it {{gone}}?\n</thinking>\n{answer}")),
        Some(1)
    );
    assert_eq!(read(&said(&[])), Some(0));
    for lost in [
        "Nothing has changed.",
        "}{",
        &answer[..answer.len() - 9],
        "<think>Who",
    ] {
        assert_eq!(read(lost), None, "{lost}");
    }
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
    let most = OWN_LIMITS.because as usize;
    for number in 1000..1000 + most as u128 {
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
    assert_eq!(rest_on(most - 2)[0].because.len(), most);
    assert!(rest_on(most - 1).is_empty());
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
        assert!(new.unwrap().is_empty());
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

#[test]
fn a_name_that_fits_two_is_nobody_and_no_new_entry() {
    let mut story = story();
    let changes = |who: &str| {
        [change(
            "body",
            who,
            "One hand is lost.",
            "The hand could not be saved.",
        )]
    };
    let [_, marta, pim] = &mut story.characters[..] else {
        panic!()
    };
    marta.name = "Anna Holt".to_owned().into();
    pim.name = "Anna Brandt".to_owned().into();
    for who in ["Anna", "Anna and the mill"] {
        assert!(read_in(&story, &[], &changes(who)).is_empty(), "{who}");
    }
    let new = read_in(&story, &[], &changes("Anna Brandt"));
    assert_eq!(new[0].piece, id(PIM));
    // Nor if both have the whole name.
    story.characters[1].name = "Anna Brandt".to_owned().into();
    assert!(read_in(&story, &[], &changes("Anna Brandt")).is_empty());
}

#[test]
fn at_most_three_lines_however_often_a_model_says_it() {
    let story = story();
    let many: Vec<_> = (0..40)
        .map(|at| {
            let now = format!("He has lost {at} fingers.");
            change("body", "Pim", &now, "The hand could not be saved.")
        })
        .collect();
    let new = read_in(&story, &[], &many);
    assert_eq!(new.len(), 1);
    assert_eq!(added(&new[0]).0.lines().count(), 3);
    // The same line again is none.
    let new = read_in(&story, &[], &[hand(), hand(), hand(), wheel()]);
    assert_eq!(new.len(), 2);
    assert_eq!(added(&new[0]).0.lines().count(), 1);
}

#[test]
fn nobody_covered_is_named_and_the_player_is_never_meant() {
    let mut story = story();
    story.characters[1].spoiler = true;
    let new = read_in(&story, &[], &[hand()]);
    assert_eq!(added(&new[0]).0, "He has lost a hand. (Sam was there.)");
    for who in ["Pim and Sam", "Sam and Pim"] {
        let both = change(
            "body",
            who,
            "They are lame.",
            "The hand could not be saved.",
        );
        assert!(read_in(&story, &[], &[both]).is_empty(), "{who}");
    }
}

#[test]
fn a_yes_adds_only_its_line_to_the_piece_as_it_is_now() {
    let story = story();
    let steps: Vec<BranchStep> = story.branch.iter().map(step).collect();
    let version = read_in(&story, &[], &[hand()]).remove(0);
    let line = version
        .piece_now()
        .unwrap()
        .sections
        .last()
        .unwrap()
        .clone();
    let before = |own: Vec<OwnPiece>| OwnBefore {
        messages: Vec::new(),
        own,
        personas: vec![id(SAM)],
    };

    // The person has written the sheet anew since, from the last message on.
    let mut here = piece(PIM, "Pim");
    here.spoiler = true;
    here.sections = vec![section(90, "Mine", "New words.", Reader::Nobody)];
    let mut mine = version.clone();
    mine.id = id(91);
    mine.change = id(92);
    mine.by = OwnBy::Person;
    mine.state = OwnState::Holds;
    mine.did = None;
    mine.because = Vec::new();
    mine.from = Some(id(106));
    mine.turn = 4;
    mine.now = OwnContent::Piece(Box::new(here.clone()));
    let own = before(vec![version.clone(), mine]);
    let taken = take_what_stays(&own, &steps, version.change, &here).unwrap();
    let taken = taken.unwrap().save.remove(0);
    let now = taken.piece_now().unwrap();
    assert_eq!(now.sections, [here.sections[0].clone(), line.clone()]);
    assert!(now.spoiler);
    assert_eq!(taken.state, OwnState::Holds);
    // It stands above theirs, and not before it began.
    assert_eq!((taken.turn, taken.from), (5, Some(id(106))));

    // Again, after it was taken back: once, not twice.
    let mut undone = taken.clone();
    undone.state = OwnState::Undone;
    let again = take_what_stays(&before(vec![undone]), &steps, version.change, now).unwrap();
    let again = again.unwrap().save.remove(0);
    assert_eq!(again.piece_now().unwrap().sections, now.sections);

    // Another change is none of ours, and neither is a new entry.
    let brandt = change(
        "body",
        "Old Brandt",
        "He is dead.",
        "The hand could not be saved",
    );
    let entry = read_in(&story, &[], &[brandt]).remove(0);
    assert_eq!(entry.did, None);
    let of = entry.piece_now().unwrap().clone();
    let none = take_what_stays(&before(vec![entry.clone()]), &steps, entry.change, &of);
    assert!(none.unwrap().is_none());
}

#[test]
fn somebody_covered_who_was_there_is_not_named() {
    let mut story = story();
    // Marta is a surprise and only listens.
    story.characters[1].spoiler = true;
    story.branch[3].from = Speaker::Narrator;
    story.branch[3].name = Private::default();
    story.roleplay.cast[0].place = inn_protocol::Presence::Nearby;
    assert!(
        !ask_what_stays(&story, id(EVENT))
            .unwrap()
            .text
            .expose()
            .contains("Marta")
    );
    let new = read_in(&story, &[], &[hand()]);
    assert_eq!(
        added(&new[0]),
        ("He has lost a hand. (Sam was there.)", Reader::Character)
    );
}

#[test]
fn five_encounters_around_one_person_all_stay_on_their_sheet() {
    let mut story = story();
    let mut own: Vec<OwnPiece> = Vec::new();
    let mut ids = 5000;
    let mut new_id = || {
        ids += 1;
        id(ids)
    };
    let first: Vec<SavedMessage> = story.branch.drain(..).collect();
    for round in 0..5 {
        // The same again with other messages and another event, and Sam misses one of them.
        let event = id(300 + round);
        let mut piece = story.books[0].pieces[1].clone();
        piece.id = event;
        story.books[0].pieces.push(piece);
        for (at, line) in first.iter().enumerate() {
            let mut line = line.clone();
            line.id = id(1000 + 10 * round + at as u128);
            line.after = story.branch.last().map(|one| one.id);
            for change in &mut line.events {
                change.event = event;
            }
            if at == 2 {
                line.present = Present::Known(vec![id(MARTA), id(PIM)]);
                line.from = Speaker::Narrator;
            }
            story.branch.push(line);
        }
        let now = format!("He has lost finger number {round}.");
        let said = said(&[change(
            "body",
            "Pim",
            &now,
            "crashes through the wall of the mill",
        )]);
        let asked = ask_what_stays(&story, event).unwrap();
        let new = read_what_stays(&story, &own, &asked, &said, 9, &mut new_id).unwrap();
        assert_eq!(new.len(), 1, "{round}");
        let change = new[0].change;
        own.extend(new);

        let steps: Vec<BranchStep> = story.branch.iter().map(step).collect();
        let before = OwnBefore {
            messages: Vec::new(),
            own: own.clone(),
            personas: vec![id(SAM)],
        };
        let taken = take_what_stays(&before, &steps, change, &story.characters[2]);
        let taken = taken.unwrap().unwrap().save.remove(0);
        story.characters[2] = taken.piece_now().unwrap().clone();
        *own.last_mut().unwrap() = taken;
    }
    assert_eq!(own.last().unwrap().because.len(), 15);
    let sections = &story.characters[2].sections;
    let lines: Vec<&str> = sections
        .iter()
        .map(|one| one.text.expose().as_str())
        .collect();
    for round in 0..5 {
        let line = format!("He has lost finger number {round}.");
        assert!(lines.iter().any(|one| one.starts_with(&line)), "{lines:?}");
    }
}
