// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { checkPiece } from "../../engine";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona, personaLine } from "./personas";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

test("a new persona is a piece that may be saved", () => {
  const robin = newPersona(" Robin ", "A traveller.\nWet boots.");
  checkPiece(robin);
  expect(robin.name).toBe("Robin");
  expect(robin.sections.map((s) => [s.text, s.reader])).toEqual([
    ["A traveller.\nWet boots.", "everyone"],
  ]);
  expect(personaLine(robin)).toBe("A traveller. Wet boots.");

  const sam = newPersona("Sam", "  ");
  checkPiece(sam);
  expect(sam.sections).toEqual([]);
  expect(personaLine(sam)).toBe("No description");
  expect(() => checkPiece(newPersona(" ", ""))).toThrow("no_name");
});

test("a long description is cut between characters", () => {
  const line = personaLine(newPersona("Robin", "🦊".repeat(200)));
  expect([...line]).toHaveLength(141);
  expect(line.endsWith("🦊…")).toBe(true);
});
