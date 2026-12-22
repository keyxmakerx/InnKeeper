// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { stretches } from "./hidden";

beforeAll(() => {
  initSync({ module: readFileSync(resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm")) });
});

test("characters that nobody can see are named, and the rest stays", () => {
  expect(stretches("Kind.\u{e0041}\u{e0042} Tall.\nOld")).toEqual([
    { text: "Kind.", hidden: false },
    { text: "[U+E0041][U+E0042]", hidden: true },
    { text: " Tall.\nOld", hidden: false },
  ]);
});

test("what belongs to an emoji is left alone", () => {
  const family = "Hi 👩‍👩‍👧 there";
  expect(stretches(family)).toEqual([{ text: family, hidden: false }]);
  expect(stretches(`${family}\u202e!`).filter(({ hidden }) => hidden)).toEqual([
    { text: "[U+202E]", hidden: true },
  ]);
});
