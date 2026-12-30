use inn_protocol::SavedMessage;
use serde_json::json;

use super::super::testing::{id, piece, section};
use super::super::{OwnBefore, TreeStep, WithOwn, add_own, pieces_here, settle_change};
use super::*;

const PERSONA: u128 = 2;
const MARTA: u128 = 3;
const BOOK: u128 = 5;
const BRIDGE: u128 = 6;
const MILL: u128 = 7;

fn story() -> Story {
    let lore = |number, name: &str, text: &str| {
        let mut lore = piece(number, name);
        lore.sections = vec![section(number * 10, "About", text, Reader::Everyone)];
        lore
    };
    let message = |number: u128| {
        json!({
            "id": id(number), "after": (number > 101).then(|| id(number - 1)), "revision": 0, "written": 0, "hidden": false, "out_of_character": null,
            "from": "narrator", "name": "", "text": "Rain.", "present": "unknown",
        })
    };
    let story = json!({
        "roleplay": {
            "id": id(1), "name": "The gorge", "seed": 7,
            "personas": [{ "id": id(PERSONA), "kind": "persona" }], "playing": id(PERSONA),
            "cast": [{ "piece": id(MARTA), "place": "stage" }], "books": [id(BOOK)],
        },
        "branch": [message(101), message(102), message(103)],
        "characters": [piece(PERSONA, "Sam"), piece(MARTA, "Marta")],
        "books": [{
            "book": { "id": id(BOOK), "name": "Hask", "summary": "", "tags": [], "creator": "" },
            "pieces": [
                lore(BRIDGE, "Bridge", "The bridge at Hask is the only way over the gorge."),
                lore(MILL, "Mill", "The mill belongs to old Brandt."),
            ],
        }],
        "turn_seed": 0,
    });
    serde_json::from_value(story).unwrap()
}

fn fact(text: &str, from: &[u128]) -> NewFact {
    let because = from.iter().map(|one| Because {
        message: id(*one),
        revision: 0,
    });
    NewFact {
        text: text.to_owned().into(),
        known_by: None,
        because: because.collect(),
    }
}

fn fallen() -> NewFact {
    fact("The bridge at Hask has fallen into the gorge.", &[101, 102])
}

fn writing() -> Writing {
    Writing {
        ids: (200..220).map(id).collect(),
        now: 5,
        is_measured: true,
    }
}

const YES: [f32; 3] = [0.1, 0.8, 0.1];

fn likely(answer: [f32; 3]) -> Vec<Option<PairAnswer>> {
    vec![Some(PairAnswer::Likely(answer.into())); MOST]
}

/// What is written for the fallen bridge.
fn written(story: &Story, fact: NewFact, writing: &Writing) -> Vec<OwnPiece> {
    let asked = ask_about_lore(story, &[], &[fact]);
    lore_since(story, &[], &asked, &likely(YES), writing)
}

#[test]
fn lore_is_compared_only_with_what_is_about_the_same() {
    let asked = ask_about_lore(&story(), &[], &[fallen()]);
    let [pair] = asked.as_slice() else {
        panic!("{}", asked.len());
    };
    assert_eq!((pair.piece, pair.section), (id(BRIDGE), id(BRIDGE * 10)));
    let state: serde_json::Value = serde_json::from_str(pair.state.expose()).unwrap();
    assert_eq!(
        state["first record"],
        "Bridge: The bridge at Hask is the only way over the gorge."
    );
    assert_eq!(pair.question.options.len(), 3);
    assert!(pair.in_words.expose().contains("has fallen into the gorge"));

    let none = |facts: &[NewFact]| ask_about_lore(&story(), &[], facts).is_empty();
    assert!(none(&[fact("Marta laughs.", &[101])]));
    assert!(none(&[fact("The bridge at Hask has fallen.", &[])]));
    assert!(none(&[fact(
        "The bridge at Hask is the only way over the gorge.",
        &[101]
    )]));
}

