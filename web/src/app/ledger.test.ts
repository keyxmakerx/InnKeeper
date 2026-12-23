// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { RoleplayLedger, forLedger, startsOf } from "../engine/ledger";
import { openMessage, saveMessage } from "../engine/saved";
import { initSync } from "../wasm/inn_wasm";

beforeAll(() => {
  const wasm = resolve(import.meta.dirname, "../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(wasm) });
});

const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const [sam, ilse] = [id(1), id(2)];
const people = [
  { id: sam, name: "Sam", by_player: false },
  { id: ilse, name: "Ilse", by_player: false },
];

const saved = (n: number, more: object) =>
  openMessage(
    JSON.stringify({
      id: id(n),
      after: null,
      written: 1_798_000_000_000,
      from: { character: ilse },
      text: "She ties on an apron.",
      hidden: false,
      present: { known: [sam, ilse] },
      out_of_character: null,
      ...more,
    }),
  );

test("a round of the Ledger, from stored messages and back", () => {
  const ledger = new RoleplayLedger({ runs: "by_itself", kept: [], seen: null, starts: [] });
  const first = saved(3, { from: { persona: sam }, text: "Hello. ((slower please))" });
  const reply = saved(4, {});
  const outside = saved(5, { from: "outside", text: "Of course.", out_of_character: { reader: "everyone" } });
  ledger.setChat(0, [first, reply, outside].map(forLedger));

  expect(ledger.seenNow()).toBeNull();
  const due = ledger.due(0, 1);
  expect(due).toEqual({ from: 0, to: 2 });
  const request = ledger.ask(due!, people, 4000);
  expect(request?.user).toContain("[1] Sam: Hello.\n[2] Ilse: She ties on an apron.");
  expect(request?.user).not.toMatch(/slower|Of course/);

  const change = { message: 2, who: "Ilse", line: "Clothing", piece: "apron", now: "worn" };
  const noted = ledger.answer(JSON.stringify({ changes: [change] }));
  expect(noted.map((note) => note.message)).toEqual([first.id, reply.id]);
  expect(ledger.due(0, 1)).toBeNull();
  expect(ledger.seenNow()).toBe(outside.id);

  // Stored and opened again, the page is the same.
  const stored = openMessage(saveMessage({ ...reply, ledger: noted[1]!.notes }));
  const again = new RoleplayLedger({ runs: "by_itself", kept: [], seen: null, starts: [] });
  again.setChat(0, [{ ...forLedger(first), notes: noted[0]!.notes }, forLedger(stored)]);
  expect(again.page(ilse, { character: sam })).toEqual(ledger.page(ilse, { character: sam }));
  expect(again.tell("narrator", [sam, ilse], people, [], 200)).toEqual(["Ilse. Clothing: apron."]);

  const written = again.write(ilse, { other: "Carries" }, "a lamp", true);
  expect(written.map((note) => note.message)).toEqual([reply.id]);
  expect(again.tell({ character: sam }, [sam, ilse], people, [], 200)).toEqual(["Ilse. Clothing: apron."]);
  expect(() => again.write(ilse, "doing", "a".repeat(121), false)).toThrow("too_long");
  again.write(ilse, { other: "Health" }, { now: 30, most: 50 }, true);
  const lines = again.page(ilse, "narrator").lines;
  expect(lines.find(({ number }) => number)).toMatchObject({ now: "30 of 50", number: { now: 30, most: 50 } });
  expect(() => again.write(ilse, { other: "Health" }, { now: 51, most: 50 })).toThrow("out_of_range");
  expect(() => again.answer("{}")).toThrow("outdated");
  again.close();
});

test("someone comes with a page of their own and puts on an outfit", () => {
  const worn = (name: string, state = "worn") => ({ name, state });
  const lines = [{ line: { piece: "coat" }, now: "worn", secret: false }];
  const starts = startsOf(ilse, { lines, outfits: [] });
  const ledger = new RoleplayLedger({ runs: "by_itself", kept: [], seen: null, starts });
  const reply = saved(4, {});
  ledger.setChat(0, [forLedger(reply)]);
  expect(ledger.tell({ character: sam }, [sam, ilse], people, [], 200)).toEqual(["Ilse. Clothing: coat."]);
  const noted = ledger.wear(ilse, [worn("dress", "open"), worn("boots")]);
  expect(noted.map(({ message }) => message)).toEqual([reply.id]);
  expect(ledger.tell({ character: sam }, [sam, ilse], people, [], 200)).toEqual([
    "Ilse. Clothing: boots, dress (open).",
  ]);
});
