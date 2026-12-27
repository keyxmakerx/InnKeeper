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
import { inStory } from "../chat/change";
import type { Data } from "../data";
import { same } from "./story/merge";

/** A character, lorebook, piece of lore, scene or story with the record it is saved in. */
export interface Marked {
  collection: Collection;
  parent: string | null;
  content: Piece | Book | Scene | SavedRoleplay;
  /** The story that this is a piece of, if it is shown as it is there. */
  story?: string;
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

/** Those that the assistant drafted after reading private things, or text by others. */
export const marked = (all: readonly Marked[]) =>
  all.filter(({ content }) => content.drafted_from_private || content.drafted_from_outside);

/**
 * Takes the mark off, because the user has read all of `shown` and says that
 * it may leave. False if it says something else by now.
 */
export async function takeMarkOff(data: Data, shown: Marked): Promise<boolean> {
  const { collection, parent, content } = shown;
  const own = await inStory(data, shown.story, async (story) => {
    const now = story.pieceHere(content.id);
    if (!now || !story.holding.some(({ piece }) => piece === content.id)) return undefined;
    // What leaves a story can have a younger age on it than the text that was read.
    if (!same(open(collection, now), open(collection, { ...content, age: now.age }))) return false;
    await story.readOver(content.id);
    return true;
  });
  if (own !== undefined) return own;
  const item = await data.get(content.id);
  if (item?.state !== "open") return false;
  const now = open(collection, item.content);
  if (!same(now, open(collection, content))) return false;
  await data.save({
    id: content.id,
    collection,
    parent,
    content: { ...now, drafted_from_private: false, drafted_from_outside: false },
  });
  return true;
}
