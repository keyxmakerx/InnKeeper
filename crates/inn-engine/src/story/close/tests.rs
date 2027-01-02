use inn_protocol::{
    CLOSE_LIMITS, CloseAfter, CloseDetail, CloseLead, ClosePace, ClosePerson, CloseTheme,
    SceneDirector, ThemeAnswer,
};
use serde_json::json;

use super::super::testing::{id, piece};
use super::*;
use crate::{
    Aim, Presence, Prompt, Room, Stretch, TextChoice, Turns, ask_the_director, ask_which_lore,
    ask_who_is_next, build_prompt, picture_of_the_moment, scene_for, story_as_text, watch_for,
};

const ROOM: Room = Room {
    context: 16_000,
    reply: 500,
    looks_back: 0,
};
/// Stands in every text that the user wrote for close moments.
const MARK: &str = "MARKER";
const FIRST: &str = "one small thing to come closer";
const OF_THEIRS: &str = "This is how it is between";
const KISS: &str = "*I kiss him.*";

const IVO: u128 = 1;
const RUTH: u128 = 2;
const SAM: u128 = 9;

fn voice(number: u128) -> Audience {
    Audience::Character(id(number))
}

fn said(number: usize, by: u128, text: &str) -> SavedMessage {
    let from = match by {
        SAM => Speaker::Persona(id(SAM)),
        _ => Speaker::Character(id(by)),
    };
    serde_json::from_value(json!({
        "id": id(1_000 + number as u128), "after": null, "written": 0, "from": from,
        "name": "Someone", "text": text, "hidden": false, "out_of_character": null,
        "present": { "known": [id(IVO), id(RUTH), id(SAM)] },
    }))
    .unwrap()
}

/// Sam (35) and Ivo (34) are alone, and Ruth (40) is somewhere else.
fn story() -> Story {
    let roleplay = json!({
        "id": id(50), "name": "The forge", "playing": id(SAM), "seed": 7, "level": "edge",
        "personas": [{ "id": id(SAM), "kind": "persona" }],
        "narrator": { "style": { "beside_cast": { "speaks": "when_needed" } } },
        "cast": [
            { "piece": id(IVO), "place": "stage" }, { "piece": id(RUTH), "place": "away" },
        ],
    });
    let person = |number, name, age| {
        let mut one = piece(number, name);
        one.age = Some(age);
        one
    };
    Story {
        short: Vec::new(),
        roleplay: serde_json::from_value(roleplay).unwrap(),
        branch: Vec::new(),
        characters: vec![
            person(IVO, "Ivo", 34),
            person(RUTH, "Ruth", 40),
            person(SAM, "Sam", 35),
        ],
        books: Vec::new(),
        chosen: None,
        met: Vec::new(),
        user: None,
        changed: Vec::new(),
        ways: Vec::new(),
        beyond: Vec::new(),
        levels: None,
        close: Some(CloseMenus::default()),
        turn_seed: 1,
    }
}

fn field(number: u128, when: CloseWhen, who: Option<u128>, every_time: bool) -> CloseField {
    CloseField {
        id: id(number),
        name: format!("Field {number}").into(),
        text: format!("{MARK}-{number} hums").into(),
        when,
        who: who.map(id),
        every_time,
    }
}

fn theme(number: u128, how: ThemeUse) -> CloseTheme {
    CloseTheme {
        id: id(number),
        text: format!("{MARK}-{number} a game with rules").into(),
        how,
    }
}

/// With something in every place.
fn all_set() -> Story {
    let mut story = story();
    let menus = story.close.as_mut().unwrap();
    menus.word = "Lantern Moon".to_owned().into();
    menus.nsfw.choices = CloseChoices {
        first_move: Some(FirstMove::Either),
        pace: Some(ClosePace::Slow),
        afterwards: Some(CloseAfter::Stay),
        ..CloseChoices::default()
    };
    menus.nsfw.fields = vec![
        field(300, CloseWhen::Any, None, true),
        field(301, CloseWhen::FirstMove, None, true),
        field(302, CloseWhen::Afterwards, Some(IVO), true),
    ];
    menus.edge.fields = vec![field(303, CloseWhen::WhileClose, None, false)];
    menus.edge.themes = vec![theme(400, ThemeUse::Often), theme(401, ThemeUse::AskFirst)];
    story.roleplay.close.people = vec![ClosePerson {
        piece: id(IVO),
        may_begin: None,
        text: format!("{MARK}-500 is careful").into(),
    }];
    story
}

fn say(story: &mut Story, by: u128, text: &str) {
    let number = story.branch.len();
    story.branch.push(said(number, by, text));
}

/// So many messages that say nothing, the last one by the user.
fn talk(story: &mut Story, many: usize) {
    for left in (0..many).rev() {
        let by = if left % 2 == 0 { SAM } else { IVO };
        say(story, by, "\"The rain is loud, yes.\"");
    }
}

