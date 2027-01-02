// @vitest-environment node
import { beforeAll, afterAll, expect, test } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import type { Scene } from "../../../protocol/Scene";
import type { StoryMap } from "../../../protocol/StoryMap";
import { beginFrom, draftsOf } from "../../chat/begin";
import { Story } from "../../chat/story.svelte";
import { Device, loadVault, TestServer } from "../../data/testing";
import { OffPageMap } from "../../map/off-page.svelte";
import { type Going, planFor } from "../clearing";
import { copyExample, examples } from "../examples";
import { newPersona } from "../personas";
import { recordsOf } from "../records";
import { NeededThere, removeOriginal } from "../removing";
import { lastsFor, readTrash } from "./groups";
import { bringBack, DAYS, deleteForGood, throwAway, throwOne } from "./throwing";

loadVault();
let server: TestServer;
beforeAll(async () => void (server = await TestServer.start()), 300_000);
afterAll(() => server.stop());

async function inn(change: (piece: Piece) => Piece = (one) => one) {
  const someone = await server.signUp();
  const { data } = await Device.open(someone);
  const records = recordsOf(await copyExample(examples[0]!, [])).map((one) =>
    one.collection === "character" ? { ...one, content: change(one.content as Piece) } : one,
  );
  const scene = records.at(-1)!.content as Scene;
  const people = records.flatMap(({ collection, content }) => (collection === "character" ? [content as Piece] : []));
  const persona = newPersona("Sam", "Tall.");
  const story = draftsOf(beginFrom(scene, persona, scene.openings[0], new Map(people.map((one) => [one.id, one]))));
  await data.saveAll([...records, { id: persona.id, collection: "persona", parent: null, content: persona }, ...story]);
  await data.sync();
  const idOf = (name: string) => people.find((one) => one.name.startsWith(name))!.id;
  const going = {
    scene: { id: scene.id, name: scene.name, what: "scene" } as Going,
    story: { id: story[0]!.id!, name: "The inn", what: "story" } as Going,
  };
  return { someone, data, scene, story: story[0]!.id!, marta: idOf("Marta"), osric: idOf("Osric"), pim: idOf("Pim"), going };
}

test("a scene stands with its story and its people, and who went before it stands apart", async () => {
  const { data, scene, story, marta, osric, pim, going } = await inn();
  await throwOne(data, osric);
  const { groups: first } = await readTrash(data);
  expect(first).toMatchObject([{ title: scene.name, what: "still", ids: [osric], ends: [osric] }]);

  const chosen = [going.scene, going.story];
  expect(await throwAway(data, chosen, (await planFor(data, chosen)).along)).toEqual([]);
  const { groups, unreadable } = await readTrash(data);
  expect(unreadable).toBe(false);
  expect(groups).toHaveLength(2);
  const [whole, alone] = [groups.find(({ home }) => home)!, groups.find(({ home }) => !home)!];
  expect(whole).toMatchObject({ what: "scene", home: scene.id, title: scene.name });
  expect(whole.things.filter(({ kind }) => kind === "people").map(({ id }) => id).sort()).toEqual([marta, pim].sort());
  expect(whole.things.find(({ kind }) => kind === "stories")).toMatchObject({ id: story, line: "1 message" });
  // The story kept a copy of whoever was deleted before it, so they stay where they are.
  expect(whole.ids).not.toContain(osric);
  expect(alone).toMatchObject({ what: "later", ids: [osric] });

  // The story alone comes with everybody that it needs.
  const one = whole.things.find(({ kind }) => kind === "stories")!;
  await bringBack(data, one.needs);
  const played = new Story(data, story);
  await played.open();
  expect([marta, osric, pim].map((id) => played.pieces.get(id)?.name)).toEqual(["Marta Quill", "Osric Vane", "Pim Hallow"]);
  played.close();
  expect((await readTrash(data)).groups).toHaveLength(2);
}, 60_000);

test("nobody is deleted for good while a story in the trash can needs them", async () => {
  const { data, story, marta, going } = await inn();
  await throwAway(data, [going.story], []);
  await throwAway(data, [going.scene], []);
  // They went later, without the story keeping a copy.
  await throwOne(data, marta);
  const { groups } = await readTrash(data);
  const hers = groups.find(({ things }) => things.some(({ id }) => id === marta) && things.length === 1)!;
  expect(hers.ends).toEqual([]);
  expect(groups.find(({ home }) => home === story)!.ids).toContain(marta);
  await bringBack(data, [marta]);
  await expect(removeOriginal(data, marta)).rejects.toBeInstanceOf(NeededThere);
  expect(await data.get(marta)).toBeDefined();
  await deleteForGood(data, [story, going.scene.id]);
  await removeOriginal(data, marta);
  expect(await data.getLying(marta)).toBeUndefined();
}, 60_000);

