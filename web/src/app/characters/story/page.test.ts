// @vitest-environment node
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Section } from "../../../protocol/Section";
import { Data } from "../../data";
import { Device, type Person, TestServer } from "../../data/testing";
import { lockAllTabs } from "../../vault/lock";
import { examples } from "../examples";
import { StoryPage } from "./page.svelte";
import { storyRecords } from "./testing";

let server: TestServer;
beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

async function begin(data: Data): Promise<string> {
  const records = await storyRecords();
  await data.saveAll(records);
  return records.at(-1)!.id;
}

async function openPage(data: Data, id: string) {
  const page = new StoryPage(data, id, () => undefined);
  await page.open();
  expect(page.state).toBe("open");
  return page;
}
const stored = async (data: Data, id: string) => {
  const item = await data.get<{ name: string }>(id);
  return item?.state === "open" ? item.content : undefined;
};

const people: Person[] = [];
async function twoDevices(): Promise<[Data, Data, Person]> {
  const person = await server.signUp();
  people.push(person);
  return [(await Device.open(person)).data, (await Device.open(person)).data, person];
}

test("a story opens with everything in it, and a change is saved and undone", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  expect(page.cast.map(({ piece }) => piece.name)).toEqual(examples[0]!.cast);
  expect(page.lore.length).toBeGreaterThan(3);
  expect(page.personas.map((one) => one.name)).toEqual(["Robin"]);

  const marta = page.cast[0]!.piece.id;
  page.editPiece(marta, `${marta}/name`, { name: "M" }, true);
  page.editPiece(marta, `${marta}/name`, { name: "Ma" }, true);
  expect(page.waiting(marta)).toBe(true);
  expect(page.isAtRisk()).toBe(true);
  await page.flush();
  expect(page.isAtRisk()).toBe(false);
  expect(await stored(data, marta)).toMatchObject({ name: "Ma" });
  expect(page.waiting(marta)).toBe(true);
  await data.sync();
  await vi.waitFor(() => expect(page.waiting()).toBe(false));

  expect(page.changedAt).toBe(`${marta}/name`);
  page.undo();
  await page.flush();
  expect(await stored(data, marta)).toMatchObject({ name: "Marta Quill" });
  expect(page.changedAt).toBeUndefined();
  page.close();
});

test("someone new and new lore can be taken back", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const people = page.cast.length;
  const person = page.addPerson("New person");
  const place = page.addLore("world", { built_in: "place" }, "New place");
  await page.flush();
  expect(await stored(data, person)).toMatchObject({ name: "New person" });
  expect((await data.get(place))?.parent).toBe(page.story!.books[0]);
  page.undo();
  page.undo();
  await page.flush();
  expect(await stored(data, person)).toBeUndefined();
  expect(await stored(data, place)).toBeUndefined();
  expect(page.cast).toHaveLength(people);
  page.close();
});

test("somebody who arrives while a change waits to be saved is not deleted", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const guest = { ...page.cast[0]!.piece, id: crypto.randomUUID(), name: "Guest", picture: null };
  // Another tab brings a guest in. This page is held up before it reads them,
  // and again while it reads the lore.
  const list = data.list.bind(data);
  const get = data.get.bind(data);
  let arrive = () => {};
  let go = () => {};
  const arrives = new Promise<void>((resolve) => (arrive = resolve));
  const lore = new Promise<void>((resolve) => (go = resolve));
  let asked = false;
  const story = (await stored(data, id)) as unknown as SavedRoleplay;
  const member = { ...story.cast[0]!, piece: guest.id };
  const book = { ...(await stored(data, story.books[0]!))!, id: crypto.randomUUID() };
  vi.spyOn(data, "list").mockImplementation(async (...all) => {
    if (all[0] === "lore") await lore;
    return list(...all) as never;
  });
  vi.spyOn(data, "get").mockImplementation(async (one) => {
    if (one === guest.id) {
      asked = true;
      await arrives;
    }
    return get(one) as never;
  });
  await data.saveAll([
    { id: guest.id, collection: "character", content: guest },
    { id: book.id, collection: "lorebook", content: book },
    { id, collection: "chat", content: { ...story, cast: [...story.cast, member], books: [...story.books, book.id] } },
  ]);
  await vi.waitFor(() => expect(asked).toBe(true));
  // Asked for before the guest is on the page, so it knows nothing of them.
  page.edit("front", { summary: "Snow." });
  const saving = page.flush();
  expect(page.piece(guest.id)).toBeUndefined();
  arrive();
  await vi.waitFor(() => expect(page.piece(guest.id)).toBeDefined());
  page.editPiece(guest.id, `${guest.id}/name`, { name: "Guest of honour" }, true);
  go();
  await saving;
  expect(await stored(data, guest.id)).toBeDefined();
  await page.flush();
  expect(await stored(data, guest.id)).toMatchObject({ name: "Guest of honour" });
  page.close();
});

