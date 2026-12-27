import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { makeShare } from "../../engine";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import { Story } from "../chat/story.svelte";
import { playInn } from "../chat/testing";
import { ApiError } from "../data";
import type { Item } from "../data";
import { gather } from "../share/gather";
import { closedFor, removeOriginal, StillArriving, StoriesClosed, whyNotRemoved } from "./removing";
import { whatStoriesUse } from "./using";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** The inn story, with pictures that the pretend server keeps. */
async function inn() {
  const { story, store, data, who } = await playInn();
  const pictures = new Map<string, { record: string; bytes: Uint8Array }>();
  const online = { is: true };
  const server = {
    loadPicture: async (id: string) => {
      if (!online.is) throw new ApiError("offline");
      const picture = pictures.get(id);
      if (!picture) throw new ApiError("not_found");
      return picture.bytes;
    },
    savePicture: async (record: string, bytes: Uint8Array, id: string) => {
      if (!online.is) throw new ApiError("offline");
      pictures.set(id, { record, bytes });
      return id;
    },
  };
  Object.assign(store, server);
  const { character: id } = who.Marta;
  const picture = crypto.randomUUID();
  pictures.set(picture, { record: id, bytes: new Uint8Array([1, 2, 3]) });
  const item = store.items.get(id)!;
  if (item.state !== "open") throw new Error("not open");
  await store.saveAll([{ ...item, content: { ...(item.content as Piece), picture } }]);
  return { story, store, data, who, id, picture, pictures, online };
}

const versionsIn = (items: ReadonlyMap<string, { collection: string }>) =>
  [...items.values()].filter(({ collection }) => collection === "own");

test("a story keeps a character that is deleted, with their picture", async () => {
  const { story, store, data, id, picture, pictures } = await inn();
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
  const again = new Story(data, story.id);
  await again.open();
  const marta = again.pieces.get(id)!;
  expect(marta.name).toBe("Marta Quill");
  expect(marta.picture).not.toBe(picture);
  const own = again.own[0]!;
  expect(pictures.get(marta.picture!)).toEqual({ record: own.id, bytes: new Uint8Array([1, 2, 3]) });
  // It can still be given to somebody.
  const { cast } = await gather(data, "story", story.id);
  expect(cast.map(({ piece }) => piece.name)).toContain("Marta Quill");
});

test("without a connection nothing is deleted, and a second try makes no second copy", async () => {
  const { store, data, id, online, pictures } = await inn();
  online.is = false;
  await expect(removeOriginal(data, id)).rejects.toThrow("offline");
  expect(store.items.has(id)).toBe(true);
  online.is = true;
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
  const versions = versionsIn(store.items);
  expect(versions).toHaveLength(1);
  const { now } = (versions[0] as unknown as { content: OwnPiece }).content;
  expect("piece" in now && pictures.has(now.piece.picture!)).toBe(true);
});

test("a second try keeps the original as it is by then", async () => {
  const { store, data, id, online, pictures } = await inn();
  online.is = false;
  await expect(removeOriginal(data, id)).rejects.toThrow("offline");
  const item = store.items.get(id)!;
  if (item.state !== "open") throw new Error("not open");
  store.items.set(id, { ...item, content: { ...(item.content as object), name: "Marta the Bold" } });
  online.is = true;
  await removeOriginal(data, id);
  const versions = versionsIn(store.items);
  expect(versions).toHaveLength(1);
  const { now } = (versions[0] as unknown as { content: OwnPiece }).content;
  if (!("piece" in now)) throw new Error("not a piece");
  expect(now.piece.name).toBe("Marta the Bold");
  expect(pictures.has(now.piece.picture!)).toBe(true);
});

