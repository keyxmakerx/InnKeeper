use serde_json::json;

use super::super::own::{OwnBefore, WithOwn, add_own, pieces_here};
use super::super::scene_for;
use super::super::testing::{id, piece, section};
use super::*;

const SAM: u128 = 2;
const MARTA: u128 = 3;
const OSRIC: u128 = 4;
const BOOK: u128 = 5;
const MILL: u128 = 6;

/// About 700 words, with three facts.
fn long(name: &str) -> String {
    let padding = "She walks along the river and looks at the water for a while. ".repeat(60);
    format!("{padding}In 1743 {name} met Osric at Dorrow. He was fifteen. {padding}")
}

fn story() -> Story {
    let person = |number, name: &str, text: String| {
        let mut person = piece(number, name);
        person.voice = Some(Default::default());
        person.sections = vec![section(number * 10, "About", &text, Reader::Everyone)];
        person
    };
    let mut mill = piece(MILL, "Mill");
    mill.sections = vec![section(60, "About", &long("Ada"), Reader::Everyone)];
    let story = json!({
        "roleplay": {
            "id": id(1), "name": "The river", "seed": 7,
            "personas": [{ "id": id(SAM), "kind": "persona" }], "playing": id(SAM),
            "cast": [
                { "piece": id(MARTA), "place": "stage" }, { "piece": id(OSRIC), "place": "stage" },
            ],
            "books": [id(BOOK)],
        },
        "branch": [{
            "id": id(101), "after": null, "revision": 0, "written": 0, "from": { "persona": id(SAM) },
            "name": "Sam", "text": "Shall we go to the mill?", "hidden": false,
            "out_of_character": null, "present": "unknown",
        }],
        "characters": [
            person(SAM, "Sam", long("Sam")), person(MARTA, "Marta", format!("{} Hm.", long("Marta"))),
            person(OSRIC, "Osric", "A quiet man.".into()),
        ],
        "books": [{
            "book": { "id": id(BOOK), "name": "Dorrow", "summary": "", "tags": [], "creator": "" },
            "pieces": [mill],
        }],
        "turn_seed": 0,
    });
    serde_json::from_value(story).unwrap()
}

fn answer(name: &str) -> String {
    let habits = "Walks by the river. Watches the water. ".repeat(20);
    format!("In 1743 {name} met Osric at Dorrow. He was fifteen. {habits}")
}

fn read(story: &Story, asked: &ShortQuestion, answer: &str) -> Option<OwnPiece> {
    read_short(story, asked, answer, id(200), id(201), 5)
}

#[test]
fn the_longest_text_in_use_is_shortened_once() {
    let mut all = story();
    let mut own = Vec::new();
    let mut found = Vec::new();
    while let Some(asked) = ask_for_short(&all, &own) {
        let n = 200 + own.len() as u128;
        let name = if asked.piece == id(MARTA) {
            "Marta"
        } else {
            "Ada"
        };
        let short = read_short(&all, &asked, &answer(name), id(n), id(n + 50), 5).unwrap();
        assert_eq!(short.check(), Ok(()));
        assert_eq!(short.state, OwnState::Holds);
        found.push(asked.piece);
        let before = OwnBefore {
            messages: Vec::new(),
            own: own.clone(),
            personas: vec![id(SAM)],
        };
        own.extend(add_own(&before, vec![short]).unwrap().save);
    }
    // Never the persona, whose text is the person's own, nor what is short already.
    assert_eq!(found, [id(MARTA), id(MILL)]);
    // Not again after the person took it back.
    own[0].state = OwnState::Undone;
    assert!(ask_for_short(&all, &own).is_none());
    // A new text is a new question.
    let text = &mut all.characters[1].sections[0].text;
    *text = format!("{} She is ill.", text.expose()).into();
    assert_eq!(ask_for_short(&all, &own).unwrap().piece, id(MARTA));
}

#[test]
fn only_what_may_be_and_is_worth_it_is_asked_about() {
    let asked = |change: fn(&mut Story)| {
        let mut story = story();
        // One of the two is enough.
        story.books[0].pieces[0].sections[0].text = "Small.".to_owned().into();
        assert!(ask_for_short(&story, &[]).is_some());
        change(&mut story);
        ask_for_short(&story, &[]).is_some()
    };
    assert!(!asked(|story| story.roleplay.tidying = Tidying::Off));
    assert!(!asked(|story| story.roleplay.cast[0].place = Presence::Away));
    assert!(!asked(|story| story.characters[1].sections[0].locked = true));
    assert!(!asked(
        |story| story.characters[1].sections[0].reader = Reader::Character
    ));
    assert!(!asked(
        |story| story.characters[1].sections[0].reader = Reader::Nobody
    ));
    // Lore that nobody has named lately can wait.
    let mut story = story();
    story.characters[1].sections.clear();
    assert!(ask_for_short(&story, &[]).is_some());
    let adjusted = json!([{ "piece": id(MILL), "usage": { "enabled": false } }]);
    let mut off = story.clone();
    off.roleplay.adjusted = serde_json::from_value(adjusted).unwrap();
    assert!(ask_for_short(&off, &[]).is_none());
    story.branch[0].text = "Shall we go?".to_owned().into();
    assert!(ask_for_short(&story, &[]).is_none());
}

