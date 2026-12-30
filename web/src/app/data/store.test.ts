// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Item } from "./index";
import type { Record as WireRecord } from "../../protocol/Record";
import { createVault, newRecoveryCode, takeOutKey } from "../vault";
import { lockAllTabs } from "../vault/lock";
import { Device, type Person, rows, TestServer } from "./testing";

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

async function bothSync(): Promise<void> {
  await phone.data.sync();
  await laptop.data.sync();
  await phone.data.sync();
}

/** A record both devices have, then changed on each without the other knowing. */
async function disagree(): Promise<string> {
  const id = await phone.data.save({ collection: "character", content: "first" });
  await bothSync();
  await laptop.data.save({ id, collection: "character", content: "laptop" });
  await laptop.data.sync();
  await phone.data.save({ id, collection: "character", content: "phone" });
  await phone.data.sync();
  return id;
}

test("two browsers stay in step", async () => {
  const chat = await phone.data.save({ collection: "chat", content: { title: "The ferry" } });
  const one = await phone.data.save({ collection: "message", parent: chat, content: "Hello" });
  await bothSync();
  expect(content(await laptop.data.get(chat))).toEqual({ title: "The ferry" });

  await laptop.data.save({ id: one, collection: "message", parent: chat, content: "Hello there" });
  await laptop.data.save({ collection: "message", parent: chat, content: "Good evening" });
  await laptop.data.sync();
  await phone.data.sync();
  for (const { data } of [phone, laptop]) {
    const messages = await data.list("message", chat);
    expect(messages.map(content).sort()).toEqual(["Good evening", "Hello there"]);
    expect(messages.every((message) => message.synced)).toBe(true);
    expect(await data.unsent()).toBe(0);
  }

  await phone.data.remove(chat);
  await bothSync();
  expect(await laptop.data.list("chat")).toEqual([]);
  expect(await laptop.data.list("message", chat)).toEqual([]);
});

test("counting gives as many as the list, also with changes not sent yet", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  const other = await phone.data.save({ collection: "chat", content: "The mill" });
  const [first, second] = await phone.data.saveAll(["One", "Two", "Three"].map((content) => ({ collection: "message" as const, parent: chat, content })));
  await phone.data.sync();
  phone.network = offline;
  await phone.data.save({ id: first!, collection: "message", parent: chat, content: "One, again" });
  await phone.data.remove(second!);
  await phone.data.save({ collection: "message", parent: chat, content: "Four" });
  expect(await phone.data.count("message", chat)).toBe(3);
  expect(await phone.data.list("message", chat)).toHaveLength(3);
  expect(await phone.data.count("message", other)).toBe(0);
  expect(await phone.data.count("chat")).toBe(2);
});

test("changes made offline are kept across a reload and sent later", async () => {
  phone.network = offline;
  const id = await phone.data.save({ collection: "persona", content: "draft" });
  await expect(phone.data.sync()).rejects.toMatchObject({ code: "offline" });
  expect(phone.data.problem).toBe("offline");
  phone.data.close();

  phone = await Device.open(person, phone.storage);
  expect(await phone.data.get(id)).toMatchObject({ content: "draft", synced: false });
  await phone.data.save({ id, collection: "persona", content: "final" });
  await bothSync();
  expect(content(await laptop.data.get(id))).toBe("final");
});

test("a server with no place free loses nothing, and a picture waits its turn", async () => {
  const busy = () => Promise.resolve(Response.json({ code: "rate_limited" }, { status: 429 }));
  const id = await phone.data.save({ collection: "persona", content: "draft" });
  phone.network = (send, init) => (init?.method === "POST" ? busy() : send());
  await expect(phone.data.sync()).rejects.toMatchObject({ code: "rate_limited" });
  await phone.data.save({ id, collection: "persona", content: "final" });
  expect(await phone.data.unsent()).toBe(1);

  phone.network = (send) => send();
  await bothSync();
  expect(await phone.data.conflicts()).toEqual([]);
  expect(content(await laptop.data.get(id))).toBe("final");

  const picture = await phone.data.savePicture(id, new Uint8Array([1, 2, 3]));
  let asked = 0;
  phone.network = (send) => (++asked < 3 ? busy() : send());
  expect(await phone.data.loadPicture(picture)).toEqual(new Uint8Array([1, 2, 3]));
  phone.network = busy;
  await expect(phone.data.loadPicture(picture)).rejects.toMatchObject({ code: "rate_limited" });
});

