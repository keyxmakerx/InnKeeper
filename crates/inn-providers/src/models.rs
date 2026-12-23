use std::collections::HashSet;

use inn_protocol::{ModelPurpose, ProviderKind};
use serde::Serialize;
use serde_json::Value;

use crate::{Caller, HttpCall, Method, Service};

/// A model a service offers. The names come from outside, so show them as text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ModelInfo {
    /// What goes in [`Service::model`].
    pub id: String,
    pub name: String,
    /// As far as the service says. Most do not.
    pub purpose: ModelPurpose,
    /// How much it can read at once, if the service says.
    pub context_tokens: Option<u32>,
    /// Whether it can call tools, if the service says.
    pub tools: Option<bool>,
    /// It is made to copy the text out of pictures, and writes no stories. As far
    /// as its name shows.
    pub reads_scans: bool,
}

/// Asks which models a service has. It also shows whether the key works, at no
/// cost. OpenRouter's usual list is public, so this asks for the one that belongs
/// to the key. That one also leaves out what the account's own settings rule out,
/// and lists only writers unless asked for more. RedPill lists what fits the
/// same wishes as a chat, NanoGPT what its monthly plan covers, and Featherless,
/// which has tens of thousands, what the key's plan can use. Lebrel's list is
/// public too, and it lets no web page send a key with the question.
pub fn models_call(service: &Service, caller: Caller) -> HttpCall {
    let path = match service.kind {
        ProviderKind::OpenaiCompatible if service.is_at("openrouter.ai") => {
            "/models/user?output_modalities=text,decisions,image,speech"
        }
        ProviderKind::OpenaiCompatible if service.is_at("redpill.ai") => {
            if service.no_retention {
                "/models?tee=true&zdr=true"
            } else {
                "/models?tee=true"
            }
        }
        ProviderKind::OpenaiCompatible if service.is_at("nano-gpt.com") => "/models?detailed=true",
        ProviderKind::OpenaiCompatible if service.is_at("featherless.ai") => {
            "/models?all=true&available_on_current_plan=true&per_page=1000"
        }
        ProviderKind::OpenaiCompatible => "/models",
        ProviderKind::Anthropic => "/v1/models?limit=1000",
        ProviderKind::Gemini => "/models?pageSize=1000",
        ProviderKind::Automatic1111 => "/sdapi/v1/sd-models",
        ProviderKind::Comfyui => "/api/system_stats",
    };
    let url = if service.is_at("nano-gpt.com") {
        // Its usual list also has models that cost extra.
        service.subscription_url(path)
    } else {
        service.url(path)
    };
    let headers = if service.is_at("lebrel.ai") {
        Vec::new()
    } else {
        service.headers(caller)
    };
    HttpCall {
        method: Method::Get,
        url,
        headers,
        body: None,
    }
}

