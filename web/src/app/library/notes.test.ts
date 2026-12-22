import { expect, test } from "vitest";
import type { Data, Draft, Item } from "../data";
import { dropLink, type Link, readNotes, saveChoices, saveLink, saveTaken } from "./notes";

const NONE = { given: {}, used: 0 };

/** A store that only remembers. */
function memory(...start: unknown[]) {
  const all = new Map<string, Item>();
  let last = 0;
  const save = async ({ id = `id-${++last}`, collection, content }: Draft) => {
    all.set(id, { id, collection, parent: null, synced: true, state: "open", content });
    return id;
  };
  for (const content of start) void save({ collection: "settings", content });
  const records = {
    list: async (collection: string) => [...all.values()].filter((one) => one.collection === collection),
    save,
    saveAll: async (drafts: Draft[]) => Promise.all(drafts.map(save)),
    remove: async (id: string) => void all.delete(id),
  } as unknown as Pick<Data, "list" | "save" | "saveAll" | "remove">;
  return { all, records };
}

const link = (item: string): Link => ({
  item,
  source: { kind: "character", id: "private" },
  books: [],
  numbers: { given: {}, used: 0 },
  pictures: {},
  words: {},
});

test("choices are kept once, beside the settings of others", async () => {
  const { all, records } = memory({ about: "ai", default_model: null });
  expect((await readNotes(records)).choices).toEqual({ nsfw: false, edge: false, hidden: [] });
  await saveChoices(records, { nsfw: true, edge: false, hidden: [] });
  await saveChoices(records, { nsfw: true, edge: false, hidden: ["dread"] });
  expect((await readNotes(records)).choices).toEqual({ nsfw: true, edge: false, hidden: ["dread"] });
  expect(all.size).toBe(2);
});

test("choices from two devices hide what either hides", async () => {
  const { all, records } = memory(
    { about: "library_choices", nsfw: true, edge: true, hidden: ["dread"] },
    { about: "library_choices", nsfw: true, edge: false, hidden: ["spiders"] },
    // One that says nothing turns nothing on.
  );
  const { choices } = await readNotes(records);
  expect(choices).toEqual({ nsfw: true, edge: false, hidden: ["dread", "spiders"] });
  await saveChoices(records, choices);
  expect(all.size).toBe(1);
});

test("one link and one copy are kept for each item", async () => {
  const { all, records } = memory();
  await saveLink(records, link("a"));
  await saveLink(records, { ...link("a"), books: ["book"] });
  await saveLink(records, link("b"));
  await saveTaken(records, { item: "a", revision: 1, passed: 1, record: "old", numbers: NONE });
  await saveTaken(records, { item: "a", revision: 2, passed: 2, record: "new", numbers: NONE });
  const notes = await readNotes(records);
  expect(notes.links.map(({ item, books }) => [item, books])).toEqual([
    ["a", ["book"]],
    ["b", []],
  ]);
  expect(notes.taken).toMatchObject([{ item: "a", revision: 2, record: "new" }]);
  await dropLink(records, "a");
  expect((await readNotes(records)).links).toHaveLength(1);
  expect(all.size).toBe(2);
});