test("a lost answer is not mistaken for another device's change", async () => {
  const id = await phone.data.save({ collection: "chat", content: "one" });
  phone.network = async (send, init) => {
    const response = await send();
    return init?.method === "POST" ? offline() : response;
  };
  await expect(phone.data.sync()).rejects.toThrow();
  await phone.data.save({ id, collection: "chat", content: "two" });
  await expect(phone.data.sync()).rejects.toThrow();
  await phone.data.save({ id, collection: "chat", content: "three" });
  phone.network = (send) => send();
  await bothSync();
  expect(await phone.data.conflicts()).toEqual([]);
  expect(content(await laptop.data.get(id))).toBe("three");
});

test("a change made while its earlier version is being sent is not lost", async () => {
  const id = await phone.data.save({ collection: "chat", content: "one" });
  phone.network = async (send, init) => {
    if (init?.method === "POST") {
      phone.network = (send) => send();
      await phone.data.save({ id, collection: "chat", content: "two" });
    }
    return send();
  };
  await phone.data.sync();
  await laptop.data.sync();
  expect(content(await laptop.data.get(id))).toBe("two");
  expect(await phone.data.unsent()).toBe(0);
});

test("a record created and deleted while the answer was lost is deleted everywhere", async () => {
  const id = await phone.data.save({ collection: "chat", content: "oops" });
  phone.network = async (send, init) => {
    const response = await send();
    return init?.method === "POST" ? offline() : response;
  };
  await expect(phone.data.sync()).rejects.toThrow();
  await phone.data.remove(id);
  phone.network = (send) => send();
  await bothSync();
  expect(await laptop.data.get(id)).toBeUndefined();
  expect(await phone.data.unsent()).toBe(0);
});

test("a conflict is reported with both sides, and the one not picked is kept as a copy", async () => {
  for (const [side, picked, other] of [
    ["mine", "phone", "laptop"],
    ["theirs", "laptop", "phone"],
  ] as const) {
    const id = await disagree();
    const [conflict] = await phone.data.conflicts();
    expect(conflict?.id).toBe(id);
    expect(content(conflict?.mine)).toBe("phone");
    expect(content(conflict?.theirs)).toBe("laptop");

    const copy = await phone.data.pick(id, side);
    await bothSync();
    for (const { data } of [phone, laptop]) {
      expect(content(await data.get(id))).toBe(picked);
      expect(content(await data.get(copy!))).toBe(other);
      expect(await data.conflicts()).toEqual([]);
    }
  }
});

test("a conflict brings the last version that both sides knew, also after a reload", async () => {
  const id = await disagree();
  phone.data.close();
  phone = await Device.open(person, phone.storage);
  // Changed once more here before it is settled.
  await phone.data.save({ id, collection: "character", content: "phone again" });
  const [conflict] = await phone.data.conflicts();
  expect(content(conflict?.common)).toBe("first");
  expect(content(conflict?.mine)).toBe("phone again");
});

test("both sides put together settle a conflict, unless something changed meanwhile", async () => {
  const id = await disagree();
  const [old] = await phone.data.conflicts();
  await phone.data.save({ id, collection: "character", content: "phone again" });
  expect(await phone.data.join(old!, "joined")).toBe(false);
  const [mine] = await phone.data.conflicts();
  await laptop.data.save({ id, collection: "character", content: "laptop again" });
  await bothSync();
  expect(await phone.data.join(mine!, "joined")).toBe(false);

  const [now] = await phone.data.conflicts();
  expect(content(now?.common)).toBe("first");
  expect(await phone.data.join(now!, "joined")).toBe(true);
  expect(await phone.data.join(now!, "twice")).toBe(false);
  expect(await phone.data.conflicts()).toEqual([]);
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect((await data.list("character")).map(content)).toEqual(["joined"]);
  }
});

test("a side is picked without a copy of the other when told so", async () => {
  const id = await disagree();
  expect(await phone.data.pick(id, "mine", undefined, false)).toBeUndefined();
  await bothSync();
  for (const { data } of [phone, laptop]) {
    expect((await data.list("character")).map(content)).toEqual(["phone"]);
  }
});

test("a conflict does not hold up other changes", async () => {
  await disagree();
  const other = await phone.data.save({ collection: "chat", content: "later" });
  await bothSync();
  expect(content(await laptop.data.get(other))).toBe("later");
});

test("writing in a chat that was deleted elsewhere is a conflict", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "chat" });
  await bothSync();
  await laptop.data.remove(chat);
  await laptop.data.sync();
  const late = await phone.data.save({ collection: "message", parent: chat, content: "late" });
  await phone.data.sync();
  const [conflict] = await phone.data.conflicts();
  expect(conflict?.id).toBe(late);
  expect(content(conflict?.mine)).toBe("late");

  // The chat is gone for good, but what was written in it need not be.
  await phone.data.pick(late, "mine");
  await bothSync();
  expect((await laptop.data.list("message")).map(content)).toEqual(["late"]);
  expect(await phone.data.unsent()).toBe(0);
});

