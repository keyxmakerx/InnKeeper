// @vitest-environment node
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { newPiece } from "../../engine";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Data } from "../data";
import { Device, TestServer } from "../data/testing";
import { newPersona } from "./personas";
import { storyRecords } from "./story/testing";
import { newPlayed, newThing, ThingPage } from "./thing.svelte";

let server: TestServer;
beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

const device = async () => (await Device.open(await server.signUp())).data;
const stored = async (data: Data, id: string) => {
  const item = await data.get(id);
  return item?.state === "open" ? item.content : undefined;
};
async function openPage(data: Data, id: string, state = "open") {
  const page = new ThingPage(data, id);
  await page.open();
  expect(page.state).toBe(state);
  return page;
}

test("a new character is changed, saved and taken back outside of any story", async () => {
  const data = await device();
  const record = newThing("character");
  await data.save(record);
  const page = await openPage(data, record.id);
  expect(page.person?.voice).not.toBeNull();
  expect(page.storiesWith(record.id)).toBe(0);
  expect(page.isUnnamed(record.id)).toBe(true);
  page.editPiece(record.id, "name", { name: "Wren" }, true);
  expect(page.isUnnamed(record.id)).toBe(false);
  await page.flush();
  expect(await stored(data, record.id)).toMatchObject({ name: "Wren" });
  page.undo();
  await page.flush();
  expect(await stored(data, record.id)).toMatchObject({ name: "New person" });
  page.close();
});

test("a character says how many stories use it, and a persona too", async () => {
  const data = await device();
  const records = await storyRecords();
  await data.saveAll(records);
  for (const collection of ["character", "persona", "lorebook"]) {
    const { id } = records.find((one) => one.collection === collection)!;
    const page = await openPage(data, id);
    expect(page.storiesWith(id), collection).toBe(1);
    page.close();
  }
  // Stories and scenes have pages of their own.
  for (const collection of ["chat", "scene"]) {
    const one = records.find((one) => one.collection === collection);
    if (one) (await openPage(data, one.id, "gone")).close();
  }
});

test("a lorebook gets entries, and the page of an entry is that of its lorebook", async () => {
  const data = await device();
  const record = newThing("lorebook");
  await data.save(record);
  const page = await openPage(data, record.id);
  const place = page.addLore("lore", { built_in: "place" }, "The pier");
  const rule = page.addLore("lore", { built_in: "rule" }, "No magic");
  page.editBook("book", { name: "Harbour" }, true);
  await page.flush();
  expect((await stored(data, record.id)) as Book).toMatchObject({ name: "Harbour" });

  const other = await openPage(data, place);
  expect(other.book?.name).toBe("Harbour");
  expect(other.lore.map(({ name }) => name).sort()).toEqual(["No magic", "The pier"]);

  // What is refused is not saved, and does not come back after it was deleted.
  page.editPiece(rule, "name", { name: "" }, true);
  await page.flush();
  expect(page.refused.has(rule)).toBe(true);
  await page.remove(rule);
  page.editPiece(place, "name", { name: "The old pier" });
  await page.flush();
  expect(await data.get(rule)).toBeUndefined();
  expect(page.lore.map(({ name }) => name)).toEqual(["The old pier"]);
  await vi.waitFor(() => expect(other.lore.map(({ name }) => name)).toEqual(["The old pier"]));

  // Lore that was typed last does not outlive its lorebook.
  page.editPiece(place, "name", { name: "" }, true);
  await page.remove(record.id);
  expect(page.state).toBe("gone");
  page.close();
  other.close();
  await vi.waitFor(async () => expect(await data.get(place)).toBeUndefined());
});

test("Undo of a new entry holds while the page reads that entry again", async () => {
  const data = await device();
  const record = newThing("lorebook");
  await data.save(record);
  const page = await openPage(data, record.id);
  const entry = page.addLore("lore", { built_in: "place" }, "The pier");
  await page.flush();
  // A change from elsewhere makes the page read it, which takes a while.
  const get = data.get.bind(data);
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let read = false;
  const spy = vi.spyOn(data, "get").mockImplementation(async (id) => {
    const found = await get(id);
    if (id === entry) {
      read = true;
      await held;
    }
    return found as never;
  });
  const now = page.piece(entry)!;
  await data.save({ id: entry, collection: "lore", parent: record.id, content: { ...now, summary: "Wet" } });
  await vi.waitFor(() => expect(read).toBe(true));
  page.undo();
  go();
  await page.flush();
  await page.flush();
  expect(page.lore).toEqual([]);
  expect(await get(entry)).toBeUndefined();
  expect(page.isAtRisk()).toBe(false);
  spy.mockRestore();
  page.close();
});

