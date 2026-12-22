import { NO_PASSKEYS_HERE } from "../words";
import type { Who } from "./proof.svelte";

/** For a form that starts with `WhoFields`. */
export const proofWords = (who: Who, codes: boolean) => ({
  forbidden:
    who.by === "passkey"
      ? "This passkey belongs to another account."
      : codes
        ? "That password or that code isn't right. Try again."
        : "That password isn't right. Try again.",
  wrong_unlock:
    who.by === "passkey"
      ? "This passkey can't open your stories, so it can't do this. Use another way."
      : "Your password doesn't open your stories, so it can't do this.",
  not_found: NO_PASSKEYS_HERE,
});

/** How much a copy in a file holds. */
export function amount(records: number, pictures: number): string {
  const count = (n: number, one: string, more: string) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
  const entries = count(records, "entry", "entries");
  if (records === 0 && pictures > 0) return count(pictures, "picture", "pictures");
  return pictures === 0 ? entries : `${entries} and ${count(pictures, "picture", "pictures")}`;
}
