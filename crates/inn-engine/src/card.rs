//! Character cards. Whatever version comes in, the app holds the V3 shape.

use base64::Engine;
use base64::alphabet::STANDARD as ALPHABET;
use base64::engine::DecodePaddingMode;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig, STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use ts_rs::TS;

use crate::{ImportError, Lorebook, lenient, png, private_debug};

/// A character in the shape of a V3 card's `data`.
///
/// Holds only what is safe to share. App settings such as the character's
/// default model belong beside the card, so that an export cannot leak them. In
/// return, a model or service named in an imported card means nothing here.
#[derive(Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, export_to = "../engine/types/")]
pub struct Card {
    #[serde(deserialize_with = "lenient::text")]
    pub name: String,
    /// Used in place of the name inside prompts.
    #[serde(
        deserialize_with = "lenient::maybe_text",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub nickname: Option<String>,
    #[serde(deserialize_with = "lenient::text")]
    pub description: String,
    #[serde(deserialize_with = "lenient::text")]
    pub personality: String,
    #[serde(deserialize_with = "lenient::text")]
    pub scenario: String,
    #[serde(deserialize_with = "lenient::text")]
    pub first_mes: String,
    #[serde(deserialize_with = "lenient::passages")]
    pub alternate_greetings: Vec<String>,
    /// Extra greetings for roleplays with several characters.
    #[serde(deserialize_with = "lenient::passages")]
    pub group_only_greetings: Vec<String>,
    #[serde(deserialize_with = "lenient::text")]
    pub mes_example: String,
    #[serde(deserialize_with = "lenient::text")]
    pub system_prompt: String,
    #[serde(deserialize_with = "lenient::text")]
    pub post_history_instructions: String,
    /// For the reader. Never sent to an AI.
    #[serde(deserialize_with = "lenient::text")]
    pub creator_notes: String,
    #[serde(deserialize_with = "lenient::words")]
    pub tags: Vec<String>,
    #[serde(deserialize_with = "lenient::text")]
    pub creator: String,
    #[serde(deserialize_with = "lenient::text")]
    pub character_version: String,
    #[serde(
        deserialize_with = "maybe_book",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub character_book: Option<Lorebook>,
    #[serde(deserialize_with = "lenient::object")]
    #[ts(type = "Record<string, unknown>")]
    pub extensions: Map<String, Value>,
    /// `assets`, `source`, dates and any field this version does not know, kept
    /// for export.
    #[serde(flatten)]
    #[ts(skip)]
    pub other: Map<String, Value>,
}

fn maybe_book<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Lorebook>, D::Error> {
    let value = Value::deserialize(d)?;
    Ok(value
        .is_object()
        .then(|| serde_json::from_value(value).ok())
        .flatten())
}

/// A note SillyTavern cards can place a few messages above the newest one.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct DepthNote {
    pub text: String,
    /// Messages between the note and the end of the chat.
    pub depth: usize,
    pub role: NoteRole,
}

/// Who a note placed among the messages speaks as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum NoteRole {
    #[default]
    System,
    User,
    Assistant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum SourceFormat {
    V1,
    V2,
    V3,
    /// Made for a later version than this one knows. Some features may be
    /// missing, and the screen should say so.
    Newer,
}

#[derive(Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ImportedCard {
    pub card: Card,
    pub format: SourceFormat,
}

private_debug!(Card, DepthNote, ImportedCard);

impl Card {
    /// Reads a card from a PNG or JSON file, telling them apart by content.
    pub fn import(file: &[u8]) -> Result<ImportedCard, ImportError> {
        if file.first() == Some(&0x89) {
            Self::from_png(file)
        } else {
            Self::from_json(file)
        }
    }

    fn from_png(file: &[u8]) -> Result<ImportedCard, ImportError> {
        // Both chunks are usually present. V3 wins, unless it is damaged and
        // the older copy is not.
        let mut failure = ImportError::NoCardInPng;
        for keyword in ["ccv3", "chara"] {
            if let Some(text) = png::read_text(file, keyword)? {
                match decode(text).and_then(|json| Self::from_json(&json)) {
                    Ok(card) => return Ok(card),
                    Err(error) => failure = error,
                }
            }
        }
        Err(failure)
    }

