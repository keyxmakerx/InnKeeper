// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import { EngineError, newPiece, openScene } from "../../engine";
import type { Piece } from "../../protocol/Piece";
import type { Publish } from "../../protocol/Publish";
import { initSync } from "../../wasm/inn_wasm";
import { storyRecords } from "../characters/story/testing";
import { type LibraryApi, LibraryError } from "./api";
import { withPictures } from "./copy";
import {
  asPublish,
  beginsWith,
  keepsNote,
  booksOf,
  draft,
  frontOf,
  type Holdings,
  makersOf,
  type Ready,
  Sender,
  tidy,
  unreadIn,
} from "./publish";
import { entry } from "./testing";

beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});

const PICTURE = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const ITEM = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a13";
const CREATOR = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a12";

const wren = (): Piece => ({ ...newPiece({ built_in: "person" }, []), name: "Wren", picture: PICTURE });

const holdings = (more: Partial<Holdings> = {}): Holdings => ({
  characters: [],
  scenes: [],
  stories: [],
  kinds: [],
  books: [],
  ...more,
});

function ready(piece = wren(), more: Partial<Ready> = {}): Ready {
  const all = holdings({ characters: [piece] });
  return {
    creator: CREATOR,
    level: "sfw",
    themes: [],
    note: "",
    draft: draft({ kind: "character", content: piece }, all, [], {}),
    drawn: new Map([[PICTURE, new Uint8Array([1])]]),
    known: {},
    ...more,
  };
}

/** A server that takes everything, unless a test says otherwise. */
function server(more: Partial<Record<keyof LibraryApi, unknown>> = {}) {
  const sent: Publish[] = [];
  let pictures = 0;
  const api = {
    mine: async () => ({ items: [] }),
    addPicture: vi.fn(async () => ({ id: `3f0c2f0e-0000-4c0e-9a51-0d6c3f0b7a0${++pictures}` })),
    discardPicture: vi.fn(async () => {}),
    publish: async (item: Publish) => {
      sent.push(item);
      return { id: "new", revision: 1 };
    },
    ...more,
  };
  return { api: api as unknown as LibraryApi, sent, calls: api };
}

test("nothing that is sent holds a private id", async () => {
  const records = await storyRecords();
  const of = <T,>(wanted: string) =>
    records.filter(({ collection }) => collection === wanted).map(({ content }) => content as T);
  const lore = records.filter(({ collection }) => collection === "lore");
  const books = of<Holdings["books"][number]["book"]>("lorebook").map((book) => ({
    book,
    pieces: lore.filter(({ parent }) => parent === book.id).map(({ content }) => content as Piece),
  }));
  const story = of<Holdings["stories"][number]["content"]>("chat")[0]!;
  const all = holdings({ characters: of<Piece>("character"), stories: [{ content: story }], books });
  const own = { kind: "story", content: story } as const;
  const ticked = booksOf(own, all).map(({ book }) => book.id);
  expect(ticked.length).toBeGreaterThan(0);

  const made = draft(own, all, ticked, {});
  const { api, sent } = server();
  await new Sender(api).send(ready(wren(), { draft: made }));
  const text = JSON.stringify(sent[0]);
  const ids = JSON.stringify(records).match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g)!;
  for (const id of new Set(ids)) expect(text).not.toContain(id);
  expect(text).toContain("Marta Quill");
  // Whom the user plays is not in it.
  expect(text).not.toContain("wet boots");
  // A lorebook that is not ticked stays behind.
  expect(draft(own, all, [], {}).story.books).toEqual([]);
});

test("a picture that is not uploaded yet never shows its private id", () => {
  expect(JSON.stringify(asPublish(ready()))).not.toContain(PICTURE);
});

test("an update sends only new pictures, and the words that were changed for the library", async () => {
  const { api, sent, calls } = server();
  const old = "3f0c2f0e-1111-4c0e-9a51-0d6c3f0b7a11";
  const before = { entry: entry(ITEM, { revision: 4 }), pictures: [old], story: ready().draft.story, revisions: [] };
  const piece = wren();
  const made = draft({ kind: "character", content: piece }, holdings({ characters: [piece] }), [], {
    summary: "Keeps the lamps",
  });
  await new Sender(api).send(ready(piece, { before, known: { [PICTURE]: old }, note: "A line", draft: made }));
  expect(calls.addPicture).not.toHaveBeenCalled();
  expect(sent[0]).toMatchObject({
    update: { id: ITEM, base_revision: 4 },
    pictures: [old],
    note: "A line",
  });
  expect(frontOf(sent[0]!.story).summary).toBe("Keeps the lamps");
  expect(piece.summary).toBe("");
});

test("an item that would be refused sends no picture", async () => {
  const { api, calls } = server();
  const nobody = { ...wren(), name: "" };
  await expect(new Sender(api).send(ready(nobody))).rejects.toThrow(EngineError);
  expect(calls.addPicture).not.toHaveBeenCalled();
});

test("a lost answer does not publish the same thing twice", async () => {
  let there = false;
  const { api } = server({
    mine: async () => ({ items: there ? [entry("made", { name: "Wren" })] : [] }),
    publish: async () => {
      there = true;
      throw new LibraryError("offline");
    },
  });
  expect(await new Sender(api).send(ready())).toMatchObject({ id: "made", revision: 1 });
});

test("another try uses the pictures that are there, and giving up takes them back", async () => {
  const { api, calls } = server({
    publish: async () => {
      throw new LibraryError("rate_limited");
    },
  });
  const sender = new Sender(api);
  const item = ready();
  await expect(sender.send(item)).rejects.toThrow("rate_limited");
  await expect(sender.send(item)).rejects.toThrow("rate_limited");
  expect(calls.addPicture).toHaveBeenCalledTimes(1);
  await sender.discard();
  expect(calls.discardPicture).toHaveBeenCalledTimes(1);
});

