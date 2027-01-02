// Replies that are thought about first: the thoughts are nowhere but in the request.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { ReplyEvent, stream } from "../ai";
import { Playing } from "./playing.svelte";
import { playInn } from "./testing";

type Inn = Awaited<ReturnType<typeof playInn>>;
const asksForThoughts = (request: string) => request.includes("<think>");
const texts = ({ story }: Inn) => story.branch.map(({ text }) => text);

async function say({ playing }: Inn) {
  playing.draft = "Hello, Marta.";
  const sent = playing.send(undefined);
  await vi.advanceTimersByTimeAsync(3000);
  await sent;
}

/** The models of two tests must not be taken for the same one. */
let models = 0;
async function thinking(answers: Parameters<typeof playInn>[0]) {
  const inn = await playInn(answers);
  const own = { id: `attic-${models}`, model: "small", base_url: "http://localhost:1/v1", kind: "openai_compatible" };
  Object.assign(inn.model.target, { own });
  await inn.story.save([], (now) => ({ ...now, think_first: true }));
  return inn;
}
beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => {
  models += 1;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => void vi.useRealTimers());

test("nobody is asked to think unless the story says so", async () => {
  const inn = await playInn(["\"Evening.\""]);
  await say(inn);
  expect(inn.asked.some(asksForThoughts)).toBe(false);
});

test("thoughts are never shown, stored or told to anybody", async () => {
  const inn = await thinking([
    "<think>MARKER, I must not say it.</think>Snow lantern kettle.\n[Next: Marta Quill]",
    "<think>MARKER</think>Boots river candle.\n[Next: Marta Quill]",
    "<think>MARKER</think>Chess parcel storm.",
  ]);
  await say(inn);
  inn.playing.call(inn.who.Osric);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(inn.asked.length).toBeGreaterThan(1);
  expect(inn.asked.every(asksForThoughts)).toBe(true);
  expect(texts(inn)).toContain("Snow lantern kettle.");
  const everything = [texts(inn), inn.asked, inn.read, inn.remembering, [...inn.store.items.values()]];
  expect(JSON.stringify(everything)).not.toContain("MARKER");
  // The same room for the words as without.
  expect(inn.params[0]!.max_tokens).toBe(1_800);
});

test.each([
  ["was cut off", "<think>MARKER and"],
  ["ended at a stop word", "<think>MARKER\nSam"],
  ["holds nothing else", "<think>MARKER</think>\n"],
  ["begins with a mark that isn't ours", "<Marta thinks:>\nMARKER\n\n\"Hello.\"\n[Next: Osric]"],
  ["begins with such a mark and goes on for long", `<Marta thinks: ${"MARKER. ".repeat(300)}\n\n"Hello."`],
])("an answer that %s is asked for again without thoughts", async (_, answer) => {
  const inn = await thinking([answer, "\"Evening.\"\n[Next: Sam]"]);
  await say(inn);
  expect(inn.asked.map(asksForThoughts)).toEqual([true, false]);
  expect(texts(inn).at(-1)).toBe("\"Evening.\"");
  expect(JSON.stringify([...inn.store.items.values()])).not.toContain("MARKER");
});

test("thoughts in one mark that isn't ours are taken out, and nothing is asked twice", async () => {
  const inn = await thinking(["<Sam's words are kind, but MARKER.>\n\n\"Evening.\"\n[Next: Sam]"]);
  await say(inn);
  expect(inn.asked.map(asksForThoughts)).toEqual([true]);
  expect(texts(inn).at(-1)).toBe("\"Evening.\"");
  expect(JSON.stringify([...inn.store.items.values()])).not.toContain("MARKER");
});

test("what was put right by hand is told once more when a reply that is written again was only thoughts", async () => {
  const inn = await thinking(["\"Evening.\"\n[Next: Sam]", "<think>MARKER</think>\n", "\"Good night.\"\n[Next: Sam]"]);
  await say(inn);
  await inn.story.correctStamp({ time: "midnight", place: "The attic" });
  void inn.playing.rewrite(inn.story.branch.at(-1)!);
  await vi.advanceTimersByTimeAsync(3000);
  expect(inn.asked.map((request) => request.includes("midnight"))).toEqual([false, true, true]);
  expect(inn.story.branch.at(-1)).toMatchObject({ text: "\"Good night.\"", stamp: { by_hand: true } });
});

test("thoughts whose first mark is missing go away once the second one comes", async () => {
  const inn = await playInn([`${"MARKER, says Teodor. ".repeat(80)}\n[Next: Osric]</think>\n"Evening."\n[Next: Sam]`]);
  await say(inn);
  expect(inn.asked.some(asksForThoughts)).toBe(false);
  expect(texts(inn).at(-1)).toBe("\"Evening.\"");
  expect(JSON.stringify([...inn.store.items.values()])).not.toContain("MARKER");
});

