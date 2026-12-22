// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Collection } from "../../protocol/Collection";
import { type OpenVault, takeOutKey, toBase64 } from "../vault";
import { lockAllTabs } from "../vault/lock";
import { RecordApi } from "./api";
import type { Item } from "./index";
import { hashOf, LISTED_AT_ONCE } from "./old";
import { Device, type NewLock, type Person, rows, TestServer } from "./testing";

let server: TestServer;
let person: Person;
let phone: Device;

beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

beforeEach(async () => {
  person = await server.signUp();
  phone = await Device.open(person);
});

const content = (item: Item | undefined) => (item?.state === "open" ? item.content : item?.state);

/** What the server holds now, as anyone with its database sees it. */
async function onServer({ fetch }: Person) {
  const { records } = await new RecordApi(fetch).changes(0);
  return records;
}

async function prepare({ data }: Device, { next, key }: NewLock): Promise<number> {
  return data.prepare(next.vault, key, await data.servicesNow());
}

/** Changes the lock on the phone. Returns the person and their lock. */
async function changeLock(): Promise<NewLock> {
  const lock = await server.newLock(person);
  const seq = await prepare(phone, lock);
  expect(await lock.change(seq)).toBe(204);
  phone.data.close();
  return lock;
}

/** Until everything from before has its new seal, and the lists are gone. */
async function moved(device: Device, { vault }: Person): Promise<void> {
  await expect
    .poll(
      async () => {
        await device.data.sync();
        const live = (await onServer(person)).filter(({ blob }) => blob !== null);
        const own = await Promise.all(live.map((record) => opens(vault, record)));
        return own.every(Boolean);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
}

type Sealed = Awaited<ReturnType<typeof onServer>>[number];

async function opens(vault: OpenVault, { blob, ...place }: Sealed): Promise<boolean> {
  const bytes = Uint8Array.from(atob(blob!), (char) => char.charCodeAt(0));
  return vault.open(place, bytes).then(
    () => true,
    () => false,
  );
}

/** Writes a record as someone would who has a key, and gets at the server. */
async function plant(vault: OpenVault, collection: Collection, text: unknown, id?: string) {
  const known = (await onServer(person)).find((record) => record.id === id);
  const place = { collection, id: id ?? crypto.randomUUID(), parent: null };
  const base_version = known?.version ?? 0;
  const bytes = new TextEncoder().encode(JSON.stringify(text));
  const blob = toBase64(await vault.seal({ ...place, version: base_version + 1 }, bytes));
  await new RecordApi(person.fetch).write([{ ...place, base_version, blob }]);
  return { ...place, blob };
}

test("everything opens after the change, and gets the new seal", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  const message = await phone.data.save({ collection: "message", parent: chat, content: "Hello" });
  await phone.data.sync();
  const picture = await phone.data.savePicture(chat, new Uint8Array([1, 2, 3]));
  const laptop = await Device.open(person);
  await laptop.data.sync();
  laptop.data.close();
  const { next } = await changeLock();

  // A browser that was there, one that was elsewhere, and a new one.
  for (const storage of [phone.storage, laptop.storage, undefined]) {
    const { data } = await Device.open(next, storage);
    await data.fetchPage("chat", null);
    expect(content(await data.get(chat))).toBe("The ferry");
    await data.sync();
    expect(content(await data.get(message))).toBe("Hello");
    expect(await data.unsent()).toBe(0);
    expect(await data.conflicts()).toEqual([]);
    data.close();
  }

  const again = await Device.open(next, phone.storage);
  await moved(again, next);
  expect(content(await again.data.get(message))).toBe("Hello");
  expect(await again.data.loadPicture(picture)).toEqual(new Uint8Array([1, 2, 3]));
  // The key stays for the pictures, and the list is gone.
  const left = await again.data.list<{ about: string }>("settings");
  expect(left.map((item) => item.state === "open" && item.content.about)).toEqual(["old key"]);
  again.data.close();
}, 60_000);

test("a record that somebody with the old key made later does not open", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  const other = await phone.data.save({ collection: "chat", content: "The mill" });
  await phone.data.sync();
  const { next } = await changeLock();
  const thief = person.vault;
  const added = await plant(thief, "chat", "planted");
  await plant(thief, "chat", "swapped", other);

  const { data } = await Device.open(next);
  await data.sync();
  expect(content(await data.get(chat))).toBe("The ferry");
  expect(content(await data.get(added.id))).toBe("locked");
  expect(content(await data.get(other))).toBe("locked");
  await expect.poll(async () => (await rowsOfVault(next, chat))).toBe(true);
  await data.sync();
  expect(content(await data.get(added.id))).toBe("locked");
  data.close();
}, 60_000);

