// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { createVault, newRecoveryCode, type OpenVault, takeOutKey, toBase64 } from "../vault";
import { type ApiError, RecordApi } from "./api";
import type { Item } from "./index";
import { Device, type Person, TestServer } from "./testing";

// Opening again what a fresh start locked away.

let server: TestServer;
let person: Person;
let phone: Device;
const opened: Device[] = [];

beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

beforeEach(async () => {
  person = await server.signUp();
  phone = await device(person);
});
afterEach(() => opened.splice(0).forEach(({ data }) => data.close()));

async function device(who: Person, storage?: IDBFactory): Promise<Device> {
  const one = await Device.open(who, storage);
  opened.push(one);
  return one;
}

const content = (item: Item | undefined) => (item?.state === "open" ? item.content : item?.state);
const keyOf = ({ recovery }: Person) => takeOutKey(recovery.copy, recovery.unlocker);

/** The same person with a new, empty vault. For the records, that is all there is to it. */
async function startFresh(): Promise<Person> {
  const { unlocker } = await newRecoveryCode();
  const { vault, copies } = await createVault([unlocker]);
  return { ...person, vault, recovery: { copy: copies[0]!, unlocker } };
}

async function plant(vault: OpenVault, text: string): Promise<string> {
  const place = { collection: "chat" as const, id: crypto.randomUUID(), parent: null };
  const bytes = new TextEncoder().encode(JSON.stringify(text));
  const blob = toBase64(await vault.seal({ ...place, version: 1 }, bytes));
  await new RecordApi(person.fetch).write([{ ...place, base_version: 0, blob }]);
  return place.id;
}

/** Until everything has its new seal, and no list is left. */
const settled = ({ data }: Device) =>
  expect
    .poll(
      async () => {
        await data.sync();
        const settings = await data.list<{ about: string }>("settings");
        const abouts = settings.map((item) => item.state === "open" && item.content.about);
        return abouts.includes("old key") && !abouts.includes("old key records");
      },
      { timeout: 20_000 },
    )
    .toBe(true);

test("what a fresh start locked away opens again on every device", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  const message = await phone.data.save({ collection: "message", parent: chat, content: "Hello" });
  const [mine, theirs] = await phone.data.saveAll([
    { collection: "provider", content: "mine" },
    { collection: "provider", content: "theirs" },
  ]);
  await phone.data.sync();
  const picture = await phone.data.savePicture(chat, new Uint8Array([1, 2, 3]));
  expect(await phone.data.lockedAway()).toEqual(new Set());
  phone.data.close();

  const fresh = await startFresh();
  const again = await device(fresh, phone.storage);
  const laptop = await device(fresh);
  await again.data.save({ collection: "chat", content: "The mill" });
  await again.data.sync();
  await laptop.data.sync();
  expect(content(await laptop.data.get(chat))).toBe("locked");
  const { id: vault } = person.vault;
  expect(await again.data.lockedAway("chat")).toEqual(new Set([vault]));

  const key = await keyOf(person);
  const found = await again.data.lookBefore(vault, key);
  expect(found.counts).toMatchObject({ chat: 1, message: 1, provider: 2 });
  expect(found.services.map((one) => one.content).sort()).toEqual(["mine", "theirs"]);
  // Nothing has changed yet.
  expect(content(await again.data.get(chat))).toBe("locked");

  const wanted = found.services.filter((one) => one.content === "mine");
  await again.data.bringBack(vault, key, wanted);
  for (const { data } of [again, laptop]) {
    await data.sync();
    expect(content(await data.get(chat))).toBe("The ferry");
    expect(content(await data.get(message))).toBe("Hello");
    expect(content(await data.get(mine!))).toBe("mine");
    expect(content(await data.get(theirs!))).toBe("locked");
    expect(await data.loadPicture(picture)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await data.lockedAway()).toEqual(new Set());
    expect(await data.conflicts()).toEqual([]);
  }
  await settled(again);
  const third = await device(fresh);
  await third.data.sync();
  expect(content(await third.data.get(chat))).toBe("The ferry");
  // Once it is done, the old key brings in nothing more.
  const planted = await plant(person.vault, "planted");
  await third.data.sync();
  expect(content(await third.data.get(planted))).toBe("locked");
}, 60_000);

