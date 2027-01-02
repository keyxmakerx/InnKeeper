import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import { checkShare } from "../../engine";
import { firstMap, offerMaps } from "../../engine/map";
import type { MapThing } from "../../protocol/MapThing";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Share } from "../../protocol/Share";
import type { StoryMap } from "../../protocol/StoryMap";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona } from "../characters/personas";
import { storyRecords } from "../characters/story/testing";
import { beginFrom } from "../chat/begin";
import { saveBegun } from "../chat/save-begun";
import { pretendData } from "../chat/testing";
import { mapsOf } from "../library/lines";
import { OwnMaps, usualPick, withOuter } from "../library/own-map.svelte";
import type { Data } from "../data";
import { OffPageMap } from "../map/off-page.svelte";
import { MapPage } from "../map/page.svelte";
import { contentsOf } from "./contents";
import { takeMarkOff } from "../characters/drafted";
import { Story } from "../chat/story.svelte";
import { type Chosen, gather, onlyOnMap, put, toRead } from "./gather";
import { SharedMap } from "./map.svelte";
import { keep } from "./received";

// Nothing here can draw, so a picture stays as it is.
vi.mock("../characters/pictures.svelte", async (original) => ({
  ...(await original<object>()),
  redraw: async (file: Blob) => new Uint8Array(await file.arrayBuffer()),
}));

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==";
const LINES = ["add 2 buildings: Old Mill, Smithy", "add 2 rooms: Loft, Store in Old Mill", "add river"].join("\n");
const chosen: Chosen = {
  books: [],
  ties: [],
  messages: false,
  without_my_name: true,
  note: false,
  instructions: false,
  explicit: false,
  adults_in_messages: false,
};

/** Records and pictures of one person. */
function person() {
  const pictures = new Map<string, Uint8Array>();
  const { store, data } = pretendData();
  Object.assign(data, {
    savePicture: async (_: string, bytes: Uint8Array) => {
      const id = crypto.randomUUID();
      pictures.set(id, bytes);
      return id;
    },
    loadPicture: async (id: string) => pictures.get(id),
  });
  return { store, data };
}

/** A story with a map, somebody's home on it, and a sign that somebody drew. */
async function begun(change: (records: Awaited<ReturnType<typeof storyRecords>>, story: SavedRoleplay) => void = () => {}) {
  const { store, data } = person();
  const records = await storyRecords();
  const story = records.at(-1)!.content as SavedRoleplay;
  const [marta] = records.filter(({ collection }) => collection === "character").map(({ content }) => content as Piece);
  story.map = { ...story.map, on: true, homes: [{ who: marta!.id, place: "loose:smithy" }] };
  change(records, story);
  await store.saveAll(records);
  const map = (await OffPageMap.open(data, { story: story.id }))!;
  expect(map.propose(LINES, "", false, false).problems).toEqual([]);
  expect(await map.keep()).toBe(true);
  map.close();
  const all = await gather(data, "story", story.id);
  const its = new SharedMap(data, story.id);
  return { data, story, all, its, records };
}

/** Somebody else keeps the copy. */
async function kept(share: Share) {
  const { data } = person();
  const id = crypto.randomUUID();
  const got = { secret: "", token: "", copy: null, last_day: null, opened: 1, taken: false, reported: false };
  await data.save({ id, collection: "share", parent: null, content: { received: got } });
  const { story, lost } = await keep(data, id, share, newPersona("Quinn", ""), []);
  return { data, story: story!, lost };
}

/** Ticks these by their names. */
function tick(its: SharedMap, ...names: string[]) {
  const offer = its.offer!;
  const which = offer.places.filter(({ name }) => names.includes(name)).map(({ place }) => place);
  expect(which).toHaveLength(names.length);
  const { places, inner } = withOuter(offer, its.pick!.map, new Set([...its.pick!.places, ...which]));
  its.pick = { ...its.pick!, places: [...places], inner: [...inner] };
}