test("lore edited while its book was deleted waits, and can move to another book", async () => {
  const [book, other] = await phone.data.saveAll([
    { collection: "lorebook", content: "old book" },
    { collection: "lorebook", content: "other book" },
  ]);
  const [kept, dropped] = await phone.data.saveAll([
    { collection: "lore", parent: book!, content: "a" },
    { collection: "lore", parent: book!, content: "b" },
  ]);
  await bothSync();
  await laptop.data.remove(book!);
  await laptop.data.sync();
  await phone.data.save({ id: kept!, collection: "lore", content: "the harbour bell" });
  await phone.data.save({ id: dropped!, collection: "lore", content: "never mind" });
  const added = await phone.data.save({ collection: "lore", parent: book!, content: "new" });
  await phone.data.sync();

  // It is listed, counted before a sign-out, and still there after a reload.
  phone.data.close();
  phone = await Device.open(person, phone.storage);
  await phone.data.sync();
  const conflicts = await phone.data.conflicts();
  expect(conflicts.map((conflict) => conflict.id).sort()).toEqual([kept, dropped, added].sort());
  expect(conflicts.every((conflict) => conflict.orphaned && !conflict.theirs)).toBe(true);
  expect(await phone.data.unsent()).toBe(3);

  await expect(phone.data.pick(kept!, "mine")).rejects.toThrow(TypeError);
  expect(await phone.data.unsent()).toBe(3);
  await phone.data.pick(kept!, "mine", other!);
  await phone.data.pick(added, "mine", other!);
  await phone.data.pick(dropped!, "theirs");
  await bothSync();
  expect(await phone.data.unsent()).toBe(0);
  const moved = await laptop.data.list("lore", other!);
  expect(moved.map(content).sort()).toEqual(["new", "the harbour bell"]);
});

test("lore that the other device moved before deleting its book goes along", async () => {
  const [book, other] = await phone.data.saveAll([
    { collection: "lorebook", content: "old book" },
    { collection: "lorebook", content: "new book" },
  ]);
  const ids = await phone.data.saveAll(
    ["a", "b"].map((content) => ({ collection: "lore" as const, parent: book!, content })),
  );
  await bothSync();
  for (const id of ids) {
    await laptop.data.save({ id, collection: "lore", parent: other!, content: "theirs" });
  }
  await laptop.data.sync();
  await laptop.data.remove(book!);
  await laptop.data.sync();
  for (const id of ids) await phone.data.save({ id, collection: "lore", content: "ours" });
  await phone.data.sync();

  const conflicts = await phone.data.conflicts();
  expect(conflicts).toHaveLength(2);
  for (const { orphaned, mine, theirs, common } of conflicts) {
    expect([orphaned, mine?.parent, theirs?.parent, common?.parent]).toEqual([false, other, other, book]);
  }
  expect(await phone.data.join(conflicts[0]!, "both", other)).toBe(true);
  await phone.data.pick(conflicts[1]!.id, "mine", undefined, false);
  await bothSync();
  expect((await laptop.data.list("lore", other!)).map(content).sort()).toEqual(["both", "ours"]);
  expect(await phone.data.unsent()).toBe(0);
});

test("the same change to lore that was moved in time needs nobody", async () => {
  const [book, other] = await phone.data.saveAll([
    { collection: "lorebook", content: "old book" },
    { collection: "lorebook", content: "new book" },
  ]);
  const id = await phone.data.save({ collection: "lore", parent: book!, content: "a" });
  await bothSync();
  await laptop.data.save({ id, collection: "lore", parent: other!, content: "the bell" });
  await laptop.data.sync();
  await laptop.data.remove(book!);
  await laptop.data.sync();
  await phone.data.save({ id, collection: "lore", parent: other!, content: "the bell" });
  await phone.data.sync();
  expect(await phone.data.conflicts()).toEqual([]);
  expect(await phone.data.unsent()).toBe(0);
});

test("many changes go out in several batches", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "long" });
  const drafts = Array.from({ length: 430 }, (_, content) => ({ content, parent: chat }));
  await phone.data.saveAll(drafts.map((draft) => ({ ...draft, collection: "message" })));
  await bothSync();
  expect(await laptop.data.list("message", chat)).toHaveLength(430);
});

test("a chat can be read page by page before the first sync", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "chat" });
  await phone.data.save({ collection: "message", parent: chat, content: "hello" });
  await phone.data.sync();
  expect(await laptop.data.fetchPage("message", chat)).toBeNull();
  expect((await laptop.data.list("message", chat)).map(content)).toEqual(["hello"]);
  await laptop.data.sync();
  expect(content(await laptop.data.get(chat))).toBe("chat");
});

