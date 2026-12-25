import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { type Answer, playInn, pretendData } from "./testing";
import { inWords, Waits, waitsIn } from "./waits";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const model = { service: { own: "s" }, model: "m" } as unknown as Parameters<Waits["last"]>[0];

test("a wait is usual after two of them, and thinking counts by itself", () => {
  const waits = new Waits();
  waits.add(model, "no", 5000);
  expect([waits.usual(model, "no"), waits.last(model)]).toEqual([undefined, 5000]);
  waits.add(model, "by_itself", 30_000);
  waits.add(model, "by_itself", 20_000);
  expect([waits.usual(model, "no"), waits.usual(model, "by_itself")]).toEqual([undefined, 30_000]);
  expect(waits.last(model)).toBe(20_000);
  // One that took very long changes little, and old ones are forgotten.
  for (const ms of [6000, 90_000, 6000, 6000, 6000, 7000]) waits.add(model, "no", ms);
  expect(waits.usual(model, "no")).toBe(6000);
});

test("it is told in round words, and a short one not at all", () => {
  const told = [3900, 4200, 12_400, 26_000, 58_000, 89_000, 130_000].map(inWords);
  expect(told).toEqual([undefined, "4 seconds", "10 seconds", "25 seconds", "a minute", "a minute", "2 minutes"]);
});

test("the times are gone once the vault locks", () => {
  const { data, store } = pretendData();
  const waits = waitsIn(data);
  waits.add(model, "no", 5000);
  expect(waitsIn(data)).toBe(waits);
  store.close();
  expect(waits.last(model)).toBe(0);
});

// In a story

const after = (ms: number): Answer => ({
  waits: new Promise((done) => setTimeout(() => done("The rain drums on the old roof."), ms)),
});

async function begin() {
  const inn = await playInn();
  const { playing, answers, story } = inn;
  await story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  /** Sends a message. */
  const say = async (text: string, answer: Answer) => {
    answers.push(answer);
    playing.draft = text;
    const sent = playing.send(undefined);
    await later(200);
    await sent;
  };
  return { ...inn, say };
}

test("the user's message stays until the answer has words, and typing does not hold that", async () => {
  const { playing, story, say } = await begin();
  await say("Good evening.", after(9000));
  expect(playing.writing).toMatchObject({ coming: true, first: true, text: "" });
  expect(playing.upNext).toEqual(playing.writing!.from);
  // Not known yet.
  expect(playing.writing!.usual).toBeUndefined();
  playing.draft = "And";
  playing.hold();
  await later(9000);
  expect(playing.coming).toBeUndefined();
  expect(story.branch.at(-1)!.text).toContain("The rain drums");
});

test("it says how long a model usually takes, and once that it takes longer", async () => {
  const { playing, say } = await begin();
  await say("One.", after(8000));
  await later(9000);
  await say("Two.", after(8000));
  expect(playing.writing!.usual).toBeUndefined();
  await later(9000);
  await say("Three.", after(40_000));
  expect(inWords(playing.writing!.usual!)).toBe("8 seconds");
  await later(14_000);
  expect(playing.writing!.late).toBeUndefined();
  await later(3000);
  expect(playing.writing!.late).toBe(true);
  await later(40_000);
  expect(playing.writing).toBeUndefined();
});

test("whoever is picked meanwhile answers instead", async () => {
  const { playing, story, answers, say } = await begin();
  await say("Good evening.", "never");
  answers.push("The wind howls around the house and finds every gap in the shutters.");
  playing.call("narrator");
  await later(1000);
  expect(story.branch.at(-1)).toMatchObject({ from: "narrator" });
  expect(story.branch.filter(({ from }) => from !== "narrator" && !("persona" in (from as object)))).toEqual([]);
});

test("Stop takes back an answer that has no words yet", async () => {
  const { playing, story, say } = await begin();
  await say("Good evening.", "never");
  const stopped = playing.stop();
  await later(100);
  await stopped;
  expect([playing.writing, playing.stretch, playing.failure]).toEqual([undefined, undefined, undefined]);
  expect(story.branch.at(-1)!.text).toBe("Good evening.");
});
