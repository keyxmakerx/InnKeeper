import { expect, test } from "vitest";
import { layOut, type Way, whereabouts } from "./map";

const ids = Array.from({ length: 40 }, (_, index) => `place-${index}`);
const ways: Way[] = ids.slice(1).map((id, index) => [ids[Math.floor(index / 3)]!, id]);

test("the same places always give the same map", () => {
  expect([...layOut(ids, ways)]).toEqual([...layOut(ids, ways)]);
});

test("a new place moves none of the others", () => {
  const before = layOut(ids.slice(0, 20), ways.slice(0, 19));
  const after = layOut(ids.slice(0, 21), ways.slice(0, 20));
  for (const [id, spot] of before) expect(after.get(id)).toEqual(spot);
  expect(after.size).toBe(21);
});

test("no two places are drawn over each other", () => {
  for (const [some, some2] of [[ids, ways], [ids, []]] as const) {
    const spots = [...layOut(some, some2).values()];
    for (const [index, a] of spots.entries())
      for (const b of spots.slice(index + 1)) expect(Math.hypot((a.x - b.x) / 1.15, (a.y - b.y) / 0.9)).toBeGreaterThan(0.97);
  }
});

test("moving one place moves only that one", () => {
  const before = layOut(ids, ways);
  const after = layOut(ids, ways, { "place-1": { x: 9, y: -9 }, gone: { x: 1, y: 1 } });
  expect(after.get("place-1")).toEqual({ x: 9, y: -9 });
  expect(after.has("gone")).toBe(false);
  for (const id of ids) if (id !== "place-1") expect(after.get(id)).toEqual(before.get(id));
});

test("names that are part of every object are only names", () => {
  const spots = layOut(["constructor", "__proto__"], [["constructor", "__proto__"]]);
  expect(spots.get("__proto__")!.x).toBeTypeOf("number");
});

test("what is only said is never told as seen", () => {
  const ivo = { id: "ivo", name: "Ivo", place: "cellar" };
  expect(whereabouts(ivo)).toBe("here now");
  expect(whereabouts({ ...ivo, seen: "Day 2, dusk" })).toBe("last seen here, Day 2, dusk");
  expect(whereabouts({ ...ivo, seen: "Day 2, dusk", said: true })).toBe("said to be here");
});

test("a map that says where everything stands is taken as it is", () => {
  const moved = Object.fromEntries(ids.map((id, index) => [id, { x: index, y: -index }]));
  expect([...layOut(ids, ways, moved)]).toEqual(Object.entries(moved));
});
