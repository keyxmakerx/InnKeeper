import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { hadOthers } from "../chat/groups";
import type { Data, Item } from "../data";
import { whatStoriesUse } from "./using";

interface Origin {
  creator?: string;
  kept?: object;
  drafted_from_outside?: boolean;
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
export async function isStoryFromOthers(data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean): Promise<boolean> {
  if (isShared || hadOthers(story) || isFromOthers(story)) return true;
  const using = (await whatStoriesUse(data)).find(({ id }) => id === story.id);
  if (!using || using.unsure || using.unsureOfBooks) return true;
  if (using.own.some(({ now }) => "piece" in now && isFromOthers(now.piece))) return true;
  const isStrange = (item: Item | undefined) => item?.state !== "open" || isFromOthers(item.content as Origin);
  const things = await Promise.all([...using.uses].map((id) => data.get(id)));
  if (things.some(isStrange)) return true;
  const books = things.filter((item) => item?.collection === "lorebook");
  const lore = await Promise.all(books.map((book) => data.list("lore", book!.id)));
  if (lore.flat().some(isStrange)) return true;
  // Only a chat from a file, or a story from a link, does not say who was there.
  const messages = await data.list<SavedMessage>("message", story.id);
  return messages.some((one) => one.state !== "open" || one.content.present === "unknown");
}
