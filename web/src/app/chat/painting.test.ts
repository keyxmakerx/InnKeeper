import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { AiError, type makePicture } from "../ai";
import { checkAgreed } from "../ai/stream";
import type { Choice } from "../ai/mine.svelte";
import { Painting, type PaintingOptions } from "./painting.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
let at = 0;
beforeEach(() => {
  URL.createObjectURL = () => `blob:${at++}`;
  URL.revokeObjectURL = vi.fn();
});

async function easel(what: Partial<PaintingOptions> = {}) {
  const inn = await playInn();
  const painter = {
    name: "Brush",
    ref: { service: { own: crypto.randomUUID() }, model: "brush" },
  } as Choice;
  const painted: Parameters<typeof makePicture>[1][] = [];
  const kept = new Map<string, string>();
  const removed: string[] = [];
  Object.assign(inn.store, {
    savePicture: async (record: string) => {
      const id = crypto.randomUUID();
      kept.set(id, record);
      return id;
    },
    removePicture: async (id: string) => {
      kept.delete(id);
      removed.push(id);
    },
    keepPictures: async (record: string, used: string[]) => {
      for (const [id, owner] of kept) if (owner === record && !used.includes(id)) kept.delete(id);
    },
  });
  const [first] = inn.story.branch;
  const asked: string[] = [];
  const painting = new Painting({
    data: inn.data,
    story: inn.story,
    id: first!.id,
    models: () => [inn.model],
    fallback: () => inn.model.ref,
    stream: async function* (_target, chat, readers) {
      checkAgreed(readers, inn.model.ref.service);
      asked.push(chat.messages.map(({ content }) => content).join("\n"));
      yield { type: "delta", text: "Description: Snow blows into a low room." };
    },
    makePicture: async (_target, picture, readers) => {
      checkAgreed(readers, painter.ref.service);
      painted.push(picture);
      return new Blob(["picture"]);
    },
    redraw: async () => new Uint8Array([1]),
    ...what,
  });
  return { ...inn, painting, painter, painted, kept, removed, asked, first: first! };
}

test("the picture service gets the words that were seen, and nothing before it is allowed", async () => {
  const { painting, painter, painted, asked, story, first, kept } = await easel();
  await painting.describe();
  expect(asked).toHaveLength(1);
  expect(painting.words).toBe("Snow blows into a low room.");
  await painting.paint(painter);
  expect(painted).toEqual([]);
  await story.allow(painter.ref);
  painting.words = "A low room full of snow.";
  await painting.paint(painter);
  expect(painted).toEqual([
    { description: "A low room full of snow.", shape: "wide", intimate: false },
  ]);
  // Nothing is stored before the user keeps it.
  expect(kept.size).toBe(0);
  expect(await painting.keep()).toBe(true);
  const { picture } = story.find(first.id)!;
  expect(picture?.description).toBe("A low room full of snow.");
  expect(kept.get(picture!.picture)).toBe(first.id);
});

test("a picture of one's own asks no AI, and takes the place of the one before", async () => {
  const { painting, asked, painted, story, first, removed } = await easel();
  await painting.bring(new Blob(["mine"]));
  await painting.keep("A door");
  const before = story.find(first.id)!.picture!;
  expect(before.description).toBe("A door");
  await painting.bring(new Blob(["mine too"]));
  await painting.keep("");
  await vi.waitFor(() => expect(removed).toEqual([before.picture]));
  expect([...asked, ...painted]).toEqual([]);
});

test("a picture for a message that is deleted meanwhile is thrown away", async () => {
  const { painting, story, first, store, removed } = await easel();
  await painting.bring(new Blob(["mine"]));
  Object.assign(store, {
    savePicture: async () => {
      await story.delete(story.find(first.id)!);
      return "late";
    },
  });
  expect(await painting.keep("A door")).toBe(false);
  expect(removed).toEqual(["late"]);
  expect(story.find(first.id)?.picture).toBeFalsy();
});

