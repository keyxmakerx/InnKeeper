import { removeStory } from "../chat/shelf";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Data, Item } from "../data";
import { whenMade } from "./made";
import { calledHome, grouped, type Home, homesOf, namesakes, withWhom } from "./homes";
import { type Closed, removeOriginal, whyNotRemoved } from "./removing";

/** Something of the person's own that they want to delete. */
export interface Going {
  id: string;
  name: string;
  what: "story" | "scene" | "character" | "lorebook" | "lore";
  /** What tells it from another of the same name, if the page before the window did not show that. */
  more?: string;
  /** Kept in Yours for other stories. It stands last, and stays unless the person ticks it. */
  apart?: boolean;
  /** It is not clear that the person means this one, so it starts without a tick. */
  unsure?: boolean;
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
  /** Somebody who stays has a connection to one of them, and it keeps the name. */
  named: boolean;
}

/** What deleting some of these would mean. Nothing changes. */
export async function planFor(data: Pick<Data, "list" | "get" | "count">, going: readonly Going[]): Promise<Plan> {
  return (await planner(data, going)).plan(going);
}

/** One line of the window. */
export interface Line extends Going {
  /**
   * What the person chose; a story from a scene of theirs, or the scene of a story, which
   * they can add; or what belongs to one of those, and goes along if nothing else has it.
   */
  as: "asked" | "linked" | "belongs";
}

/** A story or scene with what belongs to it. */
export interface Section {
  id: string;
  title: string;
  lines: readonly Line[];
}

export interface Planner {
  /** What deleting these would mean, or only some of them, if the person leaves some out. */
  plan: (going: readonly Going[]) => Plan;
  /** All that the window lists. It stays as it is while the person ticks. */
  sections: readonly Section[];
  /** Why something that belongs to them stays, while these go. */
  whyStays: (id: string, going: readonly Going[]) => string;
  /** The names of the stories and scenes that use it and stay, while these go. */
  usersOf: (id: string, going: readonly Going[]) => readonly string[];
  /** What tells a story or scene from others: who is in it, and whether another one with
   * its name stays while these go. Empty if there is nothing to say. */
  tellApart: (id: string, going: readonly Going[]) => { whom: string; twins: string };
  /** Whether others play in it too. */
  isShared: (id: string) => boolean;
  /** When somebody was made. Empty for the rest, and for whoever is older than the date. */
  whenMade: (id: string) => string;
  /** All that somebody would look at again if it changed, for each line by its id. */
  prints: ReadonlyMap<string, string>;
}

/** Looks through everything once. */
export async function planner(
  data: Pick<Data, "list" | "get" | "count">,
  asked: readonly Going[],
): Promise<Planner> {
  const [homes, characters, books, personas] = await Promise.all([
    homesOf(data),
    data.list<Piece>("character"),
    data.list<Book>("lorebook"),
    data.list<Piece>("persona"),
  ]);
  /** Lore is used where its lorebook is. */
  const usedAs = new Map<string, string | null | undefined>();
  for (const { id, what } of asked) usedAs.set(id, what === "lore" ? (await data.get(id))?.parent : id);
  const looked = { homes, characters, books, personas, usedAs };
  const { prints, sections } = await lookAt(data, homes, sectionsOf(looked, asked));
  return {
    plan: (going) => planWith(looked, going),
    sections,
    whyStays: (id, going) => whyStays(looked, id, going),
    usersOf: (id, going) => {
      const goes = new Set(going.map((one) => one.id));
      const used = usedAs.get(id);
      return homes.filter((one) => !goes.has(one.id) && used && one.uses.has(used)).map((one) => calledHome(one, homes));
    },
    tellApart: (id, going) => {
      const home = homes.find((one) => one.id === id);
      if (!home) return { whom: "", twins: "" };
      const goes = new Set(going.map((one) => one.id));
      return { whom: withWhom(home), twins: staysToo(home, namesakes(home, homes).filter((one) => !goes.has(one.id))) };
    },
    isShared: (id) => homes.some((one) => one.id === id && one.shared),
    whenMade: (id) => {
      const item = [...characters, ...personas].find((one) => one.id === id);
      return item?.state === "open" ? whenMade(item.content.made) : "";
    },
    prints,
  };
}

/** How many messages a story has, and how everything on the list stands now. */
async function lookAt(data: Pick<Data, "list" | "get" | "count">, homes: readonly Home[], sections: readonly Section[]) {
  const prints = new Map<string, string>();
  const messages = new Map<string, number>();
  for (const { id, what } of sections.flatMap(({ lines }) => lines)) {
    const item = await data.get(id);
    let below: unknown;
    if (what === "story") messages.set(id, (below = await data.count("message", id)));
    if (what === "lorebook") below = (await data.list<Piece>("lore", id)).map((one) => (one.state === "open" ? one.content : one.id));
    const used = what === "lore" ? item?.parent : id;
    const users = homes.filter((one) => used && one.uses.has(used)).map((one) => one.id);
    prints.set(id, JSON.stringify([item?.state, item?.state === "open" ? item.content : null, below, users]));
  }
  const isLinkedStory = (one: Line) => one.as === "linked" && one.what === "story";
  const told = (one: Line): Line => (isLinkedStory(one) ? { ...one, more: messages.get(one.id) === 1 ? "1 message" : `${messages.get(one.id)} messages` } : one);
  return { prints, sections: sections.map((one) => ({ ...one, lines: one.lines.map(told) })) };
}

/** That others with this name stay, and who is in them. */
function staysToo({ what }: Home, twins: readonly Home[]): string {
  const [first] = twins;
  if (!first) return "";
  if (twins.length > 1) return `${twins.length} other ${what === "story" ? "stories" : "scenes"} with this name stay.`;
  const whom = withWhom(first);
  return `Another ${what} with this name stays${whom && `, ${whom}`}.`;
}