#[test]
fn what_is_not_for_everybody_or_locked_is_never_asked_about() {
    let changes: [fn(&mut Piece); 6] = [
        |piece| piece.spoiler = true,
        |piece| piece.usage.enabled = false,
        |piece| piece.sections[0].reader = Reader::Narrator,
        |piece| piece.sections[0].reader = Reader::Character,
        |piece| piece.sections[0].locked = true,
        |piece| piece.kind = KindRef::BuiltIn(BuiltInKind::Event),
    ];
    for change in changes {
        let mut story = story();
        let asked = ask_about_lore(&story, &[], &[fallen()]);
        change(&mut story.books[0].pieces[0]);
        assert!(ask_about_lore(&story, &[], &[fallen()]).is_empty());
        // Nor written, if it was changed while the model was asked.
        assert!(lore_since(&story, &[], &asked, &likely(YES), &writing()).is_empty());
    }
    // Off in this story alone, or on in it alone.
    let mut here = story();
    let adjusted = json!([{ "piece": id(BRIDGE), "usage": { "enabled": false } }]);
    here.roleplay.adjusted = serde_json::from_value(adjusted).unwrap();
    assert!(ask_about_lore(&here, &[], &[fallen()]).is_empty());
    here.books[0].pieces[0].usage.enabled = false;
    here.roleplay.adjusted[0].usage.as_mut().unwrap().enabled = true;
    assert_eq!(ask_about_lore(&here, &[], &[fallen()]).len(), 1);
    let mut story = story();
    story.roleplay.tidying = Tidying::Off;
    assert!(ask_about_lore(&story, &[], &[fallen()]).is_empty());
}

#[test]
fn what_holds_now_is_added_below_and_can_be_taken_back() {
    let story = story();
    let new = written(&story, fallen(), &writing());
    let [version] = new.as_slice() else {
        panic!("{}", new.len());
    };
    assert_eq!(version.check(), Ok(()));
    assert_eq!(
        (version.state, version.from),
        (OwnState::Holds, Some(id(102)))
    );
    let text = version.piece_now().unwrap().sections[0].text.expose();
    assert_eq!(
        text,
        "The bridge at Hask is the only way over the gorge.\n\
         Since then: The bridge at Hask has fallen into the gorge."
    );

    let messages = story.branch.iter().map(|one| TreeStep {
        id: one.id,
        after: one.after,
        revision: one.revision,
        hidden: one.hidden,
    });
    let mut before = OwnBefore {
        messages: messages.collect(),
        own: Vec::new(),
        personas: vec![id(PERSONA)],
    };
    before.own = add_own(&before, new.clone()).unwrap().save;
    // Nobody is asked about it again, also after the person took it back.
    let mut now = story.clone();
    now.books[0].pieces[0] = version.piece_now().unwrap().clone();
    assert!(ask_about_lore(&now, &before.own, &[fallen()]).is_empty());
    before.own = settle_change(&before, version.change, false).unwrap().save;
    assert_eq!(before.own[0].state, OwnState::Undone);
    assert!(ask_about_lore(&story, &before.own, &[fallen()]).is_empty());

    // The next change to it holds only as long as this one does.
    let next = fact("The gorge at Hask has a new bridge of iron.", &[103]);
    let asked = ask_about_lore(&now, &new, &[next]);
    let next = lore_since(&now, &new, &asked, &likely(YES), &writing());
    let from: Vec<Uuid> = next[0].because.iter().map(|one| one.message).collect();
    assert_eq!(from, [103, 101, 102].map(id));
    assert_eq!(next[0].original, version.original);

    // On a branch without the messages that it came from, the bridge still stands.
    let here = |branch: &[SavedMessage], own: &[OwnPiece]| {
        let steps = branch.iter().map(|one| BranchStep {
            id: one.id,
            revision: one.revision,
            hidden: one.hidden,
        });
        let here = pieces_here(&WithOwn {
            roleplay: story.roleplay.clone(),
            branch: steps.collect(),
            characters: story.characters.clone(),
            books: story.books.clone(),
            own: own.to_vec(),
            giving: false,
        });
        here.books[0].pieces[0].sections[0]
            .text
            .expose()
            .contains(SINCE)
    };
    assert!(here(&story.branch, &new));
    assert!(!here(&story.branch[..1], &new));
}

