//! Random tokens. The holder has the token and the database only its hash, so
//! a copied database cannot be used to sign in.

use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use hmac::{Hmac, KeyInit, Mac};
use inn_protocol::{ErrorCode, Private};
use sha2::{Digest, Sha256};

use crate::error::ApiError;

pub type Hash = [u8; 32];

pub fn random<const N: usize>() -> Result<[u8; N], ApiError> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| {
        tracing::error!("the system has no random numbers");
        ApiError(ErrorCode::Internal)
    })?;
    Ok(bytes)
}

/// A new 256-bit token and the hash to store.
pub fn create() -> Result<(Private<String>, Hash), ApiError> {
    let bytes = random::<32>()?;
    Ok((
        BASE64_URL_SAFE_NO_PAD.encode(bytes).into(),
        Sha256::digest(bytes).into(),
    ))
}

/// The hash to look up, or none if this was never one of our tokens.
pub fn hash(token: &str) -> Option<Hash> {
    let bytes = BASE64_URL_SAFE_NO_PAD.decode(token).ok()?;
    (bytes.len() == 32).then(|| Sha256::digest(&bytes).into())
}

/// Starts a keyed hash. `verify_slice` on it compares in constant time.
pub fn keyed(key: &[u8; 32], parts: [&[u8]; 2]) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes any key length");
    // The first part has a fixed length for each key's use, so the two cannot be
    // confused with each other.
    mac.update(parts[0]);
    mac.update(parts[1]);
    mac
}
