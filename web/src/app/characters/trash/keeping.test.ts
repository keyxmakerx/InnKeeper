// @vitest-environment node
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import type { Scene } from "../../../protocol/Scene";
import { beginFrom, draftsOf } from "../../chat/begin";
import { Story } from "../../chat/story.svelte";
import type { Data, Draft } from "../../data";
import { Device, loadVault, TestServer } from "../../data/testing";
import { settled, type Trash } from "../../data/trash";
import { copyExample, examples } from "../examples";
import { newPersona } from "../personas";
import { recordsOf } from "../records";
import { clearOld, keepTrash } from "./keeping";
import { readTrash } from "./groups";
import { DAYS, throwAway, throwOne } from "./throwing";

loadVault();
let server: TestServer;
beforeAll(async () => void (server = await TestServer.start()), 300_000);
afterAll(() => server.stop());

const DAY = 86_400_000;
/** So many days and a minute later, by the clock of the server, whose answers only name the second. */
const after = (days: number, ...all: Data[]) => {
  for (const data of all) {
    const at = data.serverNow()! + days * DAY + 60_000;
    data.serverNow = () => at;
  }
};
const lying = async (data: Data) => (await data.lying()).flatMap(({ trash }) => trash.things.map(({ id }) => id)).sort();

async function inn() {
  const person = await server.signUp();
  const [phone, laptop] = [await Device.open(person), await Device.open(person)];
  const records = recordsOf(await copyExample(examples[0]!, []));
  const scene = records.at(-1)!.content as Scene;
  const people = records.flatMap(({ collection, content }) => (collection === "character" ? [content as Piece] : []));
  const persona = newPersona("Sam", "Tall.");
  const begin = (): Draft[] => draftsOf(beginFrom(scene, persona, scene.openings[0], new Map(people.map((one) => [one.id, one]))));
  await phone.data.saveAll([...records, { id: persona.id, collection: "persona", parent: null, content: persona }]);
  await phone.data.sync();
  await laptop.data.sync();
  const [marta, osric] = ["Marta", "Osric"].map((name) => people.find((one) => one.name.startsWith(name))!.id) as [string, string];
  return { phone, laptop, data: phone.data, scene, begin, marta, osric };
}

