//! One picture, from the service to the browser.
//!
//! Description and picture are here only in memory. Pictures are large, so few
//! are held at once, whoever asked for them.

use std::{sync::Arc, time::Duration};

use axum::body::Bytes;
use inn_protocol::{
    ErrorCode, ModelPurpose, PictureFailed, PictureRequest, ProviderKind, RelayErrorCode,
};
use inn_providers::{
    Caller, HttpCall, Service, failure, keeps_record, picture_call, picture_fits, read_picture,
    record_call,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, mpsc},
    time::{interval, timeout},
};
use uuid::Uuid;

use super::{
    Relay, apart, comfy, services, stream,
    usage::{self, Turn},
};
use crate::{AppState, error::ApiError, uploads::Upload};

pub(super) const MAX_REQUEST_BYTES: usize = 128 * 1024;
/// As text, which is a third longer than the picture.
const MAX_ANSWER_BYTES: usize = 24 * 1024 * 1024;
const MAX_FLAGS_BYTES: usize = 1024 * 1024;
const PATIENCE: Duration = Duration::from_secs(5 * 60);
/// A proxy in between hangs up on a quiet connection, usually after a minute.
const STILL_WORKING: Duration = Duration::from_secs(15);
/// A browser that reads slowly must not keep its place for long.
const SENDING: Duration = Duration::from_secs(60);
const PIECE: usize = 64 * 1024;

/// Places for pictures that have arrived, for everyone together.
#[derive(Clone)]
pub(super) struct Places(pub Arc<Semaphore>);

impl Default for Places {
    fn default() -> Self {
        Self(Arc::new(Semaphore::new(6)))
    }
}

/// Answers with the frames that [`PictureRequest`] describes.
pub(super) async fn run(
    state: AppState,
    user: Uuid,
    turn: Turn,
    upload: Upload,
) -> Result<mpsc::Receiver<Bytes>, ApiError> {
    let request = read(&upload.body)?;
    drop(upload);
    usage::check_pictures(&state.db, user).await?;
    let chosen = services::for_model(
        &state.db,
        &state.secret,
        request.model,
        request.reader,
        ModelPurpose::Pictures,
    )
    .await?;
    let service = chosen.service;
    let setup = chosen.picture_setup.unwrap_or_default();
    let mut work = if service.kind == ProviderKind::Comfyui {
        let job = comfy::Job::new(&state.relay, &service, &setup, &request.picture)?;
        Work::Comfy(Box::new(job))
    } else {
        picture_call(&service, &setup, &request.picture, Caller::Server)
            .map(|call| Work::Call(Some(call)))
            .ok_or(ApiError(ErrorCode::BadRequest))?
    };

    let (sender, receiver) = mpsc::channel(1);
    // By itself, so that the count is kept when the browser hangs up.
    tokio::spawn(async move {
        let mut charged = false;
        let made = {
            let making = async {
                match &mut work {
                    Work::Call(call) => make(&state, &service, call.take(), &mut charged).await,
                    Work::Comfy(job) => job.make(&mut charged).await,
                }
            };
            let mut making = std::pin::pin!(timeout(PATIENCE, making));
            let mut beats = interval(STILL_WORKING);
            loop {
                tokio::select! {
                    // Leaving this block drops the connection to the service.
                    () = sender.closed() => break None,
                    made = &mut making => {
                        break Some(made.unwrap_or(Err(RelayErrorCode::TimedOut)));
                    }
                    _ = beats.tick() => {
                        // One that has not been read yet does as well.
                        let _ = sender.try_send(Bytes::from_static(&[0]));
                    }
                }
            }
        };
        if charged {
            // A failure is logged where it happens. The picture still counts.
            let _ = usage::record_picture(&state.db, user, chosen.service_id).await;
        }
        match made {
            None => {}
            Some(Ok((picture, place))) => {
                state.relay.troubles.over(chosen.service_id);
                let _ = timeout(SENDING, send(&sender, picture)).await;
                drop(place);
            }
            Some(Err(code)) => {
                state.relay.troubles.failed(chosen.service_id, code);
                // That a description broke content rules is a fact about it.
                if code != RelayErrorCode::Refused {
                    tracing::warn!(service = %chosen.service_id, ?code, "an AI service failed");
                }
                let mut frame = vec![2];
                // Writing this plain type to memory cannot fail.
                let _ = serde_json::to_writer(&mut frame, &PictureFailed { code });
                let _ = timeout(SENDING, sender.send(frame.into())).await;
            }
        }
        drop((turn, sender));
        if let Work::Comfy(job) = work {
            job.tidy().await;
        }
    });
    Ok(receiver)
}

