import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { MapOffer } from "../../engine/types/MapOffer";
import type { PublicMap } from "../../protocol/PublicMap";
import type { PublicStory } from "../../protocol/PublicStory";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import { initSync } from "../../wasm/inn_wasm";
import { beginOwn } from "../chat/begin";
import { pretendData } from "../chat/testing";
import { newPersona } from "../characters/personas";
import { placeMap } from "./into";
import { stillThere, usualPick } from "./own-map.svelte";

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
} as unknown as MapOffer;

test("before anything is picked, only places of one's own go to the library", () => {
  expect(usualPick(offer, "outer")).toEqual({ map: "outer", inner: [], places: [inn], texts: [], ways: [], pictures: [] });
});

test("a story of one's own gets everything but what only the story shows", () => {
  expect(usualPick(offer, "outer", true)).toEqual({
    map: "outer",
    inner: ["inner"],
    places: [inn, den],
    texts: [inn, den],
    ways: [[inn, den]],
    pictures: ["drawn"],
  });
});

test("what is gone leaves the pick, and what is new does not join it", () => {
  const pick = { ...usualPick(offer, "outer", true), places: [inn, "loose:burnt" as const] };
  const later = { ...offer, maps: offer.maps.slice(0, 1), ways: [] };
  expect(stillThere(pick, later)).toEqual({ ...pick, inner: [], places: [inn], ways: [] });
});

/** A marsh with a cellar under its inn. The floor and the lamp have a picture each. */
const marsh = (): PublicStory => {
  const map = (inside: number | null, name: string, place: number, picture: number | null): PublicMap => ({
    name,
    inside,
    distance: "near",
    look: "drawn",
    theme: { from: "desert", name: "", colours: [], forms: [] },
    floors: [{ name: "Ground", picture }],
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
        maps: [map(null, "The marsh", 0, 0), map(0, "The cellar", 1, null)],
        own: [{ name: "Lamp", made: { picture: 1 } }],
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
