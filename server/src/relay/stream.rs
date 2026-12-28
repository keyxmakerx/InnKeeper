//! One reply, from the service to the browser.

use std::{mem, time::Duration};

use axum::body::Bytes;
use inn_protocol::{ChatEvent, Private, RelayErrorCode};
use inn_providers::{HttpCall, ReplyParser, Service, failure};
use tokio::{
    sync::mpsc::Sender,
    time::{Instant, MissedTickBehavior, interval, sleep, timeout_at},
};
use uuid::Uuid;

use super::{
    troubles::Troubles,
    usage::{self, Tokens, Turn},
};
use crate::AppState;

/// Text leaves in steps of this length. The rhythm of single words, visible to
/// anyone watching the encrypted connection, says something about the text.
const STEP: Duration = Duration::from_millis(100);
/// A quiet connection gets a comment, so that proxies keep it open.
const QUIET_STEPS: u32 = 150;
const MAX_DURATION: Duration = Duration::from_secs(15 * 60);
pub(super) const MAX_ERROR_BYTES: usize = 64 * 1024;

pub(super) async fn run(
    state: AppState,
    user: Uuid,
    turn: Turn,
    service_id: Uuid,
    service: Service,
    call: HttpCall,
    sender: Sender<Bytes>,
) {
    let sent = call.body.as_ref().map_or(0, |body| body.expose().len());
    let mut reply = Reply {
        sender: sender.clone(),
        service_id,
        troubles: state.relay.troubles.clone(),
        waiting: Vec::new(),
        quiet_steps: 0,
        written: 0,
        counted: None,
        so_far: (0, 0),
        charged: true,
    };
    tokio::select! {
        // The browser hung up. Leaving this block drops the connection to the
        // service, which stops writing, and charging, there too.
        () = sender.closed() => {}
        () = reply.stream(&state, &service, call) => {}
        // A browser that stays connected but reads nothing.
        () = sleep(MAX_DURATION + STEP) => {}
    }
    if reply.charged {
        // Without a full count from the service, about four bytes make a token.
        let (input, output) = reply.so_far;
        let tokens = reply.counted.unwrap_or(Tokens {
            input: input.max(estimate(sent)),
            output: output.max(estimate(reply.written)),
        });
        // A failure is logged where it happens, and the reply is out already.
        let _ = usage::record(&state.db, user, service_id, tokens).await;
    }
    drop(turn);
}

struct Reply {
    sender: Sender<Bytes>,
    service_id: Uuid,
    troubles: Troubles,
    /// Events for the next step.
    waiting: Vec<ChatEvent>,
    quiet_steps: u32,
    /// Bytes of text so far, thinking and tool calls included.
    written: usize,
    /// The service's own count, once the reply is complete.
    counted: Option<Tokens>,
    /// What it had counted until then.
    so_far: (u32, u32),
    /// False once the service has refused the request. Hanging up early must not
    /// make a request free.
    charged: bool,
}

impl Reply {
    async fn stream(&mut self, state: &AppState, service: &Service, call: HttpCall) {
        let end = Instant::now() + MAX_DURATION;
        let mut steps = interval(STEP);
        steps.set_missed_tick_behavior(MissedTickBehavior::Delay);

        let mut parser = ReplyParser::new(service);
        let mut silent_until = Instant::now() + parser.patience();
        let mut sending =
            std::pin::pin!(timeout_at(silent_until, state.relay.prepare(call).send()));
        let answer = loop {
            tokio::select! {
                answer = &mut sending => break answer,
                _ = steps.tick() => self.step().await,
            }
        };
        let mut answer = match answer {
            Ok(Ok(answer)) => answer,
            Ok(Err(error)) => {
                self.charged = false;
                return self.fail(send_failure(&error)).await;
            }
            Err(_) => return self.fail(RelayErrorCode::Silent).await,
        };
        silent_until = Instant::now() + parser.patience();
        let status = answer.status();
        if !status.is_success() {
            self.charged = false;
            let body = timeout_at(silent_until, read_up_to(answer, MAX_ERROR_BYTES));
            let body = body.await.unwrap_or_default();
            self.take(vec![failure(status.as_u16(), &body)]);
            return self.flush().await;
        }

        while !parser.ended() {
            tokio::select! {
                piece = timeout_at(end.min(silent_until), answer.chunk()) => match piece {
                    Ok(Ok(Some(piece))) => {
                        self.take(parser.push(&piece));
                        silent_until = Instant::now() + parser.patience();
                        self.so_far = parser.counted();
                    }
                    // Closed or broken: the parser knows which one it was.
                    Ok(_) => self.take(parser.finish()),
                    Err(_) if end <= silent_until => {
                        self.take(parser.hang_up(RelayErrorCode::TimedOut));
                    }
                    Err(_) => self.take(parser.hang_up(RelayErrorCode::Silent)),
                },
                _ = steps.tick() => self.step().await,
            }
        }
        steps.tick().await;
        self.flush().await;
    }

