import { EngineError } from "../../engine";
import { SavedError } from "../../engine/saved";
import { ApiError } from "../data";
import { VaultError } from "../vault";
import { Incomplete } from "./gather";

/** Why a share could not be made or opened, in a sentence for the person. */
export function why(error: unknown): string {
  if (error instanceof Incomplete) {
    return "Something that belongs to it does not open on this device, so the copy would not be whole. If InnKeeper was just updated, loading this page again may help.";
  }
  if (error instanceof EngineError || error instanceof SavedError) {
    return problems[error.message] ?? "Something in it cannot be shared as it is.";
  }
  if (error instanceof VaultError) return "The copy is damaged and cannot be opened.";
  if (error instanceof ApiError) return calls[error.code] ?? "That did not work. Try again in a moment.";
  return "That did not work. Try again in a moment.";
}

const problems: Record<string, string> = {
  underage: "Somebody in it is under 18. That cannot be shared with sexual content.",
  age_needed: "Everyone in it needs a stated age of 18 or over, because it holds sexual content.",
  no_name: "Something in it has no name yet.",
  too_long: "One of the texts in it is too long.",
  too_many: "There is too much of something in it.",
  too_big: "All of it together is too big. Leave out the messages or a lorebook.",
  kind_missing: "Something in it is of a kind that you deleted. Open it in its story and pick another kind.",
  bad_input: "It was made with another version of InnKeeper, or it is damaged.",
};

const calls: Partial<Record<ApiError["code"], string>> = {
  offline: "There is no connection to the server.",
  terms_needed: "The terms have changed. Reload this page to read them.",
  vault_unproven: "Lock your stories and open them again.",
  closed: "InnKeeper was locked in the meantime.",
  too_large: "All of it together is too big. Leave out the messages or a lorebook.",
  storage_full: "Your space on this server is full.",
  rate_limited: "You have made many links in a short time. Try again later.",
  forbidden: "Whoever runs this server has stopped you from sharing.",
  conflict: "This copy was shared before. Try again to make a new link.",
  not_found: "This link does not work. It was opened before, it ran out, or it was stopped.",
};