const rowsOfVault = async ({ vault }: Person, id: string) =>
  opens(vault, (await onServer(person)).find((record) => record.id === id)!);

test("a key and a list planted before the change open nothing after it", async () => {
  // The server takes only what names a vault of the account.
  const { next: theirs } = await server.newLock(person);
  const prepared = crypto.randomUUID();
  const place = { collection: "chat" as const, id: prepared, parent: null, version: 1 };
  const blob = toBase64(await theirs.vault.seal(place, new TextEncoder().encode('"planted"')));
  const key = await takeOutKey(theirs.recovery.copy, theirs.recovery.unlocker);
  const vault = theirs.vault.id;
  await plant(person.vault, "settings", { about: "old key", vault, key });
  const records = [[prepared, await hashOf(blob)]];
  await plant(person.vault, "settings", { about: "old key records", vault, records });
  await phone.data.sync();
  const { next } = await changeLock();

  const laptop = await Device.open(next);
  await moved(laptop, next);
  const { id, collection, parent } = place;
  const write = { id, collection, parent, base_version: 0, blob };
  await new RecordApi(person.fetch).write([write]);
  await laptop.data.sync();
  expect(content(await laptop.data.get(prepared))).toBe("locked");
  laptop.data.close();
}, 60_000);

test("what a browser wrote offline before the change is kept", async () => {
  const [one, two, three] = await phone.data.saveAll(
    ["one", "two", "three"].map((text) => ({ collection: "chat", content: text })),
  );
  await phone.data.sync();
  const laptop = await Device.open(person);
  await laptop.data.sync();
  await laptop.data.save({ id: one, collection: "chat", content: "one, offline" });
  await laptop.data.save({ id: two, collection: "chat", content: "two, offline" });
  await laptop.data.remove(three!);
  const added = await laptop.data.save({ collection: "chat", content: "new, offline" });
  laptop.data.close();
  const { next } = await changeLock();
  const home = await Device.open(next, phone.storage);
  await moved(home, next);
  await home.data.save({ id: two!, collection: "chat", content: "two, at home" });
  await home.data.sync();

  const { data } = await Device.open(next, laptop.storage);
  expect(content(await data.get(added))).toBe("locked");
  await data.sync();
  expect(content(await data.get(added))).toBe("new, offline");
  expect(content(await data.get(one!))).toBe("one, offline");
  expect(await data.get(three!)).toBeUndefined();
  const conflicts = await data.conflicts();
  expect(conflicts.map(({ id }) => id)).toEqual([two]);
  expect(content(conflicts[0]?.mine)).toBe("two, offline");
  expect(content(conflicts[0]?.theirs)).toBe("two, at home");
  await data.pick(two!, "mine");
  await data.sync();
  await moved(home, next);
  expect(content(await home.data.get(one!))).toBe("one, offline");
  expect(content(await home.data.get(added))).toBe("new, offline");
  data.close();
  home.data.close();
}, 60_000);

