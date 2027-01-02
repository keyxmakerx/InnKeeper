import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { hadOthers } from "../chat/groups";
import type { Data, Item } from "../data";
import { whatStoriesUse } from "./using";

export interface Origin {
  creator?: string;
  kept?: object;
  drafted_from_outside?: boolean;
  shipped?: boolean;
}

export interface Named {
  id: string;
  collection: string;
  content: Origin;
}

/**
 * Whether somebody else may have written some of this. A copied item names its creator,
 * an imported one keeps what the file held, and a draft is marked if the assistant had
 * read text by others. What the person and their own AI wrote does not count.
 */
export const isFromOthers = ({ creator, kept, drafted_from_outside }: Origin): boolean =>
  !!creator || Object.keys(kept ?? {}).length > 0 || !!drafted_from_outside;

/**
 * The same for a story with its messages, which follow everything that it is made of.
 * Whatever cannot be told counts as somebody else's: something that is gone or does not
 * open may have been anybody's. `isShared` says whether others are in it now.
 */
export const isStoryFromOthers = async (data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean): Promise<boolean> =>
  (await whoWrote(data, story, isShared, async () => false)) === "others";

/** The same, and `isOurs` can vouch for what the app itself brought. “ours” if some of it is,
 * and nothing is by others. */
export async function whoWrote(data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean, isOurs: (thing: Named) => Promise<boolean>): Promise<"own" | "ours" | "others"> {
  let hasOurs = false;
  const isTheirs = async (thing: Named) => {
    if (!isFromOthers(thing.content)) return false;
    if (!(await isOurs(thing))) return true;
    hasOurs = true;
    return false;
  };
  const hasOthers = await holdsAny(data, story, isShared, isTheirs);
  return hasOthers ? "others" : hasOurs ? "ours" : "own";
}

async function holdsAny(data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean, isTheirs: (thing: Named) => Promise<boolean>): Promise<boolean> {
  if (isShared || hadOthers(story) || isFromOthers(story)) return true;
  const using = (await whatStoriesUse(data)).find(({ id }) => id === story.id);
  if (!using || using.unsure || using.unsureOfBooks) return true;
  for (const { piece, what, now } of using.own) {
    if ("piece" in now && (await isTheirs({ id: piece, collection: what, content: now.piece }))) return true;
  }
  const messages = await data.list<SavedMessage>("message", story.id);
  // Only a chat from a file, or a story from a link, does not say who was there.
  if (messages.some((one) => one.state !== "open" || one.content.present === "unknown")) return true;
  // What somebody said stays when they are taken out of the story.
  const said = messages.flatMap((one) => (one.state === "open" ? whoIn(one.content) : []));
  const isStrange = async (item: Item | undefined) => item?.state !== "open" || (await isTheirs(item as Named));
  const areStrange = async (items: readonly (Item | undefined)[]) => (await Promise.all(items.map(isStrange))).includes(true);
  const things = await Promise.all([...new Set([...using.uses, ...said])].map((id) => data.get(id)));
  if (await areStrange(things)) return true;
  const theirs = things.flatMap((item) => (item?.state === "open" ? ((item.content as Partial<Piece>).voice?.books ?? []) : []));
  const books = await Promise.all([...new Set(theirs)].filter((id) => !using.uses.has(id)).map((id) => data.get(id)));
  if (await areStrange(books)) return true;
  const all = [...things, ...books].filter((item) => item?.collection === "lorebook");
  const lore = await Promise.all(all.map((book) => data.list("lore", book!.id)));
  return areStrange(lore.flat());
}

function whoIn({ from, present }: SavedMessage): string[] {
  const speaker = typeof from === "string" ? [] : "persona" in from ? [from.persona] : [from.character];
  return [...speaker, ...(present === "unknown" ? [] : present.known)];
}
