//! A picture from ComfyUI. It has no sign-in and lists its jobs with their
//! descriptions, so a job is deleted there however it ends.

use std::time::Duration;

use axum::{
    body::Bytes,
    http::{StatusCode, header},
};
use futures_util::StreamExt;
use inn_protocol::{ErrorCode, Picture, PictureSetup, RelayErrorCode};
use inn_providers::{
    Caller, Chance, ComfyJob, Heard, HttpCall, Service, check_version, failure, workflow_writes,
};
use reqwest::Upgraded;
use tokio::{
    sync::OwnedSemaphorePermit,
    time::{Instant, sleep, timeout},
};
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{
        Message,
        handshake::{client::generate_key, derive_accept_key},
        protocol::{Role, WebSocketConfig},
    },
};
use uuid::Uuid;

use super::{Relay, stream};
use crate::error::ApiError;

/// As large as the pictures of other services.
const MAX_MESSAGE_BYTES: usize = 18 * 1024 * 1024;
/// Previews and progress come as well.
const MAX_BYTES: usize = 64 * 1024 * 1024;
/// It stops between two steps, which can take long on a small computer.
const STOPPING: Duration = Duration::from_secs(60);
/// For a job that has not begun, and may just do so.
const BEGINNING: Duration = Duration::from_secs(2);
/// Between further attempts, when nobody saw the job end. The last is after an hour.
const LATER: [Duration; 5] = [
    Duration::from_secs(15),
    Duration::from_secs(45),
    Duration::from_mins(4),
    Duration::from_mins(10),
    Duration::from_mins(45),
];
const TIDYING: Duration = Duration::from_secs(10);

const FAILED: RelayErrorCode = RelayErrorCode::ServiceFailed;

/// Lives until the job is deleted, also when the browser hangs up.
pub(super) struct Job {
    relay: Relay,
    job: ComfyJob,
    /// Refused before anything is sent.
    writes: bool,
    socket: Option<WebSocketStream<Upgraded>>,
    left: usize,
    /// It may be in the waiting list or in the history.
    known: bool,
    began: bool,
    over: bool,
}

impl Job {
    pub fn new(
        relay: &Relay,
        service: &Service,
        setup: &PictureSetup,
        picture: &Picture,
    ) -> Result<Self, ApiError> {
        let id = Uuid::new_v4();
        let chance = Chance {
            job: id,
            client: Uuid::new_v4(),
            // Nobody has to guess it: it only makes each picture another one.
            seed: Uuid::new_v4().as_fields().0,
        };
        let job = ComfyJob::new(service, setup, picture, chance, Caller::Server)
            .ok_or(ApiError(ErrorCode::BadRequest))?;
        Ok(Self {
            relay: relay.clone(),
            job,
            writes: workflow_writes(setup),
            socket: None,
            left: MAX_BYTES,
            known: false,
            began: false,
            over: false,
        })
    }

    /// `charged` is set once it may have worked. The place in memory is taken when
    /// the picture is about to come.
    pub async fn make(
        &mut self,
        charged: &mut bool,
    ) -> Result<(Bytes, OwnedSemaphorePermit), RelayErrorCode> {
        if self.writes {
            return Err(RelayErrorCode::KeepsRecord);
        }
        let version = self.relay.prepare(self.job.version()).send().await;
        check_version(&answered(version).await?)?;
        // Before the job, or the picture could come while nobody listens.
        self.socket = Some(self.connect().await?);
        self.known = true;
        let started = self.relay.prepare(self.job.start()).send().await;
        let started = answered(started).await?;
        *charged = true;
        if !self.job.started(&started) {
            return Err(RelayErrorCode::TooOld);
        }
        let mut made = None;
        let mut place = None;
        while !self.over {
            match self.next().await.ok_or(FAILED)? {
                Message::Text(text) => {
                    if self.hear(&text) == Heard::Sending && place.is_none() {
                        let places = self.relay.places.0.clone();
                        place = Some(places.acquire_owned().await.map_err(|_| FAILED)?);
                    }
                }
                // The first, if the workflow makes several.
                Message::Binary(message) if made.is_none() => {
                    made = self.job.see(&message).map(|file| message.slice_ref(file));
                }
                _ => {}
            }
        }
        made.zip(place).ok_or(FAILED)
    }

