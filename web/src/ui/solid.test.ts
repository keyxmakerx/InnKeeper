import { expect, test } from "vitest";
import type { Made, Scenery } from "./map";
import { batches, type Camera, shape, toGround, toScreen } from "./solid";

const camera: Camera = { middle: { x: 2, y: -1 }, scale: 120, turn: 0.7, width: 411, height: 620 };

test("a finger finds the point of the ground that is drawn under it", () => {
  for (const spot of [{ x: 2, y: -1 }, { x: 0.5, y: 0.2 }, { x: 3.4, y: -2 }]) {
    const back = toGround(camera, toScreen(camera, spot));
    expect(back.x).toBeCloseTo(spot.x, 6);
    expect(back.y).toBeCloseTo(spot.y, 6);
  }
  expect(toScreen(camera, camera.middle)).toMatchObject({ x: 205.5, y: 310 });
});

test("what is high is drawn higher, and what is far is smaller", () => {
  const still = { ...camera, turn: 0 };
  expect(toScreen(still, camera.middle, 0.5).y).toBeLessThan(310);
  const wide = (y: number) => toScreen(still, { x: 3, y }).x - toScreen(still, { x: 2, y }).x;
  expect(wide(-3)).toBeLessThan(wide(1));
});

test("a hundred places stay a small drawing", () => {
  const places = Array.from({ length: 100 }, (_, index) => ({ id: `p${index}`, x: index % 10, y: Math.floor(index / 10), building: "house" as const }));
  const all = shape({ places, ways: [], scenery: [] }, true);
  expect(all.length % 27).toBe(0);
  expect(all.length / 27).toBeLessThan(20_000);
  expect(all.every(Number.isFinite)).toBe(true);
});

test("a colour that nobody knows is the one of a wall", () => {
  const drawn = (colour: string) => {
    const made: Made = { solids: [{ solid: "block", at: [0, 0, 0], size: [100, 100, 100], turn: [0, 0, 0], colour, main: true }] };
    const scenery: Scenery[] = [{ id: "own", kind: "well", x: 1, y: 1, made }];
    return batches({ places: [], ways: [], scenery }, true).map(({ mesh }) => [...mesh]);
  };
  expect(drawn("wall")).toHaveLength(1);
  for (const colour of ["constructor", "#ff", "plaid"]) expect(drawn(colour)).toEqual(drawn("wall"));
  expect(drawn("#8a5cd1")).not.toEqual(drawn("wall"));
});
