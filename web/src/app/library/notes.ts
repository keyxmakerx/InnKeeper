/**
 * What the library needs to remember, in the user's encrypted records of the
 * kind `settings`. Nothing in here is ever part of a request.
 */
import type { MapPick } from "../../engine/types/MapPick";
import type { Numbers } from "../../engine/types/Numbers";
import type { Data, Item } from "../data";
import type { Seen } from "../../ui/library";
import { START } from "./catalogue";

export type Source =
  | { kind: "character" | "lorebook" | "scene" | "story"; id: string }
  /** A map, with the story that it belongs to. */
  | { kind: "map"; id: string; story: string };

/** Which private record a published item was made from. */
export interface Link {
  item: string;
  source: Source;
  /** The lorebooks that went along. */
  books: string[];
  numbers: Numbers;
  /** The published picture for each private one. */
  pictures: Record<string, string>;
  /** Words that were changed for the library only. */
  words: {
    name?: string;
    summary?: string;
    tags?: string[];
    /** By the number of the piece. */
    ages?: Record<number, number>;
    /** Names that give way to whoever plays. */
    without?: string[];
  };
  /** Of a map: what went along. Whatever is new on it stays until it is picked.
      The names on the ground are read from the item itself. */
  pick?: Omit<MapPick, "names">;
}

/** A copy that the user took. */
export interface Taken {
  item: string;
  revision: number;
  /** The newest revision that the user has seen and does not want. */
  passed: number;
  /** The character, lorebook or scene in the collection, or the map in a story. */
  record: string;
  /** The story that a map went to. */
  story?: string;
  /** Matches the copy with the item. */
  numbers: Numbers;
}

type Saved =
  | ({ about: "library_choices" } & Partial<Seen>)
  | ({ about: "library_item" } & Link)
  | ({ about: "library_copy" } & Taken)
  | { about?: undefined };

type Records = Pick<Data, "list" | "saveAll" | "save" | "remove">;

export interface Notes {
  choices: Seen;
  links: Link[];
  /** The newest copy of each item. */
  taken: Taken[];
}

const open = async (records: Records) =>
  (await records.list<Saved>("settings")).filter(
    (item): item is Extract<Item<Saved>, { state: "open" }> => item.state === "open",
  );

type Open = Awaited<ReturnType<typeof open>>;

/** Two devices can each have made one. What either hides stays hidden. */
function choicesIn(items: Open): { ids: string[]; choices: Seen } {
  const ids: string[] = [];
  const all: Partial<Seen>[] = [];
  for (const { id, content } of items) {
    if (content.about !== "library_choices") continue;
    ids.push(id);
    all.push(content);
  }
  if (!all.length) return { ids, choices: START };
  return {
    ids: ids.sort(),
    choices: {
      nsfw: all.every(({ nsfw }) => nsfw === true),
      edge: all.every(({ edge }) => edge === true),
      hidden: [...new Set(all.flatMap(({ hidden }) => hidden ?? []))],
    },
  };
}

export async function readNotes(records: Records): Promise<Notes> {
  const items = await open(records);
  const links = new Map<string, Link>();
  const taken = new Map<string, Taken>();
  for (const { content } of items) {
    if (content.about === "library_item") links.set(content.item, content);
    if (content.about === "library_copy") {
      const known = taken.get(content.item);
      if (!known || known.revision < content.revision) taken.set(content.item, content);
    }
  }
  return { choices: choicesIn(items).choices, links: [...links.values()], taken: [...taken.values()] };
}

export async function saveChoices(records: Records, choices: Seen): Promise<void> {
  const [first, ...others] = choicesIn(await open(records)).ids;
  const content: Saved = { about: "library_choices", ...choices };
  await records.save({ ...(first && { id: first }), collection: "settings", content });
  for (const id of others) await records.remove(id);
}

/** Replaces what is known about the item. */
export async function saveLink(records: Records, link: Link): Promise<void> {
  await dropLink(records, link.item, async (id) => {
    const content: Saved = { ...link, about: "library_item" };
    await records.save({ ...(id && { id }), collection: "settings", content });
  });
}

export async function dropLink(
  records: Records,
  item: string,
  put?: (id: string | undefined) => Promise<void>,
): Promise<void> {
  const ids = (await open(records)).flatMap(({ id, content }) =>
    content.about === "library_item" && content.item === item ? [id] : [],
  );
  if (put) await put(ids.shift());
  for (const id of ids) await records.remove(id);
}

/** The older copies stay in the collection, but no longer get updates. */
export async function saveTaken(records: Records, taken: Taken): Promise<void> {
  const ids = (await open(records)).flatMap(({ id, content }) =>
    content.about === "library_copy" && content.item === taken.item ? [id] : [],
  );
  const [first, ...others] = ids;
  const content: Saved = { ...taken, about: "library_copy" };
  await records.save({ ...(first && { id: first }), collection: "settings", content });
  for (const id of others) await records.remove(id);
}
