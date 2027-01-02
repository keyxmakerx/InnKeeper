import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { newPiece } from "../../engine";
import { firstMap } from "../../engine/map";
import type { MapArea } from "../../engine/types/MapArea";
import type { MapPlace } from "../../protocol/MapPlace";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Brush } from "../../ui/map";
import { initSync } from "../../wasm/inn_wasm";
import { storyRecords } from "../characters/story/testing";
import { pretendData } from "../chat/testing";
import type { Story } from "../chat/story.svelte";
import { describeMap } from "./describe";
import { MapDrafting } from "./drafting.svelte";
import { MapPage } from "./page.svelte";
import { partedRecords } from "./testing";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

/** The map of the inn's story, with a hidden mine of which somebody spoke. */
async function open(said = "Nothing much.", more: { place?: string; who?: string } = {}) {
  const { data, store } = pretendData();
  const records = await storyRecords();
  const book = records.find(({ collection }) => collection === "lorebook")!.id;
  const mine: Piece = {
    ...newPiece({ built_in: "place" }, []),
    name: "Silver Mine",
    summary: "The thief sleeps here.",
    picture: crypto.randomUUID(),
    spoiler: true,
  };
  const { id, content } = records.at(-1)!;
  const story = content as SavedRoleplay;
  const message = {
    id: crypto.randomUUID(),
    after: null,
    written: 1,
    from: "narrator",
    name: "",
    text: said,
    revision: 0,
    hidden: false,
    present: { known: [more.who ?? story.playing] },
    stamp: more.place ? { stamp: { time: "Day 1", place: more.place }, by_hand: false } : null,
    out_of_character: null,
  };
  await store.saveAll([
    ...records,
    { id: mine.id, collection: "lore", parent: book, content: mine },
    { id: message.id, collection: "message", parent: id, content: message },
    { id, collection: "chat", content: { ...story, newest: message.id } },
  ]);
  const page = new MapPage<Story>(data, id);
  await page.open();
  const placeOf = (name: string) =>
    page.ground.spots.find(({ place }) => page.nameOf(place) === name)?.place;
  const placed = () => page.ground.spots.map(({ place }) => page.nameOf(place)).sort();
  return { page, store, data, story: id, mine, placeOf, placed };
}

test("a hidden place shows once somebody spoke of it, and then only its name", async () => {
  const quiet = await open();
  expect(quiet.placed()).toEqual(["Greywether Pass", "The Lantern Inn"]);
  quiet.page.showHidden = true;
  expect(quiet.placed()).toContain("Silver Mine");

  const { page, placeOf, mine } = await open("“Keep away from the Silver Mine,” says Marta.");
  const place = placeOf("Silver Mine")!;
  expect(page.textOf(place)).toBe("");
  expect(page.pictureOf(place)).toBeNull();
  page.showHidden = true;
  expect(page.pictureOf(place)).toBe(mine.picture);
  // The one line about a hidden place is for the narrator alone.
  expect(page.textOf(place)).toBe("");
});

test("a new place gets a name that nothing else has, also nothing hidden", async () => {
  const { page, placeOf, placed } = await open();
  page.begin();
  page.addPlace();
  page.addPlace();
  expect(placed()).toEqual(["Greywether Pass", "New place", "New place 2", "The Lantern Inn"]);
  await page.rename(placeOf("New place")!, "The lantern inn");
  expect(page.problem).toMatch(/has that name already/);
  await page.rename(placeOf("New place")!, "Old  Mill");
  expect(placed()).toContain("Old Mill");
});

test("a place on the map becomes a piece in the story's lorebook, and keeps its spot", async () => {
  const { page, store, placeOf } = await open();
  page.begin();
  page.addPlace();
  const place = placeOf("New place")!;
  page.move({ place }, [1000, 1200]);
  const id = await page.makePiece(place);
  expect(store.items.get(id!)).toMatchObject({ collection: "lore", content: { name: "New place" } });
  await expect.poll(() => placeOf("New place")).toBe(`piece:${id}`);
  expect(page.ground.spots.find((one) => one.place === `piece:${id}`)?.at).toEqual([1000, 1200]);
});

