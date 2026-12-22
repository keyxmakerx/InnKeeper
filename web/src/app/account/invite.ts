/**
 * The invite from /join#…, which browsers never send to a server. It leaves the
 * address at once, so that the history does not keep it. This tab remembers it,
 * because fetching a password manager on a phone can reload the page.
 */
const NAME = "innkeeper-invite";
const CODE_SHOWN = "innkeeper-code-shown";

/** Undefined away from /join. Empty if there is none, which no server accepts. */
export function takeInvite(): string | undefined {
  if (location.pathname !== "/join") return undefined;
  const invite = location.hash.slice(1);
  if (!invite) return remembered(NAME) ?? "";
  if (invite !== remembered(NAME)) forgetInvite();
  remember(NAME, invite);
  history.replaceState(null, "", "/join");
  return invite;
}

export function forgetInvite(): void {
  try {
    sessionStorage.removeItem(NAME);
    sessionStorage.removeItem(CODE_SHOWN);
  } catch {
    // Storage is blocked, so nothing was remembered.
  }
}

/**
 * Whether this invite already led to a recovery code before a reload. The code
 * itself is never stored, so the next one is different.
 */
export const codeWasShown = (): boolean => remembered(CODE_SHOWN) !== null;
export const noteCodeShown = (): void => remember(CODE_SHOWN, "yes");

function remembered(name: string): string | null {
  try {
    return sessionStorage.getItem(name);
  } catch {
    return null;
  }
}

function remember(name: string, value: string): void {
  try {
    sessionStorage.setItem(name, value);
  } catch {
    // Storage is blocked. A reload then needs the link again.
  }
}