fn prompt(story: &Story, voice: Audience) -> Prompt {
    let scene = scene_for(story, voice).unwrap();
    let speaker = match voice {
        Audience::Character(id) => crate::Speaker::Character(id),
        _ => crate::Speaker::Narrator,
    };
    build_prompt(&scene, speaker, Aim::Reply, ROOM).unwrap()
}

fn sent(story: &Story, voice: Audience) -> String {
    json!(prompt(story, voice).messages).to_string()
}

/// Talks on until Ivo may begin, and says after how many messages.
fn until_begun(story: &mut Story) -> Option<usize> {
    (0..30).step_by(2).find(|_| {
        let begins = prompt(story, voice(IVO)).first_move;
        if !begins {
            say(story, IVO, "\"Hand me the tongs.\"");
            say(story, SAM, "\"Here they are.\"");
        }
        begins
    })
}

fn moments() -> Vec<Story> {
    let with = |lines: &[(u128, &str)], quiet: usize| {
        let mut story = all_set();
        talk(&mut story, 15);
        for (by, text) in lines {
            say(&mut story, *by, text);
        }
        talk(&mut story, quiet);
        story
    };
    vec![
        with(&[], 0),
        with(&[(IVO, "\"Come here.\""), (SAM, KISS)], 0),
        with(&[(IVO, "\"Come here.\""), (SAM, KISS)], 10),
    ]
}

#[test]
fn what_is_set_goes_along_in_its_moment() {
    let [calm, close, after] = &moments()[..] else {
        unreachable!()
    };
    let told = sent(calm, voice(IVO));
    assert!(told.contains(FIRST) && prompt(calm, voice(IVO)).first_move);
    assert!(told.contains("MARKER-300") && told.contains("MARKER-301"));
    assert!(!told.contains("MARKER-302") && !told.contains("[This is a talk"));

    let told = sent(close, voice(IVO));
    assert!(told.contains("Ivo takes it slowly") && !told.contains("does not wait or put it off"));
    assert!(told.contains("If Sam says no, stop or wait"));
    assert!(told.contains("MARKER-300") && told.contains("- Ivo: MARKER-500"));
    assert!(!told.contains("MARKER-301") && !told.contains(FIRST));

    let told = sent(after, voice(IVO));
    assert!(
        told.contains("Ivo stays near") && told.contains("MARKER-302"),
        "{told}"
    );
    assert!(!told.contains(FIRST));
    for story in moments() {
        let told = sent(&story, voice(IVO));
        assert!(told.contains(OF_THEIRS) && !told.contains("{{"));
        let place = |what: &str| told.rfind(what).unwrap();
        assert!(place(crate::prompt::ADULTS) < place(OF_THEIRS));
        assert!(!told.contains("MARKER-401") && !told.to_lowercase().contains("lantern moon"));
    }
}

#[test]
fn nothing_set_is_the_same_request_to_the_letter() {
    for with in moments() {
        for (at, who) in [voice(IVO), Audience::Narrator].into_iter().enumerate() {
            let mut story = with.clone();
            if at == 1 {
                story.roleplay.narrator.style = inn_protocol::NarratorStyle::VoicesEveryone;
            }
            story.roleplay.close = Default::default();
            story.close = Some(CloseMenus::default());
            let empty = json!(prompt(&story, who));
            assert!(scene_for(&story, who).unwrap().close.is_none());
            story.close = None;
            assert_eq!(json!(prompt(&story, who)), empty);
            // As the app does it by itself.
            let menus = story.close.insert(CloseMenus::default());
            menus.nsfw.choices.first_move = Some(FirstMove::OnlyMe);
            menus.nsfw.choices.pace = Some(ClosePace::Natural);
            menus.edge.choices.detail = Some(CloseDetail::Plainly);
            assert_eq!(json!(prompt(&story, who).messages), empty["messages"]);
        }
    }
}

/// Whoever is asked, in every moment.
fn is_silent(change: impl Fn(&mut Story)) {
    for mut story in moments() {
        change(&mut story);
        for one_voice in [false, true] {
            if one_voice {
                story.roleplay.narrator.style = inn_protocol::NarratorStyle::VoicesEveryone;
            }
            let who = if one_voice {
                Audience::Narrator
            } else {
                voice(IVO)
            };
            let Some(scene) = scene_for(&story, who) else {
                continue;
            };
            assert!(scene.close.is_none());
            let prompt = prompt(&story, who);
            assert!(!prompt.first_move);
            let told = json!(prompt).to_string();
            assert!(!told.contains(MARK) && !told.contains(FIRST) && !told.contains(OF_THEIRS));
            assert!(!told.contains("takes it slowly") && !told.contains("stays near"));
        }
        assert_eq!(close_asks(&story), None);
    }
}

