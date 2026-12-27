import { removeStory } from "../chat/shelf";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Data } from "../data";
import { homesOf } from "./homes";
import { type Closed, removeOriginal, whyNotRemoved } from "./removing";

/** Something of the person's own that they want to delete. */
export interface Going {
  id: string;
  name: string;
  what: "story" | "scene" | "character" | "lorebook" | "lore";
}

/** Made for one of the stories or scenes that go, and used by nothing else. */
export interface Along extends Going {
  what: "character" | "lorebook";
  /** The people of the same list who have this lorebook. It stays if one of them does. */
  of: readonly string[];
}

export interface Plan {
  /** How many stories use each of these, by its id. A story that goes too does not count. */
  uses: ReadonlyMap<string, number>;
  /** What can go along. */
  along: readonly Along[];
  /** Why nothing is offered: these do not open here, and may use some of it. */
  closed: readonly Closed[];
  /** Somebody or some lorebook of the person's does not open, which is as good a reason. */
  unreadable: boolean;
}

/** Looks what deleting these would mean. Nothing changes. */
export async function planFor(data: Pick<Data, "list" | "get">, going: readonly Going[]): Promise<Plan> {
  const [homes, characters, books] = await Promise.all([
    homesOf(data),
    data.list<Piece>("character"),
    data.list<Book>("lorebook"),
  ]);
  const goes = new Set(going.map(({ id }) => id));
  const staying = homes.filter(({ id }) => !goes.has(id));
  const uses = new Map<string, number>();
  for (const { id, what } of going) {
    if (what === "story" || what === "scene") continue;
    const used = what === "lore" ? (await data.get(id))?.parent : id;
    uses.set(id, staying.filter((one) => one.what === "story" && used && one.uses.has(used)).length);
  }
  const leaving = homes.filter(({ id }) => goes.has(id));
  const closed = homes.filter((one) => one.closed).map(({ id, name }) => ({ id, name }));
  const unreadable = [...characters, ...books].some(({ state }) => state !== "open");
  const none = { uses, along: [], closed: leaving.length ? closed : [], unreadable: leaving.length > 0 && unreadable };
  if (!leaving.length || closed.length || unreadable) return none;

  const isFree = (id: string) =>
    !goes.has(id) && leaving.some((one) => one.uses.has(id)) && !staying.some((one) => one.uses.has(id));
  const open = <T extends Piece | Book>(items: { state: string; content?: unknown }[]) =>
    items.flatMap((one) => (one.state === "open" ? [one.content as T] : []));
  const everybody = open<Piece>(characters);
  const people = everybody.filter((one) => one.for_story && isFree(one.id));
  const having = (book: string) => everybody.filter((one) => !goes.has(one.id) && one.voice?.books.includes(book));
  const shelf = open<Book>(books).filter(
    (one) => one.for_story && isFree(one.id) && having(one.id).every((person) => people.includes(person)),
  );
  const along = [
    ...people.map(({ id, name }): Along => ({ id, name, what: "character", of: [] })),
    ...shelf.map(({ id, name }): Along => ({ id, name, what: "lorebook", of: having(id).map((one) => one.id) })),
  ];
  return { ...none, along };
}

export interface Kept {
  id: string;
  name: string;
  why: string;
}

/**
 * Deletes these for good, one after another, and says what could not go. The stories
 * and scenes go first, so that none of them keeps a copy of what goes with it. If one
 * of them stays, so does everything that would have gone along.
 */
export async function clear(
  data: Data,
  going: readonly Going[],
  along: readonly Along[],
  ongone: (id: string) => void = () => {},
): Promise<Kept[]> {
  const kept: Kept[] = [];
  const first = going.filter(({ what }) => what === "story" || what === "scene");
  const run = async ({ id, name }: Going, remove: () => Promise<void>, why: (error: unknown) => string) => {
    try {
      await remove();
      ongone(id);
    } catch (error) {
      if (data.problem === "closed") throw error;
      kept.push({ id, name, why: why(error) });
    }
  };
  for (const one of first) {
    const remove = () => (one.what === "story" ? removeStory(data, one.id) : data.remove(one.id));
    await run(one, remove, () => "It could not be deleted. Try again.");
  }
  let rest: readonly Going[] = going.filter((one) => !first.includes(one));
  // Something may have come in since the window opened, such as a story that uses one of them.
  if (along.length && !kept.length) rest = [...rest, ...(await stillFree(data, along, kept))];
  else for (const { id, name } of along) kept.push({ id, name, why: "A story or scene that it belongs to is still there." });
  for (const one of rest) await run(one, () => removeOriginal(data, one.id), whyNotRemoved);
  return kept;
}

/** Those that nothing uses now. The others are added to `kept`. */
async function stillFree(data: Data, along: readonly Along[], kept: Kept[]): Promise<Along[]> {
  const [homes, characters] = await Promise.all([homesOf(data), data.list<Piece>("character")]);
  const goes = new Set(along.map(({ id }) => id));
  const having = characters.filter(({ id }) => !goes.has(id));
  return along.filter(({ id, name, what }) => {
    const isUsed =
      homes.some((one) => one.uses.has(id) || one.closed) ||
      (what === "lorebook" &&
        having.some((one) => one.state !== "open" || one.content.voice?.books.includes(id)));
    if (isUsed) kept.push({ id, name, why: "Something else uses it now, or may use it." });
    return !isUsed;
  });
}