test("ages and names are changed in the readable copy only", () => {
  const piece = { ...wren(), summary: "Waits for Robin.", name: "Robin's friend" };
  const all = holdings({ characters: [piece] });
  const { story } = draft({ kind: "character", content: piece }, all, [], {
    ages: { 1: 34 },
    without: ["Robin"],
  });
  expect(frontOf(story)).toMatchObject({ name: "Robin's friend", summary: "Waits for {{user}}.", age: 34 });
  expect(piece).toMatchObject({ age: null, summary: "Waits for Robin." });
});

test("someone else's hand in it is noticed", () => {
  const piece = { ...wren(), creator: "Ada Fen" };
  expect(makersOf({ kind: "character", content: piece }, holdings(), [])).toEqual(["Ada Fen"]);
  expect(makersOf({ kind: "character", content: wren() }, holdings(), [])).toEqual([]);
});

test("what nobody has read over is asked about, wherever it goes along", async () => {
  const records = await storyRecords();
  const story = records.find(({ collection }) => collection === "chat")!.content as Holdings["stories"][number]["content"];
  const people = records.filter(({ collection }) => collection === "character").map((one) => one.content as Piece);
  const book = records.find(({ collection }) => collection === "lorebook")!.content as Holdings["books"][number]["book"];
  const mark = <T,>(one: T): T => ({ ...one, drafted_from_private: true });
  const books = [{ book: mark(book), pieces: [mark(wren()), wren()] }];
  const characters = people.map((one) => mark({ ...one, voice: one.voice && { ...one.voice, books: [book.id] } }));
  const all = holdings({ characters, stories: [{ content: mark(story) }], books });
  const found = (...given: Parameters<typeof unreadIn>) =>
    unreadIn(...given).map(({ collection, parent }) => [collection, parent]);

  const cast = story.cast.map(() => ["character", null]);
  expect(cast.length).toBeGreaterThan(0);
  expect(found({ kind: "story", content: mark(story) }, all, [])).toEqual([["chat", null], ...cast]);
  const its = [["lorebook", null], ["lore", book.id]];
  expect(found({ kind: "story", content: story }, all, [book.id])).toEqual([...cast, ...its]);
  expect(found({ kind: "lorebook", content: books[0]! }, all, [])).toEqual(its);
  expect(found({ kind: "character", content: characters[0]! }, all, [])).toEqual([["character", null]]);
  expect(found({ kind: "character", content: people[0]! }, all, [])).toEqual([]);
});

test("what a character begins with in the Ledger stays behind and is named", () => {
  const plain = { ...wren(), picture: null };
  const voice = plain.voice!;
  const line = { line: "clothing" as const, now: "A red scarf", secret: true };
  const piece = { ...plain, voice: { ...voice, ledger: { ...voice.ledger, lines: [line] } } };
  const all = holdings({ characters: [piece] });
  expect(beginsWith({ kind: "character", content: plain }, all)).toBe(false);
  expect(beginsWith({ kind: "character", content: piece }, all)).toBe(true);
  expect(JSON.stringify(draft({ kind: "character", content: piece }, all, [], {}))).not.toContain("red scarf");
});

test("the note of a scene stays behind and is named", () => {
  const plain = openScene({ id: crypto.randomUUID(), name: "The Quay" });
  const scene = { ...plain, note: { text: "Slow, and with dry humour.", below: 4 } };
  expect(keepsNote({ kind: "scene", content: plain })).toBe(false);
  expect(keepsNote({ kind: "scene", content: scene })).toBe(true);
  expect(JSON.stringify(draft({ kind: "scene", content: scene }, holdings({ scenes: [scene] }), [], {}))).not.toContain("dry humour");
});

test("themes get the spelling of the library", () => {
  expect(tidy(["Body Horror", "body  horror!", "???"])).toEqual(["body horror"]);
});

test("a copy names only pictures that were saved", () => {
  const scene = {
    picture: "a",
    text: "a",
    page: { blocks: [{ picture: { picture: "a", description: "" } }, { picture: { picture: "b", description: "" } }] },
  };
  const saved = new Map([
    ["a", null],
    ["b", "real"],
  ]);
  expect(withPictures({ ...scene, text: "other" }, saved)).toEqual({
    picture: null,
    text: "other",
    page: { blocks: [{ picture: { picture: "real", description: "" } }] },
  });
});

test("a tie calls somebody what they are called in the library", async () => {
  const book = (await storyRecords()).find(({ collection }) => collection === "lorebook")!.content as Holdings["books"][number]["book"];
  const vera = { ...wren(), name: "Vera" };
  const tie = { id: "00000000-0000-4000-8000-0000000000aa", to: vera.id, name: "Vera", what: "keeper", line: "", reader: "everyone" as const };
  const lamp = { ...wren(), id: "00000000-0000-4000-8000-0000000000ab", name: "The lamp", voice: null, ties: [tie] };
  const voice = { ...vera.voice!, books: [book.id] };
  const all = holdings({ characters: [{ ...vera, voice }], books: [{ book, pieces: [lamp] }] });
  const { story } = draft({ kind: "character", content: { ...vera, voice } }, all, [book.id], { name: "The keeper" });
  expect(story.books[0]?.pieces[0]?.ties?.[0]?.name).toBe("The keeper");
  expect(JSON.stringify(story)).not.toContain("Vera");
});
