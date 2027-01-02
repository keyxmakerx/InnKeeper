// @vitest-environment node
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { OwnPiece } from "../../../protocol/OwnPiece";
import type { Piece } from "../../../protocol/Piece";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Section } from "../../../protocol/Section";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import { openPiece } from "../../../engine";
import { openMessage } from "../../../engine/saved";
import type { Wording } from "../../../engine/types/Wording";
import { Data } from "../../data";
import { Device, type Person, TestServer } from "../../data/testing";
import { withMemories } from "../../memory/accept";
import { lockAllTabs } from "../../vault/lock";
import { examples } from "../examples";
import { removeOriginal } from "../removing";
import { ThingPage } from "../thing.svelte";
import { StoryPage } from "./page.svelte";
import { waitingIn, writtenOf } from "./scribe";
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

const versions = (data: Data, story: string) => data.list("own", story);

/** What the story's own version of a piece says. */
async function own(data: Data, story: string, piece: string): Promise<Piece | undefined> {
  const all = await data.list<OwnPiece>("own", story);
  const found = all.flatMap((one) => (one.state === "open" && one.content.piece === piece ? [one.content] : []));
  return found[0] && "piece" in found[0].now ? found[0].now.piece : undefined;
}

test("a story opens with everything in it, and a change is saved and undone", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  expect(page.cast.map(({ piece }) => piece.name)).toEqual(examples[0]!.cast.map(({ name }) => name));
  expect(page.lore.length).toBeGreaterThan(3);
  expect(page.personas.map((one) => one.name)).toEqual(["Robin"]);

  const marta = page.cast[0]!.piece.id;
  page.editPiece(marta, `${marta}/name`, { name: "M" }, true);
  page.editPiece(marta, `${marta}/name`, { name: "Ma" }, true);
  expect(page.waiting(marta)).toBe(true);
  expect(page.isAtRisk()).toBe(true);
  await page.flush();
  expect(page.isAtRisk()).toBe(false);
  expect(await own(data, id, marta)).toMatchObject({ name: "Ma" });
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
  // Their names are selected when they open, but only that once.
  expect([person, place, person, page.cast[1]!.piece.id].map((one) => page.isUnnamed(one))).toEqual([true, true, false, false]);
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
  expect(await own(data, id, guest.id)).toMatchObject({ name: "Guest of honour" });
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
  const other = await openPage(data, id);
  other.editPiece(marta, "a", { sections: [hidden, ...sections.slice(1)] } as Partial<Piece>);
  await other.flush();
  other.close();
  await page.flush();
  const now = async () => (await own(data, id, marta))!;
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

test("two devices that change the same piece are asked which one stays", async () => {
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
  const version = there.conflicts[0]!.id;
  await two.pick(version, "theirs", undefined, false);
  await vi.waitFor(() => expect(there.piece(marta)?.name).toBe("From here"));
  expect(there.conflicts).toEqual([]);
  expect(await versions(two, id)).toHaveLength(1);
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
  expect(page.refusedFor(marta)).toBe("no_name");
  expect(await stored(data, marta)).toMatchObject({ name: "Marta Quill" });
  page.editPiece(marta, "a", { name: "Marta" }, true);
  await page.flush();
  expect(page.refused.size).toBe(0);
  page.close();
});

test("a change counts only in this story, and Undo leaves nothing behind", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const other = crypto.randomUUID();
  await data.save({ id: other, collection: "chat", content: { ...(await stored(data, id)), id: other } });
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece.id;
  const persona = page.personas[0]!.id;
  const place = page.lore[0]!.id;
  const before = await Promise.all([marta, persona, place].map((one) => stored(data, one)));

  page.editPiece(marta, "name", { name: "M" }, true);
  page.editPiece(marta, "name", { name: "My Marta" }, true);
  page.editPiece(persona, "a", { name: "Me here" }, true);
  page.editPiece(place, "b", { name: "Here" }, true);
  await page.flush();
  expect(page.piece(marta)?.name).toBe("My Marta");
  expect(page.isOwn(marta)).toBe(true);
  expect(await versions(data, id)).toHaveLength(3);
  expect(await Promise.all([marta, persona, place].map((one) => stored(data, one)))).toEqual(before);
  const second = await openPage(data, other);
  expect(second.cast[0]!.piece.name).toBe("Marta Quill");
  second.close();
  // In the collection, a change says where it shows.
  const alone = new ThingPage(data, marta);
  await alone.open();
  expect(alone.storiesWith(marta)).toBe(1);
  alone.close();
  const again = await openPage(data, id);
  expect(again.cast[0]!.piece.name).toBe("My Marta");
  expect(again.piece(persona)?.name).toBe("Me here");
  expect(again.piece(place)?.name).toBe("Here");
  again.close();

  page.undo();
  page.undo();
  page.undo();
  await page.flush();
  expect(page.piece(marta)?.name).toBe("Marta Quill");
  expect(await versions(data, id)).toEqual([]);
  page.close();
});

