//! The settings a person can change for a model. Screens are drawn from
//! [`SETTINGS`], so a new setting is a new row here, a field in
//! [`ChatParams`](crate::ChatParams), and an answer in `inn-providers`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The names are stored in presets, so they never change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SettingKey {
    Temperature,
    TopP,
    TopK,
    MinP,
    RepetitionPenalty,
    FrequencyPenalty,
    PresencePenalty,
    MaxTokens,
    /// For the engine, which decides what goes into a request. It is not part
    /// of `ChatParams`.
    ContextTokens,
    ReasoningEffort,
    Stop,
}

/// How long a model thinks before it answers. Services have more steps, but
/// only these three mean the same everywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ReasoningEffort {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct Setting {
    pub key: SettingKey,
    pub name: &'static str,
    /// One sentence for people who have never heard of it.
    pub explanation: &'static str,
    pub values: SettingValues,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum SettingValues {
    Number {
        min: f32,
        max: f32,
        step: f32,
        /// The value that changes nothing.
        neutral: f32,
    },
    /// A whole number.
    Count {
        min: u32,
        /// `None` if only the model sets a limit.
        max: Option<u32>,
    },
    Choice {
        #[ts(as = "Vec<SettingChoice>")]
        choices: &'static [SettingChoice],
    },
    /// A list of short texts.
    Words,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct SettingChoice {
    pub value: ReasoningEffort,
    pub name: &'static str,
}

/// What a model can be asked to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Accepts {
    /// One answer for each row of [`SETTINGS`], in that order.
    pub settings: Vec<SettingAnswer>,
    /// It may call tools, which the assistant needs. True for models we know
    /// nothing about: a refusal then comes back as the error `no_tools`.
    pub tools: bool,
    /// Why it may not, in words for the screen.
    #[ts(as = "Option<String>")]
    pub tools_note: Option<std::borrow::Cow<'static, str>>,
    /// Asking for little thinking makes it think less than it would by itself.
    /// False where we do not know that: some think even less when not asked.
    pub low_saves: bool,
    /// It thinks before its answers without being asked, and its maker says so. False
    /// where we do not know that. Its thoughts then show in the stream, if at all.
    #[serde(default)]
    pub thinks_first: bool,
    /// It stops doing that when it is told so, see [`ChatParams::no_thoughts`](crate::ChatParams::no_thoughts).
    #[serde(default)]
    pub can_skip_thinking: bool,
    /// Its replies were tried with little thinking: as good or better, and soon there.
    #[serde(default)]
    pub low_for_replies: bool,
}

/// Whether one model uses one setting.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SettingAnswer {
    pub key: SettingKey,
    pub used: SettingUse,
    /// Why not, or what else to know, in words for the screen.
    #[ts(as = "Option<String>")]
    pub note: Option<std::borrow::Cow<'static, str>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SettingUse {
    Yes,
    /// It is sent, but the service may ignore it.
    Maybe,
    /// It is not sent.
    No,
}

const fn number(min: f32, max: f32, step: f32, neutral: f32) -> SettingValues {
    SettingValues::Number {
        min,
        max,
        step,
        neutral,
    }
}

const fn count(min: u32, max: Option<u32>) -> SettingValues {
    SettingValues::Count { min, max }
}

