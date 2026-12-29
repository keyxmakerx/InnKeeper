// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { cleanPicture, initSync } from "../wasm/inn_wasm";
import { evenly } from "./fetch-all";

const filesIn = (folder: string) =>
  new Map(readdirSync(folder).filter((name) => name.endsWith(".webp") && !name.includes("small")).map((name) => [name, new Uint8Array(readFileSync(`${folder}/${name}`))] as const));
beforeAll(() => void initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") }));

test("each of our pictures is as long as the longest, and still the same picture", () => {
  for (const all of [filesIn("src/app/characters/faces"), new Map([...filesIn("src/ui/scenes"), ...filesIn("src/app/home/pictures")])]) {
    const longest = Math.max(...[...all.values()].map(({ length }) => length));
    for (const [name, file] of all) {
      const filled = evenly(all, name)!;
      expect(filled.length, name).toBe(longest + 8);
      expect(new DataView(filled.buffer).getUint32(4, true), name).toBe(filled.length - 8);
      // What goes out when somebody publishes it is what it was before.
      expect(Buffer.from(cleanPicture(filled)!).equals(Buffer.from(cleanPicture(file)!)), name).toBe(true);
    }
  }
});

test("what is no such picture stays as it is, and what is not there is nothing", () => {
  const all = new Map([["one", new Uint8Array([1, 2, 3])], ["none", new Uint8Array()]]);
  expect(evenly(all, "one")).toEqual(new Uint8Array([1, 2, 3]));
  expect(evenly(all, "none")).toHaveLength(0);
  expect(evenly(all, "two")).toBeUndefined();
});