test("a change whose answer got lost before is recognised after", async () => {
  const id = await phone.data.save({ collection: "chat", content: "first" });
  await phone.data.sync();
  const laptop = await Device.open(person);
  await laptop.data.sync();
  await laptop.data.save({ id, collection: "chat", content: "second" });
  laptop.network = async (send, init) => {
    const response = await send();
    if (init?.method === "POST") throw new TypeError("no network");
    return response;
  };
  await expect(laptop.data.sync()).rejects.toMatchObject({ code: "offline" });
  await laptop.data.save({ id, collection: "chat", content: "third" });
  laptop.data.close();
  await phone.data.sync();
  const { next } = await changeLock();
  const home = await Device.open(next, phone.storage);
  await moved(home, next);

  const { data } = await Device.open(next, laptop.storage);
  await data.sync();
  expect(await data.conflicts()).toEqual([]);
  await home.data.sync();
  expect(content(await home.data.get(id))).toBe("third");
  data.close();
  home.data.close();
}, 60_000);

test("a full list fits into one record", async () => {
  const hash = await hashOf("");
  const records = Array.from({ length: LISTED_AT_ONCE }, () => [crypto.randomUUID(), hash]);
  const content = { about: "old key records", vault: person.vault.id, records };
  await phone.data.save({ collection: "settings", content });
  phone.data.close();
});

test("two browsers may do it at the same time", async () => {
  const count = 450;
  const texts = Array.from({ length: count }, (_, n) => `chat ${n}`);
  await phone.data.saveAll(texts.map((text) => ({ collection: "chat", content: text })));
  await phone.data.sync();
  const { next } = await changeLock();
  const one = await Device.open(next, phone.storage);
  const two = await Device.open(next);
  await Promise.all([one.data.sync(), two.data.sync()]);
  await Promise.all([moved(one, next), moved(two, next)]);
  for (const { data } of [one, two]) {
    await data.sync();
    expect(await data.conflicts()).toEqual([]);
    expect(await data.unsent()).toBe(0);
    const chats = await data.list("chat");
    expect(chats.map(content).sort()).toEqual([...texts].sort());
    data.close();
  }
}, 120_000);

test("a change that did not happen leaves nothing behind", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const lock = await server.newLock(person);
  const seq = await prepare(phone, lock);
  const laptop = await Device.open(person);
  await laptop.data.save({ collection: "chat", content: "meanwhile" });
  await laptop.data.sync();
  expect(await lock.change(seq)).toBe(409);
  phone.data.close();

  // As if the page had closed. The next one tidies up.
  const home = await Device.open(person, phone.storage);
  const { data } = home;
  expect(await data.list("settings")).toHaveLength(3);
  await data.sync();
  expect(await data.list("settings")).toEqual([]);
  expect(content(await data.get(chat))).toBe("The ferry");

  const again = await prepare(home, lock);
  await data.unprepare();
  expect(await data.list("settings")).toEqual([]);
  expect(await lock.change(again)).toBe(409);
  data.close();
  laptop.data.close();
}, 60_000);

test("a change that arrives late keeps what opens the old records", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const lock = await server.newLock(person);
  const seq = await prepare(phone, lock);
  // The page gives up on it, and only then it arrives.
  expect(await lock.change(seq)).toBe(204);
  await expect(phone.data.unprepare()).rejects.toMatchObject({ code: "conflict" });
  phone.data.close();
  const home = await Device.open(lock.next, phone.storage);
  await home.data.sync();
  expect(content(await home.data.get(chat))).toBe("The ferry");
  await moved(home, lock.next);
  await expect
    .poll(async () => (await home.data.sync(), home.data.list("settings")), { timeout: 20_000 })
    .toHaveLength(1);
  home.data.close();
}, 60_000);

test("a change comes too late once the records for it are being deleted", async () => {
  await phone.data.save({ collection: "chat", content: "The ferry" });
  const lock = await server.newLock(person);
  const seq = await prepare(phone, lock);
  let answer: number | undefined;
  phone.network = async (send, init) => {
    const response = await send();
    if (String(init?.body).includes('"blob":null')) answer ??= await lock.change(seq);
    return response;
  };
  await phone.data.unprepare();
  expect(answer).toBe(409);
  expect(await phone.data.list("settings")).toEqual([]);
}, 60_000);