test("a story keeps the limits of a persona that is deleted, and never its wishes", async () => {
  const { story, store, data } = await inn();
  const id = story.saved!.playing;
  const item = store.items.get(id)!;
  if (item.state !== "open") throw new Error("not open");
  const limits = [{ id: crypto.randomUUID(), text: "No spiders", firmness: "never" as const }];
  const hints = [{ id: crypto.randomUUID(), text: "A lantern is lit." }];
  const wishes = [{ id: crypto.randomUUID(), text: "A night walk", on: true, covered: false, hints }];
  await store.saveAll([{ ...item, content: { ...(item.content as Piece), limits, wishes } }]);
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
  const stored = JSON.stringify(versionsIn(store.items));
  expect(stored).toContain("No spiders");
  expect(stored).not.toMatch(/night walk|lantern/);

  const again = new Story(data, story.id);
  await again.open();
  expect(again.persona).toMatchObject({ limits, wishes: [] });
  await again.changeHere(id, (now) => ({ ...now, name: "Captain Sam" }));
  expect(again.persona).toMatchObject({ name: "Captain Sam", limits, wishes: [] });
  // What is given to somebody holds none.
  const { what, cast, personas, characters, messages } = await gather(data, "story", story.id);
  if (typeof what === "string" || !("story" in what)) throw new Error("not a story");
  const all = (kept: typeof cast) => kept.map(({ piece }) => piece);
  const its = { story: what.story, cast: all(cast), personas: all(personas), messages };
  const choice = {
    explicit: false,
    adults_in_messages: false,
    without_my_name: false,
    note: false,
    instructions: false,
  };
  const { share } = makeShare({ story: its }, [], [], characters, choice);
  expect(JSON.stringify(share)).toContain("Captain Sam");
  expect(JSON.stringify(share)).not.toContain("No spiders");
});

test("a lorebook goes with its lore, and the story still has all of it", async () => {
  const { story, store, data } = await inn();
  const before = story.books.flatMap(({ pieces }) => pieces.map(({ name }) => name)).sort();
  expect(before.length).toBeGreaterThan(0);
  const book = story.books[0]!.book.id;
  const { remove } = store;
  // The server deletes what is below.
  store.remove = async (id) => {
    for (const one of [...store.items.values()]) if (one.parent === id) await remove(one.id);
    await remove(id);
  };
  await removeOriginal(data, book);
  const again = new Story(data, story.id);
  await again.open();
  const after = again.books.flatMap(({ pieces }) => pieces.map(({ name }) => name)).sort();
  expect(after).toEqual(before);
});

test("what no story uses just goes", async () => {
  const { store, data, id, story } = await inn();
  await store.remove(story.id);
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
  expect(versionsIn(store.items)).toHaveLength(0);
});

type Items = Map<string, Item>;

/** Lets a record not open. Gives back how it was. */
function closes(items: Items, id: string, state: "newer" | "damaged" | "locked", last?: unknown) {
  const before = items.get(id)!;
  const { collection, parent, synced } = before;
  items.set(id, { id, collection, parent, synced, state, last });
  return () => void items.set(id, before);
}

/** A version of its own of somebody, as a story keeps it. */
async function changedIn(story: Story, id: string, change: (now: Piece) => Piece) {
  await story.changeHere(id, change);
  return story.own.find(({ piece }) => piece === id)!;
}

test("nothing is deleted while a story does not open, and the story still has everybody", async () => {
  for (const state of ["newer", "damaged", "locked"] as const) {
    const { story, store, data, id } = await inn();
    const opens = closes(store.items, story.id, state);
    const { size } = store.items;
    const error = await removeOriginal(data, id).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(StoriesClosed);
    expect((error as StoriesClosed).stories).toEqual([{ id: story.id, name: "" }]);
    expect(whyNotRemoved(error)).toContain("does not open completely");
    expect(store.items.size).toBe(size);
    opens();
    await removeOriginal(data, id);
    const again = new Story(data, story.id);
    await again.open();
    expect(again.pieces.get(id)?.name).toBe("Marta Quill");
  }
});

test("nothing is deleted while a story's own version does not open", async () => {
  const { story, store, data, id, who } = await inn();
  const own = await changedIn(story, who.Osric.character, (now) => ({ ...now, name: "Osric the Old" }));
  const opens = closes(store.items, own.id, "damaged");
  const name = story.saved!.name;
  expect(name).not.toBe("");
  await expect(removeOriginal(data, id)).rejects.toMatchObject({ stories: [{ id: story.id, name }] });
  expect(store.items.has(id)).toBe(true);
  opens();
  expect(await closedFor(data, id)).toEqual([]);
});

test("whoever does not open may bring a lorebook, and holds up only lorebooks", async () => {
  const { story, store, data, id, who } = await inn();
  const book = story.books[0]!.book.id;
  closes(store.items, who.Osric.character, "newer");
  await expect(removeOriginal(data, book)).rejects.toBeInstanceOf(StoriesClosed);
  expect(store.items.has(book)).toBe(true);
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
});

