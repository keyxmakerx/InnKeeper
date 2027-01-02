import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { MapOffer } from "../../engine/types/MapOffer";
import type { PublicMap } from "../../protocol/PublicMap";
import type { PublicStory } from "../../protocol/PublicStory";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import { initSync } from "../../wasm/inn_wasm";
import { beginOwn } from "../chat/begin";
import { pretendData } from "../chat/testing";
import { newPersona } from "../characters/personas";
import { storyRecords } from "../characters/story/testing";
import { openKind } from "../../engine";
import { offerMaps } from "../../engine/map";
import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { Taken } from "./notes";
import type { Piece } from "../../protocol/Piece";
import { inTurnFor } from "../chat/one-by-one";
import { draft, makersOfMaps, othersIn, type OwnMap, unreadIn } from "./publish";
import { MADE_BY } from "../characters/examples";
import { fullMap } from "./testing";
import { placeMap } from "./into";
import { OwnMaps, pickAgain, stillThere, usualPick, withoutNames } from "./own-map.svelte";

beforeAll(() => {
  initSync({ module: readFileSync(resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm")) });
});

const [inn, den, rumour] = ["loose:inn", "loose:den", "loose:rumour"] as const;
const offer: MapOffer = {
  maps: [
    { map: "outer", inside: null, pictures: [{ id: "drawn" }] },
    { map: "inner", inside: inn, pictures: [] },
    { map: "secret", inside: rumour, pictures: [] },
  ],
  places: [
    { place: inn, source: "own", has_text: true },
    { place: den, source: "spoiler", has_text: true },
    { place: rumour, source: "story", has_text: false },
  ],
  ways: [
    { between: [inn, den], drawn: true },
    { between: [inn, rumour], drawn: true },
    { between: [den, inn], drawn: false },
  ],
  names: [
    { map: "outer", id: "wood", name: "Old pines", on: "ground", belongs: null },
    { map: "inner", id: "inner", name: "Cellars", on: "map", belongs: null },
  ],
} as unknown as MapOffer;

test("before anything is picked, only places of one's own go to the library", () => {
  expect(usualPick(offer, "outer")).toEqual({ map: "outer", inner: [], places: [inn], texts: [], ways: [], names: [], pictures: [] });
});

test("a story of one's own gets everything but what only the story shows", () => {
  expect(usualPick(offer, "outer", true)).toEqual({
    map: "outer",
    inner: ["inner"],
    places: [inn, den],
    texts: [inn, den],
    ways: [[inn, den]],
    names: [["outer", "wood"], ["inner", "inner"]],
    pictures: ["drawn"],
  });
});

test("a text that an AI wrote on goes to another story only once it is picked", () => {
  const pick = usualPick(offer, "outer", true, new Set([inn]));
  expect(pick.places).toEqual([inn, den]);
  expect(pick.texts).toEqual([den]);
});

test("what is gone leaves the pick, and what is new does not join it", () => {
  const pick = { ...usualPick(offer, "outer", true), places: [inn, "loose:burnt" as const] };
  const later = { ...offer, maps: offer.maps.slice(0, 1), ways: [], names: offer.names.slice(1) };
  expect(stillThere(pick, later)).toEqual({ ...pick, inner: [], places: [inn], ways: [], names: [["inner", "inner"]] });
});

/** A marsh with a cellar under its inn. The lamp has a picture. */
const marsh = (): PublicStory => {
  const map = (inside: number | null, name: string, place: number): PublicMap => ({
    name,
    inside,
    distance: "near",
    look: "drawn",
    theme: { from: "desert", name: "", colours: [], forms: [] },
    floors: [{ name: "Ground" }],
    stairs: [],
    spots: [{ place, at: [5, 6], floor: 0 }],
    within: [],
    ways: [],
    shapes: [],
    things: [{ thing: { own: 0 }, form: "", colour: "", at: [3, 4], size: 100, tall: 100, turn: 0, floor: 0, belongs: place }],
    sown: [],
  });
  return {
    body: {
      map: {
        name: "The marsh",
        summary: "",
        picture: null,
        tags: [],
        places: [{ named: "Inn" }, { named: "Cellar" }],
        maps: [map(null, "The marsh", 0), map(0, "The cellar", 1)],
        own: [{ name: "Lamp", made: { picture: 0 } }],
      },
    },
    kinds: [],
    books: [],
  };
};

const fresh = (): SavedRoleplay => beginOwn("The marsh", newPersona("Sam", ""), []);
const none = async () => undefined;

test("a map without its pictures still arrives whole", async () => {
  const { store, data } = pretendData();
  const story = fresh();
  const placed = await placeMap(data, marsh(), "Tolly", { fresh: story }, none);
  expect(placed.story).toBe(story.id);
  expect(placed.missing).toBeGreaterThan(0);
  const maps = [...store.items.values()].filter(({ collection }) => collection === "map");
  expect(maps).toHaveLength(2);
  expect(maps.map(({ parent }) => parent)).toEqual([story.id, story.id]);
  const opened = maps.find(({ id }) => id === placed.map);
  expect(opened).toMatchObject({ state: "open", content: { name: "The marsh" } });
  for (const one of maps) {
    const { floors, own } = (one as { content: StoryMap }).content;
    expect(floors.map(({ picture }) => picture)).toEqual(floors.map(() => null));
    expect(own.some(({ made }) => "picture" in made)).toBe(false);
  }
});

test("nothing of a map is kept if the browser cannot save it", async () => {
  const { store, data } = pretendData();
  store.fails = true;
  await expect(placeMap(data, marsh(), "Tolly", { fresh: fresh() }, none)).rejects.toThrow("the disk is full");
  expect(store.items.size).toBe(0);
});

test("a map does not go into a story that is gone", async () => {
  const { store, data } = pretendData();
  const into = { story: crypto.randomUUID(), stored: () => [], places: () => [], same: [] };
  await expect(placeMap(data, marsh(), "Tolly", into, none)).rejects.toThrow("the story is gone");
  expect(store.items.size).toBe(0);
});

test("between two stories of one's own, the picture under a map goes along", async () => {
  const { store, data } = pretendData();
  const saved: [string, Uint8Array][] = [];
  Object.assign(store, {
    savePicture: async (record: string, bytes: Uint8Array) => {
      saved.push([record, bytes]);
      return crypto.randomUUID();
    },
  });
  const under = [{ map: 1, floor: 0, picture: "scan", shows: true }];
  const beside = { under, suggested: [], drafted: [], byOthers: false };
  const load = async (id: string) => (id === "scan" ? new Uint8Array([7]) : undefined);
  const placed = await placeMap(data, marsh(), "", { fresh: fresh() }, none, beside, load);
  expect(placed.missing).toBe(1);
  const maps = [...store.items.values()].filter(({ collection }) => collection === "map");
  const cellar = maps.find(({ id }) => id !== placed.map)!;
  expect(saved).toEqual([[cellar.id, new Uint8Array([7])]]);
  const { look, floors } = (cellar as unknown as { content: StoryMap }).content;
  expect([look, typeof floors[0]!.picture]).toEqual(["painted", "string"]);
});

/** The inn's story with others in it: one of them spoke of a cove, and the host wrote of a mine. */
async function hosted() {
  const { data, store } = pretendData();
  const records = await storyRecords();
  const { id, content } = records.at(-1)!;
  const story = content as SavedRoleplay;
  const message = (after: string | null, from: string, place: string) => ({
    id: crypto.randomUUID(),
    after,
    written: 1,
    from: { persona: from },
    name: "Tom",
    text: "Off we go.",
    revision: 0,
    hidden: false,
    present: { known: [story.playing] },
    stamp: { stamp: { time: "Day 1", place }, by_hand: false },
    out_of_character: null,
  });
  const tom = crypto.randomUUID();
  const first = message(null, tom, "Wreckers' Cove");
  const last = message(first.id, tom, "The Lantern Inn");
  await store.saveAll([
    ...records,
    ...[first, last].map((one) => ({ id: one.id, collection: "message" as const, parent: id, content: one })),
    {
      id,
      collection: "chat",
      content: {
        ...story,
        personas: [...story.personas, { id: tom, kind: "player" }],
        newest: last.id,
        map: { ...story.map, on: true },
      },
    },
  ]);
  const maps = new OwnMaps(data, id);
  await maps.open();
  return { maps, data, store, id };
}

/** As the page for publishing makes it. */
function going(maps: OwnMaps, texts = false) {
  const whole = maps.whole!;
  const offer = offerMaps(whole, maps.first);
  const usual = usualPick(offer, maps.first);
  const pick = texts ? { ...usual, texts: usual.places } : usual;
  const content: OwnMap = { id: maps.first, name: "Pass", summary: "", whole, pick, look: "" };
  const own = { kind: "map" as const, content };
  const all = { characters: [], scenes: [], stories: [], kinds: [], books: [] };
  return { offer, own, unread: unreadIn(own, all, []), made: draft(own, all, [], { name: "Pass" }) };
}

test("a place that another player named goes along only if it is picked", async () => {
  const { maps } = await hosted();
  const { offer, made } = going(maps);
  const cove = offer.places.find(({ name }) => name === "Wreckers' Cove");
  expect(cove?.source).toBe("story");
  const item = JSON.stringify(made.story);
  expect(item).toContain("The Lantern Inn");
  expect(item.toLowerCase()).not.toContain("cove");
  // One that a player went to is the host's own if they wrote it.
  expect(offer.places.find(({ name }) => name === "The Lantern Inn")?.source).toBe("own");
  maps.close();
});

const version = (now: Record<string, unknown>, more: Partial<OwnPiece>): OwnPiece =>
  ({
    id: crypto.randomUUID(),
    what: "lore",
    now: { piece: now },
    own_picture: false,
    from: null,
    turn: 0,
    change: crypto.randomUUID(),
    written: 1,
    by: "ai",
    state: "holds",
    did: "joined",
    because: [],
    original: null,
    gone: [],
    ...more,
  }) as OwnPiece;

test("places go out as they are in this story, and never as the original", async () => {
  const { maps, store, id } = await hosted();
  const find = (name: string) => maps.whole!.pieces.find((one) => one.name === name)!;
  const pass = find("Greywether Pass");
  const book = [...store.items.values()].find(({ id }) => id === pass.id)!.parent;
  const changed = { ...pass, name: "Broken Pass", summary: "Snowed in.", picture: null };
  const own = version(changed, { piece: pass.id, book, by: "person", did: null });
  await store.saveAll([{ id: own.id, collection: "own", parent: id, content: own }]);
  await vi.waitFor(() => expect(find("Broken Pass")).toBeDefined());
  expect(maps.written.size).toBe(0);
  const item = JSON.stringify(going(maps, true).made.story);
  expect(item).toContain("Broken Pass");
  expect(item).toContain("Snowed in.");
  expect(item).not.toContain("Greywether Pass");
  maps.close();
});

test("what an AI wrote out of the story stays, until it is picked and read over", async () => {
  const { maps, store, id } = await hosted();
  const find = (name: string) => maps.whole!.pieces.find((one) => one.name === name)!;
  const pass = find("Greywether Pass");
  const last = [...store.items.values()].find(({ collection }) => collection === "message")!.id;
  const book = [...store.items.values()].find(({ id }) => id === pass.id)!.parent;
  const changed = { ...pass, summary: "Tom hid the coins here.", picture: null, drafted_from_private: true };
  const own = version(changed, { piece: pass.id, book, from: last, because: [{ message: last, revision: 0 }] });
  await store.saveAll([{ id: own.id, collection: "own", parent: id, content: own }]);
  await vi.waitFor(() => expect(find("Greywether Pass").summary).toContain("coins"));
  expect([...maps.written]).toEqual([`piece:${pass.id}`]);
  const usual = going(maps);
  expect(JSON.stringify(usual.made.story)).not.toContain("coins");
  const picked = going(maps, true);
  expect(JSON.stringify(picked.made.story)).toContain("coins");
  expect(picked.unread).toMatchObject([{ story: id, content: { id: pass.id } }]);
  maps.close();
});

test("nothing goes out while nobody knows what was changed in the story", async () => {
  const { maps, store, id } = await hosted();
  expect(maps.whole).toBeDefined();
  const shut = { id: crypto.randomUUID(), collection: "own" as const, parent: id, synced: true, state: "damaged" as const };
  store.items.set(shut.id, shut);
  store.tell([shut]);
  await vi.waitFor(() => expect(maps.whole).toBeUndefined());
  expect(maps.why).toContain("does not open here");
  // A map can still come in.
  expect(maps.isOpen && maps.canChange).toBe(true);
  maps.close();
});

test("a message that comes in while a map is put into a story is not saved over", async () => {
  const { maps, data, store, id } = await hosted();
  const get = store.get;
  let coming: Promise<void> | undefined;
  // As the story does it when somebody else has written, between the reading and the saving.
  const newest = crypto.randomUUID();
  store.get = async (one: string) => {
    const item = await get(one);
    if (one === id && !coming) {
      coming = inTurnFor(data, id, async () => {
        const now = (await get(id)) as { content: SavedRoleplay };
        await store.saveAll([{ id, collection: "chat", content: { ...now.content, newest } }]);
      });
      await new Promise((done) => setTimeout(done, 5));
    }
    return item;
  };
  const into = { story: id, stored: () => maps.stored, places: () => maps.places, same: [] };
  const placed = await placeMap(data, marsh(), "Tolly", into, none);
  await coming;
  const story = ((await get(id)) as { content: SavedRoleplay }).content;
  expect(story.newest).toBe(newest);
  expect(story.map.on).toBe(true);
  expect(store.items.has(placed.map)).toBe(true);
  maps.close();
});

test.each([false, true])("what an AI wrote or named keeps its mark in another story of one's own, and what others may have written has one: %s", async (byOthers) => {
  const { maps, store, data, id } = await hosted();
  const find = (name: string) => maps.whole!.pieces.find((one) => one.name === name)!;
  const pass = store.items.get(find("Greywether Pass").id)! as { content: Piece; parent: string };
  const drafted = { ...pass.content, drafted_from_private: true };
  await store.saveAll([{ id: drafted.id, collection: "lore", parent: pass.parent, content: drafted }]);
  await vi.waitFor(() => expect(find("Greywether Pass").drafted_from_private).toBe(true));
  const whole = maps.whole!;
  const offer = offerMaps(whole, maps.first);
  const all = offer.places.map(({ place }) => place);
  const pick = { ...usualPick(offer, maps.first, true), places: all, texts: all };
  const content: OwnMap = { id: maps.first, name: "Pass", summary: "", whole, pick, look: "" };
  const holdings = { characters: [], scenes: [], stories: [], kinds: [], books: [] };
  const made = draft({ kind: "map", content }, holdings, [], { name: "Pass" });
  maps.close();
  const story = fresh();
  const persona = [...store.items.values()].find(({ collection }) => collection === "persona")!;
  story.playing = persona.id;
  story.personas = story.personas.map((one) => ({ ...one, id: persona.id }));
  expect(story.id).not.toBe(id);
  await placeMap(data, made.story, "", { fresh: story }, none, { ...made.beside!, byOthers });

  const there = new OwnMaps(data, story.id);
  await there.open();
  const copy = there.whole!.pieces.find(({ name }) => name === "Greywether Pass")!;
  expect(copy.id).not.toBe(drafted.id);
  expect(copy.drafted_from_private).toBe(true);
  // By itself it has to say so too, whoever finds it in its lorebook.
  const written = [...store.items.values()].filter((one) => one.id === copy.id || one.id === (store.items.get(copy.id) as { parent?: string }).parent);
  expect(written.map((one) => (one as unknown as { content: Piece }).content.drafted_from_outside)).toEqual([byOthers, byOthers]);
  const { offer: next, own, unread } = going(there);
  const cove = next.places.find(({ name }) => name === "Wreckers' Cove")!;
  expect(cove.source).toBe("story");
  expect(own.content.pick.places).not.toContain(cove.place);
  // With others in the story, all of its lore has to be read over.
  expect(unread.map(({ content }) => content.id)).toContain(copy.id);
  expect(unread).toHaveLength(byOthers ? 2 : 1);
  there.close();
});

test("a map that was taken says whose it was, also without a text", () => {
  const taken = [
    { item: "a", record: "outer" },
    { item: "b", record: "inner" },
    { item: "gone", record: "outer" },
    { item: "c", record: "another" },
  ] as Taken[];
  const entry = (item: string) => (item === "gone" ? undefined : ({ creator: { name: `by ${item}` } } as CatalogueEntry));
  const map = { pick: { map: "outer", inner: ["inner"] } } as unknown as OwnMap;
  expect(makersOfMaps(map, taken, entry)).toEqual(["by a", "by b"]);
});

test.each([["with a space at its end", "The Marsh "], ["long", "m".repeat(150)], ["plain", "The Marsh"]])("a map without a name takes that of its story: %s", async (_what, title) => {
  const { maps, store, data, id } = await hosted();
  const now = store.items.get(id)! as { content: SavedRoleplay };
  await store.saveAll([{ id, collection: "chat", content: { ...now.content, name: title } }]);
  await vi.waitFor(() => expect(maps.maps.find((one) => one.id === maps.first)?.name).toBe(title));
  const whole = maps.whole!;
  const offer = offerMaps(whole, maps.first);
  const name = maps.maps.find((one) => one.id === maps.first)!.name;
  const content: OwnMap = { id: maps.first, name, summary: "", whole, pick: usualPick(offer, maps.first, true), look: "" };
  const made = draft({ kind: "map", content }, { characters: [], scenes: [], stories: [], kinds: [], books: [] }, [], { name });
  maps.close();
  const placed = await placeMap(data, made.story, "", { fresh: fresh() }, none, { ...made.beside!, byOthers: true });
  expect(store.items.has(placed.map)).toBe(true);
  // Others may have named something on it.
  expect(store.items.get(placed.story)).toMatchObject({ content: { drafted_from_outside: true } });
  const own = await placeMap(data, made.story, "", { fresh: fresh() }, none, { ...made.beside!, byOthers: false });
  // A kind of the person's own that comes along still opens.
  const kinds = [{ number: 1, name: "Shrine", accent: "teal" as const, icon: "star" as const, people: false }];
  await placeMap(data, { ...made.story, kinds }, "", { fresh: fresh() }, none, { ...made.beside!, byOthers: true });
  const kind = [...store.items.values()].find(({ collection }) => collection === "kind")!;
  expect(openKind((kind as unknown as { content: object }).content).name).toBe("Shrine");
  expect(store.items.get(own.story)).toMatchObject({ content: { drafted_from_outside: false } });
});

const shapeOf = ({ body }: PublicStory) => {
  if (body === "lorebook" || !("map" in body)) throw new Error("no map");
  return body.map.maps[0]!.shapes[0]!;
};

test("an update keeps the names that the item shows, and brings no other along", () => {
  const last = withoutNames({ ...usualPick(offer, "outer", true) });
  expect(last).not.toHaveProperty("names");
  const before = marsh();
  expect(pickAgain(last, offer, before).names).toEqual([]);
  if (before.body === "lorebook" || !("map" in before.body)) throw new Error("no map");
  const shape = shapeOf(fullMap());
  before.body.map.maps[0]!.shapes.push({ ...shape, name: "Old pines" });
  expect(pickAgain(last, offer, before)).toMatchObject({ names: [["outer", "wood"]], pictures: [], places: [inn, den] });
  expect(pickAgain(last, offer, undefined).names).toEqual([]);
});

test("a name on the ground goes along only if it is picked, and always to a story of one's own", async () => {
  const { maps, store, id } = await hosted();
  const wood = { id: crypto.randomUUID(), ground: "growth", points: [[10, 10], [900, 10], [900, 900]], name: "Tom's hiding place" };
  const map = { id: maps.first, name: "Where Tom hid", shapes: [wood] };
  await store.saveAll([{ id: maps.first, collection: "map", parent: id, content: map }]);
  await vi.waitFor(() => expect(maps.maps.find((one) => one.id === maps.first)?.name).toBe("Where Tom hid"));
  const { offer, own, made } = going(maps);
  expect(offer.names).toMatchObject([{ name: "Tom's hiding place", on: "ground" }]);
  const item = made.story;
  if (item.body === "lorebook" || !("map" in item.body)) throw new Error("no map");
  expect(item.body.map.maps[0]).toMatchObject({ name: "Pass", shapes: [{ ground: "growth", name: "" }] });
  // The name of the map itself is the item's, also where nobody looks.
  expect(JSON.stringify(item)).not.toContain("Tom");

  const all = { characters: [], scenes: [], stories: [], kinds: [], books: [] };
  const content = { ...own.content, pick: usualPick(offer, maps.first, true) };
  expect(JSON.stringify(draft({ kind: "map", content }, all, [], { name: "Pass" }).story)).toContain("Tom's hiding place");
  maps.close();
});

test("nobody has to agree to what comes from InnKeeper itself or from oneself", () => {
  expect(othersIn([MADE_BY, "Ada Fen", "Tolly", "Tolly"], [{ name: "Ada Fen" }])).toEqual(["Tolly"]);
});
