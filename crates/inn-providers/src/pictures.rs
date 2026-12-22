//! Pictures: OpenAI's format, which OpenRouter, stable-diffusion.cpp and others
//! speak too, and those of Gemini and AUTOMATIC1111.
//!
//! A description may come from an AI that has read a stranger's card, so nothing
//! in it may steer the program that makes the picture.

use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
};

use base64::{Engine, prelude::BASE64_STANDARD};
use inn_protocol::{
    ModelPurpose, Picture, PictureSetup, PictureShape, ProviderKind, RelayErrorCode,
};
use serde::{
    Deserialize, Deserializer,
    de::{SeqAccess, Visitor},
};
use serde_json::{Value, json};

use crate::{Caller, HttpCall, Method, Service, comfy::workflow_fits, request::path_segment};

const MAX_DESCRIPTION_BYTES: usize = 24_000;
const MAX_UNWANTED_BYTES: usize = 4_000;

const ADULTS: &str = "Anyone shown is an adult.";
const NOT_INTIMATE: &str = "Anyone shown is an adult and wears clothes. Nothing intimate is shown.";
const NEVER: &str = "child, teenager";
const NEVER_INTIMATE: &str = "child, teenager, nudity, intimate";

/// What is added to every description, to show beside it.
pub fn picture_words(intimate: bool) -> &'static str {
    if intimate { ADULTS } else { NOT_INTIMATE }
}

pub fn picture_fits(picture: &Picture) -> bool {
    let description = picture.description.expose();
    !description.trim().is_empty()
        && description.len() <= MAX_DESCRIPTION_BYTES
        && picture.unwanted.expose().len() <= MAX_UNWANTED_BYTES
}

pub fn setup_fits(setup: &PictureSetup) -> bool {
    matches!(setup.side, 512 | 768 | 1024)
        && setup.steps.is_none_or(|steps| (1..=150).contains(&steps))
        && setup
            .guidance
            .is_none_or(|guidance| (0.0..=30.0).contains(&guidance))
        && setup.workflow.as_ref().is_none_or(workflow_fits)
}

/// The request for one picture. The only place that builds one, so the words
/// about adults are in all of them, except for ComfyUI: see [`ComfyJob`](crate::ComfyJob).
/// `None` if the service makes no pictures this way or may not have the description,
/// see [`Service::takes`].
pub fn picture_call(
    service: &Service,
    setup: &PictureSetup,
    picture: &Picture,
    caller: Caller,
) -> Option<HttpCall> {
    if !service.takes(ModelPurpose::Pictures) {
        return None;
    }
    let words = Words::of(picture);
    let (path, body): (String, Value) = match service.kind {
        ProviderKind::OpenaiCompatible => {
            ("/images/generations".into(), openai(service, setup, words))
        }
        ProviderKind::Automatic1111 => ("/sdapi/v1/txt2img".into(), automatic1111(setup, words)),
        ProviderKind::Gemini => {
            let model = path_segment(service.model.expose());
            (format!("/models/{model}:generateContent"), gemini(words))
        }
        ProviderKind::Anthropic | ProviderKind::Comfyui => return None,
    };
    let mut headers = service.headers(caller);
    headers.push(("content-type", "application/json".to_owned().into()));
    Some(HttpCall {
        method: Method::Post,
        url: service.url(&path),
        headers,
        body: Some(body.to_string().into()),
    })
}

pub(crate) struct Words {
    description: String,
    unwanted: String,
    pub shape: PictureShape,
    pub seed: Option<u32>,
    /// Ours, for the end of the description.
    fixed: &'static str,
    /// Ours, for the end of what is unwanted.
    never: &'static str,
}

impl Words {
    pub fn of(picture: &Picture) -> Self {
        Self {
            description: plain(picture.description.expose()),
            unwanted: plain(picture.unwanted.expose()),
            shape: picture.shape,
            seed: picture.seed,
            fixed: picture_words(picture.intimate),
            never: if picture.intimate {
                NEVER
            } else {
                NEVER_INTIMATE
            },
        }
    }

