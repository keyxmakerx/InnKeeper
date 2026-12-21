//! Large request bodies, which take memory for as long as they arrive.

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
use tokio::time::timeout;
use uuid::Uuid;

use crate::{AppState, auth::CurrentUser, error::ApiError};

/// Uploads one user can have running at once.
const AT_ONCE: usize = 2;
/// A connection that sends little must not hold on to memory for long.
const TIME: Duration = Duration::from_secs(60);

/// How many uploads each user has running. In memory only.
#[derive(Debug, Clone, Default)]
pub struct Uploads(Arc<Mutex<HashMap<Uuid, usize>>>);

impl Uploads {
    fn start(&self, user: Uuid) -> Result<Turn, ApiError> {
        let mut users = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let running = users.entry(user).or_default();
        if *running >= AT_ONCE {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        *running += 1;
        Ok(Turn {
            uploads: self.clone(),
            user,
        })
    }
}

struct Turn {
    uploads: Uploads,
    user: Uuid,
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut users = self
            .uploads
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(running) = users.get_mut(&self.user) {
            *running -= 1;
            if *running == 0 {
                users.remove(&self.user);
            }
        }
    }
}

/// The body of a signed-in user's request, for routes that accept a large one.
/// Keep it until the work is done, because its turn ends when it is dropped.
pub struct Upload {
    pub body: Bytes,
    _turn: Turn,
}

impl fmt::Debug for Upload {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Upload")
    }
}

impl FromRequest<AppState> for Upload {
    type Rejection = ApiError;

    async fn from_request(mut request: Request, state: &AppState) -> Result<Self, ApiError> {
        let user: CurrentUser = request.extract_parts().await?;
        // Before the body is read, so that unfinished uploads count too.
        let turn = state.uploads.start(user.id)?;
        let body = timeout(TIME, Bytes::from_request(request, state))
            .await
            .map_err(|_| ApiError(ErrorCode::BadRequest))?
            .map_err(|problem| {
                // Anything else is a connection that broke.
                ApiError(match problem.status() {
                    StatusCode::PAYLOAD_TOO_LARGE => ErrorCode::TooLarge,
                    _ => ErrorCode::BadRequest,
                })
            })?;
        Ok(Self { body, _turn: turn })
    }
}

impl Upload {
    /// The errors of the parser quote the input, so they end here.
    pub fn json<T: DeserializeOwned>(&self) -> Result<T, ApiError> {
        serde_json::from_slice(&self.body).map_err(|_| ApiError(ErrorCode::BadRequest))
    }
}