    fn from_json(file: &[u8]) -> Result<ImportedCard, ImportError> {
        let mut file = lenient::parse(file)?;
        let (data, format) = if file.get("data").is_some_and(Value::is_object) {
            // Read before taking `data`: the version sits beside it.
            let format = version(&file);
            (file["data"].take(), format)
        } else {
            (v1_data(&file)?, SourceFormat::V1)
        };
        let known = |name: &str| data.get(name).is_some_and(Value::is_string);
        if !known("name") || !(known("description") || known("first_mes")) {
            return Err(ImportError::NotACard);
        }
        let card = serde_json::from_value(data).map_err(|_| ImportError::NotACard)?;
        Ok(ImportedCard { card, format })
    }

    /// Writes a V3 JSON file.
    pub fn to_json(&self) -> Vec<u8> {
        self.file(true).to_string().into_bytes()
    }

    /// Puts the card in a PNG picture, as V3 and as V2 for older programs.
    /// Any other text stored in the picture is removed.
    pub fn to_png(&self, picture: &[u8]) -> Result<Vec<u8>, ImportError> {
        let encode = |v3| STANDARD.encode(self.file(v3).to_string());
        png::write_text(
            picture,
            &[("chara", &encode(false)), ("ccv3", &encode(true))],
        )
    }

    fn file(&self, v3: bool) -> Value {
        if v3 {
            return json!({ "spec": "chara_card_v3", "spec_version": "3.0", "data": self });
        }
        let mut card = self.clone();
        card.character_book = card.character_book.map(Lorebook::without_decorators);
        json!({ "spec": "chara_card_v2", "spec_version": "2.0", "data": card })
    }

    /// The card with nothing but the fields a reader of the public library
    /// should get. Other programs keep their own settings in `extensions` and in
    /// fields of their own, and those may be private.
    pub fn for_library(&self) -> Self {
        let mut extensions = Map::new();
        if self.extensions.contains_key("talkativeness") {
            extensions.insert("talkativeness".into(), self.talkativeness().into());
        }
        if let Some(note) = self.depth_note() {
            extensions.insert(
                "depth_prompt".into(),
                json!({ "prompt": note.text, "depth": note.depth, "role": note.role }),
            );
        }
        Self {
            character_book: self.character_book.as_ref().map(Lorebook::for_library),
            extensions,
            other: Map::new(),
            ..self.clone()
        }
    }

    /// The name used inside prompts.
    pub fn prompt_name(&self) -> &str {
        self.nickname
            .as_deref()
            .filter(|name| !name.trim().is_empty())
            .unwrap_or(&self.name)
    }

    /// How often the character speaks up unprompted, from 0 to 1.
    pub fn talkativeness(&self) -> f64 {
        self.extensions
            .get("talkativeness")
            .and_then(lenient::as_number)
            .unwrap_or(0.5)
            .clamp(0.0, 1.0)
    }

    pub fn depth_note(&self) -> Option<DepthNote> {
        let note = self.extensions.get("depth_prompt")?;
        let text = lenient::as_text(note.get("prompt")?)?;
        if text.trim().is_empty() {
            return None;
        }
        Some(DepthNote {
            text,
            depth: note
                .get("depth")
                .and_then(lenient::as_number)
                .unwrap_or(4.0) as usize,
            role: match note.get("role").and_then(Value::as_str) {
                Some("user") => NoteRole::User,
                Some("assistant") => NoteRole::Assistant,
                _ => NoteRole::System,
            },
        })
    }
}

fn version(file: &Value) -> SourceFormat {
    let number = file.get("spec_version").and_then(lenient::as_number);
    match file.get("spec").and_then(Value::as_str) {
        Some("chara_card_v2") => SourceFormat::V2,
        Some("chara_card_v3") if number.is_none_or(|n| n <= 3.0) => SourceFormat::V3,
        None => SourceFormat::V2,
        Some(_) => SourceFormat::Newer,
    }
}