enum Work {
    /// Taken when it is sent.
    Call(Option<HttpCall>),
    Comfy(Box<comfy::Job>),
}

/// The errors of the parser quote the input, so they end here.
fn read(body: &[u8]) -> Result<PictureRequest, ApiError> {
    serde_json::from_slice(body)
        .ok()
        .filter(|request: &PictureRequest| picture_fits(&request.picture))
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// `charged` is set while the service may have worked, and may want money.
async fn make(
    state: &AppState,
    service: &Service,
    call: Option<HttpCall>,
    charged: &mut bool,
) -> Result<(Bytes, OwnedSemaphorePermit), RelayErrorCode> {
    let failed = RelayErrorCode::ServiceFailed;
    let call = call.ok_or(failed)?;
    check_record(&state.relay, service).await?;
    *charged = true;
    let answer = state.relay.prepare(call).send().await;
    let answer = answer.map_err(|error| {
        *charged = false;
        stream::send_failure(&error)
    })?;
    let status = answer.status();
    if !status.is_success() {
        *charged = false;
        let body = stream::read_up_to(answer, stream::MAX_ERROR_BYTES).await;
        return Err(stream::code_of(&failure(status.as_u16(), &body)));
    }
    let places = state.relay.places.0.clone();
    let place = places.acquire_owned().await.map_err(|_| failed)?;
    let body = stream::read_up_to(answer, MAX_ANSWER_BYTES).await;
    let kind = service.kind;
    let picture = apart(move || read_picture(kind, body)).await;
    // A refusal in here still counts: Gemini may have drawn it before it looked.
    let picture = picture.unwrap_or(Err(failed))?;
    Ok((picture.into(), place))
}

/// Refuses a program that writes down what it is asked for. The admin's word is
/// not enough, because it depends on how the program was started today.
pub(super) async fn check_record(relay: &Relay, service: &Service) -> Result<(), RelayErrorCode> {
    let Some(call) = record_call(service, Caller::Server) else {
        return Ok(());
    };
    let answer = relay.prepare(call).send().await;
    let answer = answer.map_err(|error| stream::send_failure(&error))?;
    let status = answer.status();
    let body = stream::read_up_to(answer, MAX_FLAGS_BYTES).await;
    if !status.is_success() && status != 404 {
        return Err(stream::code_of(&failure(status.as_u16(), &body)));
    }
    if keeps_record(status.as_u16(), &body) {
        return Err(RelayErrorCode::KeepsRecord);
    }
    Ok(())
}

async fn send(sender: &mpsc::Sender<Bytes>, mut picture: Bytes) {
    // `MAX_ANSWER_BYTES` is far below what four bytes can say.
    let length = u32::try_from(picture.len()).unwrap_or_default();
    let mut frame = vec![1];
    frame.extend(length.to_be_bytes());
    let mut piece = Bytes::from(frame);
    // Fails only when the browser is gone.
    while sender.send(piece).await.is_ok() && !picture.is_empty() {
        piece = picture.split_to(PIECE.min(picture.len()));
    }
    // Until the last piece is taken, the whole picture is still in memory.
    let _ = sender.reserve().await;
}
