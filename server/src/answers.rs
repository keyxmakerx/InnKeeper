//! Large answers, which take memory until the reader has all of them. How long that
//! takes is up to the reader.
//!
//! Every route whose answer can hold more than a few hundred kilobytes takes a place
//! here before it loads anything.

use std::{
    io,
    pin::Pin,
    sync::{Arc, Mutex, PoisonError, Weak},
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::{Body, Bytes, HttpBody},
    extract::FromRequestParts,
    http::{HeaderValue, header, request::Parts},
    response::Response,
};
use http_body::{Frame, SizeHint};
use inn_protocol::ErrorCode;
use serde::Serialize;
use tokio::time::sleep;

use crate::{
    AppState,
    auth::CurrentUser,
    error::ApiError,
    uploads::{Place, Uploads},
};

/// A reader who takes nothing for this long loses the rest.
const PATIENCE: Duration = Duration::from_secs(60);
/// And one who is slow loses the rest after so many times [`PATIENCE`].
const MOST_ROUNDS: u32 = 5;
/// Copied out one at a time, so that what waits on the way to a slow reader does not
/// keep all of it in memory.
const PIECE: usize = 64 << 10;

/// Where a handler asks for a place. Do that after reading the request, so that nobody
/// holds a place while they send one.
pub struct Answers {
    uploads: Uploads,
    user: uuid::Uuid,
}

impl FromRequestParts<AppState> for Answers {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let user = CurrentUser::from_request_parts(parts, state).await?;
        Ok(Self {
            uploads: state.uploads.clone(),
            user: user.id,
        })
    }
}

impl Answers {
    pub async fn place(&self) -> Result<Answer, ApiError> {
        Ok(Answer(self.uploads.answer(self.user).await?))
    }

    /// The same for a page of records. These have places of their own, because nobody
    /// can go on with their story without them.
    pub async fn page(&self) -> Result<Answer, ApiError> {
        Ok(Answer(self.uploads.page(self.user).await?))
    }
}

/// A place for one answer.
pub struct Answer(Place);

impl Answer {
    pub fn bytes(self, mime: &'static str, data: Vec<u8>) -> Response {
        let body = if data.len() <= PIECE {
            // Most are so small that the place can be given back at once.
            Body::from(data)
        } else {
            let left = Arc::new(Mutex::new(Some(Left {
                data,
                taken: 0,
                _place: self.0,
            })));
            tokio::spawn(let_go(Arc::downgrade(&left)));
            Body::new(Slowly(left))
        };
        let mut response = Response::new(body);
        let mime = HeaderValue::from_static(mime);
        response.headers_mut().insert(header::CONTENT_TYPE, mime);
        response
    }

    pub fn json(self, value: &impl Serialize) -> Result<Response, ApiError> {
        let data = serde_json::to_vec(value).map_err(|_| ApiError(ErrorCode::Internal))?;
        Ok(self.bytes("application/json", data))
    }
}

/// What the reader has not taken yet. The place is given back with it.
struct Left {
    data: Vec<u8>,
    taken: usize,
    _place: Place,
}

type Shared = Mutex<Option<Left>>;

struct Slowly(Arc<Shared>);

impl HttpBody for Slowly {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        let mut left = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(Left { data, taken, .. }) = left.as_mut() else {
            return Poll::Ready(Some(Err(io::ErrorKind::TimedOut.into())));
        };
        let end = data.len().min(*taken + PIECE);
        if *taken == end {
            return Poll::Ready(None);
        }
        let piece = Bytes::copy_from_slice(&data[*taken..end]);
        *taken = end;
        Poll::Ready(Some(Ok(Frame::data(piece))))
    }

    fn size_hint(&self) -> SizeHint {
        let left = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let left = left.as_ref().map_or(0, |left| left.data.len() - left.taken);
        SizeHint::with_exact(left as u64)
    }
}

/// Takes the rest away from a reader who has stopped or takes too long. The connection
/// cannot do it itself, because nothing asks it for more while the reader takes nothing.
async fn let_go(left: Weak<Shared>) {
    let mut before = None;
    for round in 1.. {
        sleep(PATIENCE).await;
        let Some(left) = left.upgrade() else {
            return;
        };
        let mut left = left.lock().unwrap_or_else(PoisonError::into_inner);
        let now = left.as_ref().map(|left| left.taken);
        if now.is_none() || now == before || round == MOST_ROUNDS {
            *left = None;
            return;
        }
        before = now;
    }
}

#[cfg(test)]
mod tests {
    use http_body_util::BodyExt;

    use super::*;

    async fn answer(uploads: &Uploads, size: usize) -> Response {
        let place = uploads.answer(uuid::Uuid::nil()).await.unwrap();
        Answer(place).bytes("application/octet-stream", vec![7; size])
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_reader_has_five_minutes() {
        let mut answer = answer(&Uploads::default(), 100 * PIECE).await;
        for _ in 0..29 {
            sleep(Duration::from_secs(10)).await;
            assert!(answer.body_mut().frame().await.unwrap().is_ok());
        }
        sleep(Duration::from_secs(11)).await;
        assert!(answer.body_mut().frame().await.unwrap().is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn a_small_answer_gives_its_place_back_at_once() {
        let uploads = Uploads::default();
        let mut answers = Vec::new();
        for _ in 0..40 {
            answers.push(answer(&uploads, PIECE).await);
        }
        let whole = answers.pop().unwrap().into_body().collect().await.unwrap();
        assert_eq!(whole.to_bytes().len(), PIECE);
    }
}
