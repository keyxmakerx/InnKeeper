// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import { Device, TestServer } from "../../data/testing";
import { lockAllTabs } from "../../vault/lock";
import { storyRecords } from "../story/testing";
import { bringIn, type Result } from "./import";
import { Shelf } from "./shelf.svelte";

let server: TestServer;
beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

const fixture = (name: string) =>
  new File(
    [
      new Uint8Array(
        readFileSync(
          resolve(import.meta.dirname, "../../../../../crates/inn-engine/tests/fixtures", name),
        ),
      ),
    ],
    name,
  );

async function start() {
  const { data } = await Device.open(await server.signUp());
  const shelf = new Shelf(data);
  await shelf.open();
  return { data, shelf };
}

test("files are brought in and show up, and what fails does not stop the others", async () => {
  const { data, shelf } = await start();
  const results: Result[] = [];
  await bringIn(
    data,
    [new File(["{"], "broken.json"), fixture("card_v3.json"), fixture("world_info.json")],
    (result) => results.push(result),
  );
  expect(results.map(({ file, brought }) => [file, brought?.what])).toEqual([
    ["broken.json", undefined],
    ["card_v3.json", "character"],
    ["world_info.json", "lorebook"],
  ]);
  expect(results[0]!.problem).toMatch(/damaged/);
  const lore = results.reduce((sum, { brought }) => sum + (brought?.lore ?? 0), 0);
  await vi.waitFor(() => expect(shelf.lore).toHaveLength(lore));
  expect(shelf.characters).toHaveLength(1);
  // Nothing in a file may ask an AI on its own.
  for (const { usage } of shelf.lore) expect(usage.when_it_fits).toBe(false);

  const book = shelf.books.find(({ name }) => name === results[2]!.brought!.name)!;
  expect(shelf.whole(book.id)!.pieces).toHaveLength(results[2]!.brought!.lore);
  expect(shelf.whole(shelf.characters[0]!.id)).toBeUndefined();
  await data.remove(book.id);
  await vi.waitFor(() => expect(shelf.lore).toHaveLength(lore - results[2]!.brought!.lore));
  shelf.close();
});

test("it counts the stories that use something, and hears of changes", async () => {
  const { data, shelf } = await start();
  const records = await storyRecords();
  await data.saveAll(records);
  await vi.waitFor(() => expect(shelf.characters.length).toBeGreaterThan(1));
  const [first] = shelf.characters as [Piece];
  expect(await shelf.uses(first.id)).toBe(1);
  expect(await shelf.uses(shelf.books[0]!.id)).toBe(1);
  expect(await shelf.uses(crypto.randomUUID())).toBe(0);
  // A lorebook that comes along with a character.
  const book = crypto.randomUUID();
  const voice = { ...first.voice!, books: [book] };
  await data.save({ id: first.id, collection: "character", content: { ...first, voice } });
  await vi.waitFor(async () => expect(await shelf.uses(book)).toBe(1));
  await data.save({ id: first.id, collection: "character", content: { ...first, name: "Aaron" } });
  await vi.waitFor(() => expect(shelf.characters[0]!.name).toBe("Aaron"));
  shelf.close();
});

test("a record that a newer version wrote is counted and not shown", async () => {
  const { data, shelf } = await start();
  await data.save({ collection: "character", content: { id: crypto.randomUUID(), later: 1 } });
  await vi.waitFor(() => expect(shelf.unreadable).toBe(1));
  expect(shelf.characters).toEqual([]);
  shelf.close();
});

test("locking empties it", async () => {
  const { data, shelf } = await start();
  await data.saveAll(await storyRecords());
  await vi.waitFor(() => expect(shelf.lore.length).toBeGreaterThan(0));
  lockAllTabs();
  await vi.waitFor(() => expect(shelf.lore).toEqual([]));
  expect([...shelf.characters, ...shelf.books, ...shelf.scenes]).toEqual([]);
});