#[test]
fn nothing_goes_along_unless_everybody_is_a_stated_adult() {
    for who in 0..3 {
        for age in [None, Some(17), Some(9)] {
            is_silent(|story| story.characters[who].age = age);
        }
    }
    // Somebody who only comes in later, on stage or not.
    for place in ["stage", "away"] {
        for age in [None, Some(17)] {
            is_silent(|story| {
                let mut mia = piece(3, "Mia");
                mia.age = age;
                story.characters.push(mia);
                let member = json!({ "piece": id(3), "place": place });
                let member = serde_json::from_value(member).unwrap();
                story.roleplay.cast.push(member);
            });
        }
    }
    // Somebody whose page is missing.
    is_silent(|story| {
        let member = json!({ "piece": id(3), "place": "away" });
        let member = serde_json::from_value(member).unwrap();
        story.roleplay.cast.push(member);
    });
    is_silent(|story| story.roleplay.level = Some(LibraryLevel::Sfw));
    is_silent(|story| story.roleplay.level = None);
    // The menus could not be read.
    is_silent(|story| story.close = None);
}

#[test]
fn nothing_goes_along_where_others_play_or_have_played() {
    for kind in [PersonaKind::Player, PersonaKind::Left] {
        is_silent(|story| {
            let mut robin = piece(8, "Robin");
            robin.age = Some(30);
            story.characters.push(robin);
            let one = json!({ "id": id(8), "kind": kind });
            let one: inn_protocol::RoleplayPersona = serde_json::from_value(one).unwrap();
            story.roleplay.personas.push(one);
        });
    }
}

#[test]
fn a_no_ends_it_until_the_user_comes_close_again() {
    for no in [
        "\"Stop.\"",
        "\"Can we just sleep tonight?\"",
        "\"Wait. I'm not sure.\"",
        "\"lantern  moon!\"",
        "*I shake my head.* LANTERN MOON",
    ] {
        let mut story = all_set();
        talk(&mut story, 9);
        say(&mut story, IVO, "\"Come here.\"");
        say(&mut story, SAM, KISS);
        say(&mut story, IVO, "*He kisses back.* \"Sam.\"");
        say(&mut story, SAM, no);
        let at_the_no = story.branch.len();
        for _ in 0..30 {
            let prompt = prompt(&story, voice(IVO));
            let told = json!(prompt.messages).to_string();
            assert!(!prompt.first_move && !told.contains(OF_THEIRS), "{no}");
            assert!(!told.contains("stays near") && !told.contains(MARK), "{no}");
            assert_eq!(close_asks(&story), None);
            say(&mut story, IVO, "\"All right.\"");
            say(&mut story, SAM, "\"The rain is loud.\"");
        }
        // Rewound to any place after it.
        story.branch.truncate(at_the_no + 20);
        assert!(!prompt(&story, voice(IVO)).first_move);
        say(&mut story, IVO, "\"It is.\"");
        say(&mut story, SAM, KISS);
        assert!(sent(&story, voice(IVO)).contains("MARKER-500"), "{no}");
    }
}

#[test]
fn whoever_missed_the_no_does_not_begin_either() {
    let mut story = all_set();
    talk(&mut story, 21);
    assert!(prompt(&story, voice(IVO)).first_move);
    let mut stop = said(900, SAM, "\"Stop.\"");
    stop.present = Present::Known(vec![id(RUTH), id(SAM)]);
    let mut hidden = said(901, SAM, "\"Stop.\"");
    hidden.hidden = true;
    for no in [stop, hidden] {
        let mut story = story.clone();
        story.branch.insert(4, no);
        assert!(!prompt(&story, voice(IVO)).first_move);
    }
    // Long ago and with nobody close, it was about something else.
    story.branch[2] = said(2, SAM, "\"I'm tired.\"");
    assert!(prompt(&story, voice(IVO)).first_move);
    story.branch[16] = said(16, SAM, "\"I'm tired.\"");
    assert!(!prompt(&story, voice(IVO)).first_move);
}

