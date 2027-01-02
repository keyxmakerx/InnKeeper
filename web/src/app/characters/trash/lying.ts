import type { Data, Item, Trash } from "../../data";
import { type Home, homesOf } from "../homes";
import type { OwnPiece } from "../../../protocol/OwnPiece";

/** What lies in the trash can and is not being deleted for good, by its id. */
export async function lyingItems(records: readonly { trash: Trash }[], data: Pick<Data, "getLying">): Promise<Map<string, Item>> {
  const all = new Map<string, Item>();
  for (const { id, sum } of records.flatMap(({ trash }) => trash.things)) {
    const item = sum === 0 || all.has(id) ? undefined : await data.getLying(id);
    if (item) all.set(id, item);
  }
  return all;
}

/** The stories and scenes among these, and what of these belongs to each. */
export async function homesIn(data: Pick<Data, "list" | "listLying">, all: ReadonlyMap<string, Item>): Promise<Home[]> {
  const among = {
    list: async <T,>(collection: Item["collection"], parent: string | null = null): Promise<Item<T>[]> => {
      if (parent !== null) return data.listLying<T>(collection, parent);
      const here = [...all.values()].filter((one) => one.collection === collection) as Item<T>[];
      // Whoever is not here still has a name.
      return collection === "character" || collection === "persona" ? [...here, ...(await data.list<T>(collection))] : here;
    },
  };
  const homes = await homesOf(among);
  return Promise.all(
    homes.map(async (one) => {
      const kept = one.what === "story" ? await keptBy(data, one.id) : new Set();
      // A story goes on without the scene that it began from.
      return { ...one, uses: new Set([...one.uses].filter((id) => all.has(id) && !kept.has(id) && id !== one.scene)) };
    }),
  );
}

/** What was deleted while this story was still there, so that it has a copy of its own of
 * it, and does not need the original. */
async function keptBy(data: Pick<Data, "listLying">, story: string): Promise<Set<string>> {
  const own = await data.listLying<OwnPiece>("own", story);
  const originals = own.flatMap((one) => (one.state === "open" && isOriginal(one.content) ? [one.content] : []));
  return new Set(originals.flatMap(({ piece, book }) => [piece, ...(book ? [book] : [])]));
}

/** Whether a story keeps this because the original was deleted. */
export const isOriginal = ({ from, turn, own_picture }: OwnPiece): boolean => from === null && turn === 0 && own_picture;

/** Whether a story or scene in the trash can still has it. That keeps no copy, because it
 * would be changed while it lies there. */
export async function isNeededThere(data: Pick<Data, "list" | "lying" | "getLying" | "listLying">, id: string): Promise<boolean> {
  const records = await data.lying();
  if (records.length === 0) return false;
  const all = await lyingItems(records, data);
  if (![...all.values()].some(({ collection }) => collection === "chat" || collection === "scene")) return false;
  const item = await data.getLying(id);
  if (!item) return false;
  // Lore is used where its lorebook is.
  const used = item.collection === "lore" ? item.parent! : id;
  const homes = await homesIn(data, new Map([...all, [used, item]]));
  return homes.some(({ uses, closed }) => closed || uses.has(used));
}
