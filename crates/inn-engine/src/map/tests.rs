use inn_protocol::{
    LedgerChange, LedgerLine, LedgerNotes, LedgerRuns, MapDistance, MapHome, MapPoint, MapShape,
    MapSpot, MapWithin, MessageStamp, Speaker, Stamp,
};
use serde_json::json;

use super::*;
use crate::memory::Limits;
use crate::story::testing::{id, piece, section};

mod rooms;
mod shared;

const TOM: Uuid = Uuid::from_u128(1);
const MARA: Uuid = Uuid::from_u128(2);
const ILSE: Uuid = Uuid::from_u128(3);
const DUKE: Uuid = Uuid::from_u128(4);

const INN: u128 = 10;
const HARBOUR: u128 = 11;
const MARKET: u128 = 12;
const DEN: u128 = 13;

fn place(number: u128, name: &str) -> Piece {
    let mut place = piece(number, name);
    place.kind = KindRef::BuiltIn(BuiltInKind::Place);
    place.summary = format!("{name} in short").into();
    place.sections = vec![
        section(
            number * 10,
            "Look",
            &format!("{name} for all"),
            Reader::Everyone,
        ),
        section(number * 10 + 1, "Kept", "PRIVATE MARKER", Reader::Character),
        section(number * 10 + 2, "Told", "NARRATOR MARKER", Reader::Narrator),
        section(number * 10 + 3, "Note", "NOTE MARKER", Reader::Nobody),
    ];
    place
}

fn on(number: u128) -> MapPlace {
    MapPlace::Piece(id(number))
}

fn loose(name: &str) -> MapPlace {
    MapPlace::Loose(name.to_owned().into())
}

/// An inn, a harbour and a market that everybody may know of, and a den that is a
/// spoiler.
fn question() -> MapQuestion {
    let mut den = place(DEN, "The Grey Den");
    den.spoiler = true;
    den.usage.words.any = vec!["old mill".to_owned().into()];
    den.links = vec![id(MARKET)];
    let mut market = place(MARKET, "Market");
    market.links = vec![id(DEN)];
    let mut inn = place(INN, "The Inn");
    inn.links = vec![id(HARBOUR)];
    let mut harbour = place(HARBOUR, "Harbour");
    harbour.usage.words.any = vec!["pier".to_owned().into()];
    let person = |id, name: &str| MapName {
        id,
        name: name.to_owned(),
    };
    // One message for every way.
    let mut first = StoryMap::new(first_map(id(50)), String::new().into());
    first.distance = MapDistance::Near;
    MapQuestion {
        persona: TOM,
        story: id(50),
        settings: MapSettings::default(),
        maps: vec![first],
        hidden: false,
        shared_ids: HashMap::new(),
        shared_seed: None,
        players: Vec::new(),
        people: vec![
            person(TOM, "Tom"),
            person(MARA, "Mara Venn"),
            person(ILSE, "Ilse"),
            person(DUKE, "Duke Aldric"),
        ],
        pieces: vec![market, den, harbour, inn],
        former_names: Vec::new(),
        messages: Vec::new(),
        ledger: LedgerSettings::default(),
        memories: Vec::new(),
        told: None,
    }
}

impl MapQuestion {
    fn say(&mut self, stamp: &str, present: &[Uuid], text: &str) -> &mut SavedMessage {
        let number = 1_000 + self.messages.len() as u128;
        let stamp = (!stamp.is_empty()).then(|| {
            json!({"stamp": Stamp {
                time: "Evening".to_owned().into(),
                place: stamp.to_owned().into(),
            }})
        });
        let message = json!({
            "id": id(number), "after": null, "written": 0, "from": "narrator", "text": text,
            "hidden": false, "present": Present::Known(present.to_vec()), "stamp": stamp,
            "out_of_character": null,
        });
        self.messages.push(serde_json::from_value(message).unwrap());
        self.messages.last_mut().unwrap()
    }

    /// So many messages in which nothing happens.
    fn pass(&mut self, count: usize, present: &[Uuid]) {
        for _ in 0..count {
            self.say("", present, "Rain.");
        }
    }

    fn person(&self, who: Uuid) -> Option<ShownPerson> {
        self.view()
            .people
            .into_iter()
            .find(|person| person.id == who)
    }

    fn places(&self) -> Vec<MapPlace> {
        self.view()
            .places
            .into_iter()
            .map(|place| place.id)
            .collect()
    }

    fn json(&self) -> String {
        serde_json::to_string(&self.view()).unwrap()
    }
}

fn heads(message: &mut SavedMessage, whose: Uuid, to: Option<&str>, secret: bool) {
    message.ledger.read = Some(message.revision);
    message.ledger.changes.push(LedgerChange {
        whose,
        line: LedgerLine::Heading,
        now: to.map(Into::into),
        secret,
        by_hand: false,
    });
}

fn remembers(message: u128, text: &str) -> MapMemory {
    MapMemory {
        id: "m1".into(),
        text: text.into(),
        messages: vec![id(message).to_string()],
    }
}

/// Tom and Mara are at the inn. Mara says where she goes, and leaves.
fn parting(secret: bool) -> MapQuestion {
    let mut question = question();
    question.say("The inn, by the fire", &[TOM, MARA], "Evening.");
    let last = question.say("", &[TOM, MARA], "She gets up.");
    heads(last, MARA, Some("the harbour"), secret);
    question
}

#[test]
fn places_come_from_pieces_and_stamps_and_ways_from_links_and_steps() {
    let mut question = question();
    assert_eq!(question.places(), [on(INN), on(HARBOUR), on(MARKET)]);
    question.say("Inn, upstairs", &[TOM], "One.");
    question.say("On the pier", &[TOM], "Two.");
    question.say("Smithy (back room)", &[TOM], "Three.");
    question.say("The smithy", &[TOM], "Four.");
    question.say("The Inn", &[TOM], "Five.");
    let view = question.view();
    assert_eq!(
        question.places(),
        [on(INN), on(HARBOUR), on(MARKET), loose("smithy")]
    );
    assert_eq!(view.places[3].name, "Smithy");
    assert_eq!(view.places[3].known, MapKnown::Visited);
    let there = view.places[3].last_there.as_ref().unwrap();
    assert_eq!((there.message, there.time.as_str()), (id(1_003), "Evening"));
    assert_eq!(
        view.ways,
        [
            [on(INN), on(HARBOUR)],
            [on(INN), loose("smithy")],
            [on(HARBOUR), loose("smithy")]
        ]
    );
    // Whatever order the pieces come in.
    question.pieces.reverse();
    assert!(question.view() == view);
}

#[test]
fn a_place_shows_only_its_sections_for_everyone() {
    let mut question = question();
    question.say("The Grey Den", &[TOM], "Tom looks around.");
    let shown = question.json();
    assert!(!shown.contains("MARKER"), "{shown}");
    let den = question.view().places.pop().unwrap();
    assert_eq!(den.id, on(DEN));
    assert_eq!(den.sections.len(), 1);
    // The one line of a spoiler is for the narrator.
    assert_eq!(den.summary, "");
    assert_eq!(question.view().places[0].summary, "The Inn in short");
}

