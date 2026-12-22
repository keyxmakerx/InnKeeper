//! Reads the JSON in an AI's answer, however untidy.
//!
//! Copes with text around it, code fences, trailing or missing commas, line
//! breaks and unescaped quotes inside strings, and an answer that stops
//! halfway. An item that was cut off is dropped whole, never kept in part.

use serde_json::{Map, Number, Value};

const MAX_DEPTH: usize = 24;
/// Keeps a long run of stray brackets from taking forever.
const MOST_STARTS: usize = 2_000;

pub struct Found {
    pub value: Value,
    /// False when the end is missing or damaged.
    pub complete: bool,
    /// The key of an object in whose value it broke off.
    pub broke_in: Option<String>,
}

/// Every object or list in the text, in order.
pub fn find(text: &str) -> Vec<Found> {
    let mut found = Vec::new();
    let mut at = 0;
    for _ in 0..MOST_STARTS {
        let Some(offset) = text[at..].find(['{', '[']) else {
            break;
        };
        at += offset;
        let mut parser = Parser { text, at };
        match parser.value(0) {
            Some(result) => {
                at = parser.at;
                found.push(result);
            }
            None => at += 1,
        }
    }
    found
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
}

impl Parser<'_> {
    fn peek(&mut self) -> Option<char> {
        let rest = &self.text[self.at..];
        let trimmed = rest.trim_start();
        self.at += rest.len() - trimmed.len();
        trimmed.chars().next()
    }

    /// `None` means that no value starts here, or it could not be finished and
    /// nothing of it can be kept.
    fn value(&mut self, depth: usize) -> Option<Found> {
        if depth > MAX_DEPTH {
            return None;
        }
        match self.peek()? {
            '{' => self.object(depth),
            '[' => self.list(depth),
            '"' => self.string(false).map(|text| whole(Value::String(text))),
            _ => self.bare(),
        }
    }

    fn object(&mut self, depth: usize) -> Option<Found> {
        self.at += 1;
        let mut map = Map::new();
        loop {
            match self.peek() {
                Some('}') => {
                    self.at += 1;
                    return Some(whole(Value::Object(map)));
                }
                Some(',') => {
                    self.at += 1;
                    continue;
                }
                Some('"') => {}
                // Not an object at all, such as "{smiles}".
                _ if map.is_empty() => return None,
                _ => return Some(partial(Value::Object(map))),
            }
            let Some(key) = self.string(true).filter(|_| self.peek() == Some(':')) else {
                return Some(partial(Value::Object(map)));
            };
            self.at += 1;
            let Some(found) = self.value(depth + 1) else {
                return Some(Found {
                    broke_in: Some(key),
                    ..partial(Value::Object(map))
                });
            };
            map.insert(key.clone(), found.value);
            if !found.complete {
                return Some(Found {
                    broke_in: Some(key),
                    ..partial(Value::Object(map))
                });
            }
        }
    }

    fn list(&mut self, depth: usize) -> Option<Found> {
        self.at += 1;
        let mut items = Vec::new();
        loop {
            match self.peek() {
                Some(']') => {
                    self.at += 1;
                    return Some(whole(Value::Array(items)));
                }
                Some(',') => {
                    self.at += 1;
                    continue;
                }
                None => return Some(partial(Value::Array(items))),
                // The model forgot to close the list, and the object goes on.
                Some('"') if self.is_at_key() => return Some(whole(Value::Array(items))),
                _ => {}
            }
            match self.value(depth + 1) {
                Some(found) if found.complete => items.push(found.value),
                _ => return Some(partial(Value::Array(items))),
            }
        }
    }

    /// Whether the string that begins here is the key of an object.
    fn is_at_key(&self) -> bool {
        let rest = &self.text[self.at + 1..];
        let after = rest.split_once('"').map(|(_, after)| after.trim_start());
        after.is_some_and(|after| after.starts_with(':'))
    }

    /// A quote ends the string only if what follows fits. Otherwise the model
    /// forgot to escape it.
    fn string(&mut self, is_key: bool) -> Option<String> {
        let start = self.at + 1;
        let mut out = String::new();
        let mut chars = self.text[start..].char_indices();
        while let Some((offset, c)) = chars.next() {
            match c {
                '"' => {
                    let after = start + offset + 1;
                    let next = self.text[after..].trim_start().chars().next();
                    let ends = match next {
                        None => true,
                        Some(':') => is_key,
                        Some(',' | '}' | ']') => !is_key,
                        // A missing comma: the next key is on its own line.
                        Some('"') => !is_key && self.text[after..].starts_with(['\n', '\r']),
                        Some(_) => false,
                    };
                    if ends {
                        self.at = after;
                        return Some(out);
                    }
                    out.push('"');
                }
                '\\' => match chars.next()?.1 {
                    'n' | 'r' | 't' | 'b' | 'f' => out.push(' '),
                    'u' => {
                        let mut unit = || {
                            let digits: String = chars.by_ref().take(4).map(|(_, c)| c).collect();
                            u16::from_str_radix(&digits, 16).ok()
                        };
                        let first = unit()?;
                        let mut units = vec![first];
                        if (0xD800..0xDC00).contains(&first) && chars.as_str().starts_with("\\u") {
                            chars.next();
                            chars.next();
                            let digits: String = chars.by_ref().take(4).map(|(_, c)| c).collect();
                            units.push(u16::from_str_radix(&digits, 16).ok()?);
                        }
                        out.push_str(&String::from_utf16_lossy(&units));
                    }
                    other => out.push(other),
                },
                other => out.push(other),
            }
        }
        None
    }

    fn bare(&mut self) -> Option<Found> {
        let rest = &self.text[self.at..];
        let end =
            rest.find(|c: char| c.is_whitespace() || matches!(c, ',' | '}' | ']' | ':' | '"'))?;
        let word = rest[..end].to_ascii_lowercase();
        let value = match word.as_str() {
            "true" => Value::Bool(true),
            "false" => Value::Bool(false),
            "null" | "none" => Value::Null,
            number => Value::Number(number.parse::<Number>().ok()?),
        };
        self.at += end;
        Some(whole(value))
    }
}