test("records that do not open are shown as locked or damaged, not as errors", async () => {
  const id = await phone.data.save({ collection: "character", content: "old" });
  await phone.data.sync();
  const { vault } = await createVault([(await newRecoveryCode()).unlocker]);
  const fresh = await Device.open({ ...person, vault });
  await fresh.data.sync();
  expect(await fresh.data.list("character")).toMatchObject([{ id, state: "locked" }]);
  fresh.data.close();

  // A server that swaps two records gets caught.
  const other = await phone.data.save({ collection: "character", content: "other" });
  await phone.data.sync();
  laptop.network = async (send) => {
    const response = await send();
    const page = await response.json();
    const [a, b] = page.records;
    if (a && b) [a.blob, b.blob] = [b.blob, a.blob];
    return Response.json(page);
  };
  await laptop.data.sync();
  for (const swapped of [id, other]) {
    expect(await laptop.data.get(swapped)).toMatchObject({ state: "damaged" });
  }
});

/** Lets the server change what it answers to a sync. */
function tamper(device: Device, change: (records: WireRecord[]) => void): void {
  device.network = async (send) => {
    const response = await send();
    if (response.status !== 200) return response;
    const page = await response.json();
    change(page.records);
    return Response.json(page);
  };
}

test("one broken record does not hide the others", async () => {
  const broken: Partial<Record<keyof WireRecord, unknown>>[] = [
    { blob: "not base64!" },
    { blob: "" },
    { blob: 7 },
    ...[0, -1, 1.5, "9", null, 2 ** 32 - 1, 2 ** 32].map((version) => ({ version })),
    { parent: 7, blob: "" },
  ];
  const drafts = broken.map((_, content) => ({ collection: "chat" as const, content }));
  const ids = await phone.data.saveAll(drafts);
  const good = await phone.data.save({ collection: "chat", content: "fine" });
  await phone.data.sync();
  tamper(laptop, (records) => {
    for (const record of records) Object.assign(record, broken[ids.indexOf(record.id)]);
  });
  await laptop.data.sync();
  laptop.data.close();

  laptop = await Device.open(person, laptop.storage);
  const items = await laptop.data.list("chat");
  expect(items).toHaveLength(ids.length + 1);
  for (const { id, state } of items) expect(state).toBe(id === good ? "open" : "damaged");
  // It is not taken for a restored backup either.
  await laptop.data.sync();
});

test("a version that does not open leaves the last good one readable", async () => {
  const id = await phone.data.save({ collection: "chat", content: "good" });
  await bothSync();
  for (const text of ["second", "third"]) {
    await phone.data.save({ id, collection: "chat", content: text });
    await phone.data.sync();
    tamper(laptop, (records) => {
      for (const record of records) record.blob = "not base64!";
    });
    await laptop.data.sync();
    expect(await laptop.data.get(id)).toMatchObject({ state: "damaged", last: "good" });
  }

  // Saving it again repairs it everywhere.
  laptop.network = (send) => send();
  await laptop.data.save({ id, collection: "chat", content: "repaired" });
  await laptop.data.sync();
  await phone.data.sync();
  for (const { data } of [phone, laptop]) {
    const item = await data.get(id);
    expect(item).toMatchObject({ state: "open", content: "repaired", synced: true });
    expect(item).not.toHaveProperty("last");
  }
});

test("our own version can be kept when the other one does not open", async () => {
  const id = await phone.data.save({ collection: "chat", content: "first" });
  await bothSync();
  await phone.data.save({ id, collection: "chat", content: "elsewhere" });
  await phone.data.sync();
  await laptop.data.save({ id, collection: "chat", content: "mine" });
  tamper(laptop, (records) => {
    for (const record of records) record.blob = "not base64!";
  });
  await laptop.data.sync();
  const [conflict] = await laptop.data.conflicts();
  expect(content(conflict?.mine)).toBe("mine");
  expect(conflict?.theirs).toMatchObject({ state: "damaged", last: "first" });

  expect(await laptop.data.pick(id, "mine")).toBeUndefined();
  laptop.network = (send) => send();
  await laptop.data.sync();
  await phone.data.sync();
  expect(await laptop.data.unsent()).toBe(0);
  expect((await phone.data.list("chat")).map(content)).toEqual(["mine"]);
});

