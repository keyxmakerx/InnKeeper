import { forget, forgetToken, remember, remembered, takeToken, tokenBefore } from "./token";

/** The page that an invite's link opens. */
const PATH = "/join";
const CODE_SHOWN = "innkeeper-code-shown";

/** Undefined away from /join. Empty if there is none, which no server accepts. */
export function takeInvite(): string | undefined {
  const before = tokenBefore(PATH);
  const invite = takeToken(PATH);
  if (invite && invite !== before) forget(CODE_SHOWN);
  return invite;
}

export function forgetInvite(): void {
  forgetToken(PATH);
  forget(CODE_SHOWN);
}

/**
 * Whether this invite already led to a recovery code before a reload. The code
 * itself is never stored, so the next one is different.
 */
export const codeWasShown = (): boolean => remembered(CODE_SHOWN) !== null;
export const noteCodeShown = (): void => remember(CODE_SHOWN, "yes");
