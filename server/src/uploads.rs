//! Large request bodies, which take memory from when they start to arrive until
//! the request is done.
//!
//! Every route that accepts more than 64 KB takes its body through this module,
//! and the user must be signed in.

use std::{
    collections::HashMap,
    fmt, io,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use axum::{
    RequestExt,
    body::{Body, Bytes},
    extract::{FromRequest, Request},
    http::StatusCode,
};
use futures_util::{StreamExt, stream};
use inn_protocol::ErrorCode;
use serde::de::DeserializeOwned;
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::timeout,
};
use uuid::Uuid;

use crate::{AppState, auth::CurrentUser, error::ApiError};

const FOR_ONE_USER: usize = 2;
const FOR_EVERYONE: usize = 16;
/// JSON has places of its own, and fewer, because it takes many times its size
/// while it is read. Pictures do not wait behind it.
const JSON_FOR_EVERYONE: usize = 6;
/// A user's own records and their pictures, which have to be saved while replies are
/// still being written.
const RECORDS_FOR_ONE_USER: usize = 2;
const RECORDS_FOR_EVERYONE: usize = 12;
/// Answers on their way out, see [`crate::answers`]. A page asks for several pictures
/// at once.
const ANSWERS_FOR_ONE_USER: usize = 4;
const ANSWERS_FOR_EVERYONE: usize = 16;
/// Pages of records, so that nobody's loading waits behind slow pictures.
const PAGES_FOR_ONE_USER: usize = 2;
const PAGES_FOR_EVERYONE: usize = 12;

const WAIT: Duration = Duration::from_secs(60);
/// A connection that sends little must not keep its place for long.
const READ: Duration = Duration::from_secs(60);
/// A picture of 16 MB from a phone with a slow connection.
const READ_PICTURE: Duration = Duration::from_secs(180);
/// A body of which nothing more arrives for this long has ended.
const SILENCE: Duration = Duration::from_secs(15);

/// The places for uploads and for large answers. In memory only.
#[derive(Clone)]
pub struct Uploads {
    everyone: Room,
    json: Room,
    records: Room,
    answers: Room,
    pages: Room,
}

/// Places that are counted together.
#[derive(Clone)]
struct Room {
    everyone: Arc<Semaphore>,
    users: Users,
}

/// The places of each user.
#[derive(Clone)]
struct Users {
    most: usize,
    busy: Arc<Mutex<HashMap<Uuid, Arc<Semaphore>>>>,
}

impl Users {
    fn new(most: usize) -> Self {
        Self {
            most,
            busy: Arc::default(),
        }
    }

    fn of(&self, user: Uuid) -> Arc<Semaphore> {
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        // Forget everyone who has nothing running and nothing waiting.
        busy.retain(|_, places| Arc::strong_count(places) > 1);
        busy.entry(user)
            .or_insert_with(|| Arc::new(Semaphore::new(self.most)))
            .clone()
    }
}

impl Room {
    fn new(everyone: usize, users: &Users) -> Self {
        Self {
            everyone: Arc::new(Semaphore::new(everyone)),
            users: users.clone(),
        }
    }
}

impl Default for Uploads {
    fn default() -> Self {
        let users = Users::new(FOR_ONE_USER);
        Self {
            everyone: Room::new(FOR_EVERYONE, &users),
            json: Room::new(JSON_FOR_EVERYONE, &users),
            records: Room::new(RECORDS_FOR_EVERYONE, &Users::new(RECORDS_FOR_ONE_USER)),
            answers: Room::new(ANSWERS_FOR_EVERYONE, &Users::new(ANSWERS_FOR_ONE_USER)),
            pages: Room::new(PAGES_FOR_EVERYONE, &Users::new(PAGES_FOR_ONE_USER)),
        }
    }
}

impl fmt::Debug for Uploads {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Uploads")
    }
}

/// Gives both places back when dropped.
pub(crate) struct Place {
    _user: OwnedSemaphorePermit,
    _everyone: OwnedSemaphorePermit,
}

impl Uploads {
    pub(crate) async fn answer(&self, user: Uuid) -> Result<Place, ApiError> {
        self.answers.place(user).await
    }

    pub(crate) async fn page(&self, user: Uuid) -> Result<Place, ApiError> {
        self.pages.place(user).await
    }
}

impl Room {
    /// Waits for a place of the user first, so that nobody takes a place of
    /// everyone's while waiting for their own.
    async fn place(&self, user: Uuid) -> Result<Place, ApiError> {
        let own = self.users.of(user);
        let both = async {
            Ok::<_, tokio::sync::AcquireError>(Place {
                _user: own.acquire_owned().await?,
                _everyone: self.everyone.clone().acquire_owned().await?,
            })
        };
        match timeout(WAIT, both).await {
            Ok(Ok(place)) => Ok(place),
            Ok(Err(_)) => Err(ApiError(ErrorCode::Internal)),
            Err(_) => Err(ApiError(ErrorCode::RateLimited)),
        }
    }
}

/// A body as it was sent. Keep it until the work is done: its place is given
/// back when it is dropped.
pub struct Upload {
    pub body: Bytes,
    place: Place,
}

impl FromRequest<AppState> for Upload {
    type Rejection = ApiError;

    async fn from_request(mut request: Request, state: &AppState) -> Result<Self, ApiError> {
        let user: CurrentUser = request.extract_parts().await?;
        Self::of(user.id, request, state).await
    }
}

impl Upload {
    /// For a route that has to do something between the sign-in and the body.
    pub async fn of(user: Uuid, request: Request, state: &AppState) -> Result<Self, ApiError> {
        Self::read(user, request, state, &state.uploads.everyone, READ).await
    }

