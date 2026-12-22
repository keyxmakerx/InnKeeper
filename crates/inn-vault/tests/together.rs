//! A second implementation of what the app has in `web/src/app/vault/together.ts`
//! and the files beside it. The browser tests open the same examples, so the two
//! must agree. Never edit an example once people play together: add a new format
//! byte.
#![recursion_limit = "256"]

use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use inn_vault::*;
use p256::{
    SecretKey,
    ecdh::diffie_hellman,
    ecdsa::{Signature, SigningKey, signature::Signer},
    elliptic_curve::sec1::ToSec1Point,
    pkcs8::EncodePrivateKey,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

const STORY: Uuid = Uuid::from_u128(0x01234567_89ab_4cde_8f01_23456789abcd);
const VAULT: Uuid = Uuid::from_u128(0x11111111_2222_4333_8444_555555555555);
const NUMBER: u64 = 1_797_000_000_000;
const VAULT_KEY: u8 = 0x40;
const RECORD_KEY: u8 = 0x80;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    bytes
        .chunks(3)
        .flat_map(|three| {
            let mut whole = [0; 4];
            whole[1..=three.len()].copy_from_slice(three);
            let bits = u32::from_be_bytes(whole);
            (0..4).map(move |at| {
                if at > three.len() {
                    '='
                } else {
                    char::from(LETTERS[(bits >> (18 - 6 * at) & 63) as usize])
                }
            })
        })
        .collect()
}

/// Counting bytes, so that nobody mistakes them for a real key.
fn from<const N: usize>(first: u8) -> [u8; N] {
    std::array::from_fn(|at| first + at as u8)
}

fn hkdf(secret: &[u8], salt: &[u8], info: &[u8]) -> [u8; 32] {
    let mut key = [0; 32];
    Hkdf::<Sha256>::new(Some(salt), secret)
        .expand(info, &mut key)
        .unwrap();
    key
}

fn encrypt(key: &[u8; 32], nonce: &[u8; 12], msg: &[u8], aad: &[u8]) -> Vec<u8> {
    Aes256Gcm::new(key.into())
        .encrypt(nonce.into(), Payload { msg, aad })
        .unwrap()
}

fn hmac(key: &[u8], message: &[u8]) -> [u8; 32] {
    <Hmac<Sha256> as hmac::KeyInit>::new_from_slice(key)
        .unwrap()
        .chain_update(message)
        .finalize()
        .into_bytes()
        .into()
}

fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

fn fields(values: &[&[u8]]) -> Vec<u8> {
    values
        .iter()
        .flat_map(|value| [&(value.len() as u32).to_be_bytes(), *value].concat())
        .collect()
}

fn labelled(label: &str) -> Vec<u8> {
    format!("innkeeper/together/{label}\0").into_bytes()
}

fn hash(label: &str, values: &[&[u8]]) -> [u8; 32] {
    sha256(&[labelled(label), fields(values)].concat())
}

fn point(key: &SecretKey) -> Vec<u8> {
    key.public_key().to_sec1_point(false).as_bytes().to_vec()
}

struct Player {
    id: Uuid,
    signing: SecretKey,
    receiving: SecretKey,
    ids: [u8; 32],
}

impl Player {
    fn new(id: u128, first: u8) -> Self {
        Self {
            id: Uuid::from_u128(id),
            signing: SecretKey::from_slice(&from::<32>(first)).unwrap(),
            receiving: SecretKey::from_slice(&from::<32>(first + 1)).unwrap(),
            ids: from(first + 2),
        }
    }

    fn public(&self) -> Value {
        json!({
            "player": self.id,
            "signing": base64(&point(&self.signing)),
            "receiving": base64(&point(&self.receiving)),
        })
    }

    fn secrets(&self) -> Value {
        let out = |key: &SecretKey| base64(key.to_pkcs8_der().unwrap().as_bytes());
        json!({
            "signing": out(&self.signing),
            "receiving": out(&self.receiving),
            "ids": base64(&self.ids),
        })
    }

    fn sign(&self, purpose: u8, label: &str, context: &[&[u8]], body: &[u8]) -> Vec<u8> {
        let signed = [labelled(label), fields(&[context, &[body]].concat())].concat();
        let signature: Signature = SigningKey::from(&self.signing).sign(&signed);
        [&[SIGNED_FORMAT, purpose], &signature.to_bytes()[..], body].concat()
    }

    fn id(&self, random: &[u8; 16]) -> Uuid {
        let whole = hash("id", &[&point(&self.signing), random]);
        Uuid::from_slice(&whole[..16]).unwrap()
    }

    /// The three fields that stand for a player in a signature.
    fn named(&self) -> [Vec<u8>; 3] {
        [
            self.id.as_bytes().to_vec(),
            point(&self.signing),
            point(&self.receiving),
        ]
    }
}

