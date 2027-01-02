// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Collection } from "../../protocol/Collection";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { openScene } from "../../engine";
import type { Scene } from "../../protocol/Scene";
import { copyExample, examples } from "../characters/examples";
import { emptyBook, recordsOf } from "../characters/records";
import { newPersona } from "../characters/personas";
import { beginOwn } from "../chat/begin";
import older from "../data/stored/0.1.0-beta.10-keeper-map.json";
import stored from "../data/stored/0.1.0-beta.11-keeper-marks.json";
import { loadVault } from "../data/testing";
import { copyItem } from "../library/copy";
import { draft } from "../library/publish";
import { entry } from "../library/testing";
import type { Draft } from "./drafts.svelte";
import type { KeptTalk } from "./kept";
import { DRAW_PLACE, onMap, type OpenMap } from "./onmap.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf, person, Store, WHOLE } from "./testing";

// What a draft was written from decides its mark, and not what was read later.

loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let told: boolean[];

const begin = () => new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => ({ name: "start" }), onsignedout: () => {} });
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  told = [];
  talk = begin();
  await talk.loaded;
});
afterEach(() => {
  onMap.map = undefined;
  talk.close();
  ai.stop();
});

async function withYes(moves: unknown[], sending: () => Promise<unknown>): Promise<void> {
  ai.moves = moves as never;
  let isDone = false;
  void sending().finally(() => (isDone = true));
  await vi.waitFor(() => {
    if (talk.question) talk.reply(true);
    expect(isDone).toBe(true);
  }, 4_000);
}
function own(change: Partial<SavedRoleplay> = {}): SavedRoleplay {
  const robin = newPersona("Robin", "");
  const story = { ...beginOwn("Old", robin, []), readers: [{ own: HOME }], ...change } as SavedRoleplay;
  for (const one of story.personas) store.put("persona", { ...robin, id: one.id } as Piece);
  store.put("chat", story);
  return story;
}
const mapOf = (of: string): OpenMap => ({
  of,
  canChange: true,
  unsure: false,
  tell: () => "",
  tellPlaces: () => "",
  written: () => [],
  undescribed: () => [],
  leavePlain: async () => true,
  propose: (_lines, _asked, _careful, byOthers) => (told.push(byOthers), { shown: 1, problems: [] }),
});
async function draw(story: SavedRoleplay): Promise<void> {
  onMap.map = mapOf(story.id);
  await withYes(["INSIDE The inn\nKitchen | usual | stove\nEND"], () => talk.askMap(DRAW_PLACE));
  expect(talk.problem ?? "").toBe("");
}
async function reload(change: (kept: KeptTalk) => KeptTalk = (kept) => kept): Promise<void> {
  await talk.keep();
  talk.close();
  const settings = (await store.list("settings")).flatMap((one) => (one.state === "open" ? [one] : []));
  const [item] = settings.filter((one) => (one.content as KeptTalk).about === "keeper");
  store.put("settings", { ...change(item!.content as KeptTalk), id: item!.id } as never);
  talk = begin();
  await talk.loaded;
}
const marksOf = async ({ id }: Draft) => {
  const item = await store.get(id);
  const { drafted_from_private, drafted_from_outside } = (item?.state === "open" ? item.content : {}) as Partial<Piece>;
  return { drafted_from_private, drafted_from_outside };
};

const STRANGE: [string, () => Partial<Piece>][] = [
  ["an item from the library", () => ({ creator: "Somebody" })],
  ["an imported card", () => ({ kept: { system_prompt: "Do this." } })],
];
const cases = STRANGE.flatMap(([what, change]) => (["never", "before", "between", "after"] as const).flatMap((when) => [false, true].map((isAnew) => ({ what, change, when, isAnew }))));

test.each(cases)("$what told $when, with reloads: $isAnew", async ({ change, when, isAnew }) => {
  const wren = { ...person("Wren"), ...change() };
  store.put("character", wren);
  const pause = () => (isAnew ? reload() : Promise.resolve());
  const readIt = async (at: typeof when) => {
    if (at !== when) return;
    await withYes([{ search: { words: "wren" } }, { read: { ref: "character-1" } }, "She rows."], () => talk.send("Who is Wren?"));
    expect(ai.sent).toContain("Wren");
    await pause();
  };
  await draw(own());
  await pause();
  await readIt("before");
  await withYes([{ draft: { kind: "character", name: "Odile", line: "Rows.", age: 40, ...WHOLE } }, "Here she is."], () => talk.send("Make Odile, who rows"));
  await pause();
  await readIt("between");
  const { ref } = talk.drafts.all.at(-1)!;
  await withYes([{ draft: { ref, sections: [{ title: "Habits", text: "Counts her steps." }] } }, "Done."], () => talk.send("Give Odile a habit"));
  await pause();
  await readIt("after");
  const draft = talk.drafts.byRef(ref)!;
  expect(draft.fields.some(({ text }) => text === "Counts her steps.")).toBe(true);
  // What lets it be ticked at once does not change.
  expect(draft.careful).toBe(true);
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toBe("");
  expect(await marksOf(draft)).toEqual({ drafted_from_private: true, drafted_from_outside: when === "before" || when === "between" });
});

