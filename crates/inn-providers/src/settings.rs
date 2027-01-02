//! Which model uses which setting.
//!
//! Every "no" was read in the documentation of the service on the day beside it.
//! Look there again when a new model comes out. Where a service ignores a
//! setting, or its documentation contradicts itself, the answer is "no" too, so
//! that nobody turns a knob that does nothing.

use inn_protocol::{Accepts, ProviderKind, SETTINGS, SettingAnswer, SettingKey, SettingUse};

use crate::Service;
use SettingKey::*;
use SettingUse::*;

const DECIDES_ITSELF: &str = "This model decides this by itself.";
const UNKNOWN_HERE: &str = "This service has no such setting.";
const NOT_ADJUSTABLE: &str = "How long this model thinks cannot be set.";
const NOT_ALLOWED: &str = "This model does not take stop words.";
const IF_IT_CAN: &str = "The service skips this for models that cannot use it.";
const MAY_IGNORE: &str = "The program that runs this model may ignore this.";
const SET_IT_THERE_TOO: &str = "This decides how much is sent. A program such as Ollama cuts off \
    what does not fit its own context size, without saying so. Set that one in the program itself, \
    at least as high.";

const NO_TOOLS: &str = "This model cannot run the assistant when its maker is asked directly.";

/// GLM since 5.3 cannot be told not to think, and GLM since 4.7 does it by itself:
/// <https://docs.z.ai/guides/capabilities/thinking-mode.md>. The lists of RedPill and
/// OpenRouter say the same of these Kimi (25 December 2026) and gpt-oss (26 December
/// 2026). They have these Qwen thinking by themselves too, some without a word on how
/// to stop them.
const ALWAYS_THINK: [&str; 15] = [
    "glm-4.7",
    "glm-5",
    "glm-latest",
    "glm-flash-latest",
    "glm-uncensored-latest",
    "kimi-k2.",
    "kimi-k3",
    "kimi-latest",
    "kimi-pro-latest",
    "qwen3.5-27b",
    "qwen3.6-27b",
    "qwen3.6-35b",
    "qwen3.7-",
    "qwen3.8-",
    "gpt-oss-",
];

/// The lists of RedPill and OpenRouter have "low" for these, and more as what they do
/// by themselves (26 December 2026). Older GLM have no "low".
const TAKE_LOW: [&str; 11] = [
    "glm-5.3",
    "glm-5.4",
    "glm-latest",
    "glm-flash-latest",
    "glm-uncensored-latest",
    "kimi-k3",
    "kimi-latest",
    "kimi-pro-latest",
    "qwen3.8-max",
    "qwen3.8-2.4t",
    "gpt-oss-",
];

/// Who made the rules for this model.
enum Family {
    OpenAi {
        older: bool,
    },
    OpenRouter,
    Grok {
        model: String,
    },
    /// Ollama, llama.cpp, LM Studio, vLLM and anything else.
    AnyOpenAiCompatible,
    Claude {
        older: bool,
        effort: bool,
    },
    AnyAnthropic,
    Gemini {
        version: Option<(u32, u32)>,
    },
}

impl Service {
    pub fn accepts(&self) -> Accepts {
        let tools = self.takes_tools();
        Accepts {
            settings: SETTINGS.iter().map(|row| self.answer(row.key)).collect(),
            tools,
            tools_note: (!tools).then(|| NO_TOOLS.into()),
            low_saves: self.low_saves(),
            thinks_first: self.thinks_first(),
            can_skip_thinking: self.can_skip_thinking(),
            low_for_replies: self.low_for_replies(),
        }
    }

