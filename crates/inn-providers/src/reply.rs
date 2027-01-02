use std::{mem, time::Duration};

use inn_protocol::{ChatEvent, FinishReason, ProviderKind, RelayErrorCode};
use serde_json::Value;

use crate::{
    Service,
    failure::from_json,
    tools::{Pending, keeps_reasoning, pack_state},
};

/// No service comes near this for one event. It keeps a broken or hostile one
/// from filling the memory.
const MAX_EVENT_BYTES: usize = 1024 * 1024;

/// A model on someone's own machine can take minutes to load.
const FIRST_WORD: Duration = Duration::from_secs(5 * 60);
const NEXT_WORD: Duration = Duration::from_secs(60);

/// Turns the bytes of a streamed reply into events.
///
/// Feed it each piece with [`push`](Self::push) as it arrives, cut anywhere,
/// and call [`finish`](Self::finish) when the connection closes, or
/// [`hang_up`](Self::hang_up) to end it before that. Exactly one `Done` or
/// `Error` comes out, always last.
///
/// A tool call comes out as soon as it is whole, so that it is not lost when the
/// rest never arrives. A service can still refuse its whole answer at the end:
/// after `Refused`, forget the calls that came before.
pub struct ReplyParser {
    kind: ProviderKind,
    model: String,
    /// The line still arriving. Bytes, because a cut can split a character.
    line: Vec<u8>,
    /// The data lines of the event still arriving.
    data: Vec<u8>,
    input_tokens: Option<u32>,
    output_tokens: Option<u32>,
    reason: Option<FinishReason>,
    /// The service marked its answer as a refusal, or blocked it.
    refused: bool,
    /// The service sends its reply word by word, and has begun.
    begun: bool,
    /// Something came that belongs to a reply.
    heard: bool,
    calls: Pending,
    /// At least one call has come out.
    called: bool,
    /// OpenRouter's reasoning notes, kept in case tool calls follow.
    notes: Option<Vec<Value>>,
    notes_bytes: usize,
    ended: bool,
}

impl ReplyParser {
    /// `service` must be the one that was asked.
    pub fn new(service: &Service) -> Self {
        Self {
            kind: service.kind,
            model: service.model.expose().clone(),
            line: Vec::new(),
            data: Vec::new(),
            input_tokens: None,
            output_tokens: None,
            reason: None,
            refused: false,
            begun: false,
            heard: false,
            calls: Pending::default(),
            called: false,
            notes: keeps_reasoning(service).then(Vec::new),
            notes_bytes: 0,
            ended: false,
        }
    }

    /// True once `Done` or `Error` has come out. The caller can hang up.
    pub fn ended(&self) -> bool {
        self.ended
    }

    /// How long the service may send nothing at all, not even a comment, before
    /// it counts as failed. Whoever holds the connection keeps the time.
    pub fn patience(&self) -> Duration {
        if self.begun { NEXT_WORD } else { FIRST_WORD }
    }

    /// Tokens in and out as far as the service has said. The `Usage` event holds
    /// the same, but comes only at the end.
    pub fn counted(&self) -> (u32, u32) {
        (
            self.input_tokens.unwrap_or_default(),
            self.output_tokens.unwrap_or_default(),
        )
    }

    pub fn push(&mut self, bytes: &[u8]) -> Vec<ChatEvent> {
        let mut events = Vec::new();
        for piece in bytes.split_inclusive(|byte| *byte == b'\n') {
            if self.ended {
                break;
            }
            self.line.extend_from_slice(piece);
            if self.line.len() + self.data.len() > MAX_EVENT_BYTES {
                self.fail(&mut events, RelayErrorCode::ServiceFailed);
            } else if piece.ends_with(b"\n") {
                self.end_line(&mut events);
            }
        }
        // Some send each call in one piece and nothing while they write the next one.
        self.begun |= events
            .iter()
            .any(|event| !matches!(event, ChatEvent::ToolCall(_)));
        events
    }

    /// The connection closed.
    pub fn finish(&mut self) -> Vec<ChatEvent> {
        let mut events = Vec::new();
        if !self.ended {
            // Some servers leave out the last blank line.
            self.end_line(&mut events);
            self.end_event(&mut events);
        }
        if !self.ended {
            // Without a reason the reply was cut off, and must not pass for a
            // whole one.
            if self.refused || self.reason.is_some() {
                self.done(&mut events);
            } else {
                self.fail(
                    &mut events,
                    if self.heard {
                        RelayErrorCode::Interrupted
                    } else {
                        RelayErrorCode::ServiceFailed
                    },
                );
            }
        }
        events
    }

    /// Nobody waits any longer, for the reason in `code`. Gives what was whole by
    /// then.
    pub fn hang_up(&mut self, code: RelayErrorCode) -> Vec<ChatEvent> {
        let mut events = Vec::new();
        if !self.ended {
            self.fail(&mut events, code);
        }
        events
    }

