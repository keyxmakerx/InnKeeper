//! Checks `vectors.json` with a second implementation of the encryption. The
//! browser tests open the same file with WebCrypto, so the two must agree. A
//! change that breaks these vectors locks people out of what they already
//! stored: add a new format version instead of editing them.

use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use inn_vault::*;
use serde_json::{Value, json};
use sha2::Sha256;
use uuid::Uuid;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Counting bytes, so that nobody mistakes them for a real key.
fn from<const N: usize>(first: u8) -> [u8; N] {
    std::array::from_fn(|at| first + at as u8)
}

fn hkdf(secret: &[u8], salt: &[u8], label: &str) -> [u8; KEY_LEN] {
    let mut key = [0; KEY_LEN];
    Hkdf::<Sha256>::new(Some(salt), secret)
        .expand(label.as_bytes(), &mut key)
        .unwrap();
    key
}

fn encrypt(key: &[u8; KEY_LEN], nonce: &[u8; NONCE_LEN], msg: &[u8], aad: &[u8]) -> Vec<u8> {
    Aes256Gcm::new(key.into())
        .encrypt(nonce.into(), Payload { msg, aad })
        .unwrap()
}

const VAULT: Uuid = Uuid::from_u128(0x11111111_2222_4333_8444_555555555555);
const METHOD: Uuid = Uuid::from_u128(0x66666666_7777_4888_8999_aaaaaaaaaaaa);
const CHAT: Uuid = Uuid::from_u128(0x01234567_89ab_4cde_8f01_23456789abcd);
const MESSAGE: Uuid = Uuid::from_u128(0xfedcba98_7654_4321_8fed_cba987654321);

fn copy(kind: UnlockKind, secret: &[u8], salt: [u8; SALT_LEN]) -> String {
    let header = WrapHeader {
        kind,
        vault: VAULT,
        salt,
    };
    let key = hkdf(secret, &salt, kind.label().unwrap());
    let nonce = from(0xb0);
    let sealed = encrypt(
        &key,
        &nonce,
        &from::<KEY_LEN>(0x40),
        &header.binding(METHOD),
    );
    let wrapped = WrappedKey {
        header,
        nonce,
        sealed: sealed.try_into().unwrap(),
    };
    hex(&wrapped.to_bytes())
}

fn record(collection: &str, id: Uuid, parent: Option<Uuid>, version: u32, text: &str) -> Value {
    let place = Place {
        vault: VAULT,
        collection,
        id,
        parent,
        version,
    };
    let vault_key = from::<KEY_LEN>(0x40);
    let session_key = hkdf(&vault_key, VAULT.as_bytes(), SESSION_KEY_LABEL);
    let browser_key = hkdf(&vault_key, VAULT.as_bytes(), BROWSER_KEY_LABEL);
    let key = from::<KEY_LEN>(0x80);
    let (key_nonce, outer_nonce, body_nonce) = (from(0xc0), from(0xe0), from(0xd0));
    let inner = encrypt(&session_key, &key_nonce, &key, &place.binding(Part::Key));
    let once: [u8; KEY_LEN] = <Hmac<Sha256> as hmac::KeyInit>::new_from_slice(&browser_key)
        .unwrap()
        .chain_update(place.outer_key_input(&outer_nonce))
        .finalize()
        .into_bytes()
        .into();
    let sealed_key = encrypt(&once, &outer_nonce, &inner, &place.binding(Part::Outer));
    let padded = pad(text.as_bytes()).unwrap();
    let sealed_body = encrypt(&key, &body_nonce, &padded, &place.binding(Part::Body));
    let blob = SealedRecord {
        vault: VAULT,
        key_nonce,
        outer_nonce,
        sealed_key: sealed_key.try_into().unwrap(),
        body_nonce,
        sealed_body: &sealed_body,
    }
    .to_bytes();
    json!({
        "collection": collection, "id": id, "parent": parent, "version": version,
        "text": text, "blob": hex(&blob),
    })
}

/// The id of something that there is only one of.
fn id_for(what: &str) -> Value {
    let browser_key = hkdf(&from::<KEY_LEN>(0x40), VAULT.as_bytes(), BROWSER_KEY_LABEL);
    let mac = <Hmac<Sha256> as hmac::KeyInit>::new_from_slice(&browser_key)
        .unwrap()
        .chain_update("innkeeper/v1/id\0")
        .chain_update(what)
        .finalize()
        .into_bytes();
    let id = uuid::Builder::from_random_bytes(mac[..16].try_into().unwrap()).into_uuid();
    json!({ "what": what, "id": id })
}

#[test]
fn the_fixed_vectors_still_hold() {
    // Typed with a separate accent and a full-width digit. NFKC joins them.
    let typed = "cafe\u{301} by the harbour \u{ff17}";
    let normal = "caf\u{e9} by the harbour 7";
    let salt = from::<SALT_LEN>(0x10);
    let root = password_root(normal, &salt, PASSWORD_KDF).unwrap();
    let prf = from::<32>(0x20);
    let recovery = from::<RECOVERY_LEN>(0x30);

    let made = json!({
        "vault": VAULT,
        "method": METHOD,
        "vaultKey": hex(&from::<KEY_LEN>(0x40)),
        "vaultProof": hex(&hkdf(&from::<KEY_LEN>(0x40), VAULT.as_bytes(), VAULT_PROOF_LABEL)),
        "password": {
            "typed": typed,
            "salt": hex(&salt),
            "root": hex(root.as_ref()),
            "signIn": hex(&hkdf(root.as_ref(), &salt, AUTH_LABEL)),
            "copy": copy(UnlockKind::Password, root.as_ref(), salt),
        },
        "passkey": {
            "prf": hex(&prf),
            "copy": copy(UnlockKind::Passkey, &prf, from(0x60)),
        },
        "recovery": {
            "code": *recovery_code(&recovery),
            "copy": copy(UnlockKind::Recovery, &recovery, from(0x70)),
        },
        "records": [
            record("chat", CHAT, None, 1, "{\"title\":\"Rain at the ferry landing\"}"),
            record("message", MESSAGE, Some(CHAT), 3, "The kettle clicks off. \u{2615}"),
        ],
        // A story's own version of a piece: the first, and one on top of another.
        "ids": [
            id_for(&format!("own {CHAT} {MESSAGE} ")),
            id_for(&format!("own {CHAT} {MESSAGE} {METHOD}")),
        ],
    });

    let kept: Value = serde_json::from_str(include_str!("vectors.json")).unwrap();
    assert_eq!(
        made,
        kept,
        "{}",
        serde_json::to_string_pretty(&made).unwrap()
    );
}

/// The server refuses records of any other shape, without being able to open them.
#[test]
fn the_server_expects_the_records_the_vault_makes() {
    assert_eq!(RECORD_FORMAT, inn_protocol::SEALED_FORMAT);
    assert_eq!(SealedRecord::OVERHEAD, inn_protocol::SEALED_OVERHEAD);
}