test("after 30 days by the server's clock it is gone on every device, and not a day before", async () => {
  const { data, laptop, marta, osric } = await inn();
  await throwOne(data, marta);
  after(DAYS - 1, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([marta]);
  await throwOne(data, osric);
  after(1, data);
  await clearOld(data);
  expect(await data.getLying(marta)).toBeUndefined();
  expect(await lying(data)).toEqual([osric]);
  await laptop.data.sync();
  expect(await laptop.data.getLying(marta)).toBeUndefined();
  expect(await lying(laptop.data)).toEqual([osric]);
}, 60_000);

test("what was changed after it was deleted waits for another 30 days", async () => {
  const { data, laptop, begin } = await inn();
  const drafts = begin();
  const [story, other] = [drafts[0]!.id!, crypto.randomUUID()];
  await data.saveAll([...drafts, { id: other, collection: "chat", content: { ...(drafts[0]!.content as object), id: other } }]);
  await data.sync();
  await laptop.data.sync();
  await throwAway(data, [story, other].map((id) => ({ id, name: "", what: "story" as const })), []);
  const message = drafts.find(({ collection }) => collection === "message")!;
  await laptop.data.save({ ...message, content: { ...(message.content as object), text: "Later." } });
  await laptop.data.sync();
  await data.sync();
  after(DAYS, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([story]);
  expect((await data.lying())[0]!.trash.at).toBe(data.serverNow());
  expect(await data.changedLying()).toEqual(new Set());
}, 60_000);

test("whoever a scene in the trash can still has stays as long as it does", async () => {
  const { data, scene, marta } = await inn();
  await data.putAway([marta], { chosen: [marta], places: [], books: [] });
  const at = (await data.lying())[0]!.trash.at!;
  // The scene went ten days later, and still names her.
  await data.putAway([scene.id], { chosen: [scene.id], places: [], books: [] });
  for (const { id, trash } of await data.lying()) {
    if (trash.things[0]!.id === marta) await data.save({ id, collection: "settings", content: { ...trash, at: at - 10 * DAY } });
  }
  after(DAYS - 10, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([marta, scene.id].sort());
  after(10, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([]);
}, 60_000);

test("what was deleted before any server said the time begins to count then", async () => {
  const { data, marta } = await inn();
  await data.putAway([marta], { chosen: [marta], places: [], books: [] });
  const [{ id, trash }] = (await data.lying()) as [Awaited<ReturnType<Data["lying"]>>[number]];
  await data.save({ id, collection: "settings", content: { ...trash, at: null } });
  await clearOld(data);
  expect((await data.lying())[0]!.trash.at).toBeGreaterThan(0);
  expect(await lying(data)).toEqual([marta]);
}, 60_000);

test("a story that another device began with somebody who lies there keeps a copy of them", async () => {
  const { data, laptop, begin, marta } = await inn();
  await throwOne(data, marta);
  const story = begin();
  await laptop.data.saveAll(story);
  await laptop.data.sync();
  await data.sync();
  const stop = keepTrash(data);
  await expect.poll(async () => (await data.list("own", story[0]!.id!)).length, { timeout: 10_000 }).toBeGreaterThan(0);
  stop();
  after(DAYS, data);
  await clearOld(data);
  expect(await data.getLying(marta)).toBeUndefined();
  const played = new Story(data, story[0]!.id!);
  await played.open();
  expect(played.pieces.get(marta)?.name).toBe("Marta Quill");
  played.close();
}, 60_000);

test("while a story in the trash can does not open, nobody goes whom it may need", async () => {
  const { data, begin, marta } = await inn();
  const drafts = begin();
  const story = drafts[0]!.id!;
  await data.saveAll(drafts);
  await data.sync();
  await data.putAway([story, marta], { chosen: [story, marta], places: [], books: [] });
  // Another device with a newer app went on with it.
  await data.save({ id: story, collection: "chat", content: { ...(drafts[0]!.content as object), form: 99, cast: "new" } });
  await data.sync();
  const { groups } = await readTrash(data);
  expect(groups.find(({ home }) => home === story)!.ends).toContain(story);
  expect(groups.find(({ things }) => things.some(({ id }) => id === marta))!.ends).toEqual([]);
  after(DAYS, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([marta, story].sort());
  after(DAYS, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([]);
}, 60_000);

test("whoever waits for another 30 days keeps their lorebook", async () => {
  const { data, marta } = await inn();
  const book = await data.save({ collection: "lorebook", content: { name: "Tides" } });
  const item = (await data.get<Piece>(marta))!;
  const hers = item.state === "open" ? item.content : undefined;
  const now = { ...hers!, voice: { ...hers!.voice!, books: [book] } };
  await data.save({ id: marta, collection: "character", content: now });
  await data.sync();
  await data.putAway([marta, book], { chosen: [marta, book], places: [], books: [] });
  await data.save({ id: marta, collection: "character", content: { ...now, summary: "Changed." } });
  await data.sync();
  after(DAYS, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([marta, book].sort());
}, 60_000);

test("two versions of a list do not note where somebody stood who is gone for good", () => {
  const place = (piece: string) => ({ scene: "scene", member: { piece }, group: null, speaks: [], stands: [] });
  const [a, b] = [{ id: "a", sum: 1 }, { id: "b", sum: 1 }];
  const mine: Trash = { about: "trash", form: 1, at: 1, chosen: ["a"], things: [a, b], places: [place("a"), place("b")], books: [{ scene: "scene", book: "a" }] };
  const { places, books } = settled(mine, { ...mine, things: [b], places: [], books: [] });
  expect(places.map(({ member }) => member.piece)).toEqual(["b"]);
  expect(books).toEqual([]);
});

test("somebody changed waits, and so does their lorebook", async () => {
  const { data, laptop, marta } = await inn();
  const book = await data.save({ collection: "lorebook", content: { name: "Hers", look_back: null } });
  const her = (await data.getLying<Piece>(marta)) as { content: Piece };
  await data.save({ id: marta, collection: "character", content: { ...her.content, voice: { ...her.content.voice!, books: [book] } } });
  await data.sync();
  await laptop.data.sync();
  await data.putAway([marta, book], { chosen: [marta, book], places: [], books: [] });
  await data.sync();
  const now = (await laptop.data.getLying<Piece>(marta)) as { content: Piece };
  await laptop.data.save({ id: marta, collection: "character", content: { ...now.content, summary: "Changed." } });
  await laptop.data.sync();
  await data.sync();
  expect(await data.changedLying()).toEqual(new Set([marta]));
  after(DAYS, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([marta, book].sort());
}, 60_000);

test("a story that does not open keeps whom it may need", async () => {
  const { data, begin, marta } = await inn();
  const drafts = begin();
  const story = drafts[0]!.id!;
  await data.saveAll(drafts);
  await data.sync();
  await data.putAway([marta], { chosen: [marta], places: [], books: [] });
  const [{ id, trash }] = (await data.lying()) as [Awaited<ReturnType<Data["lying"]>>[number]];
  await data.save({ id, collection: "settings", content: { ...trash, at: trash.at! - 10 * DAY } });
  // As a newer InnKeeper would write it.
  await data.save({ id: story, collection: "chat", content: { ...(drafts[0]!.content as object), characters: "?" } });
  await data.putAway([story], { chosen: [story], places: [], books: [] });
  await data.sync();
  after(DAYS - 10, data);
  await clearOld(data);
  expect(await lying(data)).toEqual([marta, story].sort());
}, 60_000);