/// V1 cards keep their fields at the top level, mixed with settings of the
/// program that saved them. Only the fields that mean something are taken.
fn v1_data(file: &Value) -> Result<Value, ImportError> {
    let file = file.as_object().ok_or(ImportError::NotACard)?;
    let mut data = Map::new();
    for (from, to) in [
        ("name", "name"),
        ("description", "description"),
        ("personality", "personality"),
        ("scenario", "scenario"),
        ("first_mes", "first_mes"),
        ("mes_example", "mes_example"),
        ("creatorcomment", "creator_notes"),
        ("tags", "tags"),
    ] {
        if let Some(value) = file.get(from) {
            data.insert(to.to_owned(), value.clone());
        }
    }
    if let Some(value) = file.get("talkativeness") {
        data.insert("extensions".into(), json!({ "talkativeness": value }));
    }
    Ok(Value::Object(data))
}

fn decode(text: &[u8]) -> Result<Vec<u8>, ImportError> {
    const TOLERANT: GeneralPurpose = GeneralPurpose::new(
        &ALPHABET,
        GeneralPurposeConfig::new()
            .with_decode_padding_mode(DecodePaddingMode::Indifferent)
            .with_decode_allow_trailing_bits(true),
    );
    let compact: Vec<u8> = text
        .iter()
        .copied()
        .filter(|byte| !byte.is_ascii_whitespace())
        .collect();
    TOLERANT.decode(compact).map_err(|_| ImportError::BadJson)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png::tests::tiny;

    const V1: &[u8] = include_bytes!("../tests/fixtures/card_v1.json");
    const V2: &[u8] = include_bytes!("../tests/fixtures/card_v2.json");
    const V3: &[u8] = include_bytes!("../tests/fixtures/card_v3.json");

    fn in_png(chunks: &[(&str, &[u8])]) -> Vec<u8> {
        let chunks: Vec<Vec<u8>> = chunks
            .iter()
            .map(|(name, json)| format!("{name}\0{}", STANDARD.encode(json)).into_bytes())
            .collect();
        let chunks: Vec<(&[u8; 4], &[u8])> =
            chunks.iter().map(|data| (b"tEXt", &data[..])).collect();
        tiny(&chunks)
    }

    #[test]
    fn reads_v1() {
        let ImportedCard { card, format } = Card::import(V1).unwrap();
        assert_eq!(format, SourceFormat::V1);
        assert_eq!(card.name, "Osric");
        assert!(card.mes_example.starts_with("<START>"));
        assert_eq!(card.creator_notes, "Best in slow scenes.");
        assert_eq!(card.talkativeness(), 0.8, "stored as text in real files");
        assert!(card.other.is_empty(), "program settings are left behind");
    }

    #[test]
    fn reads_v2_with_a_lorebook() {
        let ImportedCard { card, format } = Card::import(V2).unwrap();
        assert_eq!(format, SourceFormat::V2);
        assert_eq!(card.alternate_greetings.len(), 2);
        assert_eq!(card.tags, ["baker", "gentle"]);
        let note = card.depth_note().unwrap();
        assert_eq!((note.depth, note.role), (4, NoteRole::System));
        let book = card.character_book.unwrap();
        assert_eq!(book.entries[0].keys, ["oven", "bakery"]);
    }

    #[test]
    fn reads_v3() {
        let ImportedCard { card, format } = Card::import(V3).unwrap();
        assert_eq!(format, SourceFormat::V3);
        assert_eq!(card.name, "Ilse Marrow");
        assert_eq!(card.prompt_name(), "Ilse");
        assert_eq!(card.group_only_greetings.len(), 1);
        assert!(card.other.contains_key("assets"));
    }

    #[test]
    fn export_keeps_fields_this_version_does_not_know() {
        for file in [V2, V3] {
            let before: Value = serde_json::from_slice(file).unwrap();
            let card = Card::import(file).unwrap().card;
            let after: Value = serde_json::from_slice(&card.to_json()).unwrap();
            for (name, value) in before["data"].as_object().unwrap() {
                if name != "character_book" {
                    assert_eq!(&after["data"][name], value, "{name}");
                }
            }
            let entry = &before["data"]["character_book"]["entries"][0];
            for (name, value) in entry.as_object().unwrap() {
                let kept = &after["data"]["character_book"]["entries"][0][name];
                assert_eq!(kept.as_f64(), value.as_f64(), "{name}");
                assert!(value.is_number() || kept == value, "{name}");
            }
        }
    }

    #[test]
    fn a_picture_round_trip_carries_both_versions() {
        let card = Card::import(V3).unwrap().card;
        let picture = card.to_png(&tiny(&[])).unwrap();
        let back = Card::import(&picture).unwrap();
        assert_eq!(back.format, SourceFormat::V3);
        assert!(back.card == card);

        let old = decode(png::read_text(&picture, "chara").unwrap().unwrap()).unwrap();
        let old = Card::import(&old).unwrap();
        assert_eq!(old.format, SourceFormat::V2);
        let entry = &old.card.character_book.unwrap().entries[0];
        assert!(
            !entry.content.contains("@@"),
            "V2 readers know no decorators"
        );
    }

    #[test]
    fn v3_wins_in_a_picture_unless_it_is_damaged() {
        let both = in_png(&[("chara", V2), ("ccv3", V3)]);
        assert_eq!(Card::import(&both).unwrap().format, SourceFormat::V3);
        let damaged = in_png(&[("chara", V2), ("ccv3", b"{")]);
        assert_eq!(Card::import(&damaged).unwrap().format, SourceFormat::V2);
    }

    #[test]
    fn newer_versions_are_read_and_flagged() {
        let mut file: Value = serde_json::from_slice(V3).unwrap();
        file["spec_version"] = "3.1".into();
        let card = Card::import(file.to_string().as_bytes()).unwrap();
        assert_eq!(card.format, SourceFormat::Newer);
        assert_eq!(card.card.name, "Ilse Marrow");
    }

    #[test]
    fn wrongly_typed_fields_do_not_lose_the_card() {
        let card = Card::import(
            br#"{"spec":"chara_card_v2","data":{"name":"Wren","description":"Ferry pilot",
                "personality":null,"tags":"river, quiet","alternate_greetings":"Ahoy, you.",
                "character_version":2,"extensions":null,"character_book":[]}}"#,
        )
        .unwrap()
        .card;
        assert_eq!(card.personality, "");
        assert_eq!(card.tags, ["river", "quiet"]);
        assert_eq!(card.alternate_greetings, ["Ahoy, you."]);
        assert_eq!(card.character_version, "2");
        assert!(card.character_book.is_none());
        assert_eq!(card.talkativeness(), 0.5);
        assert!(card.depth_note().is_none());
    }

    #[test]
    fn other_files_are_refused() {
        for (file, error) in [
            (b"".to_vec(), ImportError::BadJson),
            (b"[1]".to_vec(), ImportError::NotACard),
            (br#"{"name":"settings"}"#.to_vec(), ImportError::NotACard),
            (br#"{"data":{}}"#.to_vec(), ImportError::NotACard),
            (tiny(&[]), ImportError::NoCardInPng),
            (tiny(&[(b"tEXt", b"chara\0***")]), ImportError::BadJson),
            (b"\x89PNG".to_vec(), ImportError::BadPng),
        ] {
            assert_eq!(Card::import(&file).unwrap_err(), error);
        }
    }

    #[test]
    fn the_library_gets_known_fields_only() {
        let mut card = Card::import(V2).unwrap().card;
        let book = card.character_book.as_mut().unwrap();
        let entry = &mut book.entries[0];
        for map in [
            &mut card.other,
            &mut card.extensions,
            &mut book.other,
            &mut book.extensions,
            &mut entry.other,
            &mut entry.extensions,
        ] {
            map.insert("another_app".into(), "MARKER".into());
        }
        card.extensions["depth_prompt"]["another_app"] = "MARKER".into();

        let public = card.for_library();
        assert!(
            !String::from_utf8(public.to_json())
                .unwrap()
                .contains("MARKER")
        );
        assert!(!public.extensions.contains_key("world"));
        assert_eq!(public.description, card.description);
        assert!(public.depth_note() == card.depth_note());
        let entry = &public.character_book.unwrap().entries[0];
        assert_eq!(
            entry.extensions["selectiveLogic"], 0,
            "still works the same"
        );
    }

    #[test]
    fn debug_output_holds_nothing_private() {
        let imported = Card::import(V3).unwrap();
        let printed = format!(
            "{imported:?} {:?} {:?}",
            imported.card, imported.card.character_book
        );
        assert!(!printed.contains("Ilse") && !printed.contains("tide"));
    }
}