#[test]
fn it_waits_for_a_yes_unless_all_is_sure() {
    let state = |story: &Story, fact, writing: &Writing| written(story, fact, writing)[0].state;
    let known_by = |ids: &[u128]| NewFact {
        known_by: Some(ids.iter().copied().map(id).collect()),
        ..fallen()
    };
    let all = story();
    assert_eq!(
        state(&all, known_by(&[PERSONA, MARTA]), &writing()),
        OwnState::Holds
    );
    // Marta would read in the lore what she does not know.
    assert_eq!(
        state(&all, known_by(&[PERSONA]), &writing()),
        OwnState::Waits
    );
    let not_measured = Writing {
        is_measured: false,
        ..writing()
    };
    assert_eq!(state(&all, fallen(), &not_measured), OwnState::Waits);
    let mut asks = story();
    asks.roleplay.tidying = Tidying::AskFirst;
    assert_eq!(state(&asks, fallen(), &writing()), OwnState::Waits);

    // While one waits, nothing else is suggested for the same piece.
    let waits = written(&asks, fallen(), &writing());
    let other = fact("The gorge at Hask has a new bridge of iron.", &[103]);
    assert!(ask_about_lore(&asks, &waits, std::slice::from_ref(&other)).is_empty());
    assert!(!ask_about_lore(&asks, &[], &[other]).is_empty());
}

#[test]
fn only_a_clear_answer_changes_anything() {
    let story = story();
    let asked = ask_about_lore(&story, &[], &[fallen()]);
    let changes = |answer: Option<PairAnswer>| {
        !lore_since(&story, &[], &asked, &[answer], &writing()).is_empty()
    };
    let said = |text: &str| Some(PairAnswer::Said(text.to_owned().into()));
    assert!(changes(said("Yes.")) && changes(said("\"yes\", it fell")));
    assert!(changes(said("<think>Is it? No, wait.</think>\nYes.")));
    assert!(!changes(said("<think>Yes?</think> No.")));
    assert!(!changes(said("no")) && !changes(said("not sure, yes?")) && !changes(said("")));
    assert!(!changes(None));
    let likely = |all: &[f32]| Some(PairAnswer::Likely(all.into()));
    assert!(changes(likely(&[0.2, 0.5, 0.3])));
    for all in [
        &[0.2, 0.4, 0.4][..],
        &[0.0, 0.9],
        &[0.0, 3.0, 0.0],
        &[0.0, f32::NAN, 0.0],
    ] {
        assert!(!changes(likely(all)));
    }
    // A message that was edited or is gone says nothing.
    for change in [
        |one: &mut SavedMessage| one.revision += 1,
        |one: &mut SavedMessage| one.hidden = true,
    ] {
        let mut story = story.clone();
        change(&mut story.branch[0]);
        assert!(written(&story, fallen(), &writing()).is_empty());
    }
}

#[test]
fn what_was_added_goes_with_the_memory_and_is_never_told_to_a_newcomer() {
    let mut story = story();
    let known = NewFact {
        known_by: Some(vec![id(PERSONA), id(MARTA)]),
        ..fallen()
    };
    let own = written(&story, known.clone(), &writing());
    assert_eq!(own[0].state, OwnState::Holds);
    let check = |story: &Story, own: &[OwnPiece], facts: &[NewFact]| {
        let [one] = check_lore(story, own, facts).try_into().unwrap();
        let LoreCheck {
            is_gone, unaware, ..
        } = one;
        (is_gone, unaware)
    };
    assert_eq!(
        check(&story, &own, std::slice::from_ref(&known)),
        (false, vec![])
    );
    // Deleted or taken back, and corrected.
    assert_eq!(check(&story, &own, &[]), (true, vec![]));
    let other = fact("The bridge at Hask leans over the gorge.", &[101, 102]);
    assert_eq!(check(&story, &own, &[other]), (true, vec![]));
    // Somebody was not there after all.
    let mut less = known.clone();
    less.known_by = Some(vec![id(PERSONA)]);
    assert_eq!(
        check(&story, &own, &[less.clone()]),
        (false, vec![id(MARTA)])
    );
    assert_eq!(check(&story, &own, &[less, known.clone()]), (false, vec![]));

    // Osric comes in.
    let osric = json!({ "piece": id(4), "place": "away" });
    let osric = serde_json::from_value(osric).unwrap();
    story.roleplay.cast.push(osric);
    assert_eq!(
        check(&story, &own, std::slice::from_ref(&known)),
        (false, vec![id(4)])
    );
    let everyone = std::slice::from_ref(&known);
    assert_eq!(
        check(&story, &own, &[everyone[0].clone(), fallen()]),
        (false, vec![])
    );

    // On another branch the memory is not here either, and nothing is taken back.
    story.branch.truncate(1);
    assert!(check_lore(&story, &own, &[]).is_empty());
    let mut undone = own;
    undone[0].state = OwnState::Undone;
    assert!(check_lore(&story, &undone, &[]).is_empty());
}