    /// Over the relay's own connection, so that no redirect is followed and
    /// nothing but the admin's address is asked.
    async fn connect(&mut self) -> Result<WebSocketStream<Upgraded>, RelayErrorCode> {
        let key = generate_key();
        let request = self.relay.prepare(self.job.socket());
        let answer = request
            .header(header::CONNECTION, "Upgrade")
            .header(header::UPGRADE, "websocket")
            .header(header::SEC_WEBSOCKET_VERSION, "13")
            .header(header::SEC_WEBSOCKET_KEY, &key)
            .send()
            .await
            .map_err(|error| stream::send_failure(&error))?;
        let status = answer.status();
        if status.is_client_error() || status.is_server_error() {
            let body = stream::read_up_to(answer, stream::MAX_ERROR_BYTES).await;
            return Err(stream::code_of(&failure(status.as_u16(), &body)));
        }
        let accepted = answer.headers().get(header::SEC_WEBSOCKET_ACCEPT);
        let right = accepted.is_some_and(|value| *value == *derive_accept_key(key.as_bytes()));
        if status != StatusCode::SWITCHING_PROTOCOLS || !right {
            return Err(FAILED);
        }
        let connection = answer.upgrade().await.map_err(|_| FAILED)?;
        let config = WebSocketConfig::default()
            .read_buffer_size(16 * 1024)
            .write_buffer_size(0)
            .max_message_size(Some(MAX_MESSAGE_BYTES))
            .max_frame_size(Some(MAX_MESSAGE_BYTES));
        Ok(WebSocketStream::from_raw_socket(connection, Role::Client, Some(config)).await)
    }

    /// `None` once nothing more comes. Errors of the socket can hold what was
    /// said there, so they end here.
    async fn next(&mut self) -> Option<Message> {
        let message = self.socket.as_mut()?.next().await?.ok()?;
        // An empty message costs something too.
        self.left = self.left.checked_sub(message.len() + 16)?;
        Some(message)
    }

    fn hear(&mut self, text: &str) -> Heard {
        let heard = self.job.hear(text);
        self.began |= heard != Heard::Nothing;
        self.over |= heard == Heard::Over;
        heard
    }

    /// Stops the job if it is not over, and deletes it from every list there. If
    /// this server stops before that, an entry stays behind.
    pub async fn tidy(mut self) {
        if !self.known {
            return;
        }
        if !self.over {
            let stop = self.job.stop();
            self.relay.send_all(stop).await;
            // It enters the history only when it is over. That it has begun can
            // become known in here, and then it gets longer.
            let start = Instant::now();
            while !self.over {
                let patience = if self.began { STOPPING } else { BEGINNING };
                let left = patience.saturating_sub(start.elapsed());
                match timeout(left, self.next()).await {
                    Ok(Some(Message::Text(text))) => drop(self.hear(&text)),
                    Ok(Some(_)) => {}
                    // The socket is gone, or the time is up.
                    _ => break,
                }
            }
        }
        let forget = self.job.forget();
        if self.relay.send_all(forget).await && self.over {
            return;
        }
        // It may still run, such as while it loads a model, or could not be reached.
        let calls = [self.job.stop(), self.job.forget()].concat();
        let relay = self.relay.clone();
        // With the socket and the description.
        drop(self);
        for pause in LATER {
            sleep(pause).await;
            relay.send_all(calls.clone()).await;
        }
    }
}

async fn answered(
    answer: Result<reqwest::Response, reqwest::Error>,
) -> Result<Vec<u8>, RelayErrorCode> {
    let answer = answer.map_err(|error| stream::send_failure(&error))?;
    let status = answer.status();
    let body = stream::read_up_to(answer, stream::MAX_ERROR_BYTES).await;
    if status.is_success() {
        Ok(body)
    } else {
        Err(stream::code_of(&failure(status.as_u16(), &body)))
    }
}

impl Relay {
    /// Whether all of them worked.
    async fn send_all(&self, calls: Vec<HttpCall>) -> bool {
        let mut worked = true;
        for call in calls {
            let sent = timeout(TIDYING, self.prepare(call).send()).await;
            if !matches!(sent, Ok(Ok(answer)) if answer.status().is_success()) {
                tracing::warn!("a picture service did not delete a job");
                worked = false;
            }
        }
        worked
    }
}
