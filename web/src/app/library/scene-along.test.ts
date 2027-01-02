import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { checkStory } from "../../engine";
import { firstMap, mapSecrets, offerMaps, showMaps } from "../../engine/map";
import type { Book } from "../../protocol/Book";
import type { LibraryItem } from "../../protocol/LibraryItem";
import type { Piece } from "../../protocol/Piece";
import type { PublicStory } from "../../protocol/PublicStory";
import type { Scene } from "../../protocol/Scene";
import type { StoryMap } from "../../protocol/StoryMap";
import { initSync } from "../../wasm/inn_wasm";
import { copyExample, examples } from "../characters/examples";
import { recordsOf } from "../characters/records";
import { hasOwnSceneMap } from "../characters/whose-map";
import { pretendData } from "../chat/testing";
import { OffPageMap } from "../map/off-page.svelte";
import { copyItem } from "./copy";
import { mapsOf, partsOf } from "./lines";
import { OwnMaps, openMaps, scenePick, stillThere, withOuter } from "./own-map.svelte";
import { booksOf, draft, type Holdings, type Own, type OwnMap } from "./publish";
import { entry } from "./testing";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

const LINES = ["add 2 buildings: Old Mill, Smithy", "add 2 rooms: Loft, Store in Old Mill", "add river"].join("\n");

/** The inn as a scene, with a map that somebody made for it, and a hidden cave on it. */
async function inn(change: (records: ReturnType<typeof recordsOf>, scene: Scene, book: string) => void = () => {}) {
  const { store, data } = pretendData();
  const records = recordsOf(await copyExample(examples[0]!, []));
  const book = records.find(({ collection }) => collection === "lorebook")!;
  const cave = records.find(({ collection, content }) => {
    const { kind, name } = content as Piece;
    return collection === "lore" && name !== "The Lantern Inn" && "built_in" in kind && kind.built_in === "place";
  })!;
  cave.content = { ...(cave.content as Piece), name: "Whisper Cave", spoiler: true };
  const scene = records.at(-1)!.content as Scene;
  change(records, scene, book.id);
  await store.saveAll(records);
  const map = (await OffPageMap.open(data, { scene: scene.id }))!;
  expect(map.propose(LINES, "", false, false).problems).toEqual([]);
  expect(await map.keep()).toBe(true);
  map.close();

  const of = <T,>(wanted: string) => records.filter((one) => one.collection === wanted).map(({ content }) => content as T);
  const pieces = records.filter(({ parent }) => parent === book.id).map(({ content }) => content as Piece);
  const all: Holdings = {
    characters: of<Piece>("character"),
    scenes: [scene],
    stories: [],
    kinds: [],
    books: [{ book: book.content as Book, pieces }],
  };
  const maps = new OwnMaps(data, scene.id, true);
  await maps.open();
  const whole = maps.whole!;
  const outer = maps.around(maps.first);
  const offer = offerMaps(whole, outer);
  /** Everything that is not hidden, as with "All of them". */
  const every = (pick: OwnMap["pick"]): OwnMap["pick"] => {
    const open = openMaps(offer, pick);
    const shown = offer.places.filter(({ map, source }) => open.has(map) && source !== "spoiler");
    const { places, inner } = withOuter(offer, outer, new Set(shown.map(({ place }) => place)));
    return { ...pick, places: [...places], inner: [...inner] };
  };
  const own = (change = (pick: OwnMap["pick"]) => pick): Own => ({
    kind: "scene",
    content: scene,
    map: { id: outer, name: "", summary: "", whole, look: maps.lookOf(outer), pick: stillThere(change(every(scenePick(offer, outer))), offer) },
  });
  return { records, scene, book: book.id, cave: cave.id, all, offer, outer, own, maps };
}

const namesOn = (story: PublicStory, spoilers = false) =>
  showMaps(story, spoilers)!.names.map(({ name }) => name).sort();

