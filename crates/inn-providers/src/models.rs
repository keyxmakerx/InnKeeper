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
}

/// Asks which models a service has. It also shows whether the key works, at no
/// cost. OpenRouter's usual list is public, so this asks for the one that belongs
/// to the key. That one also leaves out what the account's own settings rule out,
/// and lists only writers unless asked for more.
pub fn models_call(service: &Service, caller: Caller) -> HttpCall {
    let path = match service.kind {
        ProviderKind::OpenaiCompatible if service.is_at("openrouter.ai") => {
            "/models/user?output_modalities=text,decisions,image"
        }
        ProviderKind::OpenaiCompatible => "/models",
        ProviderKind::Anthropic => "/v1/models?limit=1000",
        ProviderKind::Gemini => "/models?pageSize=1000",
        ProviderKind::Automatic1111 => "/sdapi/v1/sd-models",
        ProviderKind::Comfyui => "/api/system_stats",
    };
    HttpCall {
        method: Method::Get,
        url: service.url(path),
        headers: service.headers(caller),
        body: None,
    }
}

/// Reads the answer to [`models_call`]. `None` means it was not a model list,
/// which usually points to a wrong address. A model that is listed twice comes
/// back once, because the id names it everywhere.
pub fn parse_models(kind: ProviderKind, body: &[u8]) -> Option<Vec<ModelInfo>> {
    let body: Value = serde_json::from_slice(body).ok()?;
    let only = |id: &str, name: &str| {
        vec![ModelInfo {
            id: id.into(),
            name: name.into(),
            purpose: ModelPurpose::Pictures,
            context_tokens: None,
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
                seen.insert(id).then(|| ModelInfo {
                    id: id.to_owned(),
                    name: model[name].as_str().unwrap_or(id).to_owned(),
                    purpose: purpose(id, model),
                    context_tokens: model[context].as_u64().and_then(|n| n.try_into().ok()),
                })
            })
            .collect(),
    )
}

/// Only OpenRouter tells what comes out of a model, the main thing first. For
/// the rest, a name such as `gpt-image-2` is the best sign there is. People can
/// change it.
fn purpose(id: &str, model: &Value) -> ModelPurpose {
    match model["architecture"]["output_modalities"][0].as_str() {
        Some("decisions") => ModelPurpose::Decisions,
        Some("image") => ModelPurpose::Pictures,
        None if id.contains("-image") => ModelPurpose::Pictures,
        _ => ModelPurpose::Chat,
    }
}

/// Gemini lists embedding models beside the others, and OpenRouter those that
/// answer hours later. The rest do not say.
fn is_useful(model: &Value) -> bool {
    let later = model["id"]
        .as_str()
        .is_some_and(|id| id.ends_with(":batch"));
    !later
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
        }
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
            {"id":"gpt-image-2"}]}"#;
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
            ]
        );
        // The program shows its folders there, which nobody needs to see.
        let list = br#"[{"title":"a","filename":"/home/wren/a.safetensors"}]"#;
        let models = parse_models(ProviderKind::Automatic1111, list).unwrap();
        assert_eq!((models.len(), models[0].id.as_str()), (1, "loaded"));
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
    }
}
