import { createRawSnippet, flushSync, mount, unmount } from "svelte";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { newPiece, openPiece } from "../../engine";
import type { LedgerStart } from "../../protocol/LedgerStart";
import type { LedgerLine } from "../../ui/ledger";
import { initSync } from "../../wasm/inn_wasm";
import {
  asBefore, MOST_OUTFITS, MOST_PIECES, shownLines, shownOutfits, storedLines, storedOutfits, withLine, withoutLine, withSecrecy,
} from "./starting";
import { merge } from "./story/merge";
import Starting from "./Starting.svelte";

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

test("what says the same stays the same thing, so that half-typed words stay", () => {
  const before = shownLines(start);
  const [dress, ...rest] = start.lines;
  const now = asBefore(before, shownLines({ ...start, lines: [{ ...dress!, now: "torn" }, ...rest] }));
  expect(now.slice(1).every((line, at) => line === before[at + 1])).toBe(true);
  const [old, clothes] = [before[0], now[0]] as { pieces: { state: string }[] }[];
  expect(clothes!.pieces[0]!.state).toBe("torn");
  expect(clothes!.pieces[1]).toBe(old!.pieces[1]);
  const outfits = shownOutfits(start);
  expect(asBefore(outfits, shownOutfits(start))[0]).toBe(outfits[0]);
});

test("a name that is half typed stays when the page changes elsewhere", () => {
  const props = $state({
    who: { id: "wren", name: "Wren" },
    start,
    onchange: () => {},
    undo: createRawSnippet(() => ({ render: () => "<i></i>" })),
  });
  const screen = mount(Starting, { target: document.body, props: props as never });
  flushSync();
  const row = (name: string) =>
    [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(name))!;
  const field = (name: string) =>
    [...document.querySelectorAll("input")].find((one) => one.labels?.[0]?.textContent?.trim() === name)!;
  // Clothing, a line of words, and an outfit's name.
  for (const [name, label] of [["Knife", "What it is"], ["Doing", "Doing"], ["Festival", "Name of this outfit"]] as const) {
    row(name).click();
    flushSync();
    field(label).value = "Half";
    field(label).dispatchEvent(new Event("input", { bubbles: true }));
    // It says the same, as after reading it from the store.
    props.start = structuredClone(start);
    flushSync();
    expect(field(label).value, name).toBe("Half");
  }
  unmount(screen);
});

const names = (lines: readonly LedgerLine[]) => lines.map(({ name }) => name);
const typed = (name: string, text: string): LedgerLine => ({ id: crypto.randomUUID(), name, text });

test("the usual lines are there to fill in, and stay out of what is stored until then", () => {
  const shown = shownLines({ lines: [], outfits: [] });
  expect(names(shown)).toEqual(["Clothing", "Doing", "Feeling", "Carries", "Wound"]);
  expect(shown.every(({ fixed }) => fixed)).toBe(true);
  expect(storedLines(shown)).toEqual({ fits: [], left: [] });
  // One that was typed before stands in the same place, and can be removed.
  const own = shownLines({ ...start, lines: [...start.lines, { line: { other: "carries" }, now: "a lamp", secret: false }] });
  expect(names(own)).toEqual(["Clothing", "Doing", "Feeling", "carries", "Wound", "Health"]);
  expect(own.map(({ fixed }) => !!fixed)).toEqual([true, false, false, false, true, false]);
});

test("a usual line that is typed anew takes the empty place, and is empty again once removed", () => {
  const shown = shownLines({ lines: [], outfits: [] });
  const [carries, other] = [typed("carries", "a lamp"), typed("Mount", "a mule")];
  const now = withLine(withLine(shown, carries), other);
  expect(names(now)).toEqual(["Clothing", "Doing", "Feeling", "carries", "Wound", "Mount"]);
  isAccepted({ lines: storedLines(now).fits, outfits: [] });
  const without = withoutLine(withoutLine(now, carries), other);
  expect(names(without)).toEqual(names(shown).map((one) => (one === "Carries" ? "carries" : one)));
  expect(storedLines(without).fits).toEqual([]);
});

test("a page that is full shows no empty lines", () => {
  const lines = Array.from({ length: 11 }, (_, at) => ({ line: { other: `Line ${at}` }, now: "x", secret: false }));
  expect(shownLines({ lines, outfits: [] })).toHaveLength(12);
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
