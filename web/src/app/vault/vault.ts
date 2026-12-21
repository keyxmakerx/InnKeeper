import type { Collection } from "../../protocol/Collection";
import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { checked, core, owned } from "./core";
import { VaultError } from "./error";
import { KIND_BYTE, type UnlockKind, type Unlocker, wrappingKey } from "./unlocker";

const AES = "AES-GCM";
const NONCE_BYTES = 12;
const SALT_BYTES = 16;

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
  /** Pictures use "blob". */
  collection: Collection | "blob";
  id: string;
  parent: string | null;
  /** The version this write creates: the one it replaces, plus one. */
  version: number;
}

/** An unlocked vault. The key inside can be used but not read. */
export class OpenVault {
  readonly id: string;
  readonly #key: CryptoKey;

  constructor(id: string, key: CryptoKey) {
    this.id = id;
    this.#key = key;
  }

  async seal(place: Place, content: Uint8Array): Promise<Bytes> {
    const wasm = await core();
    const padded = owned(checked(() => wasm.padContent(content)));
    // A new key for every write, so no key ever encrypts two contents.
    const key = await crypto.subtle.generateKey({ name: AES, length: 256 }, true, ["encrypt"]);
    const [keyNonce, bodyNonce] = [randomBytes(NONCE_BYTES), randomBytes(NONCE_BYTES)];
    const [sealedKey, sealedBody] = await Promise.all([
      crypto.subtle.wrapKey("raw", key, this.#key, {
        name: AES,
        iv: keyNonce,
        additionalData: await this.#binding(place, false),
      }),
      crypto.subtle.encrypt(
        { name: AES, iv: bodyNonce, additionalData: await this.#binding(place, true) },
        key,
        padded,
      ),
    ]);
    padded.fill(0);
    return owned(
      checked(() =>
        wasm.joinRecord(
          this.id,
          keyNonce,
          new Uint8Array(sealedKey),
          bodyNonce,
          new Uint8Array(sealedBody),
        ),
      ),
    );
  }

  /** Throws `damaged` unless this exact record was sealed for this exact place. */
  async open(place: Place, blob: Uint8Array): Promise<Bytes> {
    const wasm = await core();
    const parts = checked(() => new wasm.RecordParts(blob));
    try {
      if (parts.vault !== this.id) throw new VaultError("other_vault");
      const keyBinding = await this.#binding(place, false);
      const bodyBinding = await this.#binding(place, true);
      let padded: Bytes;
      try {
        const key = await crypto.subtle.unwrapKey(
          "raw",
          owned(parts.sealedKey),
          this.#key,
          { name: AES, iv: owned(parts.keyNonce), additionalData: keyBinding },
          AES,
          false,
          ["decrypt"],
        );
        padded = new Uint8Array(
          await crypto.subtle.decrypt(
            { name: AES, iv: owned(parts.bodyNonce), additionalData: bodyBinding },
            key,
            owned(parts.sealedBody),
          ),
        );
      } catch {
        throw new VaultError("damaged");
      }
      return owned(checked(() => wasm.unpadContent(padded)));
    } finally {
      parts.free();
    }
  }

  async #binding(place: Place, body: boolean): Promise<Bytes> {
    const { collection, id, parent, version } = place;
    // The core takes 32 bits and would silently drop the rest.
    if (!Number.isInteger(version) || version < 1 || version > 0xffff_ffff) {
      throw new RangeError("A record version is a whole number from 1");
    }
    const wasm = await core();
    return owned(
      checked(() => wasm.recordBinding(body, this.id, collection, id, parent, version)),
    );
  }
}

/** Makes a new vault key and one copy of it for each way to unlock. */
export async function createVault(
  unlockers: readonly Unlocker[],
): Promise<{ vault: OpenVault; copies: WrappedCopy[] }> {
  if (unlockers.length === 0) throw new Error("A vault needs a way to unlock it");
  const id = crypto.randomUUID();
  const key = await crypto.subtle.generateKey({ name: AES, length: 256 }, true, [
    "wrapKey",
    "unwrapKey",
  ]);
  const copies = await Promise.all(unlockers.map((one) => wrapFor(id, key, one)));
  return { vault: new OpenVault(id, await unreadable(key)), copies };
}

/** Opens the vault. Throws `wrong_unlock` if this is not the right unlocker. */
export async function openVault(copy: WrappedCopy, using: Unlocker): Promise<OpenVault> {
  const { vault, key } = await unwrapWith(copy, using, false);
  return new OpenVault(vault, key);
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
  const { vault, key } = await unwrapWith(copy, using, true);
  return wrapFor(vault, key, added);
}

/** The salt inside a password copy. */
export async function copySalt(blob: string): Promise<Bytes> {
  const parts = await readCopy(blob);
  if (parts.kind !== KIND_BYTE.password) throw new VaultError("wrong_unlock");
  return parts.salt;
}

async function wrapFor(vault: string, key: CryptoKey, unlocker: Unlocker): Promise<WrappedCopy> {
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

async function unwrapWith(copy: WrappedCopy, using: Unlocker, readable: boolean) {
  const parts = await readCopy(copy.blob);
  // A password hashed with another salt cannot fit: see `oldPasswordUnlocker`.
  const otherSalt = using.salt && toBase64(using.salt) !== toBase64(parts.salt);
  if (parts.kind !== KIND_BYTE[using.kind] || otherSalt) throw new VaultError("wrong_unlock");
  const under = await wrappingKey(using, parts.salt);
  return { vault: parts.vault, key: await unwrapKey(parts, copy.method, under, readable) };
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
  readable: boolean,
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
      AES,
      readable,
      ["wrapKey", "unwrapKey"],
    );
  } catch {
    throw new VaultError("wrong_unlock");
  }
}

/** A copy of the key that the page can use but not read back. */
async function unreadable(key: CryptoKey): Promise<CryptoKey> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  const closed = await crypto.subtle.importKey("raw", raw, AES, false, ["wrapKey", "unwrapKey"]);
  raw.fill(0);
  return closed;
}

/** For `device.ts`: wraps under a key kept in this browser. */
export async function wrapForDevice(
  copy: WrappedCopy,
  using: Unlocker,
  device: string,
  under: CryptoKey,
): Promise<{ vault: string; blob: string }> {
  const { vault, key } = await unwrapWith(copy, using, true);
  const salt = new Uint8Array(SALT_BYTES);
  const blob = await wrapKey({ kind: KIND_BYTE.device, vault, salt, method: device, key, under });
  return { vault, blob };
}

export async function openWithDevice(
  blob: string,
  find: (vault: string) => Promise<{ id: string; key: CryptoKey } | undefined>,
): Promise<OpenVault | undefined> {
  const parts = await readCopy(blob);
  if (parts.kind !== KIND_BYTE.device) throw new VaultError("wrong_unlock");
  const device = await find(parts.vault);
  if (!device) return undefined;
  return new OpenVault(parts.vault, await unwrapKey(parts, device.id, device.key, false));
}
