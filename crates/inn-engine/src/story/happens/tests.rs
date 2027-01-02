use inn_protocol::{
    Again, DayPart, EventStep, NarratorStyle, Outcome, Plan, SavedRoleplay, Speaker, TimeOfDay,
};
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
            reveals: None,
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
        ways: Vec::new(),
        beyond: Vec::new(),
        levels: None,
        close: None,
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
fn what_comes_some_time_waits_until_a_tender_moment_is_over() {
    let some = Start::Sometime {
        since: 1,
        from: 1,
        until: 1,
    };
    let mut now = story(
        vec![event(STORM, "Storm", vec![some])],
        &["Rain.", "She kisses him, and he kisses her back."],
    );
    assert_eq!(store(&mut now, &[]), []);
    for at in 0..5 {
        assert_eq!(store(&mut now, &[]), [], "{at}");
        now.branch.push(said(200 + at, "They count the coins."));
    }
    assert_eq!(store(&mut now, &[]), [(id(STORM), EventStep::Started)]);
}

#[test]
fn the_length_for_events_is_the_one_by_which_they_begin() {
    let mut now = story(Vec::new(), &["Rain.", "What is the weather?", "More rain."]);
    now.branch[1].out_of_character =
        Some(serde_json::from_value(json!({ "reader": "everyone", "standing": false })).unwrap());
    let since = u32::try_from(length_for_events(&now)).unwrap();
    assert_eq!(since, 2);
    let some = Start::Sometime {
        since,
        from: 2,
        until: 2,
    };
    now.books[0].pieces = vec![event(STORM, "Storm", vec![some])];
    assert_eq!(store(&mut now, &[]), []);
    now.branch.push(said(200, "Still."));
    assert_eq!(store(&mut now, &[]), []);
    now.branch.push(said(201, "And still."));
    assert_eq!(store(&mut now, &[]), [(id(STORM), EventStep::Started)]);
}

