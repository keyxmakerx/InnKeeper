import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { newPiece } from "../../engine";
import { firstMap } from "../../engine/map";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Brush } from "../../ui/map";
import { initSync } from "../../wasm/inn_wasm";
import { storyRecords } from "../characters/story/testing";
import { pretendData } from "../chat/testing";
import { MapPage } from "./page.svelte";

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
  const page = new MapPage(data, id);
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
  const records = await storyRecords();
  const { id, content } = records.at(-1)!;
  const story = content as SavedRoleplay;
  const other = story.cast[0]!.piece;
  const map = firstMap(id);
  const messages = Array.from({ length: 2 + after }, (_, index) => ({
    id: crypto.randomUUID() as string,
    after: null as string | null,
    written: index,
    from: "narrator",
    name: "",
    text: "Rain.",
    revision: 0,
    hidden: false,
    present: { known: index < 2 ? [story.playing, other] : [story.playing] },
    stamp: index ? null : { stamp: { time: "Day 1", place: "The Lantern Inn" }, by_hand: false },
    out_of_character: null,
    ledger: {
      read: 0,
      changes:
        index === 1
          ? [{ whose: other, line: "heading", now: "Greywether Pass", secret, by_hand: false }]
          : [],
    },
  }));
  for (const [index, one] of messages.entries()) one.after = messages[index - 1]?.id ?? null;
  await store.saveAll([
    ...records,
    ...messages.map((one) => ({ id: one.id, collection: "message" as const, parent: id, content: one })),
    { id, collection: "chat", content: { ...story, newest: messages.at(-1)!.id } },
    // A walk takes some time on it.
    { id: map, collection: "map", parent: id, content: { id: map, name: "", distance: "far" } },
  ]);
  const page = new MapPage(data, id);
  await page.open();
  const named = (name: string) =>
    page.ground.spots.find(({ place }) => page.nameOf(place) === name)!.place;
  const [inn, pass] = [named("The Lantern Inn"), named("Greywether Pass")];
  const who = () => page.crowd.people.find((one) => one.id === other);
  return { page, who, inn, pass, self: story.playing };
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
