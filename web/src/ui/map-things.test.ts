import { expect, test } from "vitest";
import { flat, recipes, sides } from "./map-things";

test.each(Object.entries(recipes))("%s has every look from one recipe", (_, recipe) => {
  for (const { d } of flat(recipe)) expect(d).not.toMatch(/NaN|undefined/);
  const [plain, rich] = [sides(recipe, false), sides(recipe, true)];
  expect(plain.length).toBeGreaterThan(0);
  expect(plain.length).toBeLessThan(rich.length);
  // Seen from outside, every side turns the same way: its front looks away from the middle of its part, or the light is wrong.
  for (const { corners } of rich) {
    expect(corners.length).toBeGreaterThan(2);
    expect(corners.flat().every(Number.isFinite)).toBe(true);
    expect(Math.min(...corners.map(([, , high]) => high))).toBeGreaterThanOrEqual(0);
  }
  const top = rich.flatMap(({ corners }) => corners.map(([, , high]) => high));
  expect(Math.max(...top)).toBeLessThan(0.6);
});

test("a part that lies in front is drawn last", () => {
  const roles = flat(recipes.house).map((one) => one.role);
  expect(roles.lastIndexOf("lamp")).toBeGreaterThan(roles.indexOf("wall"));
});
