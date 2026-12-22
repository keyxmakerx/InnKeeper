//! Questions with fixed answers, for the small AI that directs a scene.
//!
//! The same rules as for a reply: the text is here only in memory while the
//! service answers. What goes back are numbers, never the service's words.

use std::time::Duration;

use inn_protocol::{DecideRequest, Decided, ErrorCode, ModelPurpose, ProviderKind, RelayErrorCode};
use inn_providers::{
    Caller, Decisions, HttpCall, decide_call, decision_fits, failure, read_decisions,
};
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

use super::{
    apart, services, stream,
    usage::{self, Tokens, Turn},
};
use crate::{AppState, error::ApiError};

/// A model of this kind reads 64 KB at most. The rest is room for JSON.
pub(super) const MAX_REQUEST_BYTES: usize = 512 * 1024;
/// Long enough for a program that first loads the model from its disk.
const PATIENCE: Duration = Duration::from_secs(120);
const MAX_ANSWER_BYTES: usize = 1024 * 1024;

pub(super) async fn run(
    state: AppState,
    user: Uuid,
    turn: Turn,
    body: impl AsRef<[u8]> + Send + 'static,
) -> Result<Decided, ApiError> {
    let request = apart(move || read(body.as_ref())).await??;
    usage::check_allowance(&state.db, user).await?;
    let (service_id, service) = services::for_model(
        &state.db,
        &state.secret,
        request.model,
        request.reader,
        ModelPurpose::Decisions,
    )
    .await?;
    if service.kind != ProviderKind::OpenaiCompatible {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let text = request.state.expose();
    let call = decide_call(&service, text, &request.questions, Caller::Server);

    // By itself, so that the count is kept when the browser hangs up.
    let (mut sender, answer) = oneshot::channel();
    tokio::spawn(async move {
        let estimate = Tokens {
            input: stream::estimate(call.body.as_ref().map_or(0, |body| body.expose().len())),
            output: 0,
        };
        let asked = tokio::select! {
            // Leaving this block drops the connection to the service.
            () = sender.closed() => None,
            asked = timeout(PATIENCE, ask(&state, &request, call)) => {
                Some(asked.unwrap_or(Err((RelayErrorCode::TimedOut, true))))
            }
        };
        let (decided, tokens) = match asked {
            None => (None, Some(estimate)),
            Some(Ok(Decisions { answers, counted })) => {
                let counted = counted.map(|(input, output)| Tokens { input, output });
                (
                    Some(Decided::Answered { answers }),
                    Some(counted.unwrap_or(estimate)),
                )
            }
            Some(Err((code, charged))) => {
                // That a scene broke content rules is a fact about its content.
                if code != RelayErrorCode::Refused {
                    tracing::warn!(service = %service_id, ?code, "an AI service failed");
                }
                (Some(Decided::Failed { code }), charged.then_some(estimate))
            }
        };
        if let Some(tokens) = tokens {
            // A failure is logged where it happens. The answer still counts.
            let _ = usage::record(&state.db, user, tokens).await;
        }
        drop(turn);
        if let Some(decided) = decided {
            let _ = sender.send(decided);
        }
    });
    answer.await.map_err(|_| ApiError(ErrorCode::Internal))
}

/// The errors of the parser quote the input, so they end here.
fn read(body: &[u8]) -> Result<DecideRequest, ApiError> {
    serde_json::from_slice(body)
        .ok()
        .filter(|request: &DecideRequest| decision_fits(request.state.expose(), &request.questions))
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// An error comes with whether the service may have charged for it.
async fn ask(
    state: &AppState,
    request: &DecideRequest,
    call: HttpCall,
) -> Result<Decisions, (RelayErrorCode, bool)> {
    let answer = state.relay.prepare(call).send().await;
    let answer = answer.map_err(|error| (stream::send_failure(&error), false))?;
    let status = answer.status();
    if !status.is_success() {
        let body = stream::read_up_to(answer, stream::MAX_ERROR_BYTES).await;
        let failure = failure(status.as_u16(), &body);
        return Err((stream::code_of(&failure), false));
    }
    let body = stream::read_up_to(answer, MAX_ANSWER_BYTES).await;
    read_decisions(&request.questions, &body).ok_or((RelayErrorCode::ServiceFailed, true))
}
