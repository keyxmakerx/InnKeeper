// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import { initSync } from "../../wasm/inn_wasm";
import { beginFrom, draftsOf } from "../chat/begin";
import type { Data } from "../data";
import { Device, TestServer } from "../data/testing";
import { copyExample, examples } from "./examples";
import { newPersona } from "./personas";
import { recordsOf } from "./records";
import { removeOriginal } from "./removing";
import { ScenePage } from "./scene.svelte";
import { ThingPage } from "./thing.svelte";

let server: TestServer;
beforeAll(async () => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

/** The inn as a scene of the user's own, and a story that began from it. */
async function start() {
  const { data } = await Device.open(await server.signUp());
  const records = recordsOf(await copyExample(examples[0]!, []));
  const scene = records.at(-1)!.content as Scene;
  const cast = new Map(
    records.flatMap(({ collection, id, content }) =>
      collection === "character" ? [[id, content as Piece] as const] : [],
    ),
  );
  const persona = newPersona("Sam", "Tall.");
  const story = draftsOf(beginFrom(scene, persona, scene.openings[0], cast));
  await data.saveAll([
    ...records,
    { id: persona.id, collection: "persona", parent: null, content: persona },
    ...story,
  ]);
  const page = new ScenePage(data, scene.id);
  await page.open();
  expect(page.state).toBe("open");
  return { data, page, scene, story: story[0]!.id! };
}
const stored = async <T>(data: Data, id: string) => {
  const item = await data.get<T>(id);
  return item?.state === "open" ? item.content : undefined;
};

test("everything a scene says is changed, saved and taken back, and its stories stay", async () => {
  const { data, page, scene, story } = await start();
  const before = JSON.stringify(await stored(data, story));
  expect(page.cast.map(({ piece }) => piece.name)).toEqual(["Marta Quill", "Osric Vane", "Pim Hallow"]);
  expect(page.lore.length).toBeGreaterThan(3);
  expect(page.unreadable).toBe(0);

  page.edit("front", { name: "Snowed Out", summary: "Outside." }, true);
  page.edit("situation/text", { sections: [{ ...scene.sections[0]!, text: "The door is locked." }] }, true);
  page.edit("turns", { turns: { ...scene.turns, order: "manual" } });
  page.edit("ways", { openings: scene.openings.slice(0, 1) });
  await page.flush();
  expect(await stored<Scene>(data, scene.id)).toMatchObject({
    name: "Snowed Out",
    summary: "Outside.",
    sections: [{ text: "The door is locked." }],
    turns: { order: "manual" },
    openings: [{ id: scene.openings[0]!.id }],
  });
  page.undo();
  await page.flush();
  expect((await stored<Scene>(data, scene.id))?.openings).toEqual(scene.openings);
  expect(JSON.stringify(await stored(data, story))).toBe(before);
  page.close();
});

test("people are made, grouped and taken out, and nobody who left speaks first", async () => {
  const { data, page, scene } = await start();
  const osric = page.cast[1]!.piece.id;
  expect(scene.openings[1]!.speaker).toBe(osric);
  const made = page.addPerson("New person");
  expect(page.isUnnamed(made)).toBe(true);
  page.putInGroup(made, " Guests ");
  page.putInGroup(osric, "Guests");
  page.editMember(osric, "importance", { importance: "important" });
  page.takeOut(osric);
  await page.flush();
  const now = (await stored<Scene>(data, scene.id))!;
  expect(now.cast.map(({ piece }) => piece)).toEqual([...page.cast.map(({ piece }) => piece.id)]);
  expect(now.cast).toHaveLength(3);
  expect(now.cast.at(-1)).toMatchObject({ piece: made, group: now.groups[0]!.id });
  expect(now.groups.map(({ name }) => name)).toEqual(["Guests"]);
  expect(JSON.stringify(now.openings)).not.toContain(osric);
  // Only out of the scene.
  expect(await stored<Piece>(data, osric)).toMatchObject({ name: "Osric Vane" });
  expect(await stored<Piece>(data, made)).toMatchObject({ name: "New person" });
  page.putInGroup(made, "");
  expect(page.scene!.groups).toEqual([]);

  // And back in.
  await page.bringIn("character", [osric, page.id]);
  expect(page.cast.at(-1)!.piece.id).toBe(osric);
  page.close();
});

test("lore goes into the scene's lorebook, and one is made if it has none", async () => {
  const { data, page, scene } = await start();
  const place = page.addLore("world", { built_in: "place" }, "New place");
  await page.flush();
  expect((await data.get(place))?.parent).toBe(scene.books[0]);
  expect(page.lore.some(({ id }) => id === place)).toBe(true);

  page.takeBookOut(scene.books[0]!);
  expect(page.lore).toEqual([]);
  const other = page.addLore("events", { built_in: "event" }, "New event");
  await page.flush();
  const now = (await stored<Scene>(data, scene.id))!;
  expect(now.books).toHaveLength(1);
  expect(now.books).not.toEqual(scene.books);
  expect((await data.get(other))?.parent).toBe(now.books[0]);
  // The first one is still in the collection.
  expect(await data.get(scene.books[0]!)).toBeDefined();
  await page.bringIn("lorebook", scene.books);
  expect(page.lore.map(({ id }) => id)).toEqual(expect.arrayContaining([place, other]));
  page.close();
});

test("a character says how many stories a change reaches", async () => {
  const { data, page, story } = await start();
  const marta = page.cast[0]!.piece.id;
  expect(page.storiesWith(marta)).toBe(1);
  page.editPiece(marta, `${marta}/name`, { name: "Marta the Elder" }, true);
  await page.flush();
  expect(await stored<Piece>(data, marta)).toMatchObject({ name: "Marta the Elder" });
  expect((await stored<SavedRoleplay>(data, story))!.cast.some(({ piece }) => piece === marta)).toBe(true);
  page.close();
});

test("the page is for scenes, and that of a character is not", async () => {
  const { data, page, scene } = await start();
  const character = page.cast[0]!.piece.id;
  page.close();
  const wrong = new ScenePage(data, character);
  await wrong.open();
  expect(wrong.state).toBe("gone");
  const thing = new ThingPage(data, scene.id);
  await thing.open();
  expect(thing.state).toBe("gone");

  const open = new ScenePage(data, scene.id);
  await open.open();
  await data.remove(scene.id);
  await expect.poll(() => open.state).toBe("gone");
});

test("whoever is deleted leaves the scenes that stay, and an empty place from before can be taken out", async () => {
  const { data, page, scene } = await start();
  const osric = page.cast[1]!.piece.id;
  await page.flush();
  page.close();
  await removeOriginal(data, osric);
  const now = (await stored<Scene>(data, scene.id))!;
  expect(JSON.stringify([now.cast, now.openings])).not.toContain(osric);
  expect(now.cast).toHaveLength(scene.cast.length - 1);

  // As an earlier version left it.
  await data.saveAll([{ id: scene.id, collection: "scene", parent: null, content: scene }]);
  const again = new ScenePage(data, scene.id);
  await again.open();
  expect(again.empty).toEqual([osric]);
  again.clearEmpty();
  await again.flush();
  expect(again.empty).toEqual([]);
  expect((await stored<Scene>(data, scene.id))!.cast).toHaveLength(scene.cast.length - 1);
  again.close();
});