    fn end_line(&mut self, events: &mut Vec<ChatEvent>) {
        let line = mem::take(&mut self.line);
        let line = line.trim_ascii_end();
        if line.is_empty() {
            self.end_event(events);
        } else if let Some(data) = line.strip_prefix(b"data:") {
            if !self.data.is_empty() {
                self.data.push(b'\n');
            }
            self.data.extend_from_slice(data.trim_ascii_start());
        }
        // Everything else is an event name, repeated inside the data, or a
        // comment such as OpenRouter's ": OPENROUTER PROCESSING".
    }

    fn end_event(&mut self, events: &mut Vec<ChatEvent>) {
        let data = mem::take(&mut self.data);
        if data.is_empty() || self.ended {
            return;
        }
        if data == b"[DONE]" {
            self.done(events);
            return;
        }
        let Ok(value) = serde_json::from_slice::<Value>(&data) else {
            self.fail(events, RelayErrorCode::ServiceFailed);
            return;
        };
        if value.get("error").is_some_and(|error| !error.is_null()) {
            let error = from_json(0, Some(&value));
            self.refused |= matches!(
                error,
                ChatEvent::Error {
                    code: RelayErrorCode::Refused,
                    ..
                }
            );
            self.calls.end(true);
            self.pass_on(events);
            events.push(error);
            self.ended = true;
            return;
        }
        self.heard = true;
        match self.kind {
            // The others take no chats, see `ProviderKind::serves`.
            ProviderKind::OpenaiCompatible
            | ProviderKind::Automatic1111
            | ProviderKind::Comfyui => self.openai(&value, data.len(), events),
            ProviderKind::Anthropic => self.anthropic(&value, events),
            ProviderKind::Gemini => self.gemini(&value, events),
        }
        if self.ended {
            return;
        }
        if self.calls.bytes() + self.notes_bytes > MAX_EVENT_BYTES {
            self.fail(events, RelayErrorCode::ServiceFailed);
        } else {
            self.pass_on(events);
        }
    }

    /// The calls that are whole by now. None of a refused answer: they were not
    /// meant to happen.
    fn pass_on(&mut self, events: &mut Vec<ChatEvent>) {
        let mut calls = self.calls.take();
        if self.refused {
            return;
        }
        if let Some(first) = calls.first_mut() {
            self.called = true;
            if let Some(notes) = self.notes.as_mut().filter(|notes| !notes.is_empty()) {
                first.state = Some(pack_state(&self.model, mem::take(notes).into()));
            }
        }
        events.extend(calls.into_iter().map(ChatEvent::ToolCall));
    }