    /// Only where the maker says what the model does by itself (22 December 2026):
    /// <https://developers.openai.com/api/docs/guides/reasoning> has "medium" since
    /// GPT-5.5, and 5.2 and 5.4 do not think unless asked.
    /// <https://docs.grok.com/developers/model-capabilities/text/reasoning> has "high".
    /// <https://platform.claude.com/docs/en/build-with-claude/effort> has "medium" or
    /// "high". <https://ai.google.dev/gemini-api/docs/generate-content/thinking> has
    /// the same, but "minimal" for Flash-Lite. For open models see [`TAKE_LOW`].
    fn low_saves(&self) -> bool {
        let is_one_of =
            |model: &str, names: &[&str]| names.iter().any(|name| model.starts_with(name));
        let model = self.model.expose().trim();
        self.uses(ReasoningEffort)
            && match self.family() {
                Family::OpenAi { .. } => {
                    is_one_of(model, &["gpt-5.5", "gpt-5.6", "gpt-6"]) && !model.contains("-pro")
                }
                Family::Grok { model } => is_one_of(&model, &["grok-4.5", "grok-4.6", "grok-4.7"]),
                Family::Claude { .. } => true,
                Family::Gemini { version } => {
                    version.is_some() && !model.contains("-lite") && !model.contains("-image")
                }
                Family::OpenRouter | Family::AnyOpenAiCompatible => {
                    self.can_skip_thinking()
                        || ["redpill.ai", "openrouter.ai"]
                            .iter()
                            .any(|host| self.is_at(host))
                            && self.open_model(&TAKE_LOW)
                }
                Family::AnyAnthropic => false,
            }
    }

    /// The same sources as for `low_saves` (25 December 2026). Claude 4 thinks only when
    /// asked in a way that we do not use:
    /// <https://platform.claude.com/docs/en/build-with-claude/adaptive-thinking>.
    fn thinks_first(&self) -> bool {
        let model = self.model.expose().trim();
        match self.family() {
            Family::OpenAi { older: false } => {
                !["gpt-5.1", "gpt-5.2", "gpt-5.4"]
                    .iter()
                    .any(|name| model.starts_with(name))
                    || model.contains("-pro")
            }
            Family::Grok { model } => !model.starts_with("grok-2") && !model.starts_with("grok-3"),
            Family::Claude { .. } => claude_4(model).is_none(),
            Family::Gemini { version } => {
                version.is_none_or(|version| version >= (2, 5)) && !model.contains("-lite")
            }
            Family::OpenRouter | Family::AnyOpenAiCompatible => {
                self.can_skip_thinking() || self.open_model(&ALWAYS_THINK)
            }
            Family::OpenAi { older: true } | Family::AnyAnthropic => false,
        }
    }

    /// DeepSeek's since V4 think unless told not to, and then ignore the temperature:
    /// <https://api-docs.deepseek.com/guides/thinking_mode.md>. RedPill and OpenRouter
    /// list "none" among what they pass on for them (`reasoning` in
    /// <https://api.redpill.ai/v1/models>, 25 December 2026). They say the same of
    /// these Qwen (26 December 2026), but RedPill not of its plain Qwen 3.8.
    pub(crate) fn can_skip_thinking(&self) -> bool {
        self.open_model(&[
            "deepseek-v4",
            "deepseek-flash",
            "deepseek-pro",
            "qwen4-",
            "qwen3.8-27b-uncensored",
        ]) || self.is_at("openrouter.ai") && self.open_model(&["qwen3.8-27b"])
    }

    /// Tried on 2 January 2027 with questions about what was said before. DeepSeek's
    /// without a thought had 6 of 22 right, and with few 14 of 16 in the app, half a second
    /// later.
    /// GLM 5.3 by itself took up to half a minute to begin, and with few about 2 seconds.
    /// Not Qwen's, which then thinks for thousands of tokens at times.
    fn low_for_replies(&self) -> bool {
        self.low_saves()
            && (self.is_at("redpill.ai") || self.is_at("openrouter.ai"))
            && self.open_model(&[
                "deepseek-v4",
                "deepseek-flash",
                "deepseek-pro",
                "glm-5.3",
                "glm-latest",
                "glm-uncensored-latest",
            ])
    }