    async fn read(
        user: Uuid,
        request: Request,
        state: &AppState,
        room: &Room,
        longest: Duration,
    ) -> Result<Self, ApiError> {
        let place = room.place(user).await?;
        let request = request.map(without_silence);
        let body = timeout(longest, Bytes::from_request(request, state))
            .await
            .map_err(|_| ApiError(ErrorCode::BadRequest))?
            .map_err(|problem| {
                // Anything else is a connection that broke.
                ApiError(match problem.status() {
                    StatusCode::PAYLOAD_TOO_LARGE => ErrorCode::TooLarge,
                    _ => ErrorCode::BadRequest,
                })
            })?;
        Ok(Self { body, place })
    }
}

/// Breaks off once nothing has arrived for a while.
fn without_silence(body: Body) -> Body {
    let pieces = body.into_data_stream();
    Body::from_stream(stream::unfold(Some(pieces), async |pieces| {
        let mut pieces = pieces?;
        match timeout(SILENCE, pieces.next()).await {
            Ok(piece) => Some((piece?.map_err(io::Error::other), Some(pieces))),
            Err(_) => Some((Err(io::ErrorKind::TimedOut.into()), None)),
        }
    }))
}

/// A sealed picture of a user's own record, like an [`Upload`].
pub struct PictureUpload(pub Upload);

impl FromRequest<AppState> for PictureUpload {
    type Rejection = ApiError;

    async fn from_request(mut request: Request, state: &AppState) -> Result<Self, ApiError> {
        let user: CurrentUser = request.extract_parts().await?;
        let records = &state.uploads.records;
        let upload = Upload::read(user.id, request, state, records, READ_PICTURE).await?;
        Ok(Self(upload))
    }
}

/// A JSON body. Keep it until the work is done, like an [`Upload`].
pub struct JsonUpload<T> {
    pub value: T,
    _place: Place,
}

impl<T: DeserializeOwned> FromRequest<AppState> for JsonUpload<T> {
    type Rejection = ApiError;

    async fn from_request(mut request: Request, state: &AppState) -> Result<Self, ApiError> {
        let user: CurrentUser = request.extract_parts().await?;
        Self::read(user.id, request, state, &state.uploads.json).await
    }
}

impl<T: DeserializeOwned> JsonUpload<T> {
    async fn read(
        user: Uuid,
        request: Request,
        state: &AppState,
        room: &Room,
    ) -> Result<Self, ApiError> {
        let upload = Upload::read(user, request, state, room, READ).await?;
        // The errors of the parser quote the input, so they end here.
        let value =
            serde_json::from_slice(&upload.body).map_err(|_| ApiError(ErrorCode::BadRequest))?;
        Ok(Self {
            value,
            _place: upload.place,
        })
    }
}

/// Records of the user's own, like a [`JsonUpload`].
pub struct RecordUpload<T>(pub JsonUpload<T>);

impl<T: DeserializeOwned> FromRequest<AppState> for RecordUpload<T> {
    type Rejection = ApiError;

    async fn from_request(mut request: Request, state: &AppState) -> Result<Self, ApiError> {
        let user: CurrentUser = request.extract_parts().await?;
        let upload = JsonUpload::read(user.id, request, state, &state.uploads.records).await?;
        Ok(Self(upload))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn places_are_limited_for_one_user_and_for_everyone() {
        let uploads = Uploads::default();
        let refused = Some(ApiError(ErrorCode::RateLimited));
        let rooms = [
            (&uploads.everyone, FOR_ONE_USER, FOR_EVERYONE),
            (&uploads.json, FOR_ONE_USER, JSON_FOR_EVERYONE),
            (&uploads.records, RECORDS_FOR_ONE_USER, RECORDS_FOR_EVERYONE),
            (&uploads.answers, ANSWERS_FOR_ONE_USER, ANSWERS_FOR_EVERYONE),
        ];
        for (room, own, most) in rooms {
            let busy = Uuid::new_v4();
            let mut held = Vec::new();
            for _ in 0..own {
                held.push(room.place(busy).await.unwrap());
            }
            for (other, ..) in rooms {
                // Bodies to an AI and to the library count together. A story is
                // still saved and read beside them.
                let together = Arc::ptr_eq(&other.users.busy, &room.users.busy);
                assert_eq!(other.place(busy).await.is_err(), together);
            }

            // The refused ones left no place of everyone's taken.
            while held.len() < most {
                held.push(room.place(Uuid::new_v4()).await.unwrap());
            }
            let late = Uuid::new_v4();
            assert_eq!(room.place(late).await.err(), refused);
            for (other, ..) in rooms {
                let same = Arc::ptr_eq(&other.everyone, &room.everyone);
                assert_eq!(other.place(late).await.is_err(), same);
            }
            held.pop();
            held.push(room.place(late).await.unwrap());

            held.clear();
            drop(room.place(late).await.unwrap());
            assert_eq!(room.users.busy.lock().unwrap().len(), 1, "others are gone");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_body_arrives_and_a_silent_one_ends() {
        let every = async |pause: u64| {
            let pieces = stream::unfold(0, move |sent| async move {
                tokio::time::sleep(Duration::from_secs(pause)).await;
                (sent < 4).then_some((Ok::<_, io::Error>("ab"), sent + 1))
            });
            let body = without_silence(Body::from_stream(pieces));
            axum::body::to_bytes(body, 100).await.ok()
        };
        assert_eq!(every(14).await.as_deref(), Some(&b"abababab"[..]));
        assert_eq!(every(16).await, None);
    }
}
