//! Keys, encryption and unlocking. Runs in the browser as WebAssembly.
//!
//! No network, storage or random numbers in this crate. It fixes the byte
//! formats and does the password hashing; the caller supplies random bytes and
//! does HKDF and AES-256-GCM, which in a browser means WebCrypto. The one
//! exception is a reported message, which the server opens. The formats are
//! described in `docs/vault-format.md`.

mod password;
mod record;
mod recovery;
mod together;
mod wrap;

pub use password::*;
pub use record::*;
pub use recovery::*;
pub use together::*;
pub use wrap::*;

pub const KEY_LEN: usize = 32;
pub const SALT_LEN: usize = 16;
pub const NONCE_LEN: usize = 12;
pub const TAG_LEN: usize = 16;
const ID_LEN: usize = 16;

/// Why a value was refused. Never carries any part of the value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// Written by a newer version, or with settings this version refuses.
    Unsupported,
    /// Not in the expected shape.
    Malformed,
    /// Too long to encrypt as one record.
    TooLarge,
    /// A recovery code with a missing or mistyped character.
    RecoveryCode,
}

impl Error {
    pub fn code(self) -> &'static str {
        match self {
            Self::Unsupported => "unsupported",
            Self::Malformed => "damaged",
            Self::TooLarge => "too_large",
            Self::RecoveryCode => "recovery_code",
        }
    }
}

/// Takes `N` bytes off the front of `bytes`.
fn take<const N: usize>(bytes: &mut &[u8]) -> Result<[u8; N], Error> {
    let (head, rest) = bytes.split_first_chunk().ok_or(Error::Malformed)?;
    *bytes = rest;
    Ok(*head)
}
