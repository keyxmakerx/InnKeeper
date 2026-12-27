// @vitest-environment node
import { expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { removeOriginal } from "../characters/removing";
import { playInn } from "../chat/testing";
import { loadVault } from "../data/testing";
import { Things } from "./things";

loadVault();

/** The inn story, with a lorebook that nobody has yet. */
async function inn() {
  const played = await playInn();
  const { story, data, store, who } = played;
  const id = who.Marta.character;
  const about = { summary: "", picture: null, tags: [], creator: "", look_back: null, kept: {} };
  const book = crypto.randomUUID();
  const content = { id: book, name: "Cellar", ...about };
  await store.saveAll([{ id: book, collection: "lorebook", parent: null, content }]);
  const withBook = (piece: Piece): Piece => ({ ...piece, voice: { ...piece.voice!, books: [book] } });
  const reads = story.saved!.readers[0]!;
  const other: ServiceRef = { own: crypto.randomUUID() };
  const things = new Things(data, () => undefined);
  /** Whether the AI of the story, and another one, may read it. */
  const may = async (id: string) => {
    await things.ready();
    return [reads, other].map((service) => things.mayGoTo(things.get(id)!, service));
  };
  return { ...played, id, book, withBook, things, may };
}

test("a lorebook that only a story's own version brings goes where the story goes", async () => {
  const { story, id, book, withBook, may } = await inn();
  expect(await may(book)).toEqual([true, true]);
  await story.changeHere(id, withBook);
  expect(await may(book)).toEqual([true, false]);
});

test("a lorebook stays with the story once whoever brought it is deleted", async () => {
  const { store, data, id, book, withBook, may, things } = await inn();
  const item = store.items.get(id)!;
  if (item.state !== "open") throw new Error("not open");
  const content = { ...withBook(item.content as Piece), spoiler: true };
  await store.saveAll([{ ...item, content }]);
  expect(await may(book)).toEqual([true, false]);
  expect(things.isSpoiler(things.get(book)!)).toBe(true);
  await removeOriginal(data, id);
  expect(await may(book)).toEqual([true, false]);
  // Nor does the assistant begin to talk about what is hidden.
  expect(things.isSpoiler(things.get(book)!)).toBe(true);
});

test("while a story's own version does not open, what seems unused is not free", async () => {
  const { story, store, id, book, withBook, may } = await inn();
  await story.changeHere(id, withBook);
  const own = [...store.items.values()].find(({ collection }) => collection === "own")!;
  const { parent, synced } = own;
  store.items.set(own.id, { id: own.id, collection: "own", parent, synced, state: "damaged" });
  store.tell([own]);
  expect(await may(book)).toEqual([false, false]);
});
