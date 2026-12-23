import type { Notice } from "../../protocol/Notice";
import type { NoticeKind } from "../../protocol/NoticeKind";
import { day } from "./security/when";

const RUNS = "tell whoever runs this server";
const NOT_YOU = `If that was not you, remove passkeys that you do not know, choose a new password, and ${RUNS}.`;
const SAID: Record<NoticeKind, string> = {
  password_reset: `Your password was reset with a link from your mailbox. If that was not you, somebody can read your mail: change your password, and ${RUNS}.`,
  password_reset_by_admin:
    "Your password was reset with a link that whoever runs this server made. If that was not you, change your password, and ask them who got the link.",
  reset_link_by_admin:
    "Whoever runs this server made a link for a new password for you. If you did not ask for it, ask them why. You can switch such links off in the security settings.",
  email_changed: `Your account uses another email address now. If you did not do that, change your password, and ${RUNS}.`,
  started_fresh:
    "Your account was started fresh. Stories from before are still there, but locked. If that was not you, change your password.",
  lock_changed: `The lock on your stories was changed, and other devices were signed out. If that was not you, ${RUNS}.`,
  authenticator_removed_by_admin:
    "Whoever runs this server turned off the codes from your phone. If you did not ask for that, ask them why, and turn codes on again.",
  wrong_codes:
    "Somebody got your password right, or had a link to reset it, and then typed wrong codes. If that was not you, change your password.",
  switched_off_by_admin: "Whoever runs this server had switched your account off for a while.",
  passkey_added: `A passkey was added, and it can sign in. ${NOT_YOU}`,
  passkey_removed: `A passkey was removed. ${NOT_YOU}`,
  password_changed: `Your password was changed. ${NOT_YOU}`,
  password_removed: `Your password was removed, so only passkeys sign in now. ${NOT_YOU}`,
  codes_off: `Signing in with your password no longer takes a code. ${NOT_YOU}`,
  codes_moved: `The codes for signing in come from another app now. ${NOT_YOU}`,
  resets_allowed: `A link can set a new password for you again. ${NOT_YOU}`,
};

/** What a notice says to the person. */
export function said({ kind, safe_until: until, browser }: Notice): string {
  const what = browser ? `From ${browser}: ${SAID[kind]}` : SAID[kind];
  if (until === null || until * 1000 < Date.now()) return what;
  return `${what} Until ${day(until)}, nobody who signs in can delete the stories from before without your old password, a passkey or your recovery code.`;
}