test("a lorebook with lore that does not open stays while a story uses it", async () => {
  const { story, store, data } = await inn();
  const { book, pieces } = story.books[0]!;
  closes(store.items, pieces[0]!.id, "damaged");
  await expect(removeOriginal(data, book.id)).rejects.toBeInstanceOf(StoriesClosed);
  await store.remove(story.id);
  await removeOriginal(data, book.id);
  expect(store.items.has(book.id)).toBe(false);
});

test("a person can delete it all the same, but only for the stories they were told of", async () => {
  const { story, store, data, id } = await inn();
  const broken = crypto.randomUUID();
  await store.saveAll([{ id: broken, collection: "chat", parent: null, content: story.saved }]);
  closes(store.items, broken, "damaged", story.saved);
  await expect(removeOriginal(data, id, [crypto.randomUUID()])).rejects.toBeInstanceOf(StoriesClosed);
  expect(store.items.has(id)).toBe(true);
  await removeOriginal(data, id, [broken]);
  expect(store.items.has(id)).toBe(false);
  // The other one keeps its copy.
  const again = new Story(data, story.id);
  await again.open();
  expect(again.pieces.get(id)?.name).toBe("Marta Quill");
});

test("what arrives while a story keeps its copy is looked at too", async () => {
  const { story, store, data, id } = await inn();
  const other = crypto.randomUUID();
  store.sync = async () => {
    store.items.set(other, { id: other, collection: "chat", parent: null, synced: true, state: "newer" });
  };
  await expect(removeOriginal(data, id)).rejects.toMatchObject({ stories: [{ id: other, name: "" }] });
  expect(store.items.has(id)).toBe(true);
  expect(story.id).not.toBe(other);
});

test("a story uses what only its own version of somebody brings", async () => {
  const { story, store, data, id } = await inn();
  const book = crypto.randomUUID();
  const usesBook = async () => (await whatStoriesUse(data)).map(({ uses }) => uses.has(book));
  expect(await usesBook()).toEqual([false]);
  await changedIn(story, id, (now) => ({ ...now, voice: { ...now.voice!, books: [book] } }));
  expect(await usesBook()).toEqual([true]);
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
  expect(await usesBook()).toEqual([true]);
});

/** Another story of the same people, as another device made it. */
function arrives(items: Items, from: string, id = crypto.randomUUID()) {
  const item = items.get(from)!;
  if (item.state !== "open") throw new Error("not open");
  items.set(id, { ...item, id, content: { ...(item.content as object), id, newest: null } });
  return id;
}

test("a story that arrives while another keeps its copy keeps one too", async () => {
  const { story, store, data, id } = await inn();
  const arrived: string[] = [];
  // One more with the second look.
  store.sync = async () => {
    if (arrived.length < 2) arrived.push(arrives(store.items, story.id));
  };
  await removeOriginal(data, id);
  expect(store.items.has(id)).toBe(false);
  expect(arrived).toHaveLength(2);
  for (const one of [story.id, ...arrived]) {
    const again = new Story(data, one);
    await again.open();
    expect(again.pieces.get(id)?.name).toBe("Marta Quill");
  }
  expect(versionsIn(store.items)).toHaveLength(3);
});

test("what another device changed meanwhile is what the stories keep", async () => {
  const { store, data, id } = await inn();
  store.sync = async () => {
    const item = store.items.get(id)!;
    if (item.state !== "open") throw new Error("not open");
    store.items.set(id, { ...item, content: { ...(item.content as object), name: "Marta the Bold" } });
  };
  await removeOriginal(data, id);
  const versions = versionsIn(store.items);
  expect(versions).toHaveLength(1);
  expect(JSON.stringify(versions)).toContain("Marta the Bold");
});

test("it gives up and deletes nothing if stories keep arriving", async () => {
  const { story, store, data, id } = await inn();
  store.sync = async () => void arrives(store.items, story.id);
  const error = await removeOriginal(data, id).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(StillArriving);
  expect(whyNotRemoved(error)).toContain("still arriving");
  expect(store.items.has(id)).toBe(true);
});
