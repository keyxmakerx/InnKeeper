//! Browsers that have signed in before carry a mark: random bytes, and a keyed
//! hash that ties them to the email. It grants nothing except its own count of
//! failed attempts, and it does not reveal the email.

use axum::http::HeaderValue;
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use hmac::Mac;
use sha2::{Digest, Sha256};

use super::{
    Auth, Side,
    caller::Caller,
    limits::Who,
    sessions::{build_cookie, cookie},
    token,
};
use crate::error::ApiError;

const FAMILIAR_FOR: i64 = 365 * 24 * 60 * 60;

impl Auth {
    fn familiar_parts(&self, side: Side) -> (&'static str, &'static str, &[u8; 32]) {
        let (name, path, key) = match side {
            Side::App => (
                "__Secure-innkeeper-familiar",
                "/api/auth",
                &self.0.familiar_key,
            ),
            Side::Admin => (
                "__Secure-innkeeper-admin-familiar",
                "/admin/api",
                &self.0.admin_familiar_key,
            ),
        };
        let name = if self.secure(side) {
            name
        } else {
            name.trim_start_matches("__Secure-")
        };
        (name, path, key)
    }

    pub(super) fn familiar_cookie(&self, side: Side, email: &str) -> Result<HeaderValue, ApiError> {
        let (name, path, key) = self.familiar_parts(side);
        let mut mark = token::random::<16>()?.to_vec();
        let mac = token::keyed(key, [&mark, email.as_bytes()])
            .finalize()
            .into_bytes();
        mark.extend_from_slice(&mac);
        let value = BASE64_URL_SAFE_NO_PAD.encode(mark);
        let secure = self.secure(side);
        Ok(build_cookie(name, &value, path, Some(FAMILIAR_FOR), secure))
    }

    /// Whose count of failed attempts a sign-in belongs to.
    pub(super) fn who(&self, side: Side, caller: &Caller, email: &str) -> Who {
        let (name, _, key) = self.familiar_parts(side);
        let mark = cookie(&caller.headers, name)
            .and_then(|value| BASE64_URL_SAFE_NO_PAD.decode(value).ok())
            .filter(|mark| {
                mark.len() == 48
                    && token::keyed(key, [&mark[..16], email.as_bytes()])
                        .verify_slice(&mark[16..])
                        .is_ok()
            });
        let account = Sha256::digest(email).into();
        match mark {
            Some(mark) => Who {
                key: Sha256::digest(&mark).into(),
                account: Some(account),
                familiar: true,
                address: caller.address,
            },
            None => Who {
                // The text form cannot run into the email: that has no space.
                key: Sha256::digest(format!("{:?} {email}", caller.address)).into(),
                account: Some(account),
                familiar: false,
                address: caller.address,
            },
        }
    }
}