    /// Whether the model's name begins with one of these, at a service that names
    /// models the way their makers do. A program at home may have changed how a model
    /// thinks.
    fn open_model(&self, names: &[&str]) -> bool {
        let known = ["redpill.ai", "openrouter.ai", "deepseek.com", "z.ai"];
        let model = self.model.expose().trim().to_ascii_lowercase();
        let name = model.rsplit('/').next().unwrap_or_default();
        self.kind == ProviderKind::OpenaiCompatible
            && known.iter().any(|host| self.is_at(host))
            && names.iter().any(|start| name.starts_with(start))
    }

    /// OpenAI offers tools for these only in its Responses format, which we do
    /// not speak (<https://developers.openai.com/api/docs/guides/reasoning>, 21
    /// December 2026). There are reports of the same for GPT-5.6.
    fn takes_tools(&self) -> bool {
        let model = self.model.expose().trim();
        let refused = ["gpt-6-astra", "gpt-6.1-sol"];
        !(self.is_at("api.openai.com") && refused.iter().any(|name| model.starts_with(name)))
    }

    /// A setting the model does not use is left out of the request.
    pub(crate) fn uses(&self, key: SettingKey) -> bool {
        self.answer(key).used != No
    }

    fn answer(&self, key: SettingKey) -> SettingAnswer {
        let (used, note) = answer(&self.family(), key);
        SettingAnswer {
            key,
            used,
            note: note.map(Into::into),
        }
    }

    fn family(&self) -> Family {
        let model = self.model.expose().trim();
        match self.kind {
            ProviderKind::OpenaiCompatible if self.is_at("api.openai.com") => {
                // The older families are a closed list, so an unknown name
                // counts as a new model.
                let name = model.strip_prefix("ft:").unwrap_or(model);
                let older = ["gpt-3.5", "gpt-4", "chatgpt-"]
                    .iter()
                    .any(|family| name.starts_with(family));
                Family::OpenAi { older }
            }
            ProviderKind::OpenaiCompatible if self.is_at("openrouter.ai") => Family::OpenRouter,
            ProviderKind::OpenaiCompatible if self.is_at("api.x.ai") => Family::Grok {
                model: model.to_owned(),
            },
            // The others take no chats, see `ProviderKind::serves`.
            ProviderKind::OpenaiCompatible
            | ProviderKind::Automatic1111
            | ProviderKind::Comfyui => Family::AnyOpenAiCompatible,
            ProviderKind::Anthropic if model.starts_with("claude-") => Family::Claude {
                older: older_claude(model),
                effort: claude_has_effort(model),
            },
            ProviderKind::Anthropic => Family::AnyAnthropic,
            ProviderKind::Gemini => Family::Gemini {
                version: gemini_version(model),
            },
        }
    }
}

