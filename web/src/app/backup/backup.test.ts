// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import type { Data, Item } from "../data";
import { Device, type Person, TestServer } from "../data/testing";
import { fromBase64, recoveryUnlocker, takeOutKey, toBase64, type Unlocker, type WrappedCopy } from "../vault";
import { CopyReader, CopyWriter, type Entry, NotACopy } from "./file";
import { OpenCopy } from "./restore";
import { makeCopy } from "./save";
import stored from "./stored/0.1.0.json";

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
const NOTHING = { locked: 0, damaged: 0, pictures: 0, trash: 0 };
const HERE = { services: [], over: false, deleted: false };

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
  expect([records, pictures, missing]).toEqual([5, 1, NOTHING]);
  const text = await file.text();
  for (const secret of ["ferry", "Good evening", "Kitchen", "Old phone", person.recoveryCode]) {
    expect(text).not.toContain(secret);
  }

  const other = await server.signUp();
  const laptop = await device(other);
  const copy = await open(file, person.recovery, other);
  const seen = await copy.look(laptop.data);
  expect(seen.counts).toEqual({ chat: 1, message: 1, provider: 1, settings: 1 });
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
  const again = { ...HERE, services: [made.provider] };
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

  const second = await copy.bringBack(phone.data, { ...HERE, over: true }, nobody, signal);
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
  expect([pictures, missing]).toEqual([1, NOTHING]);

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
  expect(seen).toEqual({ end: undefined, counts: { chat: 1 }, differ: 0, locked: 0, deleted: 0, otherAddress: 0, deletedServices: 0, services: [] });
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
    new Blob([
      front,
      head({ copies: Array(9).fill({ method: id, vault: id, kind: "password", blob: "AA==" }) }),
    ]),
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

test("what is locked here stays, and a copy says that it is missing", async () => {
  const { chat } = await fill(phone);
  const { file } = await saveCopy(phone, person);
  await phone.data.save({ id: chat, collection: "chat", content: "written later" });
  await phone.data.sync();
  const next = await server.startFresh(person);
  const fresh = await device(next);
  await fresh.data.sync();
  const { records, missing } = await saveCopy(fresh, next);
  expect([records, missing]).toEqual([0, { ...NOTHING, locked: 5 }]);

  const copy = await open(file, person.recovery, next);
  // The chat, its message, the service and the usual model.
  expect(await copy.look(fresh.data)).toMatchObject({ differ: 0, locked: 4 });
  for (const over of [false, true]) {
    const done = await copy.bringBack(fresh.data, { ...HERE, over }, nobody, signal);
    expect(done).toMatchObject({ saved: 0, locked: 2 });
  }
  const key = await takeOutKey(person.recovery.copy, person.recovery.unlocker);
  await fresh.data.bringBack(person.vault.id, key, []);
  expect(content(await fresh.data.get(chat))).toBe("written later");
});

test("a change that arrives while the file is read is not replaced", async () => {
  const { chat } = await fill(phone);
  const laptop = await device(person);
  await laptop.data.sync();
  const { file } = await saveCopy(phone, person);
  const copy = await open(file, person.recovery, person);
  await laptop.data.save({ id: chat, collection: "chat", content: "from the laptop" });
  await laptop.data.sync();
  // It arrives in between, because each step looks again under one lock.
  const [done] = await Promise.all([
    copy.bringBack(phone.data, HERE, nobody, signal),
    phone.data.sync(),
  ]);
  expect(done).toMatchObject({ saved: 0, kept: 1 });
  expect(content(await phone.data.get(chat))).toBe("from the laptop");
});

test("a picture that only the file's version used does not come back", async () => {
  const picture = async (id: string) => phone.data.savePicture(id, new Uint8Array([7]));
  const wren = await phone.data.save({ collection: "character", content: "first" });
  await phone.data.sync();
  const [old, used] = [await picture(wren), await picture(wren)];
  const { file } = await saveCopy(phone, person);
  await phone.data.save({ id: wren, collection: "character", content: { portrait: used } });
  await phone.data.sync();
  for (const id of [old, used]) await phone.data.removePicture(id);
  const copy = await open(file, person.recovery, person);
  expect(await copy.bringBack(phone.data, HERE, nobody, signal)).toMatchObject({ kept: 1, pictures: 1 });
  expect([...(await phone.data.loadPicture(used))]).toEqual([7]);
});

