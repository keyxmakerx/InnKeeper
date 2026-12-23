//! One part of a message read aloud, from the service to the browser.
//!
//! Text and sound are here only in memory while the service answers.

use std::time::Duration;

use axum::{
    http::header,
    response::{IntoResponse, Response},
};
use inn_protocol::{
    ErrorCode, ModelPurpose, RelayErrorCode, SpeakRequest, SpeechFailed, Voices, VoicesRequest,
};
use inn_providers::{
    Caller, HttpCall, failure, is_sound, read_voices, speech_call, speech_fits, voices_call,
};
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

use super::{
    services::{self, VOICES_ADDRESS},
    stream,
    usage::{self, Tokens, Turn},
};
use crate::{
    AppState,
    answers::{Answer, Answers},
    error::ApiError,
    uploads::Upload,
};

pub(super) const MAX_REQUEST_BYTES: usize = 32 * 1024;
/// Several minutes of speech, and far more than one part needs.
const MAX_SOUND_BYTES: usize = 8 * 1024 * 1024;
const MAX_LIST_BYTES: usize = 1024 * 1024;
/// A proxy in between hangs up on a quiet connection, usually after a minute.
const PATIENCE: Duration = Duration::from_secs(50);
/// Whatever a service sent, no browser may open it as a page of ours.
const KIND: &str = "application/octet-stream";
const LIST_PATIENCE: Duration = Duration::from_secs(20);

/// Answers as [`SpeakRequest`] describes.
pub(super) async fn run(
    state: AppState,
    user: Uuid,
    turn: Turn,
    upload: Upload,
    answers: Answers,
) -> Result<Response, ApiError> {
    let request = read(&upload.body)?;
    drop(upload);
    let chosen = services::for_model(
        &state.db,
        &state.secret,
        request.model,
        request.reader,
        ModelPurpose::Speech,
    )
    .await?;
    let free = chosen.service.base_url.expose() == VOICES_ADDRESS;
    if !free {
        usage::check_allowance(&state.db, user).await?;
    }
    let call = speech_call(&chosen.service, &request.utterance, Caller::Server)
        .ok_or(ApiError(ErrorCode::BadRequest))?;
    // These services charge by letters. Four of them are about a token.
    let letters = request.utterance.text.expose().chars().count();
    let tokens = (!free).then(|| Tokens {
        input: stream::estimate(letters).max(1),
        output: 0,
    });
    drop(request);

    // By itself, so that the count is kept when the browser hangs up.
    let (mut sender, answer) = oneshot::channel();
    tokio::spawn(async move {
        let said = tokio::select! {
            // Leaving this block drops the connection to the service.
            () = sender.closed() => None,
            said = timeout(PATIENCE, say(&state, call, &answers)) => {
                Some(said.unwrap_or(Err((RelayErrorCode::TimedOut, true))))
            }
        };
        if !matches!(said, Some(Err((_, false)))) {
            // A failure is logged where it happens. The sound still counts.
            let _ = usage::record_speech(&state.db, user, chosen.service_id, tokens).await;
        }
        drop(turn);
        let Some(said) = said else { return };
        if said.is_ok() {
            state.relay.troubles.over(chosen.service_id);
        }
        let said = said.map_err(|(code, _)| {
            state.relay.troubles.failed(chosen.service_id, code);
            // That a text broke content rules is a fact about it.
            if code != RelayErrorCode::Refused {
                tracing::warn!(service = %chosen.service_id, ?code, "an AI service failed");
            }
            code
        });
        let _ = sender.send(framed(said));
    });
    answer.await.map_err(|_| ApiError(ErrorCode::Internal))
}

/// The errors of the parser quote the input, so they end here.
fn read(body: &[u8]) -> Result<SpeakRequest, ApiError> {
    serde_json::from_slice(body)
        .ok()
        .filter(|request: &SpeakRequest| speech_fits(&request.utterance))
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// An error comes with whether the service may have charged for it.
async fn say(
    state: &AppState,
    call: HttpCall,
    answers: &Answers,
) -> Result<(Vec<u8>, Answer), (RelayErrorCode, bool)> {
    let answer = state.relay.prepare(call).send().await;
    let answer = answer.map_err(|error| (stream::send_failure(&error), false))?;
    let status = answer.status();
    if !status.is_success() {
        let body = stream::read_up_to(answer, stream::MAX_ERROR_BYTES).await;
        let failure = failure(status.as_u16(), &body);
        return Err((stream::code_of(&failure), false));
    }
    // Not earlier: a voice can take long to begin, and pictures wait for these places too.
    let place = answers.place().await;
    let place = place.map_err(|_| (RelayErrorCode::TimedOut, true))?;
    let sound = stream::read_up_to(answer, MAX_SOUND_BYTES).await;
    if sound.len() < MAX_SOUND_BYTES && is_sound(&sound) {
        Ok((sound, place))
    } else {
        Err((RelayErrorCode::ServiceFailed, true))
    }
}

fn framed(said: Result<(Vec<u8>, Answer), RelayErrorCode>) -> Response {
    match said {
        Ok((mut sound, place)) => {
            // `MAX_SOUND_BYTES` is far below what four bytes can say.
            let length = u32::try_from(sound.len()).unwrap_or_default();
            let [a, b, c, d] = length.to_be_bytes();
            sound.splice(..0, [1, a, b, c, d]);
            place.bytes(KIND, sound)
        }
        Err(code) => {
            let mut frame = vec![2];
            // Writing this plain type to memory cannot fail.
            let _ = serde_json::to_writer(&mut frame, &SpeechFailed { code });
            ([(header::CONTENT_TYPE, KIND)], frame).into_response()
        }
    }
}

/// Asks a service which voices it has. Many cannot say, and give an empty list.
pub(super) async fn voices(state: &AppState, request: VoicesRequest) -> Result<Voices, ApiError> {
    let chosen = services::for_model(
        &state.db,
        &state.secret,
        request.model,
        request.reader,
        ModelPurpose::Speech,
    )
    .await?;
    let Some(call) = voices_call(&chosen.service, Caller::Server) else {
        return Ok(Voices::default());
    };
    let asked = async {
        let answer = state.relay.prepare(call).send().await.ok()?;
        let good = answer.status().is_success();
        let body = stream::read_up_to(answer, MAX_LIST_BYTES).await;
        good.then(|| read_voices(&body))
    };
    let voices = timeout(LIST_PATIENCE, asked).await;
    Ok(voices.ok().flatten().unwrap_or_default())
}
