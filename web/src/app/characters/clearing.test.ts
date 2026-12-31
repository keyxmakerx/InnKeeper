import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import { initSync } from "../../wasm/inn_wasm";
import { playInn } from "../chat/testing";
import type { Item } from "../data";
import { clear, type Going, planFor, planner } from "./clearing";
import { grouped, homesOf, inNone, standFor, whereItStands } from "./homes";
import { emptyBook } from "./records";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** A story of the inn, whose scene can be left out. */
async function inn(withScene = true) {
  const { story, store, data, who } = await playInn();
  const [scene] = [...store.items.values()].filter(({ collection }) => collection === "scene") as Item<Scene>[];
  if (!withScene) await store.remove(scene!.id);
  const content = <T>(id: string) => (store.items.get(id) as { content: T }).content;
  const change = async (id: string, part: object) => {
    const item = store.items.get(id)!;
    if (item.state !== "open") throw new Error("closed");
    await store.saveAll([{ ...item, content: { ...(item.content as object), ...part } }]);
  };
  const going: Going = { id: story.id, name: "The inn", what: "story" };
  const scenes: Going = { id: scene!.id, name: "Its scene", what: "scene" };
  return { story, store, data, who, content, change, going, scene: scenes };
}
const names = (all: readonly { name: string }[]) => all.map(({ name }) => name).sort();
const EVERYBODY = ["Marta Quill", "Osric Vane", "Pim Hallow"];

test("a list shows a scene once, with the stories that began from it", async () => {
  const { data, who, store, scene } = await inn();
  const pieces = (await data.list<Piece>("character")).flatMap((one) => (one.state === "open" ? [one.content] : []));
  expect(pieces.every((one) => one.for_story)).toBe(true);
  const stray = { ...pieces[0]!, id: crypto.randomUUID(), name: "Nobody's" };
  const groups = grouped([...pieces, stray], await homesOf(data), ({ id }) => id);
  expect(groups.map(({ home, stories, items }) => [home?.id, stories, names(items)])).toEqual([
    [scene.id, 1, EVERYBODY],
    [undefined, 0, ["Nobody's"]],
  ]);
  const title = store.items.get(scene.id) as { content: Scene };
  expect(whereItStands(who.Marta.character, await homesOf(data))).toBe(`In “${title.content.name}”`);
  expect(whereItStands(stray.id, await homesOf(data))).toBe("In no story any more");
});

test("that something is in no story is said only when that is sure", async () => {
  const { data, store } = await inn();
  const id = crypto.randomUUID();
  expect(inNone(undefined)).toBe("Made for a story");
  expect(whereItStands(id, undefined)).toBe("Made for a story");
  const closed = { id: crypto.randomUUID(), collection: "scene", parent: null, synced: true, state: "damaged" };
  store.items.set(closed.id, closed as unknown as Item);
  expect(whereItStands(id, await homesOf(data))).toBe("Perhaps in a story that does not open here");
});

test("whoever is kept in Yours while the window is open stays, with their lorebook", async () => {
  const { data, who, going, change, store, content } = await inn(false);
  const { along } = await planFor(data, [going]);
  const marta = who.Marta.character;
  const hers = content<Piece>(marta).voice!.books;
  expect(along.map(({ id }) => id)).toEqual(expect.arrayContaining([marta, ...hers]));
  await change(marta, { for_story: false });
  const kept = await clear(data, [going], along);
  expect(kept.map(({ id }) => id).sort()).toEqual([marta, ...hers].sort());
  for (const { id } of kept) expect(store.items.has(id)).toBe(true);
  expect(store.items.has(who.Pim.character)).toBe(false);
});

test("a lorebook stays with somebody who could not be deleted", async () => {
  const { data, who, going, store, content } = await inn(false);
  const { along } = await planFor(data, [going]);
  const marta = who.Marta.character;
  const hers = content<Piece>(marta).voice!.books;
  const { remove } = store;
  store.remove = async (id) => {
    if (id === marta) throw new Error("no connection");
    await remove(id);
  };
  const kept = await clear(data, [going], along);
  expect(kept.map(({ id }) => id).sort()).toEqual([marta, ...hers].sort());
});

test("whoever is kept among the templates brings their lorebook along", async () => {
  const { data, who, content, change, store } = await inn();
  const book = { ...emptyBook(), name: "Keys", for_story: true };
  await store.saveAll([{ id: book.id, collection: "lorebook", content: book }]);
  const { character: marta } = who.Marta;
  await change(marta, { voice: { ...content<Piece>(marta).voice!, books: [book.id] } });
  await standFor(data, [marta], false);
  expect([content<Piece>(marta).for_story, content<Piece>(book.id).for_story]).toEqual([false, false]);
  await standFor(data, [marta], true);
  expect([content<Piece>(marta).for_story, content<Piece>(book.id).for_story]).toEqual([true, false]);
});

