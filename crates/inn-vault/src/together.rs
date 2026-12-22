//! A reported message of a story with several people. Whoever reports it sends
//! the message's own random key, which opens that message and nothing else.

use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::{Error, ID_LEN, KEY_LEN, Part, Place, SealedRecord, take, unpad};

/// First byte of signed content, which is only ever found inside a lock.
pub const SIGNED_FORMAT: u8 = 0x41;
const PURPOSE_RECORD: u8 = 1;
const SIGNATURE_LEN: usize = 64;
const LINK_LEN: usize = 32;

/// The collection of the messages in a story with several people.
pub const MESSAGE_COLLECTION: &str = "together/message";

/// Opens one record with its own key. `sealed` has to be the exact record that
/// the server had: compare its hash first.
pub fn open_with_key(
    key: &[u8; KEY_LEN],
    place: &Place,
    sealed: &[u8],
) -> Result<Zeroizing<Vec<u8>>, Error> {
    let record = SealedRecord::from_bytes(sealed)?;
    if record.vault != place.vault {
        return Err(Error::Malformed);
    }
    let payload = Payload {
        msg: record.sealed_body,
        aad: &place.binding(Part::Body),
    };
    let padded = Aes256Gcm::new(key.into())
        .decrypt(&record.body_nonce.into(), payload)
        .map(Zeroizing::new)
        .map_err(|_| Error::Malformed)?;
    unpad(&padded).map(|content| Zeroizing::new(content.to_vec()))
}

/// What a signed record says about itself. Nobody has checked the signature:
/// the server has no public key of any player. So `author` is a claim, and who
/// sent the record is what the server's own row says.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct SignedRecord<'a> {
    pub author: Uuid,
    pub removed: bool,
    pub content: &'a [u8],
}

impl<'a> SignedRecord<'a> {
    pub fn from_bytes(mut bytes: &'a [u8]) -> Result<Self, Error> {
        let [format] = take(&mut bytes)?;
        if format != SIGNED_FORMAT {
            return Err(Error::Unsupported);
        }
        let [purpose] = take(&mut bytes)?;
        let _: [u8; SIGNATURE_LEN] = take(&mut bytes)?;
        let [what] = take(&mut bytes)?;
        let author = Uuid::from_bytes(take::<ID_LEN>(&mut bytes)?);
        // The random part of the id, the link of the chain, and the list's number.
        let _: [u8; ID_LEN + LINK_LEN + 8] = take(&mut bytes)?;
        let removed = what == 2;
        if purpose != PURPOSE_RECORD || !matches!(what, 1 | 2) || (removed && !bytes.is_empty()) {
            return Err(Error::Malformed);
        }
        Ok(Self {
            author,
            removed,
            content: bytes,
        })
    }
}
