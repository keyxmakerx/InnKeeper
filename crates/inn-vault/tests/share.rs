//! A second implementation of the private share format, which the app has in
//! `web/src/app/vault/share.ts`. The browser tests open the same examples, so
//! the two must agree. Never edit an example once people share things: add a new
//! format byte.

use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use hkdf::Hkdf;
use inn_vault::pad;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const FORMAT: u8 = 0x31;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Counting bytes, so that nobody mistakes them for a real secret.
fn from<const N: usize>(first: u8) -> [u8; N] {
    std::array::from_fn(|at| first + at as u8)
}

fn derive(secret: &[u8; 32], label: &str) -> [u8; 32] {
    let mut value = [0; 32];
    Hkdf::<Sha256>::new(None, secret)
        .expand(label.as_bytes(), &mut value)
        .unwrap();
    value
}

/// `check` stands apart from the secret so that a wrong one can be tried.
fn seal(secret: &[u8; 32], check: &[u8; 32], padded: &[u8]) -> Vec<u8> {
    let nonce: [u8; 12] = from(0xa0);
    let aad = [b"innkeeper/share".as_slice(), &[FORMAT], check].concat();
    let body = Aes256Gcm::new(&derive(secret, "innkeeper/v1/share-content").into())
        .encrypt(
            &nonce.into(),
            Payload {
                msg: padded,
                aad: &aad,
            },
        )
        .unwrap();
    [&[FORMAT], check.as_slice(), &nonce, &body].concat()
}

#[test]
fn the_share_examples_still_hold() {
    let secret = from::<32>(0x50);
    let text = "{\"name\":\"The Lamplighter\",\"line\":\"She knows every street. \u{1f56f}\"}";
    let find = derive(&secret, "innkeeper/v1/share-find");
    let check = derive(&secret, "innkeeper/v1/share-check");
    let padded = pad(text.as_bytes()).unwrap();
    let mut dirty = padded.to_vec();
    *dirty.last_mut().unwrap() = 1;

    // Everything is right except the check value that stands at the start. Only
    // comparing it can refuse this one.
    let mut unmatched = seal(&secret, &check, &padded);
    unmatched[1..33].copy_from_slice(&from::<32>(0x01));

    let made = json!({
        "secret": hex(&secret),
        "find": hex(&find),
        "findHash": hex(&Sha256::digest(find)),
        "text": text,
        "blob": hex(&seal(&secret, &check, &padded)),
        // Encrypted correctly, so only the reader's own checks can refuse them.
        "refused": {
            "wrongCheck": hex(&seal(&secret, &from(0x01), &padded)),
            "checkOnlyAtTheStart": hex(&unmatched),
            "paddingNotZero": hex(&seal(&secret, &check, &dirty)),
            "tooMuchPadding": hex(&seal(&secret, &check, &[padded.as_slice(), &[0; 256]].concat())),
            "lengthTooLong": hex(&seal(&secret, &check, &[&[0, 0, 1, 0], &padded[4..]].concat())),
        },
    });

    let kept: Value = serde_json::from_str(include_str!("share.json")).unwrap();
    assert_eq!(
        made,
        kept,
        "{}",
        serde_json::to_string_pretty(&made).unwrap()
    );
}