#[test]
fn what_comes_some_time_never_begins_right_after_a_no() {
    let some = Start::Sometime {
        since: 0,
        from: 1,
        until: 1,
    };
    let mut texts = vec!["Rain."; 24];
    texts.push("She kisses him.");
    texts.push("\"Stop.\"");
    let mut now = story(vec![event(STORM, "Storm", vec![some])], &texts);
    now.branch.last_mut().unwrap().from = Speaker::Persona(id(9));
    assert_eq!(store(&mut now, &[]), [], "though it is late");
    let mut waited = 0;
    loop {
        now.branch.push(said(200 + waited, "They count the coins."));
        waited += 1;
        if !store(&mut now, &[]).is_empty() {
            break;
        }
        assert!(waited < 8, "not for good");
    }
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

fn at(day: Option<u16>, time: Option<TimeOfDay>) -> Start<Uuid> {
    Start::AtTime { day, time }
}

const EVENING: Option<TimeOfDay> = Some(TimeOfDay::Part(DayPart::Evening));
const STARTED: EventStep = EventStep::Started;

/// A message after which the story is at this time.
fn stamped(n: u128, time: &str) -> SavedMessage {
    SavedMessage {
        stamp: Some(serde_json::from_value(json!({ "stamp": { "time": time } })).unwrap()),
        ..said(n, "It rains.")
    }
}

/// Adds messages with these times and stores what happens. Which events began at each.
fn play(now: &mut Story, times: &[&str]) -> Vec<Vec<Uuid>> {
    let began = times.iter().map(|time| {
        let n = 1_000 + now.branch.len() as u128;
        now.branch.push(stamped(n, time));
        let changes = store(now, &[]).into_iter();
        changes
            .filter(|(_, change)| *change == STARTED)
            .map(|(event, _)| event)
            .collect()
    });
    began.collect()
}

#[test]
fn an_event_begins_when_the_story_comes_to_its_time() {
    let feast = event(STORM, "Feast", vec![at(Some(3), EVENING)]);
    let ferry = TimeOfDay::Clock { hour: 9, minute: 0 };
    let ferry = event(DUEL, "Ferry", vec![at(Some(2), Some(ferry))]);
    let mut now = story(vec![feast, ferry], &[]);
    let days = [
        "Day 1, evening",
        "The next morning",
        "Nine in the morning",
        "Evening",
        "Day 3, noon",
        "Dusk",
        "Night",
    ];
    let (feast, ferry) = (id(STORM), id(DUEL));
    let began = play(&mut now, &days);
    let none = Vec::new;
    assert_eq!(
        began,
        [
            none(),
            none(),
            vec![ferry],
            none(),
            none(),
            vec![feast],
            none()
        ]
    );
    let time = time_in_story(&now).unwrap();
    assert_eq!((time.day, time.part), (3, Some(DayPart::Night)));
}

#[test]
fn going_back_or_another_branch_undoes_an_event_that_time_began() {
    let feast = || event(STORM, "Feast", vec![at(Some(2), None)]);
    let mut now = story(vec![feast()], &[]);
    let times = ["Day 1, noon", "Day 2, morning", "Noon"];
    assert_eq!(play(&mut now, &times), [vec![], vec![id(STORM)], vec![]]);
    now.branch.truncate(1);
    assert!(where_events_stand(&now).is_empty());
    // It goes another way from there, and comes to that day again.
    let times = ["Evening", "The next day"];
    assert_eq!(play(&mut now, &times), [vec![], vec![id(STORM)]]);
}

#[test]
fn a_long_skip_begins_what_it_passes_one_after_the_other() {
    let events = vec![
        event(1, "Third", vec![at(Some(4), None)]),
        event(2, "First", vec![at(Some(2), EVENING)]),
        event(3, "Second", vec![at(Some(3), None)]),
        event(4, "Not yet", vec![at(Some(30), None)]),
    ];
    let mut now = story(events, &[]);
    let times = [
        "Day 1",
        "Two weeks later",
        "Two weeks later",
        "Noon",
        "Evening",
    ];
    assert_eq!(
        play(&mut now, &times),
        [vec![], vec![id(2)], vec![id(3)], vec![id(1)], vec![]]
    );
}

#[test]
fn a_day_that_was_over_when_the_event_was_written_does_not_begin_it() {
    let mut now = story(Vec::new(), &[]);
    play(&mut now, &["Day 1", "Day 5, morning"]);
    let events = &mut now.books[0].pieces;
    events.push(event(STORM, "Too late", vec![at(Some(3), None)]));
    events.push(event(DUEL, "Today", vec![at(Some(5), None)]));
    let times = ["Noon", "Evening", "Day 6"];
    assert_eq!(play(&mut now, &times), [vec![id(DUEL)], vec![], vec![]]);
}

#[test]
fn a_time_that_the_user_corrects_counts_with_the_next_message() {
    let feast = event(STORM, "Feast", vec![at(Some(3), None)]);
    let mut now = story(vec![feast], &[]);
    play(&mut now, &["Day 1", "Day 2"]);
    let stamp = now.branch[1].stamp.as_mut().unwrap();
    stamp.stamp.time = "Day 4".to_owned().into();
    stamp.by_hand = true;
    now.branch.push(said(200, "Rain."));
    assert_eq!(store(&mut now, &[]), [(id(STORM), STARTED)]);
}

#[test]
fn every_evening_is_once_a_day_and_not_the_one_in_which_it_was_written() {
    let mut now = story(Vec::new(), &[]);
    play(&mut now, &["Day 1, noon", "Evening"]);
    let mut bells = event(STORM, "Bells", vec![at(None, EVENING)]);
    let plan = bells.plan.as_mut().unwrap();
    plan.lasts = Some(1);
    plan.again = Again::AfterPause { messages: 1 };
    now.books[0].pieces.push(bells);
    let times = [
        "Late evening",
        "Night",
        "The next morning",
        "Evening",
        "Late evening",
        "Late afternoon",
        "Evening",
        "Night",
        "Day 3, noon",
        "Sunset",
    ];
    let began = play(&mut now, &times);
    let at: Vec<usize> = (0..)
        .zip(began)
        .filter(|(_, all)| !all.is_empty())
        .map(|(at, _)| at)
        .collect();
    assert_eq!(at, [3, 9]);
}

#[test]
fn a_time_that_nobody_can_read_begins_nothing() {
    let events = vec![
        event(1, "A day", vec![at(Some(1), None)]),
        event(2, "Later", vec![at(Some(2), None)]),
        event(3, "Evenings", vec![at(None, EVENING)]),
    ];
    let mut now = story(events, &["Rain."]);
    let times = [
        "Later",
        "Stardate 4123.7",
        "",
        "Soon after",
        "Ten years ago, evening",
    ];
    assert!(play(&mut now, &times).concat().is_empty());
    assert_eq!(time_in_story(&now), None);
}

#[test]
fn a_group_goes_by_its_own_time() {
    let feast = event(STORM, "Feast", vec![at(Some(3), None)]);
    let mut now = story(vec![feast], &[]);
    now.roleplay
        .personas
        .push(serde_json::from_value(json!({ "id": id(8), "kind": "persona" })).unwrap());
    now.characters.push(piece(8, "Ada"));
    let ada = json!({ "piece": id(8), "place": "stage" });
    now.roleplay.cast.push(serde_json::from_value(ada).unwrap());
    let heard = |n, time, who: &[u128]| {
        let known: Vec<Uuid> = who.iter().map(|one| id(*one)).collect();
        SavedMessage {
            present: serde_json::from_value(json!({ "known": known })).unwrap(),
            ..stamped(n, time)
        }
    };
    now.branch = vec![heard(100, "Day 1", &[8, 9])];
    now.roleplay = super::super::split(&now.roleplay, &[id(8)], id(40));
    assert_eq!(now.roleplay.elsewhere.len(), 1);

    // Three days pass where Ada is. Here it is still the first.
    now.branch.push(heard(101, "Day 3", &[8]));
    now.branch.push(heard(102, "Day 1, noon", &[9]));
    assert_eq!(time_in_story(&now).unwrap().day, 1);
    assert_eq!(what_events_do(&now, &[]), []);
    now.branch.push(heard(103, "Day 3", &[9]));
    assert_eq!(store(&mut now, &[]), [(id(STORM), STARTED)]);
}

#[test]
fn an_event_is_not_over_before_the_narrator_has_told_it() {
    let played = |narrated_at: Option<u128>, style: NarratorStyle| {
        let mut storm = event(STORM, "Storm", vec![words("thunder")]);
        storm.plan.as_mut().unwrap().lasts = Some(2);
        let mut now = story(vec![storm], &["Thunder!"]);
        now.roleplay.narrator.style = style;
        assert_eq!(store(&mut now, &[]), [(id(STORM), EventStep::Started)]);
        (201..230).find(|n| {
            let mut next = said(*n, "Go on.");
            if narrated_at != Some(*n) {
                next.from = Speaker::Persona(id(9));
            }
            now.branch.push(next);
            !store(&mut now, &[]).is_empty()
        })
    };
    assert_eq!(played(Some(201), NarratorStyle::default()), Some(202));
    // Once it is told, what was planned counts again.
    assert_eq!(played(Some(205), NarratorStyle::default()), Some(205));
    assert_eq!(played(None, NarratorStyle::default()), Some(214));
    // Where nobody narrates, nobody would ever tell it.
    assert_eq!(played(None, NarratorStyle::None), Some(202));
}