test("a scene brings its map with the rooms inside, and nothing hidden or private", async () => {
  const { records, all, own, book, maps } = await inn();
  const { story, pictures } = draft(own(), all, [book], {});
  checkStory(story, false, pictures.length);
  const names = namesOn(story);
  for (const name of ["Old Mill", "Smithy", "Loft", "Store"]) expect(names).toContain(name);
  expect(names).not.toContain("Whisper Cave");
  // The cave is in the lorebook that was ticked, and only there.
  expect(mapsOf(story)!.maps.length).toBeGreaterThan(1);
  const text = JSON.stringify(story);
  const ids = JSON.stringify([records, maps.stored]).match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g)!;
  for (const id of new Set(ids)) expect(text).not.toContain(id);
  // Whoever publishes it reads every name first.
  const shown = JSON.stringify(partsOf(story));
  for (const name of names) expect(shown).toContain(name);
  maps.close();
});

test("what Keeper named waits for a tick, and a room brings its house", async () => {
  const { offer, outer, maps } = await inn();
  const pick = scenePick(offer, outer);
  const called = (name: string) => offer.places.find((one) => one.name === name)!;
  expect(called("Loft").source).toBe("story");
  expect(pick.places).not.toContain(called("Loft").place);
  expect(pick.places.every((one) => offer.places.find(({ place }) => place === one)!.source === "own")).toBe(true);
  expect(pick.names).toEqual([]);
  // It can be ticked at once, though its house does not go along yet.
  expect(openMaps(offer, pick)).toContain(called("Loft").map);
  const { places, inner } = withOuter(offer, outer, new Set([called("Loft").place]));
  expect([...places]).toEqual([called("Loft").place, called("Old Mill").place]);
  expect([...inner]).toEqual([called("Loft").map]);
  maps.close();
});

test("without the tick nothing of the map goes along", async () => {
  const { scene, all, book, maps } = await inn();
  const { story } = draft({ kind: "scene", content: scene }, all, [book], {});
  expect(story.body).not.toHaveProperty("scene.map");
  expect(JSON.stringify(story)).not.toContain("Old Mill");
  maps.close();
});

test("a hidden place goes along only if it is picked, and says that it is a spoiler", async () => {
  const { all, own, book, cave, maps } = await inn();
  const withCave = own((pick) => ({ ...pick, places: [...pick.places, `piece:${cave}`] }));
  expect(booksOf(withCave, all).map(({ book }) => book.id)).toEqual([book]);

  // With its lorebook it stands there once.
  const ticked = draft(withCave, all, [book], {});
  expect(ticked.story.books).toHaveLength(1);
  expect(ticked.story.books[0]!.pieces.filter(({ name }) => name === "Whisper Cave")).toHaveLength(1);

  // Without it, its name comes alone, and none of what is written about it.
  const { story, pictures } = draft(withCave, all, [], {});
  checkStory(story, false, pictures.length);
  expect(story.books).toMatchObject([
    { name: "Places on the map", pieces: [{ name: "Whisper Cave", summary: "", spoiler: true, sections: [] }] },
  ]);
  for (const one of [story, ticked.story]) {
    expect(namesOn(one)).not.toContain("Whisper Cave");
    expect(namesOn(one, true)).toContain("Whisper Cave");
    expect(mapSecrets(one)!.places.filter(Boolean)).toHaveLength(1);
  }
  maps.close();
});

test("a place that only somebody who is a spoiler brings waits for a tick", async () => {
  const { all, own, offer, outer, cave, maps } = await inn((records, scene, book) => {
    const one = records.find(({ collection }) => collection === "character")!;
    const piece = one.content as Piece;
    one.content = { ...piece, spoiler: true, voice: { ...piece.voice!, books: [book] } };
    scene.books = [];
    const cave = records.find(({ content }) => (content as Piece).name === "Whisper Cave")!;
    cave.content = { ...(cave.content as Piece), spoiler: false };
  });
  expect(offer.places.find(({ place }) => place === `piece:${cave}`)!.source).toBe("own");
  expect(maps.secret).toContain(`piece:${cave}`);
  const pick = scenePick(offer, outer, maps.secret);
  expect(pick.places).not.toContain(`piece:${cave}`);
  expect(JSON.stringify(draft(own(() => pick), all, [], {}).story)).not.toContain("Whisper Cave");
  maps.close();
});