/// Reads the answer to [`models_call`]. `None` means it was not a model list,
/// which usually points to a wrong address. A model that is listed twice comes
/// back once, because the id names it everywhere. One that this service may not be
/// asked for is left out.
pub fn parse_models(service: &Service, body: &[u8]) -> Option<Vec<ModelInfo>> {
    let kind = service.kind;
    let body: Value = serde_json::from_slice(body).ok()?;
    let only = |id: &str, name: &str| {
        vec![ModelInfo {
            id: id.into(),
            name: name.into(),
            purpose: ModelPurpose::Pictures,
            context_tokens: None,
            tools: None,
            reads_scans: false,
        }]
    };
    if kind == ProviderKind::Automatic1111 {
        // Picking one would change the program for everybody who uses it.
        return body
            .is_array()
            .then(|| only("loaded", "The model it has loaded"));
    }
    if kind == ProviderKind::Comfyui {
        // The workflow picks the model.
        return body["system"]
            .is_object()
            .then(|| only("workflow", "A workflow"));
    }
    let (list, name, context) = match kind {
        ProviderKind::OpenaiCompatible | ProviderKind::Automatic1111 | ProviderKind::Comfyui => {
            ("data", "name", "context_length")
        }
        ProviderKind::Anthropic => ("data", "display_name", "max_input_tokens"),
        ProviderKind::Gemini => ("models", "displayName", "inputTokenLimit"),
    };
    let models = body.get(list)?.as_array()?;
    let mut seen = HashSet::new();
    Some(
        models
            .iter()
            .filter(|model| is_useful(model))
            .filter_map(|model| {
                let id = match kind {
                    ProviderKind::Gemini => model["name"].as_str()?.strip_prefix("models/")?,
                    _ => model["id"].as_str()?,
                };
                let purpose = purpose(id, model);
                let fits = service.model_takes(id, purpose);
                (fits && seen.insert(id)).then(|| ModelInfo {
                    id: id.to_owned(),
                    name: model[name].as_str().unwrap_or(id).to_owned(),
                    purpose,
                    context_tokens: model[context].as_u64().and_then(|n| n.try_into().ok()),
                    tools: tools(model),
                    reads_scans: reads_scans(id),
                })
            })
            .collect(),
    )
}

/// Only OpenRouter and RedPill tell what comes out of a model, the main thing
/// first. For the rest, a name such as `gpt-image-2` is the best sign there is.
/// People can change it.
fn purpose(id: &str, model: &Value) -> ModelPurpose {
    let comes_out = model["architecture"]["output_modalities"][0].as_str();
    match comes_out.or_else(|| model["output_modalities"][0].as_str()) {
        Some("decisions") => ModelPurpose::Decisions,
        Some("image") => ModelPurpose::Pictures,
        Some("speech") => ModelPurpose::Speech,
        None if id.contains("-image") => ModelPurpose::Pictures,
        None if id.contains("tts") || id.contains("kokoro") => ModelPurpose::Speech,
        _ => ModelPurpose::Chat,
    }
}

/// OpenRouter and RedPill list what a request may contain, and NanoGPT and
/// Featherless what a model can do. The rest do not say.
fn tools(model: &Value) -> Option<bool> {
    if let Some(parameters) = model["supported_parameters"].as_array() {
        return Some(parameters.iter().any(|parameter| parameter == "tools"));
    }
    model["capabilities"]["tool_calling"]
        .as_bool()
        .or_else(|| model["features"]["tool_use"].as_bool())
}

/// No list says it, so this goes by names such as `glm-ocr` and `ovisocr3`, and
/// not by a word that only has these letters in it.
fn reads_scans(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    id.split(|letter: char| !letter.is_ascii_alphanumeric())
        .any(|part| {
            part.trim_end_matches(|letter: char| letter.is_ascii_digit())
                .ends_with("ocr")
        })
}

