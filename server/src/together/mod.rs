//! Several people in one story. See section 11 of `docs/architecture.md`.
//!
//! The host's browser runs the story, and the others write in it from theirs.
//! The server keeps who is in it and hands on locked records in one order for
//! everybody. It gets no key, not even a public one.
//!
//! All queries on these tables are in `store.rs` and `people.rs`, and
//! [`store::member`] alone decides who is in a story. Whoever is not gets the same
//! answer as for a story that does not exist.

mod news;
mod people;
pub mod reports;
mod rooms;
mod store;

use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, FromRequestParts, State},
    http::{HeaderMap, HeaderName, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use inn_protocol::{
    AskToJoin, BOX_FORMAT, BOX_OVERHEAD, ErrorCode, INVITE_FORMAT, INVITE_OVERHEAD, JoinAsk,
    JoinLinkContent, JoinLinkInfo, LeaveTogether, LetIn, ListenTogether, NewJoinLink,
    NewTogetherKey, NowDoing, OpenJoinLink, PlayHere, ReportMessage, StartTogether, StopJoinLink,
    TogetherBatch, TogetherId, TogetherInfo, TogetherList, TogetherPage, TogetherPicture,
    TogetherPlayer, TogetherQuery,
};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    answers::Answers,
    auth::{
        sessions::{CurrentSession, in_background},
        vaults::Unlocked,
    },
    error::ApiError,
    input::Input,
    records::{MAX_PICTURE, MAX_RECORD, check_sealed, id, is_padded_length},
    uploads::{JsonUpload, Upload},
};
pub use people::purge;
pub use rooms::Rooms;

/// The largest invite, ask and hand-over, before base64.
const MAX_INVITE: usize = INVITE_OVERHEAD + (8 << 10);
const MAX_ASK: usize = BOX_OVERHEAD + (8 << 10);
const MAX_KEY: usize = BOX_OVERHEAD + 1024;
/// The largest body with several locked parts, as JSON.
const MAX_BODY: usize = 8 << 20;
/// A message and its picture, as JSON.
const MAX_REPORT: usize = (MAX_RECORD + MAX_PICTURE) / 3 * 4 + 1024;
const MAX_WRITES: usize = 100;

const STORY: &str = "x-story-id";
const PICTURE: &str = "x-picture-id";
const RECORD: &str = "x-record-id";

const DAY: i64 = 24 * 60 * 60;

type Hash = [u8; 32];

/// Routes below `/api/together`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/stories", get(list))
        .route("/links", post(links))
        .route("/links/new", post(new_link))
        .route("/links/stop", post(stop_link))
        .route("/links/open", post(open_link))
        .route("/ask", post(ask))
        .route("/asks", post(asks))
        .route("/asks/refuse", post(refuse))
        .route("/take-out", post(take_out))
        .route("/leave", post(leave))
        .route("/erase", post(erase))
        .route("/end", post(end))
        .route("/changes", post(changes))
        .route("/pictures/get", post(get_picture))
        .route("/pictures/delete", post(delete_picture))
        .route("/news", post(listen))
        .route("/doing", post(doing))
        .route("/play", post(play))
        .layer(DefaultBodyLimit::max(64 << 10))
        .merge(large())
}

/// Routes that take their body through `uploads`.
fn large() -> Router<AppState> {
    Router::new()
        .route("/start", post(start))
        .route("/let-in", post(let_in))
        .route("/key", post(new_key))
        .route("/write", post(write))
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .route(
            "/report",
            post(report).layer(DefaultBodyLimit::max(MAX_REPORT)),
        )
        .route(
            "/pictures",
            put(put_picture).layer(DefaultBodyLimit::max(MAX_PICTURE)),
        )
}

/// Whoever is asking. All queries start from this.
struct Visitor {
    db: SqlitePool,
    rooms: Rooms,
    session: CurrentSession,
    storage: u64,
}