    fn openai(&mut self, value: &Value, data_bytes: usize, events: &mut Vec<ChatEvent>) {
        // Usage can come in a last piece that has no choices.
        let usage = &value["usage"];
        self.count(&usage["prompt_tokens"], &usage["completion_tokens"]);

        let choice = &value["choices"][0];
        let delta = &choice["delta"];
        // Three names for one thing. OpenRouter can send two of them at once.
        let thinking = [&delta["reasoning_content"], &delta["reasoning"]]
            .into_iter()
            .filter_map(Value::as_str)
            .find(|text| !text.is_empty());
        if let Some(text) = thinking {
            reasoning(events, text);
        } else {
            for detail in delta["reasoning_details"].as_array().into_iter().flatten() {
                let text = detail["text"].as_str().or(detail["summary"].as_str());
                reasoning(events, text.unwrap_or_default());
            }
        }
        say(events, delta["content"].as_str());
        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            let function = &call["function"];
            self.begun |= self.calls.add(
                call["index"].as_u64().unwrap_or_default(),
                call["id"].as_str().unwrap_or_default(),
                function["name"].as_str().unwrap_or_default(),
                function["arguments"].as_str().unwrap_or_default(),
            );
        }
        // Words the service itself keeps apart from the reply.
        if delta["refusal"]
            .as_str()
            .is_some_and(|text| !text.is_empty())
        {
            self.refused = true;
        }
        if let Some(reason) = choice["finish_reason"].as_str() {
            self.refused |= reason == "content_filter";
            self.reason.get_or_insert(match reason {
                "stop" => FinishReason::Stop,
                "length" => FinishReason::Length,
                "tool_calls" => FinishReason::ToolCalls,
                _ => FinishReason::Other,
            });
        }
        // Those in the piece that begins a call belong to that call.
        self.pass_on(events);
        if let (Some(notes), Some(more)) = (&mut self.notes, delta["reasoning_details"].as_array())
        {
            self.notes_bytes += data_bytes;
            notes.extend_from_slice(more);
        }
    }

    fn anthropic(&mut self, value: &Value, events: &mut Vec<ChatEvent>) {
        match value["type"].as_str().unwrap_or_default() {
            "message_start" => {
                let usage = &value["message"]["usage"];
                // Cached text is counted apart, but it was read all the same.
                let read: u64 = [
                    "input_tokens",
                    "cache_creation_input_tokens",
                    "cache_read_input_tokens",
                ]
                .iter()
                .filter_map(|name| usage[*name].as_u64())
                .sum();
                self.count(&read.into(), &usage["output_tokens"]);
            }
            "content_block_start" => {
                let block = &value["content_block"];
                say(events, block["text"].as_str());
                if block["type"] == "tool_use" {
                    self.calls.add(
                        value["index"].as_u64().unwrap_or_default(),
                        block["id"].as_str().unwrap_or_default(),
                        block["name"].as_str().unwrap_or_default(),
                        "",
                    );
                }
            }
            "content_block_delta" => {
                let delta = &value["delta"];
                say(events, delta["text"].as_str());
                reasoning(events, delta["thinking"].as_str().unwrap_or_default());
                if let Some(piece) = delta["partial_json"].as_str() {
                    let index = value["index"].as_u64().unwrap_or_default();
                    self.begun |= self.calls.add(index, "", "", piece);
                }
            }
            "content_block_stop" => {
                self.calls
                    .close(value["index"].as_u64().unwrap_or_default());
            }
            "message_delta" => {
                // A running total, not an addition.
                self.count(&Value::Null, &value["usage"]["output_tokens"]);
                if let Some(reason) = value["delta"]["stop_reason"].as_str() {
                    self.refused |= reason == "refusal";
                    self.reason = Some(match reason {
                        "end_turn" | "stop_sequence" => FinishReason::Stop,
                        "max_tokens" | "model_context_window_exceeded" => FinishReason::Length,
                        "tool_use" => FinishReason::ToolCalls,
                        _ => FinishReason::Other,
                    });
                }
            }
            "message_stop" => self.done(events),
            // Pings, and whatever is added later.
            _ => {}
        }
    }

    fn gemini(&mut self, value: &Value, events: &mut Vec<ChatEvent>) {
        let usage = &value["usageMetadata"];
        let written = ["candidatesTokenCount", "thoughtsTokenCount"]
            .iter()
            .filter_map(|name| usage[*name].as_u64())
            .reduce(u64::saturating_add);
        self.count(&usage["promptTokenCount"], &written.into());

        let candidate = &value["candidates"][0];
        for part in candidate["content"]["parts"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if let Some(call) = part.get("functionCall") {
                self.calls.add_whole(
                    call["id"].as_str().unwrap_or_default(),
                    call["name"].as_str().unwrap_or_default(),
                    &call["args"],
                );
                if let Some(signature) = part.get("thoughtSignature") {
                    self.calls.note(pack_state(&self.model, signature.clone()));
                }
            } else if part["thought"] == true {
                reasoning(events, part["text"].as_str().unwrap_or_default());
            } else {
                say(events, part["text"].as_str());
            }
        }
        if value["promptFeedback"]["blockReason"].is_string() {
            self.refused = true;
        }
        // The stream has no end marker: the connection closes after this.
        if let Some(reason) = candidate["finishReason"].as_str() {
            self.refused |= matches!(
                reason,
                "SAFETY"
                    | "RECITATION"
                    | "BLOCKLIST"
                    | "PROHIBITED_CONTENT"
                    | "SPII"
                    | "ESCALATION"
                    | "PUP_LIMITED_DISABLED"
            );
            self.reason = Some(match reason {
                "STOP" => FinishReason::Stop,
                "MAX_TOKENS" | "CONTINUATION" => FinishReason::Length,
                _ => FinishReason::Other,
            });
        }
    }

    fn count(&mut self, input: &Value, output: &Value) {
        if let Some(tokens) = input.as_u64() {
            self.input_tokens = Some(clamp(tokens));
        }
        if let Some(tokens) = output.as_u64() {
            self.output_tokens = Some(clamp(tokens));
        }
    }

    fn done(&mut self, events: &mut Vec<ChatEvent>) {
        let is_cut = self.reason == Some(FinishReason::Length);
        let has_half = self.calls.end(is_cut);
        self.pass_on(events);
        if !is_cut && !self.refused {
            if has_half && !self.called {
                return self.fail(events, RelayErrorCode::ServiceFailed);
            }
            // Gemini and some local servers end their calls with "stop".
            if self.called {
                self.reason = Some(if has_half {
                    FinishReason::Other
                } else {
                    FinishReason::ToolCalls
                });
            }
        }
        if self.input_tokens.is_some() || self.output_tokens.is_some() {
            events.push(ChatEvent::Usage {
                input_tokens: self.input_tokens.unwrap_or_default(),
                output_tokens: self.output_tokens.unwrap_or_default(),
            });
        }
        events.push(if self.refused {
            ChatEvent::Error {
                code: RelayErrorCode::Refused,
                detail: None,
            }
        } else {
            ChatEvent::Done {
                reason: self.reason.unwrap_or(FinishReason::Other),
                half_call: is_cut && has_half,
            }
        });
        self.ended = true;
    }

    fn fail(&mut self, events: &mut Vec<ChatEvent>, code: RelayErrorCode) {
        self.calls.end(true);
        self.pass_on(events);
        events.push(ChatEvent::Error {
            code: if self.refused {
                RelayErrorCode::Refused
            } else {
                code
            },
            detail: None,
        });
        self.ended = true;
    }
}