test("what is changed while an earlier change is being saved is saved too, and nothing waits after that", async () => {
  const [data] = await twoDevices();
  const story = await begin(data);
  const page = await openPage(data, story);
  const { id } = page.cast[0]!.piece;
  const saveAll = data.saveAll.bind(data);
  let later: Promise<void> | undefined;
  data.saveAll = async (drafts) => {
    // The next change is waiting to be saved before this one is through.
    if (!later) {
      page.editPiece(id, "summary", { summary: "Owes the harbour money." });
      later = page.flush();
    }
    return saveAll(drafts);
  };
  page.editPiece(id, "name", { name: "Ada" });
  await page.flush();
  await later;
  expect(page.isAtRisk()).toBe(false);
  expect(await own(data, story, id)).toMatchObject({ name: "Ada", summary: "Owes the harbour money." });
  expect(page.piece(id)).toMatchObject({ name: "Ada", summary: "Owes the harbour money." });
});

test("typing the original's text on the way to another one is one step for Undo", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const first = await openPage(data, id);
  const persona = first.personas[0]!.id;
  first.editPiece(persona, "name", { name: "Robin of the Pass" }, true);
  await first.flush();
  first.close();
  for (const saves of [false, true]) {
    const page = await openPage(data, id);
    page.editPiece(persona, "name", { name: "Robin" }, true);
    if (saves) await page.flush();
    page.editPiece(persona, "name", { name: "Somebody" }, true);
    if (saves) await page.flush();
    page.undo();
    expect(page.piece(persona)!.name).toBe("Robin of the Pass");
    await page.flush();
    expect(page.piece(persona)!.name).toBe("Robin of the Pass");
    expect(await own(data, id, persona)).toMatchObject({ name: "Robin of the Pass" });
    page.close();
  }
});

test("a picture chosen in a story is the story's, and goes again with Undo", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece;
  await page.savePicture(marta.id, new Uint8Array([1, 2, 3]));
  await page.flush();
  const { picture } = page.piece(marta.id)!;
  expect(picture).not.toBe(marta.picture);
  expect(await data.loadPicture(picture!)).toEqual(new Uint8Array([1, 2, 3]));
  expect(((await stored(data, marta.id)) as unknown as Piece).picture).toBe(marta.picture);
  page.editPiece(marta.id, "a", { name: "Marta Q." }, true);
  expect(page.piece(marta.id)!.picture).toBe(picture);
  page.undo();
  page.undo();
  await page.flush();
  expect(page.piece(marta.id)!.picture).toBe(marta.picture);
  expect(await versions(data, id)).toEqual([]);

  // Without a connection, nothing is left of it either.
  vi.spyOn(data, "savePicture").mockRejectedValue(new TypeError("offline"));
  await expect(page.savePicture(marta.id, new Uint8Array([4]))).rejects.toThrow("offline");
  await page.flush();
  expect(page.isOwn(marta.id)).toBe(false);
  expect(await versions(data, id)).toEqual([]);
  page.close();
});

test("the original's text by hand lets the story follow the original again", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece.id;
  page.editPiece(marta, "a", { name: "Marta Q." }, true);
  await page.flush();
  page.editPiece(marta, "a", { name: "Marta Quill" }, true);
  await page.flush();
  expect(await versions(data, id)).toEqual([]);
  expect(page.isOwn(marta)).toBe(false);
  // Typing goes on in the same one, although it was gone.
  page.editPiece(marta, "a", { name: "Marta Quills" }, true);
  await page.flush();
  expect(await versions(data, id)).toHaveLength(1);
  const { content } = (await data.get<Piece>(marta)) as { content: Piece };
  await data.save({ id: marta, collection: "character", content: { ...content, summary: "From the collection" } });
  await page.flush();
  expect(page.piece(marta)).toMatchObject({ name: "Marta Quills" });
  expect(page.piece(marta)?.summary).not.toBe("From the collection");
  page.close();
});

/** What the Scribe would write, from the beginning of the story. */
const byScribe = (piece: Piece, part: Partial<OwnPiece> = {}): OwnPiece => ({
  id: crypto.randomUUID(), piece: piece.id, what: "character", book: null, now: { piece: { ...piece, picture: null, drafted_from_private: true } },
  own_picture: false, from: null, turn: 1, change: crypto.randomUUID(), written: 1, by: "ai",
  state: "holds", did: "updated", because: [], original: null, gone: [], ...part,
});
const write = (data: Data, story: string, ...all: OwnPiece[]) =>
  data.saveAll(all.map((one) => ({ id: one.id, collection: "own" as const, parent: story, content: one })));