impl FromRequestParts<AppState> for Visitor {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let Unlocked(session) = Unlocked::from_request_parts(parts, state).await?;
        Ok(Self {
            db: state.db.clone(),
            rooms: state.rooms.clone(),
            session,
            storage: state.user_storage,
        })
    }
}

async fn list(visitor: Visitor) -> Result<Json<TogetherList>, ApiError> {
    Ok(Json(visitor.list().await?))
}

async fn start(
    visitor: Visitor,
    body: JsonUpload<StartTogether>,
) -> Result<Json<TogetherInfo>, ApiError> {
    Ok(Json(visitor.start(&body.value).await?))
}

async fn links(
    visitor: Visitor,
    Input(story): Input<TogetherId>,
) -> Result<Json<Vec<JoinLinkInfo>>, ApiError> {
    Ok(Json(visitor.links(story.story).await?))
}

async fn new_link(
    visitor: Visitor,
    Input(link): Input<NewJoinLink>,
) -> Result<Json<JoinLinkInfo>, ApiError> {
    Ok(Json(visitor.new_link(&link).await?))
}

async fn stop_link(
    visitor: Visitor,
    Input(link): Input<StopJoinLink>,
) -> Result<StatusCode, ApiError> {
    visitor.stop_link(&link).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn open_link(
    visitor: Visitor,
    Input(link): Input<OpenJoinLink>,
) -> Result<Json<JoinLinkContent>, ApiError> {
    Ok(Json(visitor.open_link(&link).await?))
}

async fn ask(visitor: Visitor, Input(ask): Input<AskToJoin>) -> Result<StatusCode, ApiError> {
    visitor.ask(&ask).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn asks(
    visitor: Visitor,
    Input(story): Input<TogetherId>,
) -> Result<Json<Vec<JoinAsk>>, ApiError> {
    Ok(Json(visitor.asks(story.story).await?))
}

async fn refuse(
    visitor: Visitor,
    Input(player): Input<TogetherPlayer>,
) -> Result<StatusCode, ApiError> {
    visitor.refuse(&player).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn let_in(visitor: Visitor, body: JsonUpload<LetIn>) -> Result<Json<TogetherInfo>, ApiError> {
    Ok(Json(visitor.let_in(&body.value).await?))
}

async fn new_key(
    visitor: Visitor,
    body: JsonUpload<NewTogetherKey>,
) -> Result<Json<TogetherInfo>, ApiError> {
    if body.value.closing.len() > MAX_WRITES {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    Ok(Json(visitor.new_key(&body.value).await?))
}

async fn take_out(
    visitor: Visitor,
    Input(player): Input<TogetherPlayer>,
) -> Result<StatusCode, ApiError> {
    visitor.take_out(&player).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn leave(
    visitor: Visitor,
    Input(story): Input<LeaveTogether>,
) -> Result<StatusCode, ApiError> {
    visitor.leave(&story).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Deletes what somebody wrote, also for 30 days after they left or were taken
/// out.
async fn erase(
    visitor: Visitor,
    Input(player): Input<TogetherPlayer>,
) -> Result<StatusCode, ApiError> {
    visitor.erase(&player).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn end(visitor: Visitor, Input(story): Input<TogetherId>) -> Result<StatusCode, ApiError> {
    visitor.end(story.story).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn changes(
    visitor: Visitor,
    answers: Answers,
    Input(query): Input<TogetherQuery>,
) -> Result<Response, ApiError> {
    let answer = answers.page().await?;
    let page: TogetherPage = visitor.changes(&query).await?;
    answer.json(&page)
}

async fn write(visitor: Visitor, body: JsonUpload<TogetherBatch>) -> Result<StatusCode, ApiError> {
    if body.value.writes.len() > MAX_WRITES {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    visitor.write(&body.value).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// From here on the server can read this one message.
async fn report(
    State(state): State<AppState>,
    visitor: Visitor,
    body: JsonUpload<ReportMessage>,
) -> Result<StatusCode, ApiError> {
    reports::report(&state, visitor, &body.value).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn put_picture(
    visitor: Visitor,
    headers: HeaderMap,
    upload: Upload,
) -> Result<StatusCode, ApiError> {
    let picture = TogetherPicture {
        story: id(&headers, STORY)?,
        id: id(&headers, PICTURE)?,
    };
    let record = id(&headers, RECORD)?;
    visitor.put_picture(&picture, record, &upload.body).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_picture(
    visitor: Visitor,
    answers: Answers,
    Input(picture): Input<TogetherPicture>,
) -> Result<Response, ApiError> {
    let answer = answers.place().await?;
    let data = visitor.get_picture(&picture).await?;
    Ok(answer.bytes("application/octet-stream", data))
}

async fn delete_picture(
    visitor: Visitor,
    Input(picture): Input<TogetherPicture>,
) -> Result<StatusCode, ApiError> {
    visitor.delete_picture(&picture).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Stays open. It must say that the page made it by itself, or an open tab would
/// keep its session alive for ever.
async fn listen(
    visitor: Visitor,
    headers: HeaderMap,
    Input(ask): Input<ListenTogether>,
) -> Result<Response, ApiError> {
    if !in_background(&headers) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let lines = visitor.listen(&ask).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/x-ndjson"),
            // nginx would otherwise hold the lines back.
            (HeaderName::from_static("x-accel-buffering"), "no"),
        ],
        Body::from_stream(lines),
    )
        .into_response())
}

async fn doing(visitor: Visitor, Input(now): Input<NowDoing>) -> Result<StatusCode, ApiError> {
    visitor.doing(&now).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn play(visitor: Visitor, Input(here): Input<PlayHere>) -> Result<StatusCode, ApiError> {
    visitor.play(&here).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn sha256(bytes: &[u8]) -> Hash {
    Sha256::digest(bytes).into()
}

fn decode(text: &str) -> Result<Vec<u8>, ApiError> {
    BASE64_STANDARD
        .decode(text)
        .map_err(|_| ApiError(ErrorCode::BadRequest))
}

/// A record or a list in the format of a user's own records, for this vault.
/// Like the check for those, this catches mistakes and proves nothing.
fn sealed_for(vault: Uuid, text: &str, max: usize) -> Result<Vec<u8>, ApiError> {
    let blob = decode(text)?;
    check_vault(vault, &blob, max)?;
    Ok(blob)
}

fn check_vault(vault: Uuid, blob: &[u8], max: usize) -> Result<(), ApiError> {
    check_sealed(blob, max)?;
    if blob[1..17] == vault.as_bytes()[..] {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::BadRequest))
    }
}

fn check_format(blob: &[u8], start: &[u8], overhead: usize, max: usize) -> Result<(), ApiError> {
    if blob.len() > max {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    if blob.starts_with(start) && is_padded_length(blob.len().saturating_sub(overhead)) {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::BadRequest))
    }
}

/// Something locked for one person.
fn boxed(purpose: u8, text: &str, max: usize) -> Result<Vec<u8>, ApiError> {
    let blob = decode(text)?;
    check_format(&blob, &[BOX_FORMAT, purpose], BOX_OVERHEAD, max)?;
    Ok(blob)
}

fn invite(text: &str) -> Result<Vec<u8>, ApiError> {
    let blob = decode(text)?;
    check_format(&blob, &[INVITE_FORMAT], INVITE_OVERHEAD, MAX_INVITE)?;
    Ok(blob)
}

/// SQLite counts in signed numbers, and browsers up to 2^53.
fn number(value: u64) -> Result<i64, ApiError> {
    if value < 1 << 53 {
        Ok(value as i64)
    } else {
        Err(ApiError(ErrorCode::BadRequest))
    }
}

/// Now, rounded down to the day.
fn today() -> i64 {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |time| time.as_secs() as i64);
    now / DAY * DAY
}
