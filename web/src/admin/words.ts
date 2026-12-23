import type { Allowances } from "../protocol/Allowances";
import type { AdminNoticeKind } from "../protocol/AdminNoticeKind";
import type { LibraryLevel } from "../protocol/LibraryLevel";
import type { ReportReason } from "../protocol/ReportReason";
import { ApiFailure, type FailureCode } from "./api";
import { NoPasskey } from "./passkey";

const FAILURES: Partial<Record<FailureCode, string>> = {
  offline: "The server did not answer. Check your connection and try again.",
  unauthorized: "You were signed out. Sign in again.",
  terms_needed: "The terms have changed. Reload this page to read them.",
  not_found: "That is no longer there. Someone may have changed it a moment ago.",
};

/** What went wrong, in words. `own` replaces some of them for one form. */
export function words(error: unknown, own: Partial<Record<FailureCode, string>> = {}): string {
  if (error instanceof ApiFailure) {
    if (error.code === "rate_limited" && !own.rate_limited) {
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

export const NOTICES: Record<AdminNoticeKind, string> = {
  setup_link_made: "Someone with access to the machine made a link for adding an admin.",
  admin_added: "Another admin account was made.",
  admin_removed: "An admin account was removed.",
  reported_share_opened: "Another admin opened a private share that someone reported.",
  reported_messages_opened:
    "Another admin opened messages from a shared story that someone reported.",
  report_closed: "Another admin closed a report.",
  item_corrected: "Another admin changed the level or themes of something in the library.",
  highest_level_changed: "Another admin changed what the library accepts.",
  item_taken_down: "Another admin took something out of the library.",
  user_stopped: "Another admin stopped someone from sharing or publishing.",
  user_allowed_again: "Another admin allowed someone to share or publish again.",
  reset_link_made: "Another admin made someone a link for a new password. If you know nothing about it, ask them.",
  backup_downloaded: "Another admin downloaded a backup.",
  backup_deleted: "Another admin deleted a backup.",
  nightly_backups_off: "Another admin switched the nightly backups off.",
  restore_code_changed:
    "Another admin made a new restore code. Backups from now on open only with that one.",
  passkey_added:
    "A passkey was added to your account. If that was not you, remove it under Admins and change your password now.",
  wrong_codes:
    "Someone has your password and gave wrong codes at least five times. If that was not you, change your password now.",
};

export const LEVELS: Record<LibraryLevel, string> = { sfw: "SFW", nsfw: "NSFW", edge: "Edge" };

export const REASONS: Record<ReportReason, string> = {
  minors: "Sexual content with someone under 18",
  wrong_level: "Wrong level, or a missing theme",
  private_person: "Shows a real person",
  copied: "Somebody else's work",
  illegal: "Against the law",
  other: "Something else",
};

/** What people can have a daily limit for. */
export type Shared = keyof Allowances;

/** What an allowance says. None is no limit. */
export function inADay(daily: number | null, of: Shared): string {
  if (daily === null) return "no limit";
  const thing = daily === 1 ? of.slice(0, -1) : of;
  return `${daily.toLocaleString("en")} ${thing} a day`;
}

export const moment = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function size(bytes: number): string {
  const units = ["KB", "MB", "GB", "TB"];
  let value = Math.max(bytes, 1) / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = value < 10 ? 1 : 0;
  return `${Math.max(value, 0.1).toFixed(digits)} ${units[unit]}`;
}

export function day(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
