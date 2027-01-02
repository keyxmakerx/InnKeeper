// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import type { Tie } from "../../../protocol/Tie";
import { initSync } from "../../../wasm/inn_wasm";
import { bondOf, leadsTo, newTie, sortByWord, wordsFor } from "../ties";
import type { Around } from "../others.svelte";
import { across, graphOf, linesOf, saidBy } from "./graph";
import { around as ring, everybody, tallAround, tallFor } from "./layout";

beforeAll(() => {
  initSync({ module: readFileSync(new URL("../../../wasm/inn_wasm_bg.wasm", import.meta.url)) });
});

const piece = (id: string, kind: string, more: Partial<Piece> = {}) =>
  ({ id, name: id, summary: "", kind: { built_in: kind }, links: [], ties: [], picture: null, accent: null, age: 30, voice: null, sections: [], ...more }) as unknown as Piece;
const tie = (to: string | null, name: string, what: string, more: Partial<Tie> = {}): Tie => newTie(to, name, { id: `${name} ${what}`, what, ...more });
const page = (pieces: Piece[], more: Partial<Around> = {}): Around => ({
  pieces,
  kinds: [],
  pictures: { get: () => undefined, want: () => {} },
  yours: [],
  ...more,
});
const nobody = new Set<string>();
const keys = (around: Around, eye?: string, looked: ReadonlySet<string> = nobody) => [...graphOf(around, looked, eye).nodes.keys()].toSorted();

test("two who name each other have one line, with what each says", () => {
  const vera = piece("Vera", "person", { ties: [tie("Tom", "Tom", "brother")] });
  const tom = piece("Tom", "person", { ties: [tie("Vera", "Vera", "sister")] });
  const { lines } = graphOf(page([vera, tom]), nobody);
  expect(lines).toHaveLength(1);
  expect([lines[0]!.bond, saidBy(lines[0], "Vera")?.what, saidBy(lines[0], "Tom")?.what, across(lines[0]!, "Vera")]).toEqual(["family", "brother", "sister", "Tom"]);
});

test("a home comes first, a link without a word has a line, and ways between places have none", () => {
  const inn = piece("Inn", "place", { links: ["Mill"] });
  const vera = piece("Vera", "person", { links: ["Inn", "Boat"], ties: [tie(null, "Hild", "aunt"), tie("Inn", "Inn", "lives here")] });
  const { nodes, lines } = graphOf(page([vera, inn, piece("Mill", "place"), piece("Boat", "thing")]), nobody);
  expect([...nodes.keys()].toSorted()).toEqual(["Boat", "Inn", "Vera", "name hild"]);
  expect(linesOf(lines, "Vera").map(({ bond }) => bond)).toEqual(["place", "family", "thing"]);
});

test("what is covered has no name, no line and no gap", () => {
  const flood = piece("Flood", "event", { spoiler: true, ties: [tie("Vera", "Vera", "drowns")] });
  const vera = piece("Vera", "person", { links: ["Flood"], ties: [tie("Flood", "Flood", "saw it come")] });
  const around = page([vera, flood], { covers: (id) => id === "Flood" });
  expect(keys(around)).toEqual([]);
  expect(keys(around, "Vera")).toEqual([]);
});

test("a secret shows only around its own person, and without its name until somebody looks", () => {
  const secret = tie("Tom", "Tom", "his murderer", { reader: "narrator" });
  const vera = piece("Vera", "person", { links: ["Tom"], ties: [secret] });
  const around = page([vera, piece("Tom", "person")]);
  expect(keys(around)).toEqual([]);
  expect(keys(around, "Tom")).toEqual([]);
  const { nodes, lines } = graphOf(around, nobody, "Vera");
  const [node] = [...nodes.values()].filter((one) => one.secret);
  expect([node?.name, node?.id, lines[0]?.bond]).toEqual(["A secret", undefined, "other"]);
  expect(keys(around, undefined, new Set([secret.id]))).toEqual(["Tom", "Vera"]);
});

test("whoever is played is found through the name that stands for them", () => {
  const vera = piece("Vera", "person", { ties: [tie(null, "{{user}}", "old friend")] });
  const robin = piece("Robin", "person");
  expect(keys(page([vera, robin], { player: "Robin", yours: ["Robin"] }))).toEqual(["Robin", "Vera"]);
  expect([...graphOf(page([vera, robin]), nobody).nodes.values()].find(({ you }) => you)?.name).toBe("Whoever you play");
  expect(leadsTo(tie(null, "Robin", "friend"), "Robin")).toBeUndefined();
});

test("words tell the kind of line, and none about love is offered for somebody under 18", () => {
  expect(["wife", "older sister", "mother-in-law", "owes her a boat", "old friend", "keeps the lamp"].map((word) => bondOf(word, "people"))).toEqual(["love", "family", "family", "trouble", "friends", "other"]);
  expect([sortByWord("lives here"), sortByWord("aunt")]).toEqual(["place", "people"]);
  const has = (ages: (number | null)[]) => wordsFor("people", ages.map((age) => ({ age }))).some(({ what }) => what === "partner");
  expect([has([30, 31]), has([30, 17])]).toEqual([true, false]);
});

test("nobody stands on anybody, on a phone and on a computer", () => {
  const ids = Array.from({ length: 24 }, (_, n) => `${n}`);
  for (const [w, h] of [[390, 480], [900, 640]] as const) {
    const all = everybody(ids, ids.slice(1).map((b) => ({ a: "0", b })), w, tallFor(ids.length, w, h));
    const near = [4, 6, 7, 9, 13].map((count) => ring("0", ids.slice(1, count + 1), w, tallAround(count, w, h)));
    for (const spots of [all, ...near]) {
      const those = Object.values(spots);
      for (const [at, one] of those.entries()) {
        expect(one.x > 0 && one.x < w).toBe(true);
        for (const other of those.slice(at + 1)) expect(Math.abs(one.x - other.x) > 90 || Math.abs(one.y - other.y) > 80).toBe(true);
      }
    }
  }
});