test("the map of a story stays behind until somebody wants it to go along", async () => {
  const { all, its } = await begun();
  const { share } = put(all, { ...chosen, map: its.own });
  expect(mapsOf(share.story)).toBeUndefined();
  expect(JSON.stringify(share)).not.toContain("Old Mill");

  await its.put(true);
  expect(its.problem).toBe("");
  // What only the story or an AI named waits for its own tick.
  const shy = put(all, { ...chosen, map: its.own }).share;
  expect(mapsOf(shy.story)).toBeDefined();
  expect(JSON.stringify(shy)).not.toContain("Old Mill");

  await its.put(false);
  expect(its.own).toBeUndefined();
  its.close();
});

test("a shared story takes its map along, and who gets it has it in their own", async () => {
  const { data, story, all, its, records } = await begun();
  await its.put(true);
  tick(its, "Loft", "Smithy");
  const books = all.books.map(({ book }) => book.id);
  const { share, pictures } = put(all, { ...chosen, books, map: its.own });
  expect(pictures).toEqual([]);
  checkShare(share);
  // Nothing of who lives where, and no id of the sender's.
  const text = JSON.stringify(share);
  expect(text).not.toMatch(/"(homes|who)"/);
  const stored = await data.list<StoryMap>("map", story.id);
  const ids = JSON.stringify([records, stored]).match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g)!;
  for (const id of new Set(ids)) expect(text).not.toContain(id);
  // Both read its names before anything happens.
  const shown = JSON.stringify(contentsOf(share).groups.find(({ map }) => map));
  for (const name of ["Old Mill", "Loft", "Smithy"]) expect(shown).toContain(name);
  expect(text).not.toContain("Store");
  its.close();

  const { story: copy, lost, data: theirs } = await kept(share);
  expect(lost).toBe(0);
  const maps = await theirs.list<StoryMap>("map", copy);
  expect(maps).toHaveLength(2);
  expect(maps.map(({ id }) => id)).toContain(firstMap(copy));
  const own = new OwnMaps(theirs, copy);
  await own.open();
  const places = own.whole!.maps.flatMap(({ spots }) => spots).map(({ place }) => place);
  expect(places).toEqual(expect.arrayContaining(["loose:old mill", "loose:smithy", "loose:loft"]));
  own.close();
});

test("a story that begins from the kept scene has its places where they lay", async () => {
  const { data, story, all, its } = await begun();
  await its.put(true);
  tick(its, "Loft", "Store", "Smithy");
  const { share } = put(all, { ...chosen, books: all.books.map(({ book }) => book.id), map: its.own });
  its.close();

  const { story: copy, data: theirs } = await kept(share);
  const [kind] = await theirs.list<Scene>("scene");
  if (kind?.state !== "open") throw new Error("not open");
  const scene = kind.content;
  const quinn = newPersona("Quinn", "");
  await theirs.save({ id: quinn.id, collection: "persona", parent: null, content: quinn });
  const cast = await theirs.list<Piece>("character");
  const people = new Map(cast.flatMap((one) => (one.state === "open" ? [[one.id, one.content] as const] : [])));
  const made = beginFrom(scene, quinn, scene.openings[0], people);
  await saveBegun(theirs, scene, made);

  // Three maps of their own, so that none changes with another.
  const ids = await Promise.all([copy, scene.id, made.roleplay.id].map(async (id) => theirs.list("map", id)));
  expect(ids.map(({ length }) => length)).toEqual([2, 2, 2]);
  expect(new Set(ids.flat().map(({ id }) => id)).size).toBe(6);

  /** Where each place without a piece lies, by the place that its map is in. */
  const spotsOf = async (data: Data, id: string) => {
    const page = new MapPage(data, id);
    await page.open();
    const spots = page.maps.atlas.maps.flatMap(({ inside, spots }) =>
      spots.flatMap(({ place, at }) => (place.startsWith("loose:") ? [[place, inside, at]] : [])),
    );
    page.close();
    return spots.sort((one, two) => String(one).localeCompare(String(two)));
  };
  const before = await spotsOf(data, story.id);
  expect(before.map(([place]) => place)).toEqual(expect.arrayContaining(["loose:loft", "loose:store"]));
  expect(await spotsOf(theirs, copy)).toEqual(before);
  // Its first message names a room besides.
  expect(await spotsOf(theirs, made.roleplay.id)).toEqual(expect.arrayContaining(before));
});