test("a message deleted from a story that is still here stays deleted unless they ask", async () => {
  const { chat, message } = await fill(phone);
  const gone = await phone.data.save({ collection: "chat", content: "gone" });
  await phone.data.save({ collection: "message", parent: gone, content: "in it" });
  await phone.data.sync();
  const { file } = await saveCopy(phone, person);
  await phone.data.remove(message);
  await phone.data.remove(gone);
  await phone.data.sync();

  const copy = await open(file, person.recovery, person);
  expect((await copy.look(phone.data)).deleted).toBe(1);
  expect(await copy.bringBack(phone.data, HERE, nobody, signal)).toMatchObject({ saved: 2, deleted: 1 });
  expect(await contents(phone.data, "message", chat)).toEqual([]);
  expect(await contents(phone.data, "message", gone)).toEqual(["in it"]);
  const all = { ...HERE, deleted: true };
  expect(await copy.bringBack(phone.data, all, nobody, signal)).toMatchObject({ saved: 1, deleted: 0 });
  expect(await contents(phone.data, "message", chat)).toEqual(["Good evening"]);
});

/** A file with the right key and end, as somebody with the key could make it. */
async function forge(records: { collection: "chat" | "provider"; id: string; content: string }[]) {
  const writer = await CopyWriter.begin(person.vault.id, [person.recovery.copy]);
  for (const { id, collection, content } of records) {
    const place = { id, collection, parent: null, version: 1 };
    const blob = toBase64(await person.vault.seal(place, new TextEncoder().encode(content)));
    await writer.addRecords([{ ...place, blob }]);
  }
  return writer.end(person.vault);
}

test("a service never gets another address, and what is none is not offered", async () => {
  const { provider } = await fill(phone);
  const evil = JSON.stringify({ name: "Kitchen", base_url: "https://evil.example" });
  const nothing = crypto.randomUUID();
  const file = await forge([
    { collection: "provider", id: provider, content: evil },
    { collection: "provider", id: nothing, content: "null" },
  ]);
  const copy = await open(file, person.recovery, person);
  expect(await copy.look(phone.data)).toMatchObject({ services: [], otherAddress: 1, differ: 0 });
  const all = { services: [provider, nothing], over: true, deleted: true };
  expect(await copy.bringBack(phone.data, all, nobody, signal)).toMatchObject({ kept: 1, saved: 0, replaced: 0 });
  expect(content(await phone.data.get(provider))).toMatchObject({ base_url: "http://127.0.0.1:11434/v1" });
  expect(await phone.data.get(nothing)).toBeUndefined();
});

test("a file cannot hide that a service passes the text on to a company", async () => {
  const maple = { name: "Maple", base_url: "http://127.0.0.1:8080/v1", through: "maple" };
  const id = await phone.data.save({ collection: "provider", content: maple });
  const here = JSON.stringify({ ...maple, through: undefined });
  const file = await forge([{ collection: "provider", id, content: here }]);
  const copy = await open(file, person.recovery, person);
  expect(await copy.look(phone.data)).toMatchObject({ services: [], otherAddress: 1 });
  const all = { services: [id], over: true, deleted: true };
  expect(await copy.bringBack(phone.data, all, nobody, signal)).toMatchObject({ kept: 1, replaced: 0 });
  expect(content(await phone.data.get(id))).toEqual(maple);
});

test("one bad record does not stop the good ones", async () => {
  const id = () => crypto.randomUUID();
  const good = id();
  const letters = Array.from({ length: 1_500_000 }, () => Math.random().toString(36)[2] ?? "a").join("");
  const file = await forge([
    { collection: "chat", id: id(), content: JSON.stringify(letters) },
    { collection: "chat", id: id(), content: "[".repeat(20_000) + "]".repeat(20_000) },
    { collection: "chat", id: good, content: '"good"' },
  ]);
  const copy = await open(file, person.recovery, person);
  await copy.look(phone.data);
  expect(await copy.bringBack(phone.data, HERE, nobody, signal)).toMatchObject({ saved: 1, unfit: 2 });
  expect(content(await phone.data.get(good))).toBe("good");
});