test("a hidden place stays hidden when it becomes a piece", async () => {
  const where = { place: "Crypt", who: crypto.randomUUID() };
  const { page, store, placeOf, placed } = await open("Marta digs.", where);
  page.showHidden = true;
  page.begin();
  page.nameMap("The valley");
  const id = await page.makePiece(placeOf("Crypt")!);
  expect(store.items.get(id!)).toMatchObject({ content: { name: "Crypt", spoiler: true } });
  await expect.poll(() => placeOf("Crypt")).toBe(`piece:${id}`);
  page.showHidden = false;
  expect(placed()).not.toContain("Crypt");
});

test("a place that the story named gets another name only as a piece", async () => {
  const { page, placeOf } = await open("Fog.", { place: "Old Harbour" });
  page.begin();
  await page.rename(placeOf("Old Harbour")!, "New Harbour");
  expect(page.problem).toMatch(/The story calls it that/);
  const id = await page.makePiece(placeOf("Old Harbour")!);
  await expect.poll(() => placeOf("Old Harbour")).toBe(`piece:${id}`);
  await page.rename(`piece:${id!}`, "New Harbour");
  await expect.poll(() => placeOf("New Harbour")).toBe(`piece:${id}`);
  expect(placeOf("Old Harbour")).toBeUndefined();
});

test("a map around this one holds it in one place, and the way back leads through it", async () => {
  const { page, data, story } = await open();
  const inner = page.ground.map;
  page.putAround("Valley of the Lamps");
  expect(page.problem).toBeUndefined();
  expect(page.ground.spots.map(({ place }) => page.nameOf(place))).toEqual(["Valley of the Lamps"]);
  page.visit(inner);
  expect(page.trail).toHaveLength(2);
  page.finish();
  await page.maps.flush();
  expect(await data.list<StoryMap>("map", story)).toHaveLength(2);
});

test("a building is looked into on the ground floor, also once it has a cellar", async () => {
  const { page, placeOf } = await open("Fog.", { place: "Greywether Pass" });
  page.makeMap(placeOf("The Lantern Inn")!);
  const inn = page.ground.map;
  const first = page.floor;
  page.addFloor("below");
  expect(page.floor).not.toBe(first);
  expect(page.ground.floors.map(({ id }) => id).indexOf(first)).toBe(1);
  page.visit(inn);
  expect(page.floor).toBe(first);
});

test("without a map nothing is drawn, and turning it on again brings it back", async () => {
  const { page } = await open();
  await page.turn(false);
  expect(page.maps.settings?.on).toBe(false);
  await page.turn(true);
  expect(page.ground.spots).toHaveLength(2);
});

const wood = (page: MapPage): Brush => ({
  hold: "things",
  mix: page.sowing.mixes[0]!.mix,
  apart: "usual",
  alike: false,
  ground: "growth",
  colour: "land",
  wide: 0.6,
  wipe: false,
});
const trees = (page: MapPage) => page.maps.saved(page.ground.map)?.sown.flatMap(({ laid }) => laid) ?? [];

test("a stroke lays things while it goes on, and one Undo takes all of them away", async () => {
  const { page } = await open();
  page.begin();
  page.beginPainting();
  const [key, brush] = [crypto.randomUUID(), wood(page)];
  page.paint([[300, 3400]], 300, brush, { key, done: false });
  const first = trees(page);
  expect(first.length).toBeGreaterThan(0);
  page.paint([[300, 3400], [3000, 3400]], 300, brush, { key, done: true });
  const all = trees(page);
  expect(all.length).toBeGreaterThan(first.length);
  expect(all.slice(0, first.length)).toEqual(first);
  page.maps.undo();
  expect(trees(page)).toEqual([]);
});

test("what is laid around a hidden place is as hidden", async () => {
  const { page, placeOf } = await open();
  const drawn = () => page.ground.sown.flatMap(({ laid }) => laid);
  page.showHidden = true;
  page.begin();
  page.beginPainting();
  const [mine, inn] = [placeOf("Silver Mine")!, placeOf("The Lantern Inn")!];
  for (const area of [
    { around: { place: mine } },
    { in: { place: mine } },
    { between: [{ place: inn }, { place: mine }] },
  ] satisfies MapArea[]) {
    expect(page.paintThere(area, wood(page))).toBe(true);
    expect(drawn().length).toBeGreaterThan(0);
    page.showHidden = false;
    expect(drawn()).toEqual([]);
    page.showHidden = true;
    page.maps.undo();
  }
  page.join(inn, mine);
  expect(page.paintThere({ along: [inn, mine] }, wood(page))).toBe(true);
  // Ground that belongs to it gives it away as well.
  const lake = { ...wood(page), hold: "ground", ground: "water" } as const;
  page.paintThere({ around: { place: mine } }, lake);
  const shape = page.ground.shapes.at(-1)!;
  expect(shape.belongs).toBe(mine);
  page.paintThere({ around: { shape: shape.id } }, wood(page));
  page.showHidden = false;
  expect(drawn()).toEqual([]);
  expect(page.ground.shapes).toEqual([]);

  // Around a place that is known it belongs to nobody.
  page.paintThere({ around: { place: inn } }, wood(page));
  expect(page.ground.sown.map(({ belongs }) => belongs ?? null)).toEqual([null]);
});