test("a version from a newer InnKeeper is never thrown away", async () => {
  const id = await phone.data.save({ collection: "chat", content: "first" });
  await bothSync();
  await phone.data.save({ id, collection: "chat", content: "elsewhere" });
  await phone.data.sync();
  await laptop.data.save({ id, collection: "chat", content: "mine" });
  tamper(laptop, (records) => {
    // Another format byte.
    for (const record of records) record.blob = `/${record.blob!.slice(1)}`;
  });
  await laptop.data.sync();
  const [conflict] = await laptop.data.conflicts();
  expect(conflict?.theirs).toMatchObject({ state: "newer" });
  await expect(laptop.data.pick(id, "mine")).rejects.toThrow("unsupported");
  expect(await laptop.data.conflicts()).toHaveLength(1);

  // The same without a conflict.
  await phone.data.sync();
  const other = await Device.open(person);
  other.network = laptop.network;
  await other.data.sync();
  expect(await other.data.get(id)).toMatchObject({ state: "newer" });
  const draft = { id, collection: "chat" as const, content: "typed here" };
  await expect(other.data.save(draft)).rejects.toThrow("unsupported");
  expect(await other.data.unsent()).toBe(0);
  other.data.close();
});

test("a version of our own that does not open can be discarded", async () => {
  const id = await phone.data.save({ collection: "chat", content: "first" });
  await bothSync();
  const { vault } = await createVault([(await newRecoveryCode()).unlocker]);
  await laptop.data.save({ id, collection: "chat", content: "mine" });
  laptop.data.close();
  // As after a fresh start with a new vault.
  laptop = await Device.open({ ...person, vault }, laptop.storage);
  await phone.data.save({ id, collection: "chat", content: "elsewhere" });
  await phone.data.sync();
  await laptop.data.sync();
  await expect(laptop.data.pick(id, "theirs")).rejects.toThrow("other_vault");
  await laptop.data.remove(id);
  await laptop.data.pick(id, "theirs");
  expect(await laptop.data.conflicts()).toEqual([]);
  expect(await laptop.data.unsent()).toBe(0);
});

test("a broken version does not move a message out of its chat", async () => {
  const [chat, other] = await phone.data.saveAll([
    { collection: "chat", content: "chat" },
    { collection: "chat", content: "other" },
  ]);
  const message = { collection: "message" as const, parent: chat! };
  const id = await phone.data.save({ ...message, content: "good" });
  await bothSync();
  await phone.data.save({ ...message, id, content: "second" });
  await phone.data.sync();
  tamper(laptop, (records) => {
    for (const record of records) Object.assign(record, { blob: "not base64!", parent: other });
  });
  await laptop.data.sync();
  expect(await laptop.data.list("message", other)).toEqual([]);
  expect(await laptop.data.list("message", chat)).toMatchObject([
    { id, state: "damaged", last: "good" },
  ]);
});

test("pictures travel encrypted and go when their record goes", async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(60_000));
  const record = await phone.data.save({ collection: "character", content: "with a portrait" });
  const [first, second] = [
    await phone.data.savePicture(record, bytes),
    await phone.data.savePicture(record, bytes),
  ];
  await bothSync();
  expect(await laptop.data.loadPicture(first)).toEqual(bytes);
  await laptop.data.removePicture(first);
  await expect(phone.data.loadPicture(first)).rejects.toMatchObject({ code: "not_found" });

  await laptop.data.remove(record);
  await laptop.data.sync();
  await expect(phone.data.loadPicture(second)).rejects.toMatchObject({ code: "not_found" });
});

test("pictures left behind can be cleaned up, but not ones on their way", async () => {
  const draft = { collection: "message" as const, parent: null };
  const id = await phone.data.save({ ...draft, content: "with a picture" });
  const picture = (device: Device) => device.data.savePicture(id, new Uint8Array(10));
  const there = async (picture: string) =>
    phone.data.loadPicture(picture).then(
      () => true,
      () => false,
    );
  const [before, after] = [await picture(phone), await picture(phone)];
  await phone.data.save({ ...draft, id, content: "with another" });
  await phone.data.sync();
  await laptop.data.sync();
  // The laptop has uploaded one, and not yet saved the message with it.
  const onItsWay = await picture(laptop);

  await phone.data.keepPictures(id, [after]);
  expect(await Promise.all([before, after, onItsWay].map(there))).toEqual([false, true, true]);

  await laptop.data.save({ ...draft, id, content: "deleted for good" });
  await laptop.data.keepPictures(id, []);
  expect(await Promise.all([after, onItsWay].map(there))).toEqual([false, false]);

  await phone.data.save({ ...draft, id, content: "at the same time" });
  await expect(phone.data.keepPictures(id, [])).rejects.toMatchObject({ code: "conflict" });
});