test("a backup from the middle of it can be restored", async () => {
  const texts = Array.from({ length: 250 }, (_, n) => `chat ${n}`);
  const ids = await phone.data.saveAll(
    texts.map((text) => ({ collection: "chat", content: text })),
  );
  await phone.data.sync();
  const { next } = await changeLock();
  await server.backUp();
  const home = await Device.open(next, phone.storage);
  await moved(home, next);
  await home.data.save({ id: ids[0]!, collection: "chat", content: "newer" });
  await home.data.sync();
  await server.restore();

  await expect(home.data.sync()).rejects.toMatchObject({ code: "restored" });
  await home.data.resend();
  const conflicts = await home.data.conflicts();
  expect(conflicts.map(({ id }) => id)).toEqual([ids[0]]);
  await home.data.pick(ids[0]!, "mine");
  await moved(home, next);
  expect(content(await home.data.get(ids[0]!))).toBe("newer");
  expect(content(await home.data.get(ids[249]!))).toBe("chat 249");
  home.data.close();
}, 120_000);

test("the lock can change twice, and pictures still open", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const picture = await phone.data.savePicture(chat, new Uint8Array([7]));
  const first = await changeLock();
  person = first.next;
  phone = await Device.open(person, phone.storage);
  await moved(phone, person);
  const { next } = await changeLock();
  const { data } = await Device.open(next);
  await data.sync();
  expect(content(await data.get(chat))).toBe("The ferry");
  expect(await data.loadPicture(picture)).toEqual(new Uint8Array([7]));
  data.close();
}, 60_000);

test("it waits until someone has picked, and older keys lock with the vault", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "first" });
  await phone.data.sync();
  const laptop = await Device.open(person);
  await laptop.data.sync();
  await laptop.data.save({ id: chat, collection: "chat", content: "laptop" });
  await laptop.data.sync();
  await phone.data.save({ id: chat, collection: "chat", content: "phone" });
  const lock = await server.newLock(person);
  await expect(prepare(phone, lock)).rejects.toMatchObject({
    reason: "conflicts",
  });
  expect(await rows(phone.storage, "meta")).not.toContainEqual(
    expect.objectContaining({ vault: lock.next.vault.id }),
  );
  await phone.data.pick(chat, "theirs");
  const { next } = await changeLock();
  const { data } = await Device.open(next, phone.storage);
  lockAllTabs([next.vault.id]);
  await expect(data.get(chat)).rejects.toMatchObject({ code: "closed" });
  laptop.data.close();
}, 60_000);

test("a backup restored while half of it is done loses nothing", async () => {
  const texts = Array.from({ length: 450 }, (_, n) => `chat ${n}`);
  await phone.data.saveAll(texts.map((text) => ({ collection: "chat", content: text })));
  await phone.data.sync();
  const { next } = await changeLock();
  await server.backUp();
  const home = await Device.open(next, phone.storage);
  // One batch gets its new seal, and then the network goes away.
  let batches = 0;
  home.network = async (send, init) => {
    const writes = init?.method === "POST" && String(init.body).includes("writes");
    if (writes && ++batches > 1) throw new TypeError("no network");
    return send();
  };
  await home.data.sync();
  await expect.poll(() => batches, { timeout: 10_000 }).toBeGreaterThan(1);
  home.network = (send) => send();
  await server.restore();

  await expect(home.data.sync()).rejects.toMatchObject({ code: "restored" });
  await home.data.resend();
  await moved(home, next);
  await home.data.sync();
  expect(await home.data.conflicts()).toEqual([]);
  const chats = await home.data.list("chat");
  expect(chats.map(content).sort()).toEqual([...texts].sort());
  home.data.close();
}, 120_000);