test("with a story go those who are only in it, and no templates", async () => {
  const { data, who, going, scene, change, store } = await inn();
  // The scene uses them too.
  expect(await planFor(data, [going])).toMatchObject({ along: [] });
  await change(who.Osric.character, { for_story: false });
  const { along, closed } = await planFor(data, [going, scene]);
  expect(closed).toEqual([]);
  expect(names(along.filter(({ what }) => what === "character"))).toEqual(["Marta Quill", "Pim Hallow"]);
  expect(along.some(({ what }) => what === "lorebook")).toBe(true);
  expect(await clear(data, [going, scene], along)).toEqual([]);
  const left = [...store.items.values()].map(({ collection }) => collection);
  expect(left).not.toContain("chat");
  expect(left).not.toContain("own");
  expect(left).not.toContain("lorebook");
  expect(left.filter((one) => one === "character")).toHaveLength(1);
  expect(store.items.has(who.Osric.character)).toBe(true);
});

test("a lorebook that somebody else has too stays", async () => {
  const { data, who, going, content, store } = await inn(false);
  const { along } = await planFor(data, [going]);
  const book = along.find(({ what }) => what === "lorebook")!;
  const marta = content<Piece>(who.Marta.character);
  const other = { ...marta, id: crypto.randomUUID(), for_story: false, voice: { ...marta.voice!, books: [book.id] } };
  await store.saveAll([{ id: other.id, collection: "character", content: other }]);
  expect((await planFor(data, [going])).along.map(({ id }) => id)).not.toContain(book.id);
  // Also if that came in after the window had opened.
  const kept = await clear(data, [going], along);
  expect(kept.map(({ id }) => id)).toEqual([book.id]);
  expect(store.items.has(book.id)).toBe(true);
});

test("the window can say that a name stays in the connections of somebody who stays", async () => {
  const { data, who, content, store } = await inn();
  const going: Going = { id: who.Pim.character, name: "Pim", what: "character" };
  expect((await planFor(data, [going])).named).toBe(false);
  const marta = content<Piece>(who.Marta.character);
  const ties = [{ id: crypto.randomUUID(), to: going.id, name: "Pim", what: "sister", line: "", reader: "everyone" as const }];
  await store.saveAll([{ id: marta.id, collection: "character", content: { ...marta, ties } }]);
  expect((await planFor(data, [going])).named).toBe(true);
  expect((await planFor(data, [going, { ...going, id: marta.id }])).named).toBe(false);
});

test("while something does not open, nobody is offered", async () => {
  const { data, going, store } = await inn(false);
  const closed = { id: crypto.randomUUID(), collection: "chat", parent: null, synced: true, state: "damaged" } as unknown as Item;
  store.items.set(closed.id, closed);
  expect(await planFor(data, [going])).toMatchObject({ along: [], closed: [{ id: closed.id }] });
  store.items.delete(closed.id);
  store.items.set(closed.id, { ...closed, collection: "character" } as Item);
  expect(await planFor(data, [going])).toMatchObject({ along: [], closed: [], unreadable: true });
});

test("what could not be deleted is said, and the others go", async () => {
  const { data, who, store } = await inn();
  const going = [who.Marta, who.Pim].map(({ character: id }): Going => ({ id, name: id, what: "character" }));
  expect([...(await planFor(data, going)).uses.values()]).toEqual([
    { stories: 1, scenes: 1 },
    { stories: 1, scenes: 1 },
  ]);
  const { remove } = store;
  store.remove = async (id) => {
    if (id === who.Marta.character) throw new Error("no connection");
    await remove(id);
  };
  const gone: string[] = [];
  const kept = await clear(data, going, [], (id) => gone.push(id));
  expect(kept.map(({ id }) => id)).toEqual([who.Marta.character]);
  expect(gone).toEqual([who.Pim.character]);
});

test("if the story stays, so does everybody in it", async () => {
  const { data, going, store } = await inn(false);
  const { along } = await planFor(data, [going]);
  store.remove = async () => {
    throw new Error("no connection");
  };
  const before = store.items.size;
  const kept = await clear(data, [going], along);
  expect(kept).toHaveLength(along.length + 1);
  expect(store.items.size).toBe(before);
});

test("nobody goes along before the server has the last word", async () => {
  const offline = await inn(false);
  const { along } = await planFor(offline.data, [offline.going]);
  offline.store.sync = async () => {
    throw new Error("no connection");
  };
  const kept = await clear(offline.data, [offline.going], along);
  expect(kept.map(({ id }) => id).sort()).toEqual(along.map(({ id }) => id).sort());
  for (const { id } of along) expect(offline.store.items.has(id)).toBe(true);

  // Another device has played on in it, so it can come back.
  const { data, going, store } = await inn(false);
  const theirs = (await planFor(data, [going])).along;
  const story = store.items.get(going.id)!;
  store.conflicts = async () => [{ id: going.id, mine: undefined, theirs: story, common: undefined, versions: "" }] as never;
  expect(await clear(data, [going], theirs)).toHaveLength(theirs.length);
  for (const { id } of theirs) expect(store.items.has(id)).toBe(true);
});