test("a stroke that a second finger ends leaves nothing, also nothing to undo", async () => {
  const { page } = await open();
  page.begin();
  const key = crypto.randomUUID();
  page.paint([[300, 3400]], 300, wood(page), { key, done: false });
  expect(trees(page).length).toBeGreaterThan(0);
  page.maps.drop(key);
  expect(trees(page)).toEqual([]);
  expect(page.maps.canUndo).toBe(false);
});

test("one tree of a wood can be moved, and the others stay", async () => {
  const { page } = await open();
  page.begin();
  page.paintThere("all", wood(page));
  const { id: sown, laid } = page.ground.sown[0]!;
  const count = trees(page).length;
  const [x, y] = laid[0]!;
  page.move({ laid: { sown, at: [x, y] } }, [2000, 3900]);
  expect(trees(page)).toHaveLength(count - 1);
  const [tree] = page.ground.things;
  expect(tree?.at).toEqual([2000, 3900]);
  expect(page.picked).toEqual({ thing: tree?.id });
  page.maps.undo();
  expect(trees(page)).toHaveLength(count);
  expect(page.ground.things).toEqual([]);
});

test("a mix is kept with the story's map, and can be forgotten", async () => {
  const { page } = await open();
  page.begin();
  const { mix } = wood(page);
  page.keepMix("  My   wood ", mix);
  expect(page.sowing.mixes[0]).toMatchObject({ name: "My wood", own: true, mix });
  page.forgetMix(page.sowing.mixes[0]!.id);
  expect(page.sowing.mixes.some(({ own }) => own)).toBe(false);
});

/** The innkeeper says where she is heading, and then the two part. */
async function parted(secret: boolean, after = 1) {
  const { data, store } = pretendData();
  const { records, story, self, other } = await partedRecords(secret, after);
  await store.saveAll(records);
  const page = new MapPage<Story>(data, story);
  await page.open();
  const named = (name: string) =>
    page.ground.spots.find(({ place }) => page.nameOf(place) === name)!.place;
  const who = () => page.crowd.people.find((one) => one.id === other);
  return { page, who, self, other, inn: named("The Lantern Inn"), pass: named("Greywether Pass") };
}

test("somebody walks where they said they would, and arrives", async () => {
  const { page, who, inn, pass, self } = await parted(false);
  expect(page.crowd.people.find(({ id }) => id === self)).toMatchObject({ self: true, place: inn });
  expect(who()).toMatchObject({ said: true, place: inn, heading: { to: pass } });
  const { done, path } = who()!.heading!;
  expect(done).toBeGreaterThan(0);
  expect(done).toBeLessThan(1);
  expect(path!.length).toBeGreaterThan(1);
  // While the map is changed nobody walks along an old way.
  page.begin();
  expect(who()!.heading).not.toHaveProperty("path");

  const later = await parted(false, 12);
  expect(later.who()).toMatchObject({ said: true, place: later.pass });
  expect(later.who()).not.toHaveProperty("heading");
});

test("a secret walk shows only with everyone, and moves nobody otherwise", async () => {
  const { page, who, inn } = await parted(true);
  expect(who()).toMatchObject({ seen: "Day 1", place: inn });
  expect(who()).not.toHaveProperty("heading");
  await page.showEveryone(true);
  expect(who()).toMatchObject({ revealed: true, heading: {} });
  await page.showEveryone(false);
  expect(who()).not.toHaveProperty("heading");
});

test("a map that was changed keeps the look that was guessed", async () => {
  const { page } = await open();
  const { guessed } = page;
  expect(guessed).toBeTruthy();
  const from = () => page.maps.saved(page.ground.map)?.theme.from ?? "";
  page.take([{ take_off: { item: { place: "loose:nowhere" } } }]);
  expect(from()).toBe("");
  page.addPlace();
  expect(from()).toBe(guessed);
  page.undo();
  expect(from()).toBe("");
});