fn say(events: &mut Vec<ChatEvent>, text: Option<&str>) {
    if let Some(text) = text.filter(|text| !text.is_empty()) {
        events.push(ChatEvent::Delta {
            text: text.to_owned().into(),
        });
    }
}

fn reasoning(events: &mut Vec<ChatEvent>, text: &str) {
    if !text.is_empty() {
        events.push(ChatEvent::Reasoning {
            text: text.to_owned().into(),
        });
    }
}

fn clamp(tokens: u64) -> u32 {
    tokens.try_into().unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use inn_protocol::ToolCall;
    use serde_json::json;

    use super::*;
    use crate::service::service;

    const OPENROUTER: &str = include_str!("../tests/replies/openrouter.txt");
    const OLLAMA: &str = include_str!("../tests/replies/ollama.txt");
    const ANTHROPIC: &str = include_str!("../tests/replies/anthropic.txt");
    const GEMINI: &str = include_str!("../tests/replies/gemini.txt");

    fn delta(text: &str) -> ChatEvent {
        ChatEvent::Delta {
            text: text.to_owned().into(),
        }
    }

    fn thinks(text: &str) -> ChatEvent {
        ChatEvent::Reasoning {
            text: text.to_owned().into(),
        }
    }

    fn done(reason: FinishReason) -> ChatEvent {
        ChatEvent::Done {
            reason,
            half_call: false,
        }
    }

    fn broken_off() -> ChatEvent {
        ChatEvent::Done {
            reason: FinishReason::Length,
            half_call: true,
        }
    }

    fn refused() -> ChatEvent {
        ChatEvent::Error {
            code: RelayErrorCode::Refused,
            detail: None,
        }
    }

    fn usage(input_tokens: u32, output_tokens: u32) -> ChatEvent {
        ChatEvent::Usage {
            input_tokens,
            output_tokens,
        }
    }

    /// OpenRouter's address, because it takes one more path through the parser.
    fn parser(kind: ProviderKind) -> ReplyParser {
        ReplyParser::new(&service(kind, "https://openrouter.ai/api/v1", "m"))
    }

    fn read(kind: ProviderKind, reply: &str) -> Vec<ChatEvent> {
        let mut parser = parser(kind);
        let mut events = parser.push(reply.as_bytes());
        events.extend(parser.finish());
        assert!(parser.ended());
        events
    }

    #[test]
    fn recorded_replies_become_the_same_events_wherever_they_are_cut() {
        use ProviderKind::*;
        for (name, kind, reply, expected) in [
            (
                "openrouter",
                OpenaiCompatible,
                OPENROUTER,
                vec![
                    thinks("She would smile."),
                    delta("Come in,"),
                    delta(" café’s open."),
                    usage(31, 12),
                    done(FinishReason::Stop),
                ],
            ),
            (
                "ollama",
                OpenaiCompatible,
                OLLAMA,
                vec![
                    thinks("Hm."),
                    delta("Wet"),
                    delta(" boots off"),
                    usage(26, 5),
                    done(FinishReason::Length),
                ],
            ),
            (
                "anthropic",
                Anthropic,
                ANTHROPIC,
                vec![
                    thinks("A greeting fits."),
                    delta("Hello"),
                    delta("! 🍞"),
                    usage(125, 15),
                    done(FinishReason::Stop),
                ],
            ),
            (
                "gemini",
                Gemini,
                GEMINI,
                vec![
                    thinks("Short and warm."),
                    delta("Good"),
                    delta(" evening."),
                    usage(20, 9),
                    done(FinishReason::Stop),
                ],
            ),
        ] {
            assert_eq!(read(kind, reply), expected, "{name}");
            assert_eq!(read(kind, &reply.replace('\n', "\r\n")), expected, "{name}");
            let mut parser = parser(kind);
            let mut events = Vec::new();
            for byte in reply.as_bytes() {
                events.extend(parser.push(&[*byte]));
            }
            events.extend(parser.finish());
            assert_eq!(events, expected, "{name}, byte by byte");
        }
    }

    #[test]
    fn a_reply_that_breaks_off_is_an_error() {
        for (kind, reply) in [
            (ProviderKind::OpenaiCompatible, OPENROUTER),
            (ProviderKind::Anthropic, ANTHROPIC),
            (ProviderKind::Gemini, GEMINI),
        ] {
            let cut: String = reply.lines().take(5).map(|l| format!("{l}\n")).collect();
            let last = read(kind, &cut).pop().unwrap();
            assert!(matches!(last, ChatEvent::Error { .. }), "{kind:?}");
        }
        for reply in ["", "<html>busy</html>", "data: {\"choices\":[{\"del"] {
            let events = read(ProviderKind::OpenaiCompatible, reply);
            assert_eq!(events.len(), 1);
            assert!(matches!(events[0], ChatEvent::Error { .. }));
        }
    }

    #[test]
    fn errors_inside_a_stream_end_it() {
        for (kind, reply, expected) in [
            (
                ProviderKind::OpenaiCompatible,
                r#"data: {"id":"x","error":{"code":429,"message":"Slow down","metadata":{"error_type":"rate_limit_exceeded"}},"choices":[{"index":0,"delta":{"content":""},"finish_reason":"error"}]}"#,
                RelayErrorCode::RateLimited,
            ),
            (
                ProviderKind::Anthropic,
                r#"data: {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}"#,
                RelayErrorCode::ServiceFailed,
            ),
            (
                ProviderKind::Gemini,
                r#"data: {"error":{"code":504,"message":"Too slow","status":"DEADLINE_EXCEEDED"}}"#,
                RelayErrorCode::TimedOut,
            ),
        ] {
            let mut parser = parser(kind);
            let events = parser.push(format!("{reply}\n\ndata: [DONE]\n\n").as_bytes());
            assert!(
                matches!(&events[..], [ChatEvent::Error { code, detail: Some(_) }] if *code == expected),
                "{kind:?}"
            );
            assert!(parser.finish().is_empty());
        }
    }

    #[test]
    fn refusals_are_told_apart_from_endings() {
        for (kind, reply) in [
            (
                ProviderKind::OpenaiCompatible,
                "data: {\"choices\":[{\"delta\":{\"refusal\":\"I can't help.\"}}]}\n\n\
                 data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n",
            ),
            (
                ProviderKind::OpenaiCompatible,
                "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"content_filter\"}]}\n\n",
            ),
            (
                ProviderKind::Anthropic,
                "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\"}}\n\n\
                 data: {\"type\":\"message_stop\"}\n\n",
            ),
            (
                ProviderKind::Gemini,
                "data: {\"promptFeedback\":{\"blockReason\":\"PROHIBITED_CONTENT\"}}\n\n",
            ),
            (
                ProviderKind::Gemini,
                "data: {\"candidates\":[{\"finishReason\":\"SAFETY\"}]}\n\n",
            ),
        ] {
            // Not even the refusal's own words count as the reply.
            assert_eq!(read(kind, reply), [refused()], "{reply}");
        }
    }

    #[test]
    fn a_refusal_in_words_alone_is_a_reply() {
        let reply = "data: {\"choices\":[{\"delta\":{\"content\":\"I can't help with that.\",\
                     \"refusal\":null},\"finish_reason\":\"stop\"}]}\n\n";
        assert_eq!(
            read(ProviderKind::OpenaiCompatible, reply),
            [delta("I can't help with that."), done(FinishReason::Stop)]
        );
    }

    #[test]
    fn a_blocked_reply_still_says_what_it_cost() {
        let reply = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Come\"}]}}]}\n\n\
                     data: {\"candidates\":[{\"finishReason\":\"SAFETY\"}],\
                     \"usageMetadata\":{\"promptTokenCount\":30,\"candidatesTokenCount\":2}}\n\n";
        assert_eq!(
            read(ProviderKind::Gemini, reply),
            [delta("Come"), usage(30, 2), refused()]
        );
    }

    #[test]
    fn a_service_has_less_time_once_it_has_begun() {
        for (field, begun) in [("role", false), ("content", true), ("reasoning", true)] {
            let mut parser = parser(ProviderKind::OpenaiCompatible);
            parser.push(b": OPENROUTER PROCESSING\n\n");
            assert_eq!(parser.patience(), FIRST_WORD);
            let piece = format!("data: {{\"choices\":[{{\"delta\":{{\"{field}\":\"a\"}}}}]}}\n\n");
            parser.push(piece.as_bytes());
            let expected = if begun { NEXT_WORD } else { FIRST_WORD };
            assert_eq!(parser.patience(), expected, "{field}");
        }
    }

    #[test]
    fn an_endless_line_is_cut_off() {
        let mut parser = parser(ProviderKind::OpenaiCompatible);
        let piece = vec![b'x'; 64 * 1024];
        let mut events = Vec::new();
        for _ in 0..64 {
            events.extend(parser.push(&piece));
        }
        assert_eq!(events.len(), 1);
        assert!(parser.line.len() <= MAX_EVENT_BYTES + piece.len());
    }

    fn asks(id: &str, arguments: &str, state: Option<&str>) -> ChatEvent {
        ChatEvent::ToolCall(ToolCall {
            id: id.into(),
            name: "search".into(),
            arguments: arguments.to_owned().into(),
            state: state.map(|state| state.to_owned().into()),
        })
    }

    #[test]
    fn tool_calls_come_out_whole() {
        let (tea, rain) = (r#"{"text":"tea"}"#, r#"{"text":"rain"}"#);
        let notes = r#"{"model":"m","value":[{"data":"xyz","type":"reasoning.encrypted"}]}"#;
        let signed = r#"{"model":"m","value":"SigA"}"#;
        for (name, kind, reply, expected) in [
            (
                "pieces, with notes",
                ProviderKind::OpenaiCompatible,
                include_str!("../tests/replies/openrouter-tools.txt"),
                vec![asks("call_1", tea, Some(notes)), asks("call_2", rain, None)],
            ),
            (
                "whole, all counted as the first, ended by stop",
                ProviderKind::OpenaiCompatible,
                include_str!("../tests/replies/ollama-tools.txt"),
                vec![asks("call_1", tea, None), asks("call_2", rain, None)],
            ),
            (
                "anthropic",
                ProviderKind::Anthropic,
                include_str!("../tests/replies/anthropic-tools.txt"),
                vec![
                    delta("Looking."),
                    asks("toolu_1", tea, None),
                    asks("toolu_2", "{}", None),
                ],
            ),
            (
                "gemini",
                ProviderKind::Gemini,
                include_str!("../tests/replies/gemini-tools.txt"),
                vec![asks("fc_1", tea, Some(signed)), asks("call_1", rain, None)],
            ),
        ] {
            let mut events = read(kind, reply);
            assert_eq!(events.pop(), Some(done(FinishReason::ToolCalls)), "{name}");
            assert!(
                matches!(events.pop(), Some(ChatEvent::Usage { .. })),
                "{name}"
            );
            assert_eq!(events, expected, "{name}");
        }
    }

    #[test]
    fn half_a_tool_call_is_never_passed_on() {
        let reply = |arguments: &str, reason: &str| {
            format!(
                "data: {{\"choices\":[{{\"delta\":{{\"tool_calls\":[{{\"index\":0,\"id\":\"1\",\
                 \"function\":{{\"name\":\"search\",\"arguments\":\"{arguments}\"}}}}]}},\
                 \"finish_reason\":\"{reason}\"}}]}}\n\ndata: [DONE]\n\n"
            )
        };
        let events =
            |arguments, reason| read(ProviderKind::OpenaiCompatible, &reply(arguments, reason));
        // Only that there was one comes out.
        for arguments in ["{", ""] {
            assert_eq!(events(arguments, "length"), [broken_off()]);
        }
        // One that was finished before the room ran out is not lost.
        assert!(matches!(
            events("{}", "length")[..],
            [
                ChatEvent::ToolCall(_),
                ChatEvent::Done {
                    reason: FinishReason::Length,
                    half_call: false
                }
            ]
        ));
        // Of two the first is passed on alone if the second is half.
        let two = |reason: &str| {
            let call = |at: u8, arguments: &str| {
                format!(
                    "{{\"index\":{at},\"id\":\"{at}\",\"function\":{{\"name\":\"draft\",\"arguments\":\"{arguments}\"}}}}"
                )
            };
            format!(
                "data: {{\"choices\":[{{\"delta\":{{\"tool_calls\":[{},{}]}},\
                 \"finish_reason\":\"{reason}\"}}]}}\n\ndata: [DONE]\n\n",
                call(0, "{}"),
                call(1, "{"),
            )
        };
        match &read(ProviderKind::OpenaiCompatible, &two("length"))[..] {
            [ChatEvent::ToolCall(call), end] => {
                assert_eq!((call.id.as_str(), end), ("0", &broken_off()));
            }
            events => panic!("{events:?}"),
        }
        // A refused answer gives none, whole or not.
        assert_eq!(
            read(ProviderKind::OpenaiCompatible, &two("content_filter")),
            [refused()]
        );
        assert_eq!(events("{}", "content_filter"), [refused()]);
        for arguments in ["{", "[]", "3"] {
            let events = events(arguments, "tool_calls");
            assert!(
                matches!(events[..], [ChatEvent::Error { .. }]),
                "{arguments}"
            );
        }
    }

    fn piece(index: u8, id: &str, arguments: &str) -> String {
        let call = json!({
            "index": index, "id": id, "function": { "name": id, "arguments": arguments },
        });
        let piece = json!({ "choices": [{ "delta": { "tool_calls": [call] } }] });
        format!("data: {piece}\n\n")
    }

    fn end(reason: &str) -> String {
        let piece = json!({ "choices": [{ "delta": {}, "finish_reason": reason }] });
        format!("data: {piece}\n\ndata: [DONE]\n\n")
    }

    /// The names of the calls, and how it ended.
    fn told(events: &[ChatEvent]) -> (Vec<&str>, Option<&ChatEvent>) {
        let calls = events
            .iter()
            .filter_map(|event| match event {
                ChatEvent::ToolCall(call) => {
                    serde_json::from_str::<serde_json::Map<String, Value>>(call.arguments.expose())
                        .unwrap();
                    Some(call.name.as_str())
                }
                _ => None,
            })
            .collect();
        (calls, events.last())
    }

    fn failed(code: RelayErrorCode) -> ChatEvent {
        ChatEvent::Error { code, detail: None }
    }

    /// A scene and three people, each call in two pieces.
    fn scene() -> [String; 8] {
        let half = |index, id| piece(index, id, "{\"name\":");
        let rest = |index| piece(index, "", "\"Mara\"}");
        [
            half(0, "scene"),
            rest(0),
            half(1, "one"),
            rest(1),
            half(2, "two"),
            rest(2),
            half(3, "three"),
            rest(3),
        ]
    }

    #[test]
    fn a_whole_call_comes_out_when_the_next_one_begins() {
        let mut parser = parser(ProviderKind::OpenaiCompatible);
        let counts: Vec<usize> = scene()
            .iter()
            .map(|piece| parser.push(piece.as_bytes()).len())
            .collect();
        assert_eq!(counts, [0, 0, 1, 0, 1, 0, 1, 0]);
        let last = parser.push(end("tool_calls").as_bytes());
        assert_eq!(
            told(&last),
            (vec!["three"], Some(&done(FinishReason::ToolCalls)))
        );

        // Anthropic says itself when one is finished.
        let reply = include_str!("../tests/replies/anthropic-tools.txt");
        let (before, _) = reply.split_once("message_delta").unwrap();
        let mut parser = self::parser(ProviderKind::Anthropic);
        assert_eq!(told(&parser.push(before.as_bytes())).0.len(), 2);
    }

    #[test]
    fn whatever_ends_a_reply_too_early_leaves_the_whole_calls() {
        let all = ["scene", "one", "two", "three"];
        let pieces = scene();
        for came in 1..=pieces.len() {
            let cut = pieces[..came].concat();
            let whole = &all[..came / 2];
            let code = RelayErrorCode::Interrupted;
            let events = read(ProviderKind::OpenaiCompatible, &cut);
            assert_eq!(
                told(&events),
                (whole.to_vec(), Some(&failed(code))),
                "{came}"
            );

            let code = RelayErrorCode::Silent;
            let mut parser = parser(ProviderKind::OpenaiCompatible);
            let mut events = parser.push(cut.as_bytes());
            events.extend(parser.hang_up(code));
            assert_eq!(
                told(&events),
                (whole.to_vec(), Some(&failed(code))),
                "{came}"
            );
            assert!(parser.ended() && parser.hang_up(code).is_empty());

            for broken in ["data: {\n\n", "data: {\"error\":{\"code\":500}}\n\n"] {
                let events = read(ProviderKind::OpenaiCompatible, &(cut.clone() + broken));
                let (calls, last) = told(&events);
                assert_eq!(calls, whole, "{came} {broken}");
                assert!(
                    matches!(
                        last,
                        Some(ChatEvent::Error {
                            code: RelayErrorCode::ServiceFailed,
                            ..
                        })
                    ),
                    "{came} {broken}"
                );
            }
        }
    }

    #[test]
    fn one_call_that_makes_no_sense_does_not_take_the_others_with_it() {
        for bad in 0..4 {
            let mut reply = String::new();
            let mut whole = vec!["a", "b", "c", "d"];
            for (at, name) in whole.iter().enumerate() {
                let arguments = if at == bad { "{\"name\":\"Mara" } else { "{}" };
                reply += &piece(at.try_into().unwrap(), name, arguments);
            }
            whole.remove(bad);
            let events = read(
                ProviderKind::OpenaiCompatible,
                &(reply.clone() + &end("tool_calls")),
            );
            assert_eq!(
                told(&events),
                (whole.clone(), Some(&done(FinishReason::Other)))
            );
            let events = read(ProviderKind::OpenaiCompatible, &(reply + &end("length")));
            assert_eq!(told(&events), (whole, Some(&broken_off())));
        }
    }

    #[test]
    fn a_refusal_at_the_end_is_the_last_word() {
        let mut reply = scene().concat();
        for ending in [
            end("content_filter"),
            "data: {\"choices\":[{\"delta\":{\"refusal\":\"No.\"}}]}\n\n".to_owned(),
            "data: {\"error\":{\"code\":\"content_filter\"}}\n\n".to_owned(),
        ] {
            let events = read(ProviderKind::OpenaiCompatible, &(reply.clone() + &ending));
            // The last one was not out yet, and stays in.
            let (calls, last) = told(&events);
            assert_eq!(calls, ["scene", "one", "two"], "{ending}");
            assert!(
                matches!(
                    last,
                    Some(ChatEvent::Error {
                        code: RelayErrorCode::Refused,
                        ..
                    })
                ),
                "{ending}"
            );
        }
        // Also if the line breaks right after it.
        reply += "data: {\"choices\":[{\"delta\":{\"refusal\":\"No.\"}}]}\n\n";
        let mut parser = parser(ProviderKind::OpenaiCompatible);
        parser.push(reply.as_bytes());
        assert_eq!(parser.hang_up(RelayErrorCode::Silent), [refused()]);
    }

    #[test]
    fn an_empty_piece_after_a_call_is_no_call() {
        let empty = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\
                     \"function\":{\"arguments\":\"\"}}]}}]}\n\n";
        let reply = piece(0, "a", "{}") + &piece(1, "b", "{}") + empty + &end("tool_calls");
        let events = read(ProviderKind::OpenaiCompatible, &reply);
        assert_eq!(
            told(&events),
            (vec!["a", "b"], Some(&done(FinishReason::ToolCalls)))
        );
    }

    #[test]
    fn a_call_in_pieces_counts_as_begun_and_one_in_one_piece_does_not() {
        let mut parser = parser(ProviderKind::OpenaiCompatible);
        parser.push(piece(0, "a", "{\"name\":").as_bytes());
        assert_eq!(parser.patience(), FIRST_WORD);
        parser.push(piece(0, "", "\"Mara\"}").as_bytes());
        assert_eq!(parser.patience(), NEXT_WORD);

        // Ollama is silent while it writes the next one, which can take long.
        let mut parser = self::parser(ProviderKind::OpenaiCompatible);
        parser.push(piece(0, "a", "{}").as_bytes());
        assert_eq!(parser.push(piece(0, "b", "{}").as_bytes()).len(), 1);
        assert_eq!(parser.patience(), FIRST_WORD);
    }

    #[test]
    fn notes_stay_with_the_call_that_they_came_before() {
        let note = |text: &str| {
            let piece = json!({
                "choices": [{ "delta": { "reasoning_details": [{ "data": text }] } }],
            });
            format!("data: {piece}\n\n")
        };
        let reply = note("1") + &piece(0, "a", "{}") + &note("2") + &piece(1, "b", "{}");
        let calls: Vec<ToolCall> = read(
            ProviderKind::OpenaiCompatible,
            &(reply + &note("3") + &end("tool_calls")),
        )
        .into_iter()
        .filter_map(|event| match event {
            ChatEvent::ToolCall(call) => Some(call),
            _ => None,
        })
        .collect();
        let service = service(
            ProviderKind::OpenaiCompatible,
            "https://openrouter.ai/api/v1",
            "m",
        );
        let sent = crate::tools::openai_calls(&service, "", &calls);
        assert_eq!(
            sent["reasoning_details"],
            json!([{ "data": "1" }, { "data": "2" }, { "data": "3" }])
        );
    }

    /// The same in Anthropic's format, which also ends a block that it cut off.
    #[test]
    fn half_a_tool_call_of_anthropic_is_told() {
        let reply = |pieces: &[&str], stops: bool| {
            let mut all = concat!(
                "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":",
                "{\"type\":\"tool_use\",\"id\":\"a\",\"name\":\"draft\",\"input\":{}}}\n\n"
            )
            .to_owned();
            for piece in pieces {
                let data = serde_json::json!({
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": { "type": "input_json_delta", "partial_json": piece },
                });
                all += &format!("data: {data}\n\n");
            }
            if stops {
                all += "data: {\"type\":\"content_block_stop\",\"index\":0}\n\n";
            }
            all += concat!(
                "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\n\n",
                "data: {\"type\":\"message_stop\"}\n\n"
            );
            read(ProviderKind::Anthropic, &all)
        };
        for stops in [true, false] {
            assert_eq!(reply(&["{\"kind\":", "\"char"], stops), [broken_off()]);
            let whole = reply(&["{\"kind\":", "\"character\"}"], stops);
            assert!(matches!(
                &whole[..],
                [ChatEvent::ToolCall(_), end] if *end == done(FinishReason::Length)
            ));
        }
    }
}
