// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import type { Change, Data, Draft, Item, Trash } from "./index";
import { takeOutKey } from "../vault";
import { Device, type Person, TestServer } from "./testing";
import { settled } from "./trash";

let server: TestServer;
let person: Person;
let phone: Device;
let laptop: Device;

beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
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

const offline = () => Promise.reject(new TypeError("no network"));
const content = (item: Item | undefined) => (item?.state === "open" ? item.content : item?.state);
const away = (data: Data, ids: string[], drafts: Draft[] = []) =>
  data.putAway(ids, { chosen: ids, places: [], books: [] }, drafts);
const lying = async (data: Data) => (await data.lying()).flatMap(({ trash }) => trash.things.map(({ id }) => id)).sort();

async function bothSync(): Promise<void> {
  await phone.data.sync();
  await laptop.data.sync();
  await phone.data.sync();
}

/** A story with two messages, a lorebook with an entry, and somebody. Both devices have them. */
async function things() {
  const { data } = phone;
  const chat = await data.save({ collection: "chat", content: "The ferry" });
  const [one, two] = await data.saveAll(["One", "Two"].map((content) => ({ collection: "message" as const, parent: chat, content })));
  const book = await data.save({ collection: "lorebook", content: "Tides" });
  const entry = await data.save({ collection: "lore", parent: book, content: "Low tide" });
  const vera = await data.save({ collection: "character", content: "Vera" });
  await bothSync();
  return { chat, one: one!, two: two!, book, entry, vera };
}

test("what lies in the trash can is nowhere else, with all that is below it, on every device", async () => {
  const { chat, one, two, book, entry, vera } = await things();
  const portrait = await phone.data.savePicture(one, new Uint8Array([1, 2, 3]));
  const other = await phone.data.savePicture(vera, new Uint8Array([4]));
  await away(phone.data, [chat, book]);
  const isGone = async (data: Data) => {
    for (const id of [chat, one, two, book, entry]) expect(await data.get(id)).toBeUndefined();
    expect(await data.list("chat")).toEqual([]);
    expect(await data.list("message", chat)).toEqual([]);
    expect(await data.list("lore", book)).toEqual([]);
    expect(await data.count("message", chat)).toBe(0);
    expect(await data.count("lorebook")).toBe(0);
    expect(content(await data.get(vera))).toBe("Vera");
    expect(await lying(data)).toEqual([chat, book].sort());
    // Only the page of the trash can looks at it.
    expect(content(await data.getLying(chat))).toBe("The ferry");
    expect((await data.listLying("message", chat)).map(content).sort()).toEqual(["One", "Two"]);
  };
  await isGone(phone.data);
  await bothSync();
  await isGone(laptop.data);
  // No page of it is fetched either, and a new device never shows it.
  expect(await laptop.data.fetchPage("message", chat)).toBeNull();
  const tablet = await Device.open(person);
  const heard: Change[] = [];
  tablet.data.subscribe((changes) => heard.push(...changes));
  await tablet.data.fetchPage("chat", null);
  expect(await tablet.data.list("chat")).toEqual([]);
  await tablet.data.sync();
  await isGone(tablet.data);
  // It stays out of a copy, and so do its pictures.
  const copied: string[] = [];
  for await (const { records } of tablet.data.forCopy()) copied.push(...records.map(({ id }) => id));
  expect(copied).toEqual([vera]);
  const pictures = async (all?: boolean) => {
    const ids: string[] = [];
    for await (const page of tablet.data.pictures(all)) ids.push(...page.map(({ id }) => id));
    return ids.sort();
  };
  expect(await pictures()).toEqual([other]);
  expect(await pictures(true)).toEqual([portrait, other].sort());
  tablet.data.close();
  // Opened again, it is hidden from the first moment.
  phone.data.close();
  phone = await Device.open(person, phone.storage);
  await isGone(phone.data);
});

