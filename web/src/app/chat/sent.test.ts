import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Part } from "../../engine/types/Part";
import type { Sent } from "../../engine/types/Sent";
import type { Audience } from "../../protocol/Audience";
import { asTuned, LESS_IN_MIND, MORE_IN_MIND } from "./models";
import { explainRequest, wholeText } from "./sent";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

type Inn = Awaited<ReturnType<typeof playInn>>;
const look = ({ playing }: Inn, voice: Audience, spoilers = false) => {
  const preview = playing.preview(voice);
  if (preview === "no_model") throw new Error(preview);
  return { ...explainRequest(preview, voice, spoilers), text: wholeText(preview) };
};

test("what is shown is what is then sent, and looking sends nothing", async () => {
  const inn = await playInn(["Evening."]);
  await inn.story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  inn.playing.draft = "Hello, Marta.";
  const sent = inn.playing.send(undefined);
  await vi.advanceTimersByTimeAsync(3000);
  await sent;
  const before = inn.asked.length;
  const { parts, text } = look(inn, inn.who.Marta);
  expect(inn.asked).toHaveLength(before);
  expect(parts.find(({ name }) => name === "Messages")?.from).toBe("All 3, word for word");
  inn.playing.call(inn.who.Marta);
  await vi.advanceTimersByTimeAsync(3000);
  const words = (all: string) => all.replaceAll(/\s+/g, " ").trim();
  // The seed only decides between lore that comes up now and then.
  expect(words(inn.asked.at(-1)!)).toBe(words(text));
});

test("what the user has set for a model holds for its replies", async () => {
  const inn = await playInn(["Evening."]);
  await inn.story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  inn.tuning.own = { temperature: 0.4, max_tokens: 300, stop: ["THE END"] };
  inn.playing.call(inn.who.Marta);
  await vi.advanceTimersByTimeAsync(3000);
  expect(inn.params[0]).toMatchObject({ temperature: 0.4, max_tokens: 300 });
  // A service may take only the first few.
  expect(inn.params[0]?.stop?.[0]).toBe("THE END");
  expect(inn.params[0]?.stop?.length).toBeGreaterThan(1);
});

test("a model reads as much as the user allows, and never more than it can", async () => {
  const inn = await playInn();
  const room = (set: number | null, known: number | null) => {
    inn.model.context_tokens = known;
    inn.tuning.own = { context_tokens: set };
    const preview = inn.playing.preview(inn.who.Marta);
    return preview === "no_model" ? undefined : preview.room;
  };
  expect(room(null, null)).toBe(16_000);
  expect(room(32_000, null)).toBe(32_000);
  expect(room(4096, 16_000)).toBe(4096);
  expect(room(32_000, 16_000)).toBe(16_000);
  expect(asTuned({ ...inn.model, context_tokens: null }, { context_tokens: 4096 }).context_tokens).toBe(4096);
  expect(asTuned({ ...inn.model, context_tokens: 2048 }, { context_tokens: 4096 }).context_tokens).toBe(2048);
});

test("a story that keeps more or less in mind sends that, but never more than a model can read", async () => {
  const inn = await playInn();
  const room = (known: number | null, own: number | null = null) => {
    inn.model.context_tokens = known;
    inn.tuning.own = own === null ? null : { context_tokens: own };
    const preview = inn.playing.preview(inn.who.Marta);
    return preview === "no_model" ? undefined : preview.room;
  };
  expect(room(128_000)).toBe(16_000);
  const keep = (context_tokens: number) =>
    inn.playing.story.trySave([], (now) => ({
      ...now,
      voice: { ...now.voice, settings: { ...now.voice.settings, context_tokens } },
    }));
  await keep(LESS_IN_MIND);
  expect(room(128_000)).toBe(10_000);
  expect(room(8_000)).toBe(8_000);
  expect(room(128_000, 6_000)).toBe(6_000);
  await keep(MORE_IN_MIND);
  expect(room(128_000)).toBe(24_000);
  expect(room(12_000)).toBe(12_000);
  expect(room(128_000, 12_000)).toBe(24_000);
  // Nobody says how much it reads: a service on the internet, one at home, one the user knows.
  expect(room(null)).toBe(24_000);
  expect(room(null, 12_000)).toBe(12_000);
  expect(room(null, 60_000)).toBe(24_000);
  inn.model.target = { own: { base_url: "http://localhost:11434/v1" } } as typeof inn.model.target;
  expect(room(null)).toBe(8192);
  expect(inn.playing.readersOf(inn.playing.story.saved!).every(({ reads }) => reads === 8192)).toBe(true);
});

