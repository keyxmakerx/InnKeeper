use uuid::Uuid;

use crate::{Error, ID_LEN, KEY_LEN, NONCE_LEN, PASSWORD_KDF, SALT_LEN, TAG_LEN, take};

/// First byte of a wrapped key: the format and its version.
pub const WRAP_FORMAT: u8 = 0x11;
const HEADER_LEN: usize = 3 + ID_LEN + SALT_LEN;

/// The vault key itself encrypts nothing but gives two keys by HKDF, with the
/// vault id as salt. Every record needs both. This one stays in the browser,
/// where script can use it but not read it. It is an HMAC key and encrypts
/// nothing itself: the answers of AES-GCM would tell script enough to forge
/// any record later.
pub const BROWSER_KEY_LABEL: &str = "innkeeper/v1/browser-key";

/// The other one. Between page loads the server's session holds it, wrapped
/// under a key kept in the browser.
pub const SESSION_KEY_LABEL: &str = "innkeeper/v1/session-key";

/// A third value from the vault key, which encrypts nothing. The browser shows it to
/// the server, which then lets the session replace and delete what the vault locks.
/// It tells the server nothing about the other two.
pub const VAULT_PROOF_LABEL: &str = "innkeeper/v1/vault-proof";

/// What opens a wrapped copy of the vault key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum UnlockKind {
    Password = 1,
    Passkey = 2,
    Recovery = 3,
    /// A key kept in this browser, so a reload does not ask again. Its copy
    /// holds the session key and not the vault key.
    Device = 4,
}

impl UnlockKind {
    pub fn from_byte(byte: u8) -> Result<Self, Error> {
        match byte {
            1 => Ok(Self::Password),
            2 => Ok(Self::Passkey),
            3 => Ok(Self::Recovery),
            4 => Ok(Self::Device),
            _ => Err(Error::Unsupported),
        }
    }

    /// HKDF label for the key that wraps. A device key is used as it is.
    pub fn label(self) -> Option<&'static str> {
        match self {
            Self::Password => Some("innkeeper/v1/unlock"),
            Self::Passkey => Some("innkeeper/v1/passkey"),
            Self::Recovery => Some("innkeeper/v1/recovery"),
            Self::Device => None,
        }
    }

    fn kdf(self) -> u8 {
        match self {
            Self::Password => PASSWORD_KDF,
            _ => 0,
        }
    }
}

/// The readable part of a wrapped vault key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WrapHeader {
    pub kind: UnlockKind,
    /// Which vault the key inside belongs to.
    pub vault: Uuid,
    /// For HKDF, and for a password also for Argon2id. Zero for a device key.
    pub salt: [u8; SALT_LEN],
}

impl WrapHeader {
    fn bytes(&self) -> [u8; HEADER_LEN] {
        let mut bytes = [0; HEADER_LEN];
        bytes[0] = WRAP_FORMAT;
        bytes[1] = self.kind as u8;
        bytes[2] = self.kind.kdf();
        bytes[3..3 + ID_LEN].copy_from_slice(self.vault.as_bytes());
        bytes[3 + ID_LEN..].copy_from_slice(&self.salt);
        bytes
    }

    /// The associated data for AES-GCM. `method` is the id of this way to
    /// unlock, which the server stores beside the copy.
    pub fn binding(&self, method: Uuid) -> Vec<u8> {
        [
            b"innkeeper/wrap".as_slice(),
            &self.bytes(),
            method.as_bytes(),
        ]
        .concat()
    }
}

/// A copy of the vault key that one unlock method can open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WrappedKey {
    pub header: WrapHeader,
    pub nonce: [u8; NONCE_LEN],
    pub sealed: [u8; KEY_LEN + TAG_LEN],
}

impl WrappedKey {
    pub fn to_bytes(&self) -> Vec<u8> {
        [
            self.header.bytes().as_slice(),
            &self.nonce,
            self.sealed.as_slice(),
        ]
        .concat()
    }

    pub fn from_bytes(mut bytes: &[u8]) -> Result<Self, Error> {
        let [format] = take(&mut bytes)?;
        if format != WRAP_FORMAT {
            return Err(Error::Unsupported);
        }
        let [kind, kdf] = take(&mut bytes)?;
        let kind = UnlockKind::from_byte(kind)?;
        if kdf != kind.kdf() {
            return Err(Error::Unsupported);
        }
        let header = WrapHeader {
            kind,
            vault: Uuid::from_bytes(take(&mut bytes)?),
            salt: take(&mut bytes)?,
        };
        let nonce = take(&mut bytes)?;
        let sealed = take(&mut bytes)?;
        if !bytes.is_empty() {
            return Err(Error::Malformed);
        }
        Ok(Self {
            header,
            nonce,
            sealed,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> WrappedKey {
        WrappedKey {
            header: WrapHeader {
                kind: UnlockKind::Password,
                vault: Uuid::from_bytes([5; 16]),
                salt: [6; SALT_LEN],
            },
            nonce: [7; NONCE_LEN],
            sealed: [8; KEY_LEN + TAG_LEN],
        }
    }

    #[test]
    fn a_copy_reads_back_and_is_95_bytes() {
        let bytes = sample().to_bytes();
        assert_eq!(bytes.len(), 95);
        assert_eq!(WrappedKey::from_bytes(&bytes), Ok(sample()));
    }

    #[test]
    fn other_shapes_and_settings_are_refused() {
        let good = sample().to_bytes();
        assert_eq!(WrappedKey::from_bytes(&[]), Err(Error::Malformed));
        assert_eq!(WrappedKey::from_bytes(&good[..94]), Err(Error::Malformed));
        let long = [good.as_slice(), &[0]].concat();
        assert_eq!(WrappedKey::from_bytes(&long), Err(Error::Malformed));
        for (place, value) in [(0, 0x12), (1, 0), (1, 5), (1, 2), (2, 0), (2, 2)] {
            let mut bytes = good.clone();
            bytes[place] = value;
            assert_eq!(WrappedKey::from_bytes(&bytes), Err(Error::Unsupported));
        }
    }

    #[test]
    fn the_binding_covers_every_readable_field() {
        let method = Uuid::from_bytes([9; 16]);
        let header = sample().header;
        let binding = header.binding(method);
        let changed = [
            header.binding(Uuid::from_bytes([1; 16])),
            WrapHeader {
                kind: UnlockKind::Passkey,
                ..header
            }
            .binding(method),
            WrapHeader {
                vault: Uuid::nil(),
                ..header
            }
            .binding(method),
            WrapHeader {
                salt: [0; SALT_LEN],
                ..header
            }
            .binding(method),
        ];
        assert!(changed.iter().all(|other| *other != binding));
    }
}
