import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { printOf, printOfText, saveOwn } from "../../engine/own";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import { Things } from "../assistant/things";
import { gather } from "../share/gather";
import { find, storiesIn } from "../library/publish";
import { describedAnew, sceneOf } from "./scene";
import { searchAll } from "../search/look";
import { changedHere } from "./sources";
import { Story } from "./story.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const original = (items: Awaited<ReturnType<typeof playInn>>["store"]["items"], id: string) => {
  const item = items.get(id);
  return item?.state === "open" ? (item.content as Piece) : undefined;
};

/** What an AI wrote, which holds from the newest message on. */
function version(story: Story, now: OwnPiece["now"], piece: string, what: OwnPiece["what"]): OwnPiece {
  const { id: message, revision } = story.branch.at(-1)!;
  return {
    id: crypto.randomUUID(),
    piece,
    what,
    book: null,
    now,
    own_picture: false,
    from: message,
    turn: 0,
    change: crypto.randomUUID(),
    written: Date.now(),
    by: "ai",
    state: "holds",
    did: "same_as" in now ? "joined" : "updated",
    because: [{ message, revision }],
    original: null,
    gone: [],
  };
}

test("a change in one story leaves the original and the other stories alone", async () => {
  const { story, store, data, who } = await playInn();
  const { character: id } = who.Marta;
  await story.changeHere(id, (now) => ({ ...now, name: "Marta the Bold" }));
  expect(story.pieces.get(id)?.name).toBe("Marta the Bold");
  expect(original(store.items, id)?.name).toBe("Marta Quill");
  const [own] = story.own;
  expect(own).toMatchObject({ piece: id, by: "person", from: null });
  expect(own!.original).toBe(printOf(original(store.items, id)!));
  // The AI is told what holds here.
  const scene = sceneOf(story.moment(story.saved!.newest)!, who.Marta, 1);
  expect(JSON.stringify(scene)).toContain("Marta the Bold");
  expect(JSON.stringify(scene)).not.toContain("Marta Quill");

  // Another tab sees it, and a second change goes into the same version.
  const other = new Story(data, story.id);
  await other.open();
  expect(other.pieces.get(id)?.name).toBe("Marta the Bold");
  await other.changeHere(id, (now) => ({ ...now, name: "Marta the Old" }));
  await vi.waitFor(() => expect(story.pieces.get(id)?.name).toBe("Marta the Old"));
  expect(story.own).toHaveLength(1);

  await story.undoOwn(own!.change);
  expect(story.pieces.get(id)?.name).toBe("Marta Quill");
});

test("no AI is told of a surprise that is not in the story, only because somebody is tied to it", async () => {
  const { story, store, data, who } = await playInn();
  const { character: id } = who.Marta;
  const marta = original(store.items, id)!;
  const other = async (name: string, spoiler: boolean) => {
    const to = crypto.randomUUID();
    await data.save({ id: to, collection: "lore", parent: crypto.randomUUID(), content: { ...marta, id: to, name, spoiler } });
    return to;
  };
  const closed = await other("Shut Cellar", false);
  const leads = { "Old Mill": await other("Old Mill", false), "Dark Heir": await other("Dark Heir", true), "Shut Cellar": closed, "Gone Friend": crypto.randomUUID() };
  store.items.set(closed, { ...store.items.get(closed)!, state: "damaged" } as never);
  const ties = Object.entries(leads).map(([name, to]) => ({ id: crypto.randomUUID(), to, name, what: "knows", line: "", reader: "everyone" as const }));
  await data.save({ id, collection: "character", parent: null, content: { ...marta, ties } });
  const told = () => JSON.stringify(sceneOf(story.moment(story.saved!.newest)!, who.Marta, 1));
  await vi.waitFor(() => expect(told()).toContain("Old Mill"));
  // Whoever was deleted is only a name by now.
  expect(told()).toContain("Gone Friend");
  expect(told()).not.toMatch(/Dark Heir|Shut Cellar/);
  // From the moment on that it is a surprise no more, it is told.
  const heir = original(store.items, leads["Dark Heir"])!;
  await data.save({ id: heir.id, collection: "lore", parent: store.items.get(heir.id)!.parent, content: { ...heir, spoiler: false } });
  await vi.waitFor(() => expect(told()).toContain("Dark Heir"));
});