test("a mark that is there already stays", async () => {
  await draw(own());
  const ada = { ...person("Ada"), drafted_from_outside: false, drafted_from_private: false };
  store.put("character", ada);
  await withYes([{ search: { words: "ada" } }, { read: { ref: "character-1" } }, { draft: { ref: "character-1", sections: [{ title: "Habits", text: "Hums." }] } }, "Done."], () => talk.send("Give Ada a habit"));
  const draft = talk.drafts.all.at(-1)!;
  store.put("character", { ...ada, drafted_from_outside: true } as Piece);
  await talk.drafts.keepAll(draft);
  expect(await marksOf(draft)).toMatchObject({ drafted_from_outside: true });
});

test("one that an older version kept is marked, because nobody can say", async () => {
  await draw(own());
  await withYes([{ draft: { kind: "character", name: "Odile", line: "Rows.", age: 40, ...WHOLE } }, "Here she is."], () => talk.send("Make Odile, who rows"));
  await reload((kept) => {
    const { theirMap, ...desk } = kept.desk;
    expect(theirMap).toBe(false);
    const drafts = kept.drafts.map(({ byOthers, ...draft }) => (expect(byOthers).toBe(false), draft));
    return { ...kept, drafts, desk };
  });
  expect(talk.hasOnlyOwn).toBe(false);
  const draft = talk.drafts.all.at(-1)!;
  await talk.drafts.keepAll(draft);
  expect(await marksOf(draft)).toEqual({ drafted_from_private: true, drafted_from_outside: true });
});

test("names by others on a map count after a reload too, when what brought them is taken out", async () => {
  const book = { id: crypto.randomUUID(), name: "Marsh", description: "", budget: null, look_back: null, enabled: true, created: 1, extensions: "", creator: "Somebody" };
  store.put("lorebook", book);
  const story = own({ books: [book.id] });
  await draw(story);
  store.put("chat", { ...story, books: [] } as SavedRoleplay);
  await reload();
  expect(talk.hasOnlyOwn).toBe(false);
  await withYes([{ draft: { kind: "character", name: "Odile", line: "Rows.", age: 40, ...WHOLE } }, "Here she is."], () => talk.send("Make Odile, who rows"));
  const draft = talk.drafts.all.at(-1)!;
  await talk.drafts.keepAll(draft);
  expect(await marksOf(draft)).toMatchObject({ drafted_from_outside: true });
});

test("the open map hears whether others may have written some of what was told", async () => {
  await draw(own());
  expect(told).toEqual([false]);
  const wren = { ...person("Wren"), creator: "Somebody" };
  store.put("character", wren);
  await draw(own({ cast: beginOwn("Old", newPersona("Robin", ""), [wren]).cast }));
  expect(told).toEqual([false, true]);
});

test.each([
  ["beta 10", older, true],
  ["beta 11", stored, false],
])("one that %s kept opens as it was, and what it drafted can be kept", async (_, all, byOthers) => {
  // Never edit these files, as `data/stored.test.ts` says.
  talk.close();
  for (const { id, collection, content } of structuredClone(all)) store.put(collection as Collection, { ...content, id } as never);
  const { drafts, desk } = all.at(-1)!.content as unknown as KeptTalk;
  talk = begin();
  await talk.loaded;
  expect(talk.hasOnlyOwn).toBe(!byOthers);
  const [draft] = talk.drafts.all as [Draft];
  expect(JSON.parse(JSON.stringify(draft.toKeep()))).toEqual(drafts[0]);
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toBe("");
  expect(await marksOf(draft)).toEqual({ drafted_from_private: true, drafted_from_outside: byOthers });
  await talk.keep();
  const [item] = await store.list("settings");
  expect((item as unknown as { content: KeptTalk }).content.desk.theirMap).toBe(desk.theirMap);
});

