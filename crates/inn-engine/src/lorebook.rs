//! Lorebooks, held in the V3 card shape whatever they were imported from.
//!
//! SillyTavern settings with no V3 field live in each entry's `extensions`,
//! under the names SillyTavern itself uses when it puts a lorebook in a card.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use ts_rs::TS;

use crate::{ImportError, decorators, lenient, private_debug};

#[derive(Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, export_to = "../engine/types/")]
pub struct Lorebook {
    #[serde(
        deserialize_with = "lenient::maybe_text",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(
        deserialize_with = "lenient::maybe_text",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub description: Option<String>,
    /// How many recent messages are searched for keys.
    #[serde(
        deserialize_with = "lenient::maybe_number",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub scan_depth: Option<f64>,
    #[serde(
        deserialize_with = "lenient::maybe_number",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub token_budget: Option<f64>,
    /// Whether the text of one entry can bring in another.
    #[serde(
        deserialize_with = "lenient::maybe_flag",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub recursive_scanning: Option<bool>,
    #[serde(deserialize_with = "lenient::object")]
    #[ts(type = "Record<string, unknown>")]
    pub extensions: Map<String, Value>,
    #[serde(deserialize_with = "entries")]
    pub entries: Vec<Entry>,
    /// Fields this version does not know, kept for export.
    #[serde(flatten)]
    #[ts(skip)]
    pub other: Map<String, Value>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, export_to = "../engine/types/")]
pub struct Entry {
    #[serde(deserialize_with = "lenient::words")]
    pub keys: Vec<String>,
    #[serde(deserialize_with = "lenient::text")]
    pub content: String,
    #[serde(deserialize_with = "lenient::object")]
    #[ts(type = "Record<string, unknown>")]
    pub extensions: Map<String, Value>,
    #[serde(deserialize_with = "lenient::flag_or_true")]
    pub enabled: bool,
    /// Lower goes earlier in the prompt.
    #[serde(deserialize_with = "lenient::integer")]
    #[ts(type = "number")]
    pub insertion_order: i64,
    #[serde(
        deserialize_with = "lenient::maybe_flag",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub case_sensitive: Option<bool>,
    #[serde(deserialize_with = "lenient::flag")]
    pub use_regex: bool,
    /// Always active, whatever the keys say.
    #[serde(deserialize_with = "lenient::flag")]
    pub constant: bool,
    #[serde(
        deserialize_with = "lenient::maybe_text",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(
        deserialize_with = "lenient::maybe_text",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub comment: Option<String>,
    /// Lower is dropped first when the token budget runs out.
    #[serde(
        deserialize_with = "lenient::maybe_number",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub priority: Option<f64>,
    /// Whether `secondary_keys` are used.
    #[serde(deserialize_with = "lenient::flag")]
    pub selective: bool,
    #[serde(deserialize_with = "lenient::words")]
    pub secondary_keys: Vec<String>,
    /// `before_char` or `after_char`.
    #[serde(
        deserialize_with = "lenient::maybe_text",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub position: Option<String>,
    /// Fields this version does not know, and `id`, kept for export.
    #[serde(flatten)]
    #[ts(skip)]
    pub other: Map<String, Value>,
}

private_debug!(Lorebook, Entry);

impl Default for Entry {
    fn default() -> Self {
        Self {
            keys: Vec::new(),
            content: String::new(),
            extensions: Map::new(),
            enabled: true,
            insertion_order: 100,
            case_sensitive: None,
            use_regex: false,
            constant: false,
            name: None,
            comment: None,
            priority: None,
            selective: false,
            secondary_keys: Vec::new(),
            position: None,
            other: Map::new(),
        }
    }
}

/// Reads entries one at a time so that a malformed one is skipped alone.
fn entries<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Entry>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Array(items) => items
            .into_iter()
            .filter_map(|item| serde_json::from_value(item).ok())
            .collect(),
        _ => Vec::new(),
    })
}

