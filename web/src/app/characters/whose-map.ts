import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Data, Item } from "../data";
import { isOurThing } from "./examples/ours";
import { isFromOthers, type Named, type Origin, whoWrote } from "./outside";

/** What was taken from the library, by the notes about it. */
export interface Copies {
  records: ReadonlySet<string | undefined>;
  hasMaps: boolean;
}

/** Undefined if one of the notes does not open. */
export async function copiesIn(data: Pick<Data, "list">): Promise<Copies | undefined> {
  const notes = await data.list<{ about?: string; story?: string; record?: string }>("settings").catch(() => undefined);
  if (!notes || notes.some(({ state }) => state !== "open")) return undefined;
  const all = notes.flatMap((one) => (one.state === "open" && one.content.about === "library_copy" ? [one.content] : []));
  return { records: new Set(all.map(({ record }) => record)), hasMaps: all.some(({ story }) => story) };
}

const isOursIn = async (copies: Copies | undefined, one: Named): Promise<boolean> =>
  !!copies && !copies.records.has(one.id) && (await isOurThing(one).catch(() => false));

/** What came from the library may have had other words when the story took it over. */
export const whoWroteIn = (data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean, copies: Copies | undefined): Promise<"own" | "ours" | "others"> =>
  whoWrote(data, story, isShared, (one) => isOursIn(copies, one));

/**
 * Whether nobody else can have named anything on the map of this story. A published map
 * leaves names there that say nothing of where they come from, and the note about a copy
 * tells only of the last story that it went to. So with any such note nobody knows.
 */
export async function hasOwnMap(data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean): Promise<boolean> {
  const copies = await copiesIn(data);
  return !!copies && !copies.hasMaps && (await whoWroteIn(data, story, isShared, copies)) !== "others";
}

/**
 * The same for the map of a scene: nobody else wrote anything in the scene, its cast, its
 * lorebooks and those of its cast. Whatever is gone or does not open may be by anybody. If a
 * scene is ever made out of a story, it has to take `drafted_from_outside` along from there
 * unless that story has a map of its own.
 */
export async function hasOwnSceneMap(data: Pick<Data, "get" | "list">, scene: string): Promise<boolean> {
  const copies = await copiesIn(data);
  if (!copies || copies.hasMaps) return false;
  const isOwn = async (item: Item | undefined) => item?.state === "open" && (!isFromOthers(item.content as Origin) || (await isOursIn(copies, item as Named)));
  const areOwn = async (items: readonly (Item | undefined)[]) => !(await Promise.all(items.map(isOwn))).includes(false);
  const all = (ids: Iterable<string>) => Promise.all([...new Set(ids)].map((id) => data.get(id)));
  const item = await data.get<Scene>(scene);
  if (item?.state !== "open" || !(await isOwn(item))) return false;
  const cast = await all((item.content.cast ?? []).map(({ piece }) => piece));
  if (!(await areOwn(cast))) return false;
  const theirs = cast.flatMap((one) => (one?.state === "open" ? ((one.content as Partial<Piece>).voice?.books ?? []) : []));
  const books = await all([...(item.content.books ?? []), ...theirs]);
  const lore = await Promise.all(books.flatMap((book) => (book ? [data.list("lore", book.id)] : [])));
  return areOwn([...books, ...lore.flat()]);
}
