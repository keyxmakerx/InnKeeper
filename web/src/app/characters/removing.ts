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
import { mayUseMore, whatStoriesUse } from "./using";

type Store = Pick<
  Data,
  "get" | "list" | "saveAll" | "sync" | "loadPicture" | "savePicture" | "remove"
>;

/** A story that does not open here, or not all of it. */
export type Closed = { id: string; name: string };

/** Nothing was deleted, because these stories could not keep a copy of their own. */
export class StoriesClosed extends Error {
  constructor(readonly stories: readonly Closed[]) {
    super("a story does not open");
  }
}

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
  if (error instanceof EngineError || (error instanceof ApiError && error.code === "too_large")) {
    return "A story that uses it has no room left for a copy of its own. So it was not deleted.";
  }
  return "It could not be deleted. That needs a connection, because the stories that use it keep a copy of their own. Try again.";
}

/**
 * Deletes a character, a persona, a lorebook or an entry of one for good. Every
 * story that uses it keeps it as it is, with its picture, so the original goes last:
 * if anything before that fails, it stays.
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
  const check = async () => {
    const closed = (await closedFor(data, id)).filter((story) => !losing.includes(story.id));
    if (closed.length > 0) throw new StoriesClosed(closed);
  };
  await check();
  const going = await goingWith(data, id);
  if (going.length > 0) {
    // What another device has added since uses it too.
    const chats = await data.list<SavedRoleplay>("chat");
    const kept: OwnPiece[] = [];
    for (const chat of chats) {
      if (chat.state !== "open") continue;
      try {
        kept.push(...(await keepIn(data, openRoleplay(JSON.stringify(chat.content)), going)));
      } catch (error) {
        const isClosed = error instanceof SavedError;
        if (losing.includes(chat.id) && (isClosed || error instanceof EngineError)) continue;
        if (isClosed) throw new StoriesClosed([{ id: chat.id, name: chat.content.name }]);
        throw error;
      }
    }
    if (kept.length > 0) {
      await data.sync();
      for (const version of kept) await keepPicture(data, version, going);
      // Something may have arrived with it.
      await check();
    }
  }
  await data.remove(id);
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

/** Has one story keep what it uses of these. Gives the versions that hold them. */
async function keepIn(data: Store, story: SavedRoleplay, going: Going[]): Promise<OwnPiece[]> {
  const { characters, books, own } = await sourcesOf(data, story);
  // One that a piece turned out to be is needed too.
  const people = new Set([...peopleOf(story), ...characters.map(({ id }) => id)]);
  const shelf = new Set(books.map(({ book }) => book.id));
  const used = going.filter(({ piece, book }) => (book ? shelf.has(book) : people.has(piece.id)));
  if (used.length === 0) return [];
  const messages = (await data.list<SavedMessage>("message", story.id)).flatMap((one) =>
    one.state === "open" ? [treeStepOf(openMessage(JSON.stringify(one.content)))] : [],
  );
  const before = { messages, own, personas: story.personas.map(({ id }) => id) };
  const leaving = used.map(({ from, piece, ...rest }): Leaving => ({
    ...rest,
    piece: { ...piece, picture: from && crypto.randomUUID() },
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
  const isKept = (one: OwnPiece) => one.from === null && one.turn === 0 && one.own_picture;
  const stay = own.filter((one) => ids.has(one.piece) && isKept(one) && !remove.includes(one.id));
  return [...save, ...stay];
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
