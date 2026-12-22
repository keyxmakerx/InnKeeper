//! Bindings for `inn-vault`. A refused value throws the error's code as a
//! string.
//!
//! Freed WebAssembly memory keeps its bytes. So secrets and content never cross
//! as `Vec`, `String` or slices, whose buffers nobody wipes: they are copied
//! out of and into JavaScript by hand, on this side in `Zeroizing`.

use inn_vault::{
    BROWSER_KEY_LABEL, Error, NONCE_LEN, PASSWORD_KDF, Part, Place, SESSION_KEY_LABEL,
    SealedRecord, TWICE_SEALED_LEN, UnlockKind, VAULT_PROOF_LABEL, WrapHeader, WrappedKey,
};
use js_sys::{JsString, Uint8Array};
use uuid::Uuid;
use wasm_bindgen::prelude::*;
use zeroize::{Zeroize, Zeroizing};

fn thrown(error: Error) -> JsValue {
    JsValue::from_str(error.code())
}

fn fixed<const N: usize>(bytes: &[u8]) -> Result<[u8; N], JsValue> {
    bytes.try_into().map_err(|_| thrown(Error::Malformed))
}

fn id(text: &str) -> Result<Uuid, JsValue> {
    Uuid::try_parse(text).map_err(|_| thrown(Error::Malformed))
}

fn private(bytes: &Uint8Array) -> Zeroizing<Vec<u8>> {
    Zeroizing::new(bytes.to_vec())
}

/// Runs `work`, then clears the part of the stack it used. Values that moved
/// between functions leave copies there that `Zeroizing` does not reach.
fn leaving_nothing<T>(work: impl FnOnce() -> T) -> T {
    #[inline(never)]
    fn run<T>(work: impl FnOnce() -> T) -> T {
        work()
    }
    #[inline(never)]
    fn wipe() {
        let mut used = [0u8; 8 * 1024];
        used.zeroize();
        std::hint::black_box(&mut used);
    }
    let result = run(work);
    wipe();
    result
}

/// The Argon2id settings a new password uses.
#[wasm_bindgen(js_name = passwordKdf)]
pub fn password_kdf() -> u8 {
    PASSWORD_KDF
}

/// Slow, and uses 64 MiB. Run it in the password worker.
#[wasm_bindgen(js_name = passwordRoot)]
pub fn password_root(password: &JsString, salt: &[u8], kdf: u8) -> Result<Uint8Array, JsValue> {
    let password = Zeroizing::new(String::from(password));
    let root = inn_vault::password_root(&password, &fixed(salt)?, kdf).map_err(thrown)?;
    Ok(Uint8Array::from(root.as_slice()))
}

#[wasm_bindgen(js_name = authLabel)]
pub fn auth_label() -> String {
    inn_vault::AUTH_LABEL.to_owned()
}

#[wasm_bindgen(js_name = sessionKeyLabel)]
pub fn session_key_label() -> String {
    SESSION_KEY_LABEL.to_owned()
}

#[wasm_bindgen(js_name = browserKeyLabel)]
pub fn browser_key_label() -> String {
    BROWSER_KEY_LABEL.to_owned()
}

#[wasm_bindgen(js_name = vaultProofLabel)]
pub fn vault_proof_label() -> String {
    VAULT_PROOF_LABEL.to_owned()
}

/// Undefined for a device key, which is used without HKDF.
#[wasm_bindgen(js_name = unlockLabel)]
pub fn unlock_label(kind: u8) -> Result<Option<String>, JsValue> {
    let kind = UnlockKind::from_byte(kind).map_err(thrown)?;
    Ok(kind.label().map(str::to_owned))
}

#[wasm_bindgen(js_name = recoveryCode)]
pub fn recovery_code(secret: &Uint8Array) -> Result<JsString, JsValue> {
    leaving_nothing(|| {
        let secret = Zeroizing::new(fixed(&private(secret))?);
        Ok(JsString::from(inn_vault::recovery_code(&secret).as_str()))
    })
}

#[wasm_bindgen(js_name = recoverySecret)]
pub fn recovery_secret(code: &JsString) -> Result<Uint8Array, JsValue> {
    leaving_nothing(|| {
        let code = Zeroizing::new(String::from(code));
        let secret = inn_vault::recovery_secret(&code).map_err(thrown)?;
        Ok(Uint8Array::from(secret.as_slice()))
    })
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

fn place<'a>(
    vault: &str,
    collection: &'a str,
    record: &str,
    parent: Option<String>,
    version: u32,
) -> Result<Place<'a>, JsValue> {
    Ok(Place {
        vault: id(vault)?,
        collection,
        id: id(record)?,
        parent: parent.as_deref().map(id).transpose()?,
        version,
    })
}

/// The associated data for one part of a record: 1 for its key, 2 for the outer
/// layer around that, 3 for the content.
#[wasm_bindgen(js_name = recordBinding)]
pub fn record_binding(
    part: u8,
    vault: &str,
    collection: &str,
    record: &str,
    parent: Option<String>,
    version: u32,
) -> Result<Vec<u8>, JsValue> {
    let part = match part {
        1 => Part::Key,
        2 => Part::Outer,
        3 => Part::Body,
        _ => return Err(thrown(Error::Malformed)),
    };
    Ok(place(vault, collection, record, parent, version)?.binding(part))
}

/// What the browser key signs to make the key for the outer layer.
#[wasm_bindgen(js_name = outerKeyInput)]
pub fn outer_key_input(
    outer_nonce: &[u8],
    vault: &str,
    collection: &str,
    record: &str,
    parent: Option<String>,
    version: u32,
) -> Result<Vec<u8>, JsValue> {
    let place = place(vault, collection, record, parent, version)?;
    Ok(place.outer_key_input(&fixed(outer_nonce)?))
}

#[wasm_bindgen(js_name = padContent)]
pub fn pad_content(content: &Uint8Array) -> Result<Uint8Array, JsValue> {
    let padded = inn_vault::pad(&private(content)).map_err(thrown)?;
    Ok(Uint8Array::from(padded.as_slice()))
}

#[wasm_bindgen(js_name = unpadContent)]
pub fn unpad_content(padded: &Uint8Array) -> Result<Uint8Array, JsValue> {
    let padded = private(padded);
    let content = inn_vault::unpad(&padded).map_err(thrown)?;
    Ok(Uint8Array::from(content))
}

#[wasm_bindgen(js_name = joinRecord)]
pub fn join_record(
    vault: &str,
    key_nonce: &[u8],
    outer_nonce: &[u8],
    sealed_key: &[u8],
    body_nonce: &[u8],
    sealed_body: &[u8],
) -> Result<Vec<u8>, JsValue> {
    let record = SealedRecord {
        vault: id(vault)?,
        key_nonce: fixed(key_nonce)?,
        outer_nonce: fixed(outer_nonce)?,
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
    outer_nonce: [u8; NONCE_LEN],
    sealed_key: [u8; TWICE_SEALED_LEN],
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
            outer_nonce: record.outer_nonce,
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

    #[wasm_bindgen(getter, js_name = outerNonce)]
    pub fn outer_nonce(&self) -> Vec<u8> {
        self.outer_nonce.to_vec()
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
