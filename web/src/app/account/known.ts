/**
 * Which vault each account had when this browser last opened it. A server could
 * hand out an old copy or another vault, and only the browser can notice.
 */
const NAME = "innkeeper-vaults";

function all(): Record<string, string> {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(NAME) ?? "{}");
    return typeof found === "object" && found !== null ? { ...found } : {};
  } catch {
    return {}; // Storage is blocked or holds something else.
  }
}

/** Undefined on a browser that has not seen this account. */
export const knownVault = (user: string): string | undefined => all()[user];

export function rememberVault(user: string, vault: string): void {
  try {
    localStorage.setItem(NAME, JSON.stringify({ ...all(), [user]: vault }));
  } catch {
    // Storage is blocked, so there is nothing to compare with next time either.
  }
}
