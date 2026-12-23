import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { printOf, printOfText } from "../../engine/own";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import { gather } from "../share/gather";
import { find, storiesIn } from "../library/publish";
import { sceneOf } from "./scene";
import { searchAll } from "../search/look";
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
