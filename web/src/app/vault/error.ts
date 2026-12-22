export type VaultErrorCode =
  /** The password, passkey or code does not open this copy, or the copy was altered. */
  | "wrong_unlock"
  /** Altered, moved, relabelled or cut short. */
  | "damaged"
  /** Belongs to another vault, such as the one before a "start fresh". */
  | "other_vault"
  /** Written by a newer version of InnKeeper. */
  | "unsupported"
  /** A recovery code with a missing or mistyped character. */
  | "recovery_code"
  /** Too short or too easy to guess: ask `passwordStrength` why. */
  | "weak_password"
  /** The vault was locked, here or in another tab. */
  | "locked"
  | "too_large"
  /** An older list of players than this browser has seen. */
  | "old_list"
  /** Names a newer list of players: fetch that first. */
  | "newer_list"
  /** Two lists of players with one number. Somebody tampered with the story. */
  | "two_lists"
  /** The password worker could not start or stopped early. */
  | "worker";

const CODES: readonly string[] = [
  "damaged",
  "unsupported",
  "recovery_code",
  "too_large",
] satisfies VaultErrorCode[];

/** Holds a fixed code and never any part of a secret or of someone's text. */
export class VaultError extends Error {
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode) {
    super(code);
    this.name = "VaultError";
    this.code = code;
  }

  /** The Rust core throws its error codes as strings. */
  static from(thrown: unknown): VaultError {
    if (thrown instanceof VaultError) return thrown;
    if (typeof thrown === "string" && CODES.includes(thrown)) {
      return new VaultError(thrown as VaultErrorCode);
    }
    throw thrown;
  }
}
