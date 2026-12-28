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
/// and call [`finish`](Self::finish) when the connection closes. Exactly one
/// `Done` or `Error` comes out, always last.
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
    /// Text or thinking has come.
    begun: bool,
    calls: Pending,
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
            calls: Pending::default(),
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
                self.fail(&mut events);
            } else if piece.ends_with(b"\n") {
                self.end_line(&mut events);
            }
        }
        self.begun |= !events.is_empty();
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
                self.fail(&mut events);
            }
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
            self.fail(events);
            return;
        };
        if value.get("error").is_some_and(|error| !error.is_null()) {
            events.push(from_json(0, Some(&value)));
            self.ended = true;
            return;
        }
        match self.kind {
            // The others take no chats, see `ProviderKind::serves`.
            ProviderKind::OpenaiCompatible
            | ProviderKind::Automatic1111
            | ProviderKind::Comfyui => self.openai(&value, data.len(), events),
            ProviderKind::Anthropic => self.anthropic(&value, events),
            ProviderKind::Gemini => self.gemini(&value, events),
        }
        if !self.ended && self.calls.bytes() + self.notes_bytes > MAX_EVENT_BYTES {
            self.fail(events);
        }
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
        if let (Some(notes), Some(more)) = (&mut self.notes, delta["reasoning_details"].as_array())
        {
            self.notes_bytes += data_bytes;
            notes.extend_from_slice(more);
        }
        say(events, delta["content"].as_str());
        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            let function = &call["function"];
            self.calls.add(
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
                    self.calls.add(index, "", "", piece);
                }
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
        // Refused: the calls were not meant to happen.
        if !self.refused && !self.calls.is_empty() {
            let is_cut = self.reason == Some(FinishReason::Length);
            let calls = if is_cut {
                // The last one is mostly half, and the others are whole.
                Some(self.calls.finished())
            } else {
                self.calls.finish()
            };
            let Some(mut calls) = calls else {
                return self.fail(events);
            };
            if let Some(first) = calls.first_mut()
                && let Some(notes) = self.notes.take().filter(|notes| !notes.is_empty())
            {
                first.state = Some(pack_state(&self.model, notes.into()));
            }
            events.extend(calls.into_iter().map(ChatEvent::ToolCall));
            if !is_cut {
                // Gemini and some local servers end this with "stop".
                self.reason = Some(FinishReason::ToolCalls);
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
            }
        });
        self.ended = true;
    }

    fn fail(&mut self, events: &mut Vec<ChatEvent>) {
        events.push(ChatEvent::Error {
            code: RelayErrorCode::ServiceFailed,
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
        ChatEvent::Done { reason }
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
        for arguments in ["{", ""] {
            assert_eq!(events(arguments, "length"), [done(FinishReason::Length)]);
        }
        // One that was finished before the room ran out is not lost.
        assert!(matches!(
            events("{}", "length")[..],
            [
                ChatEvent::ToolCall(_),
                ChatEvent::Done {
                    reason: FinishReason::Length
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
                assert_eq!((call.id.as_str(), end), ("0", &done(FinishReason::Length)));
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
}