fn answer(family: &Family, key: SettingKey) -> (SettingUse, Option<&'static str>) {
    let yes = (Yes, None);
    let no = |why| (No, Some(why));
    match (family, key) {
        (Family::AnyOpenAiCompatible, ContextTokens) => (Yes, Some(SET_IT_THERE_TOO)),
        (_, MaxTokens | ContextTokens) => yes,

        // https://developers.openai.com/api/docs/guides/latest-model and
        // https://learn.microsoft.com/azure/foundry/openai/how-to/reasoning
        // (21 and 5 December 2026). Temperature and top P work only with
        // thinking off, which some new models refuse.
        (Family::OpenAi { .. }, TopK | MinP | RepetitionPenalty) => no(UNKNOWN_HERE),
        (Family::OpenAi { older: true }, ReasoningEffort) => no(NOT_ADJUSTABLE),
        (Family::OpenAi { older: true }, _) => yes,
        (Family::OpenAi { older: false }, ReasoningEffort) => yes,
        (Family::OpenAi { older: false }, Stop) => no(NOT_ALLOWED),
        (Family::OpenAi { older: false }, _) => no(DECIDES_ITSELF),

        // https://openrouter.ai/docs/guides/routing/provider-selection.md
        // (21 December 2026): what a model does not know is ignored.
        (Family::OpenRouter, _) => (Maybe, Some(IF_IT_CAN)),

        // https://docs.grok.com/developers/model-capabilities/text/reasoning
        // (21 December 2026). In 4.20 the effort sets a number of agents, and
        // 4.3 has no "high".
        (Family::Grok { .. }, Temperature | TopP) => yes,
        (Family::Grok { .. }, Stop) => no(NOT_ALLOWED),
        (Family::Grok { model }, ReasoningEffort) => {
            let fixed = ["grok-2", "grok-3", "grok-4-", "grok-4.20", "grok-4.3"];
            if model == "grok-4" || fixed.iter().any(|name| model.starts_with(name)) {
                no(NOT_ADJUSTABLE)
            } else {
                yes
            }
        }
        (Family::Grok { .. }, FrequencyPenalty | PresencePenalty) => no(DECIDES_ITSELF),
        (Family::Grok { .. }, _) => no(UNKNOWN_HERE),

        // https://docs.ollama.com/api/openai-compatibility.md names neither
        // top K, min P nor the repetition penalty, LM Studio not min P
        // (https://lmstudio.ai/docs/developer/openai-compat/chat-completions).
        // llama.cpp and vLLM know them all (20 and 21 December 2026).
        (Family::AnyOpenAiCompatible, TopK | MinP | RepetitionPenalty | ReasoningEffort) => {
            (Maybe, Some(MAY_IGNORE))
        }
        (Family::AnyOpenAiCompatible, _) => yes,

        // https://platform.claude.com/docs/en/build-with-claude/effort and
        // docs/ai-services.md for the first three settings (21 December 2026).
        (
            Family::Claude { .. } | Family::AnyAnthropic,
            MinP | RepetitionPenalty | FrequencyPenalty | PresencePenalty,
        ) => no(UNKNOWN_HERE),
        (Family::Claude { effort: false, .. }, ReasoningEffort) => no(NOT_ADJUSTABLE),
        (Family::Claude { older: false, .. }, Temperature | TopP | TopK) => no(DECIDES_ITSELF),
        (Family::Claude { .. }, _) => yes,
        (Family::AnyAnthropic, ReasoningEffort) => no(NOT_ADJUSTABLE),
        (Family::AnyAnthropic, _) => yes,

        // https://docs.cloud.google.com/vertex-ai/generative-ai/docs/multimodal/content-generation-parameters
        // (19 December 2026): 3.6 and later ignore the first three and refuse
        // the penalties, and 3.5 Flash has a fixed top K.
        (Family::Gemini { .. }, MinP | RepetitionPenalty) => no(UNKNOWN_HERE),
        (Family::Gemini { .. }, Stop) => yes,
        // https://ai.google.dev/gemini-api/docs/generate-content/gemini-3
        // (1 November 2026): older ones count thinking in tokens instead.
        (Family::Gemini { version }, ReasoningEffort) => match version {
            Some((major, _)) if *major < 3 => no(NOT_ADJUSTABLE),
            _ => yes,
        },
        (Family::Gemini { version: Some(v) }, TopK) if *v == (3, 5) => no(DECIDES_ITSELF),
        (Family::Gemini { version: Some(v) }, _) if *v < (3, 6) => yes,
        (Family::Gemini { .. }, _) => no(DECIDES_ITSELF),
    }
}

/// Claude 4.6 and earlier take sampling settings. Everything since refuses
/// them, so an unknown name counts as new.
fn older_claude(model: &str) -> bool {
    claude_4(model).is_some_and(|minor| minor <= 6)
}

/// Opus since 4.5, Sonnet since 4.6 and everything from 5 on.
fn claude_has_effort(model: &str) -> bool {
    match claude_4(model) {
        None => true,
        Some(5) => model.starts_with("claude-opus"),
        Some(minor) => minor >= 6,
    }
}

