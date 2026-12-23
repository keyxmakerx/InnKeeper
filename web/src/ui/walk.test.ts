import { expect, test } from "vitest";
import type { Spot, Way } from "./map";
import { onTheWay, route } from "./walk";

const spots = new Map<string, Spot>([["inn", { x: 0, y: 0 }], ["yard", { x: 1, y: 0 }], ["wood", { x: 1, y: 1 }], ["isle", { x: 5, y: 5 }]]);
const ways: Way[] = [["inn", "yard"], ["wood", "yard"]];

test("people keep to the ways, and go straight where there is none", () => {
  expect(route("inn", "wood", ways)).toEqual(["inn", "yard", "wood"]);
  expect(route("inn", "isle", ways)).toEqual(["inn", "isle"]);
  expect(route("inn", "inn", ways)).toEqual(["inn"]);
});

test("a walk begins at one place and ends at the other, and nobody jumps", () => {
  const at = (done: number) => onTheWay("inn", "wood", done, spots, ways)!;
  expect(at(0)).toMatchObject({ x: 0, y: 0 });
  expect(at(0.5)).toMatchObject({ x: 1, y: 0 });
  expect(at(1)).toMatchObject({ x: 1, y: 1 });
  expect(at(7)).toMatchObject({ x: 1, y: 1 });
  for (let step = 0; step < 100; step++) {
    const [a, b] = [at(step / 100), at((step + 1) / 100)];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.05);
  }
});

test("a place that is not on the map gives nothing away", () => {
  expect(onTheWay("inn", "crypt", 0.5, spots, ways)).toBeUndefined();
});
