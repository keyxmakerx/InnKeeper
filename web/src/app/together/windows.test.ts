import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { StartTogether } from "../../protocol/StartTogether";
import { initSync } from "../../wasm/inn_wasm";
import { Things } from "../assistant/things";
import { StoryPage } from "../characters/story/page.svelte";
import { Bookmark, type HostBook, NoKeys } from "./book";
import { openTable } from "./desk";
import { HostStore } from "./host";
import { sharedAs, sharedOnce } from "./room.svelte";
import { Shared } from "./shared";
import { asIs, type Inn, openInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** Another window of the host's, which had the story open already. */
async function another({ data, book, server, vault }: Inn, plays: () => boolean) {
  const its = new Bookmark(data, book.id, book.now);
  const shared = await Shared.open(server.as("host"), its.now, vault, its.remember);
  const describe = () => ({ name: "Attic", local: true });
  return { book: its, shared, store: new HostStore({ data, book: its, shared, describe, plays, draw: asIs }) };
}

test("another window lets no AI service read on that somebody new has not agreed to", async () => {
  const inn = await openInn();
  const other = { own: crypto.randomUUID() };
  const second = await another(inn, () => false);
  await second.store.show(other);
  await inn.join("Tom");
  const item = await inn.data.get<{ readers: unknown[] }>(inn.own.id);
  if (item?.state !== "open") throw new Error();
  await inn.data.save({ id: inn.own.id, collection: "chat", parent: null, content: { ...item.content, readers: [...item.content.readers, other] } });
  const read = await second.store.get<{ readers: unknown[] }>(inn.own.id);
  expect(read?.state === "open" && read.content.readers).not.toContainEqual(other);
  expect(second.book.now.people).toMatchObject([{ name: "Tom" }]);
});

test("whoever is out of sight in one window stays so when another takes over", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  let isFirst = true;
  Object.assign(inn.store, { plays: () => isFirst });
  const second = await another(inn, () => !isFirst);
  await second.shared.pull();
  const piece = [...inn.own.pieces.values()].find(({ name }) => name.startsWith("Osric"))!;
  const id = inn.own.saved!.cast.find((one) => inn.own.pieces.get(one.piece) === piece)!.piece;
  isFirst = false;
  await inn.store.reveal(id, false);
  await second.store.freshen();
  await second.store.meet();
  await tom.shared.pull();
  const cast = tom.store.cast.map((one) => one.cast.name);
  expect(cast.length).toBeGreaterThan(0);
  expect(second.store.known).not.toContain(id);
  expect(cast).not.toContain(piece.name);
});

test("a window hears of it when another one changes who may read", async () => {
  const inn = await openInn();
  const second = await another(inn, () => false);
  await inn.join("Tom");
  await expect.poll(() => second.book.now.people.length).toBe(1);
});

test.each(["damaged", "newer", "locked"] as const)("no AI service reads a shared story whose keys are %s", async (state) => {
  const inn = await openInn();
  const { data, own, book } = inn;
  const readers = own.saved!.readers;
  const alone = crypto.randomUUID();
  await data.save({ id: alone, collection: "chat", parent: null, content: { ...own.saved!, id: alone } });
  await inn.join("Tom");
  await inn.shared.pull();
  await inn.store.meet();
  const list = data.list.bind(data);
  const get = data.get.bind(data);
  const closed = { id: book.id, collection: "together", parent: null, synced: true, state } as const;
  Object.assign(data, {
    get: async (id: string) => (id === book.id ? closed : get(id)),
    list: async (kind: never, parent: never) => (kind === "together" ? [closed] : list(kind, parent)),
  });

  const describe = () => ({ name: "Attic", local: true });
  const fresh = { own: crypto.randomUUID() };
  const page = new StoryPage(data, own.id, describe);
  await page.open();
  await page.lookAgain();
  page.allow(fresh);
  const things = new Things(data, describe);
  await things.ready();
  await things.allow(own.id, fresh);
  await things.ready();
  for (const service of [...readers, fresh]) {
    expect(page.allows(service)).toBe(false);
    expect(things.mayGoTo(things.get(own.id)!, service)).toBe(false);
  }
  page.close();
  await expect(sharedAs(data, own.id)).rejects.toThrow(NoKeys);
  // One that was never shared goes on.
  expect(await sharedAs(data, alone)).toBeUndefined();
  expect(things.mayGoTo(things.get(alone)!, readers[0]!)).toBe(true);
});

test("what two windows change in the same moment is all kept", async () => {
  const inn = await openInn();
  const second = await another(inn, () => false);
  const labels = ["Tom", "Una", "Vic", "Wim"];
  const add = (label: string) => (now: HostBook) => ({ ...now, links: [...now.links, { id: label, label, link: "", last_day: 0, state: "open" as const }] });
  await Promise.all(labels.map((label, at) => (at % 2 ? second : inn).book.change(add(label))));
  expect((await inn.book.read()).links.map(({ label }) => label).toSorted()).toEqual(labels);
});

test("another window waits for a story that is being opened to others", async () => {
  const { data, server, vault } = await openInn();
  const slow = { ...server.as("host"), start: async (what: StartTogether) => {
      await new Promise((done) => setTimeout(done, 500));
      return server.as("host").start(what);
    } };
  const what = { chat: crypto.randomUUID(), from: null, opened: null, so_far: "", explicit: false, called: "Robin" };
  const opening = openTable(data, slow, vault, what);
  let mark: Bookmark<HostBook> | undefined;
  while (!mark) {
    await new Promise((done) => setTimeout(done));
    mark = await sharedAs(data, what.chat);
  }
  const seen = await sharedOnce(server.as("host"), mark, vault);
  expect(seen.seat.story).toBe((await opening).now.story);
  // One that has been open before and is not there any more has ended.
  server.stories.delete(seen.seat.story);
  await expect(sharedOnce(server.as("host"), mark, vault)).rejects.toMatchObject({ code: "not_found" });
});