test("it comes back whole, one thing or all of it, together with what else changes", async () => {
  const { chat, two, book, vera } = await things();
  const scene = { id: crypto.randomUUID(), collection: "scene" as const, content: "with Vera" };
  await phone.data.save(scene);
  await away(phone.data, [chat, book, vera], [{ ...scene, content: "without her" }]);
  expect(content(await phone.data.get(scene.id))).toBe("without her");
  await bothSync();
  expect(await laptop.data.takeBack([vera], [{ ...scene, content: "with Vera" }])).toEqual([vera]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(content(await data.get(vera))).toBe("Vera");
    expect(content(await data.get(scene.id))).toBe("with Vera");
    expect(await lying(data)).toEqual([chat, book].sort());
  }
  expect((await phone.data.takeBack([chat, book, vera])).sort()).toEqual([chat, book].sort());
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(content(await data.get(two))).toBe("Two");
    expect(await data.lying()).toEqual([]);
    // Its record is gone too.
    expect(await data.list("settings")).toEqual([]);
    expect(await data.unsent()).toBe(0);
  }
});

test("whoever listens hears of all that goes and comes, and of nothing that is hidden", async () => {
  const { chat, one, two, book, entry, vera } = await things();
  const tab = await Device.open(person, phone.storage);
  const [here, there, far] = [phone, tab, laptop].map(({ data }) => {
    const heard: string[] = [];
    data.subscribe((changes) => heard.push(...changes.map(({ id }) => id)));
    return heard;
  });
  const all = [chat, one, two, book, entry].sort();
  const settings = async () => (await phone.data.list("settings")).map(({ id }) => id);
  const said = async (of: string[] | undefined) => {
    const known = await settings();
    // In a test all devices of a person share one channel, so some come twice.
    return [...new Set(of!.splice(0))].filter((id) => !known.includes(id)).sort();
  };
  await away(phone.data, [chat, book]);
  expect(await said(here)).toEqual(all);
  await expect.poll(() => there!.length).toBeGreaterThanOrEqual(all.length);
  expect(await said(there)).toEqual(all);
  expect(await tab.data.get(entry)).toBeUndefined();
  await bothSync();
  expect(await said(far)).toEqual(all);

  // Something written below it from a page that was still open lies there too.
  here!.splice(0);
  await phone.data.save({ id: two, collection: "message", parent: chat, content: "Two, later" });
  await phone.data.save({ id: vera, collection: "character", content: "Vera, later" });
  expect(await said(here)).toEqual([vera]);
  expect(await phone.data.get(two)).toBeUndefined();
  await bothSync();
  expect(await said(far)).toEqual([vera]);

  here!.splice(0);
  await phone.data.takeBack([chat, book]);
  expect([...new Set(here)].filter((id) => all.includes(id)).sort()).toEqual(all);
  await expect.poll(async () => content(await tab.data.get(two))).toBe("Two, later");
  await bothSync();
  expect(content(await laptop.data.get(two))).toBe("Two, later");
  expect(await phone.data.conflicts()).toEqual([]);
  tab.data.close();
});

test("what is deleted for good is gone everywhere, and the rest stays", async () => {
  const { chat, one, book, vera } = await things();
  await away(phone.data, [chat, book]);
  await bothSync();
  await laptop.data.clearLying([chat, vera]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(await data.getLying(chat)).toBeUndefined();
    expect(await data.getLying(one)).toBeUndefined();
    expect(await lying(data)).toEqual([book]);
    // It did not lie there, so this says nothing about her.
    expect(content(await data.get(vera))).toBe("Vera");
  }
  await phone.data.clearLying([book]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(await data.list("settings")).toEqual([]);
    expect(await data.unsent()).toBe(0);
  }
});

