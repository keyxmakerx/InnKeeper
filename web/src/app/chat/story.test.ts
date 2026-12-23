import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Draft, Item } from "../data";
import { Story } from "./story.svelte";
import { playInn, pretendData } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** The inn story as another device has it, and a device that has nothing. */
async function newDevice() {
  const { store, story, who } = await playInn();
  const records = [...store.items.values()] as Draft[];
  const { store: here, data } = pretendData();
  return { id: story.id, records, here, data, who, length: story.branch.length };
}

test("a story that has not arrived yet is asked for before it is called gone", async () => {
  const { id, records, here, data, length } = await newDevice();
  here.sync = async () => void (await here.saveAll(records));
  const story = new Story(data, id);
  await story.open();
  expect(story.state).toBe("open");
  expect(story.branch).toHaveLength(length);
  expect(story.pieces.size).toBe(4);

  const other = new Story(pretendData().data, id);
  await other.open();
  expect(other.state).toBe("gone");
});

test("without a connection it says so, and opens once the story is here", async () => {
  const { id, records, here, data } = await newDevice();
  here.sync = () => Promise.reject(new Error("offline"));
  const story = new Story(data, id);
  await story.open();
  expect(story.state).toBe("unknown");
  await here.saveAll(records);
  await vi.waitFor(() => expect(story.state).toBe("open"));
});

test("people and lore that arrive after the story are taken in", async () => {
  const { id, records, here, data, who } = await newDevice();
  const isLate = (one: Draft) =>
    one.id === who.Marta.character || one.collection === "lorebook" || one.collection === "lore";
  const late = records.filter(isLate);
  await here.saveAll(records.filter((one) => !isLate(one)));
  const story = new Story(data, id);
  await story.open();
  expect(story.pieces.size).toBe(3);
  for (const one of late) await here.saveAll([one]);
  await vi.waitFor(() => expect(story.pieces.size).toBe(4));
  const lore = late.filter(({ collection }) => collection === "lore");
  expect(lore.length).toBeGreaterThan(0);
  await vi.waitFor(() =>
    expect(story.books.flatMap(({ pieces }) => pieces)).toHaveLength(lore.length),
  );
  expect(story.nameOf(who.Marta)).toBe("Marta Quill");
});

test("two pages with the same story open do not save over each other", async () => {
  const { data, story, store } = await playInn();
  const beside = new Story(data, story.id);
  await beside.open();
  // The first is slow, and the second begins meanwhile.
  const { saveAll } = store;
  store.saveAll = async (drafts) => {
    await new Promise((done) => setTimeout(done, 5));
    return saveAll(drafts);
  };
  await Promise.all([
    story.save([], (now) => ({ ...now, stamps: "background" })),
    beside.save([], (now) => ({ ...now, map: { ...now.map, on: true } })),
    story.save([], (now) => ({ ...now, talk: { ...now.talk, limit: 9 } })),
  ]);
  const { content } = store.items.get(story.id) as unknown as { content: typeof story.saved };
  expect(content).toMatchObject({ stamps: "background", map: { on: true }, talk: { limit: 9 } });
});

test("it says so if the limits of one's own persona cannot be read", async () => {
  const { id, records, here, data, who } = await newDevice();
  await here.saveAll(records);
  const story = new Story(data, id);
  const breaks = async (piece: string) => {
    const { content, ...rest } = here.items.get(piece) as Draft & { content: { name: string } };
    const item = { ...rest, state: "damaged", last: { name: content.name } } as unknown;
    here.items.set(piece, item as Item);
    await story.open();
    return story.damaged;
  };
  await story.open();
  expect(story.limitsUnknown).toBe(false);
  expect(await breaks(who.Marta.character)).toEqual(["Marta Quill"]);
  expect(story.limitsUnknown).toBe(false);
  expect(await breaks(story.saved!.playing)).toHaveLength(2);
  expect(story.limitsUnknown).toBe(true);
});
