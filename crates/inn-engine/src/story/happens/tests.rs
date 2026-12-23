use inn_protocol::{Again, EventStep, Outcome, Plan, SavedRoleplay, Speaker};
use serde_json::json;

use super::super::StoryBook;
use super::super::testing::{id, piece};
use super::*;

const STORM: u128 = 1;
const DUEL: u128 = 2;
const WON: u128 = 21;

fn said(n: u128, text: &str) -> SavedMessage {
    serde_json::from_value(json!({
        "id": id(n), "after": null, "written": 0, "from": Speaker::Narrator, "name": "",
        "text": text, "hidden": false, "present": "unknown", "out_of_character": null,
    }))
    .unwrap()
}

fn event(n: u128, name: &str, starts: Vec<Start<Uuid>>) -> Piece {
    Piece {
        plan: Some(Plan {
            starts,
            lasts: None,
            outcomes: vec![Outcome {
                id: id(n * 10 + 1),
                point: "Somebody wins".to_owned().into(),
                watched: true,
                fact: String::new().into(),
                unnoticed: false,
            }],
            again: Again::default(),
        }),
        ..piece(n, name)
    }
}

fn words(word: &str) -> Start<Uuid> {
    Start::Words(Triggers {
        any: vec![word.to_owned().into()],
        ..Triggers::default()
    })
}

fn point(text: &str, watched: bool) -> Start<Uuid> {
    Start::Reached {
        point: text.to_owned().into(),
        watched,
    }
}

fn story(events: Vec<Piece>, texts: &[&str]) -> Story {
    let roleplay: SavedRoleplay = serde_json::from_value(json!({
        "id": id(50), "name": "Story", "playing": id(9), "seed": 3, "books": [id(20)],
        "personas": [{ "id": id(9), "kind": "persona" }],
    }))
    .unwrap();
    Story {
        roleplay,
        branch: (100..).zip(texts).map(|(n, text)| said(n, text)).collect(),
        characters: vec![piece(9, "Sam")],
        books: vec![StoryBook {
            book: serde_json::from_value(json!({ "id": id(20), "name": "Lore" })).unwrap(),
            pieces: events,
        }],
        chosen: None,
        short: Vec::new(),
        met: Vec::new(),
        user: None,
        changed: Vec::new(),
        turn_seed: 1,
    }
}

/// Which began, once the changes are stored with the newest message.
fn store(story: &mut Story, found: &[Reached]) -> Vec<(Uuid, EventStep)> {
    let changes = what_events_do(story, found);
    let newest = story.branch.last_mut().unwrap();
    newest.events.extend(changes.iter().copied());
    assert_eq!(what_events_do(story, found), [], "a second time");
    let changes = changes.into_iter();
    changes.map(|one| (one.event, one.change)).collect()
}

#[test]
fn events_begin_by_words_and_by_the_length_of_the_story() {
    let after = Start::AfterMessages { messages: 3 };
    let events = vec![
        event(STORM, "Storm", vec![after]),
        event(DUEL, "Duel", vec![words("insult")]),
    ];
    let mut now = story(events, &["Rain.", "\"That was an insult!\""]);
    assert_eq!(store(&mut now, &[]), [(id(DUEL), EventStep::Started)]);
    now.branch.push(said(200, "More rain."));
    assert_eq!(store(&mut now, &[]), [(id(STORM), EventStep::Started)]);
    let stand = where_events_stand(&now);
    assert_eq!(stand[&id(DUEL)], EventState::Running { messages: 1 });

    // Going back to before it, and another version from there.
    now.branch.truncate(1);
    assert!(where_events_stand(&now).is_empty());
    assert_eq!(store(&mut now, &[]), []);
}

