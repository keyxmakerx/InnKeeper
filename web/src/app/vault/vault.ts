import type { Collection } from "../../protocol/Collection";
import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { checked, core, owned } from "./core";
import { VaultError } from "./error";
import { announceOpen, lockCount, onLock } from "./lock";
import { requireAccepted } from "./strength";
import { KIND_BYTE, type UnlockKind, type Unlocker, wrappingKey } from "./unlocker";

const AES = "AES-GCM";
const NONCE_BYTES = 12;
const SALT_BYTES = 16;
/** What the vault key itself may be used for, once it is open. */
const SOURCE: KeyUsage[] = ["deriveKey", "deriveBits"];

/** One wrapped copy of the vault key, as the server stores it. */
export interface WrappedCopy {
  /** The id of this way to unlock. Made here, and bound into the copy. */
  method: string;
  kind: UnlockKind;
  /** The vault this copy opens. */
  vault: string;
  /** Base64. */
  blob: string;
}

/** Where a record belongs. All of it is bound into the encryption. */
export interface Place {
  /** Pictures use "blob". Records of a story with several people begin with "together/". */
  collection: Collection | "blob" | `together/${string}`;
  id: string;
  parent: string | null;
  /** The version this write creates: the one it replaces, plus one. */
  version: number;
}

/**
 * Every record needs both. Script in the page can use them while the vault is
 * open. It can read the session key, with the session's blob, but never the
 * browser key.
 */
export interface VaultKeys {
  /** For HMAC. Makes a key for each record and encrypts nothing itself. */
  browser: CryptoKey;
  session: CryptoKey;
}

/** The parts of a record, as the core numbers them. */
const PART = { key: 1, outer: 2, body: 3 } as const;
type Part = (typeof PART)[keyof typeof PART];

/** An unlocked vault. The keys inside can be used but not read. */
export class OpenVault {
  readonly id: string;
  #keys: VaultKeys | undefined;
  #proof: string | undefined;

  /** `beside`: the vault in use, for an older one that opens and locks with it. */
  constructor(id: string, keys: VaultKeys, proof?: string, beside?: string) {
    if (keys.browser.extractable || keys.session.extractable) {
      throw new Error("An open vault must not hold readable keys");
    }
    this.id = id;
    this.#keys = keys;
    this.#proof = proof;
    const stop = onLock((vaults) => {
      if (vaults && !vaults.includes(beside ?? id)) return;
      this.#keys = undefined;
      this.#proof = undefined;
      stop();
    });
    if (beside === undefined) announceOpen(id);
  }

  get locked(): boolean {
    return this.#keys === undefined;
  }

  /**
   * What shows the server that this session holds the vault key. Undefined after a
   * reload, which finds the vault open only if the session has shown it.
   */
  get proof(): string | undefined {
    return this.#proof;
  }

  #open(): VaultKeys {
    if (!this.#keys) throw new VaultError("locked");
    return this.#keys;
  }

  async seal(place: Place, content: Uint8Array): Promise<Bytes> {
    const keys = this.#open();
    const wasm = await core();
    // A new key for every write, so no key ever encrypts two contents.
    const key = await crypto.subtle.generateKey({ name: AES, length: 256 }, true, ["encrypt"]);
    const [keyNonce, outerNonce, bodyNonce] = [
      randomBytes(NONCE_BYTES),
      randomBytes(NONCE_BYTES),
      randomBytes(NONCE_BYTES),
    ];
    const inner = await crypto.subtle.wrapKey(
      "raw",
      key,
      keys.session,
      await this.#aes(place, PART.key, keyNonce),
    );
    const sealedKey = await crypto.subtle.encrypt(
      await this.#aes(place, PART.outer, outerNonce),
      await this.#outerKey(keys, place, outerNonce, "encrypt"),
      inner,
    );
    const body = await this.#aes(place, PART.body, bodyNonce);
    const padded = owned(checked(() => wasm.padContent(content)));
    let sealedBody: ArrayBuffer;
    try {
      sealedBody = await crypto.subtle.encrypt(body, key, padded);
    } finally {
      padded.fill(0);
    }
    return owned(
      checked(() =>
        wasm.joinRecord(
          this.id,
          keyNonce,
          outerNonce,
          new Uint8Array(sealedKey),
          bodyNonce,
          new Uint8Array(sealedBody),
        ),
      ),
    );
  }