test("a picture needs a record that still exists", async () => {
  const unsaved = phone.data.savePicture(crypto.randomUUID(), new Uint8Array(10));
  await expect(unsaved).rejects.toMatchObject({ code: "not_found" });

  const record = await phone.data.save({ collection: "character", content: "short-lived" });
  await bothSync();
  await laptop.data.remove(record);
  await laptop.data.sync();
  const late = phone.data.savePicture(record, new Uint8Array(10));
  await expect(late).rejects.toMatchObject({ code: "conflict" });
});

test("a parent the server would refuse is refused at once", async () => {
  const character = await phone.data.save({ collection: "character", content: "a" });
  for (const collection of ["message", "chat"] as const) {
    const save = phone.data.save({ collection, parent: character, content: "b" });
    await expect(save).rejects.toThrow(TypeError);
  }
});

test("only syncs that the page starts by itself are marked as background", async () => {
  const marks: unknown[] = [];
  let open = 0;
  phone.network = async (send, init) => {
    marks.push(new Headers(init?.headers).get("x-innkeeper-background"));
    open += 1;
    try {
      return await send();
    } finally {
      open -= 1;
    }
  };
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  vi.stubGlobal("addEventListener", () => undefined);
  const idle = async () => {
    await vi.waitFor(() => expect(marks).not.toEqual([]));
    // A sync is several requests, with a while between them on a slow computer.
    for (let sent = -1; open > 0 || sent !== marks.length; ) {
      sent = marks.length;
      await new Promise((wake) => setTimeout(wake, 500));
    }
    return new Set(marks.splice(0));
  };
  phone.data.start();
  expect(await idle()).toEqual(new Set(["1"]));
  await phone.data.save({ collection: "chat", content: "a" });
  expect(await idle()).toEqual(new Set([null]));
  page.dispatchEvent(new Event("visibilitychange"));
  expect(await idle()).toEqual(new Set(["1"]));
  vi.unstubAllGlobals();
});

test("a record that is too large is refused at once", async () => {
  const save = phone.data.save({ collection: "lorebook", content: "x".repeat(2 << 20) });
  await expect(save).rejects.toMatchObject({ code: "too_large" });
  expect(await phone.data.unsent()).toBe(0);
});

test("signing out deletes the local copy", async () => {
  await phone.data.save({ collection: "chat", content: "chat" });
  await phone.data.forget();
  expect(await phone.storage.databases()).toEqual([]);
});

test("signing out in one tab closes the others", async () => {
  await phone.data.save({ collection: "chat", content: "chat" });
  const { data } = await Device.open(person, phone.storage);
  const told = new Promise((tell) => data.subscribe(tell));
  await phone.data.forget();
  await told;
  expect(data.problem).toBe("closed");
  await expect(data.list("chat")).rejects.toMatchObject({ code: "closed" });
  await expect(data.sync()).rejects.toMatchObject({ code: "closed" });
  expect(data.problem).toBe("closed");
});

test("locking the vault closes the data, also during a sync", async () => {
  await phone.data.save({ collection: "chat", content: "chat" });
  let answer = () => {};
  const held = new Promise<void>((wake) => (answer = wake));
  const asked = new Promise<void>((wake) => {
    phone.network = async (send) => {
      wake();
      await held;
      return send();
    };
  });
  const problems: unknown[] = [];
  phone.data.subscribe(() => problems.push(phone.data.problem));
  const sync = phone.data.sync();
  await asked;
  lockAllTabs([person.vault.id]);
  expect(problems).toEqual(["closed"]);
  answer();
  await expect(sync).rejects.toMatchObject({ code: "closed" });
  await expect(phone.data.get("any")).rejects.toMatchObject({ code: "closed" });
  expect(phone.data.problem).toBe("closed");
  await expect(Device.open(person, phone.storage)).rejects.toMatchObject({ code: "locked" });
});

test("subscribers learn which record changed", async () => {
  const id = await phone.data.save({ collection: "chat", content: "chat" });
  await phone.data.sync();
  const heard: unknown[] = [];
  laptop.data.subscribe((changes) => heard.push(...changes));
  await laptop.data.sync();
  expect(heard).toEqual([{ id, collection: "chat", parent: null }]);
});

test("a record stays where it is unless it is moved", async () => {
  const [one, two] = await phone.data.saveAll([
    { collection: "chat", content: 1 },
    { collection: "chat", content: 2 },
  ]);
  const id = await phone.data.save({ collection: "message", parent: one!, content: "a" });
  await phone.data.sync();
  await phone.data.save({ id, collection: "message", content: "b" });
  expect((await phone.data.list("message", one)).map(content)).toEqual(["b"]);
  await phone.data.save({ id, collection: "message", parent: two!, content: "c" });
  expect(await phone.data.list("message", one)).toEqual([]);
  await bothSync();
  expect(await laptop.data.list("message", one)).toEqual([]);
  expect((await laptop.data.list("message", two)).map(content)).toEqual(["c"]);
});

