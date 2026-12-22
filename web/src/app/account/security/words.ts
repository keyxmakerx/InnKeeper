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
