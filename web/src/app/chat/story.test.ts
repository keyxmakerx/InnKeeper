import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Draft } from "../data";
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