#[test]
fn a_spoiler_leaves_no_trace_until_it_is_named() {
    let mut question = question();
    let mut without = question.clone();
    without.pieces.retain(|piece| piece.id != id(DEN));
    without.pieces[0].links.clear();
    let mut both = |present: &[Uuid], stamp: &str, text: &str| {
        question.say(stamp, present, text);
        without.say(stamp, present, text);
        assert_eq!(question.json(), without.json(), "{text}");
    };
    both(&[TOM, MARA], "Market", "They shop.");
    // Tom is not there for these.
    both(&[MARA], "The Grey Den", "Mara enters the Grey Den.");
    both(&[TOM], "Market", "Tom waits.");
    // A trigger word would tell what the mill is.
    both(&[TOM], "The old mill", "Tom finds the old mill.");
    // These are not part of the story.
    question.say("The Grey Den", &[TOM], "x").hidden = true;
    let aside = question.say("The Grey Den", &[TOM], "The Grey Den?");
    aside.out_of_character = Some(
        serde_json::from_value(json!({"reader": "everyone"})).unwrap_or_else(|_| {
            serde_json::from_value(json!({"reader": "outside", "keep": false})).unwrap()
        }),
    );
    let own = question.say("", &[TOM], "Tom nods. ((Is this the Grey Den?))");
    own.from = Speaker::Persona(TOM);
    assert!(!question.places().contains(&on(DEN)));
}

#[test]
fn a_spoiler_that_was_only_named_has_a_name_and_nothing_else() {
    let mut question = question();
    question.say("Market", &[TOM], "They speak of the grey den.");
    let view = question.view();
    let den = view.places.last().unwrap();
    assert_eq!(
        (den.name.as_str(), den.known),
        ("The Grey Den", MapKnown::Named)
    );
    assert!(den.summary.is_empty() && den.sections.is_empty() && den.last_there.is_none());
    // Its links would say where it is.
    assert_eq!(view.ways, [[on(INN), on(HARBOUR)]]);
    question.say("The Grey Den", &[TOM], "Tom enters.");
    let view = question.view();
    assert_eq!(view.places.last().unwrap().sections.len(), 1);
    assert!(view.ways.contains(&[on(MARKET), on(DEN)]));
}

#[test]
fn a_place_that_is_switched_off_is_not_on_the_map() {
    let mut question = question();
    question.pieces[0].usage.enabled = false;
    assert_eq!(question.places(), [on(INN), on(HARBOUR)]);
}

#[test]
fn people_stand_where_the_persona_last_saw_them() {
    let mut question = question();
    question.say("The Inn", &[TOM, MARA], "Hello.");
    question.say("Market", &[MARA, DUKE], "Mara meets somebody.");
    question.say("Harbour", &[TOM, ILSE], "Later.");
    let view = question.view();
    let ids: Vec<Uuid> = view.people.iter().map(|person| person.id).collect();
    // The duke is not even hinted at.
    assert_eq!(ids, [TOM, MARA, ILSE]);
    let mara = question.person(MARA).unwrap();
    assert_eq!((mara.at, mara.here), (Some(on(INN)), false));
    let seen = mara.seen.unwrap();
    assert_eq!(
        (seen.moment.message, seen.place),
        (id(1_000), Some(on(INN)))
    );
    assert_eq!(question.person(ILSE).unwrap().at, Some(on(HARBOUR)));
    assert!(question.person(TOM).unwrap().here);
    // The way to where Tom was not is no way of his.
    assert_eq!(view.ways, [[on(INN), on(HARBOUR)]]);
    // Another persona knows something else.
    question.persona = MARA;
    let view = question.view();
    assert_eq!(view.people[2].id, DUKE);
    assert_eq!(view.people[2].at, Some(on(MARKET)));
    assert!(question.person(ILSE).is_none());
    // Taken back, it is as it was.
    question.persona = TOM;
    question.messages.truncate(1);
    assert!(question.person(ILSE).is_none() && question.person(MARA).unwrap().here);
}

#[test]
fn an_imported_chat_does_not_name_those_who_are_silent() {
    let mut question = question();
    let message = question.say("The Inn", &[], "Hello.");
    message.present = Present::Unknown;
    message.from = Speaker::Character(MARA);
    let ids: Vec<Uuid> = question.view().people.iter().map(|p| p.id).collect();
    assert_eq!(ids, [TOM, MARA]);
}

#[test]
fn whoever_comes_in_sees_where_they_are() {
    let mut question = question();
    question.say("The Grey Den", &[MARA], "Mara waits.");
    question.say("", &[MARA, TOM], "Tom comes in.");
    assert_eq!(question.person(MARA).unwrap().at, Some(on(DEN)));
}

#[test]
fn an_open_line_sets_somebody_walking_once_they_part() {
    let mut question = parting(false);
    question.maps[0].distance = MapDistance::Far;
    let mara = question.person(MARA).unwrap();
    assert!(mara.here && mara.at == Some(on(INN)) && mara.said.is_none());
    question.pass(1, &[TOM, MARA]);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(INN)));
    question.pass(1, &[TOM]);
    let mara = question.person(MARA).unwrap();
    let walk = mara.walk.unwrap();
    assert_eq!((walk.from, walk.to), (Some(on(INN)), on(HARBOUR)));
    assert!(walk.begun == 1 && walk.takes >= 3);
    assert_eq!(walk.route.unwrap().messages, walk.takes);
    assert_eq!(mara.said, Some(Said::Message(id(1_001))));
    assert_eq!((mara.at, mara.here), (None, false));
    question.pass(walk.takes as usize - 1, &[TOM]);
    let mara = question.person(MARA).unwrap();
    assert_eq!((mara.at, mara.walk.is_none()), (Some(on(HARBOUR)), true));
    // Without a usual place they stay.
    question.pass(40, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(HARBOUR)));
    // Taken back, they are on the way again.
    question.messages.truncate(4);
    assert!(question.person(MARA).unwrap().walk.is_some());
    // While the Ledger is off, nothing it said counts.
    question.ledger.runs = LedgerRuns::Off;
    assert_eq!(question.person(MARA).unwrap().at, Some(on(INN)));
}

#[test]
fn a_secret_or_missed_line_moves_nobody() {
    let mut secret = parting(true);
    let mut plain = question();
    plain.say("The inn, by the fire", &[TOM, MARA], "Evening.");
    plain.say("", &[TOM, MARA], "She gets up.");
    secret.pass(3, &[TOM]);
    plain.pass(3, &[TOM]);
    assert_eq!(secret.json(), plain.json());

    let mut missed = question();
    missed.say("The Inn", &[TOM, MARA], "Evening.");
    let away = missed.say("", &[MARA, ILSE], "She tells Ilse.");
    heads(away, MARA, Some("the smithy"), false);
    missed.pass(3, &[TOM]);
    let mara = missed.person(MARA).unwrap();
    assert_eq!((mara.at, mara.said), (Some(on(INN)), None));
    assert!(!missed.json().to_lowercase().contains("smithy"));
    // Ilse knows.
    missed.persona = ILSE;
    assert_eq!(missed.person(MARA).unwrap().at, Some(loose("smithy")));
}

#[test]
fn the_user_takes_a_line_back_from_everyone_by_making_it_secret() {
    let mut question = parting(false);
    let last = question.messages.last_mut().unwrap();
    heads(last, MARA, Some("the harbour"), true);
    last.ledger.changes[1].by_hand = true;
    question.pass(3, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(INN)));
}

