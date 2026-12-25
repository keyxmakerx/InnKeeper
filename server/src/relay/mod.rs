//! Passes requests to the AI services an admin offers, and streams the replies
//! back. See section 7 of `docs/architecture.md`.
//!
//! The text of a request exists here only in memory, only while the reply runs.
//! A user names a model by its id and nothing else, so no user can choose an
//! address for this server to contact.

mod comfy;
mod decide;
mod pictures;
mod seal;
pub mod services;
mod speak;
mod stream;
mod troubles;
pub mod usage;

use std::{fmt, time::Duration};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, FromRequestParts, Request, State},
    http::{HeaderName, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use futures_util::stream::poll_fn;
use inn_protocol::{
    ChatRequest, Decided, ErrorCode, ModelPurpose, OfferedModel, OwnUse, ProviderKind,
    RelayErrorCode, ServiceMeter, Voices, VoicesRequest,
};
use inn_providers::{
    Caller, Chat, HttpCall, Method, ModelInfo, chat_call, check_version, choices_fit, models_call,
    parse_models, read_usage, usage_call,
};
use serde::Deserialize;
use serde_json::value::RawValue;
use tokio::{sync::mpsc, task::spawn_blocking};
use uuid::Uuid;

use crate::{
    AppState,
    answers::Answers,
    auth::{sessions::CurrentSession, vaults::Unlocked},
    error::ApiError,
    input::Input,
    uploads::Upload,
};
pub use decide::time_director;
use troubles::Troubles;
use usage::{Limits, Turn};

/// More than any model can read as plain text today.
const MAX_REQUEST_BYTES: usize = 8 * 1024 * 1024;
/// Tools and the arguments of calls are read as free JSON, which takes about 30
/// times its size in memory.
const MAX_TOOL_BYTES: usize = 512 * 1024;
/// The settings of a request, of which stop words are the only long ones.
const MAX_PARAM_BYTES: usize = 16 * 1024;
const MAX_MESSAGES: usize = 20_000;
const MAX_LIST_BYTES: usize = 8 * 1024 * 1024;
const LIST_TIMEOUT: Duration = Duration::from_secs(20);

/// The connection to the services, shared by all requests.
#[derive(Clone)]
pub struct Relay {
    client: reqwest::Client,
    limits: Limits,
    picture_limits: Limits,
    speech_limits: Limits,
    places: pictures::Places,
    pub troubles: Troubles,
}

impl Relay {
    pub fn new() -> Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            // A redirect would carry the key and the text to an address the
            // admin never entered.
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .referer(false)
            .connect_timeout(Duration::from_secs(10))
            .build()?;
        Ok(Self {
            client,
            limits: Limits::new(4, 60),
            picture_limits: Limits::new(1, 10),
            speech_limits: Limits::new(1, 120),
            places: pictures::Places::default(),
            troubles: Troubles::default(),
        })
    }

    fn prepare(&self, call: HttpCall) -> reqwest::RequestBuilder {
        let url = call.url.expose();
        let mut request = match call.method {
            Method::Get => self.client.get(url),
            Method::Post => self.client.post(url),
        };
        for (name, value) in call.headers {
            request = request.header(name, value.expose());
        }
        match call.body {
            Some(body) => request.body(body.into_inner()),
            None => request,
        }
    }
}

impl fmt::Debug for Relay {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Relay")
    }
}

/// Routes below `/api/relay`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/models", get(models))
        .route("/usage", get(own_usage))
        .route(
            "/chat",
            post(chat).layer(DefaultBodyLimit::max(MAX_REQUEST_BYTES)),
        )
        .route(
            "/decide",
            post(decide).layer(DefaultBodyLimit::max(decide::MAX_REQUEST_BYTES)),
        )
        .route(
            "/picture",
            post(picture).layer(DefaultBodyLimit::max(pictures::MAX_REQUEST_BYTES)),
        )
        .route(
            "/speak",
            post(speak).layer(DefaultBodyLimit::max(speak::MAX_REQUEST_BYTES)),
        )
        .route("/voices", post(voices))
}

/// Somebody who may use what an admin offers. Every route that reaches a service
/// takes this in place of [`Unlocked`]. An admin can keep visitors from it.
struct SharedAi(CurrentSession);