test("what an AI changed stays, and the person's change stands on it", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece;
  const version = byScribe({ ...marta, summary: "Later" });
  await write(data, id, version);
  await vi.waitFor(() => expect(page.piece(marta.id)?.summary).toBe("Later"));
  page.editPiece(marta.id, "a", { name: "Marta Q." }, true);
  await page.flush();
  expect(page.piece(marta.id)).toMatchObject({ name: "Marta Q.", summary: "Later" });
  expect(await versions(data, id)).toHaveLength(2);
  expect(await stored(data, version.id)).toEqual(version);
  page.undo();
  await page.flush();
  expect(page.piece(marta.id)).toMatchObject({ name: "Marta Quill", summary: "Later" });
  expect(await versions(data, id)).toHaveLength(1);
  page.close();
});

test("what the Scribe did shows with what stood there before, and can be taken back", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece;
  const version = byScribe({ ...marta, summary: "Later" });
  await write(data, id, version);
  await vi.waitFor(() => expect(page.isOwn(marta.id)).toBe(true));
  const names = () => undefined;
  const shown = () => writtenOf(page, marta.id, names);
  expect(shown()).toMatchObject([{ id: version.change, before: marta.summary, text: "Later", undone: false }]);
  await page.answer(version.change, false);
  await vi.waitFor(() => expect(page.piece(marta.id)?.summary).toBe(marta.summary));
  expect(shown()).toMatchObject([{ text: "Later", undone: true }]);
  await page.answer(version.change, true);
  await vi.waitFor(() => expect(page.piece(marta.id)?.summary).toBe("Later"));
  // Once the person has written over it, taking it back would change nothing.
  page.editPiece(marta.id, "a", { summary: "Mine" }, true);
  await page.flush();
  expect(shown()[0]!.settled).toBeDefined();
  page.close();
});

test("what the Scribe asks changes nothing before the yes", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const [marta, other] = page.cast.map(({ piece }) => piece) as [Piece, Piece];
  const first = byScribe({ ...marta, summary: "Later" }, { state: "waits" });
  const second = byScribe({ ...other, summary: "Elsewhere" }, { state: "waits" });
  await write(data, id, first, second);
  const asked = () => waitingIn(page, () => undefined);
  await vi.waitFor(() => expect(asked()).toHaveLength(2));
  expect(page.piece(marta.id)?.summary).toBe(marta.summary);
  expect(asked().find((one) => one.id === first.change)!.texts.map(({ text }) => text)).toEqual([marta.summary, "Later"]);
  await page.answer(first.change, true);
  await page.answer(second.change, false);
  await vi.waitFor(() => expect(asked()).toEqual([]));
  expect(page.piece(marta.id)?.summary).toBe("Later");
  expect(page.piece(other.id)?.summary).toBe(other.summary);
  page.close();
});

test("a yes to what a memory adds to lore tells everybody, and a gone memory leaves only a no", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const [marta, osric] = page.cast.map(({ piece }) => piece) as [Piece, Piece];
  const lore = page.lore.find(({ sections }) => sections.some(({ text }) => text))!;
  const known = "The inn burned down last night.";
  const [first, ...rest] = lore.sections;
  const added = { ...lore, sections: [{ ...first!, text: `${first!.text}\nSince then: ${known}` }, ...rest] };
  const book = page.books[0]!.book.id;
  const version = byScribe(added, { what: "lore", book, state: "waits" });
  await write(data, id, version);
  const wording: Wording = { title: "The inn", text: known, about: [], pieces: [], keywords: [], known_by: { only: [marta.id] } };
  await withMemories(data, id, (memory) => memory.act({ type: "write", kind: "item", wording }));
  const asked = () => waitingIn(page, (one) => page.piece(one)?.name)[0];
  const text = () => page.piece(lore.id)!.sections[0]!.text;
  await vi.waitFor(() => expect(asked()?.yes).toBe("Take it"));
  expect(asked()!.note).toContain(osric.name);
  expect(asked()!.note).not.toContain(marta.name);
  expect(text()).toBe(first!.text);

  await page.answer(version.change, true);
  await vi.waitFor(() => expect(text()).toContain(known));
  expect(page.learnersOf(version.change)).toEqual([]);

  // Taken back and brought back, it still counts, and what is typed stands on it.
  await page.answer(version.change, false);
  await vi.waitFor(() => expect(text()).toBe(first!.text));
  await page.answer(version.change, true);
  await vi.waitFor(() => expect(text()).toContain(known));
  page.editPiece(lore.id, "a", { summary: "Mine" }, true);
  await page.flush();
  expect(text()).toContain(known);

  // Nothing of it is left on the page once the memory is deleted, and it cannot come back.
  await withMemories(data, id, (memory) => memory.act({ type: "delete", memory: memory.shown()[0]!.id }));
  await vi.waitFor(() => expect(text()).toBe(first!.text));
  expect(page.piece(lore.id)!.summary).toBe("Mine");
  await vi.waitFor(() => expect(writtenOf(page, lore.id, () => undefined)[0]).toMatchObject({ undone: true, settled: expect.anything() }));
  expect(JSON.stringify(writtenOf(page, lore.id, () => undefined))).not.toContain(known);
  await expect(page.answer(version.change, true)).rejects.toThrow();

  const late = byScribe(added, { what: "lore", book, state: "waits", turn: 9 });
  await write(data, id, late);
  await vi.waitFor(() => expect(asked()).toBeDefined());
  expect(asked()!.yes).toBeUndefined();
  expect(JSON.stringify(asked())).not.toContain(known);
  await page.answer(late.change, false);
  await vi.waitFor(() => expect(asked()).toBeUndefined());
  page.close();
});

