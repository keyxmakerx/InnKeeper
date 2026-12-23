import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Meaning, type Reader } from "./meaning";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A model for which texts are alike if they begin with the same letter. */
class Pretend implements Reader {
  onmessage: Reader["onmessage"] = null;
  onerror: Reader["onerror"] = null;
  read: string[] = [];
  ended = false;
  fails = false;
  gives = 1;
  constructor(public takes = 10) {}

  postMessage(text: string): void {
    this.read.push(text);
    setTimeout(() => {
      const vector = new Float32Array(26);
      vector[text.charCodeAt(0) - 97] = this.gives;
      const data = this.fails ? { failed: true as const } : { vector };
      this.onmessage?.({ data } as Parameters<NonNullable<Reader["onmessage"]>>[0]);
    }, this.takes);
  }
  terminate = () => void (this.ended = true);
}

function begin(takes?: number) {
  const reader = new Pretend(takes);
  const is = { busy: false };
  const start = vi.fn(() => reader);
  return { reader, is, start, meaning: new Meaning({ start, busy: () => is.busy }) };
}
const text = (key: string, ...pieces: string[]) => ({ key, pieces });
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const keys = (meaning: Meaning) => meaning.alike(["a"]).map(({ key }) => key);

test("reads the newest first, and says how close each piece is", async () => {
  const { meaning, reader, start } = begin();
  meaning.learn([]);
  expect(start).not.toHaveBeenCalled();
  meaning.learn([text("1", "apple", "boat"), text("2", "cart")]);
  await wait(100);
  expect(reader.read).toEqual(["cart", "apple", "boat"]);
  expect(meaning.alike(["b"])).toEqual([]);
  const asked = meaning.ask(["b", "c"]);
  await wait(20);
  await asked;
  expect(meaning.alike(["b", "c"])).toEqual([
    { key: "2", close: [[0], [1]] },
    { key: "1", close: [[0, 1], [0, 0]] },
  ]);
  // Another version of the reply asks the same, and need not wait.
  await meaning.ask(["b", "c"]);
  expect(reader.read).toHaveLength(5);
  // What is no number would have the engine refuse them all.
  reader.gives = Number.NaN;
  const odd = meaning.ask(["bread"]);
  await wait(20);
  await odd;
  expect(meaning.alike(["bread"])[0]).toEqual({ key: "2", close: [[0]] });
});

test("forgets at once what is no longer in the story, also in the middle of reading it", async () => {
  const { meaning, reader } = begin();
  meaning.learn([text("1", "a"), text("2", "a", "a", "a")]);
  await wait(15);
  meaning.learn([text("1", "a"), text("2 changed", "a")]);
  await wait(100);
  void meaning.ask(["a"]);
  await wait(20);
  expect(keys(meaning)).toEqual(["2 changed", "1"]);
  meaning.learn([text("1", "a")]);
  expect(keys(meaning)).toEqual(["1"]);
  expect(reader.read.filter((one) => one === "a")).toHaveLength(5);

  meaning.close();
  expect(keys(meaning)).toEqual([]);
  expect(reader.ended).toBe(true);
  meaning.learn([text("1", "a")]);
  await wait(100);
  expect(keys(meaning)).toEqual([]);
});

test("a reply waits a quarter of a second at the most", async () => {
  const { meaning, reader } = begin();
  // Nothing is read yet, so there is nothing to wait for.
  await meaning.ask(["a"]);
  meaning.learn([text("1", "a"), text("2", "b")]);
  await wait(15);
  reader.takes = 10_000;
  const done = vi.fn();
  void meaning.ask(["a"]).then(done);
  await wait(240);
  expect(done).not.toHaveBeenCalled();
  await wait(20);
  expect(done).toHaveBeenCalled();
  expect(keys(meaning)).toEqual([]);
});

test("a slow device does not read on while a reply is written, but answers questions", async () => {
  const { meaning, reader, is } = begin(400);
  meaning.learn(Array.from({ length: 30 }, (_, at) => text(`${at}`, "a")));
  await wait(3_000);
  is.busy = true;
  await wait(1_000);
  const before = reader.read.length;
  await wait(5_000);
  expect(reader.read).toHaveLength(before);
  void meaning.ask(["b"]);
  await wait(500);
  expect(reader.read).toHaveLength(before + 1);
  is.busy = false;
  await wait(5_000);
  expect(reader.read.length).toBeGreaterThan(before + 5);
});

test("without the model nothing is found, and nothing waits", async () => {
  const { meaning, reader } = begin();
  meaning.learn([text("1", "a"), text("2", "b")]);
  await wait(15);
  reader.fails = true;
  const asked = meaning.ask(["a"]);
  await wait(30);
  await asked;
  expect(reader.ended).toBe(true);
  expect(keys(meaning)).toEqual([]);

  const start = vi.fn((): Reader => {
    throw new Error("no workers here");
  });
  const none = new Meaning({ start, busy: () => false });
  none.learn([text("1", "a")]);
  none.learn([text("1", "a")]);
  await none.ask(["a"]);
  expect(start).toHaveBeenCalledTimes(1);
});
