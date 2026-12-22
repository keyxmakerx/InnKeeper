use inn_protocol::{Private, ProviderKind};
use serde::{Deserialize, Serialize};

/// Where to send a request, and as whom. An address, a key and even a model
/// name say something about their owner, so none of them print.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Service {
    pub kind: ProviderKind,
    /// The part before `/chat/completions`, `/v1/messages` or `/models/…`, such
    /// as `https://openrouter.ai/api/v1` or `https://api.anthropic.com`.
    pub base_url: Private<String>,
    /// Models on the user's own computer often need none.
    pub key: Option<Private<String>>,
    pub model: Private<String>,
    /// Use only endpoints that promise to keep nothing, where the service
    /// offers that choice (OpenRouter). It makes some models unavailable. The
    /// relay always sets it.
    pub no_retention: bool,
}

/// Who sends the request. Anthropic wants browsers to say so.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caller {
    Server,
    Browser,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Method {
    #[serde(rename = "GET")]
    Get,
    #[serde(rename = "POST")]
    Post,
}

/// A request ready to send. Redirects must not be followed: they would carry
/// the key and the text to an address nobody approved.
#[derive(Debug, Clone, Serialize)]
pub struct HttpCall {
    pub method: Method,
    pub url: Private<String>,
    pub headers: Vec<(&'static str, Private<String>)>,
    pub body: Option<Private<String>>,
}

/// Settings a model refuses outright are left out of its requests. Screens use
/// this to say so instead of showing a control that does nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Accepts {
    /// `temperature` and `top_p`.
    pub sampling: bool,
    pub stop: bool,
}

impl Service {
    pub fn accepts(&self) -> Accepts {
        let model = self.model.expose().as_str();
        match self.kind {
            ProviderKind::Anthropic => Accepts {
                sampling: !model.starts_with("claude-") || older_claude(model),
                stop: true,
            },
            // Reasoning models answer 400 to these. The older families are a
            // closed list, so unknown names count as reasoning models.
            ProviderKind::OpenaiCompatible if self.is_at("api.openai.com") => {
                let name = model.strip_prefix("ft:").unwrap_or(model);
                let older = ["gpt-3.5", "gpt-4", "chatgpt-"]
                    .iter()
                    .any(|family| name.starts_with(family));
                Accepts {
                    sampling: older,
                    stop: older,
                }
            }
            ProviderKind::OpenaiCompatible | ProviderKind::Gemini => Accepts {
                sampling: true,
                stop: true,
            },
        }
    }

    pub(crate) fn url(&self, path: &str) -> Private<String> {
        let base = self.base_url.expose().trim().trim_end_matches('/');
        Private::new(format!("{base}{path}"))
    }

    pub(crate) fn headers(&self, caller: Caller) -> Vec<(&'static str, Private<String>)> {
        let mut headers = Vec::new();
        let key = self.key.as_ref().map(|key| key.expose().trim());
        if let Some(key) = key.filter(|key| !key.is_empty()) {
            headers.push(match self.kind {
                ProviderKind::OpenaiCompatible => ("authorization", format!("Bearer {key}")),
                ProviderKind::Anthropic => ("x-api-key", key.to_owned()),
                // Never in the address, where proxies would log it.
                ProviderKind::Gemini => ("x-goog-api-key", key.to_owned()),
            });
        }
        if self.kind == ProviderKind::Anthropic {
            // 2026-10-21 refuses sampling settings for every model. This
            // version still takes them for the models that support them.
            headers.push(("anthropic-version", "2023-06-01".into()));
            if caller == Caller::Browser {
                headers.push(("anthropic-dangerous-direct-browser-access", "true".into()));
            }
        }
        headers
            .into_iter()
            .map(|(name, value)| (name, Private::new(value)))
            .collect()
    }

