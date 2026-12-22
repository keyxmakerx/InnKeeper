import { expect, test } from "vitest";
import { places } from "./places";

const cast = ["a", "b", "c", "d", "e", "f"];
const ask = { seats: [], cast, spoke: [], needed: [], room: 4 };

test("everyone stands in the order of the cast when they fit", () => {
  expect(places({ ...ask, room: 8 })).toEqual(cast);
});

test("someone who comes in takes the place of the quietest, and nobody else moves", () => {
  const seats = places(ask);
  expect(seats).toEqual(["a", "b", "c", "d"]);
  const later = places({ ...ask, seats, spoke: ["b", "a", "d"], needed: ["f"] });
  expect(later).toEqual(["a", "b", "f", "d"]);
  expect(places({ ...ask, seats: later, spoke: ["b", "a", "d", "f"], needed: ["f"] })).toEqual(later);
  expect(places({ ...ask, seats: later, spoke: ["b", "a", "d", "f"], needed: ["c"] })).toEqual(["a", "c", "f", "d"]);
});

test("whoever must be seen is never the one to go", () => {
  expect(places({ ...ask, seats: ["a", "b", "c", "d"], spoke: ["a", "b", "c"], needed: ["d", "e"] })).toEqual(["e", "b", "c", "d"]);
});

test("a smaller screen keeps those who spoke last, in their order", () => {
  expect(places({ ...ask, seats: cast, spoke: ["e", "b", "f"], needed: ["f"], room: 3 })).toEqual(["b", "e", "f"]);
});

test("someone who left makes room", () => {
  expect(places({ ...ask, seats: ["a", "b", "c", "d"], cast: ["a", "c", "d", "e"] })).toEqual(["a", "c", "d", "e"]);
});