test("whom the user has just described anew is told to the AI, for a while", async () => {
  const { story, who } = await playInn();
  const { character: id } = who.Marta;
  const told = () => sceneOf(story.moment(story.saved!.newest)!, who.Marta, 1).changed ?? [];
  expect(told()).toEqual([]);
  await story.changeHere(id, (now) => ({ ...now, summary: "A red panda" }));
  expect(told()).toEqual([id]);
  const { own, holding } = story;
  const later = Array.from({ length: 30 }, (_, at) => ({ ...story.branch[0]!, written: own[0]!.written + at + 1 }));
  expect(describedAnew([...story.branch, ...later], own, holding)).toEqual([]);
  // Nothing old speaks against it.
  expect(describedAnew(later.slice(0, 5), own, holding)).toEqual([]);
});

test("a persona changed in a story keeps its limits and its wishes", async () => {
  const { story, store, data } = await playInn();
  const id = story.saved!.playing;
  const limits = [{ id: crypto.randomUUID(), text: "No spiders", firmness: "never" as const }];
  const hints = [{ id: crypto.randomUUID(), text: "A lantern is lit." }];
  const wish = { id: crypto.randomUUID(), text: "A night walk", on: true, covered: false, hints };
  const change = (more: Partial<Piece>) =>
    data.save({
      id,
      collection: "persona",
      parent: null,
      content: { ...original(store.items, id)!, ...more },
    });
  await story.changeHere(id, (now) => ({ ...now, name: "Captain Sam" }));
  await change({ limits, wishes: [wish] });
  await vi.waitFor(() => expect(story.persona).toMatchObject({ limits, wishes: [wish] }));
  expect(story.persona!.name).toBe("Captain Sam");
  // The original has not changed as far as the story's own version goes.
  expect(printOf(original(store.items, id)!)).toBe(story.own[0]!.original);

  await story.changeHere(id, (now) => ({ ...now, name: "Old Sam" }));
  expect(story.persona).toMatchObject({ name: "Old Sam", limits, wishes: [wish] });
  expect(story.own.map(({ now }) => now)).toMatchObject([{ piece: { limits: [], wishes: [] } }]);
  await change({ limits: [], wishes: [] });
  await vi.waitFor(() => expect(story.persona).toMatchObject({ limits: [], wishes: [] }));
});

test("lore that an AI changed holds from its message on, and goes with it", async () => {
  const { story, playing } = await playInn(["The bridge burns."]);
  playing.draft = "What is that light?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.ended).toBeTruthy());
  const lore = story.books[0]!.pieces[0]!;
  const now = { piece: { ...lore, name: "Burnt bridge", drafted_from_private: true } };
  await story.writeOwn([{ ...version(story, now, lore.id, "lore"), book: story.books[0]!.book.id }]);
  const name = () => story.pieceHere(lore.id)?.name;
  expect(name()).toBe("Burnt bridge");

  const { newest } = story.saved!;
  const before = story.branch.at(-1)!.after;
  // An answer that is written again is about how things were then.
  const names = story.moment(before)!.books.flatMap(({ pieces }) => pieces.map((one) => one.name));
  expect(names).toContain(lore.name);
  expect(names).not.toContain("Burnt bridge");
  await story.rewind(before);
  expect(name()).toBe(lore.name);
  await story.goTo(newest!);
  expect(name()).toBe("Burnt bridge");

  // What it was read from does not say that any more.
  await story.edit(newest!, "The bridge stands.");
  expect(name()).toBe(lore.name);
  await story.delete(story.branch.at(-1)!);
  expect(story.own).toHaveLength(0);
});

test("a person's change stands above an AI's, which stays in the list", async () => {
  const { story, who } = await playInn();
  const { character: id } = who.Marta;
  const piece = { ...story.pieces.get(id)!, picture: null, drafted_from_private: true };
  const now = { piece: { ...piece, name: "Marta the Bold" } };
  await story.writeOwn([version(story, now, id, "character")]);
  await story.changeHere(id, (one) => ({ ...one, name: "Marta the Old" }));
  expect(story.own).toHaveLength(2);
  const mine = story.own.find(({ by }) => by === "person")!;
  await story.undoOwn(mine.change);
  expect(story.own).toHaveLength(1);
  expect(story.pieces.get(id)?.name).toBe("Marta the Bold");
});