test("what the chat saved meanwhile stays", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const newest = crypto.randomUUID();
  page.edit("front", { name: "Another title" }, true);
  // Another tab, whose change this page has not heard of yet.
  await data.save({ id, collection: "chat", content: { ...(await stored(data, id)), newest } });
  await page.flush();
  expect(await stored(data, id)).toMatchObject({ name: "Another title", newest });
  await vi.waitFor(() => expect(page.story).toMatchObject({ name: "Another title", newest }));
  page.close();
});

test("Undo takes back only what was done here", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const name = page.story!.name;
  const saved = await stored(data, id);
  await data.save({ id, collection: "chat", content: { ...saved, readers: [{ own: crypto.randomUUID() }] } });
  await vi.waitFor(() => expect(page.story!.readers).toHaveLength(1));
  page.edit("front", { name: "Another title" }, true);
  // The chat goes on, and an AI service may no longer read the story.
  const newest = crypto.randomUUID();
  await data.save({
    id,
    collection: "chat",
    content: { ...(await stored(data, id)), readers: [], newest },
  });
  await page.flush();
  expect(await stored(data, id)).toMatchObject({ name: "Another title", newest, readers: [] });
  // Once more, with nothing waiting here.
  const later = crypto.randomUUID();
  await data.save({
    id,
    collection: "chat",
    content: { ...(await stored(data, id)), newest: later },
  });
  await vi.waitFor(() => expect(page.story!.newest).toBe(later));
  expect(page.changedAt).toBe("front");
  page.undo();
  await page.flush();
  expect(await stored(data, id)).toMatchObject({ name, newest: later, readers: [] });
  page.close();
});

test("an AI service may read once allowed, and no longer when another tab forbids it", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const mine = { own: crypto.randomUUID() };
  const admins = { global: mine.own };
  page.edit("front", { name: "Another title" });
  page.allow(mine);
  page.allow(mine);
  expect(page.story!.readers).toEqual([mine]);
  expect(page.allows(admins)).toBe(false);
  // Undo is about the text.
  page.undo();
  expect(page.allows(mine)).toBe(true);
  page.edit("front", { name: "A third title" });
  await page.flush();
  await data.save({ id, collection: "chat", content: { ...(await stored(data, id)), readers: [admins] } });
  await vi.waitFor(() => expect(page.story!.readers).toEqual([admins]));
  page.undo();
  expect(page.story!.readers).toEqual([admins]);
  page.close();
});

