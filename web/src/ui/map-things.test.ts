import { expect, test } from "vitest";
import { catalogue, entryOf, flat, frameOf, recipeFor, recipes, type Solid, sides, usualFor } from "./map-things";

test.each(Object.entries(recipes))("%s has every look from one recipe", (_, recipe) => {
  for (const { d } of flat(recipe)) expect(d).not.toMatch(/NaN|undefined/);
  const [plain, rich] = [sides(recipe, false), sides(recipe, true)];
  expect(plain.length).toBeGreaterThan(0);
  expect(plain.length).toBeLessThan(rich.length);
  for (const { corners } of rich) {
    expect(corners.length).toBeGreaterThan(2);
    expect(Math.min(...corners.map(([, up]) => up))).toBeGreaterThanOrEqual(0);
  }
});

test("what lies in front is drawn last", () => {
  const colours = flat(recipes.house).map((one) => one.colour);
  expect(colours.lastIndexOf("lamp")).toBeGreaterThan(colours.indexOf("wall"));
});

const beam: Solid = { solid: "block", at: [0, 0, 0], size: [10, 100, 10], turn: [0, 0, 90], colour: "trunk", main: false };
test("a beam that is laid down is wide and low", () => {
  const all = sides([beam], true).flatMap(({ corners }) => corners);
  expect(Math.max(...all.map(([x]) => x)) - Math.min(...all.map(([x]) => x))).toBeCloseTo(100);
  expect(Math.max(...all.map(([, up]) => up)) - Math.min(...all.map(([, up]) => up))).toBeCloseTo(10);
  expect(flat([beam])[0]!.d.split("L")).toHaveLength(4);
});

test("a thing without a main part still shows in plain three dimensions", () => {
  expect(sides([beam], false).length).toBeGreaterThan(0);
});

test("there are thirty things, each with its own shapes and name, and enough for either theme", () => {
  expect(catalogue.map((one) => one.id).sort()).toEqual(Object.keys(recipes).sort());
  expect(new Set(catalogue.map((one) => one.name)).size).toBe(30);
  for (const theme of ["country", "city"] as const) expect(catalogue.filter((one) => one.in.includes(theme)).length).toBeGreaterThan(15);
  // The colour that somebody picks has to change something.
  for (const { id, tint } of catalogue) expect(recipes[id].some((one) => one.colour === tint), id).toBe(true);
});

test("a thing is found by its id or its name, and an unknown word finds none", () => {
  expect(entryOf("lamp")?.id).toBe("lamp");
  expect(entryOf("Street Lamps")?.id).toBe("lamp");
  for (const word of [undefined, "", "constructor", "__proto__", "dragon", "漢字"]) expect(entryOf(word)).toBeUndefined();
});

test("a part without a form is what is usual in the theme", () => {
  expect([usualFor("vehicle", true), usualFor("vehicle", false)]).toEqual(["car", "cart"]);
  expect(usualFor("constructor", true)).toBeUndefined();
  const look = { tree: "palm", house: "block" } as const;
  expect(recipeFor({ kind: "trees" }, look)).toBeUndefined();
  expect(recipeFor({ kind: "house" }, look)?.id).toBe("block");
  expect(recipeFor({ kind: "house", form: "flat" }, look)).toBeUndefined();
  expect(recipeFor({ kind: "house", form: "barn" }, look)?.id).toBe("barn");
  expect(recipeFor({ kind: "bush", form: "flowers" }, look)?.id).toBe("flowers");
});

test("parts of one colour share a path only when nothing lies between them", () => {
  const at = (x: number, front: number, colour: string): Solid => ({ solid: "block", at: [x, 0, front], size: [10, 10, 2], turn: [0, 0, 0], colour, main: true });
  expect(flat([at(0, 0, "wall"), at(40, 1, "wall"), at(40, 9, "roof")]).map((one) => one.colour)).toEqual(["wall", "roof"]);
  expect(flat([at(0, 0, "wall"), at(0, 5, "roof"), at(3, 9, "wall")]).map((one) => one.colour)).toEqual(["wall", "roof", "wall"]);
});

test.each(Object.entries(recipes))("the picture of %s has all of it", (_, recipe) => {
  const [x, y, wide, tall] = frameOf(recipe).split(" ").map(Number) as [number, number, number, number];
  for (const [right, up] of sides(recipe, true).flatMap(({ corners }) => corners)) {
    expect(right >= x && right <= x + wide && -up >= y && -up <= y + tall).toBe(true);
  }
});
