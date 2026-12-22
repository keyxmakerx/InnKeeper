import { expect, test } from "vitest";
import { memoriesFor, memoryLine, type MemoryView } from "./memory";

const key: MemoryView = { id: "a", kind: "item", title: "", text: "The brass key opens the hidden room.", knows: ["ivo"] };
const hand: MemoryView = { id: "b", kind: "person", title: "Tam’s hand", text: "Tam’s left hand is cut.", knows: ["wren", "tam"] };

test("one person sees only what they know", () => {
  expect(memoriesFor([key, hand], { who: "ivo" })).toEqual([key]);
  expect(memoriesFor([key, hand], { who: "nobody" })).toEqual([]);
  expect(memoriesFor([key, hand], {})).toEqual([key, hand]);
});

test("every word has to be in it, in any order", () => {
  expect(memoriesFor([key, hand], { words: " ROOM  key " })).toEqual([key]);
  expect(memoriesFor([key, hand], { words: "key hand" })).toEqual([]);
  expect(memoriesFor([key, hand], { words: "tam’s cut" })).toEqual([hand]);
  expect(memoriesFor([key, hand], { who: "tam", words: "key" })).toEqual([]);
});

test("the line under it says what matters", () => {
  expect(memoryLine(key)).toBe("");
  expect(memoryLine({ ...key, pinned: true, mine: true })).toBe("Always told, in your words");
  expect(memoryLine({ ...key, when: "Day 2", held: [{ id: "1", text: "x" }], doubtful: true })).toBe("Day 2, a change waits for you, may be out of date");
  expect(memoryLine({ ...key, held: [], claimed: [] })).toBe("");
  expect(memoryLine(hand)).toBe("Tam’s hand");
  expect(memoryLine({ ...hand, when: "Day 3", withheld: true, doubtful: true })).toBe("Tam’s hand · Day 3, told to nobody for now");
});