test("a template says what the story says, and whoever is made here is none", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece;
  await data.save({ id: marta.id, collection: "character", content: { ...marta, for_story: true } });
  await vi.waitFor(() => expect(page.isForStory(marta.id)).toBe(true));
  page.editPiece(marta.id, "a", { summary: "Here" }, true);
  await page.standAs(true, marta.id);
  expect(await stored(data, marta.id)).toMatchObject({ summary: "Here", for_story: false });
  expect(await versions(data, id)).toEqual([]);

  const added = page.addPerson("Wren");
  await page.flush();
  expect(await stored(data, added)).toMatchObject({ name: "Wren", for_story: true });
  page.close();
});

test("the original can get what the story says, and Undo gives both back", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = { ...page.cast[0]!.piece, for_story: true };
  await data.save({ id: marta.id, collection: "character", content: marta });
  await vi.waitFor(() => expect(page.piece(marta.id)).toMatchObject({ for_story: true }));
  await page.savePicture(marta.id, new Uint8Array([1, 2, 3]));
  page.editPiece(marta.id, "a", { summary: "Here", drafted_from_private: true }, true);
  await page.flush();
  const picture = page.piece(marta.id)!.picture!;
  expect(page.changedSince(marta.id)).toBe(false);
  await data.save({ id: marta.id, collection: "character", content: { ...marta, name: "Marta there" } });
  await vi.waitFor(() => expect(page.changedSince(marta.id)).toBe(true));

  await page.alsoOriginal(marta.id);
  const original = (await stored(data, marta.id)) as unknown as Piece;
  expect(original).toMatchObject({ name: "Marta Quill", summary: "Here", drafted_from_private: true, for_story: true });
  expect(await data.loadPicture(original.picture!)).toEqual(new Uint8Array([1, 2, 3]));
  expect(original.picture).not.toBe(picture);
  expect(await versions(data, id)).toEqual([]);
  expect(page.piece(marta.id)).toEqual(original);
  // The server deletes the picture together with the version.
  await data.sync();
  await expect(data.loadPicture(picture)).rejects.toThrow();

  page.undo();
  await page.flush();
  expect(await stored(data, marta.id)).toMatchObject({ name: "Marta there", summary: marta.summary });
  expect(page.piece(marta.id)).toMatchObject({ name: "Marta Quill", summary: "Here", picture });
  expect(await data.loadPicture(picture)).toEqual(new Uint8Array([1, 2, 3]));

  // Typing begins the version anew, and the picture stays away.
  await page.backToOriginal(marta.id);
  await data.sync();
  const saved = vi.spyOn(data, "savePicture");
  page.editPiece(marta.id, "c", { name: "Marta anew" }, true);
  await page.flush();
  expect(page.isOwn(marta.id)).toBe(true);
  expect(saved).not.toHaveBeenCalled();
  page.close();
});

test("back to the original takes all versions of it away, with Undo", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const [marta, other] = page.cast.map(({ piece }) => piece) as [Piece, Piece];
  await write(data, id, byScribe({ ...marta, summary: "Later" }));
  await vi.waitFor(() => expect(page.isOwn(marta.id)).toBe(true));
  page.editPiece(marta.id, "a", { name: "Marta Q." }, true);
  page.editPiece(other.id, "b", { name: "Someone" }, true);
  await page.flush();
  await page.backToOriginal(marta.id);
  expect(page.piece(marta.id)).toEqual(marta);
  expect(page.piece(other.id)?.name).toBe("Someone");
  expect(await versions(data, id)).toHaveLength(1);
  page.undo();
  await page.flush();
  expect(page.piece(marta.id)).toMatchObject({ name: "Marta Q.", summary: "Later" });
  expect(await versions(data, id)).toHaveLength(3);
  const again = await openPage(data, id);
  expect(again.piece(marta.id)).toMatchObject({ name: "Marta Q.", summary: "Later" });
  again.close();
  page.close();
});

/** Something that was said, for the end of the story. */
const said = (after: string | null): SavedMessage =>
  openMessage(JSON.stringify({ id: crypto.randomUUID(), after, from: "narrator", name: "", text: "Snow.", written: 1, revision: 0, present: "unknown", hidden: false, out_of_character: null }));

