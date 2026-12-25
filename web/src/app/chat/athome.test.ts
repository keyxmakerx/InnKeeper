import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Choice } from "../ai/mine.svelte";
import { isAtHome } from "./athome";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const at = (base_url: string) => ({ target: { own: { base_url } } }) as Choice;

test("a computer at home is told from a service on the internet", () => {
  for (const home of ["127.0.0.1:8080", "localhost:11434", "192.168.1.5", "10.0.0.2", "nas.local", "ollama:11434", "[fd00::1]"]) {
    expect(isAtHome(at(`http://${home}/v1`)), home).toBe(true);
  }
  for (const away of ["api.example.com", "172.32.0.1", "10.example.com", "11.0.0.1"]) {
    expect(isAtHome(at(`https://${away}/v1`)), away).toBe(false);
  }
});

test("a program at home that hands the text on to a company is not at home", () => {
  const own = { base_url: "http://127.0.0.1:8080/v1", through: "maple" };
  expect(isAtHome({ target: { own } } as Choice)).toBe(false);
});

const home = { base_url: "http://localhost:11434/v1" };
async function say(inn: Awaited<ReturnType<typeof playInn>>, text: string) {
  inn.playing.draft = text;
  const sent = inn.playing.send(undefined);
  await later(1000);
  await sent;
}

test("at home, the Ledger waits until it has been quiet for a while", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]", "Aye.\n[Next: Sam]"]);
  Object.assign(inn.model.target, { own: home });
  await say(inn, "Hello.");
  await later(15_000);
  expect(inn.read).toHaveLength(0);
  await say(inn, "Anyone?");
  await later(15_000);
  expect(inn.read).toHaveLength(0);
  await later(6000);
  expect(inn.read.length).toBeGreaterThan(0);
});

test("at home, a reply ends what the Ledger was asked, and it is asked again with less", async () => {
  const inn = await playInn(Array.from({ length: 4 }, (_, one) => `Hm ${one}.\n[Next: Sam]`));
  Object.assign(inn.model.target, { own: home });
  let ended = 0;
  const { ledger } = inn.playing;
  const { stream } = ledger["options"];
  ledger["options"].stream = async function* (_target, _chat, _readers, signal) {
    await new Promise((_, fail) =>
      signal!.addEventListener("abort", () => {
        ended += 1;
        fail(signal!.reason);
      }),
    );
  };
  await say(inn, "Hello.");
  await later(21_000);
  await say(inn, "Anyone?");
  expect(ended).toBe(1);
  expect(inn.asked).toHaveLength(2);
  await later(21_000);
  await say(inn, "Still nobody?");
  expect(ended).toBe(2);
  expect(ledger["interrupted"]).toBe(2);
  ledger["options"].stream = stream;
  await later(21_000);
  expect(inn.read.join()).toContain("Still nobody?");
  expect(ledger["interrupted"]).toBe(0);
});

/** Plays without a quiet moment until a reply has to wait for memory. */
async function playOn(inn: Awaited<ReturnType<typeof playInn>>) {
  const { playing } = inn;
  for (let count = 0; count < 60; count += 1) {
    await say(inn, `${count}: ${"The snow lies deep on the road over the pass. ".repeat(12)}`);
    if (playing.catchingUp) return;
  }
  throw new Error("Memory never got its turn.");
}

/** Holds what memory asks until it is let go. */
function holdMemory({ playing }: Awaited<ReturnType<typeof playInn>>) {
  const options = playing.memory["options"];
  const { stream } = options;
  let go = () => {};
  options.stream = async function* (target, chat, readers, signal) {
    await new Promise<void>((done, fail) => {
      go = done;
      signal!.addEventListener("abort", () => fail(signal!.reason));
    });
    yield* stream(target, chat, readers, signal);
  };
  return () => go();
}

async function busyEvening() {
  const inn = await playInn(Array.from({ length: 100 }, (_, one) => `Hm ${one}.\n[Next: Sam]`));
  Object.assign(inn.model.target, { own: home });
  // One reply follows each message, whoever writes it.
  await inn.story.save([], (now) => ({
    ...now,
    narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_asked" as const } } },
  }));
  const letGo = holdMemory(inn);
  return { inn, letGo };
}

