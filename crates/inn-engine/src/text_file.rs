//! A story as a text that anybody can open, for its owner to keep.
//!
//! Only what stands in the story as one reads it goes in. The AI's thinking, the
//! Ledger, memory, secrets, instructions and services never do.

use std::collections::HashMap;

use inn_protocol::{SavedMessage, SavedRoleplay, Speaker, Stamps};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::stamps_held;

/// What goes into the file beside the story itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct TextChoice {
    /// With the marks of Markdown. Without, the text is plain.
    pub markdown: bool,
    pub out_of_character: bool,
    /// Also what is hidden from the AI.
    pub hidden: bool,
}

/// `branch` is what stands on screen, oldest first. Of the messages in `covered`
/// the file only says that something is there.
pub fn story_as_text(
    roleplay: &SavedRoleplay,
    branch: &[SavedMessage],
    covered: &[Uuid],
    choice: TextChoice,
) -> String {
    let TextChoice { markdown, .. } = choice;
    let mut messages = String::new();
    let mut people: Vec<String> = Vec::new();
    let mut was_covered = false;
    // Once the group was in several places, going back to one of them says so too.
    let held: HashMap<_, _> = stamps_held(roleplay, branch).into_iter().collect();
    let mut written = String::new();
    for message in branch.iter().filter(|message| goes_in(message, choice)) {
        if covered.contains(&message.id) {
            if !was_covered {
                messages.push_str("\n\n(A part that is covered for you.)");
            }
            was_covered = true;
            continue;
        }
        was_covered = false;

        let stamp = match held.is_empty() {
            true => message.stamp.as_ref().map(|stamp| &stamp.stamp),
            // What is said about the story is said at no place in it.
            false if message.out_of_character.is_some() => None,
            false => held.get(&message.id),
        };
        if let Some(stamp) = stamp.filter(|_| roleplay.stamps == Stamps::Shown) {
            let parts = [&stamp.time, &stamp.place].map(|part| one_line(part.expose(), markdown));
            let line = parts.into_iter().filter(|part| !part.is_empty());
            let line = line.collect::<Vec<_>>().join(", ");
            if !line.is_empty() && (held.is_empty() || line != written) {
                messages.push_str("\n\n");
                messages.push_str(&if markdown {
                    format!("*{line}*")
                } else {
                    format!("[{line}]")
                });
                written = line;
            }
        }

        let name = one_line(message.name.expose(), markdown);
        let name = match message.from {
            Speaker::Narrator => "Narrator".to_owned(),
            Speaker::Outside => "The AI".to_owned(),
            _ if name.is_empty() => "Somebody".to_owned(),
            Speaker::Persona(_) | Speaker::Character(_) => {
                if !people.contains(&name) {
                    people.push(name.clone());
                }
                name
            }
        };
        let notes = [
            (message.out_of_character.is_some(), "out of character"),
            (message.hidden, "hidden from the AI"),
        ];
        let notes = notes.iter().filter(|(applies, _)| *applies);
        let notes: Vec<_> = notes.map(|(_, note)| *note).collect();
        let notes = match notes.is_empty() {
            true => String::new(),
            false => format!(" ({})", notes.join(", ")),
        };
        let text = message.text.expose().trim();
        messages.push_str(&if markdown {
            format!("\n\n**{name}**{notes}\n\n{}", marked_down(text))
        } else {
            format!("\n\n{name}{notes}:\n{}", text.replace("\r\n", "\n"))
        });
    }

    let title = one_line(roleplay.name.expose(), markdown);
    let mut file = if markdown {
        format!("# {title}")
    } else {
        title
    };
    if !people.is_empty() {
        file.push_str(&format!("\n\nWith {}", people.join(", ")));
    }
    file.push_str(&messages);
    file.push('\n');
    file
}

fn goes_in(message: &SavedMessage, choice: TextChoice) -> bool {
    // The voice outside the story never writes any of it, whatever a record says.
    let outside = message.out_of_character.is_some() || message.from == Speaker::Outside;
    // One that was deleted leaves an empty message in its place.
    !message.text.expose().trim().is_empty()
        && (choice.hidden || !message.hidden)
        && (choice.out_of_character || !outside)
}