test("a story that arrives at the last moment keeps its people", async () => {
  const { data, who, going, store } = await inn(false);
  const { along } = await planFor(data, [going]);
  const story = store.items.get(going.id) as Item & { content: object };
  const id = crypto.randomUUID();
  store.sync = async () => void store.items.set(id, { ...story, id, content: { ...story.content, id } } as Item);
  await clear(data, [going], along);
  expect(store.items.has(who.Marta.character)).toBe(true);
});

test("a lorebook that a persona has too stays", async () => {
  const { data, who, going, content, store } = await inn(false);
  const book = (await planFor(data, [going])).along.find(({ what }) => what === "lorebook")!.id;
  const marta = content<Piece>(who.Marta.character);
  const id = crypto.randomUUID();
  await store.saveAll([{ id, collection: "persona", content: { ...marta, id, for_story: false, voice: { ...marta.voice!, books: [book] } } }]);
  expect((await planFor(data, [going])).along.map((one) => one.id)).not.toContain(book);
});

test("whoever leaves a story out of the list keeps its people too", async () => {
  const { data, who, going, scene } = await inn();
  const { plan } = await planner(data, [going, scene]);
  expect(names(plan([going, scene]).along.filter(({ what }) => what === "character"))).toEqual(EVERYBODY);
  expect(plan([scene])).toMatchObject({ along: [] });
  expect(plan([])).toMatchObject({ along: [] });
  // What uses somebody counts again once it stays.
  const marta: Going = { id: who.Marta.character, name: "Marta", what: "character" };
  const { plan: both } = await planner(data, [going, scene, marta]);
  expect(both([going, scene, marta]).uses.get(marta.id)).toEqual({ stories: 0, scenes: 0 });
  expect(both([scene, marta]).uses.get(marta.id)).toEqual({ stories: 1, scenes: 0 });
});

test("the window lists a scene with the stories from it and all that belongs to it", async () => {
  const { data, who, going, scene, change } = await inn();
  await change(who.Osric.character, { for_story: false });
  const { sections, plan, whyStays } = await planner(data, [scene]);
  expect(sections).toHaveLength(1);
  const [{ lines }] = sections as [(typeof sections)[0]];
  const as = (how: string) => lines.filter((one) => one.as === how);
  expect(as("asked").map(({ id }) => id)).toEqual([scene.id]);
  expect(as("linked").map(({ id }) => id)).toEqual([going.id]);
  expect(names(as("belongs").filter(({ what }) => what === "character"))).toEqual(EVERYBODY);
  // While the story stays, so does everybody in it. A template always does.
  const marta = who.Marta.character;
  expect(plan([scene]).along).toEqual([]);
  expect(whyStays(marta, [scene])).toMatch(/^Stays, because the story “.*” uses it$/);
  expect(plan([scene, going]).along.map(({ id }) => id)).toContain(marta);
  expect(whyStays(who.Osric.character, [scene, going])).toBe("Stays, because you keep it in Yours");
});

test("each thing stands once, under its story, and templates that were only swept up come last", async () => {
  const { data, who, scene, store, content } = await inn();
  const stray = { ...content<Piece>(who.Marta.character), id: crypto.randomUUID(), name: "Stray" };
  await store.saveAll([{ id: stray.id, collection: "character", content: stray }]);
  const all: Going[] = [who.Marta, who.Pim].map(({ character: id }) => ({ id, name: id, what: "character" }));
  const { sections } = await planner(data, [...all, { id: stray.id, name: "Stray", what: "character" }, { id: who.Osric.character, name: "Osric", what: "character", apart: true }]);
  expect(sections.map(({ id, lines }) => [id, lines.length])).toEqual([[scene.id, 2], ["", 1], ["apart", 1]]);
});

test("a story with others is never offered along with its scene", async () => {
  const { data, scene, going, content, change } = await inn();
  const { personas } = content<{ personas: object[] }>(going.id);
  await change(going.id, { personas: [...personas, { ...personas[0], id: crypto.randomUUID(), kind: "player" }] });
  const { sections } = await planner(data, [scene]);
  expect(sections.flatMap(({ lines }) => lines).some(({ as }) => as === "linked")).toBe(false);
});

test("what somebody would look at again shows in its print", async () => {
  const { data, who, scene, going, change } = await inn();
  const before = (await planner(data, [scene])).prints;
  expect((await planner(data, [scene])).prints).toEqual(before);
  await change(who.Marta.character, { summary: "Another line." });
  const after = (await planner(data, [scene])).prints;
  expect([...after].filter(([id, print]) => before.get(id) !== print).map(([id]) => id)).toEqual([who.Marta.character]);
  expect(before.has(going.id)).toBe(true);
});