test("at home, a reply waits for memory once unread messages drop out of the prompt", async () => {
  const { inn, letGo } = await busyEvening();
  await playOn(inn);
  const { asked, playing, remembering, read } = inn;
  expect(playing.overflows).toBe(true);
  const before = asked.length;
  await later(30_000);
  expect(asked).toHaveLength(before);
  letGo();
  await later(1000);
  expect(remembering).toHaveLength(1);
  expect(playing.memory.shown().length).toBeGreaterThan(0);
  expect(asked).toHaveLength(before + 1);
  expect(playing.catchingUp).toBeUndefined();
  // The Ledger has no such exception.
  expect(read).toHaveLength(0);
});

test("with \"Answer first\" the reply comes at once, and the next nine do not wait either", async () => {
  const { inn } = await busyEvening();
  await playOn(inn);
  const { asked, playing, remembering } = inn;
  const before = asked.length;
  playing.answerFirst();
  await later(1000);
  expect(asked).toHaveLength(before + 1);
  for (let count = 1; count < 10; count += 1) {
    await say(inn, "And then?");
    expect(playing.catchingUp).toBeUndefined();
    expect(asked).toHaveLength(before + 1 + count);
  }
  await say(inn, "And then?");
  expect(playing.catchingUp).toBeDefined();
  expect(remembering).toHaveLength(0);
});

test("writing on while memory catches up does not use up its turn", async () => {
  const { inn } = await busyEvening();
  await playOn(inn);
  const before = inn.asked.length;
  await say(inn, "Wait.");
  expect(inn.playing.catchingUp).toBeDefined();
  await inn.playing.stop();
  expect(inn.playing.catchingUp).toBeUndefined();
  expect(inn.asked).toHaveLength(before);
});

test("a service on the internet never makes a reply wait for memory", async () => {
  const { inn } = await busyEvening();
  Object.assign(inn.model.target, { own: { base_url: "https://api.example.com/v1" } });
  await expect(playOn(inn)).rejects.toThrow("never got its turn");
});

/** They talk among themselves until so many replies are there, or the Ledger's turn comes. */
async function talkOn({ playing, asked }: Awaited<ReturnType<typeof playInn>>, most: number) {
  for (let count = 0; count < 400 && asked.length < most && !playing.catchingUp; count += 1) {
    // They come to rest after a few replies, and are asked to go on.
    if (!playing.stretch) playing.talk();
    await later(500);
  }
}

test("at home, a long talk waits for the Ledger before its first messages are too old for it", async () => {
  const inn = await playInn(Array.from({ length: 60 }, (_, one) => `Hm ${one}.`));
  Object.assign(inn.model.target, { own: home });
  const { ledger } = inn.playing;
  const { stream } = ledger["options"];
  let go = () => {};
  ledger["options"].stream = async function* (...given) {
    await new Promise<void>((done) => (go = done));
    yield* stream(...given);
  };
  await talkOn(inn, 40);
  const before = inn.asked.length;
  expect(before).toBeLessThanOrEqual(15);
  expect(inn.playing.catchingUp).toBeDefined();
  await later(20_000);
  expect(inn.asked).toHaveLength(before);
  go();
  await later(5000);
  expect(inn.read).toHaveLength(1);
  expect(inn.read[0]).toContain("Hm 0.");
  expect(inn.playing.catchingUp).toBeUndefined();
  expect(inn.asked.length).toBeGreaterThan(before);
});

test("a talk through a service on the internet does not wait for the Ledger", async () => {
  const inn = await playInn(Array.from({ length: 60 }, (_, one) => `Hm ${one}.`));
  await talkOn(inn, 25);
  expect(inn.playing.catchingUp).toBeUndefined();
  expect(inn.asked.length).toBeGreaterThanOrEqual(25);
  // It reads beside them.
  expect(inn.read.length).toBeGreaterThan(0);
});
