use uuid::Uuid;
use zeroize::Zeroizing;

use crate::{Error, ID_LEN, KEY_LEN, NONCE_LEN, TAG_LEN, take};

/// First byte of an encrypted record: the format and its version.
pub const RECORD_FORMAT: u8 = 0x21;
/// A record key with the tags of both layers.
pub const TWICE_SEALED_LEN: usize = KEY_LEN + 2 * TAG_LEN;
const LENGTH_LEN: usize = 4;
const SMALLEST: usize = 256;
const STEP: usize = 64 * 1024;
/// The largest padded record. Larger than any picture the app accepts.
const LARGEST: usize = 64 * 1024 * 1024;

/// Where a record belongs. Encryption binds all of it, so a record that was
/// moved, relabelled or swapped for another does not open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place<'a> {
    pub vault: Uuid,
    pub collection: &'a str,
    pub id: Uuid,
    pub parent: Option<Uuid>,
    /// The version this write creates.
    pub version: u32,
}

/// The three things encrypted for each record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Part {
    /// The record's own random key, under the session key.
    Key = 1,
    /// The result of that, under a key made for this record alone. See
    /// [`Place::outer_key_input`].
    Outer = 2,
    /// The padded content, under the record's key.
    Body = 3,
}

impl Place<'_> {
    /// The associated data for AES-GCM.
    pub fn binding(&self, part: Part) -> Vec<u8> {
        let parent = self.parent.unwrap_or(Uuid::nil());
        // Every field but the last has a fixed length, so no two places can
        // give the same bytes.
        [
            b"innkeeper/record".as_slice(),
            &[RECORD_FORMAT, part as u8],
            self.vault.as_bytes(),
            self.id.as_bytes(),
            &[u8::from(self.parent.is_some())],
            parent.as_bytes(),
            &self.version.to_be_bytes(),
            self.collection.as_bytes(),
        ]
        .concat()
    }
}

impl Place<'_> {
    /// HMAC-SHA-256 of this with the browser key gives the key for the outer
    /// layer. It ties that key to one nonce and one place.
    pub fn outer_key_input(&self, outer_nonce: &[u8; NONCE_LEN]) -> Vec<u8> {
        [
            b"innkeeper/v1/outer-key".as_slice(),
            outer_nonce,
            &self.binding(Part::Outer),
        ]
        .concat()
    }
}

/// An encrypted record, taken apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SealedRecord<'a> {
    pub vault: Uuid,
    pub key_nonce: [u8; NONCE_LEN],
    pub outer_nonce: [u8; NONCE_LEN],
    /// The record key, encrypted twice. See [`crate::SESSION_KEY_LABEL`].
    pub sealed_key: [u8; TWICE_SEALED_LEN],
    pub body_nonce: [u8; NONCE_LEN],
    pub sealed_body: &'a [u8],
}

impl<'a> SealedRecord<'a> {
    /// Bytes added to the padded content, tag included.
    pub const OVERHEAD: usize = 1 + ID_LEN + 3 * NONCE_LEN + TWICE_SEALED_LEN + TAG_LEN;

    pub fn to_bytes(&self) -> Vec<u8> {
        [
            [RECORD_FORMAT].as_slice(),
            self.vault.as_bytes(),
            &self.key_nonce,
            &self.outer_nonce,
            &self.sealed_key,
            &self.body_nonce,
            self.sealed_body,
        ]
        .concat()
    }

    pub fn from_bytes(mut bytes: &'a [u8]) -> Result<Self, Error> {
        let [format] = take(&mut bytes)?;
        if format != RECORD_FORMAT {
            return Err(Error::Unsupported);
        }
        Ok(Self {
            vault: Uuid::from_bytes(take(&mut bytes)?),
            key_nonce: take(&mut bytes)?,
            outer_nonce: take(&mut bytes)?,
            sealed_key: take(&mut bytes)?,
            body_nonce: take(&mut bytes)?,
            sealed_body: bytes,
        })
    }
}

fn padded_len(content: usize) -> Result<usize, Error> {
    let needed = content.checked_add(LENGTH_LEN).ok_or(Error::TooLarge)?;
    let len = if needed <= STEP {
        needed.next_power_of_two().max(SMALLEST)
    } else {
        needed.div_ceil(STEP) * STEP
    };
    if len > LARGEST {
        return Err(Error::TooLarge);
    }
    Ok(len)
}