test("a connection that returns while a try is failing is used at once", async () => {
  await phone.data.save({ collection: "chat", content: "x" });
  let fail = () => {};
  const failing = new Promise<never>((_, reject) => {
    fail = () => reject(new TypeError("no network"));
  });
  let began = () => {};
  const waiting = new Promise<void>((resolve) => (began = resolve));
  phone.network = () => {
    began();
    return failing;
  };
  const first = phone.data.sync();
  await waiting;
  // The page asks again when the browser says that it is online.
  phone.network = (send) => send();
  const second = phone.data.sync();
  fail();
  await Promise.all([first, second]);
  expect(await phone.data.unsent()).toBe(0);
  expect(phone.data.problem).toBeNull();
});

test("waiting offline does not pile up copies of a change", async () => {
  await phone.data.sync();
  const id = await phone.data.save({ collection: "chat", content: "x" });
  phone.network = (send, init) => (init?.method === "POST" ? offline() : send());
  for (let n = 0; n < 5; n++) await expect(phone.data.sync()).rejects.toThrow();
  const [row] = (await rows(phone.storage, "pending")) as { id: string; sent: unknown[] }[];
  expect(row?.id).toBe(id);
  expect(row?.sent).toHaveLength(1);
});

test("a record moved elsewhere and changed here", async () => {
  const [one, two] = await phone.data.saveAll([
    { collection: "lorebook", content: "one" },
    { collection: "lorebook", content: "two" },
  ]);
  const id = await phone.data.save({ collection: "lore", parent: one!, content: "first" });
  await bothSync();
  await laptop.data.save({ id, collection: "lore", parent: two!, content: "first" });
  await laptop.data.sync();
  await phone.data.save({ id, collection: "lore", content: "edited" });
  await phone.data.sync().catch(() => undefined);
  const [conflict] = await phone.data.conflicts();
  expect(conflict?.theirs?.parent).toBe(two);
  await phone.data.join(conflict!, "edited", two);
  expect((await phone.data.get(id))?.parent).toBe(two);
});

test("the common version is forgotten after a restored backup", async () => {
  const id = await phone.data.save({ collection: "character", content: "old" });
  await bothSync();
  await server.backUp();
  await phone.data.save({ id, collection: "character", content: "newer" });
  await bothSync();
  await laptop.data.save({ id, collection: "character", content: "laptop" });
  await laptop.data.sync();
  await phone.data.save({ id, collection: "character", content: "phone" });
  await phone.data.sync();
  expect(content((await phone.data.conflicts())[0]?.common)).toBe("newer");
  await server.restore();
  await phone.data.sync().catch(() => undefined);
  await phone.data.resend();
  const [conflict] = await phone.data.conflicts();
  expect(content(conflict?.theirs)).toBe("old");
  // Both do not know "newer" as their last common version: the server is older.
  expect(conflict?.common).toBeUndefined();
});

/** Somebody who got into the account and started it fresh, because none of their
 * keys opens anything of the owner's. */
const intruder = async () => Device.open(await server.startFresh(await server.signInAgain(person)));

/** Counts the calls to one address. */
function count(device: Device, address: string): { calls: number } {
  const counter = { calls: 0 };
  device.network = (send, _, path) => {
    if (path === address) counter.calls += 1;
    return send();
  };
  return counter;
}

test("a session that has not shown its key does so when the server asks", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const owner = await Device.open(await server.signInAgain(person));
  const shown = count(owner, "/api/auth/vault/show");
  await owner.data.sync();
  await owner.data.save({ id: chat, collection: "chat", content: "The late ferry" });
  await owner.data.sync();
  expect(shown.calls).toBe(1);
  expect(owner.data.problem).toBeNull();
  expect(await owner.data.unsent()).toBe(0);
  await owner.data.remove(chat);
  await owner.data.sync();
  expect(shown.calls).toBe(1);
  expect(await owner.data.get(chat)).toBeUndefined();
});

