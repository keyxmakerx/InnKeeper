import { type Bytes, randomBytes } from "./bytes";
import { checked, core, owned } from "./core";
import { VaultError } from "./error";

export type UnlockKind = "password" | "passkey" | "recovery";

export const KIND_BYTE = { password: 1, passkey: 2, recovery: 3, device: 4 } as const;

/**
 * One way to open the vault, ready to use. The secret behind it sits in a key
 * that the page can use but not read back.
 */
export interface Unlocker {
  readonly kind: UnlockKind;
  /** Gone after `dropUnlocker`. */
  secret: CryptoKey | undefined;
  /** Only a password has one: its slow hash is tied to this salt. */
  readonly salt?: Bytes;
}

export async function unlocker(
  kind: UnlockKind,
  secret: Bytes,
  salt?: Bytes,
): Promise<Unlocker> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, [
    "deriveKey",
    "deriveBits",
  ]);
  return { kind, secret: key, salt };
}

/**
 * Call this as soon as the vault is open and any copies are made. An unlocker
 * can produce the key that opens a copy of the vault key, so one left lying
 * around gives script in the page everything, later records included.
 */
export function dropUnlocker(unlocker: Unlocker): void {
  unlocker.secret = undefined;
}

/** The key that encrypts one copy of the vault key. */
export async function wrappingKey(from: Unlocker, salt: Bytes): Promise<CryptoKey> {
  const label = checkedLabel(await core(), from.kind);
  if (!from.secret) throw new VaultError("locked");
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(label) },
    from.secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}

function checkedLabel(wasm: Awaited<ReturnType<typeof core>>, kind: UnlockKind): string {
  const label = checked(() => wasm.unlockLabel(KIND_BYTE[kind]));
  if (label === undefined) throw new VaultError("unsupported");
  return label;
}

const RECOVERY_BYTES = 16;

/** Makes a recovery code. Show it once: nothing can show it again. */
export async function newRecoveryCode(): Promise<{ code: string; unlocker: Unlocker }> {
  const secret = randomBytes(RECOVERY_BYTES);
  const code = (await core()).recoveryCode(secret);
  return { code, unlocker: await unlocker("recovery", secret) };
}

/** Reads a typed recovery code. Throws `recovery_code` if it has a typing mistake. */
export async function recoveryUnlocker(code: string): Promise<Unlocker> {
  const wasm = await core();
  return unlocker("recovery", owned(checked(() => wasm.recoverySecret(code))));
}