/// Gemini lists embedding models beside the others, and OpenRouter those that
/// answer hours later. RedPill's list has some that only listen or compare. The
/// rest do not say.
fn is_useful(model: &Value) -> bool {
    let later = model["id"]
        .as_str()
        .is_some_and(|id| id.ends_with(":batch"));
    let other = model["output_modalities"][0]
        .as_str()
        .is_some_and(|kind| !["text", "image", "decisions", "speech"].contains(&kind));
    !later
        && !other
        && model["supportedGenerationMethods"]
            .as_array()
            .is_none_or(|methods| methods.iter().any(|method| method == "generateContent"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::service;

    fn info(id: &str, name: &str, context_tokens: Option<u32>) -> ModelInfo {
        ModelInfo {
            id: id.into(),
            name: name.into(),
            purpose: ModelPurpose::Chat,
            context_tokens,
            tools: None,
            reads_scans: false,
        }
    }

    fn parse_models(kind: ProviderKind, body: &[u8]) -> Option<Vec<ModelInfo>> {
        super::parse_models(&service(kind, "https://llm.example/v1", ""), body)
    }

    #[test]
    fn all_three_lists_read_the_same() {
        let local = br#"{"object":"list","data":[{"id":"llama3.2:latest","object":"model","created":1,"owned_by":"library"}]}"#;
        assert_eq!(
            parse_models(ProviderKind::OpenaiCompatible, local).unwrap(),
            [info("llama3.2:latest", "llama3.2:latest", None)]
        );
        let router = br#"{"data":[{"id":"a/b","name":"A: B","context_length":131072}]}"#;
        assert_eq!(
            parse_models(ProviderKind::OpenaiCompatible, router).unwrap(),
            [info("a/b", "A: B", Some(131_072))]
        );
        let claude = br#"{"data":[{"type":"model","id":"claude-opus-5-6","display_name":"Claude Opus 5.6","max_input_tokens":1000000}],"has_more":false}"#;
        assert_eq!(
            parse_models(ProviderKind::Anthropic, claude).unwrap(),
            [info("claude-opus-5-6", "Claude Opus 5.6", Some(1_000_000))]
        );
        let gemini = br#"{"models":[
            {"name":"models/gemini-3.8-flash","displayName":"Gemini 3.8 Flash","inputTokenLimit":1048576,"supportedGenerationMethods":["generateContent","countTokens"]},
            {"name":"models/embedding","displayName":"Embedding","supportedGenerationMethods":["embedContent"]}]}"#;
        assert_eq!(
            parse_models(ProviderKind::Gemini, gemini).unwrap(),
            [info(
                "gemini-3.8-flash",
                "Gemini 3.8 Flash",
                Some(1_048_576)
            )]
        );
    }

    #[test]
    fn a_model_listed_twice_comes_back_once() {
        let twice = br#"{"data":[{"id":"small","name":"Small"},{"id":"large"},{"id":"small"}]}"#;
        assert_eq!(
            parse_models(ProviderKind::OpenaiCompatible, twice).unwrap(),
            [info("small", "Small", None), info("large", "large", None)]
        );
    }

    #[test]
    fn what_a_model_is_for_is_told_apart() {
        let router = br#"{"data":[
            {"id":"a/b","architecture":{"output_modalities":["text"]}},
            {"id":"a/c","architecture":{"output_modalities":["decisions"]}},
            {"id":"a/d","architecture":{"output_modalities":["image","text"]}},
            {"id":"a/d:batch","architecture":{"output_modalities":["image"]}},
            {"id":"a/auto","architecture":{"output_modalities":["text","image"]}},
            {"id":"gpt-image-2"},
            {"id":"a/e","output_modalities":["image"]},
            {"id":"a/f","output_modalities":["embeddings"]}]}"#;
        let models = parse_models(ProviderKind::OpenaiCompatible, router).unwrap();
        let purposes: Vec<_> = models.iter().map(|model| model.purpose).collect();
        assert_eq!(
            purposes,
            [
                ModelPurpose::Chat,
                ModelPurpose::Decisions,
                ModelPurpose::Pictures,
                ModelPurpose::Chat,
                ModelPurpose::Pictures,
                ModelPurpose::Pictures,
            ]
        );
        // The program shows its folders there, which nobody needs to see.
        let list = br#"[{"title":"a","filename":"/home/wren/a.safetensors"}]"#;
        let models = parse_models(ProviderKind::Automatic1111, list).unwrap();
        assert_eq!((models.len(), models[0].id.as_str()), (1, "loaded"));
    }

    #[test]
    fn what_can_use_tools_is_known_where_the_service_says_so() {
        let list = br#"{"data":[
            {"id":"a","supported_parameters":["temperature","tools"]},
            {"id":"b","supported_parameters":["temperature"]},
            {"id":"c","capabilities":{"vision":false,"tool_calling":true}},
            {"id":"d","capabilities":{"tool_calling":false}},
            {"id":"e","features":{"tool_use":true}},
            {"id":"f","features":{}},
            {"id":"g"}]}"#;
        let models = parse_models(ProviderKind::OpenaiCompatible, list).unwrap();
        let tools: Vec<_> = models.iter().map(|model| model.tools).collect();
        let (yes, no) = (Some(true), Some(false));
        assert_eq!(tools, [yes, no, yes, no, yes, None, None]);
    }

    #[test]
    fn a_model_that_only_copies_text_is_known_by_its_name() {
        for id in [
            "xiaomi/xiaomi-ocr-0",
            "z-ai/glm-ocr",
            "paddlepaddle/paddleocr-vl-1.6",
            "ath-maas/ovisocr3",
            "allenai/olmOCR-2-7b",
        ] {
            assert!(reads_scans(id), "{id}");
        }
        for id in ["a/socrates-70b", "a/mediocre-7b", "qwen/qwen3-vl-30b"] {
            assert!(!reads_scans(id), "{id}");
        }
    }

    #[test]
    fn what_may_not_be_asked_for_is_not_listed() {
        let list = br#"{"data":[{"id":"a/b"},{"id":"a/b:online"},{"id":"a-image"}]}"#;
        let ids = |url: &str| -> Vec<String> {
            let service = service(ProviderKind::OpenaiCompatible, url, "");
            let models = super::parse_models(&service, list).unwrap();
            models.into_iter().map(|model| model.id).collect()
        };
        assert_eq!(ids("https://api.nano-gpt.com/api/v1"), ["a/b"]);
        assert_eq!(ids("https://openrouter.ai/api/v1"), ["a/b", "a-image"]);
        assert_eq!(ids("https://wise.hemmingway.io/v1"), ["a/b", "a/b:online"]);
        assert_eq!(ids("https://api.redpill.ai/v1"), ["a/b", "a/b:online"]);
        assert_eq!(ids("https://llm.example/v1").len(), 3);
        assert!(ids("https://attested.lebrel.ai/v1").is_empty());
    }

    #[test]
    fn something_else_is_not_an_empty_list() {
        for body in [&b"<html>"[..], b"{}", b"{\"data\":3}"] {
            assert_eq!(parse_models(ProviderKind::OpenaiCompatible, body), None);
        }
    }

    #[test]
    fn the_list_is_asked_for_with_the_key() {
        let claude = service(ProviderKind::Anthropic, "https://api.anthropic.com/", "");
        let call = models_call(&claude, Caller::Server);
        assert_eq!(
            call.url.expose(),
            "https://api.anthropic.com/v1/models?limit=1000"
        );
        assert!(call.headers.iter().any(|(name, _)| *name == "x-api-key"));
        let lebrel = "https://attested.lebrel.ai/v1";
        let lebrel = service(ProviderKind::OpenaiCompatible, lebrel, "");
        assert!(models_call(&lebrel, Caller::Browser).headers.is_empty());
    }

    #[test]
    fn some_services_are_asked_only_for_what_fits() {
        let asked = |url: &str, no_retention| {
            let mut service = service(ProviderKind::OpenaiCompatible, url, "");
            service.no_retention = no_retention;
            models_call(&service, Caller::Browser).url.expose().clone()
        };
        let redpill = "https://api.redpill.ai/v1";
        assert_eq!(
            asked(redpill, true),
            format!("{redpill}/models?tee=true&zdr=true")
        );
        // It answers `zdr=false` with an error.
        assert_eq!(asked(redpill, false), format!("{redpill}/models?tee=true"));
        assert_eq!(
            asked("https://api.nano-gpt.com/api/v1", true),
            "https://api.nano-gpt.com/api/subscription/v1/models?detailed=true"
        );
        assert_eq!(
            asked("https://api.featherless.ai/v1", true),
            "https://api.featherless.ai/v1/models?all=true&available_on_current_plan=true&per_page=1000"
        );
        assert_eq!(
            asked("https://llm.example/v1", true),
            "https://llm.example/v1/models"
        );
    }
}