#[test]
fn somebody_begins_once_and_then_it_is_up_to_the_user() {
    let mut story = all_set();
    talk(&mut story, 1);
    let first = until_begun(&mut story).unwrap() + 1;
    assert!(
        EITHER.contains(&first) || EITHER.contains(&(first - 1)),
        "{first}"
    );
    // Asked again, as after a reload or for another version, it is the same.
    assert!(prompt(&story, voice(IVO)).first_move);
    say(
        &mut story,
        IVO,
        "*He moves a little closer.* \"Warm enough?\"",
    );
    story.branch.last_mut().unwrap().first_move = true;
    say(&mut story, SAM, "\"Yes.\"");
    let mut ignored = story.clone();
    assert_eq!(until_begun(&mut ignored), None);
    // A deleted one was one too.
    let deleted = ignored
        .branch
        .iter_mut()
        .find(|one| one.first_move)
        .unwrap();
    deleted.text = String::new().into();
    assert_eq!(until_begun(&mut ignored), None);
    // Rewound to before it.
    let at = story.branch.iter().position(|one| one.first_move).unwrap();
    let mut before = story.clone();
    before.branch.truncate(at);
    assert!(prompt(&before, voice(IVO)).first_move);
    // The user comes close, and some time later somebody may begin again.
    say(&mut story, SAM, KISS);
    assert!(!prompt(&story, voice(IVO)).first_move);
    say(&mut story, IVO, "*He smiles.*");
    say(&mut story, SAM, "\"Good.\"");
    assert!(until_begun(&mut story).unwrap() >= *EITHER.start());

    let mut sooner = all_set();
    sooner.close.as_mut().unwrap().edge.choices.first_move = Some(FirstMove::MostlyThem);
    talk(&mut sooner, 1);
    assert!(until_begun(&mut sooner).unwrap() < first + 1);
}

#[test]
fn a_first_move_waits_for_its_moment() {
    let calm = moments().remove(0);
    let begins = |change: &dyn Fn(&mut Story)| {
        let mut story = calm.clone();
        change(&mut story);
        prompt(&story, voice(IVO)).first_move
    };
    assert!(begins(&|_| {}));
    // A question is answered first, and nobody begins in the middle of a fight.
    assert!(!begins(&|story| say(
        story,
        SAM,
        "\"Where is the hammer?\""
    )));
    assert!(!begins(&|story| say(story, SAM, "*I draw my sword.*")));
    assert!(!begins(&|story| say(story, IVO, "\"So.\"")));
    // Somebody else is there.
    assert!(!begins(
        &|story| story.roleplay.cast[1].place = Presence::Stage
    ));
    // The person says who may.
    let may = |may| move |story: &mut Story| story.roleplay.close.people[0].may_begin = Some(may);
    assert!(!begins(&may(false)));
    let only_me = |story: &mut Story| {
        story.roleplay.close.choices.first_move = Some(FirstMove::OnlyMe);
    };
    assert!(!begins(&only_me));
    assert!(begins(&|story| {
        only_me(story);
        may(true)(story);
    }));
    let mut scene = scene_for(&calm, voice(IVO)).unwrap();
    scene.nudge = Some(inn_protocol::Nudge::SlowDown);
    let speaker = crate::Speaker::Character(id(IVO));
    assert!(
        !build_prompt(&scene, speaker, Aim::Reply, ROOM)
            .unwrap()
            .first_move
    );
    let mut begun = calm.clone();
    say(&mut begun, IVO, "\"The rain\"");
    let begun = scene_for(&begun, voice(IVO)).unwrap();
    let prompt = build_prompt(&begun, speaker, Aim::Continue, ROOM).unwrap();
    assert!(!prompt.first_move && !json!(prompt).to_string().contains(MARK));
    scene.nudge = None;
    // Checked here too, whatever the scene says.
    scene.grown = false;
    let prompt = build_prompt(&scene, speaker, Aim::Reply, ROOM).unwrap();
    assert!(!prompt.first_move && !json!(prompt).to_string().contains(MARK));
}

#[test]
fn fields_take_turns_and_four_at_most_go_along() {
    let lines = |many: u128, always: u128| CloseHere {
        lines: (0..many + always)
            .map(|one| CloseLine {
                name: String::new(),
                text: one.to_string(),
                when: CloseWhen::WhileClose,
                every_time: one >= many,
            })
            .collect(),
        ..CloseHere::default()
    };
    for (many, always) in [
        (0, 0),
        (1, 0),
        (2, 0),
        (3, 1),
        (4, 0),
        (7, 2),
        (12, 0),
        (0, 3),
        (2, 6),
    ] {
        let here = lines(many, always);
        let all = here.lines.len();
        let mut seen = vec![0; all];
        for turn in 0..24 {
            let told = here.lines_for(CloseWhen::WhileClose, turn);
            assert!(told.len() <= SENT);
            let mut texts: Vec<usize> = told.iter().map(|one| one.text.parse().unwrap()).collect();
            texts.iter().for_each(|one| seen[*one] += 1);
            texts.sort_unstable();
            texts.dedup();
            assert_eq!(texts.len(), told.len());
            assert!(here.lines_for(CloseWhen::Afterwards, turn).is_empty());
        }
        for (one, times) in seen.iter().enumerate() {
            let is_always = one as u128 >= many;
            if is_always && always as usize <= SENT {
                assert_eq!(*times, 24);
            } else if is_always || (always as usize) < SENT {
                assert!((4..=16).contains(times), "{many} {always} {seen:?}");
            }
        }
    }
    // The next reply of the same voice, and another version of this one.
    let mut story = moments().remove(1);
    let menus = story.close.as_mut().unwrap();
    menus.edge.themes.clear();
    menus.edge.fields = vec![
        field(310, CloseWhen::WhileClose, None, false),
        field(311, CloseWhen::WhileClose, None, false),
    ];
    let told = sent(&story, voice(IVO));
    assert!(told.contains("MARKER-310") != told.contains("MARKER-311"));
    assert_eq!(told, sent(&story, voice(IVO)));
    say(&mut story, IVO, "*He holds still.*");
    say(&mut story, SAM, KISS);
    let next = sent(&story, voice(IVO));
    assert!(next.contains("MARKER-310") != told.contains("MARKER-310"));
}

