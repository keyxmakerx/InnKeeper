// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import engine from "../../../../../crates/inn-engine/tests/stored/0.1.0-beta.10.json";
import type { Piece } from "../../../protocol/Piece";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Scene } from "../../../protocol/Scene";
import { beginFrom, draftsOf } from "../../chat/begin";
import { Story } from "../../chat/story.svelte";
import { Playing } from "../../chat/playing.svelte";
import { savePlace } from "../../chat/shelf";
import { playInn } from "../../chat/testing";
import type { Data, Draft } from "../../data";
import trash from "../../data/stored/0.1.0-beta.10-trash.json";
import { Device, loadVault, type Person, TestServer } from "../../data/testing";
import { together } from "../../shell/clash/conflicts.svelte";
import { type Going, planFor } from "../clearing";
import { copyExample, examples } from "../examples";
import { newPersona } from "../personas";
import { recordsOf } from "../records";
import { bookToo, bringBack, deleteForGood, leaveCasts, NoRoom, throwAway, throwOne } from "./throwing";

loadVault();
let server: TestServer;
let person: Person;
let phone: Device;
let laptop: Device;
beforeAll(async () => void (server = await TestServer.start()), 300_000);
afterAll(() => server.stop());
beforeEach(async () => {
  person = await server.signUp();
  phone = await Device.open(person);
  laptop = await Device.open(person);
});
afterEach(() => {
  phone.data.close();
  laptop.data.close();
});

const stored = async <T>(data: Data, id: string) => {
  const item = await data.get<T>(id);
  return item?.state === "open" ? item.content : undefined;
};
const sceneOf = async (data: Data, id: string) => (await stored<Scene>(data, id))!;
const lying = async (data: Data) => (await data.lying()).flatMap(({ trash }) => trash.things.map(({ id }) => id));

/** The inn as a scene of the person's own, with a story from it, on both devices. */
async function inn() {
  const { data } = phone;
  const records = recordsOf(await copyExample(examples[0]!, []));
  const scene = records.at(-1)!.content as Scene;
  const people = records.flatMap(({ collection, content }) => (collection === "character" ? [content as Piece] : []));
  const persona = newPersona("Sam", "Tall.");
  const story = draftsOf(beginFrom(scene, persona, scene.openings[0], new Map(people.map((one) => [one.id, one]))));
  await data.saveAll([...records, { id: persona.id, collection: "persona", parent: null, content: persona }, ...story]);
  await data.sync();
  await laptop.data.sync();
  const idOf = (name: string) => people.find((one) => one.name.startsWith(name))!.id;
  const going = {
    scene: { id: scene.id, name: scene.name, what: "scene" } as Going,
    story: { id: story[0]!.id!, name: "The inn", what: "story" } as Going,
  };
  return { data, scene, story: story[0]!.id!, marta: idOf("Marta"), osric: idOf("Osric"), pim: idOf("Pim"), going };
}

test("somebody goes into the trash can, leaves the scene, and comes back to where they stood", async () => {
  const { data, scene, marta, story } = await inn();
  const before = await sceneOf(data, scene.id);
  await throwOne(data, marta);
  const now = await sceneOf(data, scene.id);
  expect(now.cast.map(({ piece }) => piece)).not.toContain(marta);
  expect(JSON.stringify(now)).not.toContain(marta);
  // The story keeps a copy of its own.
  const played = new Story(data, story);
  await played.open();
  expect(played.pieces.get(marta)?.name).toBe("Marta Quill");
  played.close();

  expect(await bringBack(data, [marta])).toEqual([marta]);
  const after = await sceneOf(data, scene.id);
  // Who stands first on a stage means nothing.
  const plain = (one: Scene) => ({ ...one, cast: [], groups: [], openings: one.openings.map((way) => ({ ...way, stage: [...way.stage].sort() })) });
  expect(plain(after)).toEqual(plain(before));
  expect(after.cast).toHaveLength(before.cast.length);
  expect(after.cast).toEqual(expect.arrayContaining(before.cast));
  expect(after.groups).toEqual(expect.arrayContaining(before.groups));
  expect((await stored<Piece>(data, marta))?.name).toBe("Marta Quill");
  expect(await data.lying()).toEqual([]);
}, 60_000);

