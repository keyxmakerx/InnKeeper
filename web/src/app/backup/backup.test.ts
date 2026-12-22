// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import type { Data, Item } from "../data";
import { Device, type Person, TestServer } from "../data/testing";
import { takeOutKey, toBase64, type Unlocker, type WrappedCopy } from "../vault";
import { CopyReader, CopyWriter, type Entry, NotACopy } from "./file";
import { OpenCopy } from "./restore";
import { makeCopy } from "./save";

// Saving everything to a file and bringing it back, against the real server.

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

async function device(who: Person): Promise<Device> {
  const one = await Device.open(who);
  opened.push(one);
  return one;
}

const content = (item: Item | undefined) => (item?.state === "open" ? item.content : item?.state);
type Kind = "chat" | "message" | "settings" | "provider";
const contents = async (data: Data, collection: Kind, parent?: string) =>
  (await data.list(collection, parent)).map(content).sort();
const nobody = () => {};
const signal = new AbortController().signal;
const HERE = { services: [], over: false };

const saveCopy = ({ data }: Device, who: Person) =>
  makeCopy(data, who.vault, [who.recovery.copy], nobody, signal);

type WayIn = { copy: WrappedCopy; unlocker: Unlocker };
async function open(file: Blob, { copy, unlocker }: WayIn, beside: Person): Promise<OpenCopy> {
  return OpenCopy.open(await CopyReader.open(file), await takeOutKey(copy, unlocker), beside.vault);
}

/** A story with a message and a picture, and something of the other kinds. */
async function fill({ data }: Device) {
  const chat = await data.save({ collection: "chat", content: { name: "The ferry" } });
  const message = await data.save({ collection: "message", parent: chat, content: "Good evening" });
  const service = { name: "Kitchen", base_url: "http://127.0.0.1:11434/v1" };
  const provider = await data.save({ collection: "provider", content: service });
  await data.saveAll([
    { collection: "settings", content: { about: "name", of: "a", name: "Old phone" } },
    { collection: "settings", content: { about: "ai", default_model: provider } },
  ]);
  await data.sync();
  const picture = await data.savePicture(chat, new Uint8Array([1, 2, 3]));
  return { chat, message, provider, picture };
}

async function entries(file: Blob): Promise<Entry[]> {
  const all: Entry[] = [];
  for await (const entry of (await CopyReader.open(file)).entries()) all.push(entry);
  return all;
}

test("everything comes back into another account, on its own terms", async () => {
  const made = await fill(phone);
  const { file, records, pictures, missing } = await saveCopy(phone, person);
  expect([records, pictures, missing]).toEqual([5, 1, 0]);
  const text = await file.text();
  for (const secret of ["ferry", "Good evening", "Kitchen", "Old phone", person.recoveryCode]) {
    expect(text).not.toContain(secret);
  }

  const other = await server.signUp();
  const laptop = await device(other);
  const copy = await open(file, person.recovery, other);
  const seen = await copy.look(laptop.data);
  expect(seen.counts).toEqual({ chat: 1, message: 1, provider: 1, settings: 2 });
  expect(seen.end).toMatchObject({ records: 5, pictures: 1 });
  expect(seen.services).toEqual([
    { id: made.provider, name: "Kitchen", address: "http://127.0.0.1:11434/v1" },
  ]);

  // Without a yes, the service stays out, and so does the usual model.
  expect(await copy.bringBack(laptop.data, HERE, nobody, signal)).toMatchObject({ saved: 2, pictures: 1 });
  expect(content(await laptop.data.get(made.message))).toBe("Good evening");
  expect([...(await laptop.data.loadPicture(made.picture))]).toEqual([1, 2, 3]);
  expect(await contents(laptop.data, "provider")).toEqual([]);
  expect(await contents(laptop.data, "settings")).toEqual([]);

  // Again, with the service. What is there already is left alone.
  const again = { services: [made.provider], over: false };
  const more = await copy.bringBack(laptop.data, again, nobody, signal);
  expect(more).toMatchObject({ saved: 2, same: 2, kept: 0, pictures: 0 });
  expect(await contents(laptop.data, "settings")).toEqual([{ about: "ai", default_model: made.provider }]);
  expect((await copy.look(laptop.data)).services).toEqual([]);
  expect(await laptop.data.unsent()).toBe(0);
  // Other devices get it like anything else.
  const tablet = await device(other);
  await tablet.data.sync();
  expect(content(await tablet.data.get(made.chat))).toEqual({ name: "The ferry" });
});

