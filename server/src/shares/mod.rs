//! Sharing with one person. See section 13 of `docs/architecture.md`.
//!
//! A share is an encrypted copy behind a link that works once. The secret is in
//! the part of the link that browsers do not send, so the server cannot read a
//! copy. The one exception is a report, in which the receiver sends the secret
//! along. Nothing here records who opened or reported a share. How much somebody
//! reported within a day is counted in memory only.

pub mod moderation;
mod store;

use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, State},
    http::{HeaderMap, StatusCode, request::Parts},
    response::Response,
    routing::{get, post},
};
use hkdf::Hkdf;
use inn_protocol::{
    ErrorCode, MAX_SHARE, OpenShare, Private, SHARE_FORMAT, SHARE_OVERHEAD, ShareDone, ShareInfo,
    StopShare,
};
use sha2::{Digest, Sha256};

use crate::{
    AppState,
    answers::Answers,
    auth::{CurrentUser, vaults::Unlocked},
    error::ApiError,
    input::{Input, fixed_bytes},
    records::is_padded_length,
    uploads::Upload,
};
use store::Sender;

pub use store::purge;

const FIND_HASH: &str = "x-find-hash";
/// The part of the secret that stands at the start of the copy.
const CHECK_LABEL: &[u8] = b"innkeeper/v1/share-check";
const SECRET: usize = 32;

type Hash = [u8; 32];

/// Routes below `/api`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/shares/stop", post(stop))
        .route("/shares/open", post(open))
        .route("/shares/done", post(done))
        .layer(DefaultBodyLimit::max(4 * 1024))
        .route(
            "/shares",
            get(list).post(make).layer(DefaultBodyLimit::max(MAX_SHARE)),
        )
        .route(
            "/shares/report",
            post(report).layer(DefaultBodyLimit::max(SECRET + MAX_SHARE)),
        )
}

/// Handlers for one's own shares get the tables this way, tied to one user.
impl FromRequestParts<AppState> for Sender {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let user = Unlocked::from_request_parts(parts, state).await?.user();
        Ok(Self::new(state, user))
    }
}

async fn list(sender: Sender) -> Result<Json<Vec<ShareInfo>>, ApiError> {
    Ok(Json(sender.list().await?))
}

async fn make(
    sender: Sender,
    headers: HeaderMap,
    upload: Upload,
) -> Result<Json<ShareInfo>, ApiError> {
    let find_hash = headers
        .get(FIND_HASH)
        .and_then(|value| value.to_str().ok())
        .ok_or(ApiError(ErrorCode::BadRequest))?;
    let find_hash = fixed_bytes(find_hash)?;
    check_copy(&upload.body)?;
    Ok(Json(sender.make(find_hash, &upload.body).await?))
}

async fn stop(sender: Sender, Input(share): Input<StopShare>) -> Result<StatusCode, ApiError> {
    sender.stop(share.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Uses up the link, so it takes a signed-in person and a `POST`. Loading the
/// page is not enough.
async fn open(
    State(state): State<AppState>,
    answers: Answers,
    Input(share): Input<OpenShare>,
) -> Result<Response, ApiError> {
    let (find, token) = hashes(&share)?;
    let answer = answers.place().await?;
    let copy = store::open(&state.db, find, token).await?;
    Ok(answer.bytes("application/octet-stream", copy))
}

/// The receiver has saved the copy, so the server deletes its own.
async fn done(
    State(state): State<AppState>,
    _: CurrentUser,
    Input(share): Input<OpenShare>,
) -> Result<Json<ShareDone>, ApiError> {
    let (find, token) = hashes(&share)?;
    let last_day = store::done(&state.db, find, token).await?;
    Ok(Json(ShareDone { last_day }))
}

/// The body is the secret and then the copy. From here on the server can read
/// this one share, until the admin closes the report.
async fn report(
    State(state): State<AppState>,
    user: CurrentUser,
    upload: Upload,
) -> Result<StatusCode, ApiError> {
    let (secret, copy) = upload
        .body
        .split_first_chunk::<SECRET>()
        .ok_or(ApiError(ErrorCode::BadRequest))?;
    let secret = Private::new(*secret);
    check_copy(copy)?;
    // Otherwise the admin could not open it, and a mistake would go unnoticed.
    if !belongs_to(&secret, copy) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    store::report(&state, user, &secret, copy).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn hashes(share: &OpenShare) -> Result<(Hash, Hash), ApiError> {
    let find = fixed_bytes::<32>(share.find.expose())?;
    let token = fixed_bytes::<32>(share.token.expose())?;
    Ok((sha256(&find), sha256(&token)))
}

fn sha256(bytes: &[u8]) -> Hash {
    Sha256::digest(bytes).into()
}

/// Refuses what cannot be a locked copy, judging by its length and first byte.
/// Like the check for records, this catches mistakes and proves nothing.
fn check_copy(copy: &[u8]) -> Result<(), ApiError> {
    if copy.len() > MAX_SHARE {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let padded = copy.len().saturating_sub(SHARE_OVERHEAD);
    if is_padded_length(padded) && copy[0] == SHARE_FORMAT {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::BadRequest))
    }
}

/// Whether the copy was made with this secret, by the value at its start.
fn belongs_to(secret: &Private<[u8; SECRET]>, copy: &[u8]) -> bool {
    let mut check = [0; 32];
    Hkdf::<Sha256>::new(None, secret.expose())
        .expand(CHECK_LABEL, &mut check)
        .expect("32 bytes is a valid HKDF length");
    copy.get(1..33) == Some(&check[..])
}

const DAY: i64 = 24 * 60 * 60;

/// Now, rounded down to the day.
fn today() -> i64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs() as i64);
    now / DAY * DAY
}