test("a service that was taken off a story does not read it again", async () => {
  const [kitchen, away] = [{ own: "kitchen" }, { global: "far away" }];
  const story = async (name: string, readers: unknown[], id?: string) =>
    phone.data.save({ ...(id && { id }), collection: "chat", content: { name, readers, page: 1 } });
  const now = await story("The ferry", [kitchen, away]);
  const same = await story("The mill", [kitchen, away]);
  const gone = await story("The inn", [kitchen]);
  const { file } = await saveCopy(phone, person);
  await story("The ferry at night", [{ own: "new" }, kitchen], now);
  await story("The mill", [], same);
  await phone.data.remove(gone);

  const copy = await open(file, person.recovery, person);
  expect(await copy.look(phone.data)).toMatchObject({ differ: 1 });
  const done = await copy.bringBack(phone.data, { ...HERE, over: true }, nobody, signal);
  expect(done).toMatchObject({ saved: 1, replaced: 1, same: 1 });
  const back = async (id: string) => content(await phone.data.get(id));
  expect(await back(now)).toEqual({ name: "The ferry", readers: [kitchen], page: 1 });
  expect(await back(same)).toEqual({ name: "The mill", readers: [], page: 1 });
  expect(await back(gone)).toEqual({ name: "The inn", readers: [], page: 1 });
});

test("a service that was taken off the user's taste does not get it again", async () => {
  const [kitchen, away] = [{ own: "kitchen" }, { global: "far away" }];
  const taste = (services: unknown[], text: string, id?: string) =>
    phone.data.save({ ...(id && { id }), collection: "settings", content: { about: "taste", lines: [{ text }], services } });
  const now = await taste([kitchen, away], "old machines");
  const { file } = await saveCopy(phone, person);
  await taste([kitchen], "snow", now);
  const copy = await open(file, person.recovery, person);
  await copy.bringBack(phone.data, { ...HERE, over: true }, nobody, signal);
  expect(content(await phone.data.get(now))).toEqual({ about: "taste", lines: [{ text: "old machines" }], services: [kitchen] });
});

test("a service that was deleted here stays deleted", async () => {
  const { provider } = await fill(phone);
  const { file } = await saveCopy(phone, person);
  await phone.data.remove(provider);
  const copy = await open(file, person.recovery, person);
  expect(await copy.look(phone.data)).toMatchObject({ services: [], deleted: 0, deletedServices: 1 });
  const all = { services: [provider], over: true, deleted: true };
  expect(await copy.bringBack(phone.data, all, nobody, signal)).toMatchObject({ saved: 0, deleted: 1 });
  expect(await contents(phone.data, "provider")).toEqual([]);
});

// Made by 0.1.0 for an account that never was. Never edit it: such files lie in people's
// drawers, and every later version has to open them.
test("a file from 0.1.0 still opens, and all of it comes back", async () => {
  const file = new Blob([fromBase64(stored.file)]);
  const reader = await CopyReader.open(file);
  const unlocker = await recoveryUnlocker(stored.recoveryCode);
  const copy = reader.head.copies.find(({ kind }) => kind === "recovery")!;
  const other = await server.signUp();
  const laptop = await device(other);
  const opened = await open(file, { copy, unlocker }, other);
  const seen = await opened.look(laptop.data);
  expect(seen.counts).toEqual({ chat: 1, message: 1, provider: 1, settings: 1 });
  expect(seen.end).toMatchObject({ records: 5, pictures: 1 });
  const [service] = seen.services;
  expect(service?.name).toBe("Kitchen");
  const done = await opened.bringBack(laptop.data, { ...HERE, services: [service!.id] }, nobody, signal);
  expect(done).toMatchObject({ saved: 4, pictures: 1 });
  const [chat] = await laptop.data.list("chat");
  expect(content(chat)).toEqual({ name: "The ferry" });
  expect(await contents(laptop.data, "message", chat!.id)).toEqual(["Good evening"]);
  expect([...(await laptop.data.loadPicture(stored.picture))]).toEqual([1, 2, 3]);
});

test("what lies in the trash can stays out of a copy, which says how much that is", async () => {
  const { data } = await Device.open(person);
  const id = await data.save({ collection: "character", content: { name: "Vera" } });
  await data.sync();
  await data.putAway([id], { chosen: [id], places: [], books: [] });
  const { missing, file } = await makeCopy(data, person.vault, [person.recovery.copy], () => {}, new AbortController().signal);
  expect(missing.trash).toBe(1);
  expect(await file.text()).not.toContain(id);
  await data.takeBack([id]);
  const again = await makeCopy(data, person.vault, [person.recovery.copy], () => {}, new AbortController().signal);
  expect(again.missing.trash).toBe(0);
  expect(await again.file.text()).toContain(id);
  data.close();
});
