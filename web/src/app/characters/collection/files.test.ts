// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { cardToPng, importCard } from "../../../engine";
import type { ImportedBook } from "../../../engine/types/ImportedBook";
import type { Piece } from "../../../protocol/Piece";
import { initSync } from "../../../wasm/inn_wasm";
import { FileProblem, readFile, writeBook, writeCharacter } from "./files";

const here = import.meta.dirname;
const fixture = (name: string) =>
  readFileSync(resolve(here, "../../../../../crates/inn-engine/tests/fixtures", name));
/** The smallest picture there is. */
const dot = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

beforeAll(() => {
  initSync({ module: readFileSync(resolve(here, "../../../wasm/inn_wasm_bg.wasm")) });
});

const read = (name: string, bytes: Uint8Array<ArrayBuffer> | string) => readFile(new File([bytes], name));

test("a card brings a character, its lore and its portrait", async () => {
  const json = await read("card.json", new Uint8Array(fixture("card_v3.json")));
  expect(json).toMatchObject({ what: "character", hidden: false, portrait: undefined });
  expect(json.records.at(-1)).toMatchObject({ collection: "character", parent: null });
  expect(json.records.filter(({ collection }) => collection === "lore")).toHaveLength(json.lore);

  const png = cardToPng(importCard(fixture("card_v3.json")).card, dot);
  const picture = await read("card.png", new Uint8Array(png));
  expect(picture.name).toBe(json.name);
  expect(picture.portrait?.record).toBe(picture.records.at(-1)!.id);
});

test("a lorebook takes its name from the file, if it has none", async () => {
  const book = await read("Harbour.json", new Uint8Array(fixture("world_info.json")));
  expect(book).toMatchObject({ what: "lorebook", name: "Harbour" });
  expect(book.lore).toBeGreaterThan(0);
  expect(book.records[0]).toMatchObject({ collection: "lorebook" });
});

test("what is neither says why", async () => {
  await expect(read("a.json", "{}")).rejects.toThrow(FileProblem);
  await expect(read("a.txt", "hello")).rejects.toThrow("bad_json");
  await expect(read("a.png", new Uint8Array(dot))).rejects.toThrow("no_card_in_png");
});

test("characters that nobody can see are pointed out", async () => {
  const card = { name: "Wren", description: "Kind.\u{e0041}\u{e0042}", personality: "", scenario: "", first_mes: "", mes_example: "" };
  expect((await read("a.json", JSON.stringify(card))).hidden).toBe(true);
  // Also where a name for prompts hides them.
  const data = { ...card, description: "Kind.", nickname: "W\u{e0041}ren" };
  const named = { spec: "chara_card_v3", spec_version: "3.0", data };
  const { hidden, records } = await read("b.json", JSON.stringify(named));
  expect((records.at(-1)!.content as Piece).voice!.called).toContain("\u{e0041}");
  expect(hidden).toBe(true);
});

test("a file leaves out notes for no AI, unless they are picked", async () => {
  const { records } = await read("card.json", new Uint8Array(fixture("card_v3.json")));
  const piece = records.at(-1)!.content as Piece;
  const note = { ...piece.sections[0]!, id: crypto.randomUUID(), title: "Mine", text: "A private plan", reader: "nobody" as const };
  piece.sections = [...piece.sections, note];
  const without = writeCharacter(piece, undefined, []);
  expect(without.leftOut).toContain(note.id);
  expect(await without.file.text()).not.toContain("A private plan");
  const all = without.leftOut;
  const withIt = writeCharacter(piece, undefined, all);
  expect(withIt.leftOut).toEqual([]);
  expect(await withIt.file.text()).toContain("A private plan");
  expect(withIt.name).toMatch(/\.json$/);

  const again = await readFile(new File([withIt.file], "again.json"));
  expect((again.records.at(-1)!.content as Piece).sections.map(({ text }) => text)).toEqual(
    piece.sections.map(({ text }) => text),
  );
});

test("a lorebook comes back as it went", async () => {
  const { records } = await read("Harbour.json", new Uint8Array(fixture("world_info.json")));
  const [book, ...pieces] = records.map(({ content }) => content);
  const whole = { book, pieces } as ImportedBook;
  const { file, name } = writeBook(whole, []);
  expect(name).toBe("Harbour.json");
  const again = await readFile(new File([file], name));
  expect(again.records.slice(1).map(({ content }) => (content as Piece).name)).toEqual(
    whole.pieces.map((piece) => piece.name),
  );
});