test("a place that only somebody who is a spoiler brings waits for a tick", async () => {
  const { data, story, its } = await begun((records, story) => {
    const one = records.find(({ collection }) => collection === "character")!;
    const piece = one.content as Piece;
    one.content = { ...piece, spoiler: true, voice: { ...piece.voice!, books: story.books } };
    story.books = [];
  });
  await its.put(true);
  const inn = its.offer!.places.find(({ name }) => name === "The Lantern Inn")!;
  expect(inn.source).toBe("own");
  expect(its.secret).toContain(inn.place);
  expect(its.pick!.places).not.toContain(inn.place);
  its.close();

  // The same for a map that is published by itself.
  const maps = new OwnMaps(data, story.id);
  await maps.open();
  const offer = offerMaps(maps.whole!, maps.first);
  expect(usualPick(offer, maps.first, false, undefined, maps.secret).places).not.toContain(inn.place);
  expect(usualPick(offer, maps.first).places).toContain(inn.place);
  maps.close();
});

test("a way that only the story shows waits for a tick", async () => {
  const { its } = await begun((records, story) => {
    const pass = records.find(({ collection, content }) => collection === "lore" && (content as Piece).name === "Greywether Pass")!;
    pass.content = { ...(pass.content as Piece), links: [], spoiler: false };
    const inn = records.find(({ collection, content }) => collection === "lore" && (content as Piece).name === "The Lantern Inn")!;
    inn.content = { ...(inn.content as Piece), links: [] };
    let after: string | null = null;
    for (const place of ["The Lantern Inn", "Greywether Pass"]) {
      const id: string = crypto.randomUUID();
      const content = {
        id,
        after,
        written: 1,
        from: { persona: story.playing },
        name: "Robin",
        text: "Off we go.",
        revision: 0,
        hidden: false,
        present: { known: [story.playing] },
        stamp: { stamp: { time: "Day 1", place }, by_hand: false },
        out_of_character: null,
      };
      records.splice(-1, 0, { id, collection: "message", parent: story.id, content });
      after = id;
    }
    story.newest = after;
  });
  await its.put(true);
  const { offer, pick } = its;
  const walked = offer!.ways.filter(({ drawn }) => !drawn);
  expect(walked).toHaveLength(1);
  expect(pick!.places).toEqual(expect.arrayContaining([...walked[0]!.between]));
  expect(pick!.ways).toEqual([]);
  its.close();
});

test("a place whose lorebook stays is among what can need reading over", async () => {
  const { all, its } = await begun();
  expect(onlyOnMap(all, chosen)).toEqual([]);
  await its.put(true);
  const without = onlyOnMap(all, { ...chosen, map: its.own });
  expect(without.map(({ piece }) => piece.name)).toEqual(expect.arrayContaining(["The Lantern Inn"]));
  // With its lorebook it is among the others.
  const books = all.books.map(({ book }) => book.id);
  expect(onlyOnMap(all, { ...chosen, books, map: its.own })).toEqual([]);
  its.close();
});

test("a sign that somebody drew goes along with its picture", async () => {
  const { data, story, all, its } = await begun();
  const first = (await data.list<StoryMap>("map", story.id)).find(({ id }) => id === firstMap(story.id))!;
  if (first.state !== "open") throw new Error("not open");
  const map = first.content;
  const picture = await data.savePicture(map.id, new Uint8Array(Buffer.from(DOT, "base64")));
  const own = crypto.randomUUID();
  const usual = { form: "", colour: "", size: 100, tall: 100, turn: 0, floor: "00000000-0000-0000-0000-000000000000" };
  const bell: MapThing = { ...usual, id: crypto.randomUUID(), thing: { own }, at: [2000, 2000], belongs: null };
  const content: StoryMap = { ...map, own: [{ id: own, name: "Bell", made: { picture } }], things: [bell] };
  await data.save({ id: map.id, collection: "map", parent: story.id, content });
  await its.put(true);
  expect(its.problem).toBe("");
  const { share, pictures } = put(all, { ...chosen, map: its.own });
  expect(pictures).toEqual([picture]);
  share.pictures = [DOT];
  checkShare(share);
  its.close();

  const { story: copy, lost, data: theirs } = await kept(share);
  expect(lost).toBe(0);
  const [scene] = await theirs.list("scene");
  // The story and its scene have one each, since a picture belongs to one record.
  const signs = [picture];
  for (const below of [copy, scene!.id]) {
    const copied = (await theirs.list<StoryMap>("map", below)).find(({ id }) => id === firstMap(below));
    if (copied?.state !== "open") throw new Error("not open");
    const { made } = copied.content.own[0]!;
    if (!("picture" in made)) throw new Error("no picture");
    expect(signs).not.toContain(made.picture);
    signs.push(made.picture);
    expect(await theirs.loadPicture(made.picture)).toEqual(new Uint8Array(Buffer.from(DOT, "base64")));
  }
});