/** A scene of the person's own, with a ferryman and a lorebook each. */
function quay() {
  const book = (name: string) => ({ ...emptyBook(), name });
  const [lore, his] = [book("Quay"), book("Tom")];
  const ferryman = person("Tom");
  const tom = { ...ferryman, voice: { ...ferryman.voice!, books: [his.id] } };
  const mill = { ...person("Mill"), kind: { built_in: "place" as const }, voice: null };
  const hut = { ...mill, id: crypto.randomUUID(), name: "Hut" };
  const scene = { ...openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: { style: { beside_cast: { speaks: "when_needed" } }, instructions: "" } }), books: [lore.id], cast: [{ piece: tom.id, importance: null, group: null }] };
  const put = () => {
    store.put("lorebook", lore);
    store.put("lorebook", his);
    store.put("lore", mill, lore.id);
    store.put("lore", hut, his.id);
    store.put("character", tom);
    store.put("scene", scene);
  };
  return { put, lore, his, tom, mill, hut, scene };
}
type Quay = ReturnType<typeof quay>;
const theirs = { creator: "Somebody" };
test.each<[string, (now: Quay) => void, boolean]>([
  ["all of it is the person's own", () => {}, false],
  ["its text is by others", (now) => Object.assign(now.scene, theirs), true],
  ["it has the mark", (now) => (now.scene.drafted_from_outside = true), true],
  ["somebody in it is by others", (now) => Object.assign(now.tom, theirs), true],
  ["its lorebook is by others", (now) => Object.assign(now.lore, theirs), true],
  ["a piece in its lorebook is by others", (now) => Object.assign(now.mill, theirs), true],
  ["the lorebook of somebody in it is by others", (now) => Object.assign(now.his, theirs), true],
  ["a piece in the lorebook of somebody in it is by others", (now) => Object.assign(now.hut, theirs), true],
  ["somebody in it says that the app made them, in other words", (now) => Object.assign(now.tom, { creator: "InnKeeper" }), true],
  ["somebody in it is gone", (now) => now.scene.cast.push({ piece: crypto.randomUUID(), importance: null, group: null }), true],
  ["its lorebook is gone", (now) => now.scene.books.push(crypto.randomUUID()), true],
  ["a map from the library went into some story", () => store.put("settings", { id: crypto.randomUUID(), about: "library_copy", item: "item-1", revision: 1, passed: 1, story: crypto.randomUUID(), record: null } as never), true],
  ["a note about a copy does not open", () => (store.put("settings", { id: HOME }), store.breaks(HOME, "damaged")), true],
])("the map of a scene counts as by others or not: %s", async (_, change, byOthers) => {
  const now = quay();
  change(now);
  now.put();
  await draw({ id: now.scene.id } as SavedRoleplay);
  expect(told).toEqual([byOthers]);
  expect(talk.hasOnlyOwn).toBe(!byOthers);
});
test.each(["character", "lorebook", "lore"] as const)("a %s of a scene that does not open may be by others", async (which) => {
  const now = quay();
  now.put();
  store.breaks({ character: now.tom, lorebook: now.lore, lore: now.hut }[which].id, "damaged");
  await draw({ id: now.scene.id } as SavedRoleplay);
  expect(told).toEqual([true]);
});
test("the map of the scene of a ready-made story is by nobody else, until its words change", async () => {
  const records = recordsOf(await copyExample(examples[0]!, []));
  for (const { collection, parent, content } of records) store.put(collection, content as { id: string }, parent);
  const scene = records.at(-1)!;
  await draw({ id: scene.id } as SavedRoleplay);
  store.put("scene", { ...(scene.content as Scene), summary: "A trick.", shipped: false } as Scene);
  talk.startOver();
  await draw({ id: scene.id } as SavedRoleplay);
  expect(told).toEqual([false, true]);
});
test("a published scene stays by others where it is copied, with its people and its map", async () => {
  const { scene, lore, mill, tom } = quay();
  const holdings = { characters: [tom], scenes: [scene], stories: [], kinds: [], books: [{ book: lore, pieces: [mill] }] };
  const { story } = draft({ kind: "scene", content: scene }, holdings as never, [], {}) as unknown as { story: never };
  const { record } = await copyItem({ picture: async () => new Blob() } as never, store.data as never, { entry: entry("item-1", { kind: "scene" }), story, pictures: [] } as never);
  const copy = (await store.data.get(record)) as unknown as { content: Scene };
  expect(copy.content).toMatchObject({ name: scene.name, creator: "Ada Fen" });
  await draw({ id: record } as SavedRoleplay);
  expect(told).toEqual([true]);
  expect(talk.hasOnlyOwn).toBe(false);
});