impl FromRequestParts<AppState> for SharedAi {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let Unlocked(session) = Unlocked::from_request_parts(parts, state).await?;
        if usage::has_access(&state.db, session.user).await? {
            Ok(Self(session))
        } else {
            Err(ApiError(ErrorCode::Forbidden))
        }
    }
}

async fn models(
    Unlocked(session): Unlocked,
    State(state): State<AppState>,
) -> Result<Json<Vec<OfferedModel>>, ApiError> {
    if !usage::has_access(&state.db, session.user).await? {
        return Ok(Json(Vec::new()));
    }
    Ok(Json(services::offered(&state.db, &state.secret).await?))
}

async fn own_usage(
    Unlocked(session): Unlocked,
    State(state): State<AppState>,
) -> Result<Json<OwnUse>, ApiError> {
    if !usage::has_access(&state.db, session.user).await? {
        return Ok(Json(OwnUse {
            tokens: None,
            pictures: None,
        }));
    }
    Ok(Json(usage::own(&state.db, session.user).await?))
}

/// Counts the request and reads what the user sends. In this order, so that
/// waiting uploads and refused requests count too.
async fn receive(
    limits: &Limits,
    user: Uuid,
    state: &AppState,
    request: Request,
) -> Result<(Turn, Upload), ApiError> {
    let turn = limits.start(user)?;
    Ok((turn, Upload::of(user, request, state).await?))
}

async fn decide(
    SharedAi(session): SharedAi,
    State(state): State<AppState>,
    request: Request,
) -> Result<Json<Decided>, ApiError> {
    let (turn, upload) = receive(&state.relay.limits, session.user, &state, request).await?;
    Ok(Json(decide::run(state, session.user, turn, upload).await?))
}

/// See [`SpeakRequest`](inn_protocol::SpeakRequest) for the answer.
async fn speak(
    SharedAi(session): SharedAi,
    State(state): State<AppState>,
    answers: Answers,
    request: Request,
) -> Result<Response, ApiError> {
    let (turn, upload) = receive(&state.relay.speech_limits, session.user, &state, request).await?;
    speak::run(state, session.user, turn, upload, answers).await
}

async fn voices(
    SharedAi(session): SharedAi,
    State(state): State<AppState>,
    Input(request): Input<VoicesRequest>,
) -> Result<Json<Voices>, ApiError> {
    let _turn = state.relay.limits.start(session.user)?;
    Ok(Json(speak::voices(&state, request).await?))
}

/// Answers with a stream of `ChatEvent`, one per server-sent event. Once the
/// stream has begun, problems arrive as its last event.
async fn chat(
    SharedAi(session): SharedAi,
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    let (turn, upload) = receive(&state.relay.limits, session.user, &state, request).await?;
    let body = upload.body.clone();
    let request = apart(move || read(&body)).await??;
    usage::check_allowance(&state.db, session.user).await?;
    let chosen = services::for_model(
        &state.db,
        &state.secret,
        request.model,
        request.reader,
        ModelPurpose::Chat,
    )
    .await?;
    let (service_id, service) = (chosen.service_id, chosen.service);
    let (service, call) = apart(move || {
        let chat = Chat {
            messages: &request.messages,
            params: &request.params,
            tools: &request.tools,
            repeats: request.repeats,
            choices: &request.choices,
        };
        let call = chat_call(&service, &chat, Caller::Server);
        (service, call)
    })
    .await?;
    let call = call.ok_or(ApiError(ErrorCode::BadRequest))?;
    // The reply can take minutes, and the text is held only once from here.
    drop(upload);

    // The task ends when the browser hangs up, which drops the receiver.
    let (sender, receiver) = mpsc::channel(4);
    tokio::spawn(stream::run(
        state,
        session.user,
        turn,
        service_id,
        service,
        call,
        sender,
    ));
    Ok(streamed("text/event-stream", receiver))
}

/// See [`PictureRequest`](inn_protocol::PictureRequest) for the answer.
async fn picture(
    SharedAi(session): SharedAi,
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    let (turn, upload) =
        receive(&state.relay.picture_limits, session.user, &state, request).await?;
    let frames = pictures::run(state, session.user, turn, upload).await?;
    // Whatever a service sent, no browser may open it as a page of ours.
    Ok(streamed("application/octet-stream", frames))
}