test("two who turn out to be the same are one from then on", async () => {
  const { story, who } = await playInn();
  const [marta, pim] = [who.Marta.character, who.Pim.character];
  const there = story.present;
  await story.writeOwn([version(story, { same_as: marta }, pim, "character")]);
  expect(story.nameOf(who.Pim)).toBe("Marta Quill");
  expect(story.stage).not.toContain(pim);
  expect(story.roleplay!.cast.map(({ piece }) => piece)).not.toContain(pim);
  // What is saved goes on naming both, so that it can be taken back.
  expect(story.saved!.cast.map(({ piece }) => piece)).toContain(pim);
  const moment = story.moment(story.saved!.newest)!;
  expect(JSON.stringify(moment.branch)).not.toContain(pim);
  expect(JSON.stringify(sceneOf(moment, who.Marta, 1))).not.toContain(pim);
  const { change } = story.own[0]!;
  await story.undoOwn(change);
  expect(story.present).toEqual(there);
  // It stays in the list, and can be brought back.
  expect(story.own).toMatchObject([{ change, state: "undone" }]);
  await story.acceptOwn(change);
  expect(story.nameOf(who.Pim)).toBe("Marta Quill");
});

test("no version is ever saved with a secret wish", async () => {
  const { story, who } = await playInn();
  const hints = [{ id: crypto.randomUUID(), text: "The lamps are low." }];
  const wish = { id: crypto.randomUUID(), text: "A night walk", on: true, covered: false, hints };
  const piece = { ...story.pieces.get(who.Marta.character)!, picture: null, wishes: [wish] };
  const own = version(story, { piece }, piece.id, "character");
  expect(saveOwn({ ...own, by: "person", did: null, because: [] }).now).toMatchObject({ piece: { wishes: [] } });
});

/** Puts a version of the story there as one that does not open on this device. */
function shut({ story, store }: Awaited<ReturnType<typeof playInn>>, last?: Partial<OwnPiece>) {
  const item = store.items.get(story.own[0]!.id)!;
  if (item.state !== "open") throw new Error("not open");
  const { content, ...rest } = item;
  const known = last && { last: { ...(content as OwnPiece), ...last } };
  store.items.set(item.id, { ...rest, state: "damaged", ...known });
}

test.each([
  ["that held", {}],
  ["that waited for a yes, which may have come since", { state: "waits" as const }],
])("a version %s and does not open keeps the original from every AI", async (_, last) => {
  const inn = await playInn();
  const { character: id } = inn.who.Marta;
  await inn.story.changeHere(id, (now) => ({ ...now, name: "Marta the Bold" }));
  shut(inn, last);
  const again = new Story(inn.data, inn.story.id);
  await again.open();
  expect(again.damaged).toEqual(["Marta the Bold"]);
  expect(again.unsure).toBe(false);
  expect(again.pieces.has(id)).toBe(false);
});

test("it says so if a version of one's own persona, with their limits, cannot be read", async () => {
  const inn = await playInn();
  const id = inn.story.saved!.playing;
  await inn.story.changeHere(id, (now) => ({ ...now, name: "Captain Sam" }));
  shut(inn, {});
  const again = new Story(inn.data, inn.story.id);
  await again.open();
  expect(again.damaged).toEqual(["Captain Sam"]);
  expect(again.limitsUnknown).toBe(true);
});

test("no AI is asked while nobody knows what a version changes, until the person says so", async () => {
  const inn = await playInn(["Come in.\n[Next: Sam]"]);
  const { story, playing, store, data, who } = inn;
  await story.changeHere(who.Marta.character, (now) => ({ ...now, name: "Marta the Bold" }));
  const { id } = story.own[0]!;
  const item = store.items.get(id)!;
  shut(inn);
  store.tell([item]);
  await vi.waitFor(() => expect(story.unsure).toBe(true));
  playing.draft = "Good evening.";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.failure?.problem).toBe("unsure"));
  await playing.ledger.read();
  await playing.memory.remember();
  expect([...inn.asked, ...inn.read, ...inn.remembering, ...inn.questions]).toEqual([]);
  await expect(gather(data, "story", story.id)).rejects.toThrow();
  expect(await storiesIn(data)).toEqual([]);

  story.goOnWithout();
  playing.retry();
  await vi.waitFor(() => expect(inn.asked.length).toBeGreaterThan(0));
});

