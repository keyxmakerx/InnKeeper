import { expect, test } from "vitest";
import { flat, recipes, type Solid, sides } from "./map-things";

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