/// Hides the exact length: length, content, then zeros up to a size step.
pub fn pad(content: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error> {
    let len = padded_len(content.len())?;
    let mut padded = Zeroizing::new(Vec::with_capacity(len));
    padded.extend_from_slice(&(content.len() as u32).to_be_bytes());
    padded.extend_from_slice(content);
    padded.resize(len, 0);
    Ok(padded)
}

pub fn unpad(padded: &[u8]) -> Result<&[u8], Error> {
    let mut rest = padded;
    let len = u32::from_be_bytes(take(&mut rest)?) as usize;
    let (content, zeros) = rest.split_at_checked(len).ok_or(Error::Malformed)?;
    if padded_len(len)? != padded.len() || zeros.iter().any(|&byte| byte != 0) {
        return Err(Error::Malformed);
    }
    Ok(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_go_up_in_steps() {
        for (content, padded) in [
            (0, 256),
            (252, 256),
            (253, 512),
            (65_532, 65_536),
            (65_533, 131_072),
            (131_069, 196_608),
        ] {
            assert_eq!(padded_len(content), Ok(padded));
        }
        assert_eq!(padded_len(LARGEST), Err(Error::TooLarge));
        assert_eq!(padded_len(usize::MAX), Err(Error::TooLarge));
    }

    #[test]
    fn padding_comes_off_exactly() {
        for len in [0, 1, 251, 252, 253, 70_000] {
            let content = vec![0xA5; len];
            assert_eq!(unpad(&pad(&content).unwrap()), Ok(content.as_slice()));
        }
    }

    #[test]
    fn wrong_padding_is_refused() {
        let good = pad(b"a small note").unwrap();
        let mut tail = good.to_vec();
        tail[255] = 1;
        let mut length = good.to_vec();
        length[2] = 1;
        let oversized = [good.as_slice(), &[0; 256]].concat();
        for bad in [&[][..], &good[..100], &tail, &length, &oversized] {
            assert_eq!(unpad(bad), Err(Error::Malformed));
        }
    }

    #[test]
    fn a_record_reads_back() {
        let record = SealedRecord {
            vault: Uuid::from_bytes([1; 16]),
            key_nonce: [2; 12],
            outer_nonce: [6; 12],
            sealed_key: [3; 64],
            body_nonce: [4; 12],
            sealed_body: &[5; 272],
        };
        let bytes = record.to_bytes();
        assert_eq!(bytes.len(), SealedRecord::OVERHEAD + 256);
        assert_eq!(SealedRecord::OVERHEAD, 133);
        assert_eq!(SealedRecord::from_bytes(&bytes), Ok(record));
        assert_eq!(
            SealedRecord::from_bytes(&bytes[..116]),
            Err(Error::Malformed)
        );
        assert_eq!(SealedRecord::from_bytes(&[0x22]), Err(Error::Unsupported));
    }

    #[test]
    fn every_part_of_the_place_is_bound() {
        let place = Place {
            vault: Uuid::from_bytes([1; 16]),
            collection: "message",
            id: Uuid::from_bytes([2; 16]),
            parent: None,
            version: 1,
        };
        let other = Uuid::from_bytes([3; 16]);
        let bindings = [
            place.binding(Part::Body),
            place.binding(Part::Key),
            place.binding(Part::Outer),
            Place {
                vault: other,
                ..place
            }
            .binding(Part::Body),
            Place {
                collection: "memory",
                ..place
            }
            .binding(Part::Body),
            Place { id: other, ..place }.binding(Part::Body),
            Place {
                parent: Some(other),
                ..place
            }
            .binding(Part::Body),
            // An all-zero parent is not the same as no parent.
            Place {
                parent: Some(Uuid::nil()),
                ..place
            }
            .binding(Part::Body),
            Place {
                version: 2,
                ..place
            }
            .binding(Part::Body),
        ];
        for (at, one) in bindings.iter().enumerate() {
            assert!(bindings[at + 1..].iter().all(|two| two != one));
        }
    }
}