#[test]
fn the_story_wins_over_a_walk() {
    // Met elsewhere, she is there, and does not go on when they part again.
    let mut question = parting(false);
    question.pass(3, &[TOM]);
    question.say("Market", &[TOM, MARA], "There she is.");
    question.pass(3, &[TOM]);
    let mara = question.person(MARA).unwrap();
    assert_eq!((mara.at, mara.said), (Some(on(MARKET)), None));

    // Told that she does not go on, she stays where she has got to.
    let mut question = parting(false);
    question.pass(2, &[TOM]);
    heads(question.say("", &[TOM], "A letter."), MARA, None, false);
    question.pass(20, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(HARBOUR)));

    // Told that she goes elsewhere, she sets out from there.
    heads(
        question.say("", &[TOM], "Another."),
        MARA,
        Some("Smithy"),
        false,
    );
    question.pass(4, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().at, Some(loose("smithy")));

    // Taken along, she is where they both are.
    let mut question = parting(false);
    question.say("Harbour", &[TOM, MARA], "They arrive.");
    question.pass(3, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().said, None);
}

#[test]
fn after_a_stay_they_go_to_their_usual_place() {
    let mut question = parting(false);
    let home = |place| {
        vec![MapHome {
            who: MARA,
            place: on(place),
        }]
    };
    question.settings.homes = home(MARKET);
    let mut left = Vec::new();
    for seed in 0..40 {
        question.settings.seed = seed;
        question.messages.truncate(2);
        let mut there = 0;
        for _ in 0..30 {
            question.pass(1, &[TOM]);
            let mara = question.person(MARA).unwrap();
            there += usize::from(mara.at == Some(on(HARBOUR)));
        }
        assert_eq!(question.person(MARA).unwrap().at, Some(on(MARKET)));
        left.push(there);
    }
    left.sort_unstable();
    left.dedup();
    assert!(left.len() > 5, "{left:?}");
    assert!(left[0] > STAY && left[left.len() - 1] <= 1 + STAY + STAY_MORE);
    // A usual place that Tom has not heard of is not given away.
    question.settings.homes = home(DEN);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(HARBOUR)));
    assert!(!question.json().contains("Den"));
}

#[test]
fn two_who_were_both_there_see_the_same_walk() {
    let mut question = question();
    question.say("The Inn", &[TOM, ILSE, MARA], "Evening.");
    heads(
        question.say("", &[TOM, ILSE, MARA], "She goes."),
        MARA,
        Some("the harbour"),
        false,
    );
    question.settings.homes = vec![MapHome {
        who: MARA,
        place: on(MARKET),
    }];
    for turn in 0..25 {
        // They are not together any more.
        question.pass(1, if turn % 2 == 0 { &[TOM] } else { &[ILSE] });
        question.persona = TOM;
        let tom = question.person(MARA);
        question.persona = ILSE;
        assert!(tom == question.person(MARA));
    }
}

#[test]
fn a_known_memory_moves_somebody_as_said_to_be() {
    let mut question = question();
    question.say("The Inn", &[TOM, MARA], "Evening.");
    question.say("Market", &[TOM, ILSE], "Ilse talks.");
    question.pass(3, &[TOM]);
    question.memories = vec![remembers(1_001, "Mara left for the harbour.")];
    let mara = question.person(MARA).unwrap();
    assert_eq!(mara.at, Some(on(HARBOUR)));
    assert_eq!(mara.said, Some(Said::Memory("m1".into())));
    assert_eq!(mara.seen.unwrap().place, Some(on(INN)));

    let stays = |question: &MapQuestion| {
        let mara = question.person(MARA).unwrap();
        assert_eq!((mara.at, mara.said), (Some(on(INN)), None));
    };
    // A memory of a place that Tom has not heard of does not name it to him.
    question.memories = vec![remembers(1_001, "Mara left for the Grey Den.")];
    stays(&question);
    assert!(!question.json().contains("Den"));
    // Nor does one of somebody he has not met.
    question.memories = vec![remembers(1_001, "Duke Aldric left for the harbour.")];
    stays(&question);
    assert!(question.person(DUKE).is_none());
    // Older than what he saw, or from no message.
    question.memories = vec![remembers(1_001, "Mara left for the harbour.")];
    question.memories[0].messages.clear();
    stays(&question);
    question.memories = vec![remembers(1_000, "Mara left for the harbour.")];
    question.say("The Inn", &[TOM, MARA], "She is back.");
    question.pass(3, &[TOM]);
    stays(&question);
}

#[test]
fn show_everyone_shows_where_people_really_are_and_no_more() {
    let mut question = parting(true);
    question.say("Smithy", &[ILSE], "Ilse works.");
    question.say("The old mill", &[DUKE], "SECRET SCENE");
    let before = question.view();
    question.settings.everyone = true;
    let view = question.view();
    let mara = question.person(MARA).unwrap();
    assert_eq!(mara.at, Some(on(HARBOUR)));
    assert!(mara.shown && mara.said.is_none() && !mara.somewhere);
    // Nobody has told Tom of these two.
    assert!(question.person(ILSE).is_none() && question.person(DUKE).is_none());
    // What the persona knows stays as it is.
    assert!(view.places == before.places && view.ways == before.ways);

    question.say("The Inn", &[TOM], "Ilse and the Duke are spoken of.");
    let ilse = question.person(ILSE).unwrap();
    assert_eq!((ilse.at, ilse.shown), (Some(loose("smithy")), true));
    assert!(ilse.seen.is_none());
    let added = question.view().places.pop().unwrap();
    assert_eq!(
        (added.known, added.last_there.is_none()),
        (MapKnown::Shown, true)
    );
    let duke = question.person(DUKE).unwrap();
    assert!(duke.somewhere && duke.shown && duke.at.is_none() && duke.walk.is_none());
    let shown = question.json();
    for secret in ["Den", "mill", "SECRET", &id(DEN).to_string()] {
        assert!(!shown.contains(secret), "{secret}");
    }
    // Whoever is in the scene is not "shown".
    assert!(!question.person(TOM).unwrap().shown);
}

/// With the same ids for all, as if every message had been sent.
fn record(host: &MapQuestion, personas: &[Uuid]) -> Vec<Whereabouts> {
    let mut host = host.clone();
    host.shared_ids = ids(&host).map(|id| (id, id)).collect();
    host.whereabouts(&everything(&host, personas))
}

fn ids(host: &MapQuestion) -> impl Iterator<Item = Uuid> + use<> {
    let people = host.people.iter().map(|one| one.id);
    let pieces = host.pieces.iter().map(|one| one.id);
    let messages = host.messages.iter().map(|one| one.id);
    let all: Vec<Uuid> = people.chain(pieces).chain(messages).collect();
    all.into_iter()
}

fn everything(host: &MapQuestion, personas: &[Uuid]) -> MapSent {
    MapSent {
        user: "Sam".to_owned().into(),
        personas: personas.to_vec(),
        players: Vec::new(),
        stamps: true,
        messages: host.messages.iter().map(|one| one.id).collect(),
        unseen: Vec::new(),
    }
}

