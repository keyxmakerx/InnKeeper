import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { Playing } from "../chat/playing.svelte";
import { playInn, pretendData } from "../chat/testing";
import { MOST_TIRED, Tired } from "./tired.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const content = { about: "not_again", form: 1, phrases: [] as unknown[] };
async function open(data: ReturnType<typeof pretendData>["data"]) {
  const tired = new Tired(data);
  await tired.loaded;
  return tired;
}
const stored = async (data: ReturnType<typeof pretendData>["data"]) =>
  (await data.list("settings")).map((one) => (one as { content?: unknown }).content);

test("words go on the list once, come off it, and undo puts them back in their place", async () => {
  const { data } = pretendData();
  const [tired, other] = [await open(data), await open(data)];
  for (const words of ["For you?", "Well, well,", "Let me guess"]) expect(tired.add(words)).toBeUndefined();
  expect(tired.phrases).toEqual(["For you", "Well, well", "Let me guess"]);
  expect(tired.add("FOR YOU!")).toBe("known");
  expect(tired.has("for you?")).toBe(true);
  await vi.waitFor(() => expect(other.phrases).toEqual(tired.phrases));
  tired.remove("well well");
  expect(tired.phrases).toEqual(["For you", "Let me guess"]);
  tired.add("Well, well", 1);
  await vi.waitFor(async () =>
    expect(await stored(data)).toEqual([{ ...content, phrases: ["For you", "Well, well", "Let me guess"] }]),
  );
  tired.close();
  other.close();
  expect(tired.phrases).toEqual([]);
});

test("what can't stand on the list is refused, however it is written", async () => {
  const { data } = pretendData();
  const tired = await open(data);
  expect(tired.add("Well?")).toBe("too_short");
  expect(tired.add("one two three four five six seven eight nine")).toBe("too_long");
  for (const words of ["No, wait", "Not that", "NEVER mind", "Please stop", "Don't go", "I can’t say", "dont go", "Oh no", "Let go of me", "Leave me alone", "Donʼt go"]) {
    expect(tired.add(words), words).toBe("refusal");
  }
  for (let at = 0; at < MOST_TIRED; at++) expect(tired.add(`well ${at}`)).toBeUndefined();
  expect(tired.add("for you")).toBe("full");
  expect(tired.phrases).toHaveLength(MOST_TIRED);
  tired.close();
});

test("an entry that breaks the rules is left out, and the others count", async () => {
  const { data } = pretendData();
  const id = await data.idFor("not_again");
  const many = Array.from({ length: 40 }, (_, at) => `well ${at}`);
  const phrases = [7, null, "", "Hm", "No, wait", "don’t go", "word ".repeat(9), "x".repeat(5000), "For you", "for YOU?", ...many];
  await data.save({ id, collection: "settings", content: { ...content, phrases } });
  const tired = await open(data);
  expect(tired.phrases).toEqual(["For you", ...many.slice(0, MOST_TIRED - 1)]);
  await data.save({ id, collection: "settings", content: { ...content, phrases: "For you" } });
  await vi.waitFor(() => expect(tired.phrases).toEqual([]));
  expect(tired.ready).toBe(true);
  tired.close();
});

test("what a newer InnKeeper wrote is not used, and not written over", async () => {
  const { data } = pretendData();
  const newer = { ...content, form: 2, phrases: ["For you"] };
  await data.save({ id: await data.idFor("not_again"), collection: "settings", content: newer });
  const tired = await open(data);
  expect(tired.phrases).toEqual([]);
  tired.add("Well, well");
  await vi.waitFor(() => expect(tired.unsaved).toBe(true));
  expect(await stored(data)).toEqual([newer]);
  tired.close();
});

test("a list from a copy counts, and becomes one's own with the first change", async () => {
  const { data } = pretendData();
  await data.save({ collection: "settings", content: { ...content, phrases: ["For you"] } });
  const tired = await open(data);
  expect(tired.phrases).toEqual(["For you"]);
  tired.remove("For you");
  await vi.waitFor(async () => expect(await stored(data)).toEqual([content]));
  tired.close();
});

/** What the AI answers, piece by piece, and what stands on the screen meanwhile. */
async function reply(pieces: string, phrases: readonly string[], isShared = false) {
  const inn = await playInn();
  const tired = await open(inn.data);
  for (const one of phrases) tired.add(one);
  await vi.waitFor(async () => expect((await stored(inn.data)).length).toBe(phrases.length ? 1 : 0));
  const playing = new Playing({ ...inn.options, isShared: () => isShared, tired });
  await playing.open();
  inn.answers.push(pieces);
  playing.draft = "Have you got a minute?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.story.branch.filter(({ model }) => model)).not.toEqual([]));
  await vi.waitFor(() => expect(playing.writing).toBeUndefined());
  const line = playing.story.branch.find(({ model }) => model)!;
  const all = { text: line.text, cut: playing.cuts.get(line.id), asked: JSON.stringify(inn.asked), kept: JSON.stringify([...inn.store.items.values()].filter((one) => one.collection !== "settings")) };
  playing.close();
  tired.close();
  return all;
}

test("it is cut from the reply, told in the sheet, and neither stored nor sent", async () => {
  const written = "She looks up. “For you? I’ve got ten.”";
  expect(await reply(written, [])).toMatchObject({ text: written, cut: undefined });
  const { text, cut, asked, kept } = await reply(written, ["For you", "Let me guess"]);
  expect(text).toBe("She looks up. “I’ve got ten.”");
  expect(cut).toEqual(["For you?"]);
  expect(asked).not.toMatch(/for you|let me guess/i);
  expect(kept).not.toMatch(/for you|let me guess/i);
  expect((await reply(written, ["For you"], true)).cut).toEqual(["For you?"]);
  // Nothing brings a no onto the list, and a no in a reply stays.
  expect((await reply("“No, wait. Sit.” “Don’t stop. Listen.”", ["For you"])).text).toBe("“No, wait. Sit.” “Don’t stop. Listen.”");
});
