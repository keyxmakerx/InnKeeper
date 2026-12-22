import { openBook, openPiece } from "../../engine";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { Piece } from "../../protocol/Piece";
import type { Data } from "../data";
import { same } from "./story/merge";

/** A character, lorebook or piece of lore with the record it is saved in. */
export interface Marked {
  collection: Collection;
  parent: string | null;
  content: Piece | Book;
}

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
  const open = (saved: unknown) => (collection === "lorebook" ? openBook(saved) : openPiece(saved));
  const now = open(item.content);
  if (!same(now, open(content))) return false;
  await data.save({
    id: content.id,
    collection,
    parent,
    content: { ...now, drafted_from_private: false },
  });
  return true;
}
