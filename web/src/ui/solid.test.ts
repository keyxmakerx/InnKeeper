import { expect, test } from "vitest";
import { type Camera, toGround, toScreen, under } from "./camera";
import { inside, type Made, type Room, type Scenery, type Spot } from "./map";
import { cover } from "./land";
import { batches, ears, plate, rings, shape } from "./solid";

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

test("the nearest thing within reach is the one under a finger, the last drawn if two are as near", () => {
  const things = [{ id: "a", x: 10, y: 10 }, { id: "b", x: 30, y: 10 }, { id: "c", x: 30, y: 10 }];
  const at = (x: number, y: number) => under(things, { x, y }, (one) => one)?.id;
  expect(at(12, 10)).toBe("a");
  expect(at(26, 10)).toBe("c");
  expect(at(30, 34)).toBe("c");
  expect(at(30, 35)).toBeUndefined();
  expect(under([], { x: 0, y: 0 }, (one: { x: number; y: number }) => one)).toBeUndefined();
});

test("an outline with a bay is cut into triangles that cover just that", () => {
  const bay = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 2, y: 1 }, { x: 0, y: 4 }];
  const all = ears(bay).reduce((sum, [a, b, c]) => sum + ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2, 0);
  expect(ears(bay)).toHaveLength(3);
  expect(all).toBeCloseTo(10);
  // One that crosses itself, or has too few corners, still comes to an end.
  expect(ears([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 0 }, { x: 0, y: 2 }]).length).toBeLessThanOrEqual(2);
  expect(ears([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
});

test("land lies under all of some ground, without a gap", () => {
  const lake: Room = { id: "lake", x: 0, y: 0, wide: 3, deep: 2, ground: "water", edges: [[{ x: 0, y: 1 }, { x: 1.4, y: 0 }, { x: 3, y: 0.7 }, { x: 2.1, y: 2 }, { x: 1.2, y: 1.3 }]] };
  const circles = cover(lake);
  // Drawn with nine corners, a circle covers a little less than it is wide.
  const least = Math.cos(Math.PI / 9);
  for (let x = 0; x <= 3; x += 0.05) for (let y = 0; y <= 2; y += 0.05) if (inside(lake, { x, y })) expect(circles.some(([spot, wide]) => Math.hypot(spot.x - x, spot.y - y) <= wide * least), `${x} ${y}`).toBe(true);
});

test("land under very much ground stays a small drawing, and lies under every piece", () => {
  const land = (rooms: Room[]) => shape({ places: [], ways: [], scenery: [], rooms }, false, "land");
  /** Many corners, close to each other. */
  const star = (id: number, ground: "water" | "building"): Room => {
    const edge = Array.from({ length: 300 }, (_, index) => ({ x: (id % 20) + Math.cos(index * 1.57) * 0.4, y: Math.floor(id / 20) + Math.sin(index * 1.57) * 0.4 }));
    return { id: `${id}`, x: (id % 20) - 0.4, y: Math.floor(id / 20) - 0.4, wide: 0.8, deep: 0.8, ground, edges: [edge] };
  };
  const some = (count: number, ground: "water" | "building" = "water") => Array.from({ length: count }, (_, index) => star(index, ground));
  const many = some(40);
  expect(many.reduce((sum, one) => sum + cover(one).length, 0)).toBeGreaterThan(8000);
  const drawn = land(many);
  // 4,000 circles have at most 32 triangles each.
  expect(drawn.length / 27).toBeLessThanOrEqual(4000 * 32);
  const liesAt = (x: number, y: number) => drawn.some((_, at) => at % 9 === 0 && Math.hypot(drawn[at]! - x, drawn[at + 1]! - y) < 0.5);
  expect(liesAt(19, 1)).toBe(true);
  // 240 corners of something upright have at most three triangles each.
  const [flat, high] = [land(some(1)).length / 27, land(some(1, "building")).length / 27];
  expect(high - flat).toBeLessThanOrEqual(720);
  // One piece is as it always was.
  expect(flat).toBeGreaterThan(cover(many[0]!).length * 7);
});

test("land and things apart are the same as both together", () => {
  const world = {
    places: [{ id: "inn", x: 0, y: 0, building: "house" as const }],
    ways: [[{ x: 0.5, y: 0 }, { x: 0.7, y: 0 }]],
    scenery: [{ id: "a", kind: "hill" as const, x: 2, y: 1 }, { id: "b", kind: "rock" as const, x: 1, y: 1, sown: true }],
  };
  const all = shape(world, false);
  expect([...shape(world, false, "land"), ...shape(world, false, "things")]).toEqual([...all]);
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

test("what was cut out of a sheet stands or lies, and every side faces away from it", () => {
  const outline = [{ x: -50, y: 0 }, { x: -50, y: -100 }, { x: 50, y: -100 }, { x: 0, y: -40 }, { x: 50, y: 0 }];
  for (const upright of [true, false]) for (const drawn of [outline, [...outline].reverse()]) {
    const made: Made = { outline: drawn, colour: "roof", upright, thick: 10 };
    const mesh = batches({ places: [], ways: [], scenery: [{ id: "own", kind: "other", x: 0, y: 0, made }] }, false)[0]!.mesh;
    const corners = Array.from({ length: mesh.length / 9 }, (_, at) => [...mesh.slice(at * 9, at * 9 + 6)] as [number, number, number, number, number, number]);
    const reach = (axis: 0 | 1 | 2) => Math.max(...corners.map((one) => one[axis])) - Math.min(...corners.map((one) => one[axis]));
    expect([reach(0), reach(1), reach(2)].map((one) => Math.round(one * 1000))).toEqual(upright ? [300, 30, 300] : [300, 300, 30]);
    expect(Math.min(...corners.map((one) => one[2]))).toBeCloseTo(0);
    // The front of one that stands, and the top of one that lies.
    const face = corners.filter((one) => one[upright ? 4 : 5] > 0.99);
    expect(face).toHaveLength(9);
    const edge = Math.max(...corners.map((one) => one[upright ? 1 : 2]));
    for (const one of face) expect(one[upright ? 1 : 2]).toBeCloseTo(edge);
    // The long straight edge is on the left.
    expect(corners.filter((one) => one[3] < -0.99).every((one) => Math.abs(one[0] + 0.15) < 0.001)).toBe(true);
    expect(corners.filter((one) => one[3] < -0.99)).toHaveLength(6);
  }
  expect(plate({ outline: [], colour: "", upright: true, thick: 0 })).toEqual([]);
});

test("a thing can be taller than it was built, and no wider", () => {
  const solids = [{ solid: "block", at: [0, 0, 0], size: [100, 100, 100], turn: [0, 0, 30], colour: "wall", main: true }] as const;
  const top = (made: Made, axis: number) => Math.max(...batches({ places: [], ways: [], scenery: [{ id: "own", kind: "other", x: 0, y: 0, made }] }, false)[0]!.mesh.filter((_, index) => index % 9 === axis));
  expect(top({ solids, tall: 2 }, 2)).toBeCloseTo(top({ solids }, 2) * 2);
  expect(top({ solids, tall: 2 }, 0)).toBeCloseTo(top({ solids }, 0));
});

test("a line that crosses itself is filled on both sides of the crossing", () => {
  const area = (ring: readonly Spot[]) => ring.reduce((sum, a, index) => { const b = ring[(index + 1) % ring.length]!; return sum + a.x * b.y - b.x * a.y; }, 0) / 2;
  const all = (parts: readonly (readonly Spot[])[]) => parts.reduce((sum, ring) => sum + Math.abs(area(ring)), 0);
  const bow = [{ x: -50, y: -50 }, { x: 50, y: 0 }, { x: 50, y: -50 }, { x: -50, y: 0 }];
  expect(rings(bow).map((ring) => Math.abs(area(ring)))).toEqual([1250, 1250]);
  // A small knot at a corner, as fingers make them. It crosses twice.
  const knot = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: -10, y: -100 }, { x: -10, y: -90 }, { x: 0, y: -110 }];
  const parts = rings(knot);
  expect(parts).toHaveLength(3);
  expect(all(parts.flatMap((ring) => ears(area(ring) < 0 ? [...ring].reverse() : ring)))).toBeCloseTo(all(parts));
  // It goes twice through one corner, or a corner lies on a side.
  const middle = { x: 0, y: -25 };
  expect(rings([bow[0]!, middle, bow[1]!, bow[2]!, middle, bow[3]!]).map((ring) => Math.abs(area(ring)))).toEqual([1250, 1250]);
  expect(all(rings([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: 50, y: 0 }, { x: 0, y: -100 }]))).toBeCloseTo(5000);
  // Most lines do not cross themselves.
  expect(rings(bow.slice(0, 3))).toEqual([bow.slice(0, 3)]);
  const front = plate({ outline: bow, colour: "roof", upright: true, thick: 10 }).filter(({ corners }) => corners.length === 3 && corners.every(([, , deep]) => deep === 5));
  expect(all(front.map(({ corners }) => corners.map(([x, y]) => ({ x, y }))))).toBeCloseTo(2500);
});