test("it says how much of the chat goes along, and how much no longer does", async () => {
  const inn = await playInn(Array.from({ length: 9 }, () => "The rain goes on over the quay. ".repeat(20)));
  await inn.story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  const messages = () => look(inn, inn.who.Marta).parts.find(({ name }) => name === "Messages")?.from;
  expect(messages()).toBe("The only one, word for word");
  for (let at = 0; at < 9; at += 1) {
    inn.playing.draft = `And then, Marta? Night ${at}.`;
    const sent = inn.playing.send(undefined);
    await vi.advanceTimersByTimeAsync(3000);
    await sent;
  }
  expect(messages()).toBe("All 19, word for word");
  inn.model.context_tokens = 4096;
  const [, kept, all] = /^The newest (\d+) of (\d+), word for word$/.exec(messages() ?? "") ?? [];
  expect(all).toBe("19");
  const { left } = look(inn, inn.who.Marta);
  expect(left).toContainEqual(expect.objectContaining({ name: `Messages, ${19 - Number(kept)} messages`, why: "There was no room." }));
});

test("it does not say that all goes along where a voice may not read some of it", async () => {
  const inn = await playInn();
  const preview = inn.playing.preview(inn.who.Marta);
  if (preview === "no_model") throw new Error(preview);
  const left = (count: number, sent: Sent) =>
    ({ what: "messages", id: null, title: null, count, tokens: 5, sent, text: "" }) as const;
  const messages = (...more: Part[]) => {
    const sent = preview.prompt.parts.map((part) => (part.what === "messages" ? { ...part, count: 3 } : part));
    const prompt = { ...preview.prompt, parts: [...sent, ...more] };
    return explainRequest({ ...preview, prompt }, inn.who.Marta).parts.find(({ name }) => name === "Messages")?.from;
  };
  expect(messages(left(2, "hidden"))).toBe("All 3 that they may read, word for word");
  expect(messages(left(4, "no_room"))).toBe("The newest 3 of 7, word for word");
  expect(messages(left(4, "no_room"), left(9, "not_there"))).toBe("The newest 3 of 7 that they may read, word for word");
});

test("it names what stays out and why, for each voice", async () => {
  const inn = await playInn();
  const { character } = inn.who.Osric;
  const osric = inn.pieces.get(character)!;
  const [first] = osric.sections;
  const secret = { ...first!, id: crypto.randomUUID(), title: "Hides", text: "He took the ring." };
  const content = { ...osric, sections: [...osric.sections, { ...secret, reader: "character" }] };
  await inn.store.saveAll([{ id: character, collection: "character", parent: null, content }]);
  await vi.advanceTimersByTimeAsync(10);
  const marta = look(inn, inn.who.Marta);
  expect(marta.left).toContainEqual(
    expect.objectContaining({ name: `${osric.name}: Hides`, why: "It is not for them to know." }),
  );
  expect(marta.text).not.toContain("He took the ring.");
  expect(look(inn, inn.who.Osric).text).toContain("He took the ring.");
});

test("a spoiler is neither named nor shown until the user asks for it", async () => {
  const inn = await playInn();
  const { character } = inn.who.Osric;
  const osric = inn.pieces.get(character)!;
  const content = { ...osric, spoiler: true };
  await inn.store.saveAll([{ id: character, collection: "character", parent: null, content }]);
  await vi.advanceTimersByTimeAsync(10);
  const told = look(inn, inn.who.Osric);
  expect(told.spoils).toBe(true);
  const shown = (parts: typeof told.parts) => parts.filter(({ from }) => from?.includes("Their own page"));
  const veiled = shown(told.parts);
  expect(veiled.length).toBeGreaterThan(0);
  expect(veiled.every(({ name, text }) => name === "Something marked as a spoiler" && !text)).toBe(true);
  const open = shown(look(inn, inn.who.Osric, true).parts);
  expect(open.every(({ name, text }) => name === osric.name && text)).toBe(true);
});

test("a hint is covered until the user wants to see it", async () => {
  const inn = await playInn();
  const preview = inn.playing.preview(inn.who.Osric);
  if (preview === "no_model") throw new Error(preview);
  const text = "Music from near.";
  const hint = { what: "hint", id: null, title: null, count: 1, tokens: 5, sent: "all", text } as const;
  const parts = [...preview.prompt.parts, hint];
  const with_hint = { ...preview, prompt: { ...preview.prompt, parts } };
  const covered = explainRequest(with_hint, inn.who.Osric);
  expect(covered.spoils).toBe(true);
  expect(JSON.stringify(covered)).not.toMatch(/Music|hint|wish/i);
  expect(explainRequest(with_hint, inn.who.Osric, true).parts.at(-1)).toMatchObject({ text });
});