#[test]
fn a_scene_that_stayed_with_the_host_names_no_place_and_nobody() {
    let mut host = question();
    host.settings.everyone = true;
    host.say("The Old Gate", &[TOM, ILSE], "From before.");
    host.say("The Inn", &[TOM, MARA], "Evening.");
    host.say("Cell of the prince", &[MARA, DUKE], "It stays.");
    host.shared_ids = ids(&host)
        .map(|id| (id, Uuid::from_u128(id.as_u128() + 50_000)))
        .collect();
    let new = |id: Uuid| Uuid::from_u128(id.as_u128() + 50_000);
    let mut sent = everything(&host, &[TOM]);
    sent.messages = vec![host.messages[1].id];
    let told = host.whereabouts(&sent);
    let who: Vec<Uuid> = told.iter().map(|one| one.who).collect();
    // Ilse was there before the story was opened, and the duke was never met.
    assert_eq!(who, [new(TOM), new(MARA)]);
    assert_eq!(told[0].at, Some(MapPlace::Piece(new(id(INN)))));
    assert!(told[1].at.is_none() && told[1].to.is_none());

    // The place from before, once somebody goes there unseen.
    host.say("The Old Gate", &[MARA], "It stays too.");
    host.shared_ids.insert(host.messages[3].id, id(70_000));
    assert!(host.whereabouts(&sent)[1].at.is_none());
    sent.messages.push(host.messages[0].id);
    let told = host.whereabouts(&sent);
    assert_eq!(
        (told[1].who, &told[1].at),
        (new(MARA), &Some(loose("old gate")))
    );

    // Whoever is not shown yet, and whatever has no shared id.
    sent.unseen = vec![MARA];
    assert!(
        host.whereabouts(&sent)
            .iter()
            .all(|one| one.who != new(MARA))
    );
    host.shared_ids.remove(&id(INN));
    host.shared_ids.remove(&TOM);
    let told = host.whereabouts(&sent);
    assert!(told.iter().all(|one| one.who != new(TOM) && one.who != TOM));
    host.shared_ids.insert(TOM, new(TOM));
    assert!(host.whereabouts(&sent)[0].at.is_none());
}

#[test]
fn a_walk_that_began_in_a_message_that_stayed_goes_on_from_one_that_left() {
    let mut host = parting(true);
    host.settings.everyone = true;
    host.maps[0].distance = MapDistance::Far;
    host.say("", &[TOM], "The harbour bell rings.");
    host.pass(1, &[TOM]);
    host.shared_ids = ids(&host).map(|id| (id, id)).collect();
    let mut sent = everything(&host, &[TOM]);
    let way = |sent: &MapSent| {
        let told = host.whereabouts(sent);
        let mara = told.into_iter().find(|one| one.who == MARA).unwrap();
        mara.to.unwrap()
    };
    let whole = way(&sent);
    assert_eq!((whole.since, whole.done), (host.messages[1].id, 0));
    sent.messages.remove(1);
    let cut = way(&sent);
    assert_eq!(cut.since, host.messages.last().unwrap().id);
    assert_eq!((cut.done, cut.takes), (2, whole.takes));
}

#[test]
fn the_other_players_get_no_more_than_where_somebody_is() {
    let mut host = parting(true);
    host.settings.everyone = true;
    host.say("The Grey Den", &[MARA, DUKE], "SECRET SCENE");
    heads(
        host.messages.last_mut().unwrap(),
        MARA,
        Some("the secret meadow"),
        true,
    );
    host.say("The Inn", &[TOM, ILSE], "Talk of the Duke.");
    host.pass(3, &[TOM, ILSE]);
    let told = record(&host, &[TOM, ILSE]);
    let text = serde_json::to_string(&told).unwrap();
    // The duke was only spoken of, and nobody met him.
    assert!(told.iter().all(|one| one.who != DUKE));
    for secret in ["meadow", "SECRET", &id(DEN).to_string()] {
        assert!(!text.contains(secret), "{secret} {text}");
    }
    let mara = told.iter().find(|one| one.who == MARA).unwrap();
    assert!(mara.at.is_none() && mara.to.is_none());

    // The player's browser has only the open lines.
    let mut player = host.clone();
    for message in &mut player.messages {
        message.ledger = LedgerNotes::default();
    }
    player.pieces.retain(|piece| !piece.spoiler);
    player.told = Some(told);
    let mara = player.person(MARA).unwrap();
    assert!(mara.somewhere && mara.shown);
    // Switched off, it changes nothing.
    player.settings.everyone = false;
    let off = player.json();
    player.told = None;
    assert_eq!(off, player.json());
}

#[test]
fn a_spoiler_that_the_persona_knows_by_another_name_keeps_it() {
    let mut host = question();
    host.settings.everyone = true;
    host.say("The old mill", &[TOM, MARA], "They look around.");
    let known = |question: &MapQuestion, who| {
        let person = question.person(who).unwrap();
        assert_eq!(person.at, Some(loose("old mill")));
        assert!(!person.somewhere && !question.json().contains("Den"));
        person.shown
    };
    assert!(!known(&host, TOM) && !known(&host, MARA));
    let mut player = host.clone();
    player.told = Some(record(&host, &[TOM]));
    assert!(!known(&player, TOM) && !known(&player, MARA));
    // Mara went away without Tom and came back there.
    host.say("Market", &[MARA], "She shops.");
    host.say("Old mill", &[MARA], "She returns.");
    host.say("Market", &[TOM], "Tom shops.");
    assert!(!known(&host, MARA));
}

#[test]
fn what_the_host_sent_neither_adds_people_nor_moves_those_in_sight() {
    let mut player = question();
    player.settings.everyone = true;
    player.say("The Inn", &[TOM, MARA], "Evening.");
    let at = |who, place| Whereabouts {
        who,
        at: Some(on(place)),
        to: None,
    };
    player.told = Some(vec![at(DUKE, MARKET), at(MARA, MARKET)]);
    assert!(player.person(DUKE).is_none());
    let mara = player.person(MARA).unwrap();
    assert!(mara.here && !mara.shown && mara.at == Some(on(INN)));
    player.pass(1, &[TOM]);
    let mara = player.person(MARA).unwrap();
    assert!(mara.shown && mara.at == Some(on(MARKET)));
}

#[test]
fn a_piece_that_no_persona_has_met_is_not_sent() {
    let mut host = question();
    host.settings.everyone = true;
    host.say("The Inn", &[TOM, MARA], "Evening.");
    host.say("Harbour", &[MARA], "Mara waits.");
    let told = record(&host, &[TOM]);
    assert_eq!(told[1].who, MARA);
    assert!(told[1].at.is_none());
    host.say("Harbour", &[TOM], "Tom comes later.");
    assert_eq!(record(&host, &[TOM])[1].at, Some(on(HARBOUR)));
}

#[test]
fn the_other_players_see_the_walk_that_the_host_sees() {
    let mut host = parting(true);
    host.settings.everyone = true;
    host.maps[0].distance = MapDistance::Far;
    host.pass(1, &[TOM]);
    let told = record(&host, &[TOM]);
    let mara = told.iter().find(|one| one.who == MARA).unwrap();
    // No player has heard of the harbour yet. How far it is would be a hint.
    assert!(mara.at.is_none() && mara.to.is_none());
    host.say("", &[TOM], "The harbour bell rings.");
    host.messages.remove(2);
    let mut player = host.clone();
    let told = record(&host, &[TOM]);
    let mara = told.iter().find(|one| one.who == MARA).unwrap();
    let to = mara.to.as_ref().unwrap();
    assert_eq!((to.since, to.done), (id(1_001), 0));
    assert!(to.takes >= 3);
    let takes = to.takes as usize;
    player.told = Some(told);
    player.messages[1].ledger = LedgerNotes::default();
    assert!(host.person(MARA).unwrap().walk.is_some());
    assert!(host.person(MARA) == player.person(MARA));
    // The players write on while the host is away.
    player.pass(takes, &[TOM]);
    assert_eq!(player.person(MARA).unwrap().at, Some(on(HARBOUR)));
}