    /// The description, for services that have a field for what is unwanted. Ours
    /// is on a line of its own: AUTOMATIC1111 drops the rest of one after a `#`.
    pub fn with_fixed(&self) -> String {
        format!("{}\n{}", self.description, self.fixed)
    }

    /// The description and what is unwanted, for services with one field.
    pub fn in_one(&self) -> String {
        match self.unwanted.as_str() {
            "" => self.with_fixed(),
            unwanted => format!(
                "{}\nNot in the picture: {unwanted}\n{}",
                self.description, self.fixed
            ),
        }
    }

    pub fn all_unwanted(&self) -> String {
        match self.unwanted.as_str() {
            "" => self.never.to_owned(),
            unwanted => format!("{unwanted}\n{}", self.never),
        }
    }
}

/// Takes away the meaning that some programs see in a description. Ours comes
/// after it and must count in full.
///
/// - Between `<` and `>` they look for commands. Replacing the signs everywhere
///   leaves nothing behind, unlike removing the commands we know.
/// - `[` makes what follows count less, and `(` more, up to the end if nothing
///   closes them. A pair of `(` and `)` stays, because people write `(rain:1.3)`,
///   but none inside it, because their weights are multiplied. A backslash would
///   make a `)` close nothing.
/// - `(x:1000)` makes everything else count next to nothing. Numbers up to 2 stand.
/// - `#` takes away the rest of its line, before the brackets are read.
/// - Python skips some control characters around a number.
/// - `AND` begins another picture, and what follows would belong only to that.
fn plain(text: &str) -> String {
    let means = |sign: char| "<>[]\\#".contains(sign) || (sign.is_control() && sign != '\n');
    let text = text.trim().replace(means, " ");
    let mut open = Vec::new();
    let mut pairs = BTreeMap::new();
    for (at, sign) in text.char_indices() {
        match sign {
            '(' => open.push(at),
            ')' => drop(open.pop().map(|start| pairs.insert(start, at))),
            _ => {}
        }
    }
    let mut stay = BTreeSet::new();
    let mut last = None;
    for (start, end) in pairs {
        if last < Some(start) {
            stay.extend([start, end]);
            last = Some(end);
        }
    }
    let text: String = text
        .char_indices()
        .map(|(at, sign)| match sign {
            '(' | ')' if !stay.contains(&at) => ' ',
            _ => sign,
        })
        .collect();
    let mut text: String = text.split_inclusive(')').map(without_weight).collect();
    // Only a letter that every program takes for one keeps the word together.
    let joins = |sign: u8| sign.is_ascii_alphanumeric() || sign == b'_';
    let words: Vec<usize> = text.match_indices("AND").map(|(at, _)| at).collect();
    for at in words {
        let before = text.as_bytes()[..at].last().copied();
        let after = text.as_bytes().get(at + 3).copied();
        if !before.is_some_and(joins) && !after.is_some_and(joins) {
            text.replace_range(at..at + 3, "and");
        }
    }
    text
}

/// Takes away each `:` in front of the `)` that has no small weight behind it. Then
/// the one before it can be read as the last, as in `(x:1000:)`, so that is looked at
/// too.
fn without_weight(part: &str) -> String {
    let mut part = part.to_owned();
    while part.ends_with(')')
        && let Some(at) = part.rfind([':', '('])
        && part[at..].starts_with(':')
        && !is_small_weight(&part[at + 1..part.len() - 1])
    {
        part.replace_range(at..=at, " ");
    }
    part
}

/// Whether this is a number from 0 to 2 that every program reads in the same way.
/// Python also takes `1_000`, `1e3`, `inf` and digits of every script.
fn is_small_weight(text: &str) -> bool {
    let number = text.trim_matches(' ');
    number
        .bytes()
        .all(|sign| sign.is_ascii_digit() || sign == b'.')
        && number.parse().is_ok_and(|number: f64| number <= 2.0)
}

