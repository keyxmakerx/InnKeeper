import type { Piece } from "../../protocol/Piece";
import { ApiError } from "../data";
import { VaultError } from "../vault";
import { NoKeys, NotAllTaken } from "./book";
import type { Trouble } from "./player";

const ADULT = 18;

/** Of the name that somebody goes by in one story. */
export const LONGEST_NAME = 60;
/** Of the text on what happened before somebody came. */
export const LONGEST_SO_FAR = 4000;

/** For a story with sexual content. Somebody without a stated age is not old enough. */
export const isOldEnough = ({ age }: Pick<Piece, "age">): boolean => age !== null && age >= ADULT;

/** What stands in the story where something cannot be shown. It blames nobody. */
export const MISSING: Record<Trouble["what"], string> = {
  gap: "Something is missing here.",
  unreadable: "A message could not be read.",
  gone: "A message is gone, and nobody has said yet that it was taken away.",
  odd: "This message does not fit what you have. Something before it may be missing.",
  alone: "Something that the host wrote for you alone is missing.",
};

/** Why something about a shared story did not work, in a sentence for the person. */
export function why(error: unknown): string {
  if (error instanceof VaultError) return "What the server sent does not fit this story, so nothing was done.";
  if (error instanceof NoKeys) return "Other people are in this story, and the record with its keys does not open here. Reload the page, or try another device.";
  if (error instanceof NotAllTaken) return "Not everything that the others wrote could be taken in, so the story is still open here. Open it to play, and it tries again.";
  return (error instanceof ApiError && calls[error.code]) || "That did not work. Try again in a moment.";
}

const calls: Partial<Record<ApiError["code"], string>> = {
  offline: "There is no connection to the server.",
  closed: "InnKeeper was locked in the meantime.",
  too_large: "There is no more room in this story. Six people can play one.",
  storage_full: "The space for this story on the server is full.",
  rate_limited: "That was a lot in a short time. Try again in a while.",
  forbidden: "That cannot be done in this story.",
  conflict: "Something changed in the meantime. Look again, and then try once more.",
  not_found: "It is no longer there.",
  story_closed: "The story takes nothing new at the moment.",
  vault_unproven: "Your lock was changed since you joined, so this can no longer be done from here.",
};

/** What joining means, for whoever invites and whoever is invited. */
export const ADMIN =
  "Whoever runs this server sees that this story is shared, who is in it, how big it is and when. They can’t open it. If somebody in it reports a message to them, they can read that message.";

/** After the host has asked for another AI service away from the story itself. */
export const ASKED = "The others are asked while you have the story open.";

/** "Ana, Tom and Una". */
export const listed = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export const wroteWhat = (name: string): string => `A message from ${name} could not be read.`;
