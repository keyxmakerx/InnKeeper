//! `/audio/speech`: text in, sound out. Spoken by OpenAI, OpenRouter, our own
//! voice helper and most programs that read aloud at home.

use std::collections::HashSet;

use inn_protocol::{ModelPurpose, Private, SpeakingVoice, Utterance, Voices};
use serde_json::{Value, json};

use crate::{Caller, HttpCall, Method, Service};

/// Half of what the strictest service takes.
const LONGEST_TEXT: usize = 2_000;
const LONGEST_NAME: usize = 100;
const MOST_VOICES: usize = 2_000;

/// Whether this can be asked, as [`Utterance`] describes it.
pub fn speech_fits(utterance: &Utterance) -> bool {
    let (text, voice) = (utterance.text.expose(), utterance.voice.expose());
    !text.trim().is_empty()
        && text.chars().count() <= LONGEST_TEXT
        && is_name(voice)
        && (0.5..=2.0).contains(&utterance.speed)
}

fn is_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.chars().count() <= LONGEST_NAME
        && !name.chars().any(char::is_control)
}

/// `None` if the service may not have it, see [`Service::takes`].
pub fn speech_call(service: &Service, utterance: &Utterance, caller: Caller) -> Option<HttpCall> {
    if !service.takes(ModelPurpose::Speech) {
        return None;
    }
    let mut body = json!({
        "model": service.model.expose(),
        "input": utterance.text.expose(),
        "voice": utterance.voice.expose(),
        // Nearly all have it, and it is small enough for a phone.
        "response_format": "mp3",
    });
    // Some models refuse any other pace, so the usual one is not mentioned.
    if (utterance.speed - 1.0).abs() > 0.001 {
        body["speed"] = json!(utterance.speed);
    }
    if let Some(routing) = service.routing() {
        body["provider"] = routing;
    }
    let mut headers = service.headers(caller);
    headers.push(("content-type", Private::new("application/json".to_owned())));
    Some(HttpCall {
        method: Method::Post,
        url: service.url("/audio/speech"),
        headers,
        body: Some(body.to_string().into()),
    })
}

/// Asks which voices a model has. OpenAI's format has no such question, but the
/// programs that read aloud at home agree on one.
pub fn voices_call(service: &Service, caller: Caller) -> Option<HttpCall> {
    if !service.takes(ModelPurpose::Speech) {
        return None;
    }
    let model = service.model.expose();
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_./:".contains(c);
    let url = if !service.is_at("openrouter.ai") {
        service.url("/audio/voices")
    } else if model.chars().all(plain) && !model.contains("..") {
        service.url(&format!("/audio/speech/models/{model}"))
    } else {
        return None;
    };
    Some(HttpCall {
        method: Method::Get,
        url,
        headers: service.headers(caller),
        body: None,
    })
}

/// Reads the answer to [`voices_call`]. Without a list that we know, it is empty.
pub fn read_voices(body: &[u8]) -> Voices {
    let answer: Value = serde_json::from_slice(body).unwrap_or_default();
    let mut seen = HashSet::new();
    let voices = voice_list(&answer)
        .into_iter()
        .flatten()
        .filter_map(read_voice)
        .filter(|voice| seen.insert(voice.id.clone()))
        .take(MOST_VOICES)
        .collect();
    let mixes = answer["mixes"].as_bool().unwrap_or_default();
    Voices { voices, mixes }
}

fn voice_list(answer: &Value) -> Option<&Vec<Value>> {
    let model = answer.get("data").unwrap_or(answer);
    answer["voices"]
        .as_array()
        // OpenRouter, for one model.
        .or_else(|| {
            model["output_modalities"]
                .as_array()?
                .iter()
                .find_map(|kind| kind["supported_parameters"]["voice"]["values"].as_array())
        })
}

fn read_voice(voice: &Value) -> Option<SpeakingVoice> {
    let field = |names: &[&str]| {
        let mut found = names.iter().filter_map(|name| voice[*name].as_str());
        found.find(|text| is_name(text)).map(str::to_owned)
    };
    let id = match voice.as_str() {
        Some(id) => is_name(id).then(|| id.to_owned()),
        None => field(&["id", "voice_id", "name"]),
    }?;
    Some(SpeakingVoice {
        name: field(&["name"]).unwrap_or_else(|| id.clone()),
        language: field(&["language"]),
        id,
    })
}