#[test]
fn a_line_goes_out_of_a_persons_own_version_too() {
    let story = story();
    let known = NewFact {
        known_by: Some(vec![id(PERSONA), id(MARTA)]),
        ..fallen()
    };
    let mut own = written(&story, known.clone(), &writing());
    let mut theirs = own[0].clone();
    theirs.id = id(300);
    theirs.change = id(301);
    theirs.turn = 2;
    theirs.by = OwnBy::Person;
    theirs.did = None;
    theirs.because.clear();
    own.push(theirs);
    let text = |story: &Story, own: &[OwnPiece], facts: &[NewFact], at: usize| {
        let stands = lore_that_stands(story, own, facts);
        let piece = stands[at].piece_now().unwrap();
        piece.sections[0].text.expose().clone()
    };
    let line = "Since then: The bridge at Hask has fallen into the gorge.";
    let facts = std::slice::from_ref(&known);
    let nobody = NewFact {
        known_by: Some(vec![id(PERSONA)]),
        ..fallen()
    };
    for at in [0, 1] {
        assert!(text(&story, &own, facts, at).ends_with(line));
        for facts in [&[][..], std::slice::from_ref(&nobody)] {
            let left = text(&story, &own, facts, at);
            assert_eq!(left, "The bridge at Hask is the only way over the gorge.");
        }
    }
    // Undone by the person.
    let mut undone = own.to_vec();
    undone[0].state = OwnState::Undone;
    assert!(!text(&story, &undone, facts, 1).contains("Since then"));

    // In their own words it is theirs, and we add nothing to that any more.
    let OwnContent::Piece(piece) = &mut own[1].now else {
        panic!();
    };
    let reworded = "It was a bridge.\nSince then: Only stones are left.";
    piece.sections[0].text = reworded.to_owned().into();
    assert_eq!(text(&story, &own, &[], 1), reworded);
    let mut after = story.clone();
    after.books[0].pieces[0] = own[1].piece_now().unwrap().clone();
    let next = fact("The bridge at Hask is built anew over the gorge.", &[103]);
    assert_eq!(
        ask_about_lore(&story, &own[..1], std::slice::from_ref(&next)).len(),
        1
    );
    assert!(ask_about_lore(&after, &own, &[next]).is_empty());
}

#[test]
fn what_the_person_hid_is_not_asked_about_after_going_back() {
    let mut story = story();
    let bridge = &mut story.books[0].pieces[0];
    bridge.usage.always = true;
    let long = "The bridge at Hask is the only way over the gorge. ".repeat(40);
    bridge.sections[0].text = long.into();
    let ais = written(&story, fallen(), &writing());
    assert_eq!(ais[0].from, Some(id(102)));
    let mut theirs = ais[0].clone();
    (theirs.id, theirs.change, theirs.turn, theirs.written) = (id(300), id(301), 2, 9);
    (theirs.by, theirs.did) = (OwnBy::Person, None);
    let OwnContent::Piece(piece) = &mut theirs.now else {
        panic!();
    };
    piece.sections[0].reader = Reader::Nobody;

    // Before the message that the change began at.
    story.branch.truncate(1);
    let back = |own: Vec<OwnPiece>| {
        let here = pieces_here(&WithOwn {
            roleplay: story.roleplay.clone(),
            branch: vec![BranchStep {
                id: id(101),
                revision: 0,
                hidden: false,
            }],
            characters: story.characters.clone(),
            books: story.books.clone(),
            own: own.clone(),
            giving: false,
        });
        let mut now = story.clone();
        now.books = here.books;
        let fact = fact("The bridge at Hask is built anew over the gorge.", &[101]);
        let is_asked = !ask_about_lore(&now, &own, &[fact]).is_empty();
        let short = super::super::ask_for_short(&now, &own);
        (is_asked, short.is_some())
    };
    assert_eq!(back(ais.clone()), (true, true));
    assert_eq!(back(vec![ais[0].clone(), theirs]), (false, false));
}