fn told(question: &MapQuestion, reader: LedgerReader) -> String {
    told_without(question, reader, &[])
}

/// `left_out` are the messages that only another group heard.
fn told_without(question: &MapQuestion, reader: LedgerReader, left_out: &[Uuid]) -> String {
    let mut ledger = question.open_ledger();
    ledger.set_map(Some(LedgerMap {
        story: question.story,
        settings: question.settings.clone(),
        maps: question.maps.clone(),
        pieces: question.pieces.clone(),
        former_names: question.former_names.clone(),
        shared_ids: HashMap::new(),
        shared_seed: None,
    }));
    let person =
        |name: &MapName| serde_json::from_value(json!({"id": name.id, "name": name.name})).unwrap();
    let people: Vec<LedgerPerson> = question.people.iter().map(person).collect();
    let limits = Limits {
        tokens: 4_000,
        count: &|text| text.len() / 4,
    };
    ledger
        .tell(reader, &[TOM, ILSE], &people, left_out, limits)
        .join("\n")
}

#[test]
fn a_group_is_not_told_who_set_out_in_front_of_another() {
    let mut question = parting(false);
    question.say("", &[TOM, ILSE], "Where is Mara Venn?");
    let parted = question.messages[1].id;
    for reader in [LedgerReader::Narrator, LedgerReader::Character(TOM)] {
        assert!(told(&question, reader).contains("at Harbour by now"));
        let text = told_without(&question, reader, &[parted]);
        assert!(
            !text.contains("arbour") && !text.contains("by now"),
            "{text}"
        );
    }
}

#[test]
fn the_prompt_says_what_the_map_shows() {
    let tom = LedgerReader::Character(TOM);
    let mut question = parting(false);
    question.say("", &[TOM, ILSE], "Where is Mara Venn?");
    let text = told(&question, tom);
    assert!(
        text.contains("on the way to the harbour (at Harbour by now)"),
        "{text}"
    );
    // Ilse was not there when Mara said it.
    let ilse = told(&question, LedgerReader::Character(ILSE));
    assert!(!ilse.contains("arbour"), "{ilse}");
    let narrator = told(&question, LedgerReader::Narrator);
    assert!(
        narrator.contains("of the others here, only known to Tom"),
        "{narrator}"
    );
    // The setting is for the screen alone.
    question.settings.everyone = true;
    assert_eq!(told(&question, tom), text);

    // Without a map there is only the line.
    question.settings.on = false;
    let text = told(&question, tom);
    assert!(
        text.contains("the harbour") && !text.contains("by now"),
        "{text}"
    );

    let mut secret = parting(true);
    secret.say("", &[TOM, ILSE], "Where is Mara Venn?");
    secret.settings.everyone = true;
    assert!(!told(&secret, tom).contains("arbour"));
    assert!(told(&secret, LedgerReader::Narrator).contains("nobody else knows"));
}

/// The line has only a word that brings the place to mind, and no name.
fn off_to(words: &str) -> MapQuestion {
    let mut question = question();
    question.say("The inn, by the fire", &[TOM, MARA], "Evening.");
    let last = question.say("", &[TOM, MARA], "She gets up.");
    heads(last, MARA, Some(words), false);
    question.say("", &[TOM, ILSE], "Where is Mara Venn?");
    question
}

#[test]
fn the_narrator_hears_that_a_place_is_a_secret() {
    let question = off_to("the old mill");
    let text = told(&question, LedgerReader::Narrator);
    assert!(
        text.contains("the old mill (")
            && text.contains("The Grey Den")
            && text.contains(", a secret so far)"),
        "{text}"
    );
    let text = told(&question, LedgerReader::Character(TOM));
    assert!(
        text.contains("the old mill") && !text.contains("Den"),
        "{text}"
    );
    let text = told(&off_to("the harbour"), LedgerReader::Narrator);
    assert!(!text.contains("secret so far"), "{text}");
}

#[test]
fn a_character_hears_no_name_of_a_place_that_the_line_does_not_say() {
    let tom = LedgerReader::Character(TOM);
    let mut question = off_to("the pier");
    let text = told(&question, tom);
    assert!(
        text.contains("on the way to the pier (there by now)"),
        "{text}"
    );
    question.maps[0].distance = MapDistance::Far;
    let text = told(&question, tom);
    assert!(
        text.contains("on the way to the pier (on the way there)"),
        "{text}"
    );
    let text = told(&question, LedgerReader::Narrator);
    assert!(text.contains("the pier (on the way to Harbour)"), "{text}");
}

#[test]
fn debug_shows_nothing() {
    let mut question = parting(false);
    question.pass(1, &[TOM]);
    let all = format!(
        "{question:?} {:?} {:?}",
        question.view(),
        record(&question, &[TOM])
    );
    for word in ["arbour", "Mara", "Rain", "Inn"] {
        assert!(!all.contains(word), "{word}");
    }
}

#[test]
fn a_stamp_without_a_place_changes_only_the_time() {
    let mut question = question();
    question.say("The Inn", &[TOM], "One.");
    question.say("", &[TOM], "Two.").stamp = Some(MessageStamp {
        stamp: Stamp {
            time: "Night".to_owned().into(),
            place: String::new().into(),
        },
        by_hand: false,
    });
    let seen = question.person(TOM).unwrap().seen.unwrap();
    assert_eq!(
        (seen.place, seen.moment.time.as_str()),
        (Some(on(INN)), "Night")
    );
}

#[test]
fn a_jump_in_time_lets_somebody_arrive() {
    let mut question = parting(false);
    question.maps[0].distance = MapDistance::Far;
    let mut slow = question.clone();
    slow.pass(1, &[TOM]);
    question.say("", &[TOM], "They sleep.").stamp = Some(MessageStamp {
        stamp: Stamp {
            time: "Next morning".to_owned().into(),
            place: String::new().into(),
        },
        by_hand: false,
    });
    let begun = |question: &MapQuestion| question.person(MARA).unwrap().walk.map(|w| w.begun);
    assert_eq!(begun(&slow), Some(1));
    assert!(matches!(begun(&question), None | Some(JUMP)));
}

#[test]
fn a_line_of_the_ledger_counts_more_than_a_memory() {
    let mut question = parting(false);
    question.pass(6, &[TOM]);
    question.memories = vec![remembers(1_003, "Mara went to the market.")];
    assert_eq!(question.person(MARA).unwrap().at, Some(on(HARBOUR)));
}

/// The harbour turned out to be the market, or has another name now.
#[test]
fn messages_from_before_mean_the_place_that_it_is_now() {
    let mut question = parting(false);
    question.pass(6, &[TOM]);
    question.say("The Harbour, at night", &[TOM, ILSE], "Fog.");
    question.pieces.retain(|piece| piece.id != id(HARBOUR));
    let called = |number, name: &str| MapName {
        id: id(number),
        name: name.to_owned(),
    };
    question.former_names = vec![called(MARKET, "The Harbour")];
    assert_eq!(question.person(MARA).unwrap().at, Some(on(MARKET)));
    assert_eq!(question.person(ILSE).unwrap().at, Some(on(MARKET)));
    assert_eq!(question.places().len(), 2);
    question.memories = vec![remembers(1_008, "Ilse left for the harbour.")];
    assert_eq!(question.person(ILSE).unwrap().at, Some(on(MARKET)));

    // That it is a hidden one is the secret itself.
    question.former_names = vec![called(DEN, "Harbour")];
    assert_eq!(question.person(MARA).unwrap().at, Some(loose("harbour")));
    assert!(!question.json().contains("Den"));
}

