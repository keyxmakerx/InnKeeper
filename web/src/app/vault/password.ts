import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { core } from "./core";
import { VaultError } from "./error";
import { hashPassword } from "./passwordHash";
import { acceptPassword, passwordStrength } from "./strength";
import { type Unlocker, unlocker } from "./unlocker";
import { copySalt } from "./vault";

const SALT_BYTES = 16;

/** What the server keeps for a password, and hands back when signing in starts. */
export interface PasswordSetup {
  /** Base64. */
  salt: string;
  /** Which hash settings were used. */
  kdf: number;
}

export interface PasswordKeys extends PasswordSetup {
  /** Base64. Send this to sign in. It cannot open the vault. */
  signIn: string;
  /** Opens the vault. Stays in the browser. */
  unlocker: Unlocker;
}

/**
 * For signing up and for changing a password. Throws `weak_password` if
 * `passwordStrength` says no; pass the same `personal` words to both.
 */
export async function newPassword(
  password: string,
  personal: readonly string[] = [],
): Promise<PasswordKeys> {
  const { strong } = await passwordStrength(password, personal);
  if (!strong) throw new VaultError("weak_password");
  const keys = await derive(password, randomBytes(SALT_BYTES), (await core()).passwordKdf());
  acceptPassword(keys.unlocker);
  return keys;
}

/** For signing in. */
export async function enterPassword(
  password: string,
  setup: PasswordSetup,
): Promise<PasswordKeys> {
  let salt: Bytes;
  try {
    salt = fromBase64(setup.salt);
  } catch {
    throw new VaultError("damaged");
  }
  return derive(password, salt, setup.kdf);
}

/**
 * After an emailed reset, the password signs in but opens nothing yet. This lets
 * the keys that `enterPassword` made from it get a copy, under the same rule as
 * for a new password. False if it is too weak.
 */
export async function acceptEntered(
  { unlocker }: PasswordKeys,
  password: string,
  personal: readonly string[] = [],
): Promise<boolean> {
  const { strong } = await passwordStrength(password, personal);
  if (strong) acceptPassword(unlocker);
  return strong;
}

/**
 * For opening a copy made with an earlier password, such as after an emailed
 * reset. Its salt is inside the copy.
 */
export async function oldPasswordUnlocker(password: string, copy: string): Promise<Unlocker> {
  const salt = await copySalt(copy);
  return (await derive(password, salt, (await core()).passwordKdf())).unlocker;
}

async function derive(password: string, salt: Bytes, kdf: number): Promise<PasswordKeys> {
  const wasm = await core();
  // The core reads this as one byte, so 257 would reach it as 1.
  if (kdf !== wasm.passwordKdf()) throw new VaultError("unsupported");
  const root = await hashPassword({ password: password.normalize("NFKC"), salt, kdf });
  const opener = await unlocker("password", root, salt);
  root.fill(0);
  if (!opener.secret) throw new VaultError("locked");
  const info = new TextEncoder().encode(wasm.authLabel());
  const signIn = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    opener.secret,
    256,
  );
  return {
    salt: toBase64(salt),
    kdf,
    signIn: toBase64(new Uint8Array(signIn)),
    unlocker: opener,
  };
}
