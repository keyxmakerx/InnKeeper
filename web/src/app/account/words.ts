import { VaultError, type VaultErrorCode } from "../vault";
import { ApiError, NotReady } from "../data";
import { ApiFailure, type FailureCode } from "./api";

const SERVER: Partial<Record<FailureCode, string>> = {
  offline: "The server did not answer. Check your connection and try again.",
  unauthorized: "That email and password don't match. Check both and try again.",
  forbidden: "This account is switched off. Ask whoever runs this server.",
  confirm_needed: "That took too long. Show again that it is you.",
  terms_needed: "The terms have changed. Reload this page to read them.",
  vault_unproven: "Lock your stories, open them again and try once more.",
  bad_request: "The server did not accept that. Check the email address.",
};

const VAULT: Partial<Record<VaultErrorCode, string>> = {
  weak_password: "This password is too easy to guess.",
  recovery_code: "This code has a typing mistake or a piece is missing.",
  wrong_unlock: "This code does not open your stories.",
  locked: "Your stories were locked in the meantime. Try again.",
  unsupported: "This page is out of date. Reload it and try again.",
  worker: "Your browser stopped halfway. Close some tabs and try again.",
};

const READY: Record<NotReady["reason"], string> = {
  conflicts: "Something was changed in two places. Choose what stays first, and then come back.",
  newer: "This page is out of date. Reload it and try again.",
  services: "Your AI services have changed since you looked at them. Look at them again.",
  busy: "Something is still being saved. Wait a moment and try again.",
};

/** What the browser says when a passkey was not used. */
const BROWSER: Record<string, string> = {
  NotAllowedError: "No passkey was used. Try again, or use another way.",
  AbortError: "No passkey was used. Try again, or use another way.",
  InvalidStateError: "This device already has a passkey for your account.",
};

/** What went wrong, in words. `own` replaces some of them for one screen. */
export function words(
  error: unknown,
  own: Partial<Record<FailureCode | VaultErrorCode, string>> = {},
): string {
  if (error instanceof ApiFailure) {
    if (error.code === "rate_limited") {
      const wait = error.wait ?? 60;
      const time = wait < 90 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`;
      return `Too many tries. Wait ${time} and try again.`;
    }
    const said = own[error.code] ?? SERVER[error.code];
    if (said) return said;
  }
  if (error instanceof VaultError) {
    const said = own[error.code] ?? VAULT[error.code];
    if (said) return said;
  }
  if (error instanceof NotReady) return READY[error.reason];
  if (error instanceof ApiError) {
    if (error.code === "offline") return SERVER.offline!;
    if (error.code === "storage_full") {
      return "There is no room left for this. Delete something you no longer need and try again.";
    }
  }
  if (error instanceof DOMException) {
    const said = BROWSER[error.name];
    if (said) return said;
  }
  return "Something went wrong. Try again in a moment.";
}

export const NO_PASSKEYS_HERE =
  "Passkeys don't work at this address. They need a name such as inn.example, not a number.";

export const STAY_LABEL = "Keep me signed in on this device";
export const STAY_HINT =
  "For a device only you use. It locks after 30 days without a visit, otherwise after 12 hours.";
