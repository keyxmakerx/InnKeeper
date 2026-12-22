import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { openRoleplay } from "../../engine/saved";
import { initSync } from "../../wasm/inn_wasm";
import { beginFrom, draftsOf } from "./begin";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

test("a story keeps the scene's summary and openings, and skips who has left", async () => {
  const { scene, persona, pieces, who } = await playInn();
  const marta = who.Marta.character;
  const opening = { ...scene.openings[0]!, speaker: marta, stage: [marta] };
  const openings = [opening, ...scene.openings.slice(1)];

  const made = beginFrom({ ...scene, openings }, persona, opening, pieces);
  expect(made.first?.from).toEqual({ character: marta });
  // As it comes back from the store.
  const stored = openRoleplay(JSON.stringify(draftsOf(made)[0]!.content));
  expect(stored).toMatchObject({ summary: scene.summary, openings });
  expect(scene.summary).not.toBe("");

  const cast = scene.cast.filter(({ piece }) => piece !== marta);
  const without = beginFrom({ ...scene, openings, cast }, persona, opening, pieces);
  expect(without.first).toMatchObject({ from: "narrator", name: "" });
  expect(without.first?.present).toMatchObject({ known: expect.not.arrayContaining([marta]) });
});