  /** Throws `damaged` unless this exact record was sealed for this exact place. */
  async open(place: Place, blob: Uint8Array): Promise<Bytes> {
    const keys = this.#open();
    const wasm = await core();
    const parts = checked(() => new wasm.RecordParts(blob));
    try {
      if (parts.vault !== this.id) throw new VaultError("other_vault");
      const body = await this.#aes(place, PART.body, owned(parts.bodyNonce));
      let padded: Bytes;
      try {
        const key = await this.#recordKey(keys, place, parts, false);
        padded = new Uint8Array(await crypto.subtle.decrypt(body, key, owned(parts.sealedBody)));
      } catch {
        throw new VaultError("damaged");
      }
      try {
        return owned(checked(() => wasm.unpadContent(padded)));
      } finally {
        padded.fill(0);
      }
    } finally {
      parts.free();
    }
  }

  /**
   * The random key of one message in a story with several people, or of a picture in it.
   * With it an admin can open what a player reports, and nothing else. Never for a record
   * of one's own.
   */
  async recordKey(place: Place, blob: Uint8Array): Promise<Bytes> {
    const isReported = place.collection === "together/message" || place.collection === "together/blob";
    if (!isReported) throw new Error("Only messages and their pictures are reported");
    const keys = this.#open();
    const wasm = await core();
    const parts = checked(() => new wasm.RecordParts(blob));
    try {
      if (parts.vault !== this.id) throw new VaultError("other_vault");
      const key = await this.#recordKey(keys, place, parts, true);
      // Shows that the key and the content belong together.
      const body = await this.#aes(place, PART.body, owned(parts.bodyNonce));
      new Uint8Array(await crypto.subtle.decrypt(body, key, owned(parts.sealedBody))).fill(0);
      return new Uint8Array(await crypto.subtle.exportKey("raw", key));
    } catch (thrown) {
      throw thrown instanceof VaultError ? thrown : new VaultError("damaged");
    } finally {
      parts.free();
    }
  }