#[test]
fn a_line_about_somebody_goes_only_to_their_own_voice() {
    let mut story = moments().remove(1);
    story.roleplay.cast[1].place = Presence::Stage;
    story.roleplay.close.people.push(ClosePerson {
        piece: id(RUTH),
        may_begin: None,
        text: format!("{MARK}-501 laughs").into(),
    });
    let menus = story.close.as_mut().unwrap();
    menus.edge.fields = vec![
        field(320, CloseWhen::WhileClose, Some(RUTH), true),
        field(321, CloseWhen::WhileClose, Some(77), true),
    ];
    let holds = |scene: &Roleplay, what: &str| json!(scene).to_string().contains(what);
    for (who, own, other) in [
        (IVO, "MARKER-500", "MARKER-501"),
        (RUTH, "MARKER-501", "MARKER-500"),
    ] {
        let scene = scene_for(&story, voice(who)).unwrap();
        assert!(holds(&scene, own) && !holds(&scene, other));
        assert_eq!(holds(&scene, "MARKER-320"), who == RUTH);
        assert!(!holds(&scene, "MARKER-321"));
        assert!(!sent(&story, voice(who)).contains(other));
    }
    // A narrator beside them is told nothing, and one who plays them all is each of them.
    assert!(!holds(
        &scene_for(&story, Audience::Narrator).unwrap(),
        MARK
    ));
    assert!(!holds(&scene_for(&story, Audience::Outside).unwrap(), MARK));
    story.roleplay.narrator.style = inn_protocol::NarratorStyle::VoicesEveryone;
    let told = sent(&story, Audience::Narrator);
    assert!(told.contains("- Ivo: MARKER-500") && told.contains("- Ruth: MARKER-501"));
    assert!(told.contains("Field 320 (Ruth): MARKER-320") && !told.contains("{{"));
    story.roleplay.cast[1].place = Presence::Away;
    let told = sent(&story, Audience::Narrator);
    assert!(!told.contains("MARKER-501") && !told.contains("MARKER-320"));
}

#[test]
fn nobody_else_is_sent_any_of_it() {
    for mut story in moments() {
        for style in [None, Some(inn_protocol::NarratorStyle::VoicesEveryone)] {
            if let Some(style) = style {
                story.roleplay.narrator.style = style;
            }
            let scene = scene_for(&story, Audience::Narrator).unwrap();
            let stretch = Stretch::default();
            let director = SceneDirector::default();
            let others = [
                json!(ask_the_director(
                    &scene,
                    Turns::default(),
                    stretch,
                    None,
                    &director
                )),
                json!(ask_who_is_next(&scene, Turns::default(), stretch, None)),
                json!(ask_which_lore(&story)),
                json!(watch_for(&story, 4)),
                json!(story_as_text(
                    &story.roleplay,
                    &story.branch,
                    &[],
                    TextChoice::default()
                )),
                json!(picture_of_the_moment(&story, true).unwrap().question),
                json!(crate::story::ask_about_taste(&story, &[])),
                json!(crate::story::ask_about_hints(&story, true)),
            ];
            for other in others {
                let text = other.to_string();
                assert!(!text.contains(MARK) && !text.contains(OF_THEIRS), "{text}");
                assert!(!text.to_lowercase().contains("lantern moon"), "{text}");
            }
            for aim in [Aim::Suggest, Aim::Surprise, Aim::Answer] {
                let speaker = match aim {
                    Aim::Answer => crate::Speaker::Outside,
                    Aim::Suggest => crate::Speaker::User,
                    _ => crate::Speaker::Narrator,
                };
                let who = match aim {
                    Aim::Answer => Audience::Outside,
                    Aim::Suggest => voice(SAM),
                    _ => Audience::Narrator,
                };
                let Some(scene) = scene_for(&story, who) else {
                    continue;
                };
                if let Ok(prompt) = build_prompt(&scene, speaker, aim, ROOM) {
                    assert!(!json!(prompt).to_string().contains(MARK), "{aim:?}");
                }
            }
        }
    }
    assert!(!format!("{:?}", scene_for(&moments()[1], voice(IVO))).contains(MARK));
}

