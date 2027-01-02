use inn_protocol::{Piece, SavedRoleplay, Wish, WishHint};

use super::super::testing::{id, piece};
use super::*;

const SAM: u128 = 9;
const WREN: u128 = 1;
const WISH: u128 = 30;
const HINT: u128 = 31;
const SECRET: &str = "To be asked to dance";
const WORDS: &str = "somebody hums a dance tune";

fn said(n: u128, from: Speaker, name: &str, text: &str) -> SavedMessage {
    serde_json::from_value(json!({
        "id": id(n), "after": null, "written": 0, "from": from, "name": name,
        "text": text, "hidden": false, "present": "unknown", "out_of_character": null,
    }))
    .unwrap()
}

fn sam(n: u128, text: &str) -> SavedMessage {
    said(n, Speaker::Persona(id(SAM)), "Sam", text)
}

fn wren(n: u128, text: &str) -> SavedMessage {
    said(n, Speaker::Character(id(WREN)), "Wren", text)
}

/// Wren was given the hint, and Sam has answered.
fn story() -> Story {
    let roleplay: SavedRoleplay = serde_json::from_value(json!({
        "id": id(50), "name": "Story", "playing": id(SAM), "seed": 3,
        "personas": [{ "id": id(SAM), "kind": "persona" }],
    }))
    .unwrap();
    let persona = Piece {
        wishes: vec![Wish {
            id: id(WISH),
            text: SECRET.to_owned().into(),
            on: true,
            covered: false,
            hints: vec![WishHint {
                id: id(HINT),
                text: WORDS.to_owned().into(),
            }],
        }],
        ..piece(SAM, "Sam")
    };
    let mut given = wren(101, "She hums while she sweeps.");
    given.hints = vec![HintNote {
        hint: id(HINT),
        what: HintStep::Given,
    }];
    Story {
        short: Vec::new(),
        roleplay,
        branch: vec![
            sam(100, "Quiet night."),
            given,
            sam(102, "I know that one!"),
        ],
        characters: vec![persona],
        books: Vec::new(),
        chosen: None,
        met: Vec::new(),
        user: None,
        changed: Vec::new(),
        ways: Vec::new(),
        beyond: Vec::new(),
        levels: None,
        close: None,
        turn_seed: 1,
    }
}

fn means(story: &Story, is_due: bool) -> Vec<AboutHint> {
    ask_about_hints(story, is_due).map_or_else(Vec::new, |asked| asked.means)
}

#[test]
fn asks_about_the_moment_without_the_hint_and_never_tells_the_wish() {
    let mut story = story();
    let both = ask_about_hints(&story, true).unwrap();
    assert_eq!(both.means, [AboutHint::Became(id(HINT)), AboutHint::Moment]);
    let all = serde_json::to_string(&both).unwrap();
    assert!(all.contains(WORDS) && !all.contains(SECRET), "{all}");
    assert!(both.questions[0].ask.expose().contains("What does Sam do"));

    story.branch.truncate(1);
    let moment = ask_about_hints(&story, true).unwrap();
    assert_eq!(moment.means, [AboutHint::Moment]);
    let all = serde_json::to_string(&moment).unwrap();
    assert!(!all.contains(WORDS) && !all.contains(SECRET), "{all}");
    assert_eq!(ask_about_hints(&story, false), None);
}

#[test]
fn asks_what_became_of_a_hint_only_while_the_user_may_answer_it() {
    let became = [AboutHint::Became(id(HINT))];
    let mut now = story();
    assert_eq!(means(&now, false), became);
    // Somebody else has the last word.
    now.branch.push(wren(103, "Do you?"));
    assert_eq!(means(&now, false), []);
    now.branch.push(sam(104, "I do."));
    assert_eq!(means(&now, false), became);
    now.branch.push(sam(105, "Good night."));
    assert_eq!(means(&now, false), []);

    let without = |change: fn(&mut Story)| {
        let mut story = story();
        change(&mut story);
        means(&story, false)
    };
    // It is noted already.
    assert_eq!(
        without(|story| story.branch[2].hints = vec![HintNote {
            hint: id(HINT),
            what: HintStep::TakenUp,
        }]),
        []
    );
    assert_eq!(without(|story| story.branch[1].hidden = true), []);
    assert_eq!(without(|story| story.roleplay.wishes.on = false), []);
    assert_eq!(
        without(|story| story.roleplay.wishes.dropped = vec![id(WISH)]),
        []
    );
    assert_eq!(
        without(|story| story.characters[0].wishes[0].on = false),
        []
    );
}

#[test]
fn asks_nothing_with_several_people_or_out_of_character() {
    let mut several = story();
    let mut other = several.roleplay.personas[0];
    (other.id, other.kind) = (id(8), PersonaKind::Player);
    several.roleplay.personas.push(other);
    assert_eq!(ask_about_hints(&several, true), None);
    let mut aside = story();
    aside.branch[2].out_of_character =
        Some(serde_json::from_value(json!({ "reader": "everyone", "standing": false })).unwrap());
    assert_eq!(ask_about_hints(&aside, true), None);
}

#[test]
fn only_a_sure_no_counts_as_one() {
    let asked = ask_about_hints(&story(), true).unwrap();
    let read = |became: [f32; 3], calm: f32| {
        let seen = read_about_hints(&asked, &[Some(became.to_vec()), Some(vec![calm])]);
        (seen.notes.first().map(|note| note.what), seen.is_moment)
    };
    assert_eq!(
        read([0.8, 0.1, 0.1], 0.9),
        (Some(HintStep::TakenUp), Some(true))
    );
    assert_eq!(
        read([0.0, 0.9, 0.1], 0.2),
        (Some(HintStep::TurnedAway), Some(false))
    );
    assert_eq!(read([0.4, 0.05, 0.55], 0.5), (None, Some(true)));
    assert_eq!(read([0.3, 0.4, 0.3], f32::NAN), (None, None));
    let silent = read_about_hints(&asked, &[None, Some(vec![0.1, 0.9])]);
    assert_eq!(silent, HintsSeen::default());
}