test("somebody with a usual place goes there after a while, and Undo takes it back", async () => {
  const { page, who, inn, pass, other } = await parted(false, 40);
  expect(who()).toMatchObject({ place: pass });
  expect(page.haunts).toEqual([pass, inn]);
  page.setHome(other, inn);
  expect(page.homes.get(other)).toBe(inn);
  expect(who()).toMatchObject({ place: inn });
  page.undo();
  expect(page.homes.size).toBe(0);
  expect(who()).toMatchObject({ place: pass });
  page.setHome(other, inn);
  await page.maps.flush();
  await expect.poll(() => page.story.saved?.map.homes).toEqual([{ who: other, place: inn }]);
});

test("something of one's own is kept, put down and changed, and goes with one Undo each", async () => {
  const { page } = await open();
  page.begin();
  const form = { form: "house", colours: [{ part: "roof", word: "#4a6fa5" }], size: 100, tall: 100 };
  const own = { id: crypto.randomUUID(), name: "Blue house", made: { form } };
  expect(page.keepOwn(own, "new")).toBe(true);
  const [thing] = page.ground.things;
  expect(thing?.thing).toEqual({ own: own.id });
  expect(page.picked).toEqual({ thing: thing?.id });
  expect(page.sowing.things[0]).toMatchObject({ label: "Blue house" });
  page.undo();
  expect([page.made, page.ground.things]).toEqual([[], []]);

  // One that stood there already keeps its spot and its size, and loses the colour that it had.
  page.addThing("rock", "");
  const [rock] = page.ground.things;
  page.look({ thing: rock!.id }, { size: 150, colour: "#aa3344" });
  page.keepOwn(own, { thing: rock!.id });
  expect(page.ground.things).toMatchObject([{ thing: { own: own.id }, at: rock!.at, size: 150, colour: "" }]);

  // It is replaced, and not kept twice.
  page.keepOwn({ ...own, name: "Red house" });
  expect(page.made).toMatchObject([{ id: own.id, name: "Red house" }]);
  page.forgetOwn(own.id);
  expect(page.made).toEqual([]);
  // It stays as a mark that says nothing, and Undo can bring its look back.
  expect(page.ground.things).toMatchObject([{ thing: { own: own.id }, size: 150 }]);
  expect(page.maps.atlas.own).toEqual([]);
});

test("something from another story is copied here, with a picture of its own", async () => {
  const { page, store, data, story } = await open();
  page.begin();
  const other = structuredClone(store.items.get(story)!);
  const [there, broken] = [crypto.randomUUID(), crypto.randomUUID()];
  const [house, arrow] = [crypto.randomUUID(), crypto.randomUUID()];
  const form = { form: "house", colours: [{ part: "roof", word: "#4a6fa5" }], size: 100, tall: 100 };
  const picture = crypto.randomUUID();
  const own = [
    { id: house, name: "Blue house", made: { form } },
    { id: arrow, name: "Arrow", made: { picture } },
  ];
  const chat = (id: string, name: string) =>
    ({ id, collection: "chat", content: { ...(other.state === "open" && (other.content as SavedRoleplay)), id, name } }) as const;
  await store.saveAll([
    chat(there, "The Long Night"),
    { id: firstMap(there), collection: "map", parent: there, content: { id: firstMap(there), name: "", own } },
    chat(broken, "Another"),
    { id: firstMap(broken), collection: "map", parent: broken, content: { own: 7 } },
  ]);
  const sent: [string, number[]][] = [];
  const kept = crypto.randomUUID();
  Object.assign(data, {
    loadPicture: async (id: string) => {
      if (id !== picture) throw new Error("no such picture");
      return new Uint8Array([7]);
    },
    savePicture: async (record: string, bytes: Uint8Array) => {
      sent.push([record, [...bytes]]);
      return kept;
    },
  });
  await page.lookElsewhere();
  expect(page.elsewhere.map(({ story, own }) => [story, own.name])).toEqual([
    ["The Long Night", "Blue house"],
    ["The Long Night", "Arrow"],
  ]);

  await page.copyFrom(page.elsewhere[1]!, "sign");
  expect(sent).toEqual([[page.maps.first, [7]]]);
  expect(page.made).toMatchObject([{ name: "Arrow", made: { picture: kept } }]);
  const [copy] = page.made;
  expect(copy!.id).not.toBe(arrow);
  expect(page.ground.markers).toMatchObject([{ own: copy!.id }]);
  // It is not offered again as long as it is here.
  expect(page.elsewhere.map(({ own }) => own.name)).toEqual(["Blue house"]);
  page.undo();
  expect([page.made, page.ground.markers]).toEqual([[], []]);
  expect(page.elsewhere).toHaveLength(2);

  await page.copyFrom(page.elsewhere[0]!, "new");
  expect(page.ground.things).toMatchObject([{ thing: { own: page.made[0]!.id } }]);
  expect(page.elsewhere.map(({ own }) => own.name)).toEqual(["Arrow"]);

  // Without a connection it says so, and nothing is half there.
  Object.assign(data, { loadPicture: () => Promise.reject(new Error("offline")) });
  await page.copyFrom(page.elsewhere[0]!, "new");
  expect(page.problem).toContain("could not be copied");
  expect(page.made).toHaveLength(1);

  // Stories that cannot be read just now offer nothing.
  Object.assign(data, { list: () => Promise.reject(new Error("closed")) });
  await page.lookElsewhere();
  expect(page.elsewhere).toEqual([]);
});

