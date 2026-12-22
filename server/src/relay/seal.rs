//! Encryption of the admin's API keys at rest.

use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use inn_protocol::{ErrorCode, Private};

use crate::{error::ApiError, secret::ServerSecret};

const FORMAT: u8 = 1;
const NONCE: usize = 12;

/// `owner` names the row and address the key belongs to. A sealed key moved to
/// another row, or a row pointed at another address, no longer opens.
pub fn seal(
    secret: &ServerSecret,
    owner: &[u8],
    key: &Private<String>,
) -> Result<Vec<u8>, ApiError> {
    let mut nonce = [0; NONCE];
    getrandom::fill(&mut nonce).map_err(|_| ApiError(ErrorCode::Internal))?;
    let sealed = cipher(secret)
        .encrypt(
            &nonce.into(),
            Payload {
                msg: key.expose().as_bytes(),
                aad: owner,
            },
        )
        .map_err(|_| ApiError(ErrorCode::Internal))?;
    Ok([&[FORMAT], nonce.as_slice(), &sealed].concat())
}

/// `None` if the key was altered or moved, or the server secret changed.
pub fn open(secret: &ServerSecret, owner: &[u8], sealed: &[u8]) -> Option<Private<String>> {
    let (nonce, msg) = sealed
        .strip_prefix(&[FORMAT])?
        .split_first_chunk::<NONCE>()?;
    let key = cipher(secret)
        .decrypt(&(*nonce).into(), Payload { msg, aad: owner })
        .ok()?;
    String::from_utf8(key).ok().map(Private::new)
}

fn cipher(secret: &ServerSecret) -> Aes256Gcm {
    Aes256Gcm::new(&secret.derive("innkeeper/v1/service-keys").into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_opens_only_where_it_belongs() {
        let dir = tempfile::tempdir().unwrap();
        let secret = ServerSecret::load_or_create(&dir.path().join("a")).unwrap();
        let other = ServerSecret::load_or_create(&dir.path().join("b")).unwrap();
        let key = Private::new("sk-test".to_owned());

        let sealed = seal(&secret, b"one", &key).unwrap();
        assert_eq!(open(&secret, b"one", &sealed), Some(key.clone()));
        assert_eq!(open(&secret, b"two", &sealed), None);
        assert_eq!(open(&other, b"one", &sealed), None);
        assert_eq!(open(&secret, b"one", b""), None);
        for place in 0..sealed.len() {
            let mut altered = sealed.clone();
            altered[place] ^= 1;
            assert_eq!(open(&secret, b"one", &altered), None, "byte {place}");
        }
        assert_ne!(seal(&secret, b"one", &key).unwrap(), sealed);
    }
}
