import { removeStory } from "../chat/shelf";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Data, Item } from "../data";
import { type Home, homesOf } from "./homes";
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

/** How many use something. A story keeps a copy of its own, and a scene loses it. */
export interface Users {
  stories: number;
  scenes: number;
}

export interface Plan {
  /** What uses each of these, by its id. Whatever goes too does not count. */
  uses: ReadonlyMap<string, Users>;
  /** What can go along. */
  along: readonly Along[];
  /** Why nothing is offered: these do not open here, and may use some of it. */
  closed: readonly Closed[];
  /** Somebody or some lorebook of the person's does not open, which is as good a reason. */
  unreadable: boolean;
  /** Scenes that the stories began from, which stay and keep somebody made for a story. */
  heldBy: readonly { id: string; name: string }[];
}

/** What deleting some of these would mean. Nothing changes. */
export async function planFor(data: Pick<Data, "list" | "get">, going: readonly Going[]): Promise<Plan> {
  return (await planner(data, going))(going);
}

/**
 * Looks through everything once. What comes back says what deleting these would mean, or
 * only some of them, for a person who leaves single ones out.
 */
export async function planner(
  data: Pick<Data, "list" | "get">,
  asked: readonly Going[],
): Promise<(going: readonly Going[]) => Plan> {
  const [homes, characters, books, personas] = await Promise.all([
    homesOf(data),
    data.list<Piece>("character"),
    data.list<Book>("lorebook"),
    data.list<Piece>("persona"),
  ]);
  /** Lore is used where its lorebook is. */
  const usedAs = new Map<string, string | null | undefined>();
  for (const { id, what } of asked) usedAs.set(id, what === "lore" ? (await data.get(id))?.parent : id);
  return (going) => planWith({ homes, characters, books, personas, usedAs }, going);
}

interface Looked {
  homes: readonly Home[];
  characters: readonly Item<Piece>[];
  books: readonly Item<Book>[];
  personas: readonly Item<Piece>[];
  usedAs: ReadonlyMap<string, string | null | undefined>;
}

function planWith({ homes, characters, books, personas, usedAs }: Looked, going: readonly Going[]): Plan {
  const goes = new Set(going.map(({ id }) => id));
  const staying = homes.filter(({ id }) => !goes.has(id));
  const uses = new Map<string, Users>();
  for (const { id, what } of going) {
    if (what === "story" || what === "scene") continue;
    const used = usedAs.get(id);
    const count = (as: Home["what"]) =>
      staying.filter((one) => one.what === as && used && one.uses.has(used)).length;
    uses.set(id, { stories: count("story"), scenes: count("scene") });
  }
  const leaving = homes.filter(({ id }) => goes.has(id));
  const closed = homes.filter((one) => one.closed).map(({ id, name }) => ({ id, name }));
  const unreadable = [...characters, ...books, ...personas].some(({ state }) => state !== "open");
  const none = {
    uses,
    along: [],
    closed: leaving.length ? closed : [],
    unreadable: leaving.length > 0 && unreadable,
    heldBy: [],
  };
  if (!leaving.length || closed.length || unreadable) return none;

  const isFree = (id: string) =>
    !goes.has(id) && leaving.some((one) => one.uses.has(id)) && !staying.some((one) => one.uses.has(id));
  const open = <T extends Piece | Book>(items: readonly { state: string; content?: unknown }[]) =>
    items.flatMap((one) => (one.state === "open" ? [one.content as T] : []));
  const everybody = open<Piece>(characters);
  const people = everybody.filter((one) => one.for_story && isFree(one.id));
  const having = (book: string) => [...everybody, ...open<Piece>(personas)].filter((one) => !goes.has(one.id) && one.voice?.books.includes(book));
  const shelf = open<Book>(books).filter(
    (one) => one.for_story && isFree(one.id) && having(one.id).every((person) => people.includes(person)),
  );
  const along = [
    ...people.map(({ id, name }): Along => ({ id, name, what: "character", of: [] })),
    ...shelf.map(({ id, name }): Along => ({ id, name, what: "lorebook", of: having(id).map((one) => one.id) })),
  ];
  const made = [...everybody, ...open<Book>(books)].filter((one) => one.for_story);
  const heldBy = staying
    .filter(({ id, uses }) =>
      leaving.some((one) => one.scene === id && made.some((it) => one.uses.has(it.id) && uses.has(it.id))),
    )
    .map(({ id, name }) => ({ id, name }));
  return { ...none, along, heldBy };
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
  const stays = along.length === 0 ? undefined : kept.length ? STAYS : await whyAllStay(data, first);
  if (stays) for (const { id, name } of along) kept.push({ id, name, why: stays });
  else if (along.length) rest = [...rest, ...(await stillFree(data, along, kept))];
  const has = new Map(along.map(({ id, of }) => [id, of]));
  for (const one of rest) {
    // The people go before their lorebooks. Whoever could not go still needs theirs.
    if (has.get(one.id)?.some((person) => kept.some(({ id }) => id === person))) {
      kept.push({ id: one.id, name: one.name, why: USED });
    } else await run(one, () => removeOriginal(data, one.id), whyNotRemoved);
  }
  return kept;
}

const STAYS = "A story or scene that it belongs to is still there.";

/**
 * Why nobody may go along, if so. Another device may have a story that uses them, or may
 * have played on in one that was just deleted, which can then come back. Whoever is gone
 * would be missing there for good, so the server has to have the last word.
 */
async function whyAllStay(data: Data, gone: readonly Going[]): Promise<string | undefined> {
  try {
    await data.sync();
  } catch (error) {
    if (data.problem === "closed") throw error;
    return "That needs a connection, because another device may have a story that uses it.";
  }
  const ids = new Set(gone.map(({ id }) => id));
  const open = await data.conflicts();
  return open.some(({ id, mine, theirs }) => ids.has(id) || [mine, theirs].some((one) => one?.parent && ids.has(one.parent)))
    ? "Another device changed the story or scene that it belongs to. Settle that first, under “Changed in two places”."
    : undefined;
}

const USED = "Something else uses it now, or may use it.";

/** Those that are still for a story, and that nothing uses now. The others are added to `kept`. */
async function stillFree(data: Data, along: readonly Along[], kept: Kept[]): Promise<Along[]> {
  const [homes, characters, books, personas] = await Promise.all([
    homesOf(data),
    data.list<Piece>("character"),
    data.list<Book>("lorebook"),
    data.list<Piece>("persona"),
  ]);
  const now = new Map([...characters, ...books].map((one) => [one.id, one]));
  /** Why it stays, if it does. */
  const why = ({ id }: Along): string | undefined => {
    const item = now.get(id);
    // Kept in Yours meanwhile, maybe on another device.
    if (item?.state === "open" && !item.content.for_story) return "It is one of your templates now.";
    const isUsed = homes.some((one) => one.uses.has(id) || one.closed) || (item && item.state !== "open");
    return isUsed ? USED : undefined;
  };
  const free = new Set(along.filter((one) => !why(one)).map(({ id }) => id));
  const stay = [...characters, ...personas].filter(({ id }) => !free.has(id));
  const isHeld = ({ id, what }: Along) =>
    what === "lorebook" && stay.some((one) => one.state !== "open" || one.content.voice?.books.includes(id));
  return along.filter((one) => {
    const reason = why(one) ?? (isHeld(one) ? USED : undefined);
    if (reason) kept.push({ id: one.id, name: one.name, why: reason });
    return !reason;
  });
}