test("a picture of one's own can stand for a sign", async () => {
  const { page } = await open();
  page.begin();
  const own = { id: crypto.randomUUID(), name: "Arrow", made: { picture: crypto.randomUUID() } };
  page.keepOwn(own, "sign");
  page.addOwnMarker(own.id);
  expect(page.ground.markers).toMatchObject([{ own: own.id }, { own: own.id }]);
  const [first] = page.ground.markers;
  page.look({ marker: first!.id }, { sign: "star" });
  expect(page.ground.markers[0]).toMatchObject({ sign: "star", own: null });
});

test("there is a limit to how many are kept, and it says so", async () => {
  const { page } = await open();
  page.begin();
  const make = (index: number) => {
    const outline = { points: [[0, 0], [900, 0], [0, 900]] as [number, number][], colour: "", upright: true, thick: 6 };
    return { id: crypto.randomUUID(), name: `Flag ${index}`, made: { outline } };
  };
  for (let index = 0; index < 60; index++) expect(page.keepOwn(make(index))).toBe(true);
  expect(page.keepOwn(make(60), "new")).toBe(false);
  expect(page.problem).toContain("room for 60");
  expect(page.made).toHaveLength(60);
  // Those that are there can still be changed.
  expect(page.keepOwn({ ...page.made[3]!, name: "Banner" })).toBe(true);
});

/** A person's change to one story. */
const version = (now: OwnPiece["now"], piece: string, book: string): OwnPiece => ({
  id: crypto.randomUUID(),
  piece,
  what: "lore",
  book,
  now,
  own_picture: false,
  from: null,
  turn: 0,
  change: crypto.randomUUID(),
  written: 1,
  by: "person",
  state: "holds",
  did: null,
  because: [],
  original: null,
  gone: [],
});

test("a place with another name in this story has only that one on its map", async () => {
  const { page, store, placeOf, placed } = await open("Fog.", { place: "Greywether Pass" });
  const place = placeOf("Greywether Pass")!;
  const id = place.slice("piece:".length);
  await page.story.changeHere(id, (now) => ({ ...now, name: "Broken Pass" }));
  expect(placed()).toEqual(["Broken Pass", "The Lantern Inn"]);
  expect(page.here).toBe(place);
  expect(store.items.get(id)).toMatchObject({ content: { name: "Greywether Pass" } });
  // A name that only waits for a yes is none yet.
  const now = page.story.pieceHere(id)!;
  const book = page.story.books.find(({ pieces }) => pieces.includes(now))!.book.id;
  const ghost = { ...now, name: "Ghost Pass", picture: null, drafted_from_private: true };
  const waits = version({ piece: ghost }, id, book);
  const { id: message, revision } = page.story.branch.at(-1)!;
  const why = { from: message, because: [{ message, revision }] };
  await page.story.writeOwn([{ ...waits, ...why, by: "ai", did: "updated", state: "waits" }]);
  expect(page.story.formerNames()).toEqual([{ id, name: "Greywether Pass" }]);
  await page.story.undoOwn(waits.change);
  expect(page.story.formerNames()).toEqual([{ id, name: "Greywether Pass" }]);
  // A new name from the map is for every story, and for this one.
  await page.rename(place, "High Pass");
  expect(placed()).toEqual(["High Pass", "The Lantern Inn"]);
  expect(store.items.get(id)).toMatchObject({ content: { name: "High Pass" } });
});

