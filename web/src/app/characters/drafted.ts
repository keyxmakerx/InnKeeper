import { openBook, openPiece } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { LedgerLine } from "../../protocol/LedgerLine";
import type { LedgerValue } from "../../protocol/LedgerValue";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Stamp } from "../../protocol/Stamp";
import type { Worn } from "../../protocol/Worn";
import type { Data } from "../data";
import { same } from "./story/merge";

/** A character, lorebook, piece of lore, scene or story with the record it is saved in. */
export interface Marked {
  collection: Collection;
  parent: string | null;
  content: Piece | Book | Scene | SavedRoleplay;
}

function open(collection: Collection, saved: unknown): Marked["content"] {
  if (collection === "chat") return openRoleplay(JSON.stringify(saved));
  if (collection === "scene") return saved as Scene;
  return collection === "lorebook" ? openBook(saved) : openPiece(saved);
}

export const stampText = (stamp: Stamp | null): string =>
  [stamp?.time, stamp?.place].filter(Boolean).join(", ");

const lineNames = { doing: "Doing", heading: "Heading to", feeling: "Feeling", clothing: "Clothing" };

export function lineName(line: LedgerLine): string {
  if (typeof line === "string") return lineNames[line];
  return "piece" in line ? line.piece : line.other;
}

export function valueText(value: LedgerValue): string {
  if (typeof value === "string") return value;
  return "by" in value ? String(value.by) : `${value.now} of ${value.most}`;
}

export const wornText = ({ name, state }: Worn): string => (state ? `${name} (${state})` : name);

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