/// In the order that screens show them. The ranges are OpenRouter's, as of
/// November 2026 (<https://openrouter.ai/docs/api/reference/parameters.md>), and
/// OpenAI's are the same. Anthropic's narrower ones are applied on the way out.
pub const SETTINGS: &[Setting] = &[
    Setting {
        key: SettingKey::MaxTokens,
        name: "Reply length",
        explanation: "The longest a reply may get, in tokens of about four letters each. Thinking counts too.",
        values: count(1, None),
    },
    Setting {
        key: SettingKey::ContextTokens,
        name: "How much of the chat to send",
        explanation: "The most the model gets to read each turn, in tokens. More lets it see more of the story word for word. Every reply then costs more.",
        values: count(1024, None),
    },
    Setting {
        key: SettingKey::Temperature,
        name: "Temperature",
        explanation: "Higher is more surprising, lower is more predictable.",
        values: number(0.0, 2.0, 0.05, 1.0),
    },
    Setting {
        key: SettingKey::TopP,
        name: "Top P",
        explanation: "Leaves out unlikely words. Lower leaves out more, and 1 leaves out none.",
        values: number(0.0, 1.0, 0.01, 1.0),
    },
    Setting {
        key: SettingKey::TopK,
        name: "Top K",
        explanation: "Chooses each word from only this many of the likeliest.",
        values: count(1, Some(500)),
    },
    Setting {
        key: SettingKey::MinP,
        name: "Min P",
        explanation: "Leaves out words that are much less likely than the best one. Higher leaves out more.",
        values: number(0.0, 1.0, 0.01, 0.0),
    },
    Setting {
        key: SettingKey::RepetitionPenalty,
        name: "Repetition penalty",
        explanation: "Above 1 makes the model avoid words it has already read or written.",
        values: number(0.0, 2.0, 0.01, 1.0),
    },
    Setting {
        key: SettingKey::FrequencyPenalty,
        name: "Frequency penalty",
        explanation: "Above 0 makes a word less likely each time it is used.",
        values: number(-2.0, 2.0, 0.05, 0.0),
    },
    Setting {
        key: SettingKey::PresencePenalty,
        name: "Presence penalty",
        explanation: "Above 0 nudges the model towards words it has not used yet.",
        values: number(-2.0, 2.0, 0.05, 0.0),
    },
    Setting {
        key: SettingKey::ReasoningEffort,
        name: "Thinking",
        explanation: "How long the model thinks before it answers. More is slower and costs more. Thoughts are paid for like words: up to 4,000 tokens beside each reply, or 8,000 for “A lot”, unless you set a reply length.",
        values: SettingValues::Choice {
            choices: &[
                SettingChoice {
                    value: ReasoningEffort::Low,
                    name: "A little",
                },
                SettingChoice {
                    value: ReasoningEffort::Medium,
                    name: "Some",
                },
                SettingChoice {
                    value: ReasoningEffort::High,
                    name: "A lot",
                },
            ],
        },
    },
    Setting {
        key: SettingKey::Stop,
        name: "Stop words",
        explanation: "The reply ends as soon as the model writes one of these.",
        values: SettingValues::Words,
    },
];

impl SettingKey {
    /// Keeps a number inside the range of its setting. `None` for one that is
    /// not a number at all.
    pub fn clamp(self, value: f32) -> Option<f32> {
        if !value.is_finite() {
            return None;
        }
        let setting = SETTINGS.iter().find(|setting| setting.key == self)?;
        match setting.values {
            SettingValues::Number { min, max, .. } => Some(value.clamp(min, max)),
            _ => Some(value),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn every_setting_has_one_row_that_makes_sense() {
        let keys: HashSet<SettingKey> = SETTINGS.iter().map(|setting| setting.key).collect();
        assert_eq!(keys.len(), SETTINGS.len());
        assert_eq!(keys.len(), 11);
        for setting in SETTINGS {
            assert!(setting.explanation.ends_with('.'), "{}", setting.name);
            if let SettingValues::Number {
                min,
                max,
                step,
                neutral,
            } = setting.values
            {
                assert!(min < max && step > 0.0, "{}", setting.name);
                assert!((min..=max).contains(&neutral), "{}", setting.name);
            }
        }
    }

    #[test]
    fn numbers_stay_in_range() {
        assert_eq!(SettingKey::Temperature.clamp(9.0), Some(2.0));
        assert_eq!(SettingKey::PresencePenalty.clamp(-9.0), Some(-2.0));
        assert_eq!(SettingKey::TopP.clamp(f32::NAN), None);
    }
}
