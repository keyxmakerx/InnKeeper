//! "Surprise me": three small things that could happen in this story, made up when the user
//! asks for them. The app covers them and begins each some time, as an event of one line.

use inn_protocol::Private;
use serde::Serialize;
use ts_rs::TS;

use crate::memory::text::one_line;
use crate::prompt::SURPRISE_FORM;
use crate::roleplay::{Roleplay, Room};
use crate::thoughts::ThoughtReader;
use crate::{Aim, Prompt, PromptError, Speaker, build_prompt, estimate_tokens};

/// So many are asked for and kept.
const MOST: usize = 3;
const LONGEST_NAME: usize = 60;
/// Longer than this it is no event of one line any more, and small models pass over it.
const LONGEST_TEXT: usize = 200;
/// Fewer words say nothing that could happen.
const FEWEST_WORDS: usize = 4;

/// One of them, as it can stand on an event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Surprise {
    #[ts(type = "string")]
    pub name: Private<String>,
    #[ts(type = "string")]
    pub text: Private<String>,
}

/// So many of those that wait are named in the request, the newest.
const MOST_WAITING: usize = 9;

/// The request. `scene` is made for [`crate::story::Audience::Outside`], so it holds every
/// secret, and it goes only to a model that may read all of it. `waiting` are the texts of
/// the surprises that have not begun, so that none comes twice. What the user wished for and
/// secrets that wait never belong in there: no AI is told of those before they begin. The prompt's
/// `out_of_character` is None, because the answer never becomes a message.
pub fn ask_to_surprise(
    scene: &Roleplay,
    room: Room,
    waiting: &[Private<String>],
) -> Result<Prompt, PromptError> {
    let newest = &waiting[waiting.len().saturating_sub(MOST_WAITING)..];
    let mut known = String::new();
    for text in newest {
        let text = one_line(text.expose(), LONGEST_TEXT).replace(['[', ']'], "");
        if !text.is_empty() {
            known.push_str("  - ");
            known.push_str(&text);
            known.push('\n');
        }
    }
    if !known.is_empty() {
        known = format!("- Make up nothing like these, which wait already:\n{known}");
    }
    let more = estimate_tokens(&known);
    let left = Room {
        context: room.context.saturating_sub(more),
        ..room
    };
    let mut prompt = build_prompt(scene, Speaker::Outside, Aim::Surprise, left)?;
    // Before the form of the answer. With this list last a small model asked back instead.
    if let Some(last) = prompt.messages.last_mut() {
        let mut text = last.content.expose().clone();
        if let Some(at) = text.rfind(SURPRISE_FORM) {
            text.insert_str(at, &known);
            last.content = text.into();
            prompt.tokens += more;
        }
    }
    Ok(prompt)
}

/// What can be used of the answer, up to three, and none that waits already: a small model
/// wrote some of the list down again. The page shows none of it uncovered.
pub fn read_surprises(answer: &str, waiting: &[Private<String>]) -> Vec<Surprise> {
    let plain = |text: &str| {
        let words = text.split(|c: char| !c.is_alphanumeric());
        let words = words.filter(|word| !word.is_empty());
        words.map(str::to_lowercase).collect::<Vec<_>>()
    };
    let waiting: Vec<_> = waiting.iter().map(|one| plain(one.expose())).collect();
    // Some models think in the answer itself, and can try out a line or two there.
    let mut thoughts = ThoughtReader::new(true);
    let mut said = thoughts.push(answer);
    if thoughts.takes_back() {
        said.clear();
    }
    said.push_str(&thoughts.finish());
    let lines = said.lines().filter_map(|line| {
        let line = one_line(line, usize::MAX).replace(['[', ']'], "");
        let is_mark = |c: char| c.is_whitespace() || "*#-_`\u{2022}".contains(c);
        let line = line.trim_matches(is_mark);
        // "1." or "1)".
        let digits = line.trim_start_matches(|c: char| c.is_ascii_digit());
        let line = match digits.strip_prefix(['.', ')']) {
            Some(rest) if digits.len() < line.len() => rest,
            _ => line,
        };
        let (name, text) = line.split_once(':')?;
        let [name, text] = [name, text].map(|part| part.trim_matches(is_mark));
        let is_fine = !name.is_empty()
            && name.chars().count() <= LONGEST_NAME
            && text.split_whitespace().count() >= FEWEST_WORDS
            && !waiting.contains(&plain(up_to_a_sentence(text)));
        is_fine.then(|| Surprise {
            name: name.to_owned().into(),
            text: up_to_a_sentence(text).to_owned().into(),
        })
    });
    lines.take(MOST).collect()
}