test("what is hidden here stays hidden when somebody goes back in the story", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const first = said(null);
  const next = said(first.id);
  const save = (one: SavedMessage) => ({ id: one.id, collection: "message" as const, parent: id, content: one });
  const goTo = async (newest: string) =>
    data.save({ id, collection: "chat", content: { ...(await stored(data, id)), newest } });
  await data.saveAll([save(first), save(next)]);
  await goTo(next.id);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece;
  const because = [{ message: next.id, revision: next.revision }];
  await write(data, id, byScribe({ ...marta, summary: "Later" }, { from: next.id, because }));
  await vi.waitFor(() => expect(page.piece(marta.id)?.summary).toBe("Later"));
  const reader = (reader: Section["reader"], on = page) => ({
    sections: on.piece(marta.id)!.sections.map((one, at) => (at === 0 ? { ...one, reader } : one)),
  });
  page.editPiece(marta.id, "a", reader("nobody"));
  await page.flush();
  page.close();

  await goTo(first.id);
  const back = await openPage(data, id);
  expect(back.piece(marta.id)).toMatchObject({ summary: marta.summary });
  expect(back.piece(marta.id)!.sections[0]!.reader).toBe("nobody");
  // Opened up at a message where the hiding does not hold. It says what the original says.
  const { sections: original } = marta;
  back.editPiece(marta.id, "a", { sections: original });
  await back.flush();
  expect(back.piece(marta.id)!.sections[0]!.reader).toBe(original[0]!.reader);
  back.close();
  const again = await openPage(data, id);
  expect(again.piece(marta.id)!.sections[0]!.reader).toBe(original[0]!.reader);
  again.editPiece(marta.id, "a", reader("nobody", again));
  await again.flush();
  again.close();
  await goTo(next.id);
  const open = await openPage(data, id);
  const { sections } = open.piece(marta.id)!;
  open.editPiece(marta.id, "a", {
    sections: sections.map((one, at) => (at === 0 ? { ...one, reader: "everyone" as const } : one)),
  });
  await open.flush();
  expect(open.piece(marta.id)!.sections[0]!.reader).toBe("everyone");
  open.close();
});

test.each([false, true])("what was hidden and then deleted is not shown on another branch, original too: %s", async (also) => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const start = await openPage(data, id);
  const marta = start.cast[0]!.piece;
  start.close();
  const everyone = marta.sections.map((one) => ({ ...one, reader: "everyone" as const }));
  await data.save({ id: marta.id, collection: "character", content: { ...marta, sections: everyone } });
  const first = said(null);
  const [one, two] = [said(first.id), said(first.id)];
  await data.saveAll([first, one, two].map((content) => ({ id: content.id, collection: "message" as const, parent: id, content })));
  const goTo = async (newest: string) =>
    data.save({ id, collection: "chat", content: { ...((await stored(data, id)) as unknown as SavedRoleplay), newest } });
  await write(data, id, byScribe({ ...marta, sections: everyone, summary: "Later" }, { from: one.id }));
  await goTo(two.id);
  let page = await openPage(data, id);
  const [hidden, ...others] = page.piece(marta.id)!.sections;
  page.editPiece(marta.id, "a", { sections: [{ ...hidden!, reader: "nobody" }, ...others] });
  page.editPiece(marta.id, "b", { sections: others });
  await page.flush();
  if (also) await page.alsoOriginal(marta.id);
  expect(page.isOwn(marta.id)).toBe(!also);
  expect(page.piece(marta.id)!.sections).toEqual(others);
  page.close();

  await goTo(one.id);
  page = await openPage(data, id);
  expect(page.piece(marta.id)).toMatchObject({ summary: "Later" });
  const [again, next] = page.piece(marta.id)!.sections;
  expect([again!.id, again!.reader, next!.reader]).toEqual([hidden!.id, "nobody", "everyone"]);
  page.close();
});

