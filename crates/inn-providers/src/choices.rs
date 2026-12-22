//! Holds a model to a few numbered answers, and reads what it picked.

use serde_json::{Map, Value, json};

const QUESTIONS: [&str; 16] = [
    "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p",
];

/// Whether this can be asked: up to 16 questions, with 2 to 64 answers each.
pub fn choices_fit(choices: &[u8]) -> bool {
    choices.len() <= QUESTIONS.len() && choices.iter().all(|count| (2..=64).contains(count))
}

/// The JSON Schema of the reply. Holds nothing but letters and numbers, since
/// Anthropic keeps schemas for up to a day.
pub(crate) fn schema(choices: &[u8]) -> Value {
    let questions = QUESTIONS.iter().zip(choices);
    let properties: Map<String, Value> = questions
        .map(|(name, count)| {
            let answers: Vec<String> = (1..=*count).map(|n| n.to_string()).collect();
            (
                (*name).to_owned(),
                json!({ "type": "string", "enum": answers }),
            )
        })
        .collect();
    json!({
        "type": "object",
        "required": properties.keys().collect::<Vec<_>>(),
        "properties": properties,
        "additionalProperties": false,
    })
}

/// What the model picked for each question, counted from 1. `None` where it
/// gave no valid answer, which even services that promise one can do.
///
/// Takes the JSON asked for, also inside a code block, and for a single question
/// a bare number. It never looks for numbers in a sentence, which would guess.
pub fn read_choices(choices: &[u8], reply: &str) -> Vec<Option<u8>> {
    let reply = reply.trim();
    let reply = reply
        .strip_prefix("```")
        .and_then(|rest| rest.strip_suffix("```"))
        .map_or(reply, |inside| {
            inside.strip_prefix("json").unwrap_or(inside).trim()
        });
    let answers = match serde_json::from_str(reply) {
        Ok(Value::Object(answers)) => answers,
        Ok(answer) if choices.len() == 1 => Map::from_iter([("a".to_owned(), answer)]),
        _ => Map::new(),
    };
    let questions = QUESTIONS.iter().zip(choices);
    questions
        .map(|(name, count)| {
            let picked = match answers.get(*name)? {
                Value::String(text) => text.trim().parse().ok(),
                Value::Number(number) => number.as_u64().and_then(|n| u8::try_from(n).ok()),
                _ => None,
            };
            picked.filter(|picked| (1..=*count).contains(picked))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_numbers_from_the_list_count() {
        for (reply, expected) in [
            (r#"{"a":"2","b":"5"}"#, [Some(2), Some(5)]),
            (" {\"b\": 1, \"a\": \" 3 \"}\n", [Some(3), Some(1)]),
            (
                "```json\n{\"a\":\"1\",\"b\":\"1\"}\n```",
                [Some(1), Some(1)],
            ),
            // One bad answer does not spoil the other.
            (r#"{"a":"4","b":"5"}"#, [None, Some(5)]),
            (r#"{"a":"0","b":2.5}"#, [None, None]),
            (r#"{"a":"Wren","b":"2"}"#, [None, Some(2)]),
            (r#"{"a":null}"#, [None, None]),
            ("2", [None, None]),
            ("I pick 2 and 1.", [None, None]),
            (r#"{"a":"2","b":"#, [None, None]),
            ("", [None, None]),
        ] {
            assert_eq!(read_choices(&[3, 5], reply), expected, "{reply}");
        }
        assert_eq!(read_choices(&[3], "2"), [Some(2)]);
        assert_eq!(read_choices(&[3], "\"3\""), [Some(3)]);
        assert_eq!(read_choices(&[3], "4"), [None]);
        assert_eq!(read_choices(&[3], "2 or 3"), [None]);
    }

    #[test]
    fn odd_lists_are_noticed() {
        assert!(choices_fit(&[]) && choices_fit(&[2, 64, 8, 3]) && choices_fit(&[2; 16]));
        assert!(!choices_fit(&[1]) && !choices_fit(&[65]) && !choices_fit(&[2; 17]));
    }
}
