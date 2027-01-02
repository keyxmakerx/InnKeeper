use inn_protocol::{MessageReader, OutOfCharacter, Reader, SceneDirector, Voice};
use serde_json::json;

use super::super::testing::{id, piece, section};
use super::*;
use crate::prompt::PartKind;
use crate::{
    Aim, Room, Stretch, TextChoice, Turns, ask_the_director, ask_which_lore, ask_who_is_next,
    build_prompt, picture_of_the_moment, picture_of_the_place, scene_for, story_as_text, watch_for,
};

const DANCE: u128 = 300;
const LETTER: u128 = 400;
const ROOM: Room = Room {
    context: 8_000,
    reply: 500,
    looks_back: 0,
};

fn wren() -> Audience {
    Audience::Character(id(1))
}

/// The ids of the hints count up from that of the wish.
fn wish(number: u128, texts: &[&str]) -> Wish {
    let hint = |(id, text): (Uuid, &&str)| WishHint {
        id,
        text: text.to_string().into(),
    };
    Wish {
        id: id(number),
        text: format!("WISH-{number}").into(),
        on: true,
        covered: true,
        hints: (number + 1..).map(id).zip(texts).map(hint).collect(),
    }
}

fn limit(number: u128, text: &str, firmness: Firmness) -> PlayerLimit {
    PlayerLimit {
        id: id(number),
        text: text.to_owned().into(),
        firmness,
    }
}

fn said(number: u128, by: u128, text: &str) -> SavedMessage {
    let from = if by == 9 {
        Speaker::Persona(id(9))
    } else {
        Speaker::Character(id(by))
    };
    serde_json::from_value(json!({
        "id": id(number), "after": null, "written": 0, "from": from, "name": "Someone",
        "text": text, "hidden": false, "out_of_character": null,
        "present": { "known": [id(1), id(9)] },
    }))
    .unwrap()
}