  async #recordKey(
    keys: VaultKeys,
    place: Place,
    parts: { keyNonce: Uint8Array; outerNonce: Uint8Array; sealedKey: Uint8Array },
    readable: boolean,
  ): Promise<CryptoKey> {
    const nonce = owned(parts.outerNonce);
    const outer = await this.#aes(place, PART.outer, nonce);
    const inner = await this.#aes(place, PART.key, owned(parts.keyNonce));
    const once = await this.#outerKey(keys, place, nonce, "decrypt");
    const wrapped = await crypto.subtle.decrypt(outer, once, owned(parts.sealedKey));
    const uses: KeyUsage[] = ["decrypt"];
    return crypto.subtle.unwrapKey("raw", wrapped, keys.session, inner, AES, readable, uses);
  }

  /**
   * The id for something that there is only one of. The same words give the same id
   * on each device, so that two devices which make it meet in one record. The server
   * sees an id like any other, and cannot work out from it what it is of.
   */
  async idFor(what: string): Promise<string> {
    const named = new TextEncoder().encode(`innkeeper/v1/id\0${what}`);
    const mac = await crypto.subtle.sign("HMAC", this.#open().browser, named);
    const id = new Uint8Array(mac).slice(0, 16);
    id[6] = (id[6]! & 0x0f) | 0x40;
    id[8] = (id[8]! & 0x3f) | 0x80;
    const hex = Array.from(id, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
  }

  /** How one part of a record is encrypted: its nonce, and the place it is bound to. */
  async #aes(place: Place, part: Part, iv: Bytes): Promise<AesGcmParams> {
    return { name: AES, iv, additionalData: await this.#binding(place, part) };
  }

  /**
   * The key for one record's outer layer, tied to its nonce and its place.
   * Script that has used the browser key knows only the answers it asked for,
   * so it cannot forge a record for another place later.
   */
  async #outerKey(
    keys: VaultKeys,
    { collection, id, parent, version }: Place,
    nonce: Bytes,
    use: "encrypt" | "decrypt",
  ): Promise<CryptoKey> {
    const wasm = await core();
    const input = owned(
      checked(() => wasm.outerKeyInput(nonce, this.id, collection, id, parent, version)),
    );
    const raw = new Uint8Array(await crypto.subtle.sign("HMAC", keys.browser, input));
    const key = await crypto.subtle.importKey("raw", raw, AES, false, [use]);
    raw.fill(0);
    return key;
  }

  async #binding(place: Place, part: Part): Promise<Bytes> {
    const { collection, id, parent, version } = place;
    // The core takes 32 bits and would silently drop the rest.
    if (!Number.isInteger(version) || version < 1 || version > 0xffff_ffff) {
      throw new RangeError("A record version is a whole number from 1");
    }
    const wasm = await core();
    return owned(
      checked(() => wasm.recordBinding(part, this.id, collection, id, parent, version)),
    );
  }
}

/** Makes a new vault key and one copy of it for each way to unlock. */
export async function createVault(
  unlockers: readonly Unlocker[],
): Promise<{ vault: OpenVault; copies: WrappedCopy[]; proof: string }> {
  if (unlockers.length === 0) throw new Error("A vault needs a way to unlock it");
  const before = lockCount();
  const id = crypto.randomUUID();
  const root = await crypto.subtle.generateKey({ name: AES, length: 256 }, true, ["encrypt"]);
  const copies = await Promise.all(unlockers.map((one) => wrapFor(id, root, one)));
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", root));
  const source = await crypto.subtle.importKey("raw", raw, "HKDF", false, SOURCE);
  raw.fill(0);
  const [keys, proof] = await Promise.all([vaultKeys(id, source), vaultProof(id, source)]);
  return { vault: openedSince(before, id, keys, proof), copies, proof };
}

/** Opens the vault. Throws `wrong_unlock` if this is not the right unlocker. */
export async function openVault(copy: WrappedCopy, using: Unlocker): Promise<OpenVault> {
  const before = lockCount();
  const { vault, source } = await openCopy(copy, using);
  const [keys, proof] = await Promise.all([vaultKeys(vault, source), vaultProof(vault, source)]);
  return openedSince(before, vault, keys, proof);
}

/** A lock that came while the vault was opening counts too. */
function openedSince(before: number, id: string, keys: VaultKeys, proof?: string): OpenVault {
  if (lockCount() !== before) throw new VaultError("locked");
  return new OpenVault(id, keys, proof);
}

/**
 * Makes a copy for one more way to unlock. Needs a way that already works,
 * because an open vault cannot give out its key.
 */
export async function addUnlocker(
  copy: WrappedCopy,
  using: Unlocker,
  added: Unlocker,
): Promise<WrappedCopy> {
  const { parts, under } = await fit(copy, using);
  const root = await unwrapKey(parts, copy.method, under, AES, true, ["encrypt"]);
  return wrapFor(parts.vault, root, added);
}

const KEY_BYTES = 32;

/**
 * For "change my vault key" only: the key itself, to be sealed as content of the
 * new vault. By then it counts as known to others, so it protects nothing new.
 */