impl Lorebook {
    /// Reads a lorebook file: `lorebook_v3`, a lorebook lifted out of a card,
    /// or a SillyTavern World Info file.
    pub fn from_json(bytes: &[u8]) -> Result<Self, ImportError> {
        let mut file = lenient::parse(bytes)?;
        if file.get("spec").and_then(Value::as_str) == Some("lorebook_v3") {
            file = file["data"].take();
        }
        match file.get("entries") {
            Some(Value::Array(_)) => {
                serde_json::from_value(file).map_err(|_| ImportError::NotALorebook)
            }
            Some(Value::Object(_)) => Ok(from_world_info(&file)),
            _ => Err(ImportError::NotALorebook),
        }
    }

    /// Writes a standalone `lorebook_v3` file.
    pub fn to_json(&self) -> Vec<u8> {
        json!({ "spec": "lorebook_v3", "data": self })
            .to_string()
            .into_bytes()
    }

    /// Keeps only settings this app understands. See [`crate::Card::for_library`].
    pub fn for_library(&self) -> Self {
        let mut book = self.clone();
        book.extensions.clear();
        book.other.clear();
        for entry in &mut book.entries {
            entry.other.clear();
            entry.extensions.retain(|name, value| {
                // Lists and objects could hold anything.
                EXTENSION_NAMES.iter().any(|(_, known)| known == name)
                    && !value.is_object()
                    && !value.is_array()
            });
        }
        book
    }

    /// Older programs would send decorator lines to the AI as ordinary text.
    pub(crate) fn without_decorators(mut self) -> Self {
        for entry in &mut self.entries {
            let (lines, text) = decorators::split(&entry.content);
            if !lines.is_empty() {
                entry.content = text.to_owned();
            }
        }
        self
    }
}

/// World Info names on the left, the names used inside cards on the right.
const EXTENSION_NAMES: [(&str, &str); 31] = [
    ("position", "position"),
    ("excludeRecursion", "exclude_recursion"),
    ("preventRecursion", "prevent_recursion"),
    ("delayUntilRecursion", "delay_until_recursion"),
    ("displayIndex", "display_index"),
    ("probability", "probability"),
    ("useProbability", "useProbability"),
    ("depth", "depth"),
    ("selectiveLogic", "selectiveLogic"),
    ("outletName", "outlet_name"),
    ("group", "group"),
    ("groupOverride", "group_override"),
    ("groupWeight", "group_weight"),
    ("useGroupScoring", "use_group_scoring"),
    ("scanDepth", "scan_depth"),
    ("caseSensitive", "case_sensitive"),
    ("matchWholeWords", "match_whole_words"),
    ("automationId", "automation_id"),
    ("role", "role"),
    ("vectorized", "vectorized"),
    ("sticky", "sticky"),
    ("cooldown", "cooldown"),
    ("delay", "delay"),
    ("matchPersonaDescription", "match_persona_description"),
    ("matchCharacterDescription", "match_character_description"),
    ("matchCharacterPersonality", "match_character_personality"),
    ("matchCharacterDepthPrompt", "match_character_depth_prompt"),
    ("matchScenario", "match_scenario"),
    ("matchCreatorNotes", "match_creator_notes"),
    ("triggers", "triggers"),
    ("ignoreBudget", "ignore_budget"),
];