test("what went into the original stays hidden on every other branch", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const start = await openPage(data, id);
  const marta = start.cast[0]!.piece;
  const everyone = marta.sections.map((one) => ({ ...one, reader: "everyone" as const, traits: [{ name: "Blunt", text: "Talks to sparrows." }] }));
  start.close();
  await data.save({ id: marta.id, collection: "character", content: { ...marta, sections: everyone } });
  const first = said(null);
  const [one, two] = [said(first.id), said(first.id)];
  await data.saveAll([first, one, two].map((content) => ({ id: content.id, collection: "message" as const, parent: id, content })));
  const goTo = async (newest: string) => {
    const content = { ...((await stored(data, id)) as unknown as SavedRoleplay), newest };
    await data.save({ id, collection: "chat", content });
  };
  const hide = (page: StoryPage, at: number, reader: Section["reader"] = "nobody") =>
    page.editPiece(marta.id, `s${at}`, {
      sections: page.piece(marta.id)!.sections.map((one, index) => (index === at ? { ...one, reader } : one)),
    });
  const readers = (page: StoryPage) => page.piece(marta.id)!.sections.slice(0, 2).map(({ reader }) => reader);

  // On one branch the Scribe changes them, and the person hides the first section.
  await write(data, id, byScribe({ ...marta, sections: everyone, summary: "Later" }, { from: one.id }));
  await goTo(one.id);
  let page = await openPage(data, id);
  hide(page, 0);
  await page.flush();
  page.close();
  // On the other one they hide the second, and the original gets that.
  await goTo(two.id);
  page = await openPage(data, id);
  expect(readers(page)).toEqual(["nobody", "everyone"]);
  hide(page, 1);
  await page.flush();
  await page.alsoOriginal(marta.id);
  expect(page.isOwn(marta.id)).toBe(false);
  expect(readers(page)).toEqual(["nobody", "nobody"]);
  expect(page.unsure).toBe(false);
  // What only says who may read has no words.
  const word = (await versions(data, id)).filter((one) => one.state === "open" && (one.content as OwnPiece).from === one.id);
  expect(word).toHaveLength(1);
  expect(JSON.stringify(word)).not.toMatch(/Blunt|sparrows/);
  page.close();
  await goTo(one.id);
  page = await openPage(data, id);
  expect(page.piece(marta.id)!.summary).toBe("Later");
  expect(readers(page)).toEqual(["nobody", "nobody"]);
  page.close();

  // What is opened up like this is open there, and Undo hides it again.
  await goTo(two.id);
  page = await openPage(data, id);
  hide(page, 1, "everyone");
  await page.flush();
  const before = (await versions(data, id)).length;
  await page.alsoOriginal(marta.id);
  expect(readers(page)).toEqual(["nobody", "everyone"]);
  expect((await versions(data, id)).length).toBe(before - 1);
  page.undo();
  page.undo();
  await page.flush();
  expect(readers(page)).toEqual(["nobody", "nobody"]);
  page.close();
});

test("a deleted persona whose name is changed here keeps its limits", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const start = await openPage(data, id);
  const persona = start.personas[0]!;
  start.close();
  const limits = [{ id: crypto.randomUUID(), text: "No spiders", firmness: "never" as const }];
  await data.save({ id: persona.id, collection: "persona", content: openPiece({ ...persona, limits }) });
  await removeOriginal(data, persona.id);
  const page = await openPage(data, id);
  expect(page.piece(persona.id)!.limits).toEqual(limits);
  page.editPiece(persona.id, "a", { name: "Robin after all" }, true);
  await page.flush();
  page.close();
  const again = await openPage(data, id);
  expect(again.piece(persona.id)).toMatchObject({ name: "Robin after all", limits });
  again.close();
});

test("an unreadable version could be the person's word, so what is hidden stays said", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const list = data.list.bind(data);
  const closed = { id: crypto.randomUUID(), collection: "own", parent: id, state: "damaged", content: undefined };
  vi.spyOn(data, "list").mockImplementation(async (...all) => {
    const items = await list(...all);
    return (all[0] === "own" ? [...items, closed] : items) as never;
  });
  const page = await openPage(data, id);
  expect(page.unsure).toBe(true);
  const marta = page.cast[0]!.piece;
  page.editPiece(marta.id, "a", { summary: "Hidden", sections: marta.sections.map((one) => ({ ...one, reader: "nobody" })) });
  await page.flush();
  await page.alsoOriginal(marta.id);
  const said = (await list<OwnPiece>("own", id)).flatMap((one) => (one.state === "open" ? [one.content] : []));
  expect(said).toHaveLength(1);
  expect(said[0]).toMatchObject({ from: said[0]!.id, now: { piece: { summary: "" } } });
  expect(JSON.stringify(said[0])).not.toContain('"reader":"everyone"');
  expect(page.isOwn(marta.id)).toBe(false);
  page.close();
});

test("somebody made here whom the Scribe changed can still be hidden", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const made = page.addPerson("Somebody new");
  await page.flush();
  expect(page.isNew(made)).toBe(true);
  const section = { ...page.cast[0]!.piece.sections[0]!, id: crypto.randomUUID(), reader: "everyone" as const };
  await write(data, id, byScribe({ ...page.piece(made)!, sections: [section] }));
  await vi.waitFor(() => expect(page.isOwn(made)).toBe(true));
  expect(page.isNew(made)).toBe(false);
  page.editPiece(made, "a", { sections: [{ ...section, reader: "nobody" }] });
  await page.flush();
  expect(page.piece(made)!.sections[0]!.reader).toBe("nobody");
  page.close();
  const again = await openPage(data, id);
  expect(again.piece(made)!.sections[0]!.reader).toBe("nobody");
  again.close();
});

test("whose change rests on a message that is not here yet cannot be changed", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const first = said(null);
  const next = said(first.id);
  await data.save({ id, collection: "chat", content: { ...(await stored(data, id)), newest: next.id } });
  const marta = ((await stored(data, id)) as unknown as SavedRoleplay).cast[0]!.piece;
  const piece = (await stored(data, marta)) as unknown as Piece;
  const because = [{ message: first.id, revision: first.revision }];
  await write(data, id, byScribe({ ...piece, summary: "Later" }, { from: first.id, because }));
  const save = (one: SavedMessage) => ({ id: one.id, collection: "message" as const, parent: id, content: one });
  await data.saveAll([save(next)]);
  const page = await openPage(data, id);
  expect(page.arriving).toBe(true);
  expect(page.unsure).toBe(true);
  expect(page.piece(marta)).toBeUndefined();
  page.editPiece(marta, "a", { name: "Too early" }, true);
  await page.flush();
  expect(await versions(data, id)).toHaveLength(1);
  await data.saveAll([save(first)]);
  await vi.waitFor(() => expect(page.piece(marta)?.summary).toBe("Later"));
  expect(page.unsure).toBe(false);
  page.close();
});