test("what was deleted or changed since comes back only as they choose", async () => {
  const { chat, message } = await fill(phone);
  const stays = await phone.data.save({ collection: "chat", content: "first" });
  const { file } = await saveCopy(phone, person);
  await phone.data.save({ id: stays, collection: "chat", content: "second" });
  const later = await phone.data.save({ collection: "chat", content: "later" });
  await phone.data.remove(chat);
  await phone.data.sync();
  expect(await phone.data.get(message)).toBeUndefined();

  const copy = await open(file, person.recovery, person);
  expect((await copy.look(phone.data)).differ).toBe(1);
  const first = await copy.bringBack(phone.data, HERE, nobody, signal);
  expect(first).toMatchObject({ kept: 1, alone: 0, pictures: 1 });
  expect(content(await phone.data.get(stays))).toBe("second");
  const names = await contents(phone.data, "chat");
  expect(names).toContainEqual({ name: "The ferry" });
  expect(await contents(phone.data, "message", chat)).toEqual(["Good evening"]);

  const second = await copy.bringBack(phone.data, { services: [], over: true }, nobody, signal);
  expect(second.kept).toBe(0);
  expect(content(await phone.data.get(stays))).toBe("first");
  expect(content(await phone.data.get(later))).toBe("later");
  // It can be done again without making anything twice.
  const third = await copy.bringBack(phone.data, HERE, nobody, signal);
  expect(third).toMatchObject({ saved: 0, pictures: 0 });
  expect(await contents(phone.data, "message", chat)).toEqual(["Good evening"]);
});

test("after a changed lock the file has the old pictures too", async () => {
  const { chat, picture } = await fill(phone);
  const lock = await server.newLock(person);
  const seq = await phone.data.prepare(
    lock.next.vault,
    lock.key,
    await phone.data.servicesNow(),
  );
  expect(await lock.change(seq)).toBe(204);
  phone.data.close();
  const moved = await device(lock.next);
  await moved.data.sync();
  const { file, pictures, missing } = await saveCopy(moved, lock.next);
  expect([pictures, missing]).toEqual([1, 0]);

  const other = await server.signUp();
  const laptop = await device(other);
  // The code from before the change opens nothing.
  const head = (await CopyReader.open(file)).head;
  await expect(takeOutKey(head.copies[0]!, person.recovery.unlocker)).rejects.toThrow("wrong_unlock");
  const copy = await open(file, lock.next.recovery, other);
  await copy.bringBack(laptop.data, HERE, nobody, signal);
  expect(content(await laptop.data.get(chat))).toEqual({ name: "The ferry" });
  expect([...(await laptop.data.loadPicture(picture))]).toEqual([1, 2, 3]);
  // And no old key came along.
  const settings = await laptop.data.list("settings");
  expect(JSON.stringify(settings)).not.toContain("old key");
});

test("a file that was cut short or changed says so, and gives what still opens", async () => {
  const { chat, picture } = await fill(phone);
  const { file } = await saveCopy(phone, person);
  const whole = new Uint8Array(await file.arrayBuffer());
  const other = await server.signUp();
  const laptop = await device(other);
  const look = async (bytes: Uint8Array<ArrayBuffer>) =>
    (await open(new Blob([bytes]), person.recovery, other)).look(laptop.data);
  expect((await look(whole)).end).toBeDefined();

  // Without its end, and in the middle of the picture before it.
  for (const less of [1, 200, 600]) {
    const seen = await look(whole.slice(0, whole.length - less));
    expect(seen.end).toBeUndefined();
  }
  // One other byte in the picture, which comes last before the end.
  const changed = whole.slice();
  const text = new TextDecoder("latin1").decode(whole);
  const id = Uint8Array.from(picture.replaceAll("-", "").match(/../g)!, (pair) => parseInt(pair, 16));
  const at = text.indexOf(new TextDecoder("latin1").decode(id));
  changed[at + 32 + 40]! ^= 1;
  expect((await look(changed)).end).toBeUndefined();
  const copy = await open(new Blob([changed]), person.recovery, other);
  expect(await copy.bringBack(laptop.data, HERE, nobody, signal)).toMatchObject({ saved: 2, pictures: 0 });
  expect(content(await laptop.data.get(chat))).toEqual({ name: "The ferry" });
});