/** An AI changed Marta at the newest message, and then the person hid her sections. */
async function hidden(answers: string[] = []) {
  const inn = await playInn(["Come in.", ...answers]);
  const { story, playing, who } = inn;
  playing.draft = "Good evening.";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.ended).toBeTruthy());
  const { character: id } = who.Marta;
  const marta = story.pieces.get(id)!;
  const now = { piece: { ...marta, picture: null, name: "Marta the Bold", drafted_from_private: true } };
  await story.writeOwn([version(story, now, id, "character")]);
  const hide = (piece: Piece): Piece => ({
    ...piece,
    sections: piece.sections.map((one) => ({ ...one, reader: "nobody", traits: [{ name: "Blunt", text: "Talks to sparrows." }] })),
  });
  await story.changeHere(id, hide);
  const readers = () => new Set(story.pieces.get(id)!.sections.map(({ reader }) => reader));
  expect(readers()).toEqual(new Set(["nobody"]));
  return { ...inn, id, marta, readers };
}

test("what the person hid stays hidden when they go back, and when the message is deleted", async () => {
  const { story, playing, store, data, id, marta, readers } = await hidden();
  // As if she were somebody whom the user plays, who has wishes.
  const hints = [{ id: crypto.randomUUID(), text: "The lamps are low." }];
  const wishes = [{ id: crypto.randomUUID(), text: "A night walk", on: true, covered: false, hints }];
  const limits = [{ id: crypto.randomUUID(), text: "No spiders", firmness: "never" as const }];
  const item = store.items.get(id)!;
  if (item.state !== "open") throw new Error("not open");
  await store.saveAll([{ ...item, content: { ...(item.content as Piece), limits, wishes } }]);
  await vi.waitFor(() => expect(story.pieces.get(id)).toMatchObject({ limits, wishes }));
  const { newest } = story.saved!;
  const last = story.branch.at(-1)!;
  await story.rewind(last.after);
  expect(story.pieces.get(id)!.name).toBe(marta.name);
  expect(readers()).toEqual(new Set(["nobody"]));
  await story.goTo(newest!);
  expect(await story.delete(last)).toBe(true);
  expect(readers()).toEqual(new Set(["nobody"]));

  // The other way that the story went is deleted for good, and the message with it.
  await story.rewind(story.branch.at(-2)!.after);
  playing.draft = "Is there soup?";
  await playing.send(undefined);
  const soup = () => story.branch.find(({ text }) => text === "Is there soup?");
  await vi.waitFor(() => expect(soup()).toBeDefined());
  playing.stop();
  expect(await story.delete(soup()!)).toBe(true);
  expect(store.items.has(last.id)).toBe(false);
  expect(story.whole).toBe(true);
  expect(readers()).toEqual(new Set(["nobody"]));
  // The limit is left, without a word of the version.
  const left = [...store.items.values()].filter(({ collection }) => collection === "own");
  expect(left).toHaveLength(1);
  expect(JSON.stringify(left)).not.toMatch(/the Bold|night walk|lamps are low|spiders|Blunt|sparrows/);
  expect(story.pieces.get(id)).toMatchObject({ limits, wishes });
  expect(JSON.stringify(left)).not.toContain(marta.sections.find(({ text }) => text)!.text);
  expect(story.unsure).toBe(false);
  // The same for whatever leaves the story.
  const { cast } = await gather(data, "story", story.id);
  const given = cast.find(({ piece }) => piece.id === id)!.piece;
  expect(given.sections.every(({ reader }) => reader === "nobody")).toBe(true);
});

test.each([1, 2])("a deletion that broke off after %i removals leaves no version behind", async (count) => {
  const { story, playing, store, readers } = await hidden();
  const last = story.branch.at(-1)!;
  // The story goes another way, so the message goes with the one it followed.
  await story.rewind(story.branch.at(-2)!.after);
  playing.draft = "Is there soup?";
  await playing.send(undefined);
  const find = () => story.branch.find(({ text }) => text === "Is there soup?");
  await vi.waitFor(() => expect(find()).toBeDefined());
  playing.stop();
  const own = () => JSON.stringify([...store.items.values()].filter(({ collection }) => collection === "own"));
  expect(own()).toContain("the Bold");

  const soup = find()!;
  const { remove } = store;
  let left = count;
  store.remove = async (id) => {
    if (left-- <= 0) throw new Error("offline");
    return remove(id);
  };
  expect(await story.delete(soup)).toBe(false);
  expect(readers()).toEqual(new Set(["nobody"]));
  store.remove = remove;
  expect(await story.delete(soup)).toBe(true);
  expect(store.items.has(last.id)).toBe(false);
  expect(own()).not.toContain("the Bold");
  expect(readers()).toEqual(new Set(["nobody"]));
});

