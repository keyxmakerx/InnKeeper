//! What a person has set for a model: temperature and the like.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::{Meter, count, within};
use crate::{
    ModelRef, Private, ReasoningEffort, STORY_LIMITS, SettingKey, StoryPart, StoryProblem,
};

/// The most stop words, and the longest, in characters.
const STOP_WORDS: u32 = 16;
const STOP_WORD: u32 = 100;
/// More than any model reads.
const MOST_TOKENS: u32 = 100_000_000;

/// One field for each row of [`SETTINGS`](crate::SETTINGS). None means the next
/// place where it is set, and in the end the service's own.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export, optional_fields = nullable)]
pub struct Tuning {
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub top_k: Option<u32>,
    pub min_p: Option<f32>,
    pub repetition_penalty: Option<f32>,
    pub frequency_penalty: Option<f32>,
    pub presence_penalty: Option<f32>,
    pub reasoning_effort: Option<ReasoningEffort>,
    /// The safety limit of a reply. How long one should be is `ReplyLength`.
    pub max_tokens: Option<u32>,
    /// The most that is sent, the chat included.
    pub context_tokens: Option<u32>,
    #[ts(as = "Option<Vec<String>>")]
    pub stop: Option<Vec<Private<String>>>,
}

/// JSON has no number that differs from itself, and [`Tuning::check`] refuses one.
impl Eq for Tuning {}

/// Settings with a name, to use again. A record of the kind `preset`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Preset {
    /// The same as the id of the record that holds it.
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    pub settings: Tuning,
}

/// The user's settings for one model, wherever it is used. The last place that is
/// looked at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ModelTuning {
    pub model: ModelRef,
    pub settings: Tuning,
}

impl Tuning {
    /// Call before saving.
    pub fn check(&self) -> Result<(), StoryProblem> {
        let part = StoryPart::Settings;
        for (key, value) in [
            (SettingKey::Temperature, self.temperature),
            (SettingKey::TopP, self.top_p),
            (SettingKey::MinP, self.min_p),
            (SettingKey::RepetitionPenalty, self.repetition_penalty),
            (SettingKey::FrequencyPenalty, self.frequency_penalty),
            (SettingKey::PresencePenalty, self.presence_penalty),
        ] {
            if value.is_some_and(|value| key.clamp(value) != Some(value)) {
                return Err(StoryProblem::OutOfRange { part });
            }
        }
        for (value, least, most) in [
            (self.top_k, 1, 500),
            (self.max_tokens, 1, MOST_TOKENS),
            (self.context_tokens, 1_024, MOST_TOKENS),
        ] {
            within(part, value.unwrap_or(least), least, most)?;
        }
        let words = self.stop.as_deref().unwrap_or_default();
        count(part, words.len(), STOP_WORDS)?;
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        for word in words {
            meter.text(part, word, STOP_WORD)?;
        }
        Ok(())
    }
}

impl Preset {
    /// Call before saving.
    pub fn check(&self) -> Result<(), StoryProblem> {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.text(StoryPart::Name, &self.name, STORY_LIMITS.name)?;
        if self.name.expose().trim().is_empty() {
            return Err(StoryProblem::NoName);
        }
        self.settings.check()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SETTINGS, SettingValues};

    #[test]
    fn there_is_a_field_for_every_setting_and_its_range_holds() {
        let known = serde_json::to_value(Tuning::default()).unwrap();
        assert_eq!(known.as_object().unwrap().len(), SETTINGS.len());
        for setting in SETTINGS {
            let key = serde_json::to_value(setting.key).unwrap();
            let check = |value: serde_json::Value| {
                let tuning = serde_json::json!({ key.as_str().unwrap(): value });
                let tuning: Tuning = serde_json::from_value(tuning).unwrap();
                tuning.check().is_ok()
            };
            match setting.values {
                SettingValues::Number { min, max, .. } => {
                    assert!(check(min.into()) && check(max.into()));
                    assert!(!check((min - 0.5).into()) && !check((max + 0.5).into()));
                }
                SettingValues::Count { min, max } => {
                    assert!(check(min.into()) && !check((min - 1).into()));
                    assert!(max.is_none_or(|max| check(max.into()) && !check((max + 1).into())));
                }
                SettingValues::Choice { .. } => assert!(check("low".into())),
                SettingValues::Words => {
                    assert!(check(serde_json::json!(["\nSam:"])));
                    assert!(!check(vec!["a"; 17].into()));
                    assert!(!check(vec!["a".repeat(101)].into()));
                }
            }
        }
    }

    #[test]
    fn a_preset_needs_a_name_and_shows_none_of_it() {
        let mut preset = Preset {
            id: Uuid::nil(),
            name: "MARKER".to_owned().into(),
            settings: Tuning {
                stop: Some(vec!["MARKER".to_owned().into()]),
                ..Tuning::default()
            },
        };
        assert_eq!(preset.check(), Ok(()));
        assert!(!format!("{preset:?}").contains("MARKER"));
        preset.name = " ".to_owned().into();
        assert_eq!(preset.check(), Err(StoryProblem::NoName));
    }
}