test("nothing is deleted for good that another device has just brought back", async () => {
  const { chat, book } = await things();
  await away(phone.data, [chat, book]);
  await bothSync();
  await laptop.data.takeBack([chat]);
  await laptop.data.sync();
  // The phone has not heard of it.
  await phone.data.clearLying([chat, book]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(content(await data.get(chat))).toBe("The ferry");
    expect(await data.count("message", chat)).toBe(2);
    expect(await data.getLying(book)).toBeUndefined();
    expect(await data.conflicts()).toEqual([]);
    expect(await data.unsent()).toBe(0);
  }
});

test("a deletion for good that is cut short is finished by any device, and nobody undoes it", async () => {
  const { chat, book } = await things();
  await away(phone.data, [chat, book]);
  await bothSync();
  laptop.network = offline;
  expect(await laptop.data.takeBack([chat])).toEqual([chat]);
  // The mark arrives, and then the line drops.
  let writes = 0;
  phone.network = (send, _, path) => (path === "/api/records/batch" && ++writes > 1 ? offline() : send());
  await expect(phone.data.clearLying([chat])).rejects.toMatchObject({ code: "offline" });
  phone.data.close();
  laptop.network = (send) => send();
  await laptop.data.sync();
  await laptop.data.sync();
  expect(await laptop.data.get(chat)).toBeUndefined();
  expect(await laptop.data.getLying(chat)).toBeUndefined();
  expect(await lying(laptop.data)).toEqual([book]);
  phone = await Device.open(person, phone.storage);
  await bothSync();
  expect(await lying(phone.data)).toEqual([book]);
  for (const { data } of [phone, laptop]) {
    expect(await data.conflicts()).toEqual([]);
    expect(await data.unsent()).toBe(0);
  }
});

test("offline, nothing is deleted for good yet, and it does not show", async () => {
  const { chat } = await things();
  await away(phone.data, [chat]);
  await phone.data.sync();
  phone.network = offline;
  await expect(phone.data.clearLying([chat])).rejects.toMatchObject({ code: "offline" });
  expect(content(await phone.data.getLying(chat))).toBe("The ferry");
  expect(await phone.data.get(chat)).toBeUndefined();
  expect(await phone.data.takeBack([chat])).toEqual([]);
  phone.network = (send) => send();
  await phone.data.sync();
  expect(await phone.data.getLying(chat)).toBeUndefined();
});

test("two devices that change one deletion never ask anybody", async () => {
  const { chat, book, vera } = await things();
  await away(phone.data, [chat, book, vera]);
  await bothSync();
  await phone.data.takeBack([chat]);
  await laptop.data.takeBack([vera]);
  await bothSync();
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(await data.conflicts()).toEqual([]);
    expect(await lying(data)).toEqual([book]);
    expect(content(await data.get(vera))).toBe("Vera");
    expect(content(await data.get(chat))).toBe("The ferry");
  }
  // One empties it while the other takes the last one out.
  await phone.data.takeBack([book]);
  await laptop.data.takeBack([book]);
  await bothSync();
  // Both throw the same thing away.
  await away(phone.data, [vera]);
  await away(laptop.data, [vera, book]);
  await bothSync();
  await phone.data.takeBack([vera]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(await lying(data)).toEqual([book]);
    expect(await data.unsent()).toBe(0);
    expect(await data.conflicts()).toEqual([]);
  }
});

test("the later time counts with its sums, and what is being deleted stays so", () => {
  const trash = (at: number | null, ...things: [string, number][]): Trash => ({
    about: "trash", form: 1, at, chosen: things.map(([id]) => id), places: [], books: [],
    things: things.map(([id, sum]) => ({ id, sum })),
  });
  expect(settled(trash(null, ["a", 2]), trash(5, ["a", 3], ["b", 1]))).toEqual(trash(5, ["a", 3]));
  expect(settled(trash(9, ["a", 2], ["b", 4]), trash(5, ["a", 3]))).toEqual(trash(9, ["a", 2]));
  expect(settled(trash(9, ["a", 0]), trash(9, ["a", 3], ["b", 0]))).toEqual(trash(9, ["a", 0], ["b", 0]));
});

