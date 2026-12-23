import { keepOriginals, saveOwn, treeStepOf } from "../../engine/own";
import { EngineError } from "../../engine";
import { openMessage, openRoleplay } from "../../engine/saved";
import type { Leaving } from "../../engine/types/Leaving";
import type { Book } from "../../protocol/Book";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { peopleOf, sourcesOf } from "../chat/sources";
import { ApiError, type Data, type Draft, type Item } from "../data";

type Store = Pick<
  Data,
  "get" | "list" | "saveAll" | "sync" | "loadPicture" | "savePicture" | "remove"
>;

/** Why something was not deleted, for the user. Nothing is lost then. */
export function whyNotRemoved(error: unknown): string {
  if (error instanceof EngineError || (error instanceof ApiError && error.code === "too_large")) {
    return "A story that uses it has no room left for a copy of its own. So it was not deleted.";
  }
  return "It could not be deleted. That needs a connection, because the stories that use it keep a copy of their own. Try again.";
}

/**
 * Deletes a character, a persona, a lorebook or an entry of one for good. Every
 * story that uses it keeps it as it is, with its picture, so the original goes last:
 * if anything before that fails, it stays.
 */
export async function removeOriginal(data: Store, id: string): Promise<void> {
  const going = await goingWith(data, id);
  if (going.length > 0) {
    // What another device has added since uses it too.
    const chats = await data.list<SavedRoleplay>("chat");
    const kept: OwnPiece[] = [];
    for (const chat of chats) {
      if (chat.state === "open") {
        kept.push(...(await keepIn(data, openRoleplay(JSON.stringify(chat.content)), going)));
      }
    }
    if (kept.length > 0) {
      await data.sync();
      for (const version of kept) await keepPicture(data, version, going);
    }
  }
  await data.remove(id);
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