fn one_line(text: &str, markdown: bool) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match markdown {
        true => escaped(&line, |c| r"\`*_[]<>#!&".contains(c)),
        false => line,
    }
}

/// Keeps the line breaks and what is *said like this*. Nothing in it becomes a tag
/// or a picture, because a program that opens the file would load that from
/// somewhere else.
fn marked_down(text: &str) -> String {
    let lines = text.lines().map(|line| {
        // Four spaces in front would make it code, in which nothing is escaped.
        let line = escaped(line.trim(), |c| r"\`<[&~".contains(c));
        match line.chars().next() {
            Some('#' | '>' | '=' | '-' | '+' | '|') => format!("\\{line}"),
            _ => line,
        }
    });
    let mut whole = String::new();
    for line in lines {
        // Two spaces at the end of a line keep the break.
        if !whole.is_empty() {
            whole.push_str(match line.is_empty() || whole.ends_with('\n') {
                true => "\n",
                false => "  \n",
            });
        }
        whole.push_str(&line);
    }
    whole
}

fn escaped(text: &str, is_mark: impl Fn(char) -> bool) -> String {
    let mut plain = String::with_capacity(text.len());
    for c in text.chars() {
        if is_mark(c) {
            plain.push('\\');
        }
        plain.push(c);
    }
    plain
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn id(number: u128) -> Uuid {
        Uuid::from_u128(number)
    }

    const ALL: TextChoice = TextChoice {
        markdown: false,
        out_of_character: true,
        hidden: true,
    };

    fn roleplay(more: Value) -> SavedRoleplay {
        let mut roleplay = json!({
            "id": id(1), "name": "The lantern inn", "seed": 1, "playing": id(2),
            "personas": [{ "id": id(2), "kind": "persona" }],
        });
        add(&mut roleplay, more);
        serde_json::from_value(roleplay).unwrap()
    }

    fn message(number: u128, from: Value, name: &str, text: &str, more: Value) -> SavedMessage {
        let mut message = json!({
            "id": id(number), "after": null, "written": number as u64, "from": from,
            "name": name, "text": text, "hidden": false, "present": "unknown",
            "out_of_character": null,
        });
        add(&mut message, more);
        serde_json::from_value(message).unwrap()
    }

    fn add(to: &mut Value, more: Value) {
        for (name, value) in more.as_object().unwrap() {
            to[name] = value.clone();
        }
    }

    fn branch() -> Vec<SavedMessage> {
        let stamp = json!({ "stamp": { "stamp": { "time": "Evening", "place": "Kitchen" } } });
        let aside = json!({ "out_of_character": { "reader": "everyone" } });
        vec![
            message(10, json!("narrator"), "", "Rain on the roof.", stamp),
            message(
                11,
                json!({ "character": id(3) }),
                "Ilse",
                "*looks up*\n\"You are late.\"",
                json!({}),
            ),
            message(
                12,
                json!({ "persona": id(2) }),
                "Sam",
                "A slower scene, please.",
                aside.clone(),
            ),
            message(13, json!("outside"), "", "Gladly.", aside),
            message(
                14,
                json!({ "persona": id(2) }),
                "Sam",
                "Forget this.",
                json!({ "hidden": true }),
            ),
            message(
                15,
                json!({ "persona": id(2) }),
                "",
                "",
                json!({ "hidden": true }),
            ),
            message(
                16,
                json!({ "persona": id(2) }),
                "Sam",
                "\"The road was wet.\"",
                json!({}),
            ),
        ]
    }

    #[test]
    fn the_story_alone_unless_more_is_asked_for() {
        let text = story_as_text(&roleplay(json!({})), &branch(), &[], TextChoice::default());
        assert_eq!(
            text,
            "The lantern inn\n\nWith Ilse, Sam\n\n[Evening, Kitchen]\n\nNarrator:\nRain on the \
             roof.\n\nIlse:\n*looks up*\n\"You are late.\"\n\nSam:\n\"The road was wet.\"\n"
        );
        let all = story_as_text(&roleplay(json!({})), &branch(), &[], ALL);
        assert!(all.contains("\n\nSam (out of character):\nA slower scene, please.\n"));
        assert!(all.contains("\n\nThe AI (out of character):\nGladly.\n"));
        assert!(all.contains("\n\nSam (hidden from the AI):\nForget this.\n"));
        // The deleted one is not even an empty place.
        assert_eq!(all.matches("Sam").count(), 4);
    }

    #[test]
    fn a_stamp_that_the_story_does_not_show_stays_out() {
        for stamps in ["background", "off"] {
            let roleplay = roleplay(json!({ "stamps": stamps }));
            assert!(!story_as_text(&roleplay, &branch(), &[], ALL).contains("Kitchen"));
        }
    }

    #[test]
    fn what_is_covered_stays_covered() {
        let covered = [id(10), id(11)];
        let text = story_as_text(&roleplay(json!({})), &branch(), &covered, ALL);
        for word in ["Rain", "Kitchen", "Ilse", "late"] {
            assert!(!text.contains(word), "{word}");
        }
        assert_eq!(text.matches("covered for you").count(), 1);
    }

    /// Sam goes to the pass, and Lena stays at the inn.
    fn in_two_places() -> (SavedRoleplay, Vec<SavedMessage>) {
        let (sam, lena, marta, osric) = (id(2), id(4), id(3), id(5));
        let story = roleplay(json!({
            "may_split": true,
            "personas": [{ "id": sam, "kind": "persona" }, { "id": lena, "kind": "persona" }],
        }));
        let at = |place: &str| json!({ "stamp": { "time": "Evening", "place": place } });
        let said = |number, who: Uuid, name, text, present: &[Uuid], place: Option<&str>| {
            let from = match who == sam || who == lena {
                true => json!({ "persona": who }),
                false => json!({ "character": who }),
            };
            let more = json!({ "present": { "known": present }, "stamp": place.map(at) });
            message(number, from, name, text, more)
        };
        let branch = vec![
            said(
                10,
                marta,
                "Marta",
                "Soup?",
                &[sam, lena, marta, osric],
                Some("The inn"),
            ),
            said(11, sam, "Sam", "I go up.", &[sam, osric], Some("The pass")),
            said(12, osric, "Osric", "Cold here.", &[sam, osric], None),
            said(
                13,
                lena,
                "Lena",
                "Where is he?",
                &[lena, marta],
                Some("The inn"),
            ),
            said(14, marta, "Marta", "Gone up.", &[lena, marta], None),
            said(15, sam, "Sam", "Look, the beacon.", &[sam, osric], None),
            said(16, osric, "Osric", "I see it.", &[sam, osric], None),
            said(17, lena, "Lena", "More soup.", &[lena, marta], None),
        ];
        (story, branch)
    }

    #[test]
    fn after_a_split_each_part_says_where_it_was() {
        let (story, branch) = in_two_places();
        let text = story_as_text(&story, &branch, &[], ALL);
        let (inn, pass) = ("[Evening, The inn]", "[Evening, The pass]");
        let told = [
            inn,
            "Soup?",
            pass,
            "I go up.",
            "Cold here.",
            inn,
            "Where is he?",
            "Gone up.",
            pass,
            "Look, the beacon.",
            "I see it.",
            inn,
            "More soup.",
        ];
        let mut rest = text.as_str();
        for one in told {
            let (_, after) = rest
                .split_once(one)
                .unwrap_or_else(|| panic!("{one}: {text}"));
            rest = after;
        }
        assert_eq!(text.matches('[').count(), 5);

        // What is said about the story does not stand at any place in it.
        let mut aside = branch.clone();
        aside[5].out_of_character =
            serde_json::from_value(json!({ "reader": "everyone", "standing": false })).unwrap();
        let text = story_as_text(&story, &aside, &[], ALL);
        assert!(text.contains("Gone up.\n\nSam (out"), "{text}");

        // What is covered names no place, and what follows it does.
        let covered = [id(11), id(12), id(15), id(16)];
        let text = story_as_text(&story, &branch, &covered, ALL);
        assert!(!text.contains("The pass"), "{text}");
        assert_eq!(text.matches(inn).count(), 1);

        let mut story = story;
        for stamps in [Stamps::Background, Stamps::Off] {
            story.stamps = stamps;
            assert!(!story_as_text(&story, &branch, &[], ALL).contains('['));
        }
    }

    /// Each stamp stands where it is, also one that says the same again, whether the
    /// group may split up or not.
    #[test]
    fn a_story_that_never_split_comes_out_as_it_always_did() {
        let (story, mut branch) = in_two_places();
        let all = branch[0].present.clone();
        for message in &mut branch {
            message.present = all.clone();
        }
        let expected = "The lantern inn\n\nWith Marta, Sam, Osric, Lena\n\n[Evening, The inn]\n\n\
                        Marta:\nSoup?\n\n[Evening, The pass]\n\nSam:\nI go up.\n\nOsric:\nCold \
                        here.\n\n[Evening, The inn]\n\nLena:\nWhere is he?\n\nMarta:\nGone \
                        up.\n\nSam:\nLook, the beacon.\n\nOsric:\nI see it.\n\nLena:\nMore \
                        soup.\n";
        assert_eq!(story_as_text(&story, &branch, &[], ALL), expected);
        branch[4].stamp = branch[3].stamp.clone();
        let twice = expected.replace("Marta:\nGone", "[Evening, The inn]\n\nMarta:\nGone");
        assert_eq!(story_as_text(&story, &branch, &[], ALL), twice);
        let still = SavedRoleplay {
            may_split: false,
            ..story
        };
        assert_eq!(story_as_text(&still, &branch, &[], ALL), twice);
    }

    #[test]
    fn markdown_loads_nothing_and_hides_nothing() {
        let from = json!({ "character": id(3) });
        let text = "<img src=x>\n![a](https://example.com/a.png)\n    <b>\n# Not a heading\n\\<i>";
        let odd = message(10, from, "Il*se\n# <b>", text, json!({}));
        let choice = TextChoice {
            markdown: true,
            ..ALL
        };
        let text = story_as_text(&roleplay(json!({})), &[odd], &[], choice);
        assert_eq!(
            text,
            "# The lantern inn\n\nWith Il\\*se \\# \\<b\\>\n\n**Il\\*se \\# \\<b\\>**\n\n\
             \\<img src=x>  \n!\\[a](https://example.com/a.png)  \n\\<b>  \n\\# Not a heading  \n\
             \\\\\\<i>\n"
        );
    }

    /// Every text but those of the story itself gets a mark.
    #[test]
    fn nothing_private_is_ever_in_the_file() {
        const MARK: &str = "MARKED";
        let model = json!({ "service": { "own": id(20) }, "model": MARK });
        let voice = json!({ "model": model });
        let section = json!({ "id": id(21), "title": MARK, "text": MARK, "reader": "narrator" });
        let opening = json!({ "id": id(22), "title": MARK, "text": MARK });
        let roleplay = roleplay(json!({
            "summary": MARK,
            "sections": [section],
            "openings": [opening],
            "groups": [{ "id": id(23), "name": MARK, "voice": voice }],
            "cast": [{ "piece": id(3), "voice": voice }],
            "narrator_voice": voice, "outside_voice": voice, "voice": voice,
            "background_model": model,
            "readers": [{ "own": id(20) }],
            "director": { "model": model },
            "nudges": [MARK],
            "instructions": MARK,
            "closing": MARK,
            "note": { "text": MARK, "below": 4 },
        }));
        let change = json!({
            "whose": id(3), "line": "feeling", "now": MARK, "secret": true,
        });
        let marked = json!({
            "ledger": { "read": 0, "changes": [change] },
            "model": model,
            "picture": { "picture": id(24), "description": MARK },
        });
        let mut branch = branch();
        for message in &mut branch {
            let mut value = serde_json::to_value(&*message).unwrap();
            add(&mut value, marked.clone());
            *message = serde_json::from_value(value).unwrap();
        }
        let stored = serde_json::to_string(&(&roleplay, &branch)).unwrap();
        assert!(stored.matches(MARK).count() > 30);
        for markdown in [false, true] {
            let choice = TextChoice { markdown, ..ALL };
            let text = story_as_text(&roleplay, &branch, &[], choice);
            assert!(text.contains("Rain on the roof."));
            assert!(!text.contains(MARK), "{text}");
        }
    }
}