test("no version of a persona holds a secret wish, and an empty one goes again", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const start = await openPage(data, id);
  const persona = start.personas[0]!;
  start.close();
  const wishes = [{ id: crypto.randomUUID(), text: "A letter from the sea", on: true, covered: false, hints: [] }];
  const wished = openPiece({ ...persona, wishes });
  await data.save({ id: persona.id, collection: "persona", content: wished });
  const page = await openPage(data, id);
  const saved: unknown[] = [];
  const saveAll = data.saveAll.bind(data);
  vi.spyOn(data, "saveAll").mockImplementation((all) => {
    saved.push(...structuredClone(all.filter(({ collection }) => collection === "own")));
    return saveAll(all);
  });
  page.editPiece(persona.id, "a", { name: "Robin here" }, true);
  await page.flush();
  await page.savePicture(persona.id, new Uint8Array([1]));
  await page.flush();
  page.undo();
  page.undo();
  await page.flush();
  // The page goes while a first picture is on its way.
  vi.spyOn(data, "savePicture").mockImplementation(() => new Promise(() => {}));
  void page.savePicture(persona.id, new Uint8Array([2]));
  await vi.waitFor(async () => expect(await versions(data, id)).toHaveLength(1));
  page.close();
  expect(saved.length).toBeGreaterThan(2);
  expect(JSON.stringify(saved)).not.toContain("letter from the sea");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
  const again = await openPage(data, id);
  expect(again.isOwn(persona.id)).toBe(false);
  expect(await versions(data, id)).toEqual([]);
  expect(again.piece(persona.id)!.wishes).toHaveLength(1);
  // One with a change stays, also when the original comes to say the same.
  const other = again.cast[0]!.piece;
  again.editPiece(other.id, "a", { name: "Their name here" }, true);
  await again.flush();
  await data.save({ id: other.id, collection: "character", content: { ...other, name: "Their name here" } });
  again.close();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
  const later = await openPage(data, id);
  expect(later.isOwn(other.id)).toBe(true);
  later.close();

  // One that was saved with them, by an older page. Undo saves what it said before.
  const old = byScribe({ ...wished, name: "Robin then" }, { what: "persona", by: "person", did: null });
  await write(data, id, old);
  saved.length = 0;
  const mended = await openPage(data, id);
  mended.editPiece(persona.id, "a", { name: "Robin now" }, true);
  await mended.flush();
  mended.undo();
  await mended.flush();
  expect(mended.piece(persona.id)!.name).toBe("Robin then");
  mended.close();
  expect(saved.length).toBeGreaterThan(0);
  expect(JSON.stringify(saved)).not.toContain("letter from the sea");
});

