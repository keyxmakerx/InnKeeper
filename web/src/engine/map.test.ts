// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Piece } from "../protocol/Piece";
import { initSync } from "../wasm/inn_wasm";
import { newPiece } from "./index";
import { drawMaps, knowingOf, storyMap, whereabouts } from "./map";
import { openMessage } from "./saved";
import type { MapQuestion } from "./types/MapQuestion";

beforeAll(() => {
  initSync({
    module: readFileSync(resolve(import.meta.dirname, "../wasm/inn_wasm_bg.wasm")),
  });
});

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const [STORY, SAM, MARA] = [id(1), id(2), id(3)];

const place = (n: number, name: string, spoiler: boolean): Piece => ({
  ...newPiece({ built_in: "place" }, []),
  id: id(n),
  name,
  spoiler,
});

const said = (n: number, text: string) =>
  openMessage(
    JSON.stringify({
      id: id(n),
      after: null,
      written: 0,
      from: { persona: SAM },
      text,
      hidden: false,
      present: { known: [SAM, MARA] },
      stamp: { stamp: { time: "Evening", place: "The inn" } },
      out_of_character: null,
    }),
  );

const question = (more: Partial<MapQuestion> = {}): MapQuestion => ({
  story: STORY,
  persona: SAM,
  settings: { on: true, seed: 7, everyone: false, homes: [] },
  maps: [],
  people: [
    { id: SAM, name: "Sam" },
    { id: MARA, name: "Mara" },
  ],
  pieces: [place(10, "The inn", false), place(11, "The glass cave", true)],
  messages: [said(20, "Good evening.")],
  ledger: { runs: "by_itself", kept: [], starts: [], seen: null },
  ...more,
});

test("the page gets only what the persona knows, and the editor may ask for all", () => {
  const view = storyMap(question());
  expect(JSON.stringify(view)).not.toContain("glass cave");
  expect(JSON.stringify(view)).not.toContain(id(11));
  expect(view.people.find((one) => one.id === MARA)?.here).toBe(true);
  expect(drawMaps(STORY, 7, [], knowingOf(view))).toEqual(view.atlas);

  const all = storyMap(question({ hidden: true }));
  expect(all.known.map((one) => one.place)).toContain(`piece:${id(11)}`);
});

test("the host's record of who is where holds places and no text", () => {
  const shared_ids = Object.fromEntries([1, 2, 3, 10, 20].map((n) => [id(n), id(n + 500)]));
  const sent = { personas: [SAM], players: [], messages: [id(20)], unseen: [], stamps: true, user: "Sam" };
  const all = whereabouts(question({ shared_ids }), sent);
  expect(all.find((one) => one.who === id(503))?.at).toBe(`piece:${id(510)}`);
  expect(JSON.stringify(all)).not.toContain("evening");
});
