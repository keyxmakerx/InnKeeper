//! Encrypting the server's own secrets before they go into the database, so a
//! copied database without the secret file does not reveal them. This is not
//! what protects users' content: that is locked in the browser.

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use inn_protocol::ErrorCode;

use crate::{error::ApiError, secret::ServerSecret};

const NONCE: usize = 12;

#[derive(Clone)]
pub struct Seal(Aes256Gcm);

impl Seal {
    /// `purpose` keeps values of different kinds from being swapped.
    pub fn new(secret: &ServerSecret, purpose: &str) -> Self {
        Self(Aes256Gcm::new(&secret.derive(purpose).into()))
    }

    /// For values that need not open after a restart.
    pub fn for_this_run() -> Self {
        let mut key = [0; 32];
        getrandom::fill(&mut key).expect("the system has random numbers");
        Self(Aes256Gcm::new(&key.into()))
    }

    /// Encrypts a value for one `place`, such as the id of its row. It opens
    /// only with the same place.
    pub fn lock(&self, place: &[u8], value: &[u8]) -> Result<Vec<u8>, ApiError> {
        let mut nonce = [0; NONCE];
        getrandom::fill(&mut nonce).map_err(|_| ApiError(ErrorCode::Internal))?;
        let payload = Payload {
            msg: value,
            aad: place,
        };
        let locked = self
            .0
            .encrypt(&Nonce::from(nonce), payload)
            .map_err(|_| ApiError(ErrorCode::Internal))?;
        Ok([&nonce[..], &locked].concat())
    }

    /// For values that come from outside, where failing is nothing unusual.
    pub fn try_open(&self, place: &[u8], blob: &[u8]) -> Option<Vec<u8>> {
        let (nonce, msg) = blob.split_first_chunk::<NONCE>()?;
        let payload = Payload { msg, aad: place };
        self.0.decrypt(&Nonce::from(*nonce), payload).ok()
    }

    pub fn open(&self, place: &[u8], blob: &[u8]) -> Result<Vec<u8>, ApiError> {
        self.try_open(place, blob).ok_or_else(|| {
            tracing::error!(
                "a stored secret does not open: is the server secret file the right one?"
            );
            ApiError(ErrorCode::Internal)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_opens_only_in_its_place_with_its_key() {
        let dir = tempfile::tempdir().unwrap();
        let secret = ServerSecret::load_or_create(&dir.path().join("s")).unwrap();
        let seal = Seal::new(&secret, "one");
        let blob = seal.lock(b"here", b"value").unwrap();
        assert_eq!(seal.open(b"here", &blob).unwrap(), b"value");
        assert!(seal.open(b"there", &blob).is_err());
        assert!(Seal::new(&secret, "two").open(b"here", &blob).is_err());
        assert!(seal.open(b"here", &blob[..5]).is_err());
        assert_ne!(seal.lock(b"here", b"value").unwrap(), blob);
    }
}