test("whom the person would find out about by playing is covered", async () => {
  const { data, osric } = await inn((one) => (one.name.startsWith("Osric") ? { ...one, spoiler: true } : one));
  await throwOne(data, osric);
  expect((await readTrash(data)).groups[0]!.things).toMatchObject([{ id: osric, covered: true }]);
}, 60_000);

test("the page says when a list of what lies there does not open", async () => {
  const { data } = await inn();
  await data.save({ collection: "settings", content: { about: "trash", form: 2, things: [{ id: crypto.randomUUID() }] } });
  expect((await readTrash(data)).unreadable).toBe(true);
}, 60_000);

test("it says how long something still lies there", () => {
  const now = new Date(2027, 0, 20, 12).getTime();
  const ago = (days: number) => lastsFor(now - days * 86_400_000, now);
  expect(ago(0)).toEqual({ line: `Deleted today, ${DAYS} days left`, soon: false });
  expect(ago(1).line).toBe("Deleted yesterday, 29 days left");
  expect(ago(29)).toEqual({ line: "Deleted 29 days ago, 1 day left", soon: true });
  expect(ago(40).line).toBe("Deleted 40 days ago, goes the next time you open InnKeeper");
  expect(lastsFor(null).soon).toBe(false);
});

test("the map of a scene goes into the trash can with it, comes back with it, and ends with it", async () => {
  const { someone, data, scene, going } = await inn();
  const page = (await OffPageMap.open(data, { scene: scene.id }))!;
  expect(page.propose("add place: Stable north of The Lantern Inn", "", false, false).problems).toEqual([]);
  expect(await page.keep()).toBe(true);
  page.close();
  await data.sync();
  const { data: laptop } = await Device.open(someone);
  await laptop.sync();
  const before = await data.list<StoryMap>("map", scene.id);
  expect(before).toHaveLength(1);
  const map = before[0]!.id;

  await throwAway(data, [going.scene], []);
  await laptop.sync();
  for (const one of [data, laptop]) {
    expect(await one.get(map)).toBeUndefined();
    expect(await one.list("map", scene.id)).toEqual([]);
  }
  const { groups } = await readTrash(laptop);
  expect(groups).toMatchObject([{ home: scene.id, changed: false }]);
  expect(groups[0]!.things.filter(({ kind }) => kind === "map")).toMatchObject([{ id: map, needs: [] }]);

  expect(await bringBack(laptop, [scene.id])).toEqual([scene.id]);
  await laptop.sync();
  await data.sync();
  expect(await data.list<StoryMap>("map", scene.id)).toEqual(before);

  // Whoever changed only the map went on with the scene.
  await throwAway(data, [going.scene], []);
  const content = (before[0] as { content: StoryMap }).content;
  await laptop.save({ id: map, collection: "map", parent: scene.id, content: { ...content, name: "The pass" } });
  await laptop.sync();
  await data.sync();
  expect(await data.changedLying()).toEqual(new Set([scene.id]));

  await deleteForGood(data, [scene.id]);
  await data.sync();
  await laptop.sync();
  for (const one of [data, laptop]) expect(await one.getLying(map)).toBeUndefined();
  laptop.close();
}, 60_000);

test("a map inside a place does not say what it is called", async () => {
  const { data, scene, going } = await inn();
  const page = (await OffPageMap.open(data, { scene: scene.id }))!;
  expect(page.propose("add 1 building: Chapel", "", false, false).problems).toEqual([]);
  expect(await page.keep()).toBe(true);
  page.close();
  const [outer] = await data.list<StoryMap>("map", scene.id);
  if (outer?.state !== "open") throw new Error("not open");
  const save = (content: StoryMap) => data.save({ id: content.id, collection: "map", parent: scene.id, content });
  await save({ ...outer.content, name: "The pass" });
  await save({ ...outer.content, id: crypto.randomUUID(), name: "Where Osric hides", inside: "loose:chapel" });
  await throwAway(data, [going.scene], []);
  const { groups } = await readTrash(data);
  const names = groups[0]!.things.filter(({ kind }) => kind === "map").map(({ name }) => name);
  expect(names.sort()).toEqual(["A map inside it", "The pass"]);
});
