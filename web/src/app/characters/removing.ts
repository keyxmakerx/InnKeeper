import { keepOriginals, saveOwn, treeStepOf } from "../../engine/own";
import { EngineError } from "../../engine";
import { openMessage, openRoleplay, SavedError } from "../../engine/saved";
import type { Leaving } from "../../engine/types/Leaving";
import type { Book } from "../../protocol/Book";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { peopleOf, sourcesOf } from "../chat/sources";
import { ApiError, type Data, type Draft, type Item } from "../data";
import { leaveScenes } from "./cast";
import { isNeededThere, isOriginal } from "./trash/lying";
import { mayUseMore, whatStoriesUse } from "./using";

type Store = Pick<
  Data,
  "get" | "list" | "saveAll" | "sync" | "loadPicture" | "savePicture" | "remove" | "lying" | "getLying" | "listLying"
>;

/** A story that does not open here, or not all of it. */
export type Closed = { id: string; name: string };

/** Nothing was deleted, because these stories could not keep a copy of their own. */
export class StoriesClosed extends Error {
  constructor(readonly stories: readonly Closed[]) {
    super("a story does not open");
  }
}

/** Nothing was deleted, because more kept coming from another device. */
export class StillArriving extends Error {}

/** A story or scene in the trash can has it. Only the trash can may have it then. */
export class NeededThere extends Error {}

/** How often it looks again before it gives up. */
const MOST_ROUNDS = 5;

const called = ({ name }: Closed) => (name ? `“${name}”` : "A story whose name cannot be read");
const MOST_NAMED = 3;

/** Which stories do not open. */
export function whichAreClosed(stories: readonly Closed[]): string {
  const names = stories.slice(0, MOST_NAMED).map(called);
  const more = stories.length - names.length;
  if (more > 0) names.push(more === 1 ? "one more story" : `${more} more stories`);
  const all = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
  return `${all} ${stories.length === 1 ? "does" : "do"} not open completely on this device.`;
}

/** Why something was not deleted, for the user. Nothing is lost then. */
export function whyNotRemoved(error: unknown): string {
  if (error instanceof StoriesClosed) {
    const may = error.stories.length === 1 ? "It may use this, and" : "They may use this, and each";
    return `${whichAreClosed(error.stories)} ${may} could not keep a copy of its own. So nothing was deleted.`;
  }
  if (error instanceof NeededThere) {
    return "A story or scene in the trash can still needs it, and could not come back whole without it. Let it go into the trash can too, or delete that one for good first.";
  }
  if (error instanceof StillArriving) {
    return "Your stories are still arriving from another device. So nothing was deleted. Try again in a moment.";
  }
  if (error instanceof ApiError && error.code === "storage_full") {
    return "Your space on this server is full, and the stories that use it need room for a copy of their own. So nothing was deleted. Delete a story first.";
  }
  if (error instanceof EngineError || (error instanceof ApiError && error.code === "too_large")) {
    return "A story that uses it has no room left for a copy of its own. So it was not deleted.";
  }
  return "It could not be deleted. That needs a connection, because the stories that use it keep a copy of their own. Try again.";
}

/**
 * Deletes a character, a persona, a lorebook or an entry of one for good. Every
 * story that uses it keeps it as it is, with its picture, so the original goes last:
 * if anything before that fails, it stays. Then it leaves the scenes that had it.
 *
 * It throws `StoriesClosed` and deletes nothing while a story that may use it does not
 * open. Only a person who was told which stories those are, and that they lose it, can
 * give their ids as `losing`.
 */
export async function removeOriginal(
  data: Store,
  id: string,
  losing: readonly string[] = [],
): Promise<void> {
  if (await isNeededThere(data, id)) throw new NeededThere("something in the trash can needs it");
  await keepCopies(data, id, losing);
  await data.remove(id);
  // It is deleted either way. A scene that keeps the empty place says so on its page.
  await leaveScenes(data, id).catch(() => undefined);
}

/**
 * Has every story that uses this keep it as it is, so that the original can go. Those in
 * `leaving` go too, and need none. It throws as `removeOriginal` does.
 */
export async function keepCopies(
  data: Store,
  id: string,
  losing: readonly string[] = [],
  leaving: ReadonlySet<string> = new Set(),
): Promise<void> {
  const check = async () => {
    const closed = (await closedFor(data, id)).filter((story) => !losing.includes(story.id) && !leaving.has(story.id));
    if (closed.length > 0) throw new StoriesClosed(closed);
  };
  const settled = new Set<string>();
  const copies = new Copies();
  for (let round = 0; round < MOST_ROUNDS; round++) {
    await check();
    // The original may have changed too.
    const going = await goingWith(data, id);
    const { versions, isNew } = going.length > 0 ? await keepAll(data, going, copies, losing, leaving) : NOTHING;
    if (!isNew && versions.every((one) => settled.has(one.id))) return;
    await data.sync();
    for (const version of versions) {
      await keepPicture(data, version, going);
      settled.add(version.id);
    }
    // More stories, or other changes to them, may have arrived with it. They use it too.
  }
  throw new StillArriving("stories keep arriving");
}

/** The versions that hold what is going, and whether any of them was only now made. */
type Kept = { versions: OwnPiece[]; isNew: boolean };
const NOTHING: Kept = { versions: [], isNew: false };

/** The ids of the copies of pictures. A version gets the same one with each look, or it
 * would be a new version each time. */
