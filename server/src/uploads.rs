//! Large request bodies, which take memory from when they start to arrive until
//! the request is done.
//!
//! Every route that accepts more than 64 KB takes its body through this module,
//! and the user must be signed in.

use std::{
    collections::HashMap,
    fmt,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use axum::{
    RequestExt,
    body::Bytes,
    extract::{FromRequest, Request},
    http::StatusCode,
};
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
const WAIT: Duration = Duration::from_secs(60);
/// A connection that sends little must not keep its place for long.
const READ: Duration = Duration::from_secs(60);

/// The places for uploads. In memory only.
#[derive(Clone)]
pub struct Uploads {
    everyone: Arc<Semaphore>,
    json: Arc<Semaphore>,
    users: Arc<Mutex<HashMap<Uuid, Arc<Semaphore>>>>,
}

impl Default for Uploads {
    fn default() -> Self {
        Self {
            everyone: Arc::new(Semaphore::new(FOR_EVERYONE)),
            json: Arc::new(Semaphore::new(JSON_FOR_EVERYONE)),
            users: Arc::default(),
        }
    }
}

impl fmt::Debug for Uploads {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Uploads")
    }
}

/// Gives both places back when dropped.
struct Place {
    _user: OwnedSemaphorePermit,
    _everyone: OwnedSemaphorePermit,
}

impl Uploads {
    /// Waits for a place of the user first, so that nobody takes a place of
    /// everyone's while waiting for their own.
    async fn place(&self, user: Uuid, everyone: &Arc<Semaphore>) -> Result<Place, ApiError> {
        let own = self.of_user(user);
        let both = async {
            Ok::<_, tokio::sync::AcquireError>(Place {
                _user: own.acquire_owned().await?,
                _everyone: everyone.clone().acquire_owned().await?,
            })
        };
        match timeout(WAIT, both).await {
            Ok(Ok(place)) => Ok(place),
            Ok(Err(_)) => Err(ApiError(ErrorCode::Internal)),
            Err(_) => Err(ApiError(ErrorCode::RateLimited)),
        }
    }

    fn of_user(&self, user: Uuid) -> Arc<Semaphore> {
        let mut users = self.users.lock().unwrap_or_else(PoisonError::into_inner);
        // Forget everyone who has nothing running and nothing waiting.
        users.retain(|_, places| Arc::strong_count(places) > 1);
        users
            .entry(user)
            .or_insert_with(|| Arc::new(Semaphore::new(FOR_ONE_USER)))
            .clone()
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
        Self::read(user, request, state, &state.uploads.everyone).await
    }

    async fn read(
        user: Uuid,
        request: Request,
        state: &AppState,
        everyone: &Arc<Semaphore>,
    ) -> Result<Self, ApiError> {
        let place = state.uploads.place(user, everyone).await?;
        let body = timeout(READ, Bytes::from_request(request, state))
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

/// A JSON body. Keep it until the work is done, like an [`Upload`].
pub struct JsonUpload<T> {
    pub value: T,
    _place: Place,
}

impl<T: DeserializeOwned> FromRequest<AppState> for JsonUpload<T> {
    type Rejection = ApiError;

    async fn from_request(mut request: Request, state: &AppState) -> Result<Self, ApiError> {
        let user: CurrentUser = request.extract_parts().await?;
        let upload = Upload::read(user.id, request, state, &state.uploads.json).await?;
        // The errors of the parser quote the input, so they end here.
        let value =
            serde_json::from_slice(&upload.body).map_err(|_| ApiError(ErrorCode::BadRequest))?;
        Ok(Self {
            value,
            _place: upload.place,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn places_are_limited_for_one_user_and_for_everyone() {
        let uploads = Uploads::default();
        let refused = Some(ApiError(ErrorCode::RateLimited));
        for (everyone, most) in [
            (&uploads.everyone, FOR_EVERYONE),
            (&uploads.json, JSON_FOR_EVERYONE),
        ] {
            let busy = Uuid::new_v4();
            let mut held = Vec::new();
            for _ in 0..FOR_ONE_USER {
                held.push(uploads.place(busy, everyone).await.unwrap());
            }
            for kind in [&uploads.everyone, &uploads.json] {
                let more = uploads.place(busy, kind).await.err();
                assert_eq!(more, refused, "both kinds count together");
            }

            // The refused ones left no place of everyone's taken.
            while held.len() < most {
                held.push(uploads.place(Uuid::new_v4(), everyone).await.unwrap());
            }
            let late = Uuid::new_v4();
            assert_eq!(uploads.place(late, everyone).await.err(), refused);
            for kind in [&uploads.everyone, &uploads.json] {
                let other = uploads.place(late, kind).await;
                assert_eq!(other.is_ok(), !Arc::ptr_eq(kind, everyone));
            }
            held.pop();
            held.push(uploads.place(late, everyone).await.unwrap());

            held.clear();
            drop(uploads.place(late, everyone).await.unwrap());
            assert_eq!(uploads.users.lock().unwrap().len(), 1, "others are gone");
        }
    }
}