export async function takeOutKey(copy: WrappedCopy, using: Unlocker): Promise<string> {
  const { parts, under } = await fit(copy, using);
  const root = await unwrapKey(parts, copy.method, under, AES, true, ["encrypt"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", root));
  const key = toBase64(raw);
  raw.fill(0);
  return key;
}

/** Opens a vault that was in use before `beside`, with what `takeOutKey` gave. */
export async function openOldVault(
  id: string,
  key: string,
  beside: OpenVault,
): Promise<OpenVault> {
  const before = lockCount();
  let raw: Bytes;
  try {
    raw = fromBase64(key);
  } catch {
    throw new VaultError("damaged");
  }
  if (raw.length !== KEY_BYTES || !UUID.test(id)) throw new VaultError("damaged");
  const source = await crypto.subtle.importKey("raw", raw, "HKDF", false, SOURCE);
  raw.fill(0);
  const [keys, proof] = await Promise.all([vaultKeys(id, source), vaultProof(id, source)]);
  if (beside.locked || lockCount() !== before) throw new VaultError("locked");
  return new OpenVault(id, keys, proof, beside.id);
}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** The vault that a record or picture says it was sealed for. */
export async function vaultOf(blob: Uint8Array): Promise<string> {
  const wasm = await core();
  const parts = checked(() => new wasm.RecordParts(blob));
  const { vault } = parts;
  parts.free();
  return vault;
}

/** The salt inside a password copy. */
export async function copySalt(blob: string): Promise<Bytes> {
  const parts = await readCopy(blob);
  if (parts.kind !== KIND_BYTE.password) throw new VaultError("wrong_unlock");
  return parts.salt;
}

/** Opens a copy as a source of keys. The vault key itself stays unreadable. */
async function openCopy(copy: WrappedCopy, using: Unlocker) {
  const { parts, under } = await fit(copy, using);
  const source = await unwrapKey(parts, copy.method, under, "HKDF", false, SOURCE);
  return { vault: parts.vault, source };
}

async function vaultKeys(vault: string, source: CryptoKey): Promise<VaultKeys> {
  const [browser, session] = await Promise.all([
    vaultKey("browser", vault, source, false),
    vaultKey("session", vault, source, false),
  ]);
  return { browser, session };
}

async function vaultKey(
  which: keyof VaultKeys,
  vault: string,
  source: CryptoKey,
  readable: boolean,
): Promise<CryptoKey> {
  const wasm = await core();
  const label = which === "browser" ? wasm.browserKeyLabel() : wasm.sessionKeyLabel();
  return crypto.subtle.deriveKey(
    fromVaultKey(vault, label),
    source,
    which === "browser"
      ? { name: "HMAC", hash: "SHA-256", length: 256 }
      : { name: AES, length: 256 },
    readable,
    which === "browser" ? ["sign"] : ["wrapKey", "unwrapKey"],
  );
}

/** Shows the server that somebody holds the vault key, and opens nothing. */
async function vaultProof(vault: string, source: CryptoKey): Promise<string> {
  const wasm = await core();
  const how = fromVaultKey(vault, wasm.vaultProofLabel());
  return toBase64(new Uint8Array(await crypto.subtle.deriveBits(how, source, 256)));
}

function fromVaultKey(vault: string, label: string): HkdfParams {
  const salt = Uint8Array.from(vault.replaceAll("-", "").match(/../g) ?? [], (pair) =>
    Number.parseInt(pair, 16),
  );
  return { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(label) };
}

async function wrapFor(vault: string, key: CryptoKey, unlocker: Unlocker): Promise<WrappedCopy> {
  requireAccepted(unlocker);
  const method = crypto.randomUUID();
  const salt = unlocker.salt ?? randomBytes(SALT_BYTES);
  const blob = await wrapKey({
    kind: KIND_BYTE[unlocker.kind],
    vault,
    salt,
    method,
    key,
    under: await wrappingKey(unlocker, salt),
  });
  return { method, kind: unlocker.kind, vault, blob };
}

/** Checks that this unlocker is for this copy, and gives the key that opens it. */
async function fit(copy: WrappedCopy, using: Unlocker) {
  const parts = await readCopy(copy.blob);
  // A password hashed with another salt cannot fit: see `oldPasswordUnlocker`.
  const otherSalt = using.salt && toBase64(using.salt) !== toBase64(parts.salt);
  if (parts.kind !== KIND_BYTE[using.kind] || otherSalt) throw new VaultError("wrong_unlock");
  return { parts, under: await wrappingKey(using, parts.salt) };
}

interface CopyParts {
  kind: number;
  vault: string;
  salt: Bytes;
  nonce: Bytes;
  sealed: Bytes;
}

async function readCopy(blob: string): Promise<CopyParts> {
  const wasm = await core();
  let bytes: Bytes;
  try {
    bytes = fromBase64(blob);
  } catch {
    throw new VaultError("damaged");
  }
  const parts = checked(() => new wasm.WrappedParts(bytes));
  const { kind, vault } = parts;
  const [salt, nonce, sealed] = [owned(parts.salt), owned(parts.nonce), owned(parts.sealed)];
  parts.free();
  return { kind, vault, salt, nonce, sealed };
}

async function wrapKey(to: {
  kind: number;
  vault: string;
  salt: Bytes;
  method: string;
  key: CryptoKey;
  under: CryptoKey;
}): Promise<string> {
  const wasm = await core();
  const nonce = randomBytes(NONCE_BYTES);
  const additionalData = owned(
    checked(() => wasm.wrapBinding(to.kind, to.vault, to.salt, to.method)),
  );
  const sealed = await crypto.subtle.wrapKey("raw", to.key, to.under, {
    name: AES,
    iv: nonce,
    additionalData,
  });
  return toBase64(
    checked(() => wasm.joinWrapped(to.kind, to.vault, to.salt, nonce, new Uint8Array(sealed))),
  );
}

async function unwrapKey(
  parts: CopyParts,
  method: string,
  under: CryptoKey,
  as: "AES-GCM" | "HKDF",
  readable: boolean,
  uses: KeyUsage[],
): Promise<CryptoKey> {
  const wasm = await core();
  const additionalData = owned(
    checked(() => wasm.wrapBinding(parts.kind, parts.vault, parts.salt, method)),
  );
  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      parts.sealed,
      under,
      { name: AES, iv: parts.nonce, additionalData },
      as,
      readable,
      uses,
    );
  } catch {
    throw new VaultError("wrong_unlock");
  }
}

