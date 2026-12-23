use base64::{Engine, prelude::BASE64_STANDARD};
use inn_protocol::{ModelPurpose, Private, ProviderKind};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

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
    /// offers that choice (OpenRouter, RedPill, NanoGPT, Lebrel). It makes some models
    /// unavailable. The relay always sets it.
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

impl Service {
    pub(crate) fn url(&self, path: &str) -> Private<String> {
        let base = self.base_url.expose().trim().trim_end_matches('/');
        Private::new(format!("{base}{path}"))
    }

    /// For what NanoGPT keeps apart for its monthly plan.
    pub(crate) fn subscription_url(&self, path: &str) -> Private<String> {
        let url = self.url(path);
        let url = url.expose();
        url.replacen("/api/v1/", "/api/subscription/v1/", 1).into()
    }

    pub(crate) fn headers(&self, caller: Caller) -> Vec<(&'static str, Private<String>)> {
        let mut headers = Vec::new();
        let key = self.key.as_ref().map(|key| key.expose().trim());
        if let Some(key) = key.filter(|key| !key.is_empty()) {
            headers.push(match self.kind {
                // What AUTOMATIC1111 itself takes, and most proxies in front of ComfyUI.
                // Others have a plain key.
                ProviderKind::Automatic1111 | ProviderKind::Comfyui if key.contains(':') => (
                    "authorization",
                    format!("Basic {}", BASE64_STANDARD.encode(key)),
                ),
                ProviderKind::OpenaiCompatible
                | ProviderKind::Automatic1111
                | ProviderKind::Comfyui => ("authorization", format!("Bearer {key}")),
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

    /// Whether its language is one that may be used there. The services that pass
    /// text on read [`Service::routing`] in the OpenAI format only, so in another one
    /// the wish would go unheard. Hemmingway describes no other format.
    pub fn listens(&self) -> bool {
        let one_format = [
            "openrouter.ai",
            "redpill.ai",
            "nano-gpt.com",
            "hemmingway.io",
        ];
        self.kind == ProviderKind::OpenaiCompatible
            || !one_format.into_iter().any(|host| self.is_at(host))
    }

    /// Whether anything of this kind may be sent to the model. Every request with
    /// a user's text is built only if so.
    pub fn takes(&self, purpose: ModelPurpose) -> bool {
        self.model_takes(self.model.expose(), purpose)
    }

    pub(crate) fn model_takes(&self, model: &str, purpose: ModelPurpose) -> bool {
        if !self.kind.serves(purpose) || !self.listens() {
            return false;
        }
        // NanoGPT says that its promises do not hold for pictures. The others do not
        // say that they do, and none says so of reading aloud.
        let only_text = ["redpill.ai", "nano-gpt.com", "lebrel.ai", "hemmingway.io"];
        let other = matches!(purpose, ModelPurpose::Pictures | ModelPurpose::Speech);
        if other && only_text.into_iter().any(|host| self.is_at(host)) {
            return false;
        }
        // Lebrel runs only these itself. Others go to companies that may store text,
        // and no request can ask them not to.
        if self.no_retention && self.is_at("lebrel.ai") {
            return model.starts_with("lebrel/");
        }
        // These endings store the conversation, or send it to a search company.
        let model = model.to_ascii_lowercase();
        let shares = model.contains(":memory") || model.contains(":online");
        let heeded = self.is_at("nano-gpt.com") || self.is_at("openrouter.ai");
        !(self.no_retention && shares && heeded)
    }

    /// What a chat says about who may answer it, for the services that pass
    /// text on to others. A service that has nobody who fits refuses, and nothing
    /// may ask it again without this.
    pub(crate) fn routing(&self) -> Option<Value> {
        let keep_nothing = self.no_retention;
        if self.is_at("openrouter.ai") {
            keep_nothing.then(|| json!({ "zdr": true, "data_collection": "deny" }))
        } else if self.is_at("redpill.ai") {
            // Its protected hardware says nothing about what is kept, so it takes both.
            Some(if keep_nothing {
                json!({ "aci_verified": true, "zdr": true })
            } else {
                json!({ "aci_verified": true })
            })
        } else if self.is_at("nano-gpt.com") {
            // Naming companies, or `data_collection` alone, would cost extra or fail.
            keep_nothing.then(|| json!({ "zdr": true }))
        } else {
            None
        }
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
    fn nothing_goes_where_the_wish_to_keep_nothing_is_not_heard() {
        use ModelPurpose::{Chat, Decisions, Pictures};
        use ProviderKind::{Anthropic, Automatic1111, Comfyui, Gemini, OpenaiCompatible};
        for url in [
            "https://openrouter.ai/api",
            "https://api.redpill.ai",
            "https://api.nano-gpt.com/api",
            "https://wise.hemmingway.io",
        ] {
            for kind in [Anthropic, Gemini, Automatic1111, Comfyui] {
                for no_retention in [true, false] {
                    let mut service = service(kind, url, "m");
                    service.no_retention = no_retention;
                    assert!(!service.listens(), "{url} {kind:?}");
                    for purpose in [Chat, Pictures, Decisions] {
                        assert!(!service.takes(purpose), "{url} {kind:?} {purpose:?}");
                    }
                }
            }
            let service = service(OpenaiCompatible, url, "m");
            assert!(service.takes(Chat) && service.takes(Decisions), "{url}");
            assert_eq!(service.takes(Pictures), url.contains("openrouter"), "{url}");
        }
        let claude = service(Anthropic, "https://api.anthropic.com", "m");
        assert!(claude.takes(Chat) && !claude.takes(Pictures));
    }

    #[test]
    fn models_that_share_the_text_need_the_switch_off() {
        let takes = |url: &str, model: &str, no_retention| {
            let mut service = service(ProviderKind::OpenaiCompatible, url, model);
            service.no_retention = no_retention;
            service.takes(ModelPurpose::Chat)
        };
        let nano = "https://api.nano-gpt.com/api/v1";
        for model in [
            "a/b:memory",
            "a/b:Memory-7",
            "a/b:online",
            "a/b:online:memory",
        ] {
            assert!(!takes(nano, model, true), "{model}");
            assert!(takes(nano, model, false), "{model}");
        }
        assert!(takes(nano, "a/memory:thinking", true));
        let router = "https://openrouter.ai/api/v1";
        for model in ["a/b:online", "a/b:Online", "a/b:free:online"] {
            assert!(!takes(router, model, true), "{model}");
            assert!(takes(router, model, false), "{model}");
        }
        assert!(takes(router, "a/b:free", true));
        let lebrel = "https://attested.lebrel.ai/v1";
        assert!(takes(lebrel, "lebrel/a", true));
        for model in ["a/b", "a/lebrel/b", " lebrel/a", "lebrel", ""] {
            assert!(!takes(lebrel, model, true), "{model}");
            assert!(takes(lebrel, model, false), "{model}");
        }
        assert!(takes("https://llm.example/v1", "a/b:memory", true));
    }

    #[test]
    fn nothing_about_a_service_prints() {
        let service = service(ProviderKind::Gemini, "https://MARKER.example", "MARKER");
        let call = crate::models_call(&service, Caller::Browser);
        let printed = format!("{service:?} {call:?}");
        assert!(!printed.contains("MARKER") && !printed.contains("sk-test"));
    }
}
