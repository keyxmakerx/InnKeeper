import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Data } from "../data";
import { Story } from "../chat/story.svelte";
import { reportable, reportThese } from "./report";
import { type Guest, type Inn, openInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const bytes = (text: string) => new TextEncoder().encode(text.padEnd(200, "."));

async function say({ shared, store }: Guest, text: string) {
  await shared.pull();
  const story = new Story(store as unknown as Data, store.id);
  await story.open();
  const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
  await story.save([message], (now) => ({ ...now, newest: message.id }));
}

async function play(): Promise<{ inn: Inn; tom: Guest; una: Guest }> {
  const inn = await openInn();
  const [tom, una] = [await inn.join("Tom"), await inn.join("Una")];
  const meet = async () => {
    await inn.shared.pull();
    await inn.store.meet();
  };
  await meet();
  await say(una, "Una hums.");
  await meet();
  const snow = inn.own.message({ from: "narrator", name: "", text: "Snow falls." });
  const picture = { picture: await inn.data.savePicture(snow.id, bytes("Snow")), description: "" };
  await inn.own.save([{ ...snow, picture }], (now) => ({ ...now, newest: snow.id }));
  await meet();
  await say(tom, "Tom listens.");
  return { inn, tom, una };
}

test("somebody picks from what the others wrote, and never from their own", async () => {
  const { inn, tom, una } = await play();
  await una.shared.pull();
  await inn.shared.pull();
  const seen = (one: { shared: Guest["shared"] }) => reportable(one.shared).map(({ name, text, picture }) => [name, text, picture]);
  expect(seen(tom).slice(-2)).toEqual([["Una", "Una hums.", false], ["The narrator", "Snow falls.", true]]);
  expect(seen(una).slice(-2)).toEqual([["The narrator", "Snow falls.", true], ["Tom", "Tom listens.", false]]);
  expect(seen(inn)).toEqual([["Una", "Una hums.", false], ["Tom", "Tom listens.", false]]);
});

test("the picked messages go in the order of the story, each with a key of its own", async () => {
  const { inn, tom } = await play();
  const [hums, snow] = reportable(tom.shared).slice(-2);
  await reportThese(tom.shared, "one", new Set([snow!.id, hums!.id, "nobody's"]));
  const [first, second] = inn.server.reports;
  expect(inn.server.reports.map(({ id, report }) => [id, report])).toEqual([[hums!.id, "one"], [snow!.id, "one"]]);
  expect(first!.picture).toBeNull();
  expect(second!.picture).toMatchObject({ key: expect.any(String), blob: expect.any(String) });
  expect(new Set([first!.key, second!.key, second!.picture!.key]).size).toBe(3);
  // And none of the story’s own keys.
  const sent = JSON.stringify(inn.server.reports);
  for (const { key } of tom.book.now.story_keys) expect(sent).not.toContain(key);
});

test("the words go without a picture that the server has swapped", async () => {
  const { inn, tom } = await play();
  const [id, kept] = [...inn.record.pictures][0]!;
  inn.record.pictures.set(id, { ...kept, blob: kept.blob.map((byte, at) => (at === 150 ? byte ^ 1 : byte)) });
  const snow = reportable(tom.shared).at(-1)!;
  await reportThese(tom.shared, "one", new Set([snow.id]));
  expect(inn.server.reports).toMatchObject([{ id: snow.id, picture: null }]);
});