#[test]
fn notes_of_ones_own_are_not_sent_and_stay_in_the_text() {
    let mut story = story();
    let note = "{{// NOTEMARK, fallen into the gorge}}";
    let whole = format!("The bridge at Hask is the only way over the gorge. {note}");
    story.books[0].pieces[0].sections[0].text = whole.clone().into();
    let asked = ask_about_lore(&story, &[], &[fallen()]);
    assert_eq!(asked.len(), 1);
    assert!(asked[0].state.expose().contains("the only way"));
    let sent = [&asked[0].state, &asked[0].in_words];
    assert!(sent.iter().all(|text| !text.expose().contains("NOTEMARK")));
    let written = written(&story, fallen(), &writing());
    let now = written[0].piece_now().unwrap().sections[0].text.expose();
    assert!(now.starts_with(&whole) && now.contains(SINCE));
    // Nothing is left to ask about.
    story.books[0].pieces[0].sections[0].text = note.to_owned().into();
    assert!(ask_about_lore(&story, &[], &[fallen()]).is_empty());
}

#[test]
fn a_change_does_not_go_with_the_memory_of_an_earlier_one() {
    let mut story = story();
    let below = written(&story, fallen(), &writing()).remove(0);
    story.books[0].pieces[0] = below.piece_now().unwrap().clone();
    let ferry = fact("At the gorge in Hask a bridge of ropes hangs now.", &[103]);
    let asked = ask_about_lore(
        &story,
        std::slice::from_ref(&below),
        std::slice::from_ref(&ferry),
    );
    let more = Writing {
        ids: (300..320).map(id).collect(),
        ..writing()
    };
    let own = std::slice::from_ref(&below);
    let mut above = lore_since(&story, own, &asked, &likely(YES), &more).remove(0);
    above.turn = below.turn + 1;
    let own = [below, above];
    let gone = |facts: &[NewFact]| -> Vec<bool> {
        let checks = check_lore(&story, &own, facts);
        checks.iter().map(|one| one.is_gone).collect()
    };
    assert_eq!(gone(&[fallen(), ferry.clone()]), [false, false]);
    assert_eq!(gone(std::slice::from_ref(&ferry)), [true, false]);
    assert_eq!(gone(&[fallen()]), [false, true]);
    // Once the first is undone, the second still stays, and one that says the same again
    // does not hold.
    let mut undone = own.to_vec();
    undone[0].state = OwnState::Undone;
    let mut again = own[0].clone();
    again.change = id(399);
    again.turn = own[1].turn + 1;
    undone.push(again);
    let checks = check_lore(&story, &undone, std::slice::from_ref(&ferry));
    let gone_now: Vec<bool> = checks.iter().map(|one| one.is_gone).collect();
    assert_eq!(gone_now, [false, true]);
    // The line itself is left out all the same.
    let stands = lore_that_stands(&story, &own, &[ferry]);
    let text = stands[1].piece_now().unwrap().sections[0].text.expose();
    assert!(
        text.contains("ropes") && !text.contains("has fallen"),
        "{text}"
    );
}

#[test]
fn a_change_that_brings_no_line_of_a_memory_stands_without_one() {
    let story = story();
    let below = written(&story, fallen(), &writing()).remove(0);
    let mut above = below.clone();
    (above.id, above.change, above.turn) = (id(390), id(391), below.turn + 1);
    let mut piece = below.piece_now().unwrap().clone();
    let more = section(999, "What has changed", "It is guarded.", Reader::Narrator);
    piece.sections.push(more);
    above.now = OwnContent::Piece(Box::new(piece));
    let own = [below, above];
    let gone = |facts: &[NewFact]| -> Vec<(bool, usize)> {
        let checks = check_lore(&story, &own, facts);
        let checks = checks.iter();
        checks.map(|one| (one.is_gone, one.unaware.len())).collect()
    };
    assert_eq!(gone(&[]), [(true, 0), (false, 0)]);
    let secret = NewFact {
        known_by: Some(vec![id(PERSONA)]),
        ..fallen()
    };
    assert_eq!(gone(&[secret]), [(false, 1), (false, 0)]);
}