test("the time is the server's, and without an answer there is none", async () => {
  const { chat, book, vera } = await things();
  const start = Date.now();
  await away(phone.data, [chat]);
  const [first] = await phone.data.lying();
  expect(Math.abs(first!.trash.at! - start)).toBeLessThan(5_000);
  phone.data.close();
  phone = await Device.open(person, phone.storage);
  phone.network = offline;
  await away(phone.data, [book]);
  let ahead = 5 * 3_600_000;
  phone.network = async (send) => {
    const answer = await send();
    const headers = new Headers(answer.headers);
    headers.set("date", new Date(Date.now() + ahead).toUTCString());
    return new Response(answer.status === 204 ? null : await answer.arrayBuffer(), { status: answer.status, headers });
  };
  await phone.data.sync();
  await away(phone.data, [vera]);
  const at = new Map((await phone.data.lying()).map(({ trash }) => [trash.things[0]!.id, trash.at]));
  expect(at.get(book)).toBeNull();
  expect(at.get(vera)! - Date.now()).toBeGreaterThan(4 * 3_600_000);
  // More than a day apart, one of the two clocks is wrong, and nobody can say which.
  for (ahead of [400 * 86_400_000, -400 * 86_400_000]) {
    await phone.data.sync();
    expect(phone.data.serverNow()).toBeNull();
  }
});

test("what was changed since is known, on this device or by an older version elsewhere", async () => {
  const { chat, two, book } = await things();
  await away(phone.data, [chat, book]);
  await bothSync();
  expect(await phone.data.changedLying()).toEqual(new Set());
  await laptop.data.save({ id: two, collection: "message", parent: chat, content: "Two, later" });
  await bothSync();
  expect(await phone.data.changedLying()).toEqual(new Set([chat]));
});

test("a record that is not whole hides nothing and deletes nothing", async () => {
  const { chat, vera } = await things();
  const trash: Trash = { about: "trash", form: 1, at: 1, chosen: [vera], things: [{ id: vera, sum: 0 }], places: [], books: [] };
  for (const wrong of [
    { ...trash, form: 2 },
    { ...trash, things: [{ id: vera }] },
    { ...trash, things: [{ id: vera, sum: -1 }] },
    { ...trash, places: [{ scene: chat }] },
    { ...trash, at: "now" },
  ]) {
    await phone.data.save({ collection: "settings", content: wrong });
  }
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(content(await data.get(vera))).toBe("Vera");
    expect(await data.lying()).toEqual([]);
  }
});

test("a change of the lock takes along what lies there, and it stays hidden", async () => {
  const { chat, two } = await things();
  await away(phone.data, [chat]);
  await phone.data.sync();
  const lock = await server.newLock(person);
  const seq = await phone.data.prepare(lock.next.vault, lock.key, await phone.data.servicesNow());
  expect(await lock.change(seq)).toBe(204);
  phone.data.close();
  const other = await Device.open(await server.signInAgain(lock.next));
  await other.data.sync();
  expect(await other.data.get(chat)).toBeUndefined();
  expect(await other.data.takeBack([chat])).toEqual([chat]);
  expect(content(await other.data.get(two))).toBe("Two");
  other.data.close();
}, 60_000);

test("a copy brings back what lies there, as it does with what was deleted", async () => {
  const { chat, one, vera } = await things();
  const put = async (ids: [string, "chat" | "message" | "character", string | null, string][], revived: string[] = []) =>
    phone.data.putBack(
      ids.map(([id, collection, parent, content]) => ({ id, collection, parent, content })),
      { over: false, deleted: false, revived: new Set(revived), fit: ({ content }) => ({ content }) },
    );
  await away(phone.data, [chat, vera]);
  expect((await put([[one, "message", chat, "One"]])).alone).toEqual([one]);
  expect((await put([[vera, "character", null, "Vera"], [chat, "chat", null, "The ferry"]])).saved).toEqual([vera, chat]);
  expect(await phone.data.lying()).toEqual([]);
  expect(content(await phone.data.get(vera))).toBe("Vera");
  expect((await put([[one, "message", chat, "One"]], [chat])).same).toEqual([one]);
});

