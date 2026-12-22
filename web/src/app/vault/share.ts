import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { VaultError } from "./error";

/**
 * The locked copy behind a private share link. `docs/vault-format.md` has the
 * layout.
 *
 * Nothing here comes from the vault key, so a link gives away one copy and no
 * more. This file uses no WebAssembly, because the admin page opens reported
 * shares with it and its content policy forbids that.
 */

const FORMAT = 0x31;
const SECRET_BYTES = 32;
const CHECK_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const BODY_AT = 1 + CHECK_BYTES + NONCE_BYTES;

const SMALLEST = 256;
const STEP = 64 * 1024;
/** The largest padded copy. */
const LARGEST = 64 * 1024 * 1024;

const START = "#share=";

const text = (words: string): Bytes => new TextEncoder().encode(words);

export interface SealedShare {
  /** Goes into the link and nowhere else. Never send it to the server. */
  secret: string;
  /** Base64. The server keeps this to find the copy, and cannot turn it back. */
  findHash: string;
  /** For the server to keep until the link is opened. */
  blob: Bytes;
}

/** Locks a copy under a new random secret. Every call gives another link. */
export async function sealShare(content: Uint8Array): Promise<SealedShare> {
  const secret = randomBytes(SECRET_BYTES);
  const { find, check, key } = await valuesFrom(secret);
  const nonce = randomBytes(NONCE_BYTES);
  const padded = pad(content);
  const sealed = await crypto.subtle.encrypt(sealing(nonce, check), key, padded);
  padded.fill(0);

  const blob = new Uint8Array(BODY_AT + sealed.byteLength);
  blob[0] = FORMAT;
  blob.set(check, 1);
  blob.set(nonce, 1 + CHECK_BYTES);
  blob.set(new Uint8Array(sealed), BODY_AT);
  const findHash = toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", find)));
  return { secret: toLinkText(secret), findHash, blob };
}

/** Base64. Send this to fetch the copy. It cannot open it. */
export async function shareFinder(secret: string): Promise<string> {
  return toBase64((await valuesFrom(fromLinkText(secret))).find);
}

/** Throws `damaged` unless this secret made exactly this copy. */
export async function openShare(secret: string, blob: Uint8Array): Promise<Bytes> {
  if (blob.length > 0 && blob[0] !== FORMAT) throw new VaultError("unsupported");
  if (blob.length < BODY_AT + SMALLEST + TAG_BYTES) throw new VaultError("damaged");
  if (blob.length > BODY_AT + LARGEST + TAG_BYTES) throw new VaultError("too_large");
  const { check, key } = await valuesFrom(fromLinkText(secret));
  // AES-GCM alone would let someone craft a copy that two secrets open, each
  // showing something else. The check value ties it to one.
  if (!check.every((byte, at) => byte === blob[1 + at])) throw new VaultError("damaged");
  const nonce = blob.slice(1 + CHECK_BYTES, BODY_AT);
  let padded: Bytes;
  try {
    const body = blob.slice(BODY_AT);
    padded = new Uint8Array(await crypto.subtle.decrypt(sealing(nonce, check), key, body));
  } catch {
    throw new VaultError("damaged");
  }
  try {
    return unpad(padded);
  } finally {
    padded.fill(0);
  }
}

/** The link to pass on. The part after `#` never reaches the server. */
export const shareLink = (origin: string, secret: string): string =>
  `${origin}/${START}${secret}`;

/** Finds the secret in a pasted link. Undefined if it is not a share link. */
export function readShareLink(link: string): string | undefined {
  const at = link.indexOf(START);
  if (at < 0) return undefined;
  const secret = link.slice(at + START.length).trim();
  try {
    fromLinkText(secret);
    return secret;
  } catch {
    return undefined;
  }
}

/**
 * Takes a share's secret out of the page's address, so that it is not left on
 * screen or passed on with the address. Call it before anything else runs, and
 * keep the result in memory only. Broken share links are cleared too.
 */
export function takeShareFromAddress(): string | undefined {
  if (!location.hash.startsWith(START)) return undefined;
  const secret = readShareLink(location.hash);
  // The whole address, because a path that starts with // would name another site.
  history.replaceState(null, "", location.href.slice(0, -location.hash.length));
  return secret;
}

async function valuesFrom(secret: Bytes) {
  const source = await crypto.subtle.importKey("raw", secret, "HKDF", false, [
    "deriveBits",
    "deriveKey",
  ]);
  const by = (label: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    // The secret is random and used once, so it needs no salt.
    salt: new Uint8Array(0),
    info: text(label),
  });
  const [find, check, key] = await Promise.all([
    crypto.subtle.deriveBits(by("innkeeper/v1/share-find"), source, 256),
    crypto.subtle.deriveBits(by("innkeeper/v1/share-check"), source, CHECK_BYTES * 8),
    crypto.subtle.deriveKey(
      by("innkeeper/v1/share-content"),
      source,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    ),
  ]);
  return { find: new Uint8Array(find), check: new Uint8Array(check), key };
}

function sealing(iv: Bytes, check: Bytes): AesGcmParams {
  const label = text("innkeeper/share");
  const additionalData = new Uint8Array(label.length + 1 + check.length);
  additionalData.set(label);
  additionalData[label.length] = FORMAT;
  additionalData.set(check, label.length + 1);
  return { name: "AES-GCM", iv, additionalData };
}

/** Letters a link can hold without escapes. */
const toLinkText = (bytes: Bytes): string =>
  toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

function fromLinkText(secret: string): Bytes {
  if (/^[\w-]{43}$/.test(secret)) {
    const bytes = fromBase64(secret.replaceAll("-", "+").replaceAll("_", "/"));
    // The last letter has two spare bits. Only one way to write a secret counts.
    if (toLinkText(bytes) === secret) return bytes;
  }
  throw new VaultError("damaged");
}

// The same size steps as records have: see `crates/inn-vault/src/record.rs`.
function paddedLength(content: number): number {
  const needed = content + 4;
  if (needed > STEP) return Math.ceil(needed / STEP) * STEP;
  let length = SMALLEST;
  while (length < needed) length *= 2;
  return length;
}

export function pad(content: Uint8Array): Bytes {
  const length = paddedLength(content.length);
  if (length > LARGEST) throw new VaultError("too_large");
  const padded = new Uint8Array(length);
  new DataView(padded.buffer).setUint32(0, content.length);
  padded.set(content, 4);
  return padded;
}

export function unpad(padded: Bytes): Bytes {
  const length = new DataView(padded.buffer).getUint32(0);
  if (paddedLength(length) !== padded.length) throw new VaultError("damaged");
  if (padded.subarray(4 + length).some((byte) => byte !== 0)) throw new VaultError("damaged");
  return padded.slice(4, 4 + length);
}
