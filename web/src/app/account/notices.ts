import type { NoticeKind } from "../../protocol/NoticeKind";

const RUNS = "tell whoever runs this server";
/** What each notice says to the person. */
export const said: Record<NoticeKind, string> = {
  password_reset: `Your password was reset with a link from your mailbox. If that was not you, somebody can read your mail: change your password, and ${RUNS}.`,
  email_changed: `Your account uses another email address now. If you did not do that, change your password, and ${RUNS}.`,
  started_fresh:
    "Your account was started fresh. Stories from before are still there, but locked. If that was not you, change your password.",
  lock_changed: `The lock on your stories was changed, and other devices were signed out. If that was not you, ${RUNS}.`,
  authenticator_removed_by_admin:
    "Whoever runs this server turned off the codes from your phone. If you did not ask for that, ask them why, and turn codes on again.",
  wrong_codes:
    "Somebody got your password right, or had a link to reset it, and then typed wrong codes. If that was not you, change your password.",
  switched_off_by_admin: "Whoever runs this server had switched your account off for a while.",
};