    /// Whether the address is this host or a name below it.
    pub(crate) fn is_at(&self, host: &str) -> bool {
        let url = self.base_url.expose().trim().to_ascii_lowercase();
        let rest = url.split_once("://").map_or(url.as_str(), |(_, rest)| rest);
        let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
        let name = authority.rsplit('@').next().unwrap_or_default();
        let name = name.split(':').next().unwrap_or_default();
        // A dot at the end names the same computer.
        let name = name.strip_suffix('.').unwrap_or(name);
        name.strip_suffix(host)
            .is_some_and(|before| before.is_empty() || before.ends_with('.'))
    }
}

/// Claude 4.6 and earlier take sampling settings. Everything since refuses
/// them, so an unknown name counts as new.
fn older_claude(model: &str) -> bool {
    if model.starts_with("claude-3") {
        return true;
    }
    ["claude-haiku-4", "claude-sonnet-4", "claude-opus-4"]
        .iter()
        .filter_map(|family| model.strip_prefix(family))
        .any(|rest| {
            let minor = rest.strip_prefix('-').and_then(|r| r.split('-').next());
            match minor {
                None => rest.is_empty(),
                // A date, as in claude-sonnet-4-20250514, is version 4.0.
                Some(minor) => minor.len() == 8 || matches!(minor, "0" | "1" | "5" | "6"),
            }
        })
}

#[cfg(test)]
pub(crate) fn service(kind: ProviderKind, base_url: &str, model: &str) -> Service {
    Service {
        kind,
        base_url: base_url.to_owned().into(),
        key: Some("sk-test".to_owned().into()),
        model: model.to_owned().into(),
        no_retention: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts_are_matched_whole() {
        let at =
            |url: &str| service(ProviderKind::OpenaiCompatible, url, "m").is_at("openrouter.ai");
        for yes in [
            "https://openrouter.ai/api/v1",
            "https://OpenRouter.ai:443/api/v1",
            "https://www.openrouter.ai",
            "https://user@openrouter.ai/",
            "https://openrouter.ai./api/v1",
        ] {
            assert!(at(yes), "{yes}");
        }
        for no in [
            "https://notopenrouter.ai/v1",
            "https://openrouter.ai.example/v1",
            "https://example.com/openrouter.ai",
            "https://openrouter.ai@example.com/",
        ] {
            assert!(!at(no), "{no}");
        }
    }

    #[test]
    fn sampling_goes_only_to_models_that_take_it() {
        for (kind, url, model, sampling) in [
            (ProviderKind::Anthropic, "", "claude-haiku-4-5", true),
            (
                ProviderKind::Anthropic,
                "",
                "claude-sonnet-4-20250514",
                true,
            ),
            (ProviderKind::Anthropic, "", "claude-opus-4-6", true),
            (ProviderKind::Anthropic, "", "claude-opus-4-7", false),
            (ProviderKind::Anthropic, "", "claude-opus-5-6", false),
            (ProviderKind::Anthropic, "", "claude-haiku-5-5", false),
            (ProviderKind::Anthropic, "", "claude-future-9", false),
            (
                ProviderKind::OpenaiCompatible,
                "https://api.openai.com/v1",
                "gpt-4o",
                true,
            ),
            (
                ProviderKind::OpenaiCompatible,
                "https://api.openai.com/v1",
                "gpt-6-luna",
                false,
            ),
            (
                ProviderKind::OpenaiCompatible,
                "http://localhost:11434/v1",
                "gpt-oss",
                true,
            ),
            (ProviderKind::Gemini, "", "gemini-3.8-flash", true),
        ] {
            let accepts = service(kind, url, model).accepts();
            assert_eq!(accepts.sampling, sampling, "{model}");
        }
    }

    #[test]
    fn nothing_about_a_service_prints() {
        let service = service(ProviderKind::Gemini, "https://MARKER.example", "MARKER");
        let call = crate::models_call(&service, Caller::Browser);
        let printed = format!("{service:?} {call:?}");
        assert!(!printed.contains("MARKER") && !printed.contains("sk-test"));
    }
}