/// Two towns, each with an inn, and Tom in one of them.
#[test]
fn of_two_places_with_one_name_the_nearer_counts() {
    let mut question = question();
    let (east, west) = (20, 21);
    question.pieces = vec![
        place(east, "East Town"),
        place(west, "West Town"),
        place(22, "The Inn"),
        place(23, "Inn"),
        place(24, "Common room"),
    ];
    let spot = |number| MapSpot {
        place: on(number),
        floor: Uuid::nil(),
        at: MapPoint(1_000, 1_000),
    };
    let town = |map, inside, inn| {
        let mut town = StoryMap::new(id(map), "Town".to_owned().into());
        town.inside = Some(on(inside));
        town.spots = vec![spot(inn)];
        town
    };
    question.maps = vec![town(31, west, 23), town(30, east, 22)];
    question.maps[0].within = vec![MapWithin {
        place: on(24),
        inside: on(23),
    }];
    question.say("West Town", &[TOM], "Tom arrives.");
    question.say("The common room", &[TOM], "Tom sits down.");
    question.say("The inn", &[TOM], "He looks around.");
    assert!(question.person(TOM).unwrap().at == Some(on(23)));
    // The map of the other town is there, since its places are no secret.
    question.pieces[0].spoiler = true;
    question.pieces[2].spoiler = true;
    let text = question.json();
    assert!(!text.contains(&id(30).to_string()) && !text.contains(&id(22).to_string()));
}

#[test]
fn hidden_places_are_added_for_the_editor_and_move_nothing() {
    let mut question = question();
    question.say("Smithy", &[TOM], "Tom works.");
    question.say("Mill pond", &[MARA], "Mara swims.");
    let plain = question.view();
    question.hidden = true;
    let all = question.view();
    let ids: Vec<_> = all.places.iter().map(|place| place.id.clone()).collect();
    assert_eq!(ids[..4], question_ids(&plain));
    assert_eq!(ids[4..], [on(DEN), loose("mill pond")]);
    assert!(all.people == plain.people);
    let spots = |view: &MapView| view.atlas.maps[0].spots.clone();
    assert_eq!(spots(&all)[..4], spots(&plain));
    assert_eq!(spots(&all).len(), 6);
}

fn question_ids(view: &MapView) -> Vec<MapPlace> {
    view.places.iter().map(|place| place.id.clone()).collect()
}

#[test]
fn a_new_place_moves_no_other() {
    let mut question = question();
    let mut before: Vec<MapSpot> = Vec::new();
    for stamp in [
        "The Inn",
        "Smithy",
        "The Grey Den",
        "Market",
        "Mill pond",
        "Harbour",
        "Hill",
    ] {
        question.say(stamp, &[TOM], "Tom walks on. They talk of the Grey Den.");
        let spots = question.view().atlas.maps[0].spots.clone();
        assert_eq!(spots[..before.len()], before);
        before = spots;
    }
}

#[test]
fn a_shared_story_draws_the_same_stay_in_every_browser() {
    let mut host = parting(false);
    host.settings.homes = vec![MapHome {
        who: MARA,
        place: on(MARKET),
    }];
    host.settings.seed = 9;
    let swap = |id: Uuid| Uuid::from_u128(id.as_u128() + 70_000);
    let mut differs = 0;
    host.pass(5, &[TOM]);
    for _ in 0..9 {
        host.pass(1, &[TOM]);
        let mut player = host.clone();
        player.persona = swap(TOM);
        for person in &mut player.people {
            person.id = swap(person.id);
        }
        player.settings.homes[0].who = swap(MARA);
        for message in &mut player.messages {
            message.id = swap(message.id);
            message.present = Present::Known(vec![swap(TOM)]);
            if message.text.expose() != "Rain." {
                message.present = Present::Known(vec![swap(TOM), swap(MARA)]);
            }
            for change in &mut message.ledger.changes {
                change.whose = swap(change.whose);
            }
        }
        let there = |question: &MapQuestion, who| {
            let person = question.person(who).unwrap();
            (person.at, person.walk.map(|walk| walk.begun))
        };
        host.shared_ids.clear();
        differs += usize::from(there(&host, MARA) != there(&player, swap(MARA)));
        let ids = (1_000..1_020).map(id).chain([TOM, MARA]);
        host.shared_ids = ids.map(|id| (id, swap(id))).collect();
        assert!(there(&host, MARA) == there(&player, swap(MARA)));
    }
    assert!(differs > 0, "choose another seed");
}

#[test]
fn ground_of_a_map_shows_only_to_those_who_were_there() {
    let mut question = question();
    let ground = |number: u128, belongs: Option<MapPlace>| -> MapShape {
        let shape = json!({
            "id": id(number), "ground": "water", "points": [[0, 0], [900, 0], [900, 900]],
            "belongs": belongs,
        });
        serde_json::from_value(shape).unwrap()
    };
    let mut cellar = StoryMap::new(id(32), "Below".to_owned().into());
    cellar.inside = Some(on(INN));
    cellar.shapes = vec![ground(70, Some(on(DEN))), ground(71, None)];
    cellar.spots = vec![MapSpot {
        place: on(DEN),
        floor: Uuid::nil(),
        at: MapPoint(1_000, 1_000),
    }];
    question.maps.push(cellar);
    let below = |question: &MapQuestion| {
        let maps = question.view().atlas.maps;
        let map = maps.into_iter().find(|map| map.map == id(32));
        map.map(|map| map.shapes.len())
    };
    question.say("The Inn", &[MARA], "Mara drinks.");
    assert_eq!(below(&question), None);
    question.say("The Inn", &[TOM], "Tom drinks.");
    // The map lies inside the inn, and he was there. What belongs to the Den is another matter.
    assert_eq!(below(&question), Some(1));
    question.say("", &[TOM], "They whisper of the Grey Den.");
    assert_eq!(below(&question), Some(1));
    question.say("The Grey Den", &[TOM], "Tom goes down.");
    assert_eq!(below(&question), Some(2));
}