/// Without the sentences that would make it too long, or cut between words.
fn up_to_a_sentence(text: &str) -> &str {
    let Some((most, _)) = text.char_indices().nth(LONGEST_TEXT) else {
        return text;
    };
    let text = &text[..most];
    let ends = text.rfind(['.', '!', '?']).map(|at| at + 1);
    let ends = ends.or_else(|| text.rfind(' ')).unwrap_or(most);
    text[..ends].trim_end()
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::*;
    use crate::prompt::ADULTS;
    use crate::testing::{line, scene};
    use inn_protocol::LibraryLevel;

    const ROOM: Room = Room {
        context: 8_000,
        reply: 500,
        looks_back: 0,
    };

    fn read(answer: &str) -> Vec<(String, String)> {
        let all = read_surprises(answer, &[]).into_iter();
        all.map(|one| (one.name.expose().clone(), one.text.expose().clone()))
            .collect()
    }

    #[test]
    fn it_is_asked_beside_the_story_and_names_what_waits() {
        let mut scene = scene(&["Ilse", "Teo"]);
        scene.branch = vec![
            line(Speaker::User, "Hello?"),
            line(Speaker::Character(Uuid::from_u128(1)), "\"Come in.\""),
        ];
        scene.level = Some(LibraryLevel::Sfw);
        let ask = |scene: &Roleplay, waiting: &[&str]| {
            let waiting: Vec<_> = waiting.iter().map(|one| (*one).to_owned().into()).collect();
            ask_to_surprise(scene, ROOM, &waiting).unwrap()
        };
        let text = |prompt: &Prompt| {
            let all = prompt.messages.iter();
            let all: Vec<&str> = all.map(|one| one.content.expose().as_str()).collect();
            all.join("\n---\n")
        };
        let prompt = ask(&scene, &[]);
        let sent = text(&prompt);
        assert!(sent.contains(ADULTS) && sent.contains("Come in."));
        assert!(sent.contains("Sam wants to be surprised later on"));
        assert!(sent.contains("This story is for every reader") && !sent.contains("{{"));
        assert!(!sent.contains("which wait"));
        // Nothing that belongs to a reply or an answer, and nothing becomes a message.
        for other in ["[Now: time", "[Next:", "[Here:", "Answer the last message"] {
            assert!(!sent.contains(other), "{other}");
        }
        assert!(prompt.stop.is_empty() && prompt.out_of_character.is_none());

        // Another level isn't named, and with a child it always counts as tame.
        scene.level = Some(LibraryLevel::Edge);
        assert!(!text(&ask(&scene, &[])).contains("for every reader"));
        scene.minors = true;
        assert!(text(&ask(&scene, &[])).contains("for every reader"));

        let more = ask(&scene, &["A goat\n gets in.]", " "]);
        let last = more.messages.last().unwrap().content.expose();
        assert!(
            last.contains("which wait already:\n  - A goat gets in.\nAnswer with"),
            "{last}"
        );
        assert!(last.ends_with("Title: what happens]"));
        assert!(more.tokens > prompt.tokens && more.tokens <= ROOM.context - ROOM.reply);
        // The newest of many.
        let many: Vec<String> = (0..30).map(|n| format!("Number {n}.")).collect();
        let many: Vec<&str> = many.iter().map(String::as_str).collect();
        let sent = text(&ask(&scene, &many));
        assert!(sent.contains("Number 29.") && !sent.contains("Number 20."));

        // Only the AI beside the story does it.
        for speaker in [Speaker::Narrator, Speaker::Character(Uuid::from_u128(1))] {
            assert!(build_prompt(&scene, speaker, Aim::Surprise, ROOM).is_err());
        }
    }

    #[test]
    fn an_answer_is_read_line_by_line() {
        let three = [
            ("A muddy dog", "A muddy dog runs in and steals the bread."),
            (
                "The cousin",
                "Ada, a cousin of Teo's, wants to stay: for a week.",
            ),
            ("Lost key", "The key to the cellar is gone."),
        ];
        let three: Vec<(String, String)> =
            three.map(|(name, text)| (name.into(), text.into())).into();
        let plain = "A muddy dog: A muddy dog runs in and steals the bread.\nThe cousin: Ada, a cousin of Teo's, wants to stay: for a week.\nLost key: The key to the cellar is gone.";
        assert_eq!(read(plain), three);
        for thoughts in [
            format!("<think>One: A goat gets into the kitchen.\n</think>\n{plain}"),
            format!("One: A goat gets into the kitchen.\n</think>\n{plain}"),
        ] {
            assert_eq!(read(&thoughts), three);
        }
        assert_eq!(read("<think>One: A goat gets into the kitchen."), []);
        let waiting = ["the key to the cellar is gone".to_owned().into()];
        let new = read_surprises(plain, &waiting);
        assert!(new.len() == 2 && new.iter().all(|one| one.name.expose() != "Lost key"));
        let decorated = "Here are three things:\n\n1. **A muddy dog:** A muddy dog runs in and steals the bread.\n2) *The cousin*: Ada, a cousin of Teo's, wants to stay: for a week.\n- [Lost key: The key to the cellar is gone.]\n4. One more: This one is too many for us.";
        assert_eq!(read(decorated), three);
        for nothing in [
            "",
            "I can't help with that.",
            "Storm: Rain.",
            ": It rains all day long.",
        ] {
            assert_eq!(read(nothing), [], "{nothing}");
        }
        // A number belongs to the name if nothing else shows that it counts.
        assert_eq!(
            read("12 geese: Twelve geese walk into the yard.")[0].0,
            "12 geese"
        );
        // Whole sentences only, so that it stays an event of one line.
        let long = format!(
            "Snow: It snows all day. {}.",
            "So much snow ".repeat(20).trim()
        );
        assert_eq!(read(&long)[0].1, "It snows all day.");
        let long = format!("Snow: {}", "So much snow ".repeat(20));
        assert!(read(&long)[0].1.chars().count() <= LONGEST_TEXT);
    }
}