#[test]
fn notes_of_ones_own_are_not_sent_and_cost_no_short_form() {
    let mut story = story();
    let clean = ask_for_short(&story, &[]).unwrap();
    let text = &mut story.characters[1].sections[0].text;
    let whole = format!("{} {{{{// NOTEMARK, 88, is Tilda}}}}", text.expose());
    *text = whole.clone().into();
    let asked = ask_for_short(&story, &[]).unwrap();
    assert_eq!(asked.piece, clean.piece);
    assert_eq!(asked.text.expose().trim(), clean.text.expose().trim());
    let short = read(&story, &asked, &answer("Marta")).unwrap();
    // It stands for the text as the person sees it, so it is found again.
    assert_eq!(short.short().unwrap().of, print_of_text(&whole));
    let next = ask_for_short(&story, &[short]).unwrap();
    assert_ne!(next.piece, asked.piece);
    // A text that is long only by its notes is not long.
    story.characters[1].sections[0].text =
        format!("Tall. {{{{comment: {}}}}}", long("Marta")).into();
    assert_eq!(ask_for_short(&story, &[]).unwrap().piece, id(MILL));
}

#[test]
fn an_answer_that_lost_something_is_not_used() {
    let story = story();
    let asked = ask_for_short(&story, &[]).unwrap();
    let good = answer("Marta");
    assert!(read(&story, &asked, &good).is_some());
    let led = format!("<think>Hm, 5.</think>Here is the shorter text:\n\n{good}");
    let short = read(&story, &asked, &led).unwrap();
    assert_eq!(short.short().unwrap().text.expose(), good.trim());
    for bad in [
        String::new(),
        "In 1743 Marta met Osric at Dorrow.".into(),
        long("Marta"),
        good.replace("1743", "long ago"),
        good.replace("fifteen", "young"),
        good.replace("Osric", "a man"),
        good.replace("Dorrow", "a place"),
        format!("{good} {{{{user}}}} knows."),
    ] {
        assert!(read(&story, &asked, &bad).is_none(), "{bad}");
    }
    let mut asks = story.clone();
    asks.roleplay.tidying = Tidying::AskFirst;
    assert_eq!(read(&asks, &asked, &good).unwrap().state, OwnState::Waits);

    // In German every noun has a capital letter. Names and numbers still count.
    let mut german = story.clone();
    german.books.clear();
    let padding = "Sie geht am Fluss entlang und schaut auf das Wasser unter der Brücke. ";
    german.characters[1].sections[0].text = format!("{}Seit 1743.", padding.repeat(60)).into();
    let asked = ask_for_short(&german, &[]).unwrap();
    let kurz = "Geht am Fluss entlang. ".repeat(50);
    assert!(read(&german, &asked, &format!("{kurz} Seit 1743.")).is_some());
    assert!(read(&german, &asked, &kurz).is_none());
}

#[test]
fn others_read_the_short_form_and_the_character_reads_everything() {
    let mut story = story();
    let asked = ask_for_short(&story, &[]).unwrap();
    let own = vec![read(&story, &asked, &answer("Marta")).unwrap()];
    let here = pieces_here(&WithOwn {
        roleplay: story.roleplay.clone(),
        branch: Vec::new(),
        characters: story.characters.clone(),
        books: story.books.clone(),
        own,
        giving: false,
    });
    assert_eq!(here.short.len(), 1);
    // The person sees their own text.
    assert!(here.characters.contains(&story.characters[1]));
    story.short = here.short;
    let told = |voice| {
        format!(
            "{:?}",
            in_short(&story, voice).characters[1].sections[0]
                .text
                .expose()
        )
    };
    let whole = format!("{:?}", format!("{} Hm.", long("Marta")));
    assert_ne!(told(Audience::Character(id(OSRIC))), whole);
    assert_eq!(told(Audience::Character(id(MARTA))), whole);
    assert_eq!(told(Audience::Narrator), whole);
    let scene = scene_for(&story, Audience::Character(id(OSRIC))).unwrap();
    let marta = scene.cast.iter().find(|one| one.id == id(MARTA)).unwrap();
    let about = [marta.brief.as_deref(), marta.more.as_deref()].map(Option::unwrap_or_default);
    assert!(
        about.concat().contains("In 1743 Marta met Osric"),
        "{about:?}"
    );
}
