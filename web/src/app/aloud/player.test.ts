import { expect, test } from "vitest";
import { type Mouth, playAll } from "./player";

/** Notes what is made and heard. A piece is heard until the test ends it. */
function pretend(fails?: string) {
  const log: string[] = [];
  const ends: (() => void)[] = [];
  const mouth: Mouth<string> = {
    open() {},
    close() {},
    async prepare(piece) {
      log.push(`make ${piece}`);
      if (piece === fails) throw new Error(piece);
      return (signal, begun) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason as Error));
          log.push(`hear ${piece}`);
          begun();
          ends.push(resolve);
        });
    },
  };
  return { log, ends, mouth };
}
const pieces = ["a", "b", "c"].map((of) => ({ of, pause: 0 }));
const settled = () => new Promise((resolve) => setTimeout(resolve, 15));

test("only the next piece is made ahead", async () => {
  const { log, ends, mouth } = pretend();
  const heard: string[] = [];
  const all = playAll(pieces, mouth, new AbortController().signal, (piece) => heard.push(piece));
  await settled();
  expect(log).toEqual(["make a", "make b", "hear a"]);
  ends.shift()!();
  await settled();
  expect(log.slice(3)).toEqual(["make c", "hear b"]);
  ends.shift()!();
  await settled();
  ends.shift()!();
  await all;
  expect(heard).toEqual(["a", "b", "c"]);
});

test("stopping ends it at once, and nothing more is made", async () => {
  const { log, mouth } = pretend();
  const stopping = new AbortController();
  const all = playAll(pieces, mouth, stopping.signal, () => {});
  await settled();
  stopping.abort(new Error("stopped"));
  await expect(all).rejects.toThrow("stopped");
  await settled();
  expect(log).toEqual(["make a", "make b", "hear a"]);
});

test("a piece that fails ends it only when its turn comes", async () => {
  const { log, ends, mouth } = pretend("b");
  const all = playAll(pieces, mouth, new AbortController().signal, () => {});
  all.catch(() => {});
  await settled();
  expect(log.at(-1)).toBe("hear a");
  ends.shift()!();
  await expect(all).rejects.toThrow("b");
  expect(log).not.toContain("make c");
});

test("the silence before a piece is kept", async () => {
  const { ends, mouth } = pretend();
  const two = [
    { of: "a", pause: 5 },
    { of: "b", pause: 0.1 },
  ];
  const at: number[] = [];
  const began = performance.now();
  const signal = new AbortController().signal;
  const all = playAll(two, mouth, signal, () => at.push(performance.now() - began));
  await settled();
  ends.shift()!();
  await new Promise((resolve) => setTimeout(resolve, 150));
  ends.shift()!();
  await all;
  expect(at[0]).toBeLessThan(90);
  expect(at[1]! - at[0]!).toBeGreaterThan(90);
});
