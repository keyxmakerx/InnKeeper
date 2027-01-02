import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Data } from "../data";
import { isOurThing } from "./examples/ours";
import { whoWrote } from "./outside";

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

/** What came from the library may have had other words when the story took it over. */
export const whoWroteIn = (data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean, copies: Copies | undefined): Promise<"own" | "ours" | "others"> =>
  whoWrote(data, story, isShared, async (one) => !!copies && !copies.records.has(one.id) && (await isOurThing(one).catch(() => false)));

/**
 * Whether nobody else can have named anything on the map of this story. A published map
 * leaves names there that say nothing of where they come from, and the note about a copy
 * tells only of the last story that it went to. So with any such note nobody knows.
 */
export async function hasOwnMap(data: Pick<Data, "get" | "list">, story: SavedRoleplay, isShared: boolean): Promise<boolean> {
  const copies = await copiesIn(data);
  return !!copies && !copies.hasMaps && (await whoWroteIn(data, story, isShared, copies)) !== "others";
}
