//! Reading and joining come to an end, whatever was hidden or changed before.

use super::*;

fn say(n: usize, aside: bool) -> Message {
    let mut one = message(&format!("m{n}"), "mara", &["user", "mara"]);
    one.text += &" Rain falls on the roof.".repeat(10);
    one.out_of_character = aside;
    one
}

/// Reads all that is due, and gives how many requests that took. None if it does not end.
fn drain(keeper: &mut Keeper, tag: &str, every: usize, left_out: usize) -> Option<usize> {
    let settings = Settings {
        every,
        leave: 0,
        ..Settings::default()
    };
    let mut sent = 0;
    for n in 0..60 {
        let Some(due) = keeper.due(&settings, left_out) else {
            return Some(sent);
        };
        let run = format!("{tag}-{n}");
        let asked = keeper.ask(run.clone(), due, &cast(), 12_000, 0).unwrap();
        sent += usize::from(asked.request.send);
        let mut id = 0;
        let ids = || {
            id += 1;
            format!("{run}-{id}")
        };
        let said = r#"{"scenes":[{"text":"They talked."}],"memories":[]}"#;
        keeper
            .answer(
                &run,
                if asked.request.send { said } else { "" },
                &cast(),
                ids,
            )
            .unwrap();
    }
    None
}

#[test]
fn hidden_parts_of_a_story_are_read_once() {
    let mut chat: Vec<Message> = (0..90).map(|n| say(n, false)).collect();
    let mut keeper = Keeper::default();
    keeper.set_chat(0, chat.clone(), vec!["user".into()]);
    assert_eq!(drain(&mut keeper, "a", 30, 0), Some(3));
    // The middle first, and then the beginning.
    for (tag, part) in [("b", 30..60), ("c", 0..30)] {
        for one in &mut chat[part] {
            one.at.hidden = true;
        }
        keeper.set_chat(0, chat.clone(), vec!["user".into()]);
        assert_eq!(drain(&mut keeper, tag, 30, 0), Some(0));
    }
    // One of the hidden ones is deleted, and the last part is edited.
    chat[5].at.revision += 1;
    chat[5].text.clear();
    chat[80].at.revision += 1;
    keeper.set_chat(0, chat.clone(), vec!["user".into()]);
    assert!(drain(&mut keeper, "d", 30, 0).is_some());
}

#[test]
fn reading_ends_whatever_is_hidden_or_changed() {
    for seed in 600..1000u64 {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut roll = |n: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % n as u64) as usize
        };
        let mut chat: Vec<Message> = Vec::new();
        let mut keeper = Keeper::default();
        let every = [3, 5, 10][roll(3)];
        let personas: Vec<String> = if roll(4) == 0 {
            vec![]
        } else {
            vec!["user".into()]
        };
        for step in 0..10 {
            for _ in 0..roll(8) {
                let n = chat.len();
                chat.push(say(n, roll(5) == 0));
            }
            if !chat.is_empty() {
                let from = roll(chat.len());
                let to = (from + 1 + roll(6)).min(chat.len());
                match roll(5) {
                    0 => {
                        for one in &mut chat[from..to] {
                            one.at.hidden = true;
                        }
                    }
                    1 => {
                        for one in &mut chat[from..from + 1] {
                            one.at.hidden = true;
                            one.at.revision += 1;
                            one.text.clear();
                        }
                    }
                    2 => {
                        for one in &mut chat[from..to] {
                            if !one.text.is_empty() {
                                one.at.hidden = false;
                            }
                        }
                    }
                    _ => (),
                }
            }
            keeper.set_chat(0, chat.clone(), personas.clone());
            let left_out = if roll(3) == 0 {
                roll(chat.len() + 1)
            } else {
                0
            };
            let read = drain(&mut keeper, &format!("s{step}"), every, left_out);
            assert!(read.is_some(), "story {seed}");
        }
    }
}

#[test]
fn summaries_that_are_condensed_already_are_condensed_once() {
    let mut keeper = Keeper::default();
    let mut chat: Vec<Message> = Vec::new();
    let stage = ["mara".to_owned()];
    // Long enough for a character's own summary of summaries of the whole story.
    for scene in 0..140 {
        chat.extend((0..5).map(|n| say(scene * 5 + n, false)));
        keeper.set_chat(0, chat.clone(), vec!["user".into()]);
        assert!(drain(&mut keeper, &format!("r{scene}"), 5, 0).is_some());
        for round in 0.. {
            assert!(round < 10, "scene {scene}");
            let run = format!("c{scene}-{round}");
            let asked = keeper.ask_to_condense(run.clone(), &stage, &[], 200, 8_000);
            if asked.is_none() {
                break;
            }
            let said = r#"{"scenes":[{"text":"They talked for long while it rained outside."}]}"#;
            let id = || format!("{run}-1");
            keeper.answer(&run, said, &cast(), id).unwrap();
        }
    }
}
