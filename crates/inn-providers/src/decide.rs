//! `/v1/systemone`: a model that answers questions with probabilities. Spoken
//! by Ollama, LM Studio, llama.cpp and OpenRouter, next to the OpenAI format.

use std::collections::HashSet;

use inn_protocol::{AnswerOption, ModelPurpose, Private, Question};
use serde::{Deserialize, Serialize, Serializer, ser::SerializeMap};
use serde_json::{Map, Value, json, value::RawValue};

use crate::{Caller, HttpCall, Method, Service};

const MOST_QUESTIONS: usize = 16;
/// Levels of a JSON state. A scene needs three or four.
const DEEPEST: usize = 16;

/// Whether this can be asked, as [`DecideRequest`](inn_protocol::DecideRequest)
/// describes it.
pub fn decision_fits(state: &str, questions: &[Question]) -> bool {
    depth(state) <= DEEPEST && questions_fit(questions)
}

/// How many brackets are open at once, outside of quoted text.
pub(crate) fn depth(state: &str) -> usize {
    let (mut open, mut most) = (0_usize, 0);
    let (mut quoted, mut escaped) = (false, false);
    for byte in state.bytes() {
        match byte {
            _ if escaped => escaped = false,
            b'\\' if quoted => escaped = true,
            b'"' => quoted = !quoted,
            b'{' | b'[' if !quoted => {
                open += 1;
                most = most.max(open);
            }
            b'}' | b']' if !quoted => open = open.saturating_sub(1),
            _ => {}
        }
    }
    most
}

fn questions_fit(questions: &[Question]) -> bool {
    let fits = |options: &[AnswerOption]| {
        let mut names = HashSet::new();
        options.is_empty()
            || (2..=64).contains(&options.len())
                && options
                    .iter()
                    .all(|option| names.insert(option.name.expose()))
    };
    (1..=MOST_QUESTIONS).contains(&questions.len())
        && questions.iter().all(|question| fits(&question.options))
}

/// The request for one set of answers. They come back whole. `None` if the service
/// may not have it, see [`Service::takes`].
pub fn decide_call(
    service: &Service,
    state: &str,
    questions: &[Question],
    caller: Caller,
) -> Option<HttpCall> {
    if !service.takes(ModelPurpose::Decisions) {
        return None;
    }
    let body = Body {
        model: service.model.expose(),
        state: match serde_json::from_str::<&RawValue>(state) {
            Ok(json) if state.trim_start().starts_with(['{', '[']) => State::Json(json),
            _ => State::Text(state),
        },
        questions: Questions(questions),
        provider: service.routing().or_else(|| {
            let openrouter = service.is_at("openrouter.ai");
            openrouter.then(|| json!({ "data_collection": "deny" }))
        }),
    };
    let mut headers = service.headers(caller);
    headers.push(("content-type", Private::new("application/json".to_owned())));
    // Writing plain text to memory cannot fail.
    let body = serde_json::to_string(&body).unwrap_or_default();
    Some(HttpCall {
        method: Method::Post,
        url: service.url("/systemone"),
        headers,
        body: Some(body.into()),
    })
}

#[derive(Serialize)]
struct Body<'a> {
    model: &'a str,
    state: State<'a>,
    questions: Questions<'a>,
    #[serde(skip_serializing_if = "Option::is_none")]
    provider: Option<Value>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum State<'a> {
    Json(&'a RawValue),
    Text(&'a str),
}

/// Written piece by piece, because the order of the options counts and a JSON
/// object would sort them.
struct Questions<'a>(&'a [Question]);

struct Criteria<'a>(&'a [AnswerOption]);

impl Serialize for Questions<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Written<'a> {
            r#type: &'static str,
            instructions: &'a str,
            #[serde(skip_serializing_if = "Option::is_none")]
            criteria: Option<Criteria<'a>>,
        }
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (at, question) in self.0.iter().enumerate() {
            let choice = !question.options.is_empty();
            map.serialize_entry(
                &name(at),
                &Written {
                    r#type: if choice { "choice" } else { "noul" },
                    instructions: question.ask.expose(),
                    criteria: choice.then_some(Criteria(&question.options)),
                },
            )?;
        }
        map.end()
    }
}

impl Serialize for Criteria<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_map(self.0.iter().map(|option| {
            let about = option.about.as_ref().map(Private::expose);
            (option.name.expose(), about)
        }))
    }
}

fn name(at: usize) -> String {
    format!("q{}", at + 1)
}

/// What came back. See [`Decided`](inn_protocol::Decided) for the answers.
#[derive(Debug, Clone, PartialEq)]
pub struct Decisions {
    pub answers: Vec<Option<Vec<f32>>>,
    /// Tokens in and out, if the service counted them.
    pub counted: Option<(u32, u32)>,
}

/// Reads the answer to [`decide_call`]. `None` means it was something else.
pub fn read_decisions(questions: &[Question], body: &[u8]) -> Option<Decisions> {
    #[derive(Deserialize)]
    struct Answered {
        answers: Map<String, Value>,
        #[serde(default)]
        usage: Value,
    }
    let body: Answered = serde_json::from_slice(body).ok()?;
    let answers = questions.iter().enumerate().map(|(at, question)| {
        let answer = body.answers.get(&name(at))?;
        if question.options.is_empty() {
            return Some(vec![likely(&answer["noul"])?]);
        }
        let given = answer["probabilities"].as_object()?;
        let options = question.options.iter().map(|option| {
            // Left out means it was never considered.
            given.get(option.name.expose()).map_or(Some(0.0), likely)
        });
        let all: Vec<f32> = options.collect::<Option<_>>()?;
        all.iter().any(|likely| *likely > 0.0).then_some(all)
    });
    let count = |name: &str| body.usage[name].as_u64().and_then(|n| n.try_into().ok());
    Some(Decisions {
        answers: answers.collect(),
        counted: count("input_tokens").map(|input| (input, count("output_tokens").unwrap_or(0))),
    })
}