test.each(["is missing", "does not open"])("no AI is asked while a message that a change rests on %s", async (how) => {
  const inn = await hidden(["Sit down."]);
  const { story, playing, store, data } = inn;
  const gone = story.branch.at(-1)!;
  // The newest is another one, so that the gap is in the middle.
  playing.draft = "Is there soup?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(story.branch.length).toBeGreaterThan(3));
  await vi.waitFor(() => expect(playing.ended).toBeTruthy());
  expect(story.unsure).toBe(false);
  const item = store.items.get(gone.id)!;
  if (item.state !== "open") throw new Error("not open");
  const { content, ...rest } = item;
  if (how === "is missing") store.items.delete(gone.id);
  else store.items.set(gone.id, { ...rest, state: "damaged", last: content });
  store.tell([item]);
  await vi.waitFor(() => expect(story.unsure).toBe(true));
  expect(story.arriving).toBe(false);
  const { length } = inn.asked;
  playing.draft = "Hello?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.failure?.problem).toBe("unsure"));
  expect(inn.asked).toHaveLength(length);
  expect(await storiesIn(data)).toEqual([]);
  expect((await changedHere(data, story.saved!))!.unknown).toHaveLength(2);
  expect(await new Things(data, () => undefined).inStory(story.saved!)).toBeUndefined();
  // It clears by itself when the message is there again.
  store.items.set(item.id, item);
  store.tell([item]);
  await vi.waitFor(() => expect(story.unsure).toBe(false));
});

test("no AI is asked while a newer message is missing than the one a change rests on", async () => {
  const { story, playing, store, data } = await hidden(["Sit down."]);
  playing.draft = "Is there soup?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(story.branch.length).toBeGreaterThan(3));
  await vi.waitFor(() => expect(playing.ended).toBeTruthy());
  const soup = story.branch.find(({ text }) => text === "Is there soup?")!;
  const item = store.items.get(soup.id)!;
  expect(story.unsure).toBe(false);
  // The message of the change is still here, but nothing says that it is on this branch.
  store.items.delete(soup.id);
  const again = new Story(data, story.id);
  await again.open();
  expect(again.find(soup.after!)).toBeDefined();
  expect(again.unsure).toBe(true);
  expect((await changedHere(data, again.saved!))!.unknown).toHaveLength(2);
  expect(await storiesIn(data)).toEqual([]);
  expect(await new Things(data, () => undefined).inStory(again.saved!)).toBeUndefined();
  store.items.set(item.id, item);
  store.tell([item]);
  await vi.waitFor(() => expect(again.unsure).toBe(false));
});

test("what was hidden and then deleted stays hidden on another branch", async () => {
  const { story, id, readers } = await hidden();
  const last = story.branch.at(-1)!;
  await story.rewind(last.after);
  await story.changeHere(id, (now) => ({ ...now, sections: [] }));
  expect(story.pieces.get(id)!.sections).toEqual([]);
  // There the version of the AI holds, which still has them.
  await story.goTo(last.id);
  expect(story.pieces.get(id)!.name).toBe("Marta the Bold");
  expect(story.pieces.get(id)!.sections.length).toBeGreaterThan(0);
  expect(readers()).toEqual(new Set(["nobody"]));
});

test("what was hidden and then deleted stays hidden when its message is deleted for good", async () => {
  const { story, playing, store, id, marta, readers } = await hidden();
  await story.changeHere(id, (now) => ({ ...now, sections: [] }));
  const last = story.branch.at(-1)!;
  // The story goes another way, so the message goes with the one it followed.
  await story.rewind(story.branch.at(-2)!.after);
  playing.draft = "Is there soup?";
  await playing.send(undefined);
  const soup = () => story.branch.find(({ text }) => text === "Is there soup?");
  await vi.waitFor(() => expect(soup()).toBeDefined());
  playing.stop();
  expect(await story.delete(soup()!)).toBe(true);
  expect(store.items.has(last.id)).toBe(false);
  expect(story.own).toHaveLength(1);
  expect(story.pieces.get(id)!.sections).toHaveLength(marta.sections.length);
  expect(readers()).toEqual(new Set(["nobody"]));
});

