import { expect, test } from "vitest";
import type { MapPoint } from "../../../protocol/MapPoint";
import { flat, recipes } from "../../../ui/map-things";
import { boxAround } from "./build";
import { again, apart, cornersOf, freshName, hasHeight, isSomething, madeFrom, rolesOf, seen, starts, toStore, type Work } from "./making";

test("each colour of a thing can be changed, the main one first", () => {
  expect(rolesOf("house").map(({ role }) => role)).toEqual(["roof", "wall", "trunk", "stone", "lamp"]);
  expect(rolesOf("house")[0]!.label).toBe("Main colour");
  // Those drawn by hand have one, and no height.
  expect(rolesOf("cactus").map(({ role }) => role)).toEqual(["leaf"]);
  expect(rolesOf("dome").map(({ role }) => role)).toEqual(["roof"]);
  expect([hasHeight("house"), hasHeight("cactus")]).toEqual([true, false]);
  for (const id of Object.keys(recipes)) expect(new Set(rolesOf(id).map(({ label }) => label)).size).toBe(rolesOf(id).length);
});

test("a changed thing can be taken apart, and looks the same", () => {
  const form = { form: "house", colours: [{ part: "roof", word: "#4a6fa5" }], size: 100, tall: 100 };
  const solids = apart({ form })!;
  expect(flat(solids)).toEqual(flat((seen({ form }).made as { solids: [] }).solids));
  const large = boxAround(apart({ form: { ...form, size: 200, tall: 150 } })!);
  expect(large.high[0]).toBeCloseTo(117);
  expect(large.high[1]).toBeCloseTo(300, 0);
  // None has more parts than one thing can hold.
  for (const id of Object.keys(recipes)) expect(apart({ form: { ...form, form: id } })!.length).toBeLessThanOrEqual(24);
  expect(apart({ form: { ...form, form: "cactus" } })).toBeUndefined();
});

test("a drawing keeps its corners, and has no more than can be stored", () => {
  const between = ([ax, ay]: MapPoint, [bx, by]: MapPoint): MapPoint[] =>
    Array.from({ length: 40 }, (_, index) => [Math.round(ax + ((bx - ax) * index) / 40), Math.round(ay + ((by - ay) * index) / 40)]);
  const square: MapPoint[] = [[500, 500], [3500, 500], [3500, 3500], [500, 3500]];
  const line = square.flatMap((one, index) => between(one, square[(index + 1) % 4]!));
  expect(cornersOf(line)).toEqual(square);
  // It ends a little way from where it began.
  expect(cornersOf(line.slice(0, -2))!.length).toBeLessThanOrEqual(5);
  const wild = Array.from({ length: 900 }, (_, index): MapPoint => {
    const [angle, far] = [(index * 2 * Math.PI) / 900, 1200 + 500 * Math.sin(index / 6)];
    return [Math.round(2048 + far * Math.cos(angle)), Math.round(2048 + far * Math.sin(angle))];
  });
  expect(cornersOf(wild)!.length).toBeLessThanOrEqual(40);
  expect(cornersOf(wild)!.length).toBeGreaterThan(12);
  // A tap, and a line there and back.
  expect(cornersOf([[5, 5], [6, 6], [7, 5]])).toBeUndefined();
  expect(cornersOf([...between([500, 500], [3500, 500]), ...between([3500, 500], [500, 500])])).toBeUndefined();
});

test("nothing is kept while there is nothing to see", () => {
  const outline = { points: [], colour: "", upright: true, thick: 6 };
  const nothing: Work[] = [{ solids: [] }, { outline }, { picture: {} }];
  expect(nothing.map(isSomething)).toEqual([false, false, false]);
  expect(isSomething({ picture: { src: "blob:1" } })).toBe(true);
});

test("what was kept comes back as it was", () => {
  const picture = again({ id: "a", name: "Flag", made: { picture: "p" } }, "blob:1");
  expect(picture).toMatchObject({ isKept: true, work: { picture: { id: "p", src: "blob:1" } } });
  expect(toStore({ ...picture, name: "  Old   flag " }, "p")).toEqual({ id: "a", name: "Old flag", made: { picture: "p" } });
  expect(freshName("My house", [{ name: "my house" }, { name: "My house 2" }])).toBe("My house 3");
});

test("one begins with the thing as it stands there", () => {
  const plain = { tree: "leafy", house: "house" };
  const blue = madeFrom({ thing: "dwelling", form: "", colour: "#4a6fa5" }, plain);
  expect(blue).toEqual({
    name: "My house",
    work: { form: { form: "house", colours: [{ part: "roof", word: "#4a6fa5" }], size: 100, tall: 100 } },
  });
  expect(madeFrom({ thing: "tall_plant", form: "", colour: "" }, { ...plain, tree: "palm" })?.name).toBe("My palms");
  // Many have no form of their own on the map.
  expect(madeFrom({ thing: "rock", form: "", colour: "" }, plain)?.name).toBe("My rock");
  expect(madeFrom({ thing: "way_out", form: "", colour: "" }, plain)).toBeUndefined();
  expect(madeFrom({ thing: { own: "a" }, form: "", colour: "" }, plain)).toBeUndefined();
});

test("the outlines to begin with can be stored", () => {
  for (const { name, points } of starts) {
    expect(points.length, name).toBeLessThanOrEqual(40);
    expect(points.flat().every((one) => Number.isInteger(one) && one >= 0 && one <= 4095), name).toBe(true);
  }
});
