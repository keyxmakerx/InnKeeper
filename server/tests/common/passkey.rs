//! A passkey in software, enough to answer the way a browser does.

use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD as URL};
use p256::ecdsa::{Signature, SigningKey, signature::Signer};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{ADMIN_ORIGIN, ORIGIN};

#[derive(Clone)]
pub struct SoftPasskey {
    key: SigningKey,
    id: Vec<u8>,
    pub user: Uuid,
    /// Whether it checks a finger, face or PIN.
    pub verifies: bool,
    pub origin: String,
    site: &'static str,
}

fn attestation(data: &[u8]) -> String {
    let mut object = vec![0xa3, 0x63];
    object.extend(b"fmt\x64none\x67attStmt\xa0\x68authData\x58");
    object.push(data.len().try_into().unwrap());
    object.extend(data);
    URL.encode(object)
}

/// The same answer with `text` where the passkey's own data belongs.
pub fn broken(credential: &Value, text: &str) -> Value {
    let mut credential = credential.clone();
    let response = &mut credential["response"];
    if response.get("attestationObject").is_some() {
        response["attestationObject"] = attestation(text.as_bytes()).into();
    } else {
        response["authenticatorData"] = URL.encode(text).into();
    }
    credential
}

const HERE: u8 = 0x01;
const VERIFIED: u8 = 0x04;
const NEW_KEY: u8 = 0x40;

impl SoftPasskey {
    /// `seed` tells one passkey from another.
    pub fn new(seed: u8) -> Self {
        Self {
            key: SigningKey::from_slice(&[seed; 32]).unwrap(),
            id: vec![seed; 16],
            user: Uuid::nil(),
            verifies: true,
            origin: ORIGIN.into(),
            site: ORIGIN,
        }
    }

    /// One for the admin page.
    pub fn admin(seed: u8) -> Self {
        Self {
            origin: ADMIN_ORIGIN.into(),
            site: ADMIN_ORIGIN,
            ..Self::new(seed)
        }
    }

    fn data(&self, options: &Value, kind: &str, more: u8) -> (Vec<u8>, Vec<u8>) {
        let host = self.site.strip_prefix("https://").unwrap();
        let mut data = Sha256::digest(host).to_vec();
        data.push(HERE | more | if self.verifies { VERIFIED } else { 0 });
        data.extend([0; 4]);
        let client = json!({
            "type": kind, "challenge": options["publicKey"]["challenge"],
            "origin": self.origin, "crossOrigin": false,
        });
        (data, client.to_string().into_bytes())
    }

    /// Answers `navigator.credentials.create`, as the page sends it on.
    pub fn create(&mut self, options: &Value) -> Value {
        let user = options["publicKey"]["user"]["id"].as_str().unwrap();
        self.user = Uuid::from_slice(&URL.decode(user).unwrap()).unwrap();
        let (mut data, client) = self.data(options, "webauthn.create", NEW_KEY);
        data.extend([0; 16]);
        data.extend((self.id.len() as u16).to_be_bytes());
        data.extend(&self.id);
        let point = self.key.verifying_key().to_sec1_point(false);
        // The key in CBOR: type EC2, ES256, curve P-256, x, y.
        data.extend([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]);
        data.extend(point.x().unwrap());
        data.extend([0x22, 0x58, 0x20]);
        data.extend(point.y().unwrap());

        json!({
            "id": URL.encode(&self.id), "rawId": URL.encode(&self.id), "type": "public-key",
            "response": {
                "attestationObject": attestation(&data), "clientDataJSON": URL.encode(client),
            },
        })
    }

    /// Answers `navigator.credentials.get`.
    pub fn get(&self, options: &Value) -> Value {
        let (data, client) = self.data(options, "webauthn.get", 0);
        let signed = [data.as_slice(), &Sha256::digest(&client)].concat();
        let signature: Signature = self.key.sign(&signed);
        json!({
            "id": URL.encode(&self.id), "rawId": URL.encode(&self.id), "type": "public-key",
            "response": {
                "authenticatorData": URL.encode(data), "clientDataJSON": URL.encode(client),
                "signature": URL.encode(signature.to_der()),
                "userHandle": URL.encode(self.user.as_bytes()),
            },
        })
    }
}