/// A record in the story's vault, in the format that every record has.
fn sealed(collection: &str, id: Uuid, version: u32, content: &[u8]) -> Vec<u8> {
    let place = Place {
        vault: VAULT,
        collection,
        id,
        parent: None,
        version,
    };
    let vault_key = from::<32>(VAULT_KEY);
    let session = hkdf(&vault_key, VAULT.as_bytes(), SESSION_KEY_LABEL.as_bytes());
    let browser = hkdf(&vault_key, VAULT.as_bytes(), BROWSER_KEY_LABEL.as_bytes());
    let key = from::<32>(RECORD_KEY);
    let (key_nonce, outer_nonce, body_nonce) = (from(0xc0), from(0xe0), from(0xd0));
    let inner = encrypt(&session, &key_nonce, &key, &place.binding(Part::Key));
    let once = hmac(&browser, &place.outer_key_input(&outer_nonce));
    let sealed_key = encrypt(&once, &outer_nonce, &inner, &place.binding(Part::Outer));
    let padded = pad(content).unwrap();
    let sealed_body = encrypt(&key, &body_nonce, &padded, &place.binding(Part::Body));
    SealedRecord {
        vault: VAULT,
        key_nonce,
        outer_nonce,
        sealed_key: sealed_key.try_into().unwrap(),
        body_nonce,
        sealed_body: &sealed_body,
    }
    .to_bytes()
}

fn body(what: u8, author: &Player, random: &[u8; 16], link: &[u8; 32], content: &[u8]) -> Vec<u8> {
    [
        &[what],
        author.id.as_bytes().as_slice(),
        random,
        link,
        &NUMBER.to_be_bytes(),
        content,
    ]
    .concat()
}

fn context<'a>(id: &'a Uuid, kind: &'a str, version: &'a [u8; 8]) -> [&'a [u8]; 6] {
    [
        STORY.as_bytes(),
        VAULT.as_bytes(),
        id.as_bytes(),
        kind.as_bytes(),
        version,
        &[],
    ]
}

/// Locked for one person, with a pair that only this box has.
fn boxed(purpose: u8, to: &Player, salt: &[u8], content: &[u8]) -> Vec<u8> {
    let pair = box_pair();
    let head = [&[0x43, purpose], point(&pair).as_slice()].concat();
    let shared = diffie_hellman(
        pair.to_nonzero_scalar(),
        to.receiving.public_key().as_affine(),
    );
    let receiver = point(&to.receiving);
    let info = [&labelled("box"), &head[1..], &receiver].concat();
    let key = hkdf(shared.raw_secret_bytes(), salt, &info);
    let nonce: [u8; 12] = from(0xa0);
    let bound = [
        b"innkeeper/box".as_slice(),
        &head,
        &fields(&[&receiver, STORY.as_bytes(), to.id.as_bytes()]),
    ]
    .concat();
    let locked = encrypt(&key, &nonce, &pad(content).unwrap(), &bound);
    [head.as_slice(), &nonce, &locked].concat()
}

fn box_pair() -> SecretKey {
    SecretKey::from_slice(&from::<32>(0x70)).unwrap()
}

fn slices(values: &[Vec<u8>]) -> Vec<&[u8]> {
    values.iter().map(Vec::as_slice).collect()
}