test("after a time without a connection, the key is shown and nothing is lost", async () => {
  await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const owner = await Device.open(await server.signInAgain(person));
  owner.network = () => Promise.reject(new TypeError("no network"));
  const chat = await owner.data.save({ collection: "chat", content: "The mill" });
  await expect(owner.data.sync()).rejects.toMatchObject({ code: "offline" });
  // The connection comes back, and breaks once more just when the key goes out.
  owner.network = (send, _, path) =>
    path === "/api/auth/vault/show" ? Promise.reject(new TypeError("no network")) : send();
  await expect(owner.data.sync()).rejects.toMatchObject({ code: "offline" });
  expect(await owner.data.unsent()).toBe(1);
  owner.network = (send) => send();
  await owner.data.sync();
  expect(await owner.data.unsent()).toBe(0);
  expect(await owner.data.conflicts()).toEqual([]);
  expect(await owner.data.get(chat)).toMatchObject({ content: "The mill", synced: true });
  expect(await owner.data.list("chat")).toHaveLength(2);
});

test("a story with a stranger's message in it stays, and nothing waits for it", async () => {
  const [chat, other] = await phone.data.saveAll([
    { collection: "chat", content: "The ferry" },
    { collection: "chat", content: "The mill" },
  ]);
  const message = await phone.data.save({ collection: "message", parent: chat!, content: "Hello" });
  await phone.data.sync();
  const stranger = await intruder();
  await stranger.data.sync();
  await stranger.data.save({ collection: "message", parent: chat!, content: "rubbish" });
  await stranger.data.sync();
  stranger.data.close();

  // The owner takes the account back, and opens what they had.
  const back = await server.startFresh(await server.signInAgain(person));
  const owner = await Device.open(back);
  const key = await takeOutKey(person.recovery.copy, person.recovery.unlocker);
  await owner.data.bringBack(person.vault.id, key, []);
  await owner.data.sync();
  await owner.data.remove(chat!);
  await owner.data.save({ id: other!, collection: "chat", content: "The old mill" });
  await owner.data.sync();
  expect(owner.data.problem).toBeNull();
  // What was sealed with the old key goes up again under the new one.
  await expect.poll(() => owner.data.unsent(), { timeout: 20_000 }).toBe(0);
  expect(await owner.data.undeletable()).toEqual([chat]);
  expect(await owner.data.get(chat!)).toMatchObject({ state: "open", content: "The ferry" });
  expect(await owner.data.get(message)).toMatchObject({ state: "open", content: "Hello" });
  const again = await Device.open(await server.signInAgain(back));
  await again.data.sync();
  expect(await again.data.get(other!)).toMatchObject({ content: "The old mill" });
  await owner.data.forgetUndeletable();
  expect(await owner.data.undeletable()).toEqual([]);
}, 60_000);

test("what is written over something locked waits for the person", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const stranger = await intruder();
  await stranger.data.sync();
  await stranger.data.save({ id: chat, collection: "chat", content: "mine" });
  const own = await stranger.data.save({ collection: "chat", content: "my own" });
  await stranger.data.sync();
  expect(stranger.data.problem).toBeNull();
  expect(await stranger.data.conflicts()).toMatchObject([{ mine: { id: chat, content: "mine" } }]);
  expect(await stranger.data.get(own)).toMatchObject({ synced: true });
});

test("without the key of the vault in use, nothing is given up", async () => {
  const owner = await Device.open(await server.signInAgain(person));
  Object.defineProperty(person.vault, "proof", { get: () => undefined, configurable: true });
  await owner.data.save({ collection: "chat", content: "The ferry" });
  await expect(owner.data.sync()).rejects.toMatchObject({ code: "vault_unproven" });
  expect(owner.data.problem).toBe("vault_unproven");
  expect(await owner.data.conflicts()).toEqual([]);
  expect(await owner.data.unsent()).toBe(1);
  Reflect.deleteProperty(person.vault, "proof");
  await owner.data.sync();
  expect(await owner.data.unsent()).toBe(0);
});

test("another device seals everything again after the lock was changed", async () => {
  const chat = await phone.data.save({ collection: "chat", content: "The ferry" });
  await phone.data.sync();
  const lock = await server.newLock(person);
  const seq = await phone.data.prepare(lock.next.vault, lock.key, await phone.data.servicesNow());
  expect(await lock.change(seq)).toBe(204);
  phone.data.close();
  // It has shown neither key. The new vault's password is the one of the change.
  const other = await Device.open(await server.signInAgain(lock.next));
  const shown = count(other, "/api/auth/vault/show");
  await expect
    .poll(async () => {
      await other.data.sync();
      const settings = await other.data.list<{ about: string }>("settings");
      return settings.map((item) => item.state === "open" && item.content.about);
    }, { timeout: 20_000 })
    .toEqual(["old key"]);
  // The new one for this page and for what it does by itself, the old one once.
  expect(shown.calls).toBe(3);
  expect(other.data.problem).toBeNull();
  expect(await other.data.get(chat)).toMatchObject({ state: "open", content: "The ferry" });
}, 60_000);