#[test]
fn a_place_that_the_user_put_on_the_map_is_there_and_tells_nothing() {
    let mut question = question();
    question.say("The Inn", &[TOM, MARA], "Evening.");
    let own = MapPlace::loose("The Mill");
    let mut map = StoryMap::new(first_map(question.story), String::new().into());
    map.thought_of = vec![own.clone()];
    question.maps = vec![map];
    let mill = |question: &MapQuestion| {
        let all = question.view().places;
        let found: Vec<_> = all.into_iter().filter(|one| one.id == own).collect();
        assert_eq!(found.len(), 1);
        found[0].known
    };
    assert_eq!(mill(&question), MapKnown::Own);
    // Somebody goes there without the persona: nothing changes, and no way appears.
    let ways = question.view().ways;
    question.say("Mill", &[MARA], "Mara hides.");
    assert_eq!(mill(&question), MapKnown::Own);
    assert!(question.view().ways == ways);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(INN)));
    // The other players get it only once a persona has heard of it.
    assert!(record(&question, &[TOM])[1].at.is_none());
    question.say("the mill", &[TOM], "Tom looks for her.");
    assert_eq!(mill(&question), MapKnown::Visited);
    // By the words of the story: the user's own can say more.
    assert_eq!(record(&question, &[TOM])[1].at, Some(loose("mill")));
    assert_eq!(question.places().len(), question.view().known.len());
    // What else the user wrote in its name stays with them, on the way there too.
    let long = MapPlace::loose("The Mill, where the kite is");
    question.maps[0].thought_of = vec![long.clone()];
    assert!(question.places().contains(&long));
    assert_eq!(record(&question, &[TOM])[1].at, Some(loose("mill")));
    let mut walks = question.clone();
    walks.maps[0].distance = MapDistance::Far;
    let last = walks.say("The Inn", &[TOM, MARA], "Mara leaves.");
    heads(last, MARA, Some("the mill"), false);
    walks.say("", &[TOM], "Rain.");
    let to = record(&walks, &[TOM])[1].to.clone().unwrap();
    assert_eq!(to.place, loose("mill"));
    // Without the user's hand, a spot on a stored map is no sign that it is known.
    question.messages.truncate(2);
    question.maps[0].spots = question.view().atlas.maps[0]
        .spots
        .iter()
        .map(|spot| MapSpot {
            place: spot.place.clone(),
            at: spot.at,
            floor: spot.floor,
        })
        .collect();
    question.maps[0].thought_of.clear();
    assert!(!question.places().contains(&own));
}

/// Tom and Mara are at the harbour, Ilse and the duke at the inn.
fn apart(harbour: &str, inn: &str) -> MapQuestion {
    let mut question = question();
    question.say("Market", &[TOM, MARA, ILSE, DUKE], "They part.");
    question.say(harbour, &[TOM, MARA], "Waves.");
    question.say(inn, &[ILSE, DUKE], "A fire.");
    question
}

#[test]
fn a_message_without_a_stamp_is_where_its_own_group_is() {
    let mut question = apart("Harbour", "The Inn");
    question.say("", &[TOM, MARA], "A gull.");
    question.say("", &[ILSE, DUKE], "Soup.");
    question.say("", &[TOM, MARA], "Another gull.");
    let place = |who| question.person(who).unwrap().seen.unwrap().place;
    assert_eq!(
        (place(TOM), place(ILSE)),
        (Some(on(HARBOUR)), Some(on(MARKET)))
    );
    let view = question.view();
    let inn = view.places.iter().find(|place| place.id == on(INN));
    assert_eq!(inn.unwrap().known, MapKnown::Open);
    question.persona = ILSE;
    let place = |who| question.person(who).unwrap().seen.unwrap().place;
    assert_eq!((place(TOM), place(ILSE)), (Some(on(MARKET)), Some(on(INN))));
    // The Ledger says the same, for whoever knows everything too.
    let page = question.open_ledger().page(MARA, LedgerReader::Narrator);
    assert_eq!(page.place.unwrap().place.expose(), "Harbour");
}

#[test]
fn time_that_differs_between_two_places_is_no_jump() {
    let messages = |times: [&str; 2]| {
        let mut question = apart("Harbour", "The Inn");
        for n in 0..6 {
            let there = [[TOM, MARA], [ILSE, DUKE]][n % 2];
            let stamp = &mut question.say("Harbour", &there, "Rain.").stamp;
            stamp.as_mut().unwrap().stamp.time = times[n % 2].to_owned().into();
        }
        let ledger = question.open_ledger();
        let clock = Clock::new(ledger.messages());
        clock.between(4, 8)
    };
    assert_eq!(messages(["Evening", "Evening"]), 4);
    assert_eq!(messages(["Evening", "Midnight"]), 4);
}

#[test]
fn two_groups_are_at_one_place_when_the_map_finds_the_same() {
    let same = |one: &str, other: &str| {
        let question = apart(one, other);
        let there = question.is_same_place(ILSE);
        let turned = MapQuestion {
            persona: ILSE,
            ..question
        };
        assert_eq!(turned.is_same_place(TOM), there, "{one} and {other}");
        there
    };
    assert!(same("Harbour", "At the old harbour"));
    assert!(same("Harbour", "The pier"));
    // A hidden place is found under both of its names as well.
    assert!(same("The Grey Den", "The old mill"));
    // The map knows neither.
    assert!(same("The Boathouse", "boathouse"));
    assert!(!same("The Boathouse", "The Smithy"));
    assert!(!same("Harbour", "The Inn"));
    // Two rooms of a house, whether they have a place of their own or not.
    assert!(!same("The Inn, upstairs", "The Inn, cellar"));
    assert!(same("The Inn, upstairs", "Inn, Upstairs"));
    assert!(!same("Boathouse, loft", "Boathouse"));
    assert!(same("Riverside: Market", "Market"));

    let mut question = question();
    question.say("", &[TOM], "One.");
    question.say("", &[ILSE], "Two.");
    assert!(!question.is_same_place(ILSE), "nobody knows where they are");
    assert!(!question.is_same_place(id(99)));
}

/// The story of the test version in which one inn became two.
fn lantern() -> MapQuestion {
    let mut question = question();
    question.pieces = vec![
        place(INN, "The Lantern Inn"),
        place(HARBOUR, "Greywether Pass"),
    ];
    question.say("The Lantern Inn, the common room", &[TOM, MARA], "One.");
    question
}

#[test]
fn an_inn_stays_one_place_whatever_the_ai_calls_it() {
    for stamp in [
        "The Lantern",
        "The Lantern, upstairs bedroom",
        "Upstairs at the Lantern",
        "The inn",
        "The bedroom",
        "Upstairs hallway",
    ] {
        let mut question = lantern();
        question.say(stamp, &[TOM, MARA], "Two.");
        // The room lies in the inn also after another one, and for whoever follows.
        question.say("The attic", &[TOM, MARA, ILSE], "Three.");
        assert_eq!(question.places(), [on(INN), on(HARBOUR)], "{stamp}");
        assert_eq!(question.view().ways, Vec::<[MapPlace; 2]>::new(), "{stamp}");
        for who in [TOM, MARA, ILSE] {
            assert_eq!(question.person(who).unwrap().at, Some(on(INN)), "{stamp}");
        }
    }
}

#[test]
fn a_place_that_only_sounds_alike_is_another() {
    let mut question = lantern();
    for stamp in [
        "The Lantern Bridge",
        "Lantern",
        "Mara's bedroom",
        "The tavern",
    ] {
        question.say(stamp, &[TOM], "Two.");
    }
    let others = ["lantern bridge", "lantern", "mara's bedroom", "tavern"].map(loose);
    assert_eq!(question.places()[2..], others);

    // A pass has no bedrooms.
    let mut question = lantern();
    question.say("Greywether Pass", &[TOM], "Two.");
    question.say("The bedroom", &[TOM], "Three.");
    assert_eq!(question.places()[2..], [loose("bedroom")]);

    // Of two inns, the one where the reader is.
    let mut question = lantern();
    question.pieces.push(place(MARKET, "The Red Inn"));
    question.say("The Red Inn", &[TOM], "Two.");
    question.say("The inn", &[TOM], "Three.");
    assert_eq!(question.person(TOM).unwrap().at, Some(on(MARKET)));
    question.say("Greywether Pass", &[TOM], "Four.");
    question.say("The inn", &[TOM], "Five.");
    assert_eq!(question.person(TOM).unwrap().at, Some(loose("inn")));
}

