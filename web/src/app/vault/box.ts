import { type Bytes, randomBytes } from "./bytes";
import { VaultError } from "./error";
import { pad, unpad } from "./share";
import {
  boxPair,
  fields,
  idBytes,
  join,
  type Me,
  NOTHING,
  type Player,
  type Purpose,
  publicBytes,
  text,
} from "./signed";

/** What only one person can open. The format's section is "A box for one person". */

const FORMAT = 0x43;
const KEY_AT = 2;
const NONCE_AT = KEY_AT + 65;
const BODY_AT = NONCE_AT + 12;
const SMALLEST = BODY_AT + 256 + 16;

const AES = "AES-GCM";

async function boxKey(
  shared: Bytes,
  salt: Uint8Array,
  head: Uint8Array,
  receiver: Player,
  use: "encrypt" | "decrypt",
): Promise<CryptoKey> {
  const source = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  shared.fill(0);
  const info = join(
    text("innkeeper/together/box\0"),
    head.subarray(1),
    publicBytes(receiver.receiving),
  );
  const how = { name: "HKDF", hash: "SHA-256", salt: Uint8Array.from(salt), info };
  return crypto.subtle.deriveKey(how, source, { name: AES, length: 256 }, false, [use]);
}

const sealing = (iv: Bytes, head: Uint8Array, story: string, receiver: Player): AesGcmParams => ({
  name: AES,
  iv,
  additionalData: join(
    text("innkeeper/box"),
    head,
    fields(publicBytes(receiver.receiving), idBytes(story), idBytes(receiver.player)),
  ),
});

/** `sign` gets the box's public key, for what has to name it. */
export async function sealBox(
  purpose: Purpose,
  story: string,
  receiver: Player,
  sign: (key: Bytes) => Promise<Bytes>,
  salt: Uint8Array = NOTHING,
): Promise<Bytes> {
  const pair = await boxPair();
  const head = join(Uint8Array.of(FORMAT, purpose), pair.key);
  const nonce = randomBytes(12);
  const padded = pad(await sign(pair.key));
  const shared = await pair.shared(publicBytes(receiver.receiving));
  const key = await boxKey(shared, salt, head, receiver, "encrypt");
  const sealed = await crypto.subtle.encrypt(sealing(nonce, head, story, receiver), key, padded);
  padded.fill(0);
  return join(head, nonce, new Uint8Array(sealed));
}

/** Gives the signed content, which still has to be verified, and the box's key. */
export async function openBox(
  purpose: Purpose,
  story: string,
  me: Me,
  blob: Uint8Array,
  salt: Uint8Array = NOTHING,
): Promise<{ content: Bytes; key: Bytes }> {
  if (blob.length > 0 && blob[0] !== FORMAT) throw new VaultError("unsupported");
  if (blob.length < SMALLEST || blob[1] !== purpose) throw new VaultError("damaged");
  const head = Uint8Array.from(blob.subarray(0, NONCE_AT));
  const key = head.slice(KEY_AT);
  const nonce = Uint8Array.from(blob.subarray(NONCE_AT, BODY_AT));
  const open = await boxKey(await me.shared(key), salt, head, me.player, "decrypt");
  let padded: Bytes;
  try {
    const how = sealing(nonce, head, story, me.player);
    const body = Uint8Array.from(blob.subarray(BODY_AT));
    padded = new Uint8Array(await crypto.subtle.decrypt(how, open, body));
  } catch {
    throw new VaultError("damaged");
  }
  try {
    return { content: unpad(padded), key };
  } finally {
    padded.fill(0);
  }
}
