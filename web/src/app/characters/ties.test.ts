// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { copyStory, prepareItem } from "../../engine";
import { initSync } from "../../wasm/inn_wasm";
import type { Piece } from "../../protocol/Piece";
import { partsOf } from "../library/lines";
import { without, writeCharacter } from "./collection/files";
import { newThing } from "./thing.svelte";
import { tiesOf } from "./ties";

const [TOBIAS, OTHER, GUEST] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [string, string, string];
const tie = { to: null, what: "", line: "", reader: "everyone" as const };
let vera: Piece;
beforeAll(() => {
  initSync({ module: readFileSync(new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url)) });
  vera = {
    ...(newThing("character").content as Piece),
    name: "Vera",
    ties: [
      { ...tie, id: TOBIAS, to: OTHER, name: "Tobias", what: "brother", line: "Rows out for her." },
      { ...tie, id: GUEST, name: "{{user}}", what: "guest", line: "Has the room under the lamp.", reader: "narrator" },
    ],
  };
});

test("whoever does not come along is named to the person and to nobody else", () => {
  const made = prepareItem({ character: vera }, [], [], []);
  expect(JSON.stringify(made.story)).not.toContain("Tobias");
  expect(tiesOf([vera], made.ties_left_out)).toEqual(["Vera: Tobias, brother"]);
  const ticked = prepareItem({ character: vera }, [], [], [], undefined, [TOBIAS]);
  expect(JSON.stringify(ticked.story)).toContain("Tobias");
  expect(ticked.ties_left_out).toEqual([]);
});

test("all that is published of a tie can be read before", () => {
  const { story } = prepareItem({ character: vera }, [], [], []);
  const lines = partsOf(story).flatMap((part) => part.lines);
  expect(lines.find(({ label }) => label === "{{user}}, guest")).toMatchObject({ text: "Has the room under the lamp.", secret: true });
  const { subject } = copyStory(story, "", []);
  expect(typeof subject === "object" && "character" in subject && subject.character.ties?.[0]).toMatchObject({ to: null, name: "{{user}}", reader: "narrator" });
});

test("a file holds only the ties that the person leaves in", () => {
  const all = writeCharacter(vera, undefined, []);
  expect([all.tiesLeftOut, all.onlyHere]).toEqual([[TOBIAS], [GUEST]]);
  expect(writeCharacter(without(vera, [GUEST]), undefined, [TOBIAS]).onlyHere).toEqual([TOBIAS]);
});

test("a tie for no AI is named wherever it stays behind, and a file can hold it", () => {
  const hidden: Piece = { ...vera, ties: [{ ...tie, id: OTHER, name: "{{user}}", what: "her last hope", reader: "nobody" }] };
  const made = prepareItem({ character: hidden }, [], [], []);
  expect(JSON.stringify(made.story)).not.toContain("last hope");
  expect(tiesOf([hidden], made.left_out)).toEqual(["Vera: {{user}}, her last hope"]);
  expect(writeCharacter(hidden, undefined, []).leftOut).toEqual([OTHER]);
  expect(writeCharacter(hidden, undefined, [OTHER])).toMatchObject({ leftOut: [], onlyHere: [OTHER] });
});
