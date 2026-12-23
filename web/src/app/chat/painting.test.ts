import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { NotAdjusted } from "../../ui/readers";
import { AiError, explain } from "../ai";
import { checkAgreed } from "../ai/stream";
import { newPiece } from "../../engine";
import { namingOf } from "../characters/story/values";
import { describeMoment, everybodyIn, keepWithMessage } from "./painting";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

async function easel() {
  const inn = await playInn();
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
  const { story, data } = inn;
  const keep = (words = "") => keepWithMessage(data, story, first!.id, new Uint8Array([1]), words);
  return { ...inn, keep, kept, removed, first: first! };
}

test("an AI that may read the story describes the moment, or says why not", async () => {
  const { story, first, model } = await easel();
  const asked: string[] = [];
  const describe = (says: string | Error) =>
    describeMoment(
      story,
      first.id,
      model,
      async function* (_target, chat, readers) {
        checkAgreed(readers, model.ref.service);
        asked.push(chat.messages.map(({ content }) => content).join("\n"));
        if (says instanceof Error) throw says;
        yield { type: "delta", text: says };
      },
      new AbortController().signal,
    );
  expect(await describe("Description: Snow blows into a low room.")).toBe("Snow blows into a low room.");
  expect(asked).toHaveLength(1);
  await expect(describe("")).rejects.toThrow(NotAdjusted);
  await expect(describe(new AiError("interrupted"))).rejects.toThrow(explain("interrupted"));
  await story.disallow(model.ref.service);
  await expect(describe("Snow.")).rejects.toThrow(NotAdjusted);
  expect(asked).toHaveLength(3);
});

test("no description is asked for while nobody knows what a change of the person's own says", async () => {
  const { story, first, model, store } = await easel();
  const id = crypto.randomUUID();
  store.items.set(id, { id, collection: "own", parent: story.id, synced: true, state: "damaged" });
  await story.open();
  expect(story.unsure).toBe(true);
  const ask = vi.fn(async function* () {
    yield { type: "delta" as const, text: "Description: Snow." };
  });
  const describe = () =>
    describeMoment(story, first.id, model, ask, new AbortController().signal);
  await expect(describe()).rejects.toThrow("does not open");
  expect(ask).not.toHaveBeenCalled();
  story.goOnWithout();
  expect(await describe()).toBe("Snow.");
});

test("a picture takes the place of the one before", async () => {
  const { keep, story, first, kept, removed } = await easel();
  await keep(" A door ");
  const before = story.find(first.id)!.picture!;
  expect(before.description).toBe("A door");
  expect(kept.get(before.picture)).toBe(first.id);
  await keep();
  await vi.waitFor(() => expect(removed).toEqual([before.picture]));
});

test("a picture for a message that is deleted meanwhile is thrown away", async () => {
  const { keep, story, first, store, removed } = await easel();
  Object.assign(store, {
    savePicture: async () => {
      await story.delete(story.find(first.id)!);
      return "late";
    },
  });
  await expect(keep("A door")).rejects.toThrow();
  expect(removed).toEqual(["late"]);
  expect(story.find(first.id)?.picture).toBeFalsy();
});

test("deleting a message deletes its picture too", async () => {
  const { keep, story, first, removed } = await easel();
  await keep("A door");
  const { picture } = story.find(first.id)!.picture!;
  expect(await story.delete(story.find(first.id)!)).toBe(true);
  expect(removed).toEqual([picture]);
});

test("names of everyone in the story are looked for, also of people in its lore", async () => {
  const { story, who } = await easel();
  const ferryman = { ...newPiece({ built_in: "person" }, []), name: "Tolly" };
  const inn = { ...newPiece({ built_in: "place" }, []), name: "Lantern", voice: null };
  story.books = story.books.map((one) => ({ ...one, pieces: [ferryman, inn] }));
  expect(story.books.length).toBeGreaterThan(0);
  const all = everybodyIn(story);
  expect(all.map(({ id }) => id)).toEqual(expect.arrayContaining([who.Marta.character, ferryman.id]));
  expect(all).not.toContain(inn);
  const said = namingOf("Marta and Sam by the snow, and Tolly.", all);
  for (const name of ["Marta Quill", "Sam", "Tolly"]) expect(said).toContain(name);
});

/** What `keep` cleans up by itself is done. */
const cleaned = () => new Promise((done) => setTimeout(done, 20));

test("pictures left behind go once their message is deleted, and those another one uses stay", async () => {
  const { keep, story, first, kept, store, data } = await easel();
  await keep();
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
  const { keep, story, first, kept, store, data } = await easel();
  await keep();
  await cleaned();
  await data.savePicture(first.id, new Uint8Array([2]));
  const id = crypto.randomUUID();
  store.items.set(id, { id, collection: "message", parent: story.id, synced: true, state: "damaged" });
  await story.clean([first.id]);
  expect(kept.size).toBe(2);
});
