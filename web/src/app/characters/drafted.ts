import { openBook, openPiece } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Stamp } from "../../protocol/Stamp";
import type { Data } from "../data";
import { same } from "./story/merge";

/** A character, lorebook, piece of lore or story with the record it is saved in. */
export interface Marked {
  collection: Collection;
  parent: string | null;
  content: Piece | Book | SavedRoleplay;
}

function open(collection: Collection, saved: unknown): Marked["content"] {
  if (collection === "chat") return openRoleplay(JSON.stringify(saved));
  return collection === "lorebook" ? openBook(saved) : openPiece(saved);
}

export const stampText = (stamp: Stamp | null): string =>
  [stamp?.time, stamp?.place].filter(Boolean).join(", ");

/** Those that the assistant drafted after reading private things. */
export const marked = (all: readonly Marked[]) =>
  all.filter(({ content }) => content.drafted_from_private);

/**
 * Takes the mark off, because the user has read all of `shown` and says that
 * nothing private is in it. False if it says something else by now.
 */
export async function takeMarkOff(data: Data, shown: Marked): Promise<boolean> {
  const { collection, parent, content } = shown;
  const item = await data.get(content.id);
  if (item?.state !== "open") return false;
  const now = open(collection, item.content);
  if (!same(now, open(collection, content))) return false;
  await data.save({
    id: content.id,
    collection,
    parent,
    content: { ...now, drafted_from_private: false },
  });
  return true;
}