test("who walked to one of two places that are the same stands at the other", async () => {
  const { records, story, other } = await partedRecords(false, 30);
  const { data, store } = pretendData();
  const { id: book } = records.find(({ collection }) => collection === "lorebook")!;
  const ridge: Piece = { ...newPiece({ built_in: "place" }, []), name: "Stone Ridge" };
  await store.saveAll([
    ...records,
    { id: ridge.id, collection: "lore", parent: book, content: ridge },
  ]);
  const page = new MapPage<Story>(data, story);
  await page.open();
  const named = (name: string) =>
    page.ground.spots.find(({ place }) => page.nameOf(place) === name)!;
  const pass = named("Greywether Pass").place;
  const isAt = () => page.crowd.people.find(({ id }) => id === other)?.place;
  expect(isAt()).toBe(pass);
  page.begin();
  page.move({ place: pass }, [900, 800]);
  page.takeOff({ place: `piece:${ridge.id}` });
  page.putBack(`piece:${ridge.id}`);
  page.setHome(other, pass);
  page.finish();
  await page.maps.flush();

  const same = version({ same_as: ridge.id }, pass.slice("piece:".length), book);
  await page.story.writeOwn([same]);
  expect(page.ground.spots.map(({ place }) => page.nameOf(place)).sort()).toEqual([
    "Stone Ridge",
    "The Lantern Inn",
  ]);
  expect(isAt()).toBe(`piece:${ridge.id}`);
  expect(page.homes.get(other)).toBe(`piece:${ridge.id}`);
  expect(page.piece(pass)?.name).toBe("Stone Ridge");
  await page.story.undoOwn(same.change);
  expect(isAt()).toBe(pass);
  expect(named("Greywether Pass").at).toEqual([900, 800]);
});

test("the name of a hidden place does not say that it is the same as an open one", async () => {
  const { page, mine, placeOf, placed } = await open("Fog.", { place: "Silver Mine" });
  const pass = placeOf("Greywether Pass")!.slice("piece:".length);
  expect(page.here).toBe(`piece:${mine.id}`);
  const { book } = page.story.books.find(({ pieces }) => pieces.some(({ id }) => id === mine.id))!;
  await page.story.writeOwn([version({ same_as: pass }, mine.id, book.id)]);
  expect(page.story.formerNames()).toEqual([]);
  expect(page.here).toBe("loose:silver mine");
  expect(placed()).toEqual(["Greywether Pass", "Silver Mine", "The Lantern Inn"]);
});

test("what somebody puts in a house stays there for a character who is in it", async () => {
  const things = async (place: string) => {
    const { page, placeOf } = await open("Nothing much.", { place });
    page.makeMap(placeOf("The Lantern Inn")!);
    page.addThing("container", "");
    expect(page.ground.things).toHaveLength(1);
    page.finish();
    return page.ground.things.length;
  };
  expect(await things("The Lantern Inn")).toBe(1);
  expect(await things("Greywether Pass")).toBe(0);
});

test("what shows beyond the persona's knowledge never gets to the assistant", async () => {
  const { records, story, other } = await partedRecords(false, 1);
  const last = records.at(-3)!;
  last.content = {
    ...(last.content as object),
    present: { known: [other] },
    stamp: { stamp: { time: "Day 2", place: "Crypt" }, by_hand: false },
  };
  const { data, store } = pretendData();
  await store.saveAll(records);
  const page = new MapPage<Story>(data, story);
  await page.open();
  const drafting = new MapDrafting(page);
  const told = drafting.tell();
  expect(told).toContain("Greywether Pass");
  await page.showEveryone(true);
  const placed = () => page.ground.spots.map(({ place }) => page.nameOf(place));
  expect(placed()).toContain("Crypt");
  expect(drafting.tell()).toBe(told);
  page.showHidden = true;
  expect(drafting.tell()).toBe(told);
  expect(told).not.toMatch(/crypt/i);
  expect(told).not.toContain(page.story.nameOf({ character: other }));
  expect(JSON.stringify(page.knows)).not.toMatch(/crypt/i);
  expect(page.unknown).toContain("loose:crypt");
});

