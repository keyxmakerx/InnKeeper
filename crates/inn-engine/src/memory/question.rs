//! Small questions that ride along with a round, so that they need no request of
//! their own. They come last, in the request and in the answer: an answer that is cut
//! off loses these first, and never the memories.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use super::book::Knowers;
use super::text::{one_line, words};
use crate::lenient::as_text;
use crate::private_debug;

/// Most questions in one request.
const MOST_ASKED: usize = 9;
const LONGEST_ANSWER: usize = 600;

const HEAD: &str = "\
# Questions
After the memories, add one last key to the same JSON object, with a short answer to \
each of these: \"answers\": {\"q1\": \"...\"}. They bring no memories of their own.
";

/// Something to ask along with the next round.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, rename = "MemoryQuestion", export_to = "../engine/types/")]
pub struct Question {
    /// Any id. The answer has it too.
    pub id: String,
    pub about: Subject,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "MemorySubject", export_to = "../engine/types/")]
pub enum Subject {
    /// Whether these two memories, by id, say the same thing. Asked only if the request
    /// lists both and the same people know them. A yes is an AI's word: what is not
    /// measured may only be suggested to the user.
    SameMemory(String, String),
    /// A question in full, with all that the AI needs for it. Asked only if everybody
    /// who is told the answer to this round is among `known_by`, because its words can
    /// turn up in a memory.
    Other { text: String, known_by: Knowers },
}

/// What the AI said to a [`Question`]. Untrusted, like everything in an answer.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, rename = "MemoryAnswer", export_to = "../engine/types/")]
pub struct Answered {
    /// The question's id.
    pub id: String,
    /// "yes" or "no" if it was about two memories. Not sure is no.
    pub text: String,
    /// Ids of the messages that it names as the reason.
    pub messages: Vec<String>,
}

private_debug!(Question, Subject, Answered);

/// The block for a request, and the questions in it, in the order of their numbers.
/// `room` is in tokens.
pub(super) fn block(
    questions: &[Question],
    listed: &[(String, Knowers)],
    present: &[String],
    room: usize,
    count: &dyn Fn(&str) -> usize,
) -> (String, Vec<Question>) {
    let mut left = room.saturating_sub(count(HEAD));
    let mut lines = String::new();
    let mut asked = Vec::new();
    for question in questions {
        if asked.len() == MOST_ASKED {
            break;
        }
        let number = |id: &str| listed.iter().position(|(listed, _)| listed == id);
        let text = match &question.about {
            Subject::SameMemory(one, other) => {
                let (Some(one), Some(other)) = (number(one), number(other)) else {
                    continue;
                };
                if one == other || !same_people(&listed[one].1, &listed[other].1) {
                    continue;
                }
                format!(
                    "Do m{} and m{} say the same thing, so that one is enough? \"yes\" or \"no\"",
                    one + 1,
                    other + 1
                )
            }
            Subject::Other { text, known_by } => {
                let is_open = *known_by != Knowers::Only(Vec::new())
                    && present.iter().all(|id| known_by.include(id));
                if !is_open {
                    continue;
                }
                one_line(text, usize::MAX)
            }
        };
        let line = format!("q{}: {text}\n", asked.len() + 1);
        let cost = count(&line);
        if cost > left {
            continue;
        }
        left -= cost;
        lines += &line;
        asked.push(question.clone());
    }
    if asked.is_empty() {
        return (String::new(), asked);
    }
    (format!("{HEAD}{lines}\n"), asked)
}

fn same_people(one: &Knowers, other: &Knowers) -> bool {
    match (one, other) {
        (Knowers::Only(one), Knowers::Only(other)) => {
            one.iter().all(|id| other.contains(id)) && other.iter().all(|id| one.contains(id))
        }
        (one, other) => one == other,
    }
}

/// Reads the last key of an answer. `cited` gives the ids of the messages that a value
/// names.
pub(super) fn read(
    asked: &[Question],
    answers: &Value,
    cited: impl Fn(&Value) -> Vec<String>,
) -> Vec<Answered> {
    let answer_to = |number: usize| match answers {
        Value::Object(all) => {
            let is_it = |key: &str| {
                let digits = key.trim_matches(|c: char| !c.is_ascii_digit());
                digits.parse() == Ok(number)
            };
            all.iter().find(|(key, _)| is_it(key)).map(|(_, one)| one)
        }
        Value::Array(all) => all.get(number - 1),
        _ => None,
    };
    let read = |(at, question): (usize, &Question)| {
        let value = answer_to(at + 1)?;
        let (text, messages) = match value {
            Value::Object(parts) => {
                let text = ["text", "answer"].iter().find_map(|key| parts.get(*key))?;
                (text, parts.get("messages").map(&cited).unwrap_or_default())
            }
            other => (other, Vec::new()),
        };
        let text = match text {
            Value::Bool(true) => "yes".to_owned(),
            Value::Bool(false) => "no".to_owned(),
            other => one_line(&as_text(other)?, LONGEST_ANSWER),
        };
        let text = match &question.about {
            Subject::SameMemory(..) if words(&text).split(' ').next() == Some("yes") => "yes",
            Subject::SameMemory(..) => "no",
            Subject::Other { .. } => text.as_str(),
        };
        (!words(text).is_empty()).then(|| Answered {
            id: question.id.clone(),
            text: text.to_owned(),
            messages,
        })
    };
    asked.iter().enumerate().filter_map(read).collect()
}