#[test]
fn the_examples_of_a_story_with_several_people_still_hold() {
    let host = Player::new(0xaaaaaaaa_0000_4000_8000_000000000001, 0x01);
    let tom = Player::new(0xbbbbbbbb_0000_4000_8000_000000000002, 0x11);
    let ann = Player::new(0xcccccccc_0000_4000_8000_000000000003, 0x21);

    // The link and the invite.
    let secret = from::<32>(0x50);
    let derive = |label: &str| hkdf(&secret, &[], format!("innkeeper/v1/{label}").as_bytes());
    let find = derive("join-find");
    let find_hash = sha256(&find);
    let check = derive("join-check");
    let print = |of: &Player| hash("host", &[&point(&of.signing)])[..16].to_vec();
    let link = base64(&[secret.as_slice(), &print(&host)].concat())
        .replace('+', "-")
        .replace('/', "_");
    let about = json!({ "name": "The Lamplighter \u{1f56f}" });
    let invite = |by: &Player| {
        let says = json!({
            "story": STORY, "host": by.public(), "until": NUMBER, "about": about,
        })
        .to_string();
        let signed = by.sign(
            5,
            "invite",
            &[STORY.as_bytes(), &find_hash],
            says.as_bytes(),
        );
        let nonce: [u8; 12] = from(0xa0);
        let bound = [b"innkeeper/invite".as_slice(), &[0x42], &check].concat();
        let locked = encrypt(
            &derive("join-invite"),
            &nonce,
            &pad(&signed).unwrap(),
            &bound,
        );
        [&[0x42], check.as_slice(), &nonce, &locked].concat()
    };

    // Asking, and the code.
    let asks = json!({ "player": tom.public(), "name": "Tom", "about": about }).to_string();
    let (host_named, tom_named, ann_named) = (host.named(), tom.named(), ann.named());
    let mut of_ask: Vec<&[u8]> = vec![STORY.as_bytes(), &find_hash];
    of_ask.extend(slices(&host_named));
    let signed_ask = tom.sign(6, "ask", &of_ask, asks.as_bytes());
    let ask_salt = derive("join-ask");
    let mut of_code: Vec<&[u8]> = vec![STORY.as_bytes(), &find_hash];
    of_code.extend(&slices(&host_named)[1..]);
    of_code.extend(slices(&tom_named));
    of_code.push(b"Tom");
    let bits = u64::from_be_bytes(hash("code", &of_code)[..8].try_into().unwrap()) >> 4;
    let mut code: Vec<u8> = (0..12)
        .map(|at| b"0123456789ABCDEFGHJKMNPQRSTVWXYZ"[(bits >> (5 * (11 - at)) & 31) as usize])
        .collect();
    code.insert(8, b'-');
    code.insert(4, b'-');

    // Handing over the key.
    let box_key = point(&box_pair());
    let hand = |by: &Player, by_named: &[Vec<u8>], to_named: &[Vec<u8>], key: [u8; 32]| {
        let mut of_hand: Vec<&[u8]> = vec![STORY.as_bytes(), VAULT.as_bytes()];
        of_hand.extend(slices(by_named));
        of_hand.extend(slices(to_named));
        of_hand.push(&box_key);
        let says = [NUMBER.to_be_bytes().as_slice(), &key].concat();
        by.sign(7, "hand-over", &of_hand, &says)
    };
    let good_hand = hand(&host, &host_named, &tom_named, from(VAULT_KEY));
    // The host's true signature with another key inside.
    let mut swapped_key = good_hand.clone();
    let at = swapped_key.len() - 32;
    swapped_key[at..].copy_from_slice(&from::<32>(0x60));

    // Records, and the chain.
    let start = hash("start", &[STORY.as_bytes(), VAULT.as_bytes()]);
    let seed = "the third lantern";
    let random: [u8; 16] = hmac(&tom.ids, &[&labelled("seed"), seed.as_bytes()].concat())[..16]
        .try_into()
        .unwrap();
    let id = tom.id(&random);
    let next = hash("next", &[&start, id.as_bytes()]);
    let words = "{\"text\":\"Tom lights the third lantern.\"}";
    let one = 1u64.to_be_bytes();
    let two = 2u64.to_be_bytes();
    let toms = body(1, &tom, &random, &start, words.as_bytes());
    let as_record =
        |by: &Player, purpose: u8, label: &str, kind: &str, version: &[u8; 8], body: &[u8]| {
            by.sign(purpose, label, &context(&id, kind, version), body)
        };
    let good = as_record(&tom, 1, "record", "message", &one, &toms);
    let message = |content: &[u8]| hex(&sealed(MESSAGE_COLLECTION, id, 1, content));
    let good_blob = sealed(MESSAGE_COLLECTION, id, 1, &good);
    let gone = body(2, &host, &[0; 16], &start, &[]);

    // For Tom and the host only.
    let mut alone_context = context(&id, "persona", &one);
    alone_context[1] = &[];
    alone_context[5] = tom.id.as_bytes();
    let alone = tom.sign(1, "record", &alone_context, &toms);

    // The list, and the end of the vault.
    let list = json!({
        "number": NUMBER, "closing": null, "host": host.id, "service": "A model on this server",
        "holds": false, "players": [host.public(), tom.public()],
    })
    .to_string();
    let list_context: [&[u8]; 2] = [STORY.as_bytes(), VAULT.as_bytes()];
    let signed_list = host.sign(4, "players", &list_context, list.as_bytes());
    let entry = [
        id.as_bytes().as_slice(),
        &1u32.to_be_bytes(),
        &sha256(&good_blob),
    ]
    .concat();
    let ends = json!({
        "vault": VAULT, "number": NUMBER, "link": base64(&next), "before": null,
        "players": [host.public(), tom.public()], "part": 0, "parts": 1,
        "records": base64(&entry),
    })
    .to_string();
    let end_random = from::<16>(0x33);
    let end_id = host.id(&end_random);
    let end = host.sign(
        2,
        "closing",
        &context(&end_id, "closing", &one),
        &body(1, &host, &end_random, &next, ends.as_bytes()),
    );
    let end_blob = sealed("together/closing", end_id, 1, &end);

    // What the server does with a report.
    let place = Place {
        vault: VAULT,
        collection: MESSAGE_COLLECTION,
        id,
        parent: None,
        version: 1,
    };
    let opened = open_with_key(&from(RECORD_KEY), &place, &good_blob).unwrap();
    let read = SignedRecord::from_bytes(&opened).unwrap();
    assert!(read.author == tom.id && !read.removed && read.content == words.as_bytes());
    let elsewhere = Place {
        version: 2,
        ..place
    };
    for (key, place, blob) in [
        (from(0x81), &place, good_blob.as_slice()),
        (from(RECORD_KEY), &elsewhere, &good_blob),
        (from(RECORD_KEY), &place, &good_blob[..good_blob.len() - 1]),
        (from(RECORD_KEY), &place, &good_blob[..40]),
    ] {
        assert_eq!(open_with_key(&key, place, blob), Err(Error::Malformed));
    }
    assert!(SignedRecord::from_bytes(&good[..138]).is_err());
    assert!(SignedRecord::from_bytes(&signed_ask).is_err());

    let made = json!({
        "story": STORY,
        "vault": VAULT,
        "vaultBytes": hex(&from::<32>(VAULT_KEY)),
        "number": NUMBER,
        "host": { "me": host.public(), "secrets": host.secrets() },
        "tom": { "me": tom.public(), "secrets": tom.secrets() },
        "ann": { "me": ann.public(), "secrets": ann.secrets() },
        "link": link,
        "find": base64(&find),
        "about": about,
        "code": String::from_utf8(code).unwrap(),
        "seed": seed,
        "random": base64(&random),
        "id": id,
        "words": words,
        "firstLink": base64(&start),
        "nextLink": base64(&next),
        "firstLinkAlone": base64(&hash(
            "start",
            &[STORY.as_bytes(), tom.id.as_bytes(), tom.id.as_bytes()],
        )),
        "recordBytes": hex(&from::<32>(RECORD_KEY)),
        "listHash": base64(&hash("list", &[list.as_bytes()])),
        "closingId": end_id,
        "closingHash": base64(&hash("closing", &[&sha256(&end_blob)])),
        "invite": hex(&invite(&host)),
        "ask": hex(&boxed(6, &host, &ask_salt, &signed_ask)),
        "handOver": hex(&boxed(7, &tom, &[], &good_hand)),
        "message": hex(&good_blob),
        // Version 2, written by the host.
        "removal": hex(&sealed(
            MESSAGE_COLLECTION,
            id,
            2,
            &as_record(&host, 1, "record", "message", &two, &gone),
        )),
        "alone": hex(&boxed(1, &host, &[], &alone)),
        "list": hex(&sealed("together/players", VAULT, 1, &signed_list)),
        "closing": hex(&end_blob),
        // All of these open. Only what is signed can refuse them.
        "refused": {
            "invite": {
                "signedByAnother": hex(&invite(&ann)),
            },
            "ask": {
                "withoutTheLink": hex(&boxed(6, &host, &[], &signed_ask)),
                "signedByAnother": hex(&boxed(6, &host, &ask_salt, &ann.sign(6, "ask", &of_ask, asks.as_bytes()))),
            },
            "handOver": {
                "anotherKeyInside": hex(&boxed(7, &tom, &[], &swapped_key)),
                "madeForAnn": hex(&boxed(7, &tom, &[], &hand(&host, &host_named, &ann_named, from(VAULT_KEY)))),
                "signedByAnn": hex(&boxed(7, &tom, &[], &hand(&ann, &host_named, &tom_named, from(VAULT_KEY)))),
            },
            "message": {
                "signedByAnother": message(&as_record(&ann, 1, "record", "message", &one, &toms)),
                "signedForAnotherKind": message(&as_record(&tom, 1, "record", "wish", &one, &toms)),
                "signedForAnotherVersion": message(&as_record(&tom, 1, "record", "message", &two, &toms)),
                "anotherLabel": message(&as_record(&tom, 1, "yes", "message", &one, &toms)),
                "anotherPurpose": message(&as_record(&tom, 3, "yes", "message", &one, &toms)),
                "anAsk": message(&signed_ask),
                "underTomsIdByTheHost": message(&as_record(
                    &host, 1, "record", "message", &one,
                    &body(1, &host, &random, &start, words.as_bytes()),
                )),
                "neitherContentNorRemoved": message(&as_record(
                    &tom, 1, "record", "message", &one,
                    &body(3, &tom, &random, &start, words.as_bytes()),
                )),
                "removedWithWords": message(&as_record(
                    &tom, 1, "record", "message", &one,
                    &body(2, &tom, &random, &start, words.as_bytes()),
                )),
                "cutShort": message(&good[..138]),
            },
        },
    });

    let kept: Value = serde_json::from_str(include_str!("together.json")).unwrap();
    assert_eq!(
        made,
        kept,
        "{}",
        serde_json::to_string_pretty(&made).unwrap()
    );
}
