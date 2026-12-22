import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { newPiece, openPiece } from "../../engine";
import type { LedgerStart } from "../../protocol/LedgerStart";
import type { LedgerLine } from "../../ui/ledger";
import { initSync } from "../../wasm/inn_wasm";
import {
  MOST_OUTFITS, MOST_PIECES, shownLines, shownOutfits, storedLines, storedOutfits, withSecrecy,
} from "./starting";
import { merge } from "./story/merge";

beforeAll(() => {
  const module = readFileSync(join(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm"));
  initSync({ module });
});

const words = (name: string, text = "x"): LedgerLine => ({ id: name, name, text });
const garment = (name: string) => ({ id: crypto.randomUUID(), name, state: "worn" });
const clothing = (...names: string[]): LedgerLine => ({
  id: "clothing", name: "Clothing", fixed: true, pieces: names.map(garment),
});
/** The shared core refuses to open what may not be stored. */
function isAccepted(ledger: LedgerStart) {
  const piece = newPiece({ built_in: "person" }, []);
  const saved = { ...piece, name: "Wren", voice: { ...piece.voice!, ledger } };
  expect(openPiece(saved).voice!.ledger).toEqual(ledger);
}

const start: LedgerStart = {
  lines: [
    { line: { piece: "Green dress" }, now: "worn", secret: false },
    { line: { piece: "Knife" }, now: "up the sleeve", secret: true },
    { line: "doing", now: "Sweeping", secret: false },
    { line: "feeling", now: "Tired", secret: true },
    { line: { other: "Health" }, now: { now: 7, most: 9 }, secret: false },
  ],
  outfits: [{ id: crypto.randomUUID(), name: "Festival", pieces: [{ name: "Red scarf", state: "open" }] }],
};

test("what is shown is stored as it was", () => {
  isAccepted(start);
  expect(storedLines(shownLines(start))).toEqual({ fits: start.lines, left: [] });
  expect(storedOutfits(shownOutfits(start))).toEqual({ fits: start.outfits, left: [] });
});

test("what is not filled in yet waits without a word", () => {
  const { fits, left } = storedLines([clothing("", "Boots"), words("Carries", "")]);
  expect(fits).toEqual([{ line: { piece: "Boots" }, now: "worn", secret: false }]);
  expect(left).toEqual([]);
});

test("a feeling stays between a character and the narrator", () => {
  const line = withSecrecy(words("feeling"));
  expect(line.secret).toBe("always");
  isAccepted({ lines: storedLines([line]).fits, outfits: [] });
});

test("what cannot be stored is left out, and says why", () => {
  const cases: [LedgerLine[], RegExp][] = [
    [[clothing("Boots", "boots")], /there twice/],
    [[words("Carries"), words("carries")], /there twice/],
    [[words("Clothes")], /line of their own/],
    [[{ id: "a", name: "Feeling", now: 1, most: 2 }], /holds words/],
    [[clothing(...Array.from({ length: MOST_PIECES + 1 }, (_, at) => `Piece ${at}`))], /Only 12 pieces/],
    [[clothing("Hat"), ...Array.from({ length: 12 }, (_, at) => words(`Line ${at}`))], /Only 12 lines/],
  ];
  for (const [lines, why] of cases) {
    const { fits, left } = storedLines(lines);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(why);
    isAccepted({ lines: fits, outfits: [] });
  }
});

test("too many outfits, or one piece twice in one, are left out too", () => {
  const some = Array.from({ length: MOST_OUTFITS + 1 }, (_, at) => ({
    id: crypto.randomUUID(), name: `Outfit ${at}`, pieces: at ? [] : [garment("Hat"), garment("hat")],
  }));
  const { fits, left } = storedOutfits(some);
  expect(left).toHaveLength(2);
  isAccepted({ lines: [], outfits: fits });
});

test("a line made secret elsewhere stays secret when another one changes here", () => {
  const at = (index: number, part: object) =>
    ({ ...start, lines: start.lines.map((one, i) => (i === index ? { ...one, ...part } : one)) });
  const joined = merge(start, at(2, { now: "Reading" }), at(4, { secret: true }));
  expect(joined.lines[2]!.now).toBe("Reading");
  expect(joined.lines[4]!.secret).toBe(true);
});