test("a story and its scene go in one step with those who are only in them, and all come back as they were", async () => {
  const { data, scene, story, marta, osric, going } = await inn();
  await savePlace(data, story, { pinned: true, folder: "Winter", archived: false });
  const chosen = [going.scene, going.story];
  const { along } = await planFor(data, chosen);
  expect(along.map(({ id }) => id)).toEqual(expect.arrayContaining([marta, osric]));
  const before = [await sceneOf(data, scene.id), await stored(data, story), await data.count("message", story)];
  const own = await data.count("own", story);
  expect(await throwAway(data, chosen, along)).toEqual([]);
  expect(await data.lying()).toMatchObject([{ trash: { chosen: [scene.id, story], places: [] } }]);
  await laptop.data.sync();
  for (const one of [data, laptop.data]) {
    expect(await one.list("scene")).toEqual([]);
    expect(await one.list("chat")).toEqual([]);
    expect(await one.list("character")).toEqual([]);
  }
  // Nothing was copied into a story that goes too.
  await bringBack(laptop.data, await lying(laptop.data));
  await laptop.data.sync();
  await data.sync();
  expect([await sceneOf(data, scene.id), await stored(data, story), await data.count("message", story)]).toEqual(before);
  expect(await data.count("own", story)).toBe(own);
  const settings = await data.list<{ about: string }>("settings");
  expect(settings.some((one) => one.state === "open" && one.content.about === "story")).toBe(true);
}, 60_000);

test("a story with others is gone for good, and the rest can come back", async () => {
  const { data, story, going } = await inn();
  const saved = (await stored<SavedRoleplay>(data, story))!;
  await data.save({ id: story, collection: "chat", content: { ...saved, personas: saved.personas.map((one) => ({ ...one, kind: "player" })) } });
  await data.sync();
  expect(await throwAway(data, [going.scene, going.story], [])).toEqual([]);
  expect(await data.getLying(story)).toBeUndefined();
  expect(await lying(data)).toEqual([going.scene.id]);
}, 60_000);

test("a scene goes without a connection, and somebody whom a story uses does not", async () => {
  const { data, marta, going } = await inn();
  phone.network = () => Promise.reject(new TypeError("no network"));
  const kept = await throwAway(data, [going.scene, { id: marta, name: "Marta", what: "character" }], []);
  expect(kept).toMatchObject([{ id: marta }]);
  expect(await lying(data)).toEqual([going.scene.id]);
});

test("whoever another device put into a scene meanwhile leaves it again, and can come back to it", async () => {
  const { data, scene, marta, osric } = await inn();
  await throwOne(data, marta);
  await throwOne(data, osric);
  // The laptop does not know that yet, and makes another scene with her.
  const other = { ...(await sceneOf(laptop.data, scene.id)), id: crypto.randomUUID(), name: "Later" };
  await laptop.data.save({ id: other.id, collection: "scene", content: other });
  await laptop.data.sync();
  await leaveCasts(laptop.data);
  for (const one of [scene.id, other.id]) expect((await sceneOf(laptop.data, one)).cast).toHaveLength(1);
  await laptop.data.sync();
  await data.sync();
  // Both devices can do it at the same time, and nobody is asked anything.
  await leaveCasts(data);
  expect(await data.conflicts()).toEqual([]);
  await bringBack(data, [marta]);
  for (const one of [scene.id, other.id]) {
    const { cast } = await sceneOf(data, one);
    expect(cast.map(({ piece }) => piece)).toContain(marta);
    expect(cast.map(({ piece }) => piece)).not.toContain(osric);
  }
}, 60_000);

test("two devices that each throw away one of a scene need not ask anybody", async () => {
  const { data, scene, marta, osric } = await inn();
  await Promise.all([throwOne(data, marta), throwOne(laptop.data, osric)]);
  await data.sync();
  await laptop.data.sync();
  for (const one of [data, laptop.data]) {
    for (const conflict of await one.conflicts()) {
      const compared = together(conflict);
      expect(compared?.clashes).toEqual([]);
      const { content, parent } = compared!.joined as { content: unknown; parent: string | null };
      expect(await one.join(conflict, content, parent)).toBe(true);
    }
  }
  await data.sync();
  await laptop.data.sync();
  const { cast } = await sceneOf(laptop.data, scene.id);
  expect(cast).toHaveLength(1);
}, 60_000);

test("what one device deleted for good leaves the other's list of what lies there", async () => {
  const { data, marta, osric } = await inn();
  phone.network = () => Promise.reject(new TypeError("no network"));
  await data.putAway([marta, osric], { chosen: [marta, osric], places: [], books: [] });
  await throwOne(laptop.data, marta);
  await deleteForGood(laptop.data, [marta]);
  phone.network = (send) => send();
  await data.sync();
  await laptop.data.sync();
  for (const one of [data, laptop.data]) {
    expect(await lying(one)).toEqual([osric]);
    expect(await one.getLying(marta)).toBeUndefined();
  }
}, 60_000);

test("without room nothing goes in, and the scene keeps everybody", async () => {
  const { data, scene, marta } = await inn();
  await throwOne(data, marta);
  await bringBack(data, [marta]);
  await data.sync();
  const before = await sceneOf(data, scene.id);
  const { network } = phone;
  phone.network = (send, init, path) =>
    path?.endsWith("/batch") ? Promise.resolve(Response.json({ code: "storage_full" }, { status: 507 })) : network(send, init, path);
  await expect(throwOne(data, marta)).rejects.toBeInstanceOf(NoRoom);
  expect(await data.lying()).toEqual([]);
  expect((await sceneOf(data, scene.id)).cast).toHaveLength(before.cast.length);
  expect(await stored(data, marta)).toBeDefined();
}, 60_000);