test("what a fresh start locked away stays hidden once it opens again", async () => {
  const { chat, vera } = await things();
  await away(phone.data, [chat]);
  await phone.data.sync();
  phone.data.close();
  const { id: vault } = person.vault;
  const key = await takeOutKey(person.recovery.copy, person.recovery.unlocker);
  const fresh = await Device.open(await server.startFresh(person));
  await fresh.data.sync();
  const found = await fresh.data.lookBefore(vault, key);
  expect(found.counts.settings).toBeUndefined();
  await fresh.data.bringBack(vault, key, []);
  expect(content(await fresh.data.get(vera))).toBe("Vera");
  expect(await fresh.data.get(chat)).toBeUndefined();
  expect(await lying(fresh.data)).toEqual([chat]);
  fresh.data.close();
}, 60_000);

test("what comes back while the rest is being deleted for good stays back", async () => {
  const { vera } = await things();
  const others = await phone.data.saveAll(["Tom", "Ida", "Bo"].map((content) => ({ collection: "character" as const, content })));
  await away(phone.data, [...others, vera]);
  await phone.data.sync();
  // The moment the first of them goes, somebody presses "Bring back" for Vera.
  let back: Promise<string[]> | undefined;
  const remove = phone.data.remove.bind(phone.data);
  phone.data.remove = async (id) => {
    await remove(id);
    await (back ??= phone.data.takeBack([vera]));
  };
  await phone.data.clearLying(others);
  expect(await back).toEqual([vera]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(content(await data.get(vera))).toBe("Vera");
    expect(await data.lying()).toEqual([]);
    expect(await data.list("character")).toHaveLength(1);
  }
});

test("a new message in place of one that was deleted counts as a change", async () => {
  const { chat, two } = await things();
  await away(phone.data, [chat]);
  await phone.data.sync();
  await laptop.data.remove(two);
  await laptop.data.save({ collection: "message", parent: chat, content: "Two, told anew" });
  await bothSync();
  for (const { data } of [phone, laptop]) expect(await data.changedLying()).toEqual(new Set([chat]));
});

test("nobody sees a clash about the trash can, not even for a moment", async () => {
  const { chat, book } = await things();
  await away(phone.data, [chat, book]);
  await bothSync();
  const seen: Promise<number>[] = [];
  const stop = laptop.data.subscribe(() => seen.push(laptop.data.conflicts().then((all) => all.length)));
  await phone.data.takeBack([chat]);
  await laptop.data.takeBack([book]);
  await bothSync();
  stop();
  expect(Math.max(...(await Promise.all(seen)))).toBe(0);
});

test("without room, deleting for good goes before what is stuck, and makes room for it", async () => {
  const small = await TestServer.start({ INNKEEPER_USER_STORAGE_MB: "1" });
  const { data } = await Device.open(await small.signUp());
  try {
    const big = { collection: "character" as const, content: "x".repeat(300_000) };
    const ids = await data.saveAll([big, big]);
    await data.sync();
    await away(data, ids);
    await data.sync();
    await data.saveAll([big, big]);
    await expect(data.sync()).rejects.toMatchObject({ code: "storage_full" });
    await data.clearLying(ids);
    for (const id of ids) expect(await data.getLying(id)).toBeUndefined();
    expect(await data.unsent()).toBe(0);
  } finally {
    data.close();
    await small.stop();
  }
}, 60_000);