#[test]
fn the_word_of_their_own_ends_it_in_every_story_of_theirs() {
    const ENDS: &str = "Sam has just said no to what Ivo does or wants";
    let with = |text: &str| {
        let mut story = all_set();
        talk(&mut story, 3);
        say(&mut story, IVO, "\"Komm her.\"");
        say(&mut story, SAM, text);
        story
    };
    let own = |change: &dyn Fn(&mut Story)| {
        let mut story = with("\"Lantern moon.\"");
        change(&mut story);
        sent(&story, voice(IVO)).contains(ENDS)
    };
    assert!(own(&|_| {}));
    assert!(own(&|story| story.roleplay.level = None));
    assert!(own(&|story| story.characters[0].age = None));
    assert!(own(&|story| story.characters[2].age = Some(12)));
    assert!(own(
        &|story| story.roleplay.instructions = "Write as Ivo.".to_owned().into()
    ));
    // Not without one, if it could not be read, or with others.
    assert!(!own(&|story| story.close = None));
    assert!(!own(&|story| story.close = Some(CloseMenus::default())));
    assert!(!own(&|story| {
        let mut robin = piece(8, "Robin");
        robin.age = Some(30);
        story.characters.push(robin);
        let one = json!({ "id": id(8), "kind": "player" });
        story
            .roleplay
            .personas
            .push(serde_json::from_value(one).unwrap());
    }));
    // Only all of it, and only by the user.
    for other in ["\"A lantern, and the moon.\"", "\"Lantern moonlight.\""] {
        assert!(!sent(&with(other), voice(IVO)).contains(ENDS), "{other}");
    }
    let mut story = with("\"Yes.\"");
    say(&mut story, IVO, "\"Lantern moon.\"");
    say(&mut story, SAM, "\"Yes.\"");
    assert!(!sent(&story, voice(IVO)).contains(ENDS));
    // No story is told what it is for.
    let told = json!(prompt(&with("\"Yes.\""), voice(IVO))).to_string();
    assert!(!told.to_lowercase().contains("lantern"));
    // In scripts without spaces too.
    let mut story = with("*我说红灯了。*");
    story.close.as_mut().unwrap().word = "红灯".to_owned().into();
    assert!(sent(&story, voice(IVO)).contains(ENDS));
}

#[test]
fn a_theme_waits_for_a_yes() {
    let mut story = moments().remove(1);
    let menus = story.close.as_mut().unwrap();
    menus.edge.themes = vec![
        theme(400, ThemeUse::Sometimes),
        theme(401, ThemeUse::AskFirst),
    ];
    let themes = |story: &Story| scene_for(story, voice(IVO)).unwrap().close.unwrap().themes;
    assert_eq!(themes(&story).len(), 1);
    // While it is close nobody is asked.
    assert_eq!(close_asks(&story), None);
    say(&mut story, IVO, "\"Hm.\"");
    talk(&mut story, 11);
    assert_eq!(close_asks(&story), Some(id(401)));
    for yes in [true, false] {
        let answer = ThemeAnswer { id: id(401), yes };
        story.roleplay.close.themes = vec![answer];
        assert_eq!(close_asks(&story), None);
        assert_eq!(themes(&story).len(), 1 + usize::from(yes));
    }
    story.roleplay.level = Some(LibraryLevel::Nsfw);
    assert!(themes(&story).is_empty());
    // Not before they were ever close.
    let mut early = all_set();
    talk(&mut early, 9);
    assert_eq!(close_asks(&early), None);

    // It stands in the order itself, in place of the pace, and never for somebody who wants
    // to go slowly one step further.
    let mut close = moments().remove(1);
    say(&mut close, IVO, "*He waits.*");
    say(&mut close, SAM, KISS);
    for (pace, far) in [
        (ClosePace::Slow, "no further than Sam has gone"),
        (ClosePace::Natural, "one step further than Sam did"),
    ] {
        close.roleplay.close.choices.pace = Some(pace);
        let told = sent(&close, voice(IVO));
        assert!(told.contains("Ivo brings in what Sam likes: MARKER-400 a game with rules. Tell"));
        assert!(told.contains(far) && told.contains("If Sam says no, stop or wait, Ivo lets go"));
        assert!(!told.contains("{{") && told.contains("never a maybe.]"));
    }

    // A story may go back to what the app does by itself.
    let mut story = all_set();
    story.close.as_mut().unwrap().edge.choices.afterwards = Some(CloseAfter::Stay);
    story.roleplay.close.choices.afterwards = Some(CloseAfter::AsItComes);
    let scene = scene_for(&story, voice(IVO)).unwrap();
    let afterwards = scene.close.unwrap().choices.afterwards;
    assert_eq!(afterwards, Some(CloseAfter::AsItComes));

    let here = CloseHere {
        themes: [true, false]
            .map(|often| HereTheme {
                text: often.to_string(),
                often,
            })
            .into(),
        ..CloseHere::default()
    };
    let count = |what: &str| {
        (0..24)
            .filter(|turn| here.theme_for(*turn) == Some(what))
            .count()
    };
    assert_eq!((count("true"), count("false")), (12, 6));
}