test("a lorebook is read once, and what is new in it still arrives", async () => {
  const data = await device();
  const record = newThing("lorebook");
  await data.save(record);
  const page = await openPage(data, record.id);
  const other = await openPage(data, record.id);
  const list = vi.spyOn(data, "list");
  other.addLore("lore", { built_in: "place" }, "The pier");
  other.editBook("book", { summary: "By the sea" }, true);
  await other.flush();
  await vi.waitFor(() => expect(page.lore.map(({ name }) => name)).toEqual(["The pier"]));
  await vi.waitFor(() => expect(page.book?.summary).toBe("By the sea"));
  await page.flush();
  expect(list.mock.calls.filter(([collection]) => collection === "lore")).toEqual([]);
  list.mockRestore();
  page.close();
  other.close();
});

test("what is typed is saved before a long lorebook has been read again", async () => {
  const data = await device();
  const record = newThing("lorebook");
  const entries = Array.from({ length: 150 }, (_, at) => {
    const content = { ...newPiece({ built_in: "place" }, []), name: `Room ${at}` };
    return { id: content.id, collection: "lore" as const, parent: record.id, content };
  });
  await data.saveAll([record, ...entries]);
  const page = await openPage(data, record.id);
  const get = data.get.bind(data);
  const read = new Set<string>();
  const spy = vi.spyOn(data, "get").mockImplementation(async (id) => {
    if (id !== record.id) read.add(id);
    return (await get(id)) as never;
  });
  // From another tab.
  await data.saveAll(entries.map((one) => ({ ...one, content: { ...one.content, summary: "Dusty" } })));
  await vi.waitFor(() => expect(read.size).toBeGreaterThan(0));
  page.editBook("book", { name: "The long hall" });
  await page.flush();
  expect(read.size).toBeLessThan(entries.length);
  expect(await stored(data, record.id)).toMatchObject({ name: "The long hall" });
  // The rest still arrives.
  await vi.waitFor(() => expect(page.lore.every(({ summary }) => summary === "Dusty")).toBe(true));
  expect(page.lore).toHaveLength(entries.length);
  spy.mockRestore();
  page.close();
});

test("a new picture can be taken back at the character", async () => {
  const data = await device();
  const record = newThing("character");
  await data.save(record);
  const page = await openPage(data, record.id);
  vi.spyOn(data, "savePicture").mockResolvedValue(crypto.randomUUID());
  await page.savePicture(record.id, new Uint8Array());
  expect(page.changedAt).toBe(`${record.id}/picture`);
  page.undo();
  expect(page.person?.picture).toBeNull();
  page.close();
});

test("something new goes again if nothing was written in it, and only then", async () => {
  const data = await device();
  const persona = newPlayed();
  const played = { id: persona.id, collection: "persona" as const, parent: null, content: persona };
  for (const record of [newThing("character"), newThing("lorebook"), played]) {
    await data.save(record);
    // Not on the way to another page of theirs.
    await (await openPage(data, record.id)).leave(true);
    expect(await data.get(record.id)).toBeDefined();
    await (await openPage(data, record.id)).leave();
    expect(await stored(data, record.id), record.collection).toBeUndefined();

    await data.save(record);
    const page = await openPage(data, record.id);
    if (record.collection === "lorebook") page.editBook("book", { summary: "Tides" }, true);
    else page.editPiece(record.id, "summary", { summary: "Tides" }, true);
    // Typed last, and not in the store yet.
    await page.leave();
    expect(await stored(data, record.id), record.collection).toMatchObject({ summary: "Tides" });
  }
});

test("an empty lorebook stays if it has lore or a character uses it", async () => {
  const data = await device();
  const [full, given, wren] = [newThing("lorebook"), newThing("lorebook"), newThing("character")];
  const voice = { ...(wren.content as Piece).voice!, books: [given.id] };
  await data.saveAll([full, given, { ...wren, content: { ...(wren.content as Piece), voice } }]);
  const page = await openPage(data, full.id);
  const entry = page.addLore("lore", { built_in: "place" }, "The pier");
  await page.leave();
  await (await openPage(data, given.id)).leave();
  // The page of an entry never takes the entry away.
  await (await openPage(data, entry)).leave();
  for (const id of [full.id, given.id, entry]) expect(await stored(data, id)).toBeDefined();
});

test("an AI may read only for as long as the page is open", async () => {
  const data = await device();
  const persona = newPersona("Robin", "");
  await data.save({ id: persona.id, collection: "persona", parent: null, content: persona });
  const service = { own: crypto.randomUUID() };
  const page = await openPage(data, persona.id);
  expect(page.allows(service)).toBe(false);
  page.allow(service);
  page.allow(service);
  expect(page.readers).toEqual([service]);
  await page.flush();
  expect(JSON.stringify(await stored(data, persona.id))).not.toContain(service.own);
  page.close();
  const again = await openPage(data, persona.id);
  expect(again.allows(service)).toBe(false);
  again.close();
});