test("what is told of a map leaves out all that is hidden, also while it shows", async () => {
  const { page, placeOf } = await open();
  const told = () => {
    const { ground, nameOf } = page.toTell()!;
    return describeMap(ground, page.floor, nameOf);
  };
  const before = told();
  expect(before).toContain("The Lantern Inn");
  expect(before).toContain("no writing");
  page.showHidden = true;
  await page.showEveryone(true);
  expect(placeOf("Silver Mine")).toBeDefined();
  // Painted for the mine, so it is as hidden.
  const id = crypto.randomUUID();
  const mine = placeOf("Silver Mine")!;
  const area = { stroke: { points: [[600, 600], [900, 900]] as [number, number][], width: 300 } };
  page.begin();
  expect(
    page.take([
      { paint: { id, paint: { ground: "water", form: "", colour: "", wipe: false }, area, floor: page.floor, belongs: mine } },
    ]),
  ).toBe(true);
  expect(page.ground.shapes).toHaveLength(1);
  expect(told()).toBe(before);
});

test("a house is laid out by itself, and stored once it is changed", async () => {
  const { page, store, placeOf, placed } = await open("Rain.", { place: "The Copper Kettle, taproom" });
  // The page begins with all that is known, and one looks into the house from there.
  expect(placed()).toContain("The Copper Kettle");
  expect(page.nameOf(page.here!)).toBe("The Copper Kettle");
  expect(page.crowd.people.map(({ place }) => place)).toEqual([page.here]);
  page.visit(page.mapIn(page.here!)!.map);
  expect(placed()).toEqual(["Taproom"]);
  expect(page.trail.map(({ name }) => name)).toEqual([page.story.saved!.name, "The Copper Kettle"]);
  expect(page.crowd.people.map(({ place }) => place)).toEqual([placeOf("Taproom")]);
  expect(page.ground).toMatchObject({ laid_out: true, shapes: [{ ground: "room" }] });
  // Nobody usually lives in a room that is only drawn.
  expect(page.haunts.map((place) => page.nameOf(place))).not.toContain("Taproom");

  const [walls] = page.ground.shapes;
  const [house, laid] = [page.ground.inside!, page.ground.map];
  const stored = () => [...store.items.values()].filter(({ collection }) => collection === "map").length;
  page.visit(page.maps.first);
  page.makeMap(house);
  expect(page.maps.changing).toBe(true);
  expect(placed()).toEqual(["Taproom"]);
  expect(stored()).toBe(0);
  page.move({ place: placeOf("Taproom")! }, [1000, 1000]);
  page.finish();
  await expect.poll(stored).toBe(1);
  expect(page.ground).toMatchObject({ laid_out: false, inside: house });
  // The server sees this id, and the one that it was laid out with comes from the name.
  const [id] = [...store.items.values()].filter(({ collection }) => collection === "map").map((one) => one.id);
  expect(id).toBe(page.ground.map);
  expect(id).not.toBe(laid);
  expect(page.ground.shapes[0]!.id).toBe(walls!.id);

  // Undo takes it back to what the app laid out, and the page stays on it.
  page.undo();
  expect(page.ground).toMatchObject({ map: laid, laid_out: true, inside: house });
  await page.maps.flush();
  expect(stored()).toBe(0);
  page.makeMap(house);
  // As while a finger draws: each step takes the place of the one before.
  const room = { place: placeOf("Taproom")! };
  const other = page.ground.map;
  expect(other).toBe(laid);
  for (const x of [1200, 1300]) {
    expect(page.take([{ move: { item: room, to: { exactly: [x, 1000] } } }], "one stroke")).toBe(true);
  }
  expect(page.ground.spots[0]!.at).toEqual([1300, 1000]);
  expect(page.ground).toMatchObject({ laid_out: false, inside: house });
  await page.maps.flush();
  expect(stored()).toBe(1);
});

test("a picture under a house that nobody has changed does not store the id that comes from its name", async () => {
  const { page, store, data, placed } = await open("Rain.", { place: "The Copper Kettle, taproom" });
  const records: string[] = [];
  Object.assign(data, {
    savePicture: async (record: string) => {
      expect(store.items.has(record)).toBe(true);
      records.push(record);
      return crypto.randomUUID();
    },
  });
  page.visit(page.mapIn(page.here!)!.map);
  const [laid, floor] = [page.ground.map, page.floor];
  const picture = await page.maps.savePicture(laid, new Uint8Array([1]));
  expect(page.take([{ picture: { floor, picture } }], undefined, laid)).toBe(true);
  await page.maps.flush();

  const stored = [...store.items.values()].filter(({ collection }) => collection === "map").map(({ id }) => id);
  expect(stored).toEqual([page.ground.map]);
  expect(records).toEqual(stored);
  expect(stored).not.toContain(laid);
  // Its rooms are still there.
  expect(placed()).toEqual(["Taproom"]);
  expect(page.under).toBe(picture);
});

