/**
 * Links to the app carry their secret after the #, which browsers never send to
 * a server. It leaves the address at once, so that the history does not keep it.
 * This tab remembers it, because fetching a password manager on a phone can
 * reload the page.
 */

/** Undefined away from `path`. Empty if there is none, which no server accepts. */
export function takeToken(path: string): string | undefined {
  if (location.pathname !== path) return undefined;
  const token = location.hash.slice(1);
  if (!token) return tokenBefore(path) ?? "";
  remember(nameFor(path), token);
  history.replaceState(null, "", path);
  return token;
}

export const tokenBefore = (path: string): string | null => remembered(nameFor(path));
export const forgetToken = (path: string): void => forget(nameFor(path));

/** Such as "innkeeper-join". */
const nameFor = (path: string) => `innkeeper-${path.slice(1)}`;

export function remembered(name: string): string | null {
  try {
    return sessionStorage.getItem(name);
  } catch {
    return null;
  }
}

export function remember(name: string, value: string): void {
  try {
    sessionStorage.setItem(name, value);
  } catch {
    // Storage is blocked. A reload then needs the link again.
  }
}

export function forget(name: string): void {
  try {
    sessionStorage.removeItem(name);
  } catch {
    // Storage is blocked, so nothing was remembered.
  }
}