test("in a shared story everybody has to agree, and nobody is allowed past them", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const [mine, other] = [{ own: crypto.randomUUID() }, { own: crypto.randomUUID() }];
  await data.save({ id, collection: "chat", content: { ...(await stored(data, id)), readers: [mine] } });
  const shown = { id: "one", name: "Attic", local: false };
  const person = (services: object[]) => ({ player: crypto.randomUUID(), gone: false, agreed: { services, explicit: false } });
  const book = { role: "host", chat: id, described: [{ service: mine, ...shown }], wanted: [], people: [person([shown])] };
  const mark = await data.save({ collection: "together", parent: null, content: book });
  let name = "Attic";
  const page = new StoryPage(data, id, () => ({ name, local: false }));
  await page.open();
  expect([page.isShared, page.allows(mine)]).toEqual([true, true]);

  page.allow(other);
  await vi.waitFor(async () => expect(await stored(data, mark)).toMatchObject({ wanted: [other] }));
  expect(page.allows(other)).toBe(false);
  await page.flush();
  expect(await stored(data, id)).toMatchObject({ readers: [mine] });

  // Under another name it is another service.
  name = "Cellar";
  await page.lookAgain();
  expect(page.allows(mine)).toBe(false);
  name = "Attic";
  await data.save({ id: mark, collection: "together", parent: null, content: { ...book, people: [person([shown]), person([])] } });
  await page.lookAgain();
  expect(page.allows(mine)).toBe(false);
  page.close();
});

test("a section hidden in another tab stays hidden, and Undo does not open it", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const { id: marta, sections } = page.cast[0]!.piece;
  const [first, second] = sections as [Section, Section];
  const typed = sections.map((one) => (one === second ? { ...one, text: "Typed here" } : one));
  page.editPiece(marta, "a", { sections: typed }, true);
  const hidden = { ...first, reader: "nobody", text: "Hidden there" };
  await data.save({
    id: marta,
    collection: "character",
    content: { ...page.piece(marta)!, sections: [hidden, ...sections.slice(1)] },
  });
  await page.flush();
  const now = async () => (await stored(data, marta)) as unknown as Piece;
  expect((await now()).sections.slice(0, 2)).toEqual([hidden, { ...second, text: "Typed here" }]);
  page.undo();
  await page.flush();
  expect((await now()).sections.slice(0, 2)).toEqual([hidden, second]);
  page.close();
});

test("a change from another device shows, and Undo does not take it back", async () => {
  const [one, two] = await twoDevices();
  const id = await begin(one);
  await one.sync();
  await two.sync();
  const [here, there] = [await openPage(one, id), await openPage(two, id)];
  const marta = here.cast[0]!.piece.id;
  here.editPiece(marta, `${marta}/name`, { name: "Marta Q." });
  await here.flush();
  await one.sync();
  await two.sync();
  await vi.waitFor(() => expect(there.piece(marta)?.name).toBe("Marta Q."));
  expect(there.changedAt).toBeUndefined();
  here.close();
  there.close();
});

test("two devices that change the same piece both keep their version", async () => {
  const [one, two] = await twoDevices();
  const id = await begin(one);
  await one.sync();
  await two.sync();
  const [here, there] = [await openPage(one, id), await openPage(two, id)];
  const marta = here.cast[0]!.piece.id;
  here.editPiece(marta, "a", { name: "From here" });
  there.editPiece(marta, "a", { name: "From there" });
  await Promise.all([here.flush(), there.flush()]);
  await one.sync();
  await two.sync();
  await vi.waitFor(() => expect(there.conflicts).toHaveLength(1));
  // As the page for what was changed in two places does it, in another tab.
  await two.pick(marta, "theirs");
  await vi.waitFor(() => expect(there.piece(marta)?.name).toBe("From here"));
  expect(there.conflicts).toEqual([]);
  const names = (await two.list<{ name: string }>("character")).map(
    (item) => item.state === "open" && item.content.name,
  );
  expect(names).toEqual(expect.arrayContaining(["From here", "From there"]));
  here.close();
  there.close();
});

test("what breaks a rule is not saved, and says why", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece.id;
  page.editPiece(marta, "a", { name: "" }, true);
  await page.flush();
  expect(page.refused.get(marta)).toBe("no_name");
  expect(await stored(data, marta)).toMatchObject({ name: "Marta Quill" });
  page.editPiece(marta, "a", { name: "Marta" }, true);
  await page.flush();
  expect(page.refused.size).toBe(0);
  page.close();
});