/**
 * For `device.ts`: the browser key to keep here, and the session key wrapped
 * under a key that also stays here.
 */
export async function splitForDevice(
  copy: WrappedCopy,
  using: Unlocker,
  device: string,
  under: CryptoKey,
): Promise<{ vault: string; browser: CryptoKey; blob: string }> {
  const { vault, source } = await openCopy(copy, using);
  const session = await vaultKey("session", vault, source, true);
  const salt = new Uint8Array(SALT_BYTES);
  const kind = KIND_BYTE.device;
  const blob = await wrapKey({ kind, vault, salt, method: device, key: session, under });
  return { vault, browser: await vaultKey("browser", vault, source, false), blob };
}

/** What a browser keeps for a vault: `browser` is a vault key, `under` opens the blob. */
export interface DeviceKeys {
  id: string;
  browser: CryptoKey;
  under: CryptoKey;
}

export async function openWithDevice(
  blob: string,
  find: (vault: string) => Promise<DeviceKeys | undefined>,
): Promise<OpenVault | undefined> {
  const before = lockCount();
  const parts = await readCopy(blob);
  if (parts.kind !== KIND_BYTE.device) throw new VaultError("wrong_unlock");
  const device = await find(parts.vault);
  if (!device) return undefined;
  const session = await unwrapKey(parts, device.id, device.under, AES, false, [
    "wrapKey",
    "unwrapKey",
  ]);
  return openedSince(before, parts.vault, { browser: device.browser, session });
}