fn streamed(content_type: &'static str, mut pieces: mpsc::Receiver<Bytes>) -> Response {
    let body = Body::from_stream(poll_fn(move |context| {
        pieces
            .poll_recv(context)
            .map(|piece| piece.map(Ok::<Bytes, std::convert::Infallible>))
    }));
    (
        [
            (header::CONTENT_TYPE, content_type),
            // nginx would otherwise hold the answer back until it is complete.
            (HeaderName::from_static("x-accel-buffering"), "no"),
        ],
        body,
    )
        .into_response()
}

/// Runs work that grows with the size of a chat where it holds up nobody else.
async fn apart<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ApiError> {
    spawn_blocking(work)
        .await
        .map_err(|_| ApiError(ErrorCode::Internal))
}

/// The errors of the parser quote the input, so they end here.
fn read(body: &[u8]) -> Result<ChatRequest, ApiError> {
    /// Measured before it is read.
    #[derive(Deserialize)]
    struct Sizes<'a> {
        #[serde(borrow, default)]
        tools: Option<&'a RawValue>,
        #[serde(borrow, default)]
        params: Option<&'a RawValue>,
    }
    let refused = |_| ApiError(ErrorCode::BadRequest);
    let sizes: Sizes = serde_json::from_slice(body).map_err(refused)?;
    let length = |part: Option<&RawValue>| part.map_or(0, |part| part.get().len());
    let mut tool_bytes = length(sizes.tools);
    if tool_bytes > MAX_TOOL_BYTES || length(sizes.params) > MAX_PARAM_BYTES {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let request: ChatRequest = serde_json::from_slice(body).map_err(refused)?;
    for call in request.messages.iter().flat_map(|m| &m.tool_calls) {
        let state = call.state.as_ref().map_or(0, |state| state.expose().len());
        // An empty call takes space too.
        tool_bytes += 64 + call.arguments.expose().len() + state;
    }
    if !choices_fit(&request.choices) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    if tool_bytes > MAX_TOOL_BYTES || request.messages.len() > MAX_MESSAGES {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    Ok(request)
}

const MAX_METER_BYTES: usize = 256 * 1024;

/// Asks a service how much of the account was used, if its kind says so.
pub async fn meter(state: &AppState, service: Uuid) -> Result<ServiceMeter, ApiError> {
    let service = services::load(&state.db, &state.secret, service, String::new()).await?;
    let Some(call) = usage_call(&service, Caller::Server) else {
        return Ok(ServiceMeter::Silent);
    };
    let request = state.relay.prepare(call).send();
    let answer = async {
        let answer = request
            .await
            .map_err(|error| stream::send_failure(&error))?;
        let status = answer.status();
        let body = stream::read_up_to(answer, MAX_METER_BYTES).await;
        if status.is_success() {
            read_usage(&service, &body).ok_or(RelayErrorCode::ServiceFailed)
        } else {
            let failure = inn_providers::failure(status.as_u16(), &body);
            Err(stream::code_of(&failure))
        }
    };
    let said = tokio::time::timeout(LIST_TIMEOUT, answer).await;
    Ok(match said.unwrap_or(Err(RelayErrorCode::TimedOut)) {
        Ok(usage) => ServiceMeter::Said { usage },
        Err(code) => ServiceMeter::Failed { code },
    })
}

/// Asks a service which models it has, for the admin to choose from. This also
/// tells whether the address and key work.
pub async fn available_models(
    state: &AppState,
    service: Uuid,
) -> Result<Result<Vec<ModelInfo>, RelayErrorCode>, ApiError> {
    let service = services::load(&state.db, &state.secret, service, String::new()).await?;
    let call = models_call(&service, Caller::Server);
    let request = state.relay.prepare(call).send();
    let answer = async {
        let answer = request
            .await
            .map_err(|error| stream::send_failure(&error))?;
        let status = answer.status();
        let body = stream::read_up_to(answer, MAX_LIST_BYTES).await;
        if status.is_success() {
            let models = parse_models(&service, &body);
            pictures::check_record(&state.relay, &service).await?;
            if service.kind == ProviderKind::Comfyui {
                check_version(&body)?;
            }
            models.ok_or(RelayErrorCode::ServiceFailed)
        } else {
            Err(stream::code_of(&inn_providers::failure(
                status.as_u16(),
                &body,
            )))
        }
    };
    Ok(tokio::time::timeout(LIST_TIMEOUT, answer)
        .await
        .unwrap_or(Err(RelayErrorCode::TimedOut)))
}
