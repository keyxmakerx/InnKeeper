import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { core } from "./core";
import { VaultError } from "./error";
import { hashPassword } from "./passwordHash";
import { type Unlocker, unlocker } from "./unlocker";
import { copySalt } from "./vault";

export const SHORTEST_PASSWORD = 14;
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

/** For signing up and for changing a password. */
export async function newPassword(password: string): Promise<PasswordKeys> {
  // Counts whole characters, so an emoji is one and not two.
  if ([...password.normalize("NFKC")].length < SHORTEST_PASSWORD) {
    throw new VaultError("password_too_short");
  }
  return derive(password, randomBytes(SALT_BYTES), (await core()).passwordKdf());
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
 * For opening a copy made with an earlier password, such as after an emailed
 * reset. Its salt is inside the copy.
 */
export async function oldPasswordUnlocker(password: string, copy: string): Promise<Unlocker> {
  const salt = await copySalt(copy);
  return (await derive(password, salt, (await core()).passwordKdf())).unlocker;
}

async function derive(password: string, salt: Bytes, kdf: number): Promise<PasswordKeys> {
  const wasm = await core();
  const root = await hashPassword({ password: password.normalize("NFKC"), salt, kdf });
  const opener = await unlocker("password", root, salt);
  root.fill(0);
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
