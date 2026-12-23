/**
 * Which vault each account had when this browser last opened it. A server could
 * hand out an old copy or another vault, and only the browser can notice.
 *
 * Kept under the account's id and also under the email address, because the
 * server chooses the id and could give another one with the other vault.
 */
const NAME = "innkeeper-vaults";

export interface Whose {
  user: string;
  email: string;
}

function all(): Record<string, string> {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(NAME) ?? "{}");
    return typeof found === "object" && found !== null ? { ...found } : {};
  } catch {
    return {}; // Storage is blocked or holds something else.
  }
}

/** So that nobody finds a list of addresses in the browser's storage. */
async function hashed(email: string): Promise<string> {
  const text = new TextEncoder().encode(`innkeeper ${email.trim().toLowerCase()}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** False on a browser that has not seen this account. */
export async function knowsOther({ user, email }: Whose, vault: string): Promise<boolean> {
  const known = all();
  return [known[user], known[await hashed(email)]].some(
    (one) => one !== undefined && one !== vault,
  );
}

export async function rememberVault({ user, email }: Whose, vault: string): Promise<void> {
  const address = await hashed(email);
  try {
    localStorage.setItem(NAME, JSON.stringify({ ...all(), [user]: vault, [address]: vault }));
  } catch {
    // Storage is blocked, so there is nothing to compare with next time either.
  }
}

/** After the account was deleted. */
export async function forgetVault({ user, email }: Whose): Promise<void> {
  keepAsked(asked().filter((one) => one !== user));
  const { [user]: _, [await hashed(email)]: __, ...others } = all();
  try {
    localStorage.setItem(NAME, JSON.stringify(others));
  } catch {
    // Then nothing was remembered.
  }
}

/** The accounts whose address this browser has asked to confirm. */
const ASKED = "innkeeper-asked-to-confirm";

function asked(): unknown[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(ASKED) ?? "[]");
    return Array.isArray(found) ? found : [];
  } catch {
    return []; // Storage is blocked or holds something else.
  }
}

function keepAsked(users: unknown[]): void {
  try {
    if (users.length > 0) localStorage.setItem(ASKED, JSON.stringify(users));
    else localStorage.removeItem(ASKED);
  } catch {
    // Then they are asked once more.
  }
}

export const askedToConfirm = (user: string): boolean => asked().includes(user);
export const noteAsked = (user: string): void => keepAsked([...asked(), user]);