test("a place goes into a building with its rooms, and out of it, and Undo takes it back", async () => {
  const { page } = await open();
  page.begin();
  const outside = page.ground.map;
  const [school, dorms] = ["loose:school", "loose:dorms"] as const;
  const at = (x: number, y: number) => ({ exactly: [x, y] as [number, number] });
  const { floor } = page;
  const build = (place: MapPlace, x: number) =>
    page.take([{ ground: { id: crypto.randomUUID(), ground: "building", size: "usual", place, at: at(x, 3300), floor } }]);
  expect([build(school, 900), build(dorms, 3100)]).toEqual([true, true]);
  page.makeMap(dorms);
  page.addRooms(2);
  page.visit(outside);

  // The school has no map yet, and gets one with it.
  expect(page.carry(dorms, { inside: school })).toBe(true);
  expect(page.ground.inside).toBe(school);
  expect(page.picked).toEqual({ place: dorms });
  expect(page.ground.shapes.find(({ belongs }) => belongs === dorms)?.ground).toBe("room");
  expect(page.mapIn(dorms)?.spots).toHaveLength(2);
  expect(page.maps.ground(outside).spots.map(({ place }) => place)).not.toContain(dorms);
  expect(page.trail.map(({ name }) => name).slice(1)).toEqual(["School"]);

  // Out again it stands beside the school, as a building.
  expect(page.carry(dorms, { map: outside })).toBe(true);
  expect(page.ground.map).toBe(outside);
  expect(page.ground.shapes.find(({ belongs }) => belongs === dorms)?.ground).toBe("building");
  expect(page.mapIn(dorms)?.spots).toHaveLength(2);
  page.undo();
  page.undo();
  expect(page.maps.ground(outside).spots.map(({ place }) => place)).toContain(dorms);
  expect(page.mapIn(school)).toBeUndefined();
});

test("a room leaves a house that the app laid out by itself", async () => {
  const { page, placeOf } = await open("Rain.", { place: "The Copper Kettle, taproom" });
  page.visit(page.mapIn(page.here!)!.map);
  const [house, room] = [page.ground.inside!, page.ground.spots[0]!.place];
  const outside = page.maps.first;
  page.begin();
  const done = page.carry(room, { map: outside });
  expect(done).toBe(true);
  expect(page.problem).toBeUndefined();
  expect(page.ground.spots.map(({ place }) => place)).toEqual(expect.arrayContaining([house, room]));
  page.undo();
  expect(page.mapIn(house)?.spots.map(({ place }) => place)).toEqual([room]);
  expect(placeOf("The Lantern Inn")).toBeDefined();
});

test("at the edge of the map it offers more room, and on a building to go inside", async () => {
  const { page, placeOf } = await open();
  page.begin();
  const { floor } = page;
  const [school, inn] = ["loose:school", placeOf("The Lantern Inn")!] as const;
  page.take([{ ground: { id: crypto.randomUUID(), ground: "building", size: "large", place: school, at: { exactly: [3000, 3000] }, floor } }]);
  expect(page.offer).toBeUndefined();
  page.move({ place: inn }, [500, 500]);
  expect(page.offer).toBeUndefined();

  page.move({ place: inn }, [3000, 3000]);
  expect(page.offer).toMatchObject({ text: "The Lantern Inn stands beside School.", label: "Put it inside" });
  page.offer!.take();
  expect(page.ground.inside).toBe(school);
  expect(page.offer).toBeUndefined();
  page.undo();
  page.visit(page.maps.first);

  // The middle of it is still on the map, and its walls are not.
  page.move({ place: school }, [4000, 3000]);
  expect(page.offer).toMatchObject({ label: "Make room" });
  const reach = () => Math.max(...page.ground.shapes.find(({ belongs }) => belongs === school)!.edges.flat().map(([x]) => x));
  expect(reach()).toBeLessThanOrEqual(4095);
  page.offer!.take();
  expect(page.problem).toBeUndefined();
  expect(reach()).toBeLessThan(3700);
  for (let time = 0; !page.problem && time < 20; time++) page.makeRoom();
  expect(page.problem).toContain("as large as it can be");
});