test("what was held back when a reply is stopped is not kept, because it may be thoughts", async () => {
  const inn = await thinking([]);
  const inside = inn.playing as unknown as { stream: typeof stream };
  let isWriting = false;
  inside.stream = async function* (_target, _chat, _readers, signal) {
    yield { type: "delta", text: "MARKER, but I must not say so." } as ReplyEvent;
    isWriting = true;
    await new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  inn.playing.draft = "Hello, Marta.";
  const sent = inn.playing.send(undefined);
  await vi.advanceTimersByTimeAsync(3000);
  expect(isWriting).toBe(true);
  expect(inn.playing.writing?.text).toBe("");
  inn.playing.stop();
  await vi.advanceTimersByTimeAsync(3000);
  await sent;
  expect(texts(inn).at(-1)).toBe("Hello, Marta.");
  expect(JSON.stringify([...inn.store.items.values()])).not.toContain("MARKER");
});

test("a model that thinks by itself gets room for it and no note", async () => {
  const inn = await thinking([]);
  let requests = 0;
  const inside = inn.playing as unknown as { stream: typeof stream };
  const plain = inside.stream;
  inside.stream = async function* (target, chat, readers, signal) {
    const isReply = chat.messages.some(({ content }) => content.includes("Hello, Marta.")) && chat.params?.max_tokens! > 1_000;
    if (!isReply) return yield* plain(target, chat, readers, signal);
    inn.params.push(chat.params!);
    inn.asked.push(chat.messages.map(({ content }) => content).join("\n"));
    yield { type: "reasoning", text: "MARKER" } as ReplyEvent;
    requests += 1;
    // The first time, its thoughts take all there is.
    if (requests === 1) return yield { type: "done", reason: "length" } as ReplyEvent;
    yield { type: "delta", text: "\"Evening.\"\n[Next: Sam]" } as ReplyEvent;
    yield { type: "done", reason: "stop" } as ReplyEvent;
  };
  await say(inn);
  expect(inn.asked.map(asksForThoughts)).toEqual([true, false]);
  expect(inn.params[1]!.max_tokens).toBeGreaterThan(inn.params[0]!.max_tokens!);
  expect(texts(inn).at(-1)).toBe("\"Evening.\"");
  expect(JSON.stringify([...inn.store.items.values()])).not.toContain("MARKER");
});

const FLASH = "phala/deepseek-v4.1-flash-1214-uncensored";
const GLM = "phala/glm-5.3-uncensored";
const QWEN = "phala/qwen4-35b-a3b-uncensored";
test.each([
  // With few thoughts, and room for them, people remember more.
  [FLASH, "character", false, null, undefined, "low", 5_500],
  [FLASH, "character", false, "high", undefined, "high", 9_500],
  [FLASH, "character", true, null, undefined, undefined, 5_500],
  [FLASH, "everyone", false, null, undefined, "low", 5_500],
  [FLASH, "narrator", false, null, true, undefined, 1_500],
  [QWEN, "character", false, null, true, undefined, 1_500],
  [GLM, "character", false, null, undefined, "low", 5_500],
  [GLM, "character", false, "medium", undefined, "medium", 5_500],
  [GLM, "character", true, null, undefined, undefined, 5_500],
  [GLM, "narrator", false, null, undefined, undefined, 5_500],
] as const)("%s as %s: thoughts wanted %s, set to %s", async (name, voice, think_first, set, no, effort, room) => {
  const inn = await thinking(["\"Evening.\"\n[Next: Sam]"]);
  const at = { kind: "openai_compatible", base_url: "https://api.redpill.ai/v1", key: null, no_retention: true };
  const own = { ...at, id: `redpill-${models}`, model: name };
  Object.assign(inn.model.target, { own });
  Object.assign(inn.model, { context_tokens: 100_000 });
  if (set) await inn.story.save([], (now) => ({ ...now, voice: { ...now.voice, settings: { ...now.voice.settings, reasoning_effort: set } } }));
  const style = voice === "everyone" ? "voices_everyone" as const : { beside_cast: { speaks: "first_each_round" as const } };
  await inn.story.save([], (now) => ({ ...now, think_first, narrator: { ...now.narrator, style: voice === "character" ? now.narrator.style : style } }));
  await say(inn);
  expect(inn.asked.some(asksForThoughts)).toBe(false);
  expect(inn.params[0]!.no_thoughts || undefined).toBe(no);
  expect(inn.params[0]!.reasoning_effort ?? undefined).toBe(effort);
  expect(inn.params[0]!.max_tokens).toBe(room);
});

test("thoughts that appeared at reading speed are gone from the screen, also for whoever stops then", async () => {
  const inn = await playInn([]);
  inn.playing.close();
  const playing = new Playing({ ...inn.options, speed: () => 20 });
  await playing.open();
  let goOn = () => {};
  const inside = playing as unknown as { stream: typeof stream };
  inside.stream = async function* (_target, _chat, _readers, signal) {
    yield { type: "delta", text: "MARKER, says nobody. ".repeat(20) } as ReplyEvent;
    await new Promise<void>((done) => (goOn = done));
    yield { type: "delta", text: "</think>\n\"Evening, stranger. Sit down by the fire and dry your boots.\" She smiles" } as ReplyEvent;
    await new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  const seen = () => playing.reading.textOf(playing.writing!.id, playing.writing!.text);
  playing.draft = "Hello, Marta.";
  const sent = playing.send(undefined);
  await vi.advanceTimersByTimeAsync(3000);
  // Nothing tells them from a reply until the mark comes.
  expect(seen()).toContain("MARKER");
  goOn();
  await vi.advanceTimersByTimeAsync(500);
  expect(playing.writing!.text).not.toContain("MARKER");
  expect(seen().trim()).toMatch(/^"Evening/);
  playing.stop();
  await vi.advanceTimersByTimeAsync(3000);
  await sent;
  const { text, ended } = playing.story.branch.at(-1)!;
  expect(text).toMatch(/^"Evening/);
  expect([text.includes("smiles"), ended]).toEqual([false, "interrupted"]);
  expect(JSON.stringify([...inn.store.items.values()])).not.toContain("MARKER");
});
