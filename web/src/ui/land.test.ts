import { expect, test } from "vitest";
import { bridges, type Disc, gaps, spaced, sparse } from "./land";
import type { Spot } from "./map";

const along = (...line: [number, number][]): Disc[] => spaced(line.map(([x, y]) => ({ x, y })), 0.2).map((spot) => ({ ...spot, wide: 0.33 }));
const isLand = (land: readonly Disc[], x: number, y: number) => land.some((one) => Math.hypot(one.x - x, one.y - y) <= one.wide);

test("what ways go all the way around is land", () => {
  const ring = along([0, 0], [4, 0], [4, 3], [0, 3], [0, 0]);
  const more = gaps(ring);
  for (let x = 0; x <= 4; x += 0.1) for (let y = 0; y <= 3; y += 0.1) expect(isLand([...ring, ...more], x, y), `${x} ${y}`).toBe(true);
  // It grows nowhere to the outside.
  expect(more.every(({ x, y, wide }) => x - wide > -0.5 && x + wide < 4.5 && y - wide > -0.5 && y + wide < 3.5)).toBe(true);
  expect(more.length).toBeLessThan(60);
});

test("a narrow bay is land, and a wide one stays open", () => {
  const narrow = along([0, 0], [4, 0], [4, 1.4], [0, 1.4]);
  expect(isLand([...narrow, ...gaps(narrow)], 2, 0.7)).toBe(true);
  const wide = along([0, 0], [4, 0], [4, 4], [0, 4]);
  expect(isLand([...wide, ...gaps(wide)], 1, 2)).toBe(false);
});

test("two places far from each other stay two pieces of land", () => {
  expect(gaps([{ x: 0, y: 0, wide: 0.5 }, { x: 5, y: 0, wide: 0.5 }, { x: 0, y: 5, wide: 0.5 }])).toEqual([]);
  expect(gaps([])).toEqual([]);
});

test("a few places are one country, also where no way leads", () => {
  const spots = new Map([["inn", { x: 0, y: 0 }], ["pass", { x: 2.5, y: 0 }], ["mill", { x: 1, y: 2.4 }], ["far", { x: 40, y: 0 }]]);
  const [inn, pass, mill] = [...spots.values()] as [Spot, Spot, Spot];
  const reaches = (land: readonly Disc[], a: Spot, b: Spot) => spaced([a, b], 0.1).every(({ x, y }) => isLand(land, x, y));
  const more = bridges(spots, []);
  expect(reaches(more, inn, pass) && reaches(more, inn, mill)).toBe(true);
  // Not a web of land, and none to a place far away.
  expect(reaches(more, pass, mill)).toBe(false);
  expect(more.every(({ x }) => x < 3)).toBe(true);
  // A way brings its own.
  expect(bridges(spots, [["pass", "inn"], ["inn", "mill"]])).toEqual([]);
  expect(bridges(new Map(), [])).toEqual([]);
});

test("a map of any size takes no time", () => {
  const large = Array.from({ length: 4000 }, (_, i) => ({ x: (i % 80) * 0.9, y: Math.floor(i / 80) * 0.9, wide: 0.4 }));
  const from = performance.now();
  expect(gaps(large).length).toBeLessThan(4000);
  expect(performance.now() - from).toBeLessThan(500);
});

test("a wood brings land for all of its trees, with a few of them", () => {
  const wood = Array.from({ length: 600 }, (_, i) => ({ x: (i * 0.618) % 3, y: (i * 0.271) % 2 }));
  const few = sparse(wood);
  expect(few.length).toBeLessThan(80);
  for (const { x, y } of wood) expect(isLand(few.map((one) => ({ ...one, wide: 0.5 })), x, y)).toBe(true);
});