test("without room it is told that a story with others is gone all the same", async () => {
  const { data, scene, story, going } = await inn();
  const saved = (await stored<SavedRoleplay>(data, story))!;
  await data.save({ id: story, collection: "chat", content: { ...saved, personas: saved.personas.map((one) => ({ ...one, kind: "player" })) } });
  await data.sync();
  const { network } = phone;
  phone.network = async (send, init, path) => {
    const isNote = path?.endsWith("/batch") && !(await data.get(story));
    return isNote ? Response.json({ code: "storage_full" }, { status: 507 }) : network(send, init, path);
  };
  await expect(throwAway(data, [going.scene, going.story], [])).rejects.toMatchObject({ ended: [story] });
  expect(await stored(data, story)).toBeUndefined();
  expect(await stored(data, scene.id)).toBeDefined();
}, 60_000);

test("lore says when its lorebook lies there too", async () => {
  const { data } = phone;
  const book = await data.save({ collection: "lorebook", content: { name: "Tides" } });
  const entry = await data.save({ collection: "lore", parent: book, content: { name: "Low tide" } });
  await throwOne(data, entry).catch(() => data.putAway([entry], { chosen: [entry], places: [], books: [] }));
  expect(await bookToo(data, entry)).toBeUndefined();
  await data.putAway([book], { chosen: [book], places: [], books: [] });
  expect(await bookToo(data, entry)).toMatchObject({ id: book });
});

test.each(["this", "another"])("a reply that is being written stops when its story goes into the trash can on %s device", async (where) => {
  const made = await playInn([{ begins: "The door" }]);
  const { data } = phone;
  await data.saveAll([...made.store.items.values()].flatMap((item) => (item.state === "open" ? [item as Draft] : [])));
  await data.sync();
  await laptop.data.sync();
  let signal: AbortSignal | undefined;
  const stream: typeof made.options.stream = (target, chat, readers, given) => {
    signal ??= given;
    return made.options.stream(target, chat, readers, given);
  };
  const playing = new Playing({ ...made.options, data, stream });
  await playing.open();
  playing.draft = "Is anybody there?";
  const sending = playing.send(undefined);
  await vi.waitFor(() => expect(made.asked).toHaveLength(1));
  expect(playing.writing).toBeDefined();

  await throwOne(where === "this" ? data : laptop.data, playing.story.id);
  if (where === "another") {
    await laptop.data.sync();
    await data.sync();
  }
  await vi.waitFor(() => expect(playing.story.state).toBe("gone"));
  await sending;
  expect(signal?.aborted).toBe(true);
  expect(playing.writing).toBeUndefined();
  expect(made.asked).toHaveLength(1);
  playing.close();

  // Nothing of the reply came to stand below what is hidden, or shows once it is back.
  await bringBack(data, [playing.story.id]);
  const back = new Story(data, playing.story.id);
  await back.open();
  expect(back.branch.at(-1)?.text).toBe("Is anybody there?");
  back.close();
  made.playing.close();
});

test("what comes back into a scene that lies there does not make it changed", async () => {
  const { data, scene, marta, going } = await inn();
  await throwOne(data, marta);
  await throwAway(data, [going.scene], []);
  await bringBack(data, [marta]);
  const there = await data.getLying<Scene>(scene.id);
  expect(JSON.stringify(there)).toContain(marta);
  expect(await data.changedLying()).toEqual(new Set());
  await data.sync();
  await laptop.data.sync();
  for (const one of [data, laptop.data]) expect(await one.changedLying()).toEqual(new Set());
}, 60_000);

test("what beta 10 put into the trash can is hidden, and comes back to where it was", async () => {
  // Never edit these files, as `data/stored.test.ts` says.
  const { data } = phone;
  const [wren, book, before] = [engine.character[0]!, engine.lorebook[0]!, engine.scene[0]!];
  const [scene, list] = trash as unknown as [Draft, Draft];
  await data.saveAll([{ id: wren.id, collection: "character", content: wren }, { id: book.id, collection: "lorebook", content: book }, scene]);
  await data.sync();
  await data.save(list);
  await data.sync();
  expect(await lying(data)).toEqual([wren.id, book.id]);
  expect(await data.changedLying()).toEqual(new Set());
  for (const { id } of [wren, book]) expect(await data.get(id)).toBeUndefined();

  expect(await bringBack(data, [wren.id, book.id])).toEqual([wren.id, book.id]);
  expect(await sceneOf(data, before.id)).toEqual(before);
  expect([await stored(data, wren.id), await stored(data, book.id)]).toEqual([wren, book]);
  expect(await lying(data)).toEqual([]);
}, 60_000);
