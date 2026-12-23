//! Questions with fixed answers, for the small AI that directs a scene.
//!
//! The same rules as for a reply: the text is here only in memory while the
//! service answers. What goes back are numbers, never the service's words.

use std::time::{Duration, Instant};

use inn_protocol::{
    AnswerOption, DecideRequest, Decided, DirectorTime, ErrorCode, ModelPurpose, Question,
    RelayErrorCode,
};
use inn_providers::{
    Caller, Decisions, HttpCall, decide_call, decision_fits, failure, read_decisions,
};
use serde_json::json;
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

use super::{
    apart, services, stream,
    usage::{self, Tokens, Turn},
};
use crate::{AppState, error::ApiError, uploads::Upload};

/// A model of this kind reads 64 KB at most. The rest is room for JSON.
pub(super) const MAX_REQUEST_BYTES: usize = 512 * 1024;
/// Long enough for a program that first loads the model from its disk.
const PATIENCE: Duration = Duration::from_secs(120);
const MAX_ANSWER_BYTES: usize = 1024 * 1024;

pub(super) async fn run(
    state: AppState,
    user: Uuid,
    turn: Turn,
    upload: Upload,
) -> Result<Decided, ApiError> {
    let request = apart(move || read(&upload.body)).await??;
    usage::check_allowance(&state.db, user).await?;
    let chosen = services::for_model(
        &state.db,
        &state.secret,
        request.model,
        request.reader,
        ModelPurpose::Decisions,
    )
    .await?;
    let text = request.state.expose();
    let call = decide_call(&chosen.service, text, &request.questions, Caller::Server)
        .ok_or(ApiError(ErrorCode::BadRequest))?;

    // By itself, so that the count is kept when the browser hangs up.
    let (mut sender, answer) = oneshot::channel();
    tokio::spawn(async move {
        let troubles = state.relay.troubles.clone();
        let estimate = Tokens {
            input: stream::estimate(call.body.as_ref().map_or(0, |body| body.expose().len())),
            output: 0,
        };
        let asked = tokio::select! {
            // Leaving this block drops the connection to the service.
            () = sender.closed() => None,
            asked = timeout(PATIENCE, ask(&state, &request.questions, call)) => {
                Some(asked.unwrap_or(Err((RelayErrorCode::TimedOut, true))))
            }
        };
        let (decided, tokens) = match asked {
            None => (None, Some(estimate)),
            Some(Ok(Decisions { answers, counted })) => {
                troubles.over(chosen.service_id);
                let counted = counted.map(|(input, output)| Tokens { input, output });
                (
                    Some(Decided::Answered { answers }),
                    Some(counted.unwrap_or(estimate)),
                )
            }
            Some(Err((code, charged))) => {
                troubles.failed(chosen.service_id, code);
                // That a scene broke content rules is a fact about its content.
                if code != RelayErrorCode::Refused {
                    tracing::warn!(service = %chosen.service_id, ?code, "an AI service failed");
                }
                (Some(Decided::Failed { code }), charged.then_some(estimate))
            }
        };
        if let Some(tokens) = tokens {
            // A failure is logged where it happens. The answer still counts.
            let _ = usage::record(&state.db, user, chosen.service_id, tokens).await;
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
    questions: &[Question],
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
    read_decisions(questions, &body).ok_or((RelayErrorCode::ServiceFailed, true))
}

/// For [`time_director`]. A model that needs longer is of no use in a chat.
const TEST_PATIENCE: Duration = Duration::from_secs(30);

/// Asks once who is next in a made-up scene, about as long as what the chat
/// sends, and measures how long that takes.
pub async fn time_director(
    state: &AppState,
    model: Option<Uuid>,
) -> Result<DirectorTime, ApiError> {
    let service = services::director(&state.db, &state.secret, model).await?;
    let (scene, questions) = made_up_scene();
    let call = decide_call(&service, &scene, &questions, Caller::Server)
        .ok_or(ApiError(ErrorCode::BadRequest))?;
    let started = Instant::now();
    let asked = timeout(TEST_PATIENCE, ask(state, &questions, call)).await;
    let milliseconds = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
    let code = match asked {
        Err(_) => RelayErrorCode::TimedOut,
        Ok(Err((code, _))) => code,
        Ok(Ok(Decisions { answers, .. })) if answers.iter().all(Option::is_some) => {
            return Ok(DirectorTime::Chose { milliseconds });
        }
        Ok(Ok(_)) => RelayErrorCode::ServiceFailed,
    };
    Ok(DirectorTime::Failed { code })
}

/// About 600 tokens, with the four questions that a chat asks at once.
fn made_up_scene() -> (String, [Question; 4]) {
    const LINES: [(&str, &str); 4] = [
        (
            "Mirelle",
            "The rain has not let up since noon. Sit down by the fire, there is soup left.",
        ),
        (
            "Osric",
            "I only came for the lantern I left here. The bridge is under water, they say.",
        ),
        (
            "Wren",
            "Then you will not cross it tonight. Mirelle, do we have a dry blanket somewhere?",
        ),
        (
            "Mirelle",
            "Two, in the chest by the stairs. Osric, tell us what you saw at the bridge.",
        ),
    ];
    let lines = LINES.iter().cycle().take(20);
    let messages: Vec<_> = lines
        .map(|(speaker, text)| json!({ "speaker": speaker, "text": text }))
        .collect();
    let scene = json!({
        "characters": {
            "Mirelle": "the baker who runs the inn",
            "Osric": "a carter on his way home",
            "Wren": "a traveller who helps out",
        },
        "messages": messages,
    });
    let who = |ask: &str| Question {
        ask: ask.to_owned().into(),
        options: ["Mirelle", "Osric", "Wren", "nobody"]
            .map(|name| AnswerOption {
                name: name.to_owned().into(),
                about: None,
            })
            .into(),
    };
    let ended = Question {
        ask: "Has the scene ended?".to_owned().into(),
        options: Vec::new(),
    };
    let questions = [
        who("Who should speak or act next?"),
        who("Who is the last speaker talking to?"),
        who("Whose reaction does the reader want next?"),
        ended,
    ];
    (scene.to_string(), questions)
}