    fn take(&mut self, events: Vec<ChatEvent>) {
        for event in events {
            match (&event, self.waiting.last_mut()) {
                (
                    ChatEvent::Usage {
                        input_tokens,
                        output_tokens,
                    },
                    _,
                ) => {
                    self.counted = Some(Tokens {
                        input: *input_tokens,
                        output: *output_tokens,
                    });
                }
                (ChatEvent::Delta { text }, last) => {
                    self.written += text.expose().len();
                    if let Some(ChatEvent::Delta { text: so_far }) = last {
                        join(so_far, text);
                        continue;
                    }
                }
                (ChatEvent::Reasoning { text }, last) => {
                    self.written += text.expose().len();
                    if let Some(ChatEvent::Reasoning { text: so_far }) = last {
                        join(so_far, text);
                        continue;
                    }
                }
                (ChatEvent::ToolCall(call), _) => self.written += call.arguments.expose().len(),
                (ChatEvent::Done { .. }, _) => self.troubles.over(self.service_id),
                _ => {}
            }
            let event = self.for_users(event);
            self.waiting.push(event);
        }
    }

    /// Users learn what kind of problem it is, and nothing in the service's own
    /// words: those can name the admin's account, credit, network or key.
    fn for_users(&self, event: ChatEvent) -> ChatEvent {
        let ChatEvent::Error { code, .. } = event else {
            return event;
        };
        self.troubles.failed(self.service_id, code);
        // That a chat broke somebody's content rules is a fact about its content.
        if code != RelayErrorCode::Refused {
            tracing::warn!(service = %self.service_id, ?code, "an AI service failed");
        }
        ChatEvent::Error { code, detail: None }
    }

    async fn fail(&mut self, code: RelayErrorCode) {
        self.take(vec![ChatEvent::Error { code, detail: None }]);
        self.flush().await;
    }

    async fn step(&mut self) {
        if !self.waiting.is_empty() {
            self.flush().await;
            return;
        }
        self.quiet_steps += 1;
        if self.quiet_steps >= QUIET_STEPS {
            self.send(b": waiting\n\n".to_vec()).await;
        }
    }

    async fn flush(&mut self) {
        let mut piece = Vec::new();
        for event in mem::take(&mut self.waiting) {
            piece.extend_from_slice(b"data: ");
            // Writing these plain types to memory cannot fail.
            let _ = serde_json::to_writer(&mut piece, &event);
            piece.extend_from_slice(b"\n\n");
        }
        self.send(piece).await;
    }

    async fn send(&mut self, piece: Vec<u8>) {
        self.quiet_steps = 0;
        // Fails only when the browser is gone, which `run` notices by itself.
        let _ = self.sender.send(piece.into()).await;
    }
}

fn join(so_far: &mut Private<String>, text: &Private<String>) {
    let mut joined = mem::take(so_far).into_inner();
    joined.push_str(text.expose());
    *so_far = joined.into();
}

pub(super) fn estimate(bytes: usize) -> u32 {
    (bytes / 4).try_into().unwrap_or(u32::MAX)
}

/// The error itself holds the address, so only its kind goes further.
pub(super) fn send_failure(error: &reqwest::Error) -> RelayErrorCode {
    if error.is_timeout() {
        RelayErrorCode::TimedOut
    } else {
        RelayErrorCode::Unreachable
    }
}

pub(super) fn code_of(event: &ChatEvent) -> RelayErrorCode {
    match event {
        ChatEvent::Error { code, .. } => *code,
        _ => RelayErrorCode::ServiceFailed,
    }
}

pub(super) async fn read_up_to(mut answer: reqwest::Response, most: usize) -> Vec<u8> {
    // Growing step by step would take up to twice as much.
    let told = answer.content_length().unwrap_or_default();
    let mut body = Vec::with_capacity(usize::try_from(told).unwrap_or(most).min(most));
    while let Ok(Some(piece)) = answer.chunk().await {
        let room = most - body.len();
        body.extend_from_slice(&piece[..piece.len().min(room)]);
        if body.len() == most {
            break;
        }
    }
    body
}