fn likely(value: &Value) -> Option<f32> {
    let value = value.as_f64()?;
    (0.0..=1.0001)
        .contains(&value)
        .then_some(value.min(1.0) as f32)
}

#[cfg(test)]
mod tests {
    use inn_protocol::ProviderKind;

    use super::*;
    use crate::service::service;

    fn questions() -> Vec<Question> {
        serde_json::from_value(json!([
            { "ask": "Who is next?", "options": [
                { "name": "Wren", "about": "a \"smith\"" }, { "name": "Ash" },
            ] },
            { "ask": "Has the scene ended?" },
        ]))
        .unwrap()
    }

    #[test]
    fn questions_keep_the_order_of_everything() {
        let ollama = service(
            ProviderKind::OpenaiCompatible,
            "http://localhost:11434/v1/",
            "tiny",
        );
        let state = r#"{"who": {"Wren": 1}, "messages": [{"speaker": "Ash", "text": "Tea?"}]}"#;
        let call = decide_call(&ollama, state, &questions(), Caller::Server).unwrap();
        assert_eq!(call.url.expose(), "http://localhost:11434/v1/systemone");
        assert_eq!(
            call.body.unwrap().expose(),
            &format!(
                r#"{{"model":"tiny","state":{state},"questions":{{"q1":{{"type":"choice","instructions":"Who is next?","criteria":{{"Wren":"a \"smith\"","Ash":null}}}},"q2":{{"type":"noul","instructions":"Has the scene ended?"}}}}}}"#
            )
        );
        // Text that only looks like the start of JSON stays text.
        for text in ["Ash waits.", "{Ash waits.", "12"] {
            let call = decide_call(&ollama, text, &questions(), Caller::Server).unwrap();
            let body: Value = serde_json::from_str(call.body.unwrap().expose()).unwrap();
            assert_eq!(body["state"], text);
        }
    }

    #[test]
    fn services_that_pass_text_on_are_asked_to_keep_nothing() {
        let router = service(
            ProviderKind::OpenaiCompatible,
            "https://openrouter.ai/api/v1",
            "a/b",
        );
        let call = decide_call(&router, "Ash waits.", &questions(), Caller::Browser).unwrap();
        let body: Value = serde_json::from_str(call.body.unwrap().expose()).unwrap();
        assert_eq!(
            body["provider"],
            json!({ "data_collection": "deny", "zdr": true })
        );
        let redpill = service(
            ProviderKind::OpenaiCompatible,
            "https://api.redpill.ai/v1",
            "a/b",
        );
        let call = decide_call(&redpill, "Ash waits.", &questions(), Caller::Browser).unwrap();
        let body: Value = serde_json::from_str(call.body.unwrap().expose()).unwrap();
        assert_eq!(
            body["provider"],
            json!({ "aci_verified": true, "zdr": true })
        );
    }

    #[test]
    fn only_likelihoods_of_our_own_options_come_back() {
        let read = |answers: Value| {
            let body = json!({ "answers": answers, "usage": { "input_tokens": 90 } });
            read_decisions(&questions(), body.to_string().as_bytes()).unwrap()
        };
        let good = read(json!({
            "q1": { "type": "choice", "choice": "Ash", "probabilities": { "Ash": 0.75, "Wren": 0.25, "Tam": 0.9 } },
            "q2": { "type": "noul", "noul": 0.5 },
        }));
        assert_eq!(good.answers, [Some(vec![0.25, 0.75]), Some(vec![0.5])]);
        assert_eq!(good.counted, Some((90, 0)));
        for (one, two) in [
            (json!({ "type": "refusal" }), json!(null)),
            (
                json!({ "probabilities": { "Ash": 7, "Wren": 0 } }),
                json!({ "noul": "yes" }),
            ),
            (
                json!({ "probabilities": { "Tam": 1 } }),
                json!({ "noul": -1 }),
            ),
        ] {
            assert_eq!(read(json!({ "q1": one, "q2": two })).answers, [None, None]);
        }
        assert_eq!(read_decisions(&questions(), b"<html>"), None);
        assert_eq!(read_decisions(&questions(), b"{\"error\":\"no\"}"), None);
    }

    #[test]
    fn a_state_with_too_many_levels_is_noticed() {
        let nested = |levels: usize| "[".repeat(levels) + &"]".repeat(levels);
        let fits = |state: &str| decision_fits(state, &questions());
        assert!(fits(&nested(16)) && !fits(&nested(17)));
        assert!(fits(&format!("[{}]", vec!["[1]"; 100].join(","))));
        assert!(fits(
            &json!({ "text": "[".repeat(99) + "\\\"{" }).to_string()
        ));
        assert!(!fits(&format!("[\"\\\\\",{}]", nested(16))));
    }

    #[test]
    fn odd_questions_are_noticed() {
        let with = |names: &[&str]| {
            let options = names.iter().map(|name| AnswerOption {
                name: (*name).to_owned().into(),
                about: None,
            });
            Question {
                ask: "Who?".to_owned().into(),
                options: options.collect(),
            }
        };
        assert!(questions_fit(&vec![with(&["a", "b"]); 16]));
        assert!(questions_fit(&[with(&[])]));
        assert!(!questions_fit(&[]));
        assert!(!questions_fit(&vec![with(&[]); 17]));
        assert!(!questions_fit(&[with(&["a"])]));
        assert!(!questions_fit(&[with(&["a", "a"])]));
        assert!(!questions_fit(&[with(&["a"; 65])]));
    }
}