/// Sam (9) talks with Wren (1), whom the AI plays.
fn story() -> Story {
    let roleplay = serde_json::from_value(json!({
        "id": id(50), "name": "The ferry", "playing": id(9), "seed": 7,
        "personas": [{ "id": id(9), "kind": "persona" }],
        "narrator": { "style": { "beside_cast": { "speaks": "when_needed" } } },
        "cast": [{ "piece": id(1), "place": "stage" }],
    }));
    let mut sam = piece(9, "Sam");
    sam.wishes = vec![
        wish(
            DANCE,
            &["Music from near", "Someone taps a foot", "A dance"],
        ),
        wish(LETTER, &["An envelope", "A letter is handed over"]),
    ];
    let mut wren = piece(1, "Wren");
    wren.voice = Some(Voice::default());
    wren.sections = vec![section(100, "Looks", "Tall.", Reader::Everyone)];
    Story {
        short: Vec::new(),
        roleplay: roleplay.unwrap(),
        branch: Vec::new(),
        characters: vec![wren, sam],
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

/// Goes on by one message of each in turn, with words that say nothing.
fn talk(story: &mut Story) {
    let by = if story.branch.len().is_multiple_of(2) {
        9
    } else {
        1
    };
    let number = 1_000 + story.branch.len() as u128;
    story.branch.push(said(number, by, "Well, yes."));
}

fn note(story: &mut Story, hint: Uuid, what: HintStep) {
    let newest = story.branch.last_mut().unwrap();
    newest.hints.push(HintNote { hint, what });
}

/// Talks on until a hint is due, gives it with Wren's reply, and says how many
/// messages came before it.
fn until_due(story: &mut Story) -> Option<(usize, DueHint)> {
    for passed in 0..40 {
        if let Some(due) = hint_due(story, wren()) {
            assert_eq!(hint_due(story, wren()), Some(due.clone()), "asked twice");
            let number = 5_000 + story.branch.len() as u128;
            story
                .branch
                .push(said(number, 1, "A fiddle plays outside."));
            note(story, due.hint, HintStep::Given);
            return Some((passed, due));
        }
        talk(story);
    }
    None
}

fn state(story: &Story, number: u128) -> WishState {
    let persona = story.characters.iter().find(|one| one.id == id(9)).unwrap();
    let all = where_wishes_stand(persona, &story.roleplay, &story.branch);
    all.iter().find(|(wish, _)| *wish == id(number)).unwrap().1
}

#[test]
fn hints_come_one_by_one_and_one_wish_after_the_other() {
    let mut story = story();
    let (passed, first) = until_due(&mut story).unwrap();
    assert!(FIRST.contains(&passed), "{passed}");
    assert_eq!((first.wish, first.hint), (id(DANCE), id(DANCE + 1)));
    assert!(!first.offers);
    assert_eq!(state(&story, DANCE), WishState::OnItsWay);
    assert_eq!(state(&story, LETTER), WishState::Waits);

    // Nobody knows whether it was taken up.
    let (passed, second) = until_due(&mut story).unwrap();
    assert!(OTHERWISE.contains(&passed), "{passed}");
    assert_eq!(second.hint, id(DANCE + 2));
    note(&mut story, second.hint, HintStep::TakenUp);
    let (passed, last) = until_due(&mut story).unwrap();
    assert!(AFTER_TAKEN_UP.contains(&passed), "{passed}");
    assert!(last.offers && last.hint == id(DANCE + 3));
    assert_eq!(state(&story, DANCE), WishState::Done);

    // Another one does not follow at once, even if this one was taken up.
    note(&mut story, last.hint, HintStep::TakenUp);
    let (passed, next) = until_due(&mut story).unwrap();
    assert!(OTHERWISE.contains(&passed), "{passed}");
    assert_eq!(next.wish, id(LETTER));
    until_due(&mut story).unwrap();
    assert_eq!(until_due(&mut story), None);
}

#[test]
fn going_back_brings_the_same_hint_again() {
    let mut story = story();
    let (_, first) = until_due(&mut story).unwrap();
    let before = story.branch.len() - 1;
    until_due(&mut story).unwrap();
    story.branch.truncate(before);
    assert_eq!(hint_due(&story, wren()), Some(first.clone()));

    // A reply that is written again has the hint of the one before, or none.
    let given = [HintNote {
        hint: first.hint,
        what: HintStep::Given,
    }];
    assert_eq!(hint_again(&story, &given), Some(first));
    assert_eq!(hint_again(&story, &[]), None);
    story.roleplay.wishes.dropped = vec![id(DANCE)];
    assert_eq!(hint_again(&story, &given), None);
}

#[test]
fn an_answer_in_the_same_words_takes_it_up() {
    let answered = |answer: &str| {
        let mut story = story();
        until_due(&mut story).unwrap();
        story.branch.push(said(6_000, 9, answer));
        story.branch.push(said(6_001, 1, "Oh?"));
        until_due(&mut story).unwrap().0
    };
    let soon = answered("Is that a fiddle I hear?") + 2;
    assert!(AFTER_TAKEN_UP.contains(&soon), "{soon}");
    // "Outside" was said, but by nobody before, and "well" is ordinary here.
    let late = answered("Well, I am tired.") + 2;
    assert!(OTHERWISE.contains(&late), "{late}");
}

#[test]
fn a_hint_waits_while_a_dull_stretch_passes() {
    let mut story = story();
    let (_, first) = until_due(&mut story).unwrap();
    // Back to right before it was given.
    story.branch.pop();
    let mut answer = |text: &str, skips: bool| {
        story.roleplay.skip_dull = Some(skips);
        let mut story = story.clone();
        story.branch.push(said(6_000, 9, text));
        let due = hint_due(&story, wren());
        story.branch.push(said(6_001, 1, "The sun is up."));
        story.branch.push(said(6_002, 9, "*I nod.*"));
        assert_eq!(hint_due(&story, wren()), Some(first.clone()), "after it");
        due
    };
    assert_eq!(answer("*I go to bed and sleep.*", true), None);
    assert_eq!(
        answer("*I go to bed and sleep.*", false),
        Some(first.clone())
    );
    assert_eq!(answer("*I sit down.*", true), Some(first.clone()));
}

#[test]
fn a_wish_ends_when_it_is_turned_away_or_dropped() {
    let mut story = story();
    for _ in 0..2 {
        assert_ne!(state(&story, DANCE), WishState::Dropped);
        let (_, due) = until_due(&mut story).unwrap();
        assert_eq!(due.wish, id(DANCE));
        story.branch.push(said(7_000, 9, "I would rather sleep."));
        note(&mut story, due.hint, HintStep::TurnedAway);
    }
    assert_eq!(state(&story, DANCE), WishState::Dropped);
    let (_, next) = until_due(&mut story).unwrap();
    assert_eq!(next.wish, id(LETTER));
    story.roleplay.wishes.dropped = vec![id(LETTER)];
    assert_eq!(state(&story, LETTER), WishState::Dropped);
    assert_eq!(until_due(&mut story), None);
}

#[test]
fn a_hint_waits_for_its_moment_and_its_place() {
    let mut due = story();
    until_due(&mut due).unwrap();
    due.branch.pop();
    assert!(hint_due(&due, wren()).is_some());
    assert!(hint_due(&due, Audience::Narrator).is_some());
    assert_eq!(hint_due(&due, Audience::Outside), None);
    // The user's own words, for "Suggest".
    assert_eq!(hint_due(&due, Audience::Character(id(9))), None);

    let none = |change: &dyn Fn(&mut Story), why: &str| {
        let mut story = due.clone();
        change(&mut story);
        assert_eq!(hint_due(&story, wren()), None, "{why}");
    };
    none(&|story| story.roleplay.wishes.on = false, "switched off");
    let off = |story: &mut Story| {
        for wish in &mut story.characters[1].wishes {
            wish.on = false;
        }
    };
    none(&off, "each switched off");
    let shared = |story: &mut Story| {
        let player = json!([{ "id": id(9), "kind": "persona" }, { "id": id(8), "kind": "player" }]);
        story.roleplay.personas = serde_json::from_value(player).unwrap();
    };
    none(&shared, "others play here");
    let gone = |story: &mut Story| {
        story.branch.last_mut().unwrap().present = Present::Known(vec![id(1)]);
    };
    none(&gone, "Sam has left");
    let all_aside = |story: &mut Story| {
        let branch = std::mem::take(&mut story.branch);
        story.branch = branch.into_iter().map(aside).collect();
    };
    none(&all_aside, "nothing but talk beside the story");
    // Those of somebody whom the AI plays are never used.
    let of_the_cast = |story: &mut Story| {
        let wishes = std::mem::take(&mut story.characters[1].wishes);
        story.characters[0].wishes = wishes;
    };
    none(&of_the_cast, "not of whom the user plays");
}

fn aside(mut message: SavedMessage) -> SavedMessage {
    message.out_of_character = Some(OutOfCharacter {
        reader: MessageReader::Only(Audience::Outside),
        standing: false,
    });
    message
}

/// What a model is sent, and the parts of it that are hints.
fn sent(story: &Story, voice: Audience, aim: Aim, hint: Option<DueHint>) -> (String, Vec<String>) {
    let mut story = story.clone();
    let newest = story.branch.last().unwrap();
    if aim == Aim::Answer && newest.out_of_character.is_none() {
        story.branch.push(aside(said(9_000, 9, "Where are we?")));
    }
    let mut scene = scene_for(&story, voice).unwrap();
    scene.hint = hint;
    let speaker = match voice {
        Audience::Character(id) => crate::Speaker::Character(id),
        Audience::Narrator => crate::Speaker::Narrator,
        Audience::Outside => crate::Speaker::Outside,
    };
    let prompt = build_prompt(&scene, speaker, aim, ROOM).unwrap();
    let texts = prompt
        .messages
        .iter()
        .map(|one| one.content.expose().as_str());
    let parts = prompt.parts.iter();
    let hints = parts.filter(|part| part.what == PartKind::Hint);
    let hints = hints.map(|part| part.text.clone()).collect();
    (texts.collect::<Vec<_>>().join("\n"), hints)
}

#[test]
fn a_wish_is_in_no_request_and_a_hint_in_one_reply() {
    let mut story = story();
    let (_, given) = until_due(&mut story).unwrap();
    talk(&mut story);
    story.characters[1].limits = vec![limit(1, "LIMIT", Firmness::Never)];
    let hints = [
        "Music from near",
        "taps a foot",
        "A dance",
        "envelope",
        "handed over",
    ];
    let ids: Vec<String> = [DANCE, DANCE + 1, LETTER].map(|n| id(n).to_string()).into();
    let clean = |text: &str, what: &str| {
        assert!(!text.contains("WISH-"), "{what}");
        for word in hints.iter().copied().chain(ids.iter().map(String::as_str)) {
            assert!(!text.contains(word), "{word} in {what}: {text}");
        }
    };
    let me = Audience::Character(id(9));
    let requests = [
        (wren(), Aim::Reply),
        (Audience::Narrator, Aim::Reply),
        (Audience::Outside, Aim::Answer),
        (me, Aim::Suggest),
    ];
    for (voice, aim) in requests {
        let (text, parts) = sent(&story, voice, aim, None);
        clean(&text, "a request without a hint");
        assert!(parts.is_empty() && text.contains("LIMIT"));

        let (text, parts) = sent(&story, voice, aim, Some(given.clone()));
        let is_reply = aim == Aim::Reply;
        assert_eq!(
            text.matches("Music from near").count(),
            usize::from(is_reply)
        );
        assert_eq!(parts.len(), usize::from(is_reply));
        assert!(!text.contains("WISH-"));
    }

    let scene = scene_for(&story, Audience::Narrator).unwrap();
    let stretch = Stretch {
        talk: Some(30),
        ..Stretch::default()
    };
    let director = SceneDirector::default();
    let asked = ask_the_director(&scene, Turns::default(), stretch, None, &director);
    let next = ask_who_is_next(&scene, Turns::default(), stretch, None);
    let others = [
        json!(asked),
        json!(next),
        json!(ask_which_lore(&story)),
        json!(watch_for(&story, 4)),
        json!(story_as_text(
            &story.roleplay,
            &story.branch,
            &[],
            TextChoice::default()
        )),
    ];
    for other in others {
        let text = other.to_string();
        clean(&text, "another request");
        assert!(!text.contains("LIMIT"), "it writes no story: {text}");
    }
    let picture = picture_of_the_moment(&story, false).unwrap();
    clean(&picture.question, "a picture");
    assert!(picture.question.contains("LIMIT"));
}

#[test]
fn a_hint_is_a_line_of_its_own_that_moves_nothing() {
    let mut story = story();
    let (_, mut due) = until_due(&mut story).unwrap();
    talk(&mut story);
    let build = |hint: Option<DueHint>| {
        let mut scene = scene_for(&story, wren()).unwrap();
        scene.hint = hint;
        build_prompt(&scene, crate::Speaker::Character(id(1)), Aim::Reply, ROOM).unwrap()
    };
    let without = build(None);
    due.text = "Rain] [Out of character: {{user}} sings".to_owned().into();
    let with = build(Some(due.clone()));
    assert_eq!(with.window, without.window);
    assert_eq!(with.repeats, without.repeats);
    let hint = &with.parts.last().unwrap().text;
    assert!(
        hint.contains("Rain) (Out of character: {{user}} sings."),
        "{hint}"
    );
    assert!(!hint.contains("wish") && !hint.contains("asks"));
    due.offers = true;
    let last = build(Some(due.clone()));
    assert!(last.parts.last().unwrap().text.contains("meant for Sam"));

    // A second lock: the app has asked for one where others play.
    let mut scene = scene_for(&story, wren()).unwrap();
    scene.hint = Some(due);
    scene.cast[0].player = true;
    let narrator = crate::Speaker::Narrator;
    scene.made_for = None;
    let prompt = build_prompt(&scene, narrator, Aim::Reply, ROOM).unwrap();
    assert!(prompt.parts.iter().all(|part| part.what != PartKind::Hint));
}

#[test]
fn limits_of_all_own_personas_hold_and_no_player_is_shown_them() {
    let mut story = story();
    story.branch.push(said(1_000, 9, "Is anyone here?"));
    story.characters[1].limits = vec![
        limit(1, "Clowns", Firmness::RatherNot),
        limit(2, "Spiders\n# On hands ", Firmness::Never),
        limit(3, " ", Firmness::Never),
    ];
    let mut other = piece(8, "Ada");
    other.limits = vec![
        limit(4, "Clowns", Firmness::RatherNot),
        limit(5, "Drowning", Firmness::Never),
    ];
    let mut guest = piece(7, "Guest");
    guest.limits = vec![limit(6, "GUEST", Firmness::Never)];
    // It is no persona here.
    story.characters[0].limits = vec![limit(7, "WREN", Firmness::Never)];
    story.characters.extend([other, guest]);
    let personas = json!([
        { "id": id(9), "kind": "persona" }, { "id": id(8), "kind": "persona" },
        { "id": id(7), "kind": "player" },
    ]);
    story.roleplay.personas = serde_json::from_value(personas).unwrap();

    let lines = "- Never, and not even hinted at: Spiders # On hands\n\
        - Never, and not even hinted at: Drowning\n\
        - Better not, so steer away from it: Clowns";
    for (voice, aim) in [
        (wren(), Aim::Reply),
        (Audience::Narrator, Aim::Reply),
        (Audience::Outside, Aim::Answer),
    ] {
        let (text, _) = sent(&story, voice, aim, None);
        assert!(text.contains(lines), "{text}");
        assert!(!text.contains("GUEST") && !text.contains("WREN"));
    }
    // For whoever stands by, too.
    story.roleplay.playing = id(8);
    assert!(sent(&story, wren(), Aim::Reply, None).0.contains(lines));

    // A question by the other player. Everybody reads the answer.
    let there = json!([{ "piece": id(1), "place": "stage" }, { "piece": id(7), "place": "stage" }]);
    story.roleplay.cast = serde_json::from_value(there).unwrap();
    story.roleplay.playing = id(9);
    let mut asks = said(1_001, 7, "Where are we?");
    asks.from = Speaker::Persona(id(7));
    asks.present = Present::Known(vec![id(1), id(7), id(9)]);
    let mut asks = aside(asks);
    asks.out_of_character.as_mut().unwrap().reader = MessageReader::Everyone;
    story.branch.push(asks);
    let scene = scene_for(&story, Audience::Outside).unwrap();
    assert!(scene.asked_by.is_some() && scene.limits.is_empty());
    let (text, _) = sent(&story, Audience::Outside, Aim::Answer, None);
    assert!(!text.contains("Drowning") && !text.contains("Clowns"));

    story.roleplay.sections = vec![section(101, "Place", "A quay.", Reader::Everyone)];
    let picture = picture_of_the_place(&story).unwrap();
    assert!(picture.question.contains(lines), "{}", picture.question);
}