test("while the rest of a story is being fetched there is nothing to decide", async () => {
  const { story, store, data } = await hidden();
  const item = store.items.get(story.branch.at(-1)!.after!)!;
  const newest = store.items.get(story.branch.at(-1)!.id)!;
  let answer = (_: null) => {};
  store.fetchPage = () => new Promise<null>((done) => (answer = done));
  for (const one of [item, newest]) store.items.delete(one.id);
  const fresh = new Story(data, story.id);
  await fresh.open();
  expect([fresh.unsure, fresh.arriving]).toEqual([true, true]);
  // One arrives, and the other never does.
  store.items.set(item.id, item);
  store.tell([item]);
  await vi.waitFor(() => expect(fresh.find(item.id)).toBeDefined());
  expect([fresh.unsure, fresh.arriving]).toEqual([true, true]);
  answer(null);
  await vi.waitFor(() => expect(fresh.arriving).toBe(false));
  expect(fresh.unsure).toBe(true);
  expect(fresh.goOnWithout()).toHaveLength(2);
  expect(fresh.unsure).toBe(false);
});

test("search finds and shows somebody by the name they have in this story", async () => {
  const { story, data, who } = await playInn();
  const { character: id } = who.Marta;
  const found = async (word: string) => {
    const all = [];
    for await (const step of searchAll(data, [word])) if (step.found) all.push(...step.found.people);
    return all;
  };
  expect(await found("quill")).toEqual(["Marta Quill"]);
  await story.changeHere(id, (now) => ({ ...now, name: "Marta the Bold" }));
  expect(await found("bold")).toEqual(["Marta the Bold"]);
  expect(await found("quill")).toEqual([]);
});

test("a reply that is written again hears no name from later, in no part of the request", async () => {
  const inn = await playInn(["She tears her apron.", "She tears it."]);
  const { story, playing, who } = inn;
  playing.draft = "Careful, the nail!";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.ended).toBeTruthy());
  const { character: id } = who.Marta;
  const now = { piece: { ...story.pieces.get(id)!, picture: null, name: "Nobody's Heir", drafted_from_private: true } };
  const last = story.branch.at(-1)!;
  const before = story.moment(last.after)!;
  const line = { whose: id, line: "doing" as const, now: "sewing", secret: false, by_hand: true };
  await story.trySave([], (saved) => ({ ...saved, ledger: { ...saved.ledger, starts: [line] } }) as typeof saved);
  await story.writeOwn([version(story, now, id, "character")]);
  const reader = who.Osric;
  expect(playing.ledger.tell(reader, 900, story.moment(last.id)!).join()).toContain("Nobody's Heir");
  const then = playing.ledger.tell(reader, 900, story.moment(before.branch.at(-1)!.id)!).join();
  expect(then).not.toContain("Nobody's Heir");
  const count = inn.asked.length;
  await playing.rewrite(last);
  await vi.waitFor(() => expect(inn.asked.length).toBeGreaterThan(count));
  expect(inn.asked[count]).not.toContain("Nobody's Heir");
});

test("a short form is kept beside a text and changes nothing on screen", async () => {
  const { story, who } = await playInn();
  const piece = story.pieces.get(who.Marta.character)!;
  const section = piece.sections.find(({ text }) => text)!;
  const short = { section: section.id, text: "Bold.", of: printOfText(section.text), off: false };
  const written = version(story, { short }, piece.id, "character");
  await story.writeOwn([{ ...written, from: null, because: [], did: "shortened" }]);
  expect(story.own).toHaveLength(1);
  expect(story.pieces.get(piece.id)).toEqual(piece);
  expect(story.holding).toEqual([]);
});

test.each([
  ["younger here", 40, 16],
  ["younger in the collection", 16, 40],
])("what leaves the story has its own words and the younger age: %s", async (_, first, here) => {
  const { story, store, data, who } = await playInn();
  const { character: id } = who.Marta;
  const item = store.items.get(id)!;
  if (item.state !== "open") throw new Error("not open");
  await store.saveAll([{ ...item, content: { ...(item.content as Piece), age: first } }]);
  await story.changeHere(id, (now) => ({ ...now, name: "Marta the Bold", age: here }));

  const expected = { name: "Marta the Bold", age: 16 };
  const given = await gather(data, "story", story.id);
  expect(given.cast.find(({ piece }) => piece.id === id)?.piece).toMatchObject(expected);

  const none = { characters: [], scenes: [], kinds: [], books: [] };
  const stories = await storiesIn(data);
  const own = find({ kind: "story", id: story.id }, { ...none, stories });
  if (own?.kind !== "story") throw new Error("not found");
  expect(own.here?.characters.find((one) => one.id === id)).toMatchObject(expected);
});
