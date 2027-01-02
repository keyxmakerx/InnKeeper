use inn_protocol::{
    Elsewhere, Narrator, NarratorStyle, PersonaKind, Piece, Present, Reader, RoleplayMember,
    RoleplayPersona, SavedMessage, SavedRoleplay, Speaker, Voice, VoiceSettings,
};

use super::super::testing::{id, piece, section};
use super::super::{ChosenLore, StoryBook, scene_for};
use super::*;
use crate::{Aim, PartKind, Prompt, Room, Sent, build_prompt};

const WREN: u128 = 1;
const ILSE: u128 = 2;
const SAM: u128 = 9;
const FERRY: u128 = 21;

fn said(n: u128, from: Speaker, text: &str) -> SavedMessage {
    serde_json::from_value(json!({
        "id": id(n), "after": null, "written": 0, "from": from, "name": "Sam",
        "text": text, "hidden": false, "present": "unknown", "out_of_character": null,
    }))
    .unwrap()
}

fn lore(n: u128, name: &str, line: &str, text: &str) -> Piece {
    Piece {
        summary: line.to_owned().into(),
        sections: vec![section(n + 100, "", text, Reader::Everyone)],
        ..piece(n, name)
    }
}

/// Wren and Ilse are on stage, and Sam is played. Nothing in the message names any
/// of the lore.
fn story() -> Story {
    let personas = vec![RoleplayPersona {
        id: id(SAM),
        kind: PersonaKind::Persona,
    }];
    let mut roleplay: SavedRoleplay = serde_json::from_value(json!({
        "id": id(50), "name": "Story", "personas": personas, "playing": id(SAM), "seed": 3,
    }))
    .unwrap();
    roleplay.books = vec![id(20)];
    roleplay.narrator = Narrator {
        style: NarratorStyle::None,
        ..Narrator::default()
    };
    roleplay.cast = [WREN, ILSE]
        .map(|n| RoleplayMember {
            piece: id(n),
            place: Presence::Stage,
            muted: false,
            group: None,
            voice: VoiceSettings::default(),
        })
        .into();
    let person = |n, name| Piece {
        voice: Some(Voice::default()),
        ..piece(n, name)
    };
    Story {
        roleplay,
        branch: vec![said(
            60,
            Speaker::Persona(id(SAM)),
            "It is late. Can somebody row me over the river after sunset?",
        )],
        characters: vec![
            person(WREN, "Wren"),
            person(ILSE, "Ilse"),
            piece(SAM, "Sam"),
        ],
        books: vec![StoryBook {
            book: serde_json::from_value(json!({ "id": id(20), "name": "Lore" })).unwrap(),
            pieces: vec![
                lore(
                    FERRY,
                    "The Grey Ferry",
                    "The boat over the river",
                    "Benno rows it for one copper, and after sunset for two silver.",
                ),
                lore(22, "Marsh fever", "An illness", "Willow bark helps."),
                lore(23, "Pear wine", "The local drink", "It loosens the tongue."),
                lore(
                    24,
                    "The Gannet",
                    "The prison ship",
                    "Food comes on Mondays.",
                ),
                lore(25, "The old mint", "A ruin", "Coins were struck there."),
            ],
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

fn prompt(story: &Story, voice: Audience) -> Prompt {
    let speaker = match voice {
        Audience::Character(id) => crate::Speaker::Character(id),
        Audience::Narrator => crate::Speaker::Narrator,
        Audience::Outside => crate::Speaker::Outside,
    };
    let scene = scene_for(story, voice).unwrap();
    let room = Room {
        context: 8_000,
        reply: 500,
        looks_back: 0,
    };
    build_prompt(&scene, speaker, Aim::Reply, room).unwrap()
}

/// The lore that goes into the prompt, and how it came in.
fn sent(story: &Story, voice: u128) -> Vec<(u128, Sent)> {
    let prompt = prompt(story, Audience::Character(id(voice)));
    let parts = prompt.parts.into_iter();
    let parts = parts.filter(|part| part.what == PartKind::Lore && !part.text.is_empty());
    parts
        .map(|part| (part.id.unwrap().as_u128(), part.sent))
        .collect()
}

fn lore_of(story: &mut Story, n: u128) -> &mut Piece {
    let mut pieces = story.books[0].pieces.iter_mut();
    pieces.find(|piece| piece.id == id(n)).unwrap()
}

/// Made from the only message.
fn chosen(pieces: Vec<Uuid>) -> Option<ChosenLore> {
    let from = vec![id(60)];
    Some(ChosenLore { pieces, from })
}

#[test]
fn lore_comes_in_when_it_fits() {
    let mut story = story();
    assert_eq!(sent(&story, WREN), [(FERRY, Sent::Fits)]);
    // Said by name, it is called for as always.
    story.branch.push(said(
        61,
        Speaker::Character(id(ILSE)),
        "Ask at the Grey Ferry.",
    ));
    lore_of(&mut story, FERRY).name = "Grey Ferry".to_owned().into();
    assert_eq!(sent(&story, WREN), [(FERRY, Sent::All)]);
    story.branch.pop();

    story.roleplay.lore_fits = false;
    story.chosen = chosen(vec![id(22)]);
    assert_eq!(sent(&story, WREN), []);
    assert!(ask_which_lore(&story).is_none());
}

#[test]
fn what_somebody_has_set_otherwise_stays_out() {
    let changes: [fn(&mut Piece); 6] = [
        |piece| piece.usage.enabled = false,
        |piece| piece.usage.chance = 50,
        |piece| piece.usage.words.also = vec!["storm".to_owned().into()],
        // Imported without words.
        |piece| piece.kept = serde_json::Map::from_iter([("id".to_owned(), json!(1))]).into(),
        |piece| piece.spoiler = true,
        |piece| piece.sections[0].reader = Reader::Nobody,
    ];
    for (at, change) in changes.into_iter().enumerate() {
        let mut story = story();
        change(lore_of(&mut story, FERRY));
        story.chosen = chosen(vec![id(FERRY)]);
        assert_eq!(sent(&story, WREN), [], "{at}");
        let asked = ask_which_lore(&story);
        assert!(
            asked.is_none_or(|asked| !asked.pieces.contains(&id(FERRY))),
            "{at}"
        );
    }
}

#[test]
fn a_secret_neither_comes_in_nor_changes_what_does() {
    let open = story();
    let mut story = open.clone();
    let secret = "Somebody rows over the river after sunset, late, rows and rows.";
    let mut entry = lore(30, "The smuggler", "Rows over the river", secret);
    entry.spoiler = true;
    entry.sections[0].reader = Reader::Narrator;
    story.books[0].pieces.insert(0, entry);
    let before = prompt(&open, Audience::Character(id(WREN)));
    let after = prompt(&story, Audience::Character(id(WREN)));
    assert!(before.messages == after.messages);
    assert!(ask_which_lore(&open) == ask_which_lore(&story));

    // Whoever may read it gets it.
    let scene = scene_for(&story, Audience::Narrator).unwrap();
    assert!(
        scene
            .lore
            .iter()
            .any(|one| one.id == id(30) && one.fits.is_some())
    );
    // The choice of another AI does not open it either.
    story.chosen = chosen(vec![id(30)]);
    let chosen = prompt(&story, Audience::Character(id(WREN)));
    assert!(before.messages == chosen.messages);
}

#[test]
fn notes_of_ones_own_are_neither_sent_nor_change_what_fits() {
    let clean = story();
    let mut noted = clean.clone();
    for n in 21..=25 {
        let piece = lore_of(&mut noted, n);
        let note = "{{// NOTEMARK rows over the river after sunset}}";
        piece.summary = format!("{}{note}", piece.summary.expose()).into();
        let text = &mut piece.sections[0].text;
        *text = format!("{}{note}", text.expose()).into();
    }
    assert!(ask_which_lore(&clean) == ask_which_lore(&noted));
    assert_eq!(sent(&clean, WREN), sent(&noted, WREN));
}

#[test]
fn what_one_did_not_hear_calls_nothing() {
    let mut story = story();
    story.branch[0].present = Present::Known(vec![id(SAM), id(WREN)]);
    assert_eq!(sent(&story, WREN), [(FERRY, Sent::Fits)]);
    assert_eq!(sent(&story, ILSE), []);
    // One answer would serve Ilse too.
    assert!(ask_which_lore(&story).is_none());

    story.roleplay.cast[1].place = Presence::Away;
    let asked = ask_which_lore(&story).unwrap();
    assert_eq!(asked.about, id(60));
}

#[test]
fn the_question_holds_only_what_all_have_heard_and_may_read() {
    let mut story = story();
    let whisper = said(59, Speaker::Character(id(WREN)), "WHISPER about the river.");
    story.branch.insert(0, whisper);
    story.branch[0].present = Present::Known(vec![id(SAM), id(WREN)]);
    let mut hidden = said(58, Speaker::Character(id(WREN)), "HIDDEN river");
    hidden.hidden = true;
    story.branch.insert(0, hidden);
    let ferry = lore_of(&mut story, FERRY);
    for (n, reader) in [
        (131, Reader::Narrator),
        (132, Reader::Character),
        (133, Reader::Nobody),
    ] {
        let text = format!("SECRET-{n} river");
        ferry.sections.push(section(n, "SECRET", &text, reader));
    }
    // Ilse's own lorebook.
    let mut own = lore(40, "Her boat", "On the river", "She rows after sunset.");
    own.sections
        .push(section(141, "", "SECRET river", Reader::Character));
    story.books.push(StoryBook {
        book: serde_json::from_value(json!({ "id": id(39), "name": "Hers" })).unwrap(),
        pieces: vec![own],
    });
    story.characters[1].voice.as_mut().unwrap().books = vec![id(39)];

    let asked = ask_which_lore(&story).unwrap();
    assert!(asked.pieces.contains(&id(FERRY)) && asked.pieces.contains(&id(40)));
    let all = serde_json::to_string(&asked).unwrap();
    assert!(all.contains("row me over the river"));
    for word in ["SECRET", "WHISPER", "HIDDEN"] {
        assert!(!all.contains(word), "{word} in {all}");
    }
    // The scene director's other questions would show the whisper.
    assert_eq!(asked.joins, None);
    assert_eq!(asked.shows, [id(60)]);
    story.branch.retain(|message| message.id != id(59));
    assert_eq!(ask_which_lore(&story).unwrap().joins, Some(vec![id(60)]));

    // They would show the narrator's line about her as well.
    story.characters[0].spoiler = true;
    assert_eq!(ask_which_lore(&story).unwrap().joins, None);
}

#[test]
fn a_group_elsewhere_calls_nothing_here() {
    let mut story = story();
    const TOM: u128 = 8;
    story.characters.push(piece(TOM, "Tom"));
    story.roleplay.personas.push(RoleplayPersona {
        id: id(TOM),
        kind: PersonaKind::Persona,
    });
    story.roleplay.elsewhere = vec![Elsewhere {
        id: id(70),
        people: vec![id(TOM), id(ILSE)],
    }];
    story.branch[0].from = Speaker::Persona(id(TOM));
    story.branch[0].present = Present::Known(vec![id(TOM), id(ILSE)]);
    assert_eq!(sent(&story, WREN), []);
    assert!(ask_which_lore(&story).is_none());
}

#[test]
fn what_is_chosen_comes_in_for_a_few_tokens_at_most() {
    let mut story = story();
    story.chosen = chosen(vec![id(24), id(25), id(99)]);
    // What was chosen goes first, and there are never more than three.
    let came: Vec<u128> = sent(&story, WREN).into_iter().map(|(n, _)| n).collect();
    assert_eq!(came, [FERRY, 24, 25]);
    lore_of(&mut story, 24).sections[0].text = "Long. ".repeat(400).into();
    let came: Vec<u128> = sent(&story, WREN).into_iter().map(|(n, _)| n).collect();
    assert_eq!(came, [FERRY, 25]);
}

/// Sam and Wren talked alone, and Ilse has come in since.
#[test]
fn a_choice_tells_nobody_of_a_talk_they_missed() {
    let mut story = story();
    let alone = said(59, Speaker::Character(id(WREN)), "We talked alone.");
    story.branch.insert(0, alone);
    story.branch[0].present = Present::Known(vec![id(SAM), id(WREN)]);
    let before = sent(&story, ILSE);
    story.chosen = Some(ChosenLore {
        pieces: vec![id(24)],
        from: vec![id(60), id(59)],
    });
    assert_eq!(sent(&story, ILSE), before);
    assert_eq!(sent(&story, WREN), [(FERRY, Sent::Fits), (24, Sent::Fits)]);
    // Nor is it known who heard a message that is gone.
    story.branch.remove(0);
    assert_eq!(sent(&story, WREN), before);
}

/// Sam and Wren are on the ferry, and Ilse has gone up the hill.
#[test]
fn a_choice_made_from_another_groups_talk_does_not_count() {
    let mut story = story();
    let on_the_hill = said(59, Speaker::Character(id(ILSE)), "Up here at last.");
    story.branch.insert(0, on_the_hill);
    story.branch[0].present = Present::Known(vec![id(ILSE)]);
    story.branch[1].present = Present::Known(vec![id(SAM), id(WREN)]);
    story.roleplay.elsewhere = vec![Elsewhere {
        id: id(90),
        people: vec![id(ILSE)],
    }];
    let before = sent(&story, WREN);
    let mut choose = |from| {
        story.chosen = Some(ChosenLore {
            pieces: vec![id(24)],
            from,
        });
        sent(&story, WREN)
    };
    assert_eq!(choose(vec![id(59)]), before);
    assert_eq!(choose(vec![id(59), id(60)]), before);
    assert_eq!(
        choose(vec![id(60)]),
        [(FERRY, Sent::Fits), (24, Sent::Fits)]
    );
}

#[test]
fn reads_only_an_answer_that_makes_sense() {
    let story = story();
    let asked = ask_which_lore(&story).unwrap();
    let options = asked.question.options.len();
    assert_eq!(options, asked.pieces.len() + 1);
    assert_eq!(asked.question.options.last().unwrap().name.expose(), NONE);
    let mut answer = vec![0.0; options];
    answer[0] = 0.6;
    assert_eq!(read_which_lore(&asked, Some(&answer)), [asked.pieces[0]]);
    answer[0] = 0.2;
    assert!(read_which_lore(&asked, Some(&answer)).is_empty());
    answer[0] = f32::NAN;
    assert!(read_which_lore(&asked, Some(&answer)).is_empty());
    assert!(read_which_lore(&asked, Some(&[1.0])).is_empty());
    assert!(read_which_lore(&asked, None).is_empty());
}

#[test]
fn a_long_list_and_long_messages_stay_small() {
    let mut story = story();
    for n in 300..400 {
        let text = "The river runs on and on. ".repeat(200);
        let name = format!("Place {n}");
        story.books[0]
            .pieces
            .push(lore(n, &name, "By the river", &text));
    }
    story.branch[0].text = "Shall we go over the river? ".repeat(500).into();
    let asked = ask_which_lore(&story).unwrap();
    let all = serde_json::to_string(&asked.question).unwrap() + &asked.state;
    assert!(estimate_tokens(&all) < 1_300, "{}", estimate_tokens(&all));
    assert!(asked.pieces.len() <= MOST_IN_LIST);
}