test("a file made by a stranger brings nothing in", async () => {
  const { chat } = await fill(phone);
  const { file } = await saveCopy(phone, person);
  const stranger = await server.signUp();
  const reader = await CopyReader.open(file);
  const writer = await CopyWriter.begin(reader.head.vault, reader.head.copies);
  const place = { id: crypto.randomUUID(), collection: "chat" as const, parent: null, version: 1 };
  const theirs = toBase64(await stranger.vault.seal(place, new TextEncoder().encode('"planted"')));
  const [first] = await entries(file);
  if (!first || !("records" in first)) throw new Error("No records");
  const real = first.records.find(({ id }) => id === chat)!;
  await writer.addRecords([
    { ...place, blob: theirs },
    // One of ours under another id, in another place or as another kind.
    { ...real, id: crypto.randomUUID() },
    { ...real, collection: "provider" },
    { ...real, version: real.version + 1 },
    { ...real, collection: "nonsense" as "chat" },
    real,
  ]);
  const made = await writer.end(stranger.vault);
  const other = await server.signUp();
  const laptop = await device(other);
  const copy = await open(made, person.recovery, other);
  const seen = await copy.look(laptop.data);
  expect(seen).toEqual({ end: undefined, counts: { chat: 1 }, differ: 0, services: [] });
  await copy.bringBack(laptop.data, HERE, nobody, signal);
  expect(await contents(laptop.data, "chat")).toEqual([{ name: "The ferry" }]);
});

test("anything else is not taken for one of our files", async () => {
  const front = "InnKeeper copy 1\n";
  const entry = (kind: number, text: string, length = text.length) => {
    const bytes = new Uint8Array(5);
    bytes[0] = kind;
    new DataView(bytes.buffer).setUint32(1, length);
    return new Blob([bytes, text]);
  };
  const id = crypto.randomUUID();
  const head = (more: object) => entry(1, JSON.stringify({ id, vault: id, copies: [], ...more }));
  const wrong = [
    new Blob([]),
    new Blob(["a picture"]),
    new Blob([front]),
    new Blob([front, entry(2, "[]")]),
    new Blob([front, entry(1, "{")]),
    new Blob([front, entry(1, "null")]),
    new Blob([front, entry(1, "{}", 4_000_000_000)]),
    new Blob([front, head({ vault: "../etc" })]),
    new Blob([front, head({ copies: [{ method: id, vault: id, kind: "device", blob: "AA==" }] })]),
    new Blob([front, head({ copies: [null] })]),
  ];
  for (const file of wrong) await expect(CopyReader.open(file)).rejects.toThrow(NotACopy);
  // Rubbish after a good start stops the reading, not the page.
  const rest = [entry(2, "{}"), entry(2, "[null, 1, {}]"), entry(9, "x"), entry(3, "short"), entry(2, "[", 90)];
  expect(await entries(new Blob([front, head({}), ...rest]))).toEqual([{ records: [] }, { records: [] }]);
});

test("what belongs to nothing here, and stopping halfway", async () => {
  const book = await phone.data.save({ collection: "lorebook", content: "The coast" });
  await phone.data.save({ collection: "lore", parent: book, content: "The lamp" });
  await phone.data.sync();
  const { file } = await saveCopy(phone, person);
  // The same file without the lorebook, as if that no longer opened.
  const [reader, all] = [await CopyReader.open(file), await entries(file)];
  const writer = await CopyWriter.begin(reader.head.vault, reader.head.copies);
  for (const entry of all) {
    if ("records" in entry) await writer.addRecords(entry.records.filter(({ id }) => id !== book));
  }
  const less = await writer.end(person.vault);
  const other = await server.signUp();
  const laptop = await device(other);
  const alone = await open(less, person.recovery, other);
  expect(await alone.bringBack(laptop.data, HERE, nobody, signal)).toMatchObject({ saved: 0, alone: 1 });

  const stop = new AbortController();
  const copy = await open(file, person.recovery, other);
  const halfway = copy.bringBack(laptop.data, HERE, () => stop.abort(), stop.signal);
  await expect(halfway).rejects.toThrow();
  await copy.bringBack(laptop.data, HERE, nobody, signal);
  const lore = await laptop.data.list("lore", book);
  expect(lore.map(content)).toEqual(["The lamp"]);
});

test("nothing is saved while somebody has to pick a side", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "a" });
  await phone.data.sync();
  const laptop = await device(person);
  await laptop.data.sync();
  await laptop.data.save({ id: chat, collection: "chat", content: "b" });
  await laptop.data.sync();
  await phone.data.save({ id: chat, collection: "chat", content: "c" });
  await expect(saveCopy(phone, person)).rejects.toMatchObject({ reason: "conflicts" });
});