test("another open tab does not drop the list too early after such a backup", async () => {
  const texts = Array.from({ length: 250 }, (_, n) => `chat ${n}`);
  await phone.data.saveAll(texts.map((text) => ({ collection: "chat", content: text })));
  await phone.data.sync();
  const { next } = await changeLock();
  await server.backUp();
  // The first tab seals everything again, but cannot say that the list may go.
  const one = await Device.open(next, phone.storage);
  one.network = async (send, init) => {
    if (String(init?.body).includes('"blob":null')) throw new TypeError("no network");
    return send();
  };
  await one.data.sync();
  await expect
    .poll(
      async () => {
        const live = (await onServer(person)).filter(({ blob }) => blob !== null);
        return (await Promise.all(live.map((record) => opens(next.vault, record)))).every(Boolean);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  await server.restore();
  const two = await Device.open(next, phone.storage);
  await expect(two.data.sync()).rejects.toMatchObject({ code: "restored" });
  await two.data.resend();
  two.data.close();
  one.network = (send) => send();
  await one.data.sync();
  await moved(one, next);
  await one.data.sync();
  expect((await one.data.list("chat")).map(content).sort()).toEqual([...texts].sort());
  one.data.close();
}, 120_000);

test("records about old keys that somebody planted before the change do no harm", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const { id: vault } = person.vault;
  const wrong = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  for (const planted of [
    { about: "old key", vault, key: wrong },
    { about: "old key", vault: "x", key: "y" },
    { about: "old key", vault: crypto.randomUUID(), key: wrong.slice(4) },
    { about: "old key records", vault: "x", records: 5 },
    { about: "old key records", vault, records: [[1, 2]] },
    { about: "old key" },
  ]) {
    await plant(person.vault, "settings", planted);
  }
  const laptop = await Device.open(person);
  await laptop.data.sync();
  laptop.data.close();
  await phone.data.sync();
  const { next } = await changeLock();
  for (const storage of [phone.storage, undefined]) {
    const { data } = await Device.open(next, storage);
    await data.sync();
    expect(content(await data.get(chat))).toBe("The ferry");
    data.close();
  }
  const home = await Device.open(next, phone.storage);
  await moved(home, next);
  await home.data.sync();
  const left = await home.data.list("settings");
  expect(left.map(content)).toEqual([expect.objectContaining({ about: "old key", vault })]);
  home.data.close();
}, 60_000);

test("a wrong key, and services that nobody looked at, stop the change", async () => {
  await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const lock = await server.newLock(person);
  const wrong = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  await expect(prepare(phone, { ...lock, key: wrong })).rejects.toMatchObject({ code: "damaged" });

  const seen = await phone.data.servicesNow();
  const { id } = await plant(person.vault, "provider", { base_url: "https://ai.example" });
  const again = () => phone.data.prepare(lock.next.vault, lock.key, seen);
  await expect(again()).rejects.toMatchObject({ reason: "services" });
  const shown = await phone.data.servicesNow();
  await plant(person.vault, "provider", { base_url: "https://other.example" }, id);
  await expect(phone.data.prepare(lock.next.vault, lock.key, shown)).rejects.toMatchObject({
    reason: "services",
  });
  expect(await phone.data.list("settings")).toEqual([]);
  phone.data.close();
}, 60_000);

test("a service that arrives while something is mended stops the change too", async () => {
  const id = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  // It no longer opens, but this browser still has the version before.
  const { next: stranger } = await server.newLock(person);
  await plant(stranger.vault, "chat", "unreadable", id);
  await phone.data.sync();
  expect(await phone.data.get(id)).toMatchObject({ state: "locked", last: "The ferry" });

  const lock = await server.newLock(person);
  const seen = await phone.data.servicesNow();
  phone.network = async (send, init) => {
    if (init?.method === "POST") {
      phone.network = (send) => send();
      await plant(person.vault, "provider", { base_url: "https://ai.example" });
    }
    return send();
  };
  await expect(phone.data.prepare(lock.next.vault, lock.key, seen)).rejects.toMatchObject({
    reason: "services",
  });
  expect(await phone.data.list("provider")).toHaveLength(1);
  expect(await phone.data.list("settings")).toEqual([]);
  phone.data.close();
}, 60_000);