/// Whether an answer begins like a sound. A failure that came as a good answer,
/// or a page of a proxy, never reaches whoever plays it.
pub fn is_sound(file: &[u8]) -> bool {
    match file {
        [b'I', b'D', b'3', ..] | [b'O', b'g', b'g', b'S', ..] | [b'f', b'L', b'a', b'C', ..] => {
            true
        }
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'A',
            b'V',
            b'E',
            ..,
        ] => true,
        // MP3 and AAC without a head: eleven bits that are all set.
        [0xff, second, ..] => second & 0xe0 == 0xe0 && *second != 0xff,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use inn_protocol::ProviderKind::{Anthropic, OpenaiCompatible};

    use super::*;
    use crate::service::service;

    fn say(text: &str, voice: &str, speed: f32) -> Utterance {
        Utterance {
            text: text.to_owned().into(),
            voice: voice.to_owned().into(),
            speed,
        }
    }

    fn body(url: &str, speed: f32) -> Value {
        let service = service(OpenaiCompatible, url, "kokoro");
        let call = speech_call(&service, &say("Hello.", "af_heart", speed), Caller::Server);
        let call = call.unwrap();
        assert!(call.url.expose().ends_with("/audio/speech"));
        serde_json::from_str(call.body.unwrap().expose()).unwrap()
    }

    #[test]
    fn a_request_says_only_what_is_needed() {
        let plain = json!({
            "model": "kokoro", "input": "Hello.", "voice": "af_heart", "response_format": "mp3",
        });
        assert_eq!(body("http://voices.example/v1", 1.0), plain);
        assert_eq!(body("http://voices.example/v1", 1.5)["speed"], 1.5);
        let routed = body("https://openrouter.ai/api/v1", 1.0);
        assert_eq!(routed["provider"]["zdr"], true);
    }

    #[test]
    fn nothing_goes_where_no_promise_covers_it() {
        for (kind, url) in [
            (OpenaiCompatible, "https://api.nano-gpt.com/api/v1"),
            (OpenaiCompatible, "https://api.redpill.ai/v1"),
            (Anthropic, "https://api.anthropic.com"),
        ] {
            let service = service(kind, url, "m");
            let said = speech_call(&service, &say("Hello.", "v", 1.0), Caller::Server);
            assert!(said.is_none() && voices_call(&service, Caller::Server).is_none());
        }
    }

    #[test]
    fn only_what_can_be_said_fits() {
        assert!(speech_fits(&say(
            &"é".repeat(2_000),
            "af_heart+bf_emma",
            0.5
        )));
        for wrong in [
            say(" \n", "v", 1.0),
            say(&"a".repeat(2_001), "v", 1.0),
            say("a", "", 1.0),
            say("a", "v\n", 1.0),
            say("a", &"v".repeat(101), 1.0),
            say("a", "v", 2.1),
            say("a", "v", f32::NAN),
        ] {
            assert!(!speech_fits(&wrong));
        }
    }

    #[test]
    fn voices_are_read_in_every_known_form() {
        let ids = |body: Value| -> Vec<String> {
            let voices = read_voices(body.to_string().as_bytes()).voices;
            voices.into_iter().map(|voice| voice.id).collect()
        };
        assert_eq!(ids(json!({ "voices": ["a", "b", "a", "", 3] })), ["a", "b"]);
        assert_eq!(
            ids(json!({ "voices": [{ "voice_id": "a" }, { "name": "b" }] })),
            ["a", "b"]
        );
        let model = json!({ "output_modalities": [
            { "supported_parameters": { "voice": { "type": "enum", "values": ["a"] } } },
        ] });
        assert_eq!(ids(json!({ "data": model })), ["a"]);
        assert_eq!(ids(model), ["a"]);
        assert!(ids(json!({ "error": "no" })).is_empty());
        assert_eq!(read_voices(b"<html>"), Voices::default());

        let ours = json!({ "mixes": true, "voices": [
            { "id": "bf_emma", "name": "Emma", "language": "en-GB" },
        ] });
        let ours = read_voices(ours.to_string().as_bytes());
        assert!(ours.mixes);
        assert_eq!(ours.voices[0].language.as_deref(), Some("en-GB"));
    }

    #[test]
    fn openrouter_is_asked_about_one_model() {
        let ask = |model: &str| {
            let service = service(OpenaiCompatible, "https://openrouter.ai/api/v1", model);
            voices_call(&service, Caller::Server).map(|call| call.url.expose().to_owned())
        };
        let url = "https://openrouter.ai/api/v1/audio/speech/models/a/b-1";
        assert_eq!(ask("a/b-1").unwrap(), url);
        assert!(ask("a/../../keys").is_none() && ask("a?b").is_none());
    }

    #[test]
    fn a_page_is_no_sound() {
        for sound in [
            &b"ID3\x04"[..],
            b"\xff\xfb\x90",
            b"RIFF\0\0\0\0WAVEfmt ",
            b"OggS",
            b"fLaC",
        ] {
            assert!(is_sound(sound));
        }
        for other in [
            &b"{\"error\":1}"[..],
            b"<html>",
            b"",
            b"\xff\xff\xff",
            b"RIFF\0\0\0\0WEBP",
        ] {
            assert!(!is_sound(other));
        }
    }
}