/// The minor version of a Claude 4, or 0 for anything older. `None` for later
/// and unknown models.
fn claude_4(model: &str) -> Option<u32> {
    if model.starts_with("claude-3") {
        return Some(0);
    }
    let rest = ["claude-haiku-4", "claude-sonnet-4", "claude-opus-4"]
        .iter()
        .find_map(|family| model.strip_prefix(family))?;
    if rest.is_empty() {
        return Some(0);
    }
    let minor = rest.strip_prefix('-')?.split('-').next()?;
    // A date, as in claude-sonnet-4-20250514, is version 4.0.
    if minor.len() == 8 {
        return Some(0);
    }
    minor.parse().ok()
}

/// `None` for names without one, such as `gemini-flash-latest`.
fn gemini_version(model: &str) -> Option<(u32, u32)> {
    let model = model.strip_prefix("models/").unwrap_or(model);
    let version = model.strip_prefix("gemini-")?.split('-').next()?;
    let (major, minor) = version.split_once('.').unwrap_or((version, "0"));
    Some((major.parse().ok()?, minor.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::service;

    #[test]
    fn each_model_gets_only_what_it_uses() {
        use ProviderKind::{Anthropic, Gemini, OpenaiCompatible};
        const OPENAI: &str = "https://api.openai.com/v1";
        const GROK: &str = "https://api.x.ai/v1";
        let sampling = [Temperature, TopP];
        let penalties = [FrequencyPenalty, PresencePenalty];
        let effort = [ReasoningEffort];
        let list = |parts: &[&[SettingKey]]| parts.concat();
        for (kind, url, model, used) in [
            (
                OpenaiCompatible,
                OPENAI,
                "gpt-4o",
                list(&[&sampling, &penalties, &[Stop]]),
            ),
            (OpenaiCompatible, OPENAI, "gpt-6-luna", list(&[&effort])),
            (
                OpenaiCompatible,
                GROK,
                "grok-4.7",
                list(&[&sampling, &effort]),
            ),
            (OpenaiCompatible, GROK, "grok-4.3", list(&[&sampling])),
            (
                Anthropic,
                "",
                "claude-haiku-4-5",
                list(&[&sampling, &[TopK, Stop]]),
            ),
            (
                Anthropic,
                "",
                "claude-sonnet-4-20250514",
                list(&[&sampling, &[TopK, Stop]]),
            ),
            (
                Anthropic,
                "",
                "claude-opus-4-5-20251101",
                list(&[&sampling, &[TopK], &effort, &[Stop]]),
            ),
            (
                Anthropic,
                "",
                "claude-opus-4-6",
                list(&[&sampling, &[TopK], &effort, &[Stop]]),
            ),
            (Anthropic, "", "claude-opus-4-7", list(&[&effort, &[Stop]])),
            (Anthropic, "", "claude-future-9", list(&[&effort, &[Stop]])),
            (
                Gemini,
                "",
                "gemini-2.5-pro",
                list(&[&sampling, &[TopK], &penalties, &[Stop]]),
            ),
            (
                Gemini,
                "",
                "models/gemini-3.5-flash",
                list(&[&sampling, &penalties, &effort, &[Stop]]),
            ),
            (Gemini, "", "gemini-3.8-flash", list(&[&effort, &[Stop]])),
            (Gemini, "", "gemini-flash-latest", list(&[&effort, &[Stop]])),
        ] {
            let answers = service(kind, url, model).accepts().settings;
            let yes: Vec<SettingKey> = answers
                .iter()
                .filter(|answer| answer.used == Yes)
                .map(|answer| answer.key)
                .collect();
            let expected = [vec![MaxTokens, ContextTokens], used].concat();
            assert_eq!(yes, expected, "{model}");
            for answer in answers {
                assert_eq!(answer.used == Yes, answer.note.is_none(), "{model}");
            }
        }
    }

    #[test]
    fn little_thinking_is_asked_for_only_where_it_saves() {
        use ProviderKind::{Anthropic, Gemini, OpenaiCompatible};
        const OPENAI: &str = "https://api.openai.com/v1";
        const GROK: &str = "https://api.x.ai/v1";
        for (kind, url, model, saves) in [
            (OpenaiCompatible, OPENAI, "gpt-6-luna", true),
            (OpenaiCompatible, OPENAI, "gpt-5.5", true),
            // These do not think unless asked.
            (OpenaiCompatible, OPENAI, "gpt-5.4", false),
            (OpenaiCompatible, OPENAI, "gpt-5.2-2025-12-11", false),
            (OpenaiCompatible, OPENAI, "gpt-5.5-pro", false),
            (OpenaiCompatible, OPENAI, "gpt-4o", false),
            (OpenaiCompatible, OPENAI, "gpt-9", false),
            (OpenaiCompatible, GROK, "grok-4.7", true),
            (OpenaiCompatible, GROK, "grok-4.3", false),
            (Anthropic, "", "claude-sonnet-5-6", true),
            (Anthropic, "", "claude-haiku-4-5", false),
            // Every Claude that has the setting thinks more by itself.
            (Anthropic, "", "claude-future-9", true),
            (Gemini, "", "gemini-3.8-flash", true),
            (Gemini, "", "gemini-3.5-flash-lite", false),
            (Gemini, "", "gemini-2.5-pro", false),
            (Gemini, "", "gemini-flash-latest", false),
            (
                OpenaiCompatible,
                "https://openrouter.ai/api/v1",
                "openai/gpt-6-luna",
                false,
            ),
            (
                OpenaiCompatible,
                "http://localhost:11434/v1",
                "llama",
                false,
            ),
            (
                OpenaiCompatible,
                "https://api.redpill.ai/v1",
                "phala/glm-5.3-uncensored",
                true,
            ),
            (
                OpenaiCompatible,
                "https://api.redpill.ai/v1",
                "phala/deepseek-v4.1-flash-1214-uncensored",
                true,
            ),
            (
                OpenaiCompatible,
                "https://openrouter.ai/api/v1",
                "z-ai/glm-5.2",
                false,
            ),
            (
                OpenaiCompatible,
                "https://api.redpill.ai/v1",
                "openai/gpt-oss-120b",
                true,
            ),
        ] {
            assert_eq!(
                service(kind, url, model).accepts().low_saves,
                saves,
                "{model}"
            );
        }
    }

    #[test]
    fn replies_think_little_only_where_that_was_tried() {
        const REDPILL: &str = "https://api.redpill.ai/v1";
        for (url, model, low) in [
            (REDPILL, "phala/deepseek-v4.1-flash-1214-uncensored", true),
            (REDPILL, "phala/glm-5.3-uncensored", true),
            (REDPILL, "phala/glm-uncensored-latest", true),
            (REDPILL, "phala/qwen4-35b-a3b-uncensored", false),
            (REDPILL, "phala/kimi-k3", false),
            (
                "https://openrouter.ai/api/v1",
                "deepseek/deepseek-v4-pro",
                true,
            ),
            // "low" is "high" there.
            ("https://api.deepseek.com", "deepseek-v4-pro", false),
            ("http://localhost:11434/v1", "glm-5.3", false),
        ] {
            let accepts = service(ProviderKind::OpenaiCompatible, url, model).accepts();
            assert_eq!(accepts.low_for_replies, low, "{model}");
        }
    }

    #[test]
    fn it_is_known_who_thinks_without_being_asked() {
        use ProviderKind::{Anthropic, Gemini, OpenaiCompatible};
        const OPENAI: &str = "https://api.openai.com/v1";
        const GROK: &str = "https://api.x.ai/v1";
        const REDPILL: &str = "https://api.redpill.ai/v1";
        const ROUTER: &str = "https://openrouter.ai/api/v1";
        const HOME: &str = "http://localhost:11434/v1";
        for (kind, url, model, thinks) in [
            (OpenaiCompatible, OPENAI, "gpt-6-luna", true),
            (OpenaiCompatible, OPENAI, "gpt-5.4", false),
            (OpenaiCompatible, OPENAI, "gpt-4o", false),
            (OpenaiCompatible, GROK, "grok-4.7", true),
            (OpenaiCompatible, GROK, "grok-3-mini", false),
            (Anthropic, "", "claude-sonnet-5-6", true),
            (Anthropic, "", "claude-opus-4-8", false),
            (Anthropic, "", "claude-haiku-4-5", false),
            (Gemini, "", "gemini-2.5-pro", true),
            (Gemini, "", "gemini-3.5-flash-lite", false),
            (OpenaiCompatible, REDPILL, "phala/glm-5.3-uncensored", true),
            (OpenaiCompatible, REDPILL, "z-ai/glm-4.6", false),
            (OpenaiCompatible, ROUTER, "~moonshotai/kimi-latest", true),
            (OpenaiCompatible, REDPILL, "openai/gpt-oss-120b", true),
            (OpenaiCompatible, REDPILL, "qwen/qwen3.8-27b", true),
            (
                OpenaiCompatible,
                REDPILL,
                "qwen/qwen-2.5-7b-instruct",
                false,
            ),
            (OpenaiCompatible, ROUTER, "qwen/qwen3.8-max-0902", true),
            (
                OpenaiCompatible,
                ROUTER,
                "qwen/qwen3-30b-a3b-instruct-2507",
                false,
            ),
            (OpenaiCompatible, HOME, "deepseek-v4.1-flash", false),
            (OpenaiCompatible, HOME, "qwen4-35b-a3b", false),
            (OpenaiCompatible, HOME, "llama", false),
        ] {
            let accepts = service(kind, url, model).accepts();
            assert_eq!(accepts.thinks_first, thinks, "{model}");
            assert!(!accepts.can_skip_thinking, "{model}");
        }
        for (url, model) in [
            (REDPILL, "phala/deepseek-v4.1-flash-1214-uncensored"),
            (REDPILL, "phala/deepseek-flash-uncensored-latest"),
            (ROUTER, "~deepseek/deepseek-pro-latest:tee"),
            ("https://api.deepseek.com", "deepseek-v4-pro"),
            (REDPILL, "phala/qwen4-35b-a3b-uncensored"),
            (REDPILL, "phala/qwen3.8-27b-uncensored"),
            (ROUTER, "qwen/qwen4-max"),
            (ROUTER, "qwen/qwen3.8-27b:tee"),
        ] {
            let accepts = service(OpenaiCompatible, url, model).accepts();
            assert!(accepts.thinks_first && accepts.can_skip_thinking, "{model}");
        }
    }

    #[test]
    fn models_without_tools_in_our_format_are_known() {
        let tools = |url, model| {
            let accepts = service(ProviderKind::OpenaiCompatible, url, model).accepts();
            assert_eq!(accepts.tools, accepts.tools_note.is_none());
            accepts.tools
        };
        let openai = "https://api.openai.com/v1";
        assert!(!tools(openai, "gpt-6-astra"));
        assert!(!tools(openai, "gpt-6.1-sol-2026-10-01"));
        assert!(tools(openai, "gpt-9"));
        assert!(tools("https://openrouter.ai/api/v1", "openai/gpt-6-astra"));
    }

    #[test]
    fn a_local_program_may_ignore_some_settings() {
        let local = service(
            ProviderKind::OpenaiCompatible,
            "http://localhost:11434/v1",
            "llama",
        );
        for answer in local.accepts().settings {
            let unsure = [TopK, MinP, RepetitionPenalty, ReasoningEffort].contains(&answer.key);
            assert_eq!(answer.used == Maybe, unsure, "{:?}", answer.key);
            assert_ne!(answer.used, No);
            assert_eq!(
                answer.note.is_some(),
                unsure || answer.key == ContextTokens,
                "{:?}",
                answer.key
            );
        }
    }
}