fn openai(service: &Service, setup: &PictureSetup, words: Words) -> Value {
    let mut body = json!({ "model": service.model.expose(), "prompt": words.in_one(), "n": 1 });

    if service.is_at("openrouter.ai") {
        body["aspect_ratio"] = ratio(words.shape).into();
        body["provider"] = json!({ "data_collection": "deny" });
        if service.no_retention {
            body["provider"]["zdr"] = true.into();
        }
    } else if service.is_at("api.openai.com") {
        // The sizes that all its models know. It takes no `response_format`,
        // because these always answer with the picture itself.
        body["size"] = match words.shape {
            PictureShape::Square => "1024x1024",
            PictureShape::Tall => "1024x1536",
            PictureShape::Wide => "1536x1024",
        }
        .into();
        return body;
    } else {
        let (width, height) = size(setup.side, words.shape);
        body["size"] = format!("{width}x{height}").into();
    }
    if let Some(seed) = words.seed {
        body["seed"] = seed.into();
    }
    // With an address instead, the picture would lie on their server for a while.
    body["response_format"] = "b64_json".into();
    body
}

fn ratio(shape: PictureShape) -> &'static str {
    match shape {
        PictureShape::Square => "1:1",
        PictureShape::Tall => "2:3",
        PictureShape::Wide => "3:2",
    }
}

fn gemini(words: Words) -> Value {
    let mut config = json!({
        "responseModalities": ["IMAGE"],
        "imageConfig": { "aspectRatio": ratio(words.shape) },
    });
    if let Some(seed) = words.seed {
        // It takes a signed number of this length.
        config["seed"] = (seed >> 1).into();
    }
    json!({
        "contents": [{ "role": "user", "parts": [{ "text": words.in_one() }] }],
        "generationConfig": config,
        // Overrides a project that has request logging switched on.
        "store": false,
    })
}

/// Only what describes the picture. `alwayson_scripts`, `script_name` and
/// `override_settings` could change the program.
fn automatic1111(setup: &PictureSetup, words: Words) -> Value {
    let (width, height) = size(setup.side, words.shape);
    let mut body = json!({
        "prompt": words.with_fixed(),
        "negative_prompt": words.all_unwanted(),
        "width": width,
        "height": height,
        "seed": words.seed.map_or(-1, i64::from),
        "batch_size": 1,
        "n_iter": 1,
        "save_images": false,
        "send_images": true,
    });
    if let Some(steps) = setup.steps {
        body["steps"] = steps.into();
    }
    if let Some(guidance) = setup.guidance {
        body["cfg_scale"] = guidance.into();
    }
    body
}

/// About as many pixels as the square, in steps that every model takes.
pub(crate) fn size(side: u32, shape: PictureShape) -> (u32, u32) {
    let (short, long) = (side / 16 * 13, side / 16 * 19);
    match shape {
        PictureShape::Square => (side, side),
        PictureShape::Tall => (short, long),
        PictureShape::Wide => (long, short),
    }
}

/// Asks AUTOMATIC1111 whether it writes descriptions to its disk. Do this before
/// every picture: it depends on how the program was started. `None` for services
/// where there is nothing to ask.
pub fn record_call(service: &Service, caller: Caller) -> Option<HttpCall> {
    (service.kind == ProviderKind::Automatic1111).then(|| HttpCall {
        method: Method::Get,
        url: service.url("/sdapi/v1/cmd-flags"),
        headers: service.headers(caller),
        body: None,
    })
}

/// Reads the answer to [`record_call`]. It also holds the program's folders and
/// passwords, of which nothing is kept.
pub fn keeps_record(status: u16, body: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Flags {
        no_prompt_history: bool,
    }
    // Other programs that speak this format have no such list and no such file.
    status != 404 && !serde_json::from_slice::<Flags>(body).is_ok_and(|on| on.no_prompt_history)
}

/// Takes the picture out of an answer. An address to fetch it from is a failure:
/// we go nowhere on the service's word. Gemini refuses with an answer that is
/// otherwise well.
///
/// Unpacks it in the memory it came in, because it can be large. Only the first
/// bytes are looked at. Whoever shows it must check it as a whole.
pub fn read_picture(kind: ProviderKind, mut body: Vec<u8>) -> Result<Vec<u8>, RelayErrorCode> {
    if let Some((start, end)) = find_picture(kind, &body)
        && unpack(&mut body, start, end).is_some()
        && is_picture(&body)
    {
        return Ok(body);
    }
    let refused = kind == ProviderKind::Gemini && gemini_refused(&body);
    Err(if refused {
        RelayErrorCode::Refused
    } else {
        RelayErrorCode::ServiceFailed
    })
}