function whyStays({ homes, characters, books }: Looked, id: string, going: readonly Going[]): string {
  const goes = new Set(going.map((one) => one.id));
  const [first, ...more] = homes.filter((one) => !goes.has(one.id) && one.uses.has(id));
  if (first) return `Stays, because ${calledHome(first, homes)} ${more.length ? `and ${more.length} more use` : "uses"} it`;
  const item = [...characters, ...books].find((one) => one.id === id);
  if (item?.state === "open" && !item.content.for_story) return "Stays, because you keep it in Yours";
  return "Stays, because somebody else has it";
}

/** Sorts what the person chose under its stories and scenes, with what belongs to those. */
function sectionsOf({ homes, characters, books, personas, usedAs }: Looked, all: readonly Going[]): Section[] {
  const asked = all.filter(({ apart }) => !apart);
  const chosen = new Set(all.map(({ id }) => id));
  const mine = homes.filter(({ id }) => chosen.has(id));
  const isLinked = (one: Home) =>
    !chosen.has(one.id) && !one.shared && mine.some(({ id, scene }) => scene === one.id || one.scene === id);
  const linked = homes.filter(isLinked);
  const listed = [...mine, ...linked];
  const isUnsure = homes.some(({ closed }) => closed) || [...characters, ...books, ...personas].some(({ state }) => state !== "open");
  const parts = isUnsure
    ? []
    : [
        ...characters.map((one) => ({ one, what: "character" as const })),
        ...books.map((one) => ({ one, what: "lorebook" as const })),
      ].flatMap(({ one, what }) => (one.state === "open" && !chosen.has(one.id) ? [{ id: one.id, name: one.content.name, what }] : []));

  const placed = new Set<string>();
  /** Each stands once, also if several have it. */
  const once = (lines: readonly Line[]) => lines.filter(({ id }) => !placed.has(id) && placed.add(id));
  const things = asked.filter(({ what }) => what !== "story" && what !== "scene");
  const sections = new Map<string, Section>();
  const tops = new Map<string, Home[]>();
  for (const home of listed) {
    const top = listed.find(({ id }) => id === home.scene) ?? home;
    tops.set(top.id, [...(tops.get(top.id) ?? (top === home ? [] : [top])), home].filter((one, at, those) => those.indexOf(one) === at));
  }
  // Whole stories come first: they are the most to lose.
  const isStory = (one: Home) => one.what === "story" && chosen.has(one.id);
  const storiesFirst = (a: Home, b: Home) => Number(isStory(b)) - Number(isStory(a));
  const inOrder = [...tops].sort(([, a], [, b]) => Number(b.some(isStory)) - Number(a.some(isStory)));
  for (const [id, those] of inOrder) {
    const has = (thing: string | null | undefined) => !!thing && those.some(({ uses }) => uses.has(thing));
    const lines = once([
      ...those.toSorted(storiesFirst).map((home): Line => ({ ...(all.find((one) => one.id === home.id) ?? home), what: home.what, id: home.id, name: home.name, as: chosen.has(home.id) ? "asked" : "linked" })),
      ...things.filter((one) => has(usedAs.get(one.id))).map((one): Line => ({ ...one, as: "asked" })),
      ...parts.filter((one) => has(one.id)).map((one): Line => ({ ...one, as: "belongs" })),
    ]);
    if (lines.length) sections.set(id, { id, title: those[0]!.name || "No name", lines });
  }
  for (const { home, items } of grouped(things.filter(({ id }) => !placed.has(id)), homes, ({ id }) => usedAs.get(id) ?? "")) {
    const lines = once(items.map((one): Line => ({ ...one, as: "asked" })));
    const title = home ? home.name || "No name" : isUnsure ? "Perhaps in a story that does not open here" : "In no story or scene";
    if (lines.length) sections.set(home?.id ?? "", { id: home?.id ?? "", title, lines });
  }
  // A story that is gone since the list was made, and what does not open.
  const lost = once(asked.map((one): Line => ({ ...one, as: "asked" })));
  if (lost.length) sections.set("lost", { id: "lost", title: "Not looked through", lines: lost });
  const apart = once(all.map((one): Line => ({ ...one, as: "asked" })));
  if (apart.length) sections.set("apart", { id: "apart", title: "Kept in Yours for other stories", lines: apart });
  return [...sections.values()];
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
  const isNamed = ({ ties = [] }: Piece) => ties.some(({ to }) => to !== null && goes.has(to));
  const named = [...characters, ...personas].some((one) => one.state === "open" && !goes.has(one.content.id) && isNamed(one.content));
  const none = {
    uses,
    named,
    along: [],
    closed: leaving.length ? closed : [],
    unreadable: leaving.length > 0 && unreadable,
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

export const STAYS = "A story or scene that it belongs to is still there.";

/**
 * Why nobody may go along, if so. Another device may have a story that uses them, or may
 * have played on in one that was just deleted, which can then come back. Whoever is gone
 * would be missing there for good, so the server has to have the last word.
 */
export async function whyAllStay(data: Data, gone: readonly Going[]): Promise<string | undefined> {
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

export const USED = "Something else uses it now, or may use it.";

/** Those that are still for a story, and that nothing uses but what is `leaving`. The others are added to `kept`. */
export async function stillFree(data: Data, along: readonly Along[], kept: Kept[], leaving: ReadonlySet<string> = new Set()): Promise<Along[]> {
  const [all, characters, books, personas] = await Promise.all([
    homesOf(data),
    data.list<Piece>("character"),
    data.list<Book>("lorebook"),
    data.list<Piece>("persona"),
  ]);
  const homes = all.filter(({ id }) => !leaving.has(id));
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