test("a character of this story's own leaves the other story alone", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const other = crypto.randomUUID();
  await data.save({ id: other, collection: "chat", content: { ...(await stored(data, id)), id: other } });
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece.id;
  expect(page.storiesWith(marta)).toBe(2);
  const playing = { personas: [...page.story!.personas, { id: marta, kind: "character" as const }] };
  page.edit("you", { ...playing, playing: marta });
  const copy = page.ownCopy(marta);
  page.editPiece(copy, "a", { name: "My Marta" });
  await page.flush();
  expect(page.cast[0]!.piece.name).toBe("My Marta");
  expect(page.storiesWith(copy)).toBe(1);
  expect(JSON.stringify(page.story)).not.toContain(marta);
  expect(page.story!.playing).toBe(copy);
  expect(await stored(data, marta)).toMatchObject({ name: "Marta Quill" });
  expect(JSON.stringify(await stored(data, other))).toContain(marta);
  page.close();
});

test("locking takes the story off the page, and leaving saves the last words", async () => {
  const [data, , person] = await twoDevices();
  const id = await begin(data);
  const first = await openPage(data, id);
  first.edit("front", { name: "Typed last" }, true);
  first.close();
  await vi.waitFor(async () => expect(await stored(data, id)).toMatchObject({ name: "Typed last" }));

  const page = await openPage(data, id);
  lockAllTabs([person.vault.id]);
  expect(page.state).toBe("closed");
  expect(page.story).toBeUndefined();
  expect(page.lore).toEqual([]);
});

test("a new device opens a story that it does not have yet", async () => {
  const [one, two] = await twoDevices();
  const id = await begin(one);
  const early = new StoryPage(two, id, () => undefined);
  await early.open();
  expect(early.state).toBe("gone");
  const cut = await Device.open(people.at(-1)!);
  cut.network = () => Promise.reject(new TypeError("offline"));
  const offline = new StoryPage(cut.data, id, () => undefined);
  await offline.open();
  expect(offline.state).toBe("absent");
  offline.close();
  await one.sync();
  await two.sync();
  await vi.waitFor(() => expect(early.state).toBe("open"));
  expect(early.cast).toHaveLength(3);
  expect(early.lore.length).toBeGreaterThan(3);
  early.close();

  // Not synced before, so opening it fetches it.
  const fresh = (await Device.open(people.at(-1)!)).data;
  const page = await openPage(fresh, id);
  expect(page.cast).toHaveLength(3);
  page.close();
});

test("people and lorebooks come from the collection and go again", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const other = await begin(data);
  const page = await openPage(data, id);
  const all = await data.list<Piece>("character");
  const have = page.cast.map(({ piece }) => piece.id);
  const stranger = all.find((one) => !have.includes(one.id))!.id;
  const book = (await openPage(data, other)).story!.books[0]!;
  const [people, lore] = [page.cast.length, page.lore.length];

  expect(await page.bringIn("character", [stranger, have[0]!])).toBe(2);
  expect(page.cast).toHaveLength(people + 1);
  expect(page.storiesWith(stranger)).toBe(2);
  await page.bringIn("lorebook", [book]);
  expect(page.lore).toHaveLength(2 * lore);
  expect(page.books.map(({ own }) => own)).toEqual([true, true]);
  page.takeBookOut(book);
  expect(page.lore).toHaveLength(lore);

  const speaker = page.story!.openings.find(({ stage }) => stage.length)!.stage[0]!;
  page.takeOut(speaker);
  expect(JSON.stringify(page.story)).not.toContain(speaker);
  page.undo();
  expect(page.cast).toHaveLength(people + 1);
  page.takeOut(speaker);
  await page.flush();
  const again = await openPage(data, id);
  expect(again.cast.map(({ piece }) => piece.id)).not.toContain(speaker);
  expect(await stored(data, speaker)).toBeDefined();
});