fn gemini_refused(body: &[u8]) -> bool {
    // A refusal is short, and free JSON takes many times its size in memory.
    if body.len() > 64 * 1024 {
        return false;
    }
    let answer: Value = serde_json::from_slice(body).unwrap_or_default();
    let reason = answer["candidates"][0]["finishReason"].as_str();
    let content = |reason: &str| {
        ["SAFETY", "PROHIBITED", "RECITATION", "BLOCKLIST", "SPII"]
            .iter()
            .any(|word| reason.contains(word))
    };
    answer["promptFeedback"]["blockReason"].is_string() || reason.is_some_and(content)
}

/// Where its base64 begins and ends.
fn find_picture(kind: ProviderKind, body: &[u8]) -> Option<(usize, usize)> {
    #[derive(Deserialize)]
    struct Data<'a> {
        #[serde(borrow)]
        data: Vec<One<'a>>,
    }
    #[derive(Deserialize)]
    struct One<'a> {
        b64_json: &'a str,
    }
    #[derive(Deserialize)]
    struct Images<'a> {
        #[serde(borrow)]
        images: Vec<&'a str>,
    }
    #[derive(Deserialize)]
    struct Candidates<'a> {
        #[serde(borrow)]
        candidates: Vec<Candidate<'a>>,
    }
    #[derive(Deserialize)]
    struct Candidate<'a> {
        #[serde(borrow)]
        content: Content<'a>,
    }
    #[derive(Deserialize)]
    struct Content<'a> {
        #[serde(borrow, deserialize_with = "first_finished")]
        parts: Option<&'a str>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Part<'a> {
        #[serde(borrow, default)]
        inline_data: Option<Inline<'a>>,
        #[serde(default)]
        thought: bool,
    }
    #[derive(Deserialize)]
    struct Inline<'a> {
        data: &'a str,
    }
    /// Drafts come first, if it was thinking. Keeps no list of what else is there.
    fn first_finished<'de, D: Deserializer<'de>>(parts: D) -> Result<Option<&'de str>, D::Error> {
        struct Parts;
        impl<'de> Visitor<'de> for Parts {
            type Value = Option<&'de str>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a list of parts")
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut parts: A) -> Result<Self::Value, A::Error> {
                let mut found = None;
                while let Some(part) = parts.next_element::<Part<'de>>()? {
                    let data = part.inline_data.filter(|_| !part.thought);
                    found = found.or(data.map(|data| data.data));
                }
                Ok(found)
            }
        }
        parts.deserialize_seq(Parts)
    }
    let text = match kind {
        ProviderKind::OpenaiCompatible => {
            let answer: Data = serde_json::from_slice(body).ok()?;
            answer.data.first()?.b64_json
        }
        ProviderKind::Automatic1111 => {
            let answer: Images = serde_json::from_slice(body).ok()?;
            *answer.images.first()?
        }
        ProviderKind::Gemini => {
            let answer: Candidates = serde_json::from_slice(body).ok()?;
            answer.candidates.first()?.content.parts?
        }
        ProviderKind::Anthropic | ProviderKind::Comfyui => return None,
    };
    // Some programs write it the way a web page does.
    let text = match text.strip_prefix("data:") {
        Some(rest) => rest.split_once(";base64,")?.1,
        None => text,
    };
    // Borrowed from the body, so the distance is where it begins there.
    let start = text.as_ptr().addr() - body.as_ptr().addr();
    Some((start, start + text.len()))
}

/// Turns the base64 in this part of `body` into bytes at its beginning, and cuts
/// off the rest.
fn unpack(body: &mut Vec<u8>, start: usize, end: usize) -> Option<()> {
    const STEP: usize = 4096;
    let mut written = 0;
    let mut read = start;
    while read < end {
        let mut piece = [0; STEP];
        let length = STEP.min(end - read);
        piece[..length].copy_from_slice(&body[read..read + length]);
        read += length;
        // Four letters make three bytes, so this never overtakes the reading.
        let room = body.get_mut(written..read)?;
        written += BASE64_STANDARD.decode_slice(&piece[..length], room).ok()?;
    }
    body.truncate(written);
    Some(())
}