test("whoever takes the scene has the map below their copy, with its own places", async () => {
  const { all, own, book, maps } = await inn();
  const { story, pictures } = draft(own(), all, [book], {});
  expect(pictures).toEqual([]);
  maps.close();

  const theirs = pretendData();
  const item: LibraryItem = { entry: entry("item", { kind: "scene" }), story, pictures: [], revisions: [] };
  const { record, noted } = await copyItem({ picture: async () => new Blob() }, theirs.data, item);
  expect(noted).toBe(true);
  const kept = await theirs.data.list<StoryMap>("map", record);
  expect(kept).toHaveLength(mapsOf(story)!.maps.length);
  expect(kept.map(({ id }) => id)).toContain(firstMap(record));
  // Whoever made it stays its maker, so what is drafted from the copy or its map is marked.
  const mine = await theirs.data.get<Scene>(record);
  expect(mine?.state === "open" && mine.content.creator).toBe(item.entry.creator.name);
  expect(await hasOwnSceneMap(theirs.data, record)).toBe(false);

  const copy = new OwnMaps(theirs.data, record, true);
  await copy.open();
  const { places } = offerMaps(copy.whole!, copy.around(copy.first));
  expect(places.map(({ name }) => name)).toEqual(expect.arrayContaining(["Old Mill", "Smithy", "Loft", "Store"]));
  // A place with an entry of lore is that entry, and stands on the map once.
  const inns = places.filter(({ name }) => name === "The Lantern Inn");
  expect(inns).toHaveLength(1);
  expect(inns[0]!.place).toMatch(/^piece:/);
  copy.close();
});

test("a scene with its map takes only the ticked connection along, and a hidden place brings none", async () => {
  const tie = (at: number, name: string) => ({
    id: `00000000-0000-4000-8000-0000000000a${at}`,
    to: null,
    name,
    what: "aunt",
    line: "",
    reader: "everyone" as const,
  });
  const [ticked, other, hidden] = [tie(1, "Petra Holt"), tie(2, "Maud Ferris"), tie(3, "Silas Crewe")];
  const away = (at: number) => ({ to: `00000000-0000-4000-8000-0000000000b${at}` });
  const { all, own, cave, maps } = await inn((records, scene) => {
    const give = (id: string, ties: Piece["ties"] & object) => {
      const one = records.find((one) => one.id === id)!;
      one.content = { ...(one.content as Piece), ties };
    };
    give(scene.cast[0]!.piece, [{ ...ticked, ...away(1) }, { ...other, ...away(2) }]);
    // They are in the collection, but not in the scene.
    const somebody = records.find(({ id }) => id === scene.cast[0]!.piece)!;
    for (const [at, { name }] of [ticked, other].entries()) {
      const id = away(at + 1).to;
      records.push({ ...somebody, id, content: { ...(somebody.content as Piece), id, name, ties: [] } });
    }
    give(records.find(({ content }) => (content as Piece).name === "Whisper Cave")!.id, [{ ...hidden, ...away(3) }]);
  });
  const withCave = own((pick) => ({ ...pick, places: [...pick.places, `piece:${cave}`] }));
  const { story, pictures, tiesLeftOut } = draft(withCave, all, [], {}, undefined, [ticked.id]);
  checkStory(story, false, pictures.length);
  expect(mapsOf(story)).toBeDefined();
  const { cast } = (story.body as Extract<PublicStory["body"], { scene: unknown }>).scene;
  expect(cast.flatMap(({ piece }) => piece.ties ?? []).map(({ name }) => name)).toEqual(["Petra Holt"]);
  expect(tiesLeftOut.map(({ id }) => id)).toEqual([other.id]);
  expect(tiesLeftOut[0]!.label).toContain("Maud Ferris");
  // The cave came only for the map.
  expect(story.books[0]!.pieces).toMatchObject([{ name: "Whisper Cave" }]);
  expect(story.books[0]!.pieces[0]!.ties ?? []).toEqual([]);
  for (const name of ["Maud Ferris", "Silas Crewe"]) expect(JSON.stringify(story)).not.toContain(name);
  maps.close();
});
