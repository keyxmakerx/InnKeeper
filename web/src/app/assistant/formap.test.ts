import { expect, test } from "vitest";
import { labelsFor, type MapPlaceOf, meantBy, wantsMap } from "./formap";
import { wantsNew } from "./words";

test.each([
  "Make a map for The Quay",
  "Can you make me a map of the harbour scene?",
  "please draw the map for my story",
  "Make a new map for The Quay",
  "Map for The Quay",
  "give it a map",
  "Add a map to The Quay",
  "Change the map of The Quay so that the inn has a cellar",
  "Now make a map",
])("only wants a map: %s", (words) => {
  expect([wantsMap(words), wantsNew(words)]).toEqual([true, false]);
});

test.each(["Make a scene in a castle, with a map", "Make a new scene about pirates and draw a map of it", "Create a scene in a harbour and a map"])(
  "wants a scene and its map: %s",
  (words) => {
    expect([wantsMap(words), wantsNew(words)]).toEqual([true, true]);
  },
);

test.each([
  "Make a scene about a treasure map",
  "Make a character who draws maps",
  "Give the thief a map",
  "Don't make a map",
  "How do I make a map?",
  "What can I change on the map?",
  "Do I have a map?",
  "Make a mapmaker",
  "Make me a thief with a map",
])("wants no map: %s", (words) => {
  expect(wantsMap(words)).toBe(false);
});

const place = (id: string, name: string, more: Partial<MapPlaceOf> = {}): MapPlaceOf => ({ id, name, what: "scene", people: [], isOpen: false, drafted: 0, ...more });
const ids = (words: string, all: MapPlaceOf[]) => meantBy(words, all).map(({ id }) => id);

test("the scene is found by its name, then by what is open or was just written", () => {
  const all = [place("quay", "The Quay"), place("mill", "The Old Mill"), place("mill-2", "The Mill"), place("open", "Snow", { isOpen: true })];
  expect(ids("Make a map for the quay", all)).toEqual(["quay"]);
  expect(ids("Make a map for The Old Mill", all)).toEqual(["mill"]);
  expect(ids("Make a map for this scene", all)).toEqual(["open"]);
  expect(ids("Make a map", all)).toEqual(["open"]);
  expect(ids("Make a map", [place("a", "A one", { drafted: 1 }), place("b", "B two", { drafted: 2 }), place("c", "C three")])).toEqual(["b"]);
  expect(ids("Make a map", [place("a", "A one")])).toEqual([]);
});

test("two of one name are told apart, by the word or by who is in them", () => {
  const all = [place("one", "The Quay", { people: ["Vera", "Ivo"] }), place("two", "The Quay", { what: "story" }), place("three", "The Quay", { what: "story" })];
  expect(ids("a map for the scene The Quay", all)).toEqual(["one"]);
  expect(ids("a map for The Quay", all)).toEqual(["one", "two", "three"]);
  expect([...labelsFor(all)]).toEqual([
    ["The scene “The Quay” with Vera and Ivo", "one"],
    ["The story “The Quay”", "two"],
    ["The story “The Quay” (2)", "three"],
  ]);
});
