import type { AdminNoticeKind } from "../protocol/AdminNoticeKind";
import { ApiFailure, type FailureCode } from "./api";
import { NoPasskey } from "./passkey";

const FAILURES: Partial<Record<FailureCode, string>> = {
  offline: "The server did not answer. Check your connection and try again.",
  unauthorized: "You were signed out. Sign in again.",
  not_found: "That is no longer there. Someone may have changed it a moment ago.",
};

/** What went wrong, in words. `own` replaces some of them for one form. */
export function words(error: unknown, own: Partial<Record<FailureCode, string>> = {}): string {
  if (error instanceof ApiFailure) {
    if (error.code === "rate_limited") {
      const wait = error.wait ?? 60;
      const time = wait < 90 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`;
      return `Too many tries. Wait ${time} and try again.`;
    }
    const said = own[error.code] ?? FAILURES[error.code];
    if (said) return said;
  }
  if (error instanceof NoPasskey) {
    return error.known
      ? "This device already has a passkey for you."
      : "No passkey was used. Try again, or use your password and a code.";
  }
  return "Something went wrong. Try again in a moment.";
}

/** Always the same line. While the server makes a stranger wait, it calls a
    right code wrong, and this must not give that away. */
export const NO_MATCH =
  "That did not match. Each code works only once, so wait for a new one. If it keeps failing, use a browser you have signed in with before, or wait ten minutes.";

export const WRONG_PASSKEY =
  "This passkey does not open these pages. Use your password and a code.";

export const ADMIN_CODE = "docker compose exec innkeeper innkeeper admin-code";

export const NOTICES: Record<AdminNoticeKind, string> = {
  setup_link_made: "Someone with access to the machine made a link for adding an admin.",
  admin_added: "Another admin account was made.",
  admin_removed: "An admin account was removed.",
  passkey_added:
    "A passkey was added to your account. If that was not you, remove it under Admins and change your password now.",
  wrong_codes:
    "Someone has your password and gave wrong codes at least five times. If that was not you, change your password now.",
};

/** What an allowance says. None is no limit. */
export const inADay = (daily: number | null): string =>
  daily === null ? "no limit" : `${daily.toLocaleString("en")} tokens a day`;

export function day(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