fn whole(value: Value) -> Found {
    Found {
        value,
        complete: true,
        broke_in: None,
    }
}

fn partial(value: Value) -> Found {
    Found {
        value,
        complete: false,
        broke_in: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn one(text: &str) -> (Value, bool) {
        let mut found = find(text);
        assert_eq!(found.len(), 1, "{text}");
        let found = found.remove(0);
        (found.value, found.complete)
    }

    #[test]
    fn agrees_with_a_strict_reader_on_valid_json() {
        let text = r#"{"a":[1,-2.5,"x\"y\u00e9\ud83d\ude00"],"b":{"c":null,"d":true},"e":[]}"#;
        assert_eq!(one(text), (serde_json::from_str(text).unwrap(), true));
    }

    #[test]
    fn forgives_untidy_json() {
        let text = "Sure {smiles}!\n```json\n{\"a\": [1, 2,], \"b\": \"line\nbreak\"\n\"c\": \"He said \"go\" twice\",}\n```";
        assert_eq!(
            one(text),
            (
                json!({"a": [1, 2], "b": "line\nbreak", "c": "He said \"go\" twice"}),
                true
            )
        );
    }

    #[test]
    fn a_list_that_was_not_closed_ends_at_the_next_key() {
        let text = r#"{"scenes": [{"text": "a"}, "memories": [{"ref": "m1", "about": ["Ann", "Bo"]}], "x": 1}"#;
        let (value, complete) = one(text);
        assert!(complete);
        assert_eq!(value["scenes"], json!([{"text": "a"}]));
        assert_eq!(
            (&value["memories"][0]["ref"], &value["x"]),
            (&json!("m1"), &json!(1))
        );
        let words = r#"{"about": ["Ann", "Bo: a friend", "Cy"]}"#;
        assert_eq!(one(words).0, serde_json::from_str::<Value>(words).unwrap());
    }

    #[test]
    fn a_cut_answer_never_leaves_half_an_item() {
        let text = r#"{"list":[{"t":"one","who":["Ann","Bo"]},{"t":"two","who":["Ann"]}]}"#;
        let full: Value = serde_json::from_str(text).unwrap();
        let full = full["list"].as_array().unwrap();
        for cut in 1..text.len() {
            for found in find(&text[..cut]) {
                assert!(!found.complete, "cut at {cut}");
                if let Some(items) = found.value.get("list").and_then(Value::as_array) {
                    assert!(items.iter().zip(full).all(|(a, b)| a == b), "cut at {cut}");
                }
            }
        }
    }

    #[test]
    fn survives_nonsense() {
        for text in [
            "",
            "{",
            "[",
            "{]",
            "[}",
            "\\",
            "{\"",
            "{\"a\\",
            "{\"a\":\"\\u12",
        ] {
            find(text);
        }
        find(&"[".repeat(20_000));
        find(&"{\"a\":".repeat(5_000));
        find(&"{\"".repeat(100_000));
    }
}