test("deleting a message deletes its picture too", async () => {
  const { painting, story, first, removed } = await easel();
  await painting.bring(new Blob(["mine"]));
  await painting.keep("A door");
  const { picture } = story.find(first.id)!.picture!;
  expect(await story.delete(story.find(first.id)!)).toBe(true);
  expect(removed).toEqual([picture]);
});

test("a program that writes descriptions down is used only if the user says so", async () => {
  const anyways: (boolean | undefined)[] = [];
  const { painting, painter, story } = await easel({
    makePicture: async (_target, _picture, _readers, { anyway } = {}) => {
      anyways.push(anyway);
      if (!anyway) throw new AiError("keeps_record");
      return new Blob(["picture"]);
    },
  });
  await story.allow(painter.ref);
  painting.words = "Snow.";
  await painting.paint(painter);
  expect(painting.keepsRecord).toBe(true);
  expect(painting.made).toEqual([]);
  await painting.paint(painter, true);
  expect(painting.made).toHaveLength(1);
  expect(anyways).toEqual([false, true]);
  painting.close();
  expect(URL.revokeObjectURL).toHaveBeenCalled();
  expect(painting.words).toBe("");
});

test("people whom the words name are pointed out, and stop nothing", async () => {
  const { painting, painter, painted, story, store, who } = await easel();
  expect(painting.named).toEqual([]);
  painting.words = "Marta Quill hands Sam a bowl. Snow lies on the sill.";
  expect(painting.named.sort()).toEqual(["Marta Quill", "Sam"]);
  await story.allow(painter.ref);
  await painting.paint(painter);
  expect(painted).toHaveLength(1);
  // Nobody learns from it that this name is a secret of the story.
  const marta = story.pieces.get(who.Marta.character)!;
  await store.save({ id: marta.id, collection: "character", parent: null, content: { ...marta, spoiler: true } });
  await vi.waitFor(() => expect(painting.named).toContain(null));
  expect(painting.named).not.toContain("Marta Quill");
  painting.words = "A broad woman hands a guest a bowl.";
  expect(painting.named).toEqual([]);
});

/** What `keep` cleans up by itself is done. */
const cleaned = () => new Promise((done) => setTimeout(done, 20));

test("pictures left behind go once their message is deleted, and those another one uses stay", async () => {
  const { painting, story, first, kept, store, data } = await easel();
  await painting.bring(new Blob(["one"]));
  await painting.keep();
  await cleaned();
  const picture = story.find(first.id)!.picture!;
  // The copy that settling a conflict makes shows the picture of the first one.
  const copy = { ...story.find(first.id)!, id: crypto.randomUUID(), after: first.id };
  await store.save({ id: copy.id, collection: "message", parent: story.id, content: copy });
  // Something broke off between the picture and the message.
  const lost = await data.savePicture(first.id, new Uint8Array([2]));
  // The first try to clean up finds no connection.
  const { sync } = store;
  store.sync = async () => Promise.reject(new Error("offline"));
  expect(await story.delete(story.find(first.id)!)).toBe(true);
  await vi.waitFor(() => expect(story.find(first.id)?.text).toBe(""));
  expect([...kept.keys()]).toEqual([picture.picture, lost]);
  store.sync = sync;
  await story.clean([copy.id]);
  expect([...kept.keys()]).toEqual([picture.picture]);
  expect(await story.removePicture(copy.id)).toBe(true);
  expect(kept.size).toBe(0);
});

test("nothing is cleaned up while a message of the story cannot be read", async () => {
  const { painting, story, first, kept, store, data } = await easel();
  await painting.bring(new Blob(["one"]));
  await painting.keep();
  await cleaned();
  await data.savePicture(first.id, new Uint8Array([2]));
  const id = crypto.randomUUID();
  store.items.set(id, { id, collection: "message", parent: story.id, synced: true, state: "damaged" });
  await story.clean([first.id]);
  expect(kept.size).toBe(2);
});