class Copies {
  private readonly ids = new Map<string, string>();

  of(story: string, piece: string, picture: string): string {
    const key = `${story} ${piece} ${picture}`;
    const id = this.ids.get(key) ?? crypto.randomUUID();
    this.ids.set(key, id);
    return id;
  }
}

/** Has every story keep what it uses of these. */
async function keepAll(
  data: Store,
  going: Going[],
  copies: Copies,
  losing: readonly string[],
  leaving: ReadonlySet<string>,
): Promise<Kept> {
  const all: Kept[] = [];
  for (const chat of await data.list<SavedRoleplay>("chat")) {
    if (chat.state !== "open" || leaving.has(chat.id)) continue;
    try {
      all.push(await keepIn(data, openRoleplay(JSON.stringify(chat.content)), going, copies));
    } catch (error) {
      const isClosed = error instanceof SavedError;
      if (losing.includes(chat.id) && (isClosed || error instanceof EngineError)) continue;
      if (isClosed) throw new StoriesClosed([{ id: chat.id, name: chat.content.name }]);
      throw error;
    }
  }
  return { versions: all.flatMap(({ versions }) => versions), isNew: all.some(({ isNew }) => isNew) };
}

/**
 * The stories that may use this, and could not keep a copy of it, because something of
 * them or of the thing itself does not open here.
 */
export async function closedFor(data: Pick<Data, "get" | "list">, id: string): Promise<Closed[]> {
  const item = await data.get<Piece | Book>(id);
  if (!item) return [];
  const book = item.collection === "lore" ? item.parent! : id;
  const below = item.collection === "lorebook" ? await data.list<Piece>("lore", id) : [];
  const opens = [item, ...below].every(({ state }) => state === "open");
  const stories = await whatStoriesUse(data);
  return stories.flatMap((story) =>
    mayUseMore(story, item.collection) || (!opens && story.uses.has(book))
      ? [{ id: story.id, name: story.name }]
      : [],
  );
}

type Going = Omit<Leaving, "id"> & { from: string | null };

/** The pieces that go with this record. */
async function goingWith(data: Store, id: string): Promise<Going[]> {
  const item = await data.get<Piece | Book>(id);
  if (item?.state !== "open") return [];
  const { collection, parent } = item;
  if (collection === "character" || collection === "persona") {
    const piece = item.content as Piece;
    return [{ piece, what: collection, book: null, look_back: null, from: piece.picture }];
  }
  const lore = (one: Item<Piece>, book: string, look_back: number | null): Going[] =>
    one.state === "open"
      ? [{ piece: one.content, what: "lore", book, look_back, from: one.content.picture }]
      : [];
  if (collection === "lore") return lore(item as Item<Piece>, parent!, null);
  if (collection !== "lorebook") return [];
  const { look_back } = item.content as Book;
  const entries = await data.list<Piece>("lore", id);
  return entries.flatMap((one) => lore(one, id, look_back));
}

/** Has one story keep what it uses of these. */
async function keepIn(
  data: Store,
  story: SavedRoleplay,
  going: Going[],
  copies: Copies,
): Promise<Kept> {
  const { characters, books, own } = await sourcesOf(data, story);
  // One that a piece turned out to be is needed too.
  const people = new Set([...peopleOf(story), ...characters.map(({ id }) => id)]);
  const shelf = new Set(books.map(({ book }) => book.id));
  const used = going.filter(({ piece, book }) => (book ? shelf.has(book) : people.has(piece.id)));
  if (used.length === 0) return NOTHING;
  const messages = (await data.list<SavedMessage>("message", story.id)).flatMap((one) =>
    one.state === "open" ? [treeStepOf(openMessage(JSON.stringify(one.content)))] : [],
  );
  const before = { messages, own, personas: story.personas.map(({ id }) => id) };
  const leaving = used.map(({ from, piece, ...rest }): Leaving => ({
    ...rest,
    piece: { ...piece, picture: from && copies.of(story.id, piece.id, from) },
    id: crypto.randomUUID(),
  }));
  const { save, remove } = keepOriginals(before, leaving, Date.now());
  const drafts = save.map(
    (one): Draft => ({ id: one.id, collection: "own", parent: story.id, content: saveOwn(one) }),
  );
  if (drafts.length > 0) await data.saveAll(drafts);
  for (const id of remove) await data.remove(id);
  // Those of an earlier try, whose picture may be missing.
  const ids = new Set(used.map(({ piece }) => piece.id));
  const stay = own.filter((one) => ids.has(one.piece) && isOriginal(one) && !remove.includes(one.id));
  const savedNow = new Set(save.map(({ id }) => id));
  const versions = [...save, ...stay.filter(({ id }) => !savedNow.has(id))];
  return { versions, isNew: save.length > 0 };
}

async function keepPicture(data: Store, { id, now, piece }: OwnPiece, going: Going[]) {
  const copy = "piece" in now ? now.piece.picture : null;
  const from = going.find((one) => one.piece.id === piece)?.from;
  if (!copy || !from || (await isThere(data, copy))) return;
  await data.savePicture(id, await data.loadPicture(from), copy);
}

/** Whether the server has this picture. */
export async function isThere(data: Store, picture: string): Promise<boolean> {
  try {
    await data.loadPicture(picture);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.code === "not_found") return false;
    throw error;
  }
}
