//! Bindings for `inn-vault`. A refused value throws the error's code as a
//! string.

use inn_vault::{
    Error, KEY_LEN, NONCE_LEN, PASSWORD_KDF, Part, Place, SealedRecord, TAG_LEN, UnlockKind,
    WrapHeader, WrappedKey,
};
use uuid::Uuid;
use wasm_bindgen::prelude::*;

fn thrown(error: Error) -> JsValue {
    JsValue::from_str(error.code())
}

fn fixed<const N: usize>(bytes: &[u8]) -> Result<[u8; N], JsValue> {
    bytes.try_into().map_err(|_| thrown(Error::Malformed))
}

fn id(text: &str) -> Result<Uuid, JsValue> {
    Uuid::try_parse(text).map_err(|_| thrown(Error::Malformed))
}

/// The Argon2id settings a new password uses.
#[wasm_bindgen(js_name = passwordKdf)]
pub fn password_kdf() -> u8 {
    PASSWORD_KDF
}

/// Slow, and uses 64 MiB. Run it in the password worker.
#[wasm_bindgen(js_name = passwordRoot)]
pub fn password_root(password: &str, salt: &[u8], kdf: u8) -> Result<Vec<u8>, JsValue> {
    let root = inn_vault::password_root(password, &fixed(salt)?, kdf).map_err(thrown)?;
    Ok(root.to_vec())
}

#[wasm_bindgen(js_name = authLabel)]
pub fn auth_label() -> String {
    inn_vault::AUTH_LABEL.to_owned()
}

/// Undefined for a device key, which is used without HKDF.
#[wasm_bindgen(js_name = unlockLabel)]
pub fn unlock_label(kind: u8) -> Result<Option<String>, JsValue> {
    let kind = UnlockKind::from_byte(kind).map_err(thrown)?;
    Ok(kind.label().map(str::to_owned))
}

#[wasm_bindgen(js_name = recoveryCode)]
pub fn recovery_code(secret: &[u8]) -> Result<String, JsValue> {
    Ok(inn_vault::recovery_code(&fixed(secret)?).to_string())
}

#[wasm_bindgen(js_name = recoverySecret)]
pub fn recovery_secret(code: &str) -> Result<Vec<u8>, JsValue> {
    let secret = inn_vault::recovery_secret(code).map_err(thrown)?;
    Ok(secret.to_vec())
}

fn header(kind: u8, vault: &str, salt: &[u8]) -> Result<WrapHeader, JsValue> {
    Ok(WrapHeader {
        kind: UnlockKind::from_byte(kind).map_err(thrown)?,
        vault: id(vault)?,
        salt: fixed(salt)?,
    })
}

#[wasm_bindgen(js_name = wrapBinding)]
pub fn wrap_binding(kind: u8, vault: &str, salt: &[u8], method: &str) -> Result<Vec<u8>, JsValue> {
    Ok(header(kind, vault, salt)?.binding(id(method)?))
}

#[wasm_bindgen(js_name = joinWrapped)]
pub fn join_wrapped(
    kind: u8,
    vault: &str,
    salt: &[u8],
    nonce: &[u8],
    sealed: &[u8],
) -> Result<Vec<u8>, JsValue> {
    let wrapped = WrappedKey {
        header: header(kind, vault, salt)?,
        nonce: fixed(nonce)?,
        sealed: fixed(sealed)?,
    };
    Ok(wrapped.to_bytes())
}

/// A wrapped vault key, taken apart.
#[wasm_bindgen]
pub struct WrappedParts(WrappedKey);

#[wasm_bindgen]
impl WrappedParts {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8]) -> Result<Self, JsValue> {
        WrappedKey::from_bytes(bytes).map(Self).map_err(thrown)
    }

    #[wasm_bindgen(getter)]
    pub fn kind(&self) -> u8 {
        self.0.header.kind as u8
    }

    #[wasm_bindgen(getter)]
    pub fn vault(&self) -> String {
        self.0.header.vault.to_string()
    }

    #[wasm_bindgen(getter)]
    pub fn salt(&self) -> Vec<u8> {
        self.0.header.salt.to_vec()
    }

    #[wasm_bindgen(getter)]
    pub fn nonce(&self) -> Vec<u8> {
        self.0.nonce.to_vec()
    }

    #[wasm_bindgen(getter)]
    pub fn sealed(&self) -> Vec<u8> {
        self.0.sealed.to_vec()
    }
}

/// The associated data for a record's key (`body` false) or its content.
#[wasm_bindgen(js_name = recordBinding)]
pub fn record_binding(
    body: bool,
    vault: &str,
    collection: &str,
    record: &str,
    parent: Option<String>,
    version: u32,
) -> Result<Vec<u8>, JsValue> {
    let place = Place {
        vault: id(vault)?,
        collection,
        id: id(record)?,
        parent: parent.as_deref().map(id).transpose()?,
        version,
    };
    Ok(place.binding(if body { Part::Body } else { Part::Key }))
}

#[wasm_bindgen(js_name = padContent)]
pub fn pad_content(content: &[u8]) -> Result<Vec<u8>, JsValue> {
    let padded = inn_vault::pad(content).map_err(thrown)?;
    Ok(padded.to_vec())
}

#[wasm_bindgen(js_name = unpadContent)]
pub fn unpad_content(padded: &[u8]) -> Result<Vec<u8>, JsValue> {
    inn_vault::unpad(padded).map(<[u8]>::to_vec).map_err(thrown)
}

#[wasm_bindgen(js_name = joinRecord)]
pub fn join_record(
    vault: &str,
    key_nonce: &[u8],
    sealed_key: &[u8],
    body_nonce: &[u8],
    sealed_body: &[u8],
) -> Result<Vec<u8>, JsValue> {
    let record = SealedRecord {
        vault: id(vault)?,
        key_nonce: fixed(key_nonce)?,
        sealed_key: fixed(sealed_key)?,
        body_nonce: fixed(body_nonce)?,
        sealed_body,
    };
    Ok(record.to_bytes())
}

/// An encrypted record, taken apart.
#[wasm_bindgen]
pub struct RecordParts {
    vault: Uuid,
    key_nonce: [u8; NONCE_LEN],
    sealed_key: [u8; KEY_LEN + TAG_LEN],
    body_nonce: [u8; NONCE_LEN],
    sealed_body: Vec<u8>,
}

#[wasm_bindgen]
impl RecordParts {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8]) -> Result<Self, JsValue> {
        let record = SealedRecord::from_bytes(bytes).map_err(thrown)?;
        Ok(Self {
            vault: record.vault,
            key_nonce: record.key_nonce,
            sealed_key: record.sealed_key,
            body_nonce: record.body_nonce,
            sealed_body: record.sealed_body.to_vec(),
        })
    }

    #[wasm_bindgen(getter)]
    pub fn vault(&self) -> String {
        self.vault.to_string()
    }

    #[wasm_bindgen(getter, js_name = keyNonce)]
    pub fn key_nonce(&self) -> Vec<u8> {
        self.key_nonce.to_vec()
    }

    #[wasm_bindgen(getter, js_name = sealedKey)]
    pub fn sealed_key(&self) -> Vec<u8> {
        self.sealed_key.to_vec()
    }

    #[wasm_bindgen(getter, js_name = bodyNonce)]
    pub fn body_nonce(&self) -> Vec<u8> {
        self.body_nonce.to_vec()
    }

    #[wasm_bindgen(getter, js_name = sealedBody)]
    pub fn sealed_body(&self) -> Vec<u8> {
        self.sealed_body.clone()
    }
}