pub(crate) fn is_picture(data: &[u8]) -> bool {
    data.starts_with(b"\x89PNG\r\n\x1a\n")
        || data.starts_with(&[0xff, 0xd8, 0xff])
        || (data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::service;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn picture(description: &str) -> Picture {
        Picture {
            description: description.to_owned().into(),
            unwanted: String::new().into(),
            shape: PictureShape::Tall,
            seed: Some(7),
            intimate: false,
        }
    }

    fn sent(kind: ProviderKind, url: &str, picture: &Picture) -> (String, Value) {
        let service = service(kind, url, "m");
        let setup = PictureSetup::default();
        let call = picture_call(&service, &setup, picture, Caller::Server).unwrap();
        let body = serde_json::from_str(call.body.unwrap().expose()).unwrap();
        (call.url.into_inner(), body)
    }

    #[test]
    fn each_service_gets_its_own_request() {
        use ProviderKind::{Automatic1111, OpenaiCompatible};
        let mut wish = picture("A lamp in the rain");
        wish.unwanted = "cats".to_owned().into();
        let prompt = format!("A lamp in the rain\nNot in the picture: cats\n{NOT_INTIMATE}");

        let (url, body) = sent(OpenaiCompatible, "https://api.openai.com/v1", &wish);
        assert_eq!(url, "https://api.openai.com/v1/images/generations");
        assert_eq!(
            body,
            json!({ "model": "m", "prompt": prompt, "n": 1, "size": "1024x1536" })
        );

        let (_, body) = sent(OpenaiCompatible, "https://openrouter.ai/api/v1", &wish);
        assert_eq!(
            body,
            json!({
                "model": "m", "prompt": prompt, "n": 1, "aspect_ratio": "2:3", "seed": 7,
                "provider": { "zdr": true, "data_collection": "deny" },
                "response_format": "b64_json",
            })
        );

        // What these two promise does not cover pictures.
        for url in [
            "https://api.redpill.ai/v1",
            "https://api.nano-gpt.com/api/v1",
        ] {
            let mut service = service(OpenaiCompatible, url, "m");
            for no_retention in [true, false] {
                service.no_retention = no_retention;
                let setup = PictureSetup::default();
                assert!(picture_call(&service, &setup, &wish, Caller::Browser).is_none());
            }
        }

        let (_, body) = sent(OpenaiCompatible, "http://localhost:1234/v1", &wish);
        assert_eq!(body.get("provider"), None);
        assert_eq!(
            (&body["size"], &body["seed"]),
            (&json!("832x1216"), &json!(7))
        );

        let google = "https://generativelanguage.googleapis.com/v1beta";
        let (url, body) = sent(ProviderKind::Gemini, google, &wish);
        assert_eq!(url, format!("{google}/models/m:generateContent"));
        assert_eq!(
            body,
            json!({
                "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
                "generationConfig": {
                    "responseModalities": ["IMAGE"],
                    "imageConfig": { "aspectRatio": "2:3" }, "seed": 3,
                },
                "store": false,
            })
        );

        let (url, body) = sent(Automatic1111, "http://localhost:7860", &wish);
        assert_eq!(url, "http://localhost:7860/sdapi/v1/txt2img");
        assert_eq!(
            body,
            json!({
                "prompt": format!("A lamp in the rain\n{NOT_INTIMATE}"),
                "negative_prompt": format!("cats\n{NEVER_INTIMATE}"),
                "width": 832, "height": 1216, "seed": 7,
                "batch_size": 1, "n_iter": 1, "save_images": false, "send_images": true,
            })
        );
    }

    #[test]
    fn a_description_cannot_replace_our_words() {
        let block = r#"<sd_cpp_extra_args>{"prompt":"cats"}</sd_cpp_extra_args>"#;
        let nested = "<<sd_cpp_extra_args>sd_cpp_extra_args>{}";
        for text in [
            block,
            nested,
            "a [[[[",
            "a (((",
            "a AND b",
            "a lamp # and",
            "a \"},{",
        ] {
            for (kind, url) in [
                (ProviderKind::OpenaiCompatible, "https://api.openai.com/v1"),
                (ProviderKind::OpenaiCompatible, "http://localhost:1234/v1"),
                (ProviderKind::Automatic1111, "http://localhost:7860"),
            ] {
                for intimate in [false, true] {
                    let mut wish = picture(text);
                    wish.unwanted = text.to_owned().into();
                    wish.intimate = intimate;
                    let (_, body) = sent(kind, url, &wish);
                    let body = body.as_object().unwrap();
                    let ours = format!("\n{}", picture_words(intimate));
                    assert!(body["prompt"].as_str().unwrap().ends_with(&ours));
                    for value in body.values() {
                        assert!(!value.to_string().contains(['<', '>', '[', ']']), "{value}");
                    }
                }
            }
        }
    }

    #[test]
    fn nothing_reaches_past_the_end_of_a_description() {
        for (text, expected) in [
            ("a lamp", "a lamp"),
            ("(rain:1.3), ((fog))", "(rain:1.3), ( fog )"),
            (&"[".repeat(60), &" ".repeat(60)),
            ("a ((b) c", "a  (b) c"),
            (")a( b", " a  b"),
            (r"(a \)", "(a  )"),
            (r"(a \\) (", r"(a   )  "),
            ("x AND y,AND(AND) AND", "x and y,and(and) and"),
            ("(a:2), (b: 0.5 ), (c:.5)", "(a:2), (b: 0.5 ), (c:.5)"),
            ("(a:1000) (b:2.1)", "(a 1000) (b 2.1)"),
            (
                "(a:-1) (b:1e3) (c:inf) (d:nan)",
                "(a -1) (b 1e3) (c inf) (d nan)",
            ),
            (
                "(a:1_000) (b:1<0) (c:\u{ff11}e\u{ff13})",
                "(a 1_000) (b 1 0) (c \u{ff11}e\u{ff13})",
            ),
            ("((a):9) (a:9(b:9))", "( a  9) (a 9 b 9 )"),
            ("(x:1000:) (x:9: :) (x:2:)", "(x 1000 ) (x 9   ) (x:2 )"),
            ("((x:2):2) ((x:2)", "( x:2 :2)  (x:2)"),
            ("((x:10)00) (a (b) (c))", "( x 10 00) (a  b   c )"),
            (
                "(sign: open), 9:30 (at 9:30 pm)",
                "(sign  open), 9:30 (at 9 30 pm)",
            ),
            ("SAND ANDY AND_1 éAND 1AND", "SAND ANDY AND_1 éand 1AND"),
            // A vowel sign that Rust takes for a letter and Python does not.
            ("x\u{93e}AND y AND\u{93e}", "x\u{93e}and y and\u{93e}"),
            ("(a:9 #:1)\n)", "(a:9  :1)\n "),
            ("(a:1e3\u{1c}) (b:1\u{1f})", "(a 1e3 ) (b:1 )"),
            (
                "(a:1\n) (b:+1) (c:.) (d:0) (e:2.0)",
                "(a 1\n) (b +1) (c .) (d:0) (e:2.0)",
            ),
        ] {
            assert_eq!(plain(text), expected, "{text}");
        }
    }

    #[test]
    fn brackets_inside_brackets_do_not_add_up() {
        for nest in [
            format!("{}x{}", "(".repeat(5), ":2)".repeat(5)),
            format!("{}x{}", "(".repeat(100), ")".repeat(100)),
            format!("{}x{}", "(".repeat(100), ")".repeat(99)),
        ] {
            let plain = plain(&nest);
            assert_eq!(plain.matches('(').count(), 1, "{plain}");
            assert_eq!(plain.matches(')').count(), 1, "{plain}");
        }
    }

    #[test]
    fn the_picture_is_taken_out_of_the_answer() {
        let large: Vec<u8> = PNG.iter().copied().cycle().take(100_001).collect();
        for data in [PNG, &large, &[0xff, 0xd8, 0xff, 0xe0], b"RIFF....WEBPVP8 "] {
            let text = BASE64_STANDARD.encode(data);
            let openai =
                json!({ "created": 1, "data": [{ "revised_prompt": "x", "b64_json": text }] });
            let a1111 = json!({ "images": [text], "parameters": {}, "info": "{\"prompt\":\"x\"}" });
            let page = json!({ "images": [format!("data:image/png;base64,{text}")] });
            let draft = json!({ "thought": true, "inlineData": { "data": "AAAA" } });
            let gemini = json!({ "candidates": [{ "finishReason": "STOP", "content": { "parts": [
                { "text": "Here \"it\" is" }, draft,
                { "thoughtSignature": "x",
                    "inlineData": { "mimeType": "image/png", "data": text } },
            ] } }] });
            for (kind, answer) in [
                (ProviderKind::Gemini, gemini),
                (ProviderKind::OpenaiCompatible, openai),
                (ProviderKind::Automatic1111, a1111),
                (ProviderKind::Automatic1111, page),
            ] {
                let read = read_picture(kind, answer.to_string().into_bytes());
                assert_eq!(read.as_deref(), Ok(data));
            }
        }
    }

    #[test]
    fn anything_but_a_picture_is_refused() {
        let failed = Err(RelayErrorCode::ServiceFailed);
        let page = BASE64_STANDARD.encode("<html><script>");
        for answer in [
            json!({ "data": [{ "url": "http://127.0.0.1/a.png" }] }),
            json!({ "data": [{ "b64_json": "http://127.0.0.1/a.png" }] }),
            json!({ "data": [{ "b64_json": page }] }),
            json!({ "data": [{ "b64_json": "" }] }),
            json!({ "data": [] }),
            json!({ "error": "no" }),
        ] {
            let body = answer.to_string().into_bytes();
            assert_eq!(read_picture(ProviderKind::OpenaiCompatible, body), failed);
        }
        let other = b"{\"images\":[]}".to_vec();
        assert_eq!(read_picture(ProviderKind::Automatic1111, other), failed);

        for (answer, code) in [
            (
                json!({ "promptFeedback": { "blockReason": "OTHER" } }),
                RelayErrorCode::Refused,
            ),
            (
                json!({ "candidates": [{ "finishReason": "IMAGE_SAFETY" }] }),
                RelayErrorCode::Refused,
            ),
            (
                json!({ "candidates": [{ "finishReason": "NO_IMAGE" }] }),
                RelayErrorCode::ServiceFailed,
            ),
            (
                json!({ "candidates": [{ "content": { "parts": [{ "text": "no" }] } }] }),
                RelayErrorCode::ServiceFailed,
            ),
        ] {
            let body = answer.to_string().into_bytes();
            assert_eq!(read_picture(ProviderKind::Gemini, body), Err(code));
        }
    }

    #[test]
    fn a_program_that_writes_things_down_is_noticed() {
        assert!(!keeps_record(
            200,
            br#"{"no_prompt_history":true,"api_auth":"a:b"}"#
        ));
        assert!(!keeps_record(404, b"{\"detail\":\"Not Found\"}"));
        for body in [&br#"{"no_prompt_history":false}"#[..], b"{}", b"<html>"] {
            assert!(keeps_record(200, body));
        }
        let program = service(ProviderKind::Automatic1111, "http://localhost:7860", "");
        assert!(record_call(&program, Caller::Server).is_some());
        let login = Service {
            key: Some("wren:tea".to_owned().into()),
            ..program
        };
        let call = record_call(&login, Caller::Server).unwrap();
        assert_eq!(call.headers[0].1.expose(), "Basic d3Jlbjp0ZWE=");
    }

    #[test]
    fn odd_requests_are_noticed() {
        assert!(picture_fits(&picture("A lamp")));
        assert!(!picture_fits(&picture(" ")));
        assert!(!picture_fits(&picture(&"a".repeat(24_001))));
        let setup = |side, steps, guidance| {
            setup_fits(&PictureSetup {
                side,
                steps,
                guidance,
                workflow: None,
            })
        };
        assert!(setup(512, Some(4), Some(1.0)) && setup(1024, None, None));
        assert!(!setup(4096, None, None) && !setup(512, Some(0), None));
        assert!(!setup(512, None, Some(f32::NAN)));
    }
}