fn from_world_info(file: &Value) -> Lorebook {
    let number = |entry: &Value, name: &str| entry.get(name).and_then(lenient::as_number);
    let mut sources: Vec<&Value> = file["entries"]
        .as_object()
        .into_iter()
        .flat_map(Map::values)
        .filter(|entry| entry.is_object())
        .collect();
    sources.sort_by(|a, b| {
        let key = |entry| {
            (
                number(entry, "displayIndex").unwrap_or(f64::MAX),
                number(entry, "uid").unwrap_or(f64::MAX),
            )
        };
        key(a)
            .partial_cmp(&key(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    Lorebook {
        name: file.get("name").and_then(lenient::as_text),
        entries: sources.into_iter().filter_map(world_info_entry).collect(),
        ..Lorebook::default()
    }
}

fn world_info_entry(source: &Value) -> Option<Entry> {
    let mut extensions = match source.get("extensions") {
        Some(Value::Object(map)) => map.clone(),
        _ => Map::new(),
    };
    for (from, to) in EXTENSION_NAMES {
        if let Some(value) = source.get(from).filter(|value| !value.is_null()) {
            extensions.insert(to.to_owned(), value.clone());
        }
    }
    let field = |name: &str| source.get(name).cloned().unwrap_or(Value::Null);
    let before = source.get("position").and_then(lenient::as_number) == Some(0.0);
    let disabled = source.get("disable").and_then(lenient::as_bool) == Some(true);
    let mut entry = json!({
        "id": field("uid"),
        "keys": field("key"),
        "secondary_keys": field("keysecondary"),
        "comment": field("comment"),
        "content": field("content"),
        "constant": field("constant"),
        "selective": source.get("selective").cloned().unwrap_or(Value::Bool(true)),
        "enabled": !disabled,
        "position": if before { "before_char" } else { "after_char" },
        "case_sensitive": field("caseSensitive"),
        // SillyTavern reads each key as a pattern only when it is written
        // /like this/, and marks every entry this way when it makes a card.
        "use_regex": true,
        "extensions": extensions,
    });
    if let Some(order) = source.get("order") {
        entry["insertion_order"] = order.clone();
    }
    serde_json::from_value(entry).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn world_info_becomes_card_entries() {
        let book =
            Lorebook::from_json(include_bytes!("../tests/fixtures/world_info.json")).unwrap();
        assert_eq!(book.entries.len(), 3);

        let tide = &book.entries[0];
        assert_eq!(tide.keys, ["tide bell", "/\\bbells?\\b/i"]);
        assert_eq!(tide.secondary_keys, ["harbour"]);
        assert_eq!(tide.insertion_order, 50);
        assert_eq!(tide.position.as_deref(), Some("before_char"));
        assert_eq!(tide.extensions["selectiveLogic"], 2);
        assert_eq!(tide.extensions["exclude_recursion"], true);
        assert!(!tide.extensions.contains_key("scan_depth"), "null is unset");
        assert!(tide.enabled && !tide.constant);

        // Sorted by where the user put them, not by their key in the file.
        assert_eq!(book.entries[1].comment.as_deref(), Some("Ferry"));
        assert!(!book.entries[1].enabled);
        assert_eq!(book.entries[2].extensions["position"], 4);
        assert_eq!(book.entries[2].extensions["depth"], 2);
    }

    #[test]
    fn a_lorebook_survives_export_and_import() {
        let book =
            Lorebook::from_json(include_bytes!("../tests/fixtures/world_info.json")).unwrap();
        assert!(Lorebook::from_json(&book.to_json()).unwrap() == book);
    }

    #[test]
    fn one_broken_entry_does_not_lose_the_rest() {
        let book = Lorebook::from_json(
            br#"{"entries":[7,{"keys":"tea, scones","content":null,"insertion_order":"3"},null]}"#,
        )
        .unwrap();
        assert_eq!(book.entries.len(), 1);
        assert_eq!(book.entries[0].keys, ["tea", "scones"]);
        assert_eq!(book.entries[0].insertion_order, 3);
        assert!(book.entries[0].enabled);
    }

    #[test]
    fn other_files_are_refused() {
        for (file, error) in [
            (&b"{"[..], ImportError::BadJson),
            (b"[]", ImportError::NotALorebook),
            (br#"{"entries":4}"#, ImportError::NotALorebook),
            (br#"{"spec":"lorebook_v3"}"#, ImportError::NotALorebook),
        ] {
            assert_eq!(Lorebook::from_json(file).unwrap_err(), error);
        }
    }
}