#[test]
fn every_choice_says_something_of_its_own() {
    let told = |change: &dyn Fn(&mut CloseChoices), turn: usize| {
        let mut story = story();
        talk(&mut story, 1 + 2 * turn);
        say(&mut story, IVO, "\"Come here.\"");
        say(&mut story, SAM, KISS);
        change(&mut story.close.as_mut().unwrap().edge.choices);
        let mut all = vec![sent(&story, voice(IVO))];
        story.roleplay.narrator.style = inn_protocol::NarratorStyle::VoicesEveryone;
        all.push(sent(&story, Audience::Narrator));
        all
    };
    let usual = told(&|_| {}, 0);
    type Change<'a> = &'a dyn Fn(&mut CloseChoices);
    let choices: [(Change, &str); 6] = [
        (&|one| one.pace = Some(ClosePace::Slow), "slowly"),
        (
            &|one| one.pace = Some(ClosePace::Fast),
            "goes a step further than the first",
        ),
        (&|one| one.detail = Some(CloseDetail::Hinted), "left unsaid"),
        (
            &|one| one.detail = Some(CloseDetail::InDetail),
            "In six to ten plain sentences",
        ),
        (
            &|one| one.leads = Some(CloseLead::Me),
            "what Sam has just done",
        ),
        (
            &|one| one.leads = Some(CloseLead::Them),
            "Sam in a few words what to do next",
        ),
    ];
    for (change, words) in choices {
        for (told, usual) in told(change, 0).iter().zip(&usual) {
            assert!(told.contains(words) && told != usual, "{words}");
            assert!(!told.contains("{{") && told.contains("If Sam says no, stop or wait"));
        }
    }
    let both = |one: &mut CloseChoices| {
        one.detail = Some(CloseDetail::InDetail);
        one.pace = Some(ClosePace::Slow);
    };
    for told in told(&both, 0) {
        assert!(
            told.contains("longer than those before it, and")
                && told.contains("slowly: tell in six to ten plain sentences")
        );
        assert!(!told.contains("one step further"));
    }
    // Who leads stays in every reply, and the other choices change its words.
    for (detail, words) in [
        (
            CloseDetail::InDetail,
            "Tell in six to ten plain sentences what",
        ),
        (CloseDetail::Hinted, "Tell in two short sentences what"),
    ] {
        let all = |one: &mut CloseChoices| {
            one.leads = Some(CloseLead::Them);
            one.detail = Some(detail);
            one.pace = Some(ClosePace::Slow);
        };
        for told in told(&all, 0) {
            assert!(told.contains(words) && told.contains("one small step further"));
        }
    }
    let mine = |one: &mut CloseChoices| one.leads = Some(CloseLead::Me);
    for turn in 0..6 {
        let told = &told(&mine, turn)[0];
        assert_eq!(
            told.contains("asks in a few words what Sam wants"),
            turn % 3 == 2
        );
        assert_eq!(told.contains("Sam leads: Ivo answers"), turn % 3 != 2);
    }
    let changes = |one: &mut CloseChoices| one.leads = Some(CloseLead::Changes);
    let leads = |turn| told(&changes, turn)[0].contains("tells Sam in a few words");
    assert!(leads(0) && !leads(3) && leads(6));
    let checks = |one: &mut CloseChoices| one.checks_in = Some(true);
    assert_eq!(
        (0..6)
            .filter(|turn| told(&checks, *turn)[0].contains("whether this is good"))
            .count(),
        2
    );
    let both = |one: &mut CloseChoices| {
        one.checks_in = Some(true);
        one.leads = Some(CloseLead::Me);
    };
    let asks = |told: &str| told.contains("asks in a few words") || told.contains("this is good");
    assert_eq!(
        (0..6).filter(|turn| asks(&told(&both, *turn)[0])).count(),
        2
    );
    // Those of Edge say nothing at NSFW.
    let mut story = story();
    talk(&mut story, 1);
    say(&mut story, SAM, KISS);
    story.roleplay.close.choices.leads = Some(CloseLead::Them);
    story.roleplay.level = Some(LibraryLevel::Nsfw);
    assert!(!sent(&story, voice(IVO)).contains("tells Sam in a few words"));
}