#[test]
fn a_place_is_known_by_the_last_word_of_its_name_where_only_one_fits() {
    let far = loose("far lighthouse");
    let begun = || {
        let mut question = lantern();
        question.say("The Far Lighthouse", &[TOM, MARA], "Two.");
        question.say("Kelder Market", &[TOM], "Three.");
        question
    };
    let is_at = |question: &MapQuestion, place: &MapPlace| {
        question.person(TOM).unwrap().at.as_ref() == Some(place)
    };
    let mut question = begun();
    // Still there: also a market is the same one.
    question.say("The market", &[TOM], "Four.");
    assert!(is_at(&question, &loose("kelder market")));
    question.say("The lighthouse", &[TOM], "Five.");
    assert!(is_at(&question, &far) && question.is_same_place(MARA));
    // Every town has a market.
    question.say("The market", &[TOM], "Six.");
    assert!(is_at(&question, &loose("market")));
    // Which of two, nobody can say.
    let mut question = begun();
    question.say("The Old Lighthouse", &[TOM], "Four.");
    question.say("Kelder Market", &[TOM], "Five.");
    question.say("The lighthouse", &[TOM], "Six.");
    assert!(is_at(&question, &loose("lighthouse")));
    // Another name is another place.
    let mut question = begun();
    question.say("The New Lighthouse", &[TOM], "Four.");
    assert!(is_at(&question, &loose("new lighthouse")));
}

#[test]
fn groups_at_two_markets_do_not_meet() {
    for (one, other) in [
        ("Kelder Market", "The market"),
        ("The Salt Bridge", "The bridge"),
    ] {
        for (first, then) in [(TOM, MARA), (MARA, TOM)] {
            let mut question = lantern();
            question.say("The forest", &[first], "Two.");
            question.say(one, &[first], "Three.");
            question.say(other, &[then], "Four.");
            assert!(!question.is_same_place(MARA), "{one}, {other}");
            question.say(one, &[first], "Five.");
            question.say(other, &[then], "Six.");
            assert!(!question.is_same_place(MARA), "{one}, {other}");
            // Those who are there still say less than its name, and whoever comes there
            // is with them.
            let mut question = lantern();
            question.say("The forest", &[then], "Two.");
            question.say(one, &[first], "Three.");
            question.say("The forest", &[then], "Four.");
            question.say(other, &[first], "Five.");
            question.say(one, &[then], "Six.");
            assert!(question.is_same_place(MARA), "{one}, {other}");
        }
    }
    // Each at a lighthouse of their own, and both only say "the lighthouse".
    let mut question = lantern();
    question.say("The Old Lighthouse", &[TOM], "Two.");
    question.say("The Far Lighthouse", &[MARA], "Three.");
    question.say("The lighthouse", &[TOM], "Four.");
    question.say("The lighthouse", &[MARA], "Five.");
    assert!(!question.is_same_place(MARA));
}

#[test]
fn a_loose_place_keeps_its_name_when_the_ai_says_less_or_more() {
    for [first, then] in [
        ["The Lantern Inn", "The Lantern"],
        ["The Lantern", "The Lantern Inn"],
    ] {
        let mut question = question();
        question.pieces.clear();
        question.say(first, &[TOM], "One.");
        question.say(then, &[TOM], "Two.");
        let places = question.view().places;
        assert_eq!(places.len(), 1);
        assert_eq!(places[0].name, first);
    }
}

#[test]
fn a_place_that_the_user_made_something_of_is_not_joined() {
    let mut question = lantern();
    question.say("The Lantern", &[TOM], "Two.");
    assert_eq!(question.places().len(), 2);
    let mut inside = StoryMap::new(id(77), String::new().into());
    inside.inside = Some(loose("lantern"));
    question.maps.push(inside);
    assert_eq!(question.places()[2..], [loose("lantern")]);
}

#[test]
fn a_short_name_does_not_give_a_hidden_inn_away() {
    let mut question = lantern();
    question.pieces[0].spoiler = true;
    question.messages.clear();
    question.say("The Lantern", &[TOM], "One.");
    assert_eq!(question.places(), [on(HARBOUR), loose("lantern")]);
    assert!(!question.json().contains("Lantern Inn"));
    question.pieces[0].name = "The Far Lighthouse".to_owned().into();
    question.say("The lighthouse", &[TOM], "Two.");
    assert!(!question.json().contains("Far Lighthouse"));
}

#[test]
fn whoever_goes_to_a_room_of_the_house_stays_in_it() {
    let mut question = lantern();
    let last = question.say("", &[TOM, MARA], "She gets up.");
    heads(last, MARA, Some("the bedroom"), false);
    question.pass(3, &[TOM]);
    assert_eq!(question.person(MARA).unwrap().at, Some(on(INN)));
    assert_eq!(question.places().len(), 2);
}

#[test]
fn two_groups_in_two_rooms_of_one_house_are_not_together() {
    for (one, other, together) in [
        ("The bedroom", "The Lantern Inn, common room", false),
        ("The common room", "The Lantern, common room", true),
        ("The bedroom", "The Lantern Inn, the bedroom", true),
    ] {
        let mut question = lantern();
        question.say("The Lantern Inn", &[TOM, ILSE], "Two.");
        question.say(one, &[TOM], "Three.");
        question.say(other, &[ILSE], "Four.");
        assert_eq!(question.is_same_place(ILSE), together, "{one}, {other}");
    }
}

#[test]
fn a_room_that_calls_the_house_is_the_house() {
    let mut question = lantern();
    question.pieces[0].usage.words.any = vec!["common room".to_owned().into()];
    question.say("The common room", &[TOM, ILSE], "Two.");
    question.say("Greywether Pass", &[TOM], "Three.");
    assert!(!question.is_same_place(ILSE));
    question.say("The Lantern Inn", &[TOM], "Four.");
    assert!(question.is_same_place(ILSE));
}

#[test]
fn a_room_does_not_say_which_hidden_house_it_is_in() {
    let mut question = question();
    question.pieces[1].name = "The Grey House".to_owned().into();
    question.say("Market", &[TOM, MARA], "One.");
    question.say("The Grey House", &[MARA], "Two.");
    question.say("The cellar", &[TOM, MARA], "Three.");
    let places = question.places();
    assert_eq!(places[3..], [loose("cellar")]);
    assert!(!question.json().contains("Grey"));
    // Mara went there by herself.
    question.persona = MARA;
    assert_eq!(question.person(MARA).unwrap().at, Some(on(DEN)));
}

#[test]
fn a_room_with_a_spot_in_the_house_is_a_place_there() {
    let mut question = lantern();
    let mut inside = StoryMap::new(id(77), String::new().into());
    inside.inside = Some(on(INN));
    inside.spots = vec![MapSpot {
        place: loose("bedroom"),
        at: MapPoint(1, 1),
        floor: Uuid::nil(),
    }];
    question.maps.push(inside);
    question.say("The bedroom", &[TOM], "Two.");
    assert_eq!(question.person(TOM).unwrap().at, Some(loose("bedroom")));
    question.say("The attic", &[TOM], "Three.");
    assert_eq!(question.person(TOM).unwrap().at, Some(on(INN)));
}
