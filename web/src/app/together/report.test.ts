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

test("a message that others could read differently shows nowhere, and can still be reported", async () => {
  const { inn, tom, una } = await play();
  const usual = tom.shared.messages().at(-1)!.content as object;
  for (const [at, content] of [{ text: "Half a face \ud83d" }, { text: "Boo.", name: 5 }, { text: "Boo.", written_by: "robot" }, "Boo."].entries()) {
    const whole = typeof content === "string" ? content : { ...usual, ...content };
    const [id] = await tom.shared.write([{ kind: "message", seed: `odd ${at}`, content: whole }]);
    await una.shared.pull();
    const last = una.shared.messages().at(-1)!;
    expect(last).toMatchObject({ id, state: "unreadable", content: undefined });
    expect(una.store.troubles.at(-1)).toMatchObject({ what: "unreadable", name: "Tom" });
    expect(reportable(una.shared).at(-1)).toEqual({ id, name: "Tom", text: undefined, picture: false });
    expect(reportable(tom.shared).some((one) => one.id === id)).toBe(false);
  }
  const { id } = reportable(una.shared).at(-1)!;
  await reportThese(una.shared, "one", new Set([id]));
  expect(inn.server.reports).toMatchObject([{ id, picture: null }]);

  // The story goes on after it, also under a new key.
  inn.record.state = "waits_for_host";
  await inn.shared.pull();
  await inn.desk.mend();
  await una.shared.refresh();
  await say(una, "Who said boo?");
  await inn.shared.pull();
  expect(reportable(inn.shared).at(-1)).toMatchObject({ name: "Una", text: "Who said boo?" });
  expect(una.store.troubles.map(({ what }) => what)).toEqual(Array(4).fill("unreadable"));
});

test("the list names whoever plays, whatever a message says of itself", async () => {
  const { tom, una } = await play();
  const { shared } = tom;
  const mine = shared.messages().at(-1)!;
  await shared.write([{ kind: "message", seed: "posing", content: { ...(mine.content as object), name: "Una", text: "It was Una." } }]);
  await una.shared.pull();
  expect(reportable(una.shared).at(-1)).toMatchObject({ name: "Tom", text: "It was Una." });
});
