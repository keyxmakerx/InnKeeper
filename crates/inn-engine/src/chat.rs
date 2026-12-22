//! Reads chats saved by SillyTavern: one JSON object per line, with an optional
//! header first.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use crate::{DepthNote, ImportError, NoteRole, lenient, private_debug};

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ImportedChat {
    pub messages: Vec<ImportedMessage>,
    /// Every character who speaks in a message that is not hidden, in order of
    /// appearance, for the user to match to their own. The file does not say who
    /// was present, so that is unknown for each of its messages.
    pub characters: Vec<String>,
    /// The chat's own author's note.
    pub note: Option<DepthNote>,
    /// Lines that could not be read. The screen should say so if not 0.
    pub skipped_lines: usize,
}

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ImportedMessage {
    pub from: ImportedSpeaker,
    /// The name on the message. A group chat has several characters, which the
    /// user matches to their own.
    pub name: String,
    /// Every version of the message. Never empty.
    pub versions: Vec<String>,
    /// Which version is showing.
    pub active: usize,
    /// The AI's thinking for the version showing.
    pub reasoning: Option<String>,
    /// ISO 8601. Older files do not record the time zone.
    pub sent_at: Option<String>,
    /// Shown to the user but never sent to an AI.
    pub hidden: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum ImportedSpeaker {
    User,
    Character,
    Narrator,
}

private_debug!(ImportedChat, ImportedMessage);

impl ImportedChat {
    pub fn from_jsonl(file: &[u8]) -> Result<Self, ImportError> {
        let mut chat = Self {
            messages: Vec::new(),
            characters: Vec::new(),
            note: None,
            skipped_lines: 0,
        };
        let mut names = HashSet::new();
        for line in file.split(|byte| *byte == b'\n') {
            if line.trim_ascii().is_empty() {
                continue;
            }
            let Ok(line) = lenient::parse(line) else {
                chat.skipped_lines += 1;
                continue;
            };
            if let Some(message) = message(&line) {
                if message.from == ImportedSpeaker::Character
                    && !message.hidden
                    && names.insert(message.name.clone())
                {
                    chat.characters.push(message.name.clone());
                }
                chat.messages.push(message);
            } else if let Some(metadata) = line.get("chat_metadata") {
                chat.note = note(metadata);
            } else if line.get("user_name").is_none() {
                chat.skipped_lines += 1;
            }
        }
        if chat.messages.is_empty() {
            return Err(ImportError::NotAChat);
        }
        Ok(chat)
    }
}

fn message(line: &Value) -> Option<ImportedMessage> {
    let text = line.get("mes")?.as_str()?.to_owned();
    let flag = |name: &str| line.get(name).and_then(lenient::as_bool) == Some(true);
    let extra = |name: &str| line.get("extra").and_then(|extra| extra.get(name));
    let kind = extra("type").and_then(Value::as_str);

    let mut versions: Vec<String> = match line.get("swipes") {
        Some(Value::Array(swipes)) => swipes
            .iter()
            .map(|swipe| lenient::as_text(swipe).unwrap_or_default())
            .collect(),
        _ => Vec::new(),
    };
    let active = line
        .get("swipe_id")
        .and_then(lenient::as_number)
        .map_or(0, |id| id as usize);
    // An edit changes `mes` first, so it is the truth for the version showing.
    let active = match versions.get_mut(active) {
        Some(version) => {
            *version = text;
            active
        }
        None => {
            versions.push(text);
            versions.len() - 1
        }
    };

    Some(ImportedMessage {
        from: if flag("is_user") {
            ImportedSpeaker::User
        } else if kind == Some("narrator") {
            ImportedSpeaker::Narrator
        } else {
            ImportedSpeaker::Character
        },
        name: line
            .get("name")
            .and_then(lenient::as_text)
            .unwrap_or_default(),
        versions,
        active,
        reasoning: extra("reasoning")
            .and_then(lenient::as_text)
            .filter(|text| !text.is_empty()),
        sent_at: line.get("send_date").and_then(date),
        hidden: flag("is_system") || kind == Some("comment"),
    })
}

fn note(metadata: &Value) -> Option<DepthNote> {
    let text = lenient::as_text(metadata.get("note_prompt")?)?;
    if text.trim().is_empty() {
        return None;
    }
    let number = |name: &str| metadata.get(name).and_then(lenient::as_number);
    Some(DepthNote {
        text,
        depth: number("note_depth").unwrap_or(4.0) as usize,
        role: match number("note_role") {
            Some(1.0) => NoteRole::User,
            Some(2.0) => NoteRole::Assistant,
            _ => NoteRole::System,
        },
    })
}

/// SillyTavern has written dates five ways over the years.
fn date(value: &Value) -> Option<String> {
    if let Some(millis) = lenient::as_number(value) {
        return from_unix(millis);
    }
    let text = value.as_str()?;
    let numbers: Vec<u32> = text
        .split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .map(|part| part.parse().ok())
        .collect::<Option<_>>()?;

    let (year, month, day, hour, minute, second) = if text.contains('@') {
        // 2024-7-12@01h31m37s and 2024-6-5 @14h 56m 50s 682ms
        let [year, month, day, hour, minute, second, ..] = numbers[..] else {
            return None;
        };
        (year, month, day, hour, minute, second)
    } else if text.as_bytes().get(10) == Some(&b'T') {
        // Already ISO 8601
        return Some(text.to_owned());
    } else {
        // June 19, 2023 2:20pm
        const MONTHS: [&str; 12] = [
            "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
        ];
        let lower = text.to_lowercase();
        let month = MONTHS.iter().position(|month| lower.starts_with(month))? as u32 + 1;
        let [day, year, hour, minute] = numbers[..] else {
            return None;
        };
        let afternoon = if lower.ends_with("pm") { 12 } else { 0 };
        (year, month, day, hour % 12 + afternoon, minute, 0)
    };
    ((1..=12).contains(&month)
        && (1..=31).contains(&day)
        && hour < 24
        && minute < 60
        && second < 60)
        .then(|| format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}"))
}

fn from_unix(millis: f64) -> Option<String> {
    // Up to the year 9999.
    if !(0.0..253_402_300_800_000.0).contains(&millis) {
        return None;
    }
    let seconds = (millis / 1000.0) as i64;
    let (days, rest) = (seconds / 86_400, seconds % 86_400);
    // Days to a date, counting years from March so that leap days come last.
    let shifted = days + 719_468;
    let era = shifted / 146_097;
    let day_of_era = shifted % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    Some(format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rest / 3600,
        rest / 60 % 60,
        rest % 60
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHAT: &[u8] = include_bytes!("../tests/fixtures/chat.jsonl");

    #[test]
    fn reads_a_group_chat() {
        let chat = ImportedChat::from_jsonl(CHAT).unwrap();
        assert_eq!(chat.skipped_lines, 0);
        let note = chat.note.as_ref().unwrap();
        assert_eq!((note.depth, note.role), (3, NoteRole::User));

        assert_eq!(chat.characters, ["Ilse", "Teodor"]);
        let who: Vec<_> = chat
            .messages
            .iter()
            .map(|m| (m.from, m.name.as_str(), m.hidden))
            .collect();
        assert_eq!(
            who,
            [
                (ImportedSpeaker::Character, "Ilse", false),
                (ImportedSpeaker::User, "Sam", false),
                (ImportedSpeaker::Character, "Teodor", false),
                (ImportedSpeaker::Narrator, "System", false),
                (ImportedSpeaker::Character, "Note", true),
                (ImportedSpeaker::User, "Sam", true),
            ]
        );
    }

    #[test]
    fn keeps_every_version_and_the_edit() {
        let chat = ImportedChat::from_jsonl(CHAT).unwrap();
        let reply = &chat.messages[2];
        assert_eq!(reply.versions, ["\"Rolls?\"", "\"Rolls, anyone?\"", ""]);
        assert_eq!(reply.active, 1);
        assert_eq!(reply.reasoning.as_deref(), Some("He offers food."));
        assert_eq!(chat.messages[1].versions, ["Hello, both."]);
    }

    #[test]
    fn reads_every_date_format() {
        for (value, expected) in [
            (
                Value::from("2025-05-06T07:08:09.123Z"),
                "2025-05-06T07:08:09.123Z",
            ),
            (
                Value::from("2024-07-12@01h31m37s123ms"),
                "2024-07-12T01:31:37",
            ),
            (
                Value::from("2024-6-5 @14h 56m 50s 682ms"),
                "2024-06-05T14:56:50",
            ),
            (Value::from("June 19, 2023 2:20pm"), "2023-06-19T14:20:00"),
            (Value::from("June 9, 2023 12:05am"), "2023-06-09T00:05:00"),
            (Value::from(951_782_400_000_i64), "2000-02-29T00:00:00Z"),
            (Value::from("1767225599000"), "2025-12-31T23:59:59Z"),
        ] {
            assert_eq!(date(&value).as_deref(), Some(expected));
        }
        for bad in ["", "soon", "2024-99-12@01h31m37s", "é", "Mayhem"] {
            assert_eq!(date(&Value::from(bad)), None);
        }
        assert_eq!(date(&Value::from(-5)), None);
    }

    #[test]
    fn damaged_lines_are_counted_and_other_files_refused() {
        let chat = ImportedChat::from_jsonl(
            b"{\"name\":\"Sam\",\"is_user\":true,\"mes\":\"Hi\",\"swipe_id\":9}\r\n\n{oops\n[]\n",
        )
        .unwrap();
        assert_eq!((chat.messages.len(), chat.skipped_lines), (1, 2));
        assert_eq!(chat.messages[0].active, 0);
        for file in [&b""[..], b"hello", br#"{"user_name":"unused"}"#] {
            assert_eq!(
                ImportedChat::from_jsonl(file).unwrap_err(),
                ImportError::NotAChat
            );
        }
    }
}