test("a copy does not bring back what is about to be deleted for good", async () => {
  const { chat, one } = await things();
  await away(phone.data, [chat]);
  await phone.data.sync();
  phone.network = offline;
  await expect(phone.data.clearLying([chat])).rejects.toThrow();
  const put = await phone.data.putBack(
    [{ id: chat, collection: "chat", parent: null, content: "The ferry" }, { id: one, collection: "message", parent: chat, content: "One" }],
    { over: true, deleted: true, revived: new Set(), fit: ({ content }) => ({ content }) },
  );
  expect(put).toMatchObject({ deleted: [chat], alone: [one], saved: [], replaced: [] });
});

test("a device that was away for long never shows what lies there by now, also if the news break off", async () => {
  await bothSync();
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const many = Array.from({ length: 600 }, (_, at) => ({ collection: "character" as const, content: `Somebody ${at}` }));
  await phone.data.saveAll(many);
  await away(phone.data, [chat]);
  await phone.data.sync();
  const { network } = laptop;
  let pages = 0;
  laptop.network = (send, init, path) => (path?.includes("/changes") && ++pages > 1 ? offline() : network(send, init, path));
  const seen: string[] = [];
  const stop = laptop.data.subscribe((changes) => seen.push(...changes.map(({ id }) => id)));
  await expect(laptop.data.sync()).rejects.toThrow();
  expect(pages).toBeGreaterThan(1);
  expect(await laptop.data.list("character")).not.toEqual([]);
  expect(await laptop.data.get(chat)).toBeUndefined();
  laptop.network = network;
  await laptop.data.sync();
  stop();
  expect(seen).not.toContain(chat);
  expect(await laptop.data.list("character")).toHaveLength(600);
}, 60_000);

test("without room, what no other device knows to lie there can be deleted for good", async () => {
  const { chat, vera, two } = await things();
  const { network } = phone;
  // Not even the record of the trash can has room, until something is gone.
  let isFull = true;
  phone.network = async (send, init, path) => {
    if (!path?.endsWith("/batch")) return network(send, init, path);
    const { writes = [] } = JSON.parse(String(init?.body ?? "{}")) as { writes?: { blob: string | null }[] };
    if (writes.some(({ blob }) => blob === null)) isFull = false;
    return isFull ? Response.json({ code: "storage_full" }, { status: 507 }) : network(send, init, path);
  };
  await away(phone.data, [chat, vera]);
  await expect(phone.data.sync()).rejects.toMatchObject({ code: "storage_full" });
  await phone.data.clearLying([chat]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    for (const id of [chat, two]) expect(await data.getLying(id)).toBeUndefined();
    expect(await lying(data)).toEqual([vera]);
  }
});

test("the maps of a scene go with it, come back with it, and end with it", async () => {
  const scene = await phone.data.save({ collection: "scene", content: "The quay" });
  const map = await phone.data.save({ collection: "map", parent: scene, content: "Boats" });
  await bothSync();
  await away(phone.data, [scene]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect(await data.get(map)).toBeUndefined();
    expect(await data.list("map", scene)).toEqual([]);
    expect(await data.count("map", scene)).toBe(0);
    expect((await data.listLying("map", scene)).map(content)).toEqual(["Boats"]);
    expect(await data.changedLying()).toEqual(new Set());
  }
  // Whoever changes only the map goes on with the scene.
  await laptop.data.save({ id: map, collection: "map", parent: scene, content: "More boats" });
  await bothSync();
  expect(await phone.data.changedLying()).toEqual(new Set([scene]));

  const heard: string[] = [];
  const stop = laptop.data.subscribe((changes) => void heard.push(...changes.map(({ id }) => id)));
  await phone.data.takeBack([scene]);
  await bothSync();
  stop();
  expect(heard).toEqual(expect.arrayContaining([scene, map]));
  for (const { data } of [phone, laptop]) expect((await data.list("map", scene)).map(content)).toEqual(["More boats"]);

  await away(phone.data, [scene]);
  await phone.data.clearLying([scene]);
  await bothSync();
  for (const { data } of [phone, laptop]) expect(await data.getLying(map)).toBeUndefined();
});