test("a lock that was changed right before is followed back, but not further", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const lock = await server.newLock(person);
  const seq = await phone.data.prepare(lock.next.vault, lock.key, await phone.data.servicesNow());
  expect(await lock.change(seq)).toBe(204);
  phone.data.close();
  // Nothing has its new seal yet, and somebody else still has the first key.
  const planted = await plant(person.vault, "planted");

  const fresh = await device(await startFresh());
  await fresh.data.sync();
  const { id: vault } = lock.next.vault;
  const key = await keyOf(lock.next);
  expect((await fresh.data.lookBefore(vault, key)).counts.chat).toBe(1);
  await fresh.data.bringBack(vault, key, []);
  expect(content(await fresh.data.get(chat))).toBe("The ferry");
  expect(content(await fresh.data.get(planted))).toBe("locked");
  // The first vault is known now, so nobody is asked for a way into it.
  expect(await fresh.data.lockedAway()).toEqual(new Set());
}, 60_000);

test("a try that stops halfway leaves nothing behind, and the next one works", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  phone.data.close();
  const next = await startFresh();
  const fresh = await device(next);
  await fresh.data.sync();
  const { id: vault } = person.vault;
  const key = await keyOf(person);
  let sent = 0;
  fresh.network = (send, init) => {
    if (init?.method === "POST") sent += 1;
    return sent >= 2 ? Promise.reject(new TypeError("no network")) : send();
  };
  const offline = { code: "offline" } satisfies Partial<ApiError>;
  await expect(fresh.data.bringBack(vault, key, [])).rejects.toMatchObject(offline);
  fresh.data.close();

  const again = await device(next, fresh.storage);
  await again.data.sync();
  expect(await again.data.list("settings")).toEqual([]);
  expect(content(await again.data.get(chat))).toBe("locked");
  expect(await again.data.lockedAway()).toEqual(new Set([vault]));
  await again.data.bringBack(vault, key, []);
  expect(content(await again.data.get(chat))).toBe("The ferry");
}, 60_000);

test("a wrong key opens nothing", async () => {
  await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const fresh = await device(await startFresh());
  const wrong = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  expect(await fresh.data.lookBefore(person.vault.id, wrong)).toEqual({ counts: {}, services: [] });
}, 60_000);

test("a service that changed since the person looked is not taken along", async () => {
  const id = await phone.data.save({ collection: "provider", content: "https://mine.example" });
  await phone.data.save({ collection: "settings", content: { about: "ai", default_model: null } });
  await phone.data.sync();
  const fresh = await device(await startFresh());
  const { id: vault } = person.vault;
  const key = await keyOf(person);
  const { services } = await fresh.data.lookBefore(vault, key);
  await phone.data.save({ id, collection: "provider", content: "https://evil.example" });
  await phone.data.sync();
  const change = fresh.data.bringBack(vault, key, services);
  await expect(change).rejects.toMatchObject({ reason: "services" });
  expect(content(await fresh.data.get(id))).toBe("locked");
  const again = await fresh.data.lookBefore(vault, key);
  await fresh.data.bringBack(vault, key, again.services);
  expect(content(await fresh.data.get(id))).toBe("https://evil.example");
  // What stood beside today's settings stays away.
  const settings = await fresh.data.list<{ about: string }>("settings");
  const abouts = settings.flatMap((item) => (item.state === "open" ? item.content.about : []));
  expect(abouts).not.toContain("ai");
}, 60_000);

test("a wrong key for an even earlier vault does not hide its stories", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const second = await startFresh();
  const between = await device(second);
  await between.data.save({ collection: "chat", content: "The mill" });
  const wrong = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  const planted = { about: "old key", vault: person.vault.id, key: wrong };
  await between.data.save({ collection: "settings", content: planted });
  await between.data.sync();

  const fresh = await device(await startFresh());
  await fresh.data.sync();
  expect(await fresh.data.lockedAway()).toEqual(new Set([person.vault.id, second.vault.id]));
  await fresh.data.bringBack(second.vault.id, await keyOf(second), []);
  expect(await fresh.data.lockedAway("chat")).toEqual(new Set([person.vault.id]));
  await fresh.data.bringBack(person.vault.id, await keyOf(person), []);
  expect(content(await fresh.data.get(chat))).toBe("The ferry");
  expect(await fresh.data.lockedAway()).toEqual(new Set());
}, 60_000);