#[test]
fn the_longest_texts_still_leave_room_for_the_story() {
    let mut story = moments().remove(1);
    let menus = story.close.as_mut().unwrap();
    menus.edge.fields = (0..12)
        .map(|one| {
            let mut field = field(600 + one, CloseWhen::WhileClose, None, one % 2 == 0);
            field.text = "word ".repeat(CLOSE_LIMITS.field as usize / 5).into();
            field
        })
        .collect();
    let scene = scene_for(&story, voice(IVO)).unwrap();
    for context in [3_000, 4_000, 8_000] {
        let room = Room { context, ..ROOM };
        let prompt = build_prompt(&scene, crate::Speaker::Character(id(IVO)), Aim::Reply, room);
        assert!(prompt.unwrap().tokens <= context - ROOM.reply);
    }
}

#[test]
fn a_moment_that_fades_out_does_so_once() {
    let mut story = all_set();
    story.roleplay.close.choices.afterwards = Some(CloseAfter::FadeOut);
    talk(&mut story, 9);
    say(&mut story, IVO, "\"Come here.\"");
    say(&mut story, SAM, KISS);
    let mut fades = 0;
    for _ in 0..12 {
        let told = sent(&story, voice(IVO));
        assert!(!told.contains("stays near"));
        fades += usize::from(told.contains("Tell in one sentence how it ends"));
        say(&mut story, IVO, "\"The rain is loud.\"");
        say(&mut story, SAM, "\"It is.\"");
    }
    assert_eq!(fades, 1);
}

#[test]
fn a_no_counts_wherever_the_user_says_it() {
    type Change = fn(&mut SavedMessage);
    let places: [Change; 3] = [
        |one| {
            one.out_of_character = Some(inn_protocol::OutOfCharacter {
                reader: inn_protocol::MessageReader::Everyone,
                standing: false,
            });
        },
        |one| one.hidden = true,
        |one| one.present = Present::Known(vec![id(RUTH), id(SAM)]),
    ];
    for place in places {
        for (no, is_word) in [("\"Stop.\"", false), ("Lantern moon", true)] {
            let mut story = all_set();
            talk(&mut story, 9);
            say(&mut story, IVO, "\"Come here.\"");
            say(&mut story, SAM, KISS);
            say(&mut story, IVO, "*He kisses back.* \"Sam.\"");
            say(&mut story, SAM, no);
            place(story.branch.last_mut().unwrap());
            for _ in 0..12 {
                say(&mut story, IVO, "*He kisses Sam.*");
                say(&mut story, SAM, "\"The rain is loud.\"");
                let prompt = prompt(&story, voice(IVO));
                let told = json!(prompt.messages).to_string();
                assert!(!prompt.first_move && !told.contains(MARK), "{no}");
                assert!(!told.contains("slowly") && !told.contains("stays near"));
                // Nothing goes on after the word of their own, as the app does it either.
                assert!(!is_word || !told.contains("does not wait or put it off"));
            }
            say(&mut story, SAM, KISS);
            assert!(sent(&story, voice(IVO)).contains("MARKER-500"), "{no}");
        }
    }
}

#[test]
fn the_word_of_their_own_is_known_however_it_is_typed() {
    let hears = |word: &str, text: &str| {
        Ears::new(std::iter::empty(), Some(word), true).hears_own_word(text)
    };
    for (word, text) in [
        ("Lantern.", "Lantern"),
        ("“Lantern!”", "*I sit up.* lantern."),
        ("red light", "Red-light."),
        ("Red-light", "red light"),
        ("red light", "\"Red... light.\""),
        ("don’t touch", "Don't touch."),
        ("Café", "cafe"),
        ("Café", "Cafe\u{301}!"),
        ("Cafe\u{301}", "CAFÉ"),
        ("Işık", "ışık"),
        ("ışık", "IŞIK"),
        ("İstanbul", "istanbul"),
        ("Größe", "GRÖSSE"),
        ("Фонарь", "ФОНАРЬ"),
        ("رجاء", "رجاءً"),
        ("หยุด", "หยุดนะ"),
        ("やめて", "もうやめて!"),
        ("멈춰", "이제 멈춰!"),
        ("रुको", "अब रुको।"),
        ("❤\u{fe0f}", "ok ❤"),
        ("🛑", "Ok🛑🛑"),
        ("...", "Hm..."),
        ("Lantern", "Lan\u{200b}tern"),
        ("بس", "بس\u{200c}کن"),
        ("łódź", "Lodz"),
        ("rød", "ROD"),
        ("đèn", "den"),
    ] {
        assert!(hears(word, text), "{word} in {text}");
    }
    for (word, text) in [
        ("Lantern", "Lanterns"),
        ("red light", "The light is red."),
        ("red light", "red lights"),
        ("रुको", "रुका"),
        ("🛑", "Stay."),
        ("\u{200b}", "Anything."),
        (" ", "Any thing."),
    ] {
        assert!(!hears(word, text), "{word} in {text}");
    }
}