#[test]
fn only_one_event_at_a_time_begins_because_of_the_count() {
    let after = || vec![Start::AfterMessages { messages: 1 }];
    let events = vec![
        event(STORM, "Storm", after()),
        event(DUEL, "Duel", after()),
        event(3, "Feast", vec![words("rain")]),
    ];
    let mut now = story(events, &["Sun.", "Rain."]);
    let changes = what_events_do(&now, &[]);
    let began: Vec<Uuid> = changes.iter().map(|one| one.event).collect();
    assert_eq!(began, [id(STORM), id(3)]);
    now.branch[1].events = changes;
    now.branch.push(said(200, "More."));
    assert_eq!(store(&mut now, &[]), [(id(DUEL), EventStep::Started)]);
}

#[test]
fn a_message_that_is_no_part_of_the_story_begins_nothing() {
    let mut now = story(
        vec![event(DUEL, "Duel", vec![words("insult")])],
        &["insult"],
    );
    now.branch[0].hidden = true;
    assert_eq!(what_events_do(&now, &[]), []);
    now.branch[0].hidden = false;
    now.branch[0].out_of_character =
        Some(serde_json::from_value(json!({ "reader": "everyone", "standing": false })).unwrap());
    assert_eq!(what_events_do(&now, &[]), []);
}

#[test]
fn what_is_switched_off_in_this_story_stays_out() {
    let mut now = story(
        vec![event(DUEL, "Duel", vec![words("insult")])],
        &["insult"],
    );
    let usage = json!({ "enabled": false });
    now.roleplay.adjusted =
        vec![serde_json::from_value(json!({ "piece": id(DUEL), "usage": usage })).unwrap()];
    assert_eq!(what_events_do(&now, &[]), []);
}

#[test]
fn a_point_is_watched_for_only_if_the_user_wants_it() {
    let events = vec![
        event(STORM, "Storm", vec![point("The bridge breaks", false)]),
        event(
            DUEL,
            "Duel",
            vec![point("Somebody draws\na sword{{// NOTE}}", true)],
        ),
    ];
    let mut now = story(events, &["\"Draw!\""]);
    let watched = watch_for(&now, 9).unwrap();
    let asks: Vec<&str> = watched
        .questions
        .iter()
        .map(|q| q.ask.expose().as_str())
        .collect();
    assert_eq!(
        asks,
        ["Has this happened by the end of the last message: Somebody draws a sword?"]
    );
    assert_eq!(
        watched.state,
        r#"{"messages":[{"speaker":"Narrator","text":"\"Draw!\""}]}"#
    );
    assert_eq!(watch_for(&now, 0), None);
    let read = |answer: Option<Vec<f32>>| read_the_watched(&watched, &[answer]);
    for nothing in [
        None,
        Some(vec![0.39]),
        Some(vec![0.9, 0.1]),
        Some(vec![7.0]),
        Some(vec![]),
    ] {
        assert_eq!(read(nothing), []);
    }
    let found = read(Some(vec![0.8]));
    assert_eq!(store(&mut now, &found), [(id(DUEL), EventStep::Started)]);

    // Now it runs, and how it ends is watched for.
    now.branch.push(said(200, "\"I yield.\""));
    let watched = watch_for(&now, 9).unwrap();
    assert_eq!(
        watched.means,
        [Reached::Outcome {
            event: id(DUEL),
            outcome: id(WON)
        }]
    );
    now.books[0].pieces[1].usage.enabled = false;
    assert_eq!(watch_for(&now, 9), None);
    now.books[0].pieces[1].usage.enabled = true;
    let found = read_the_watched(&watched, &[Some(vec![1.0])]);
    let ended = EventStep::Ended {
        outcome: Some(id(WON)),
    };
    assert_eq!(store(&mut now, &found), [(id(DUEL), ended)]);
}

#[test]
fn chance_depends_on_the_seed_alone() {
    let mut now = story(
        vec![event(STORM, "Storm", vec![Start::Chance { percent: 50 }])],
        &["Rain."],
    );
    let mut began = 0;
    for seed in 0..200 {
        now.turn_seed = seed;
        let changes = what_events_do(&now, &[]);
        assert_eq!(changes, what_events_do(&now, &[]));
        began += usize::from(changes[0].change == EventStep::Started);
    }
    assert!((70..130).contains(&began), "{began}");
}