test("a version that does not open is left alone, and no AI is asked", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  const page = await openPage(data, id);
  const marta = page.cast[0]!.piece;
  page.editPiece(marta.id, "a", { name: "Marta Q." }, true);
  await page.flush();
  page.close();
  const [version] = await versions(data, id);
  const [get, list] = [data.get.bind(data), data.list.bind(data)];
  const closed = { ...version, state: "damaged", content: undefined } as never;
  vi.spyOn(data, "get").mockImplementation(async (one) => (one === version!.id ? closed : get(one)) as never);
  vi.spyOn(data, "list").mockImplementation(async (...all) => (all[0] === "own" ? [closed] : list(...all)) as never);
  const again = await openPage(data, id);
  expect(again.unreadable).toBe(1);
  expect(again.unsure).toBe(true);
  const save = vi.spyOn(data, "saveAll");
  again.editPiece(marta.id, "a", { name: "Over it" }, true);
  await again.flush();
  expect(again.refusedFor(marta.id)).toBe("closed");
  expect(save.mock.calls.flatMap(([all]) => all).map((one) => one.id)).not.toContain(version!.id);
  again.close();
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
  // The example names who made it, and messages do not say what lore they were written from.
  expect(page.story!.drafted_from_outside).toBe(true);
  page.undo();
  expect(page.story!.drafted_from_outside).toBe(false);
  page.takeBookOut(book);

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

test("an AI's text from a story with text by others is marked in the original, and one's own is not", async () => {
  for (const kind of ["persona", "left"] as const) {
    const [data] = await twoDevices();
    const id = await begin(data);
    const saved = (await stored(data, id)) as unknown as SavedRoleplay;
    const personas = kind === "left" ? [...saved.personas, { id: crypto.randomUUID(), kind }] : saved.personas;
    const uses = [...saved.cast.map(({ piece }) => piece), ...saved.personas.map((one) => one.id), ...saved.books, ...(saved.scene ? [saved.scene] : [])];
    const things = [...(await Promise.all(uses.map((one) => data.get(one)))), ...(await Promise.all(saved.books.map((book) => data.list("lore", book)))).flat()];
    // The example names who made it.
    for (const item of things) {
      if (item?.state === "open") await data.save({ id: item.id, collection: item.collection, content: { ...(item.content as object), creator: "" } });
    }
    await data.save({ id, collection: "chat", content: { ...saved, personas } });
    const page = await openPage(data, id);
    const marta = page.cast[0]!.piece;
    page.editPiece(marta.id, "a", { summary: "By an AI", drafted_from_private: true }, true);
    await page.flush();
    await page.alsoOriginal(marta.id);
    expect(await stored(data, marta.id)).toMatchObject({ summary: "By an AI", drafted_from_private: true });
    expect(((await stored(data, marta.id)) as unknown as Piece).drafted_from_outside ?? false).toBe(kind === "left");
    page.close();
  }
});

/** Somebody who begins every story with this in their hands. */
function carrying(piece: Piece, now: string): Partial<Piece> {
  const lines = now ? [{ line: { other: "Carries" }, now, secret: false }] : [];
  return { voice: { ...piece.voice!, ledger: { outfits: [], lines } } };
}
const startsIn = (page: StoryPage) => page.story!.ledger.starts.map(({ whose, now }) => [whose, now]);

async function saySomething(data: Data, page: StoryPage, part: Partial<SavedMessage> = {}) {
  const content = { ...said(page.story!.newest), ...part };
  const story = (await stored(data, page.id)) as unknown as SavedRoleplay;
  await data.saveAll([
    { id: content.id, collection: "message", parent: page.id, content },
    { id: page.id, collection: "chat", content: { ...story, newest: content.id } },
  ]);
  await vi.waitFor(() => expect(page.story!.newest).toBe(content.id));
}

test("somebody new begins as the page says, also when it is written after they came", async () => {
  const [data] = await twoDevices();
  const page = await openPage(data, await begin(data));
  await saySomething(data, page);
  const id = page.addPerson("New person");
  expect(startsIn(page)).toEqual([]);
  for (const now of ["a lamp", "a lamp and a key"]) page.editPiece(id, `${id}/starts`, carrying(page.piece(id)!, now));
  expect(startsIn(page)).toEqual([[id, "a lamp and a key"]]);
  page.undo();
  await page.flush();
  expect(((await stored(data, page.id)) as unknown as SavedRoleplay).ledger.starts).toMatchObject([{ whose: id, now: "a lamp" }]);
  // Somebody changed it in the story, and that stays.
  const { ledger } = page.story!;
  page.edit("ledger", { ledger: { ...ledger, starts: [{ ...ledger.starts[0]!, now: "a sword" }] } });
  page.editPiece(id, `${id}/starts`, carrying(page.piece(id)!, "nothing"));
  expect(startsIn(page)).toEqual([[id, "a sword"]]);
  page.close();
});

test("who is in a story that has begun keeps their page of the Ledger", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  let page = await openPage(data, id);
  const marta = page.cast[0]!.piece.id;
  // Before the first message it is still how they begin.
  page.editPiece(marta, `${marta}/starts`, carrying(page.piece(marta)!, "a lamp"));
  expect(startsIn(page)).toEqual([[marta, "a lamp"]]);
  await page.backToOriginal(marta);
  expect(startsIn(page)).toEqual([]);
  await saySomething(data, page);
  page.editPiece(marta, `${marta}/starts`, carrying(page.piece(marta)!, "a key"));
  expect(startsIn(page)).toEqual([]);
  page.close();
});

test("whoever is brought in begins as their page says, and whoever comes back does not begin again", async () => {
  const [data] = await twoDevices();
  const id = await begin(data);
  let page = await openPage(data, id);
  const [spoke, noted, silent] = page.cast.map(({ piece }) => piece.id) as [string, string, string];
  for (const one of [spoke, noted, silent]) {
    const piece = (await stored(data, one)) as unknown as Piece;
    await data.saveAll([{ id: one, collection: "character", content: { ...piece, ...carrying(piece, "a lamp") } }]);
  }
  const change = { whose: noted, line: { other: "Carries" }, now: "a key", secret: false, by_hand: false };
  const quiet = said(page.story!.newest).ledger;
  await saySomething(data, page, { from: { character: spoke }, ledger: { ...quiet, changes: [change] } });
  page.close();
  // On a page that has read no message yet.
  page = await openPage(data, id);
  for (const one of [spoke, noted, silent]) page.takeOut(one);
  await page.bringIn("character", [spoke, noted, silent]);
  expect(startsIn(page)).toEqual([[silent, "a lamp"]]);
  page.undo();
  expect(startsIn(page)).toEqual([]);
  page.close();
});
