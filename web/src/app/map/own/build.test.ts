import { expect, test } from "vitest";
import type { MapSolid } from "../../../protocol/MapSolid";
import { flat, recipes } from "../../../ui/map-things";
import { added, behindFirst, boxAround, boxOf, copied, dragged, drawn, frame, kinds, leaning, leant, measured, sized, withMain } from "./build";

const block = added("block");

test("a roof lands on what is picked, and is a little wider", () => {
  const roof = added("roof", measured(block, 0, 120));
  expect(boxOf(roof).low[1]).toBe(50);
  expect(roof.size[0]).toBe(139);
  expect(roof.at).toEqual([0, 50, 0]);
  // Something else keeps its size, and nothing begins in the ground.
  for (const { solid } of kinds) {
    expect(boxOf(added(solid)).low[1]).toBeCloseTo(0);
    expect(boxOf(added(solid, block)).low[1]).toBeCloseTo(50);
  }
  expect(added("block", block).size).toEqual(block.size);
});

test("what is dragged follows the finger, snaps to the others and stays above the ground", () => {
  const ball = added("ball", block);
  expect(dragged(ball, "front", 11, 20, []).at).toEqual([11, 70, 0]);
  expect(dragged(ball, "side", 30, 20, []).at).toEqual([0, 70, 30]);
  // Up on the screen is away from whoever looks down on it.
  expect(dragged(ball, "above", 30, 40, []).at).toEqual([30, 50, -40]);
  expect(dragged(ball, "front", 50, -500, []).at).toEqual([50, 0, 0]);
  expect(dragged(ball, "front", 5000, 5000, []).at).toEqual([180, 360, 0]);
  // Three from the middle, and two over the block.
  expect(dragged({ ...ball, at: [0, 0, 0] }, "front", 3, 52, [block]).at).toEqual([0, 50, 0]);
  // Its right edge comes near the block's.
  expect(dragged(ball, "front", 12, 0, [block]).at[0]).toBe(15);
});

test("it grows to both sides and up, and what is round stays round", () => {
  expect(sized(block, "front", 100, 80)).toMatchObject({ at: [0, 0, 0], size: [100, 80, 60] });
  expect(sized(block, "side", 100, 80).size).toEqual([70, 80, 100]);
  expect(sized(block, "above", 100, 80).size).toEqual([100, 50, 80]);
  const pillar = added("cylinder");
  expect(sized(pillar, "front", 52, 70).size).toEqual([52, 70, 52]);
  expect(sized(pillar, "above", 52, 26).size).toEqual([52, 70, 26]);
  expect(sized(block, "front", -5, 9000).size).toEqual([2, 400, 60]);
});

test("what leans keeps its middle, or stands on the ground", () => {
  const high = { ...added("block"), at: [0, 100, 0] as MapSolid["at"] };
  for (const view of ["front", "side", "above"] as const) {
    const turned = leant(high, view, 90);
    expect(leaning(turned, view)).toBe(90);
    const [before, after] = [boxOf(high), boxOf(turned)];
    for (const axis of [0, 1, 2]) expect((after.low[axis]! + after.high[axis]!) / 2).toBeCloseTo((before.low[axis]! + before.high[axis]!) / 2, 0);
  }
  const post = measured(added("cylinder"), 1, 10);
  expect(boxOf(leant(post, "front", 90)).low[1]).toBeCloseTo(0);
  expect(leaning({ ...block, turn: [0, 0, 315] }, "front")).toBe(-45);
});

test("one more stands beside the first, on the other side where there is no room", () => {
  expect(copied(block).at[0]).toBe(74);
  expect(copied({ ...block, at: [165, 0, 0] }).at[0]).toBe(91);
});

test("from the front a thing looks as it does on the map", () => {
  const house = recipes.house.map((one) => ({ ...one, at: [...one.at], size: [...one.size], turn: [...one.turn] }) as MapSolid);
  const paths = behindFirst(house, "front").map((index) => drawn(house[index]!, "front"));
  expect(paths.join("")).toBe(flat(recipes.house).map(({ d }) => d).join(""));
  const [wall] = house as [MapSolid];
  expect(frame(wall, "front")).toEqual({ x: -50, y: -50, wide: 100, high: 50 });
  expect(frame(wall, "above")).toEqual({ x: -50, y: -36.5, wide: 100, high: 73 });
  expect(frame(wall, "side")).toEqual({ x: -36.5, y: -50, wide: 73, high: 50 });
  // Looking from the left, the front is on the right. From above, it is below.
  const door = house[3]!;
  expect(frame(door, "side").x).toBeGreaterThan(30);
  expect(frame(door, "above").y).toBeGreaterThan(30);
  expect(boxAround(house).high[1]).toBe(100);
});

test("the plain look draws the three largest", () => {
  const main = withMain([added("ball"), block, added("roof"), added("disc"), added("dome")]);
  expect(main.filter((one) => one.main).map(({ solid }) => solid)).toEqual(["block", "roof", "dome"]);
});