test("lore as it is in the story is read over there", async () => {
  const marks = { drafted_from_private: true, drafted_from_outside: false };
  const { data, story } = await begun((_, story) => {
    story.drafted_from_private = true;
  });
  const here = new Story(data, story.id);
  await here.open();
  const inn = here.books.flatMap(({ pieces }) => pieces).find(({ name }) => name === "The Lantern Inn")!;
  await here.changeHere(inn.id, (now) => ({ ...now, summary: "Closed for the winter.", ...marks }));
  await here.addHere("ferry", { ...inn, id: crypto.randomUUID(), name: "The Ferry", ...marks });
  here.close();

  const left = async () => {
    const all = await gather(data, "story", story.id);
    return toRead(all, { ...chosen, books: all.books.map(({ book }) => book.id) }, story.id);
  };
  const unread = await left();
  expect(unread.map(({ content }) => content.name).sort()).toEqual([story.name, "The Ferry", "The Lantern Inn"].sort());
  for (const one of unread) expect([one.content.name, await takeMarkOff(data, one)]).toEqual([one.content.name, true]);
  expect(await left()).toEqual([]);
  // The original has nothing of it.
  expect(await data.get(inn.id)).toMatchObject({ content: { summary: inn.summary } });
});

test("the map and a ticked connection go along, and a place that comes only for the map brings none", async () => {
  const tie = (at: number, name: string) => ({
    id: `00000000-0000-4000-8000-0000000000a${at}`,
    to: `00000000-0000-4000-8000-0000000000b${at}`,
    name,
    what: "aunt",
    line: "",
    reader: "everyone" as const,
  });
  const [ticked, other, ofPlace] = [tie(1, "Petra Holt"), tie(2, "Maud Ferris"), tie(3, "Silas Crewe")];
  const { all, its } = await begun((records) => {
    const give = (collection: string, name: string, ties: Piece["ties"] & object) => {
      const one = records.find((one) => one.collection === collection && (one.content as Piece).name === name)!;
      one.content = { ...(one.content as Piece), ties };
    };
    const marta = records.find(({ collection }) => collection === "character")!.content as Piece;
    give("character", marta.name, [ticked, other]);
    give("lore", "The Lantern Inn", [ofPlace]);
  });
  await its.put(true);
  const made = put(all, { ...chosen, map: its.own, ties: [ticked.id] });
  checkShare(made.share);
  expect(mapsOf(made.share.story)).toBeDefined();
  const { body, books } = made.share.story;
  const { cast } = (body as Extract<typeof body, { scene: unknown }>).scene;
  expect(cast.flatMap(({ piece }) => piece.ties ?? []).map(({ name }) => name)).toEqual(["Petra Holt"]);
  expect(made.ties_left_out).toEqual([other.id]);
  expect(books.flatMap(({ pieces }) => pieces).flatMap(({ ties = [] }) => ties)).toEqual([]);
  expect(JSON.stringify(made.share)).toContain("The Lantern Inn");
  for (const name of ["Maud Ferris", "Silas Crewe"]) expect(JSON.stringify(made.share)).not.toContain(name);

  // Without the map there is the same to choose from.
  expect(put(all, chosen).ties_left_out).toEqual([ticked.id, other.id]);
  its.close();
});
