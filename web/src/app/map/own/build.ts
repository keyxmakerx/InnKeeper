import type { MapSolid } from "../../../protocol/MapSolid";
import type { MapSolidKind } from "../../../protocol/MapSolidKind";
import { around, flat, type P, sides, type Solid, turned } from "../../../ui/map-things";

/** From where one looks at a thing while building it. */
export type View = "front" | "side" | "above";
/** Which of the three numbers runs to the right, and which one up. */
const AXES = { front: [0, 1], side: [2, 1], above: [0, 2] } as const;
type Three = [number, number, number];

export const kinds: readonly { solid: MapSolidKind; label: string }[] = [
  { solid: "block", label: "Block" },
  { solid: "roof", label: "Roof" },
  { solid: "cylinder", label: "Pillar" },
  { solid: "cone", label: "Cone" },
  { solid: "dome", label: "Dome" },
  { solid: "ball", label: "Ball" },
  { solid: "disc", label: "Plate" },
];
export const nameOf = (kind: MapSolidKind) => kinds.find(({ solid }) => solid === kind)!.label;

/** So many solids one thing can have. */
export const MOST = 24;
/** The largest number that is stored, and how far one can build. 100 is as wide as a usual thing. */
const FAR = 400;
const REACH = 200;

const USUAL: Record<MapSolidKind, { size: Three; colour: string }> = {
  block: { size: [70, 50, 60], colour: "wall" },
  roof: { size: [84, 34, 74], colour: "roof" },
  cylinder: { size: [26, 70, 26], colour: "stone" },
  cone: { size: [60, 50, 60], colour: "roof" },
  dome: { size: [60, 34, 60], colour: "leaf" },
  ball: { size: [40, 40, 40], colour: "lamp" },
  disc: { size: [80, 4, 80], colour: "stone" },
};
const isRound = ({ solid }: Pick<MapSolid, "solid">) => solid !== "block" && solid !== "roof";
const whole = (value: number, least: number, most: number) =>
  Math.round(Math.max(least, Math.min(most, value)));

export interface Box {
  low: Three;
  high: Three;
}
/** How far it reaches each way, however it leans. */
export function boxOf(solid: Solid): Box {
  const corners = sides([solid], true, 20).flatMap((side) => side.corners);
  const reach = (pick: typeof Math.min) => [0, 1, 2].map((axis) => pick(...corners.map((one) => one[axis]!))) as Three;
  return { low: reach(Math.min), high: reach(Math.max) };
}
export function boxAround(solids: readonly Solid[]): Box {
  const boxes = solids.map(boxOf);
  const reach = (side: "low" | "high", pick: typeof Math.min) =>
    [0, 1, 2].map((axis) => pick(...boxes.map((one) => one[side][axis]!))) as Three;
  return { low: reach("low", Math.min), high: reach("high", Math.max) };
}

/** Moved by so much, as far as there is room, and never into the ground. */
function shifted(solid: MapSolid, by: readonly number[]): MapSolid {
  const { low, high } = boxOf(solid);
  const at = solid.at.map((one, axis) => {
    const least = axis === 1 ? -low[1] : Math.min(0, -REACH - low[axis]!);
    const most = Math.max(least, axis === 1 ? 2 * REACH - high[1] : Math.max(0, REACH - high[axis]!));
    return whole(one + Math.max(least, Math.min(most, by[axis]!)), -FAR, FAR);
  }) as Three;
  return { ...solid, at };
}

/** A new one. It lands on what is picked, so that a block and a roof become a house. */
export function added(solid: MapSolidKind, on?: MapSolid): MapSolid {
  const { size: usual, colour } = USUAL[solid];
  const base = { solid, turn: [0, 0, 0] as Three, colour, main: false };
  if (!on) return { ...base, at: [0, 0, 0], size: [...usual] };
  const { low, high } = boxOf(on);
  const [wide, deep] = [high[0] - low[0], high[2] - low[2]];
  const covers = ["roof", "cone", "dome", "disc"].includes(solid);
  const over = covers ? Math.max(wide, 10) * 1.16 : usual[0];
  const size: Three = covers
    ? [whole(over, 1, FAR), whole(usual[1] * Math.min(1.6, Math.max(0.4, wide / 70)), 1, FAR), whole(isRound({ solid }) ? over : Math.max(deep, 10) * 1.2, 1, FAR)]
    : [...usual];
  return shifted({ ...base, size, at: [whole((low[0] + high[0]) / 2, -FAR, FAR), whole(high[1], 0, FAR), whole((low[2] + high[2]) / 2, -FAR, FAR)] }, [0, 0, 0]);
}

/** The same once more, beside it. */
export function copied(solid: MapSolid): MapSolid {
  const { low, high } = boxOf(solid);
  const by = high[0] - low[0] + 4;
  const right = shifted(solid, [by, 0, 0]);
  return right.at[0] === solid.at[0] ? shifted(solid, [-by, 0, 0]) : right;
}

/** How near an edge has to come to another before it jumps there. */
const NEAR = 4;
/** Dragged this far to the right and up, as seen from there. It snaps to the edges and middles of the others. */
export function dragged(solid: MapSolid, view: View, right: number, up: number, others: readonly MapSolid[] = []): MapSolid {
  const [across, along] = AXES[view];
  const by = [0, 0, 0];
  by[across] = right;
  by[along] = view === "above" ? -up : up;
  const box = boxOf(solid);
  const boxes = others.map(boxOf);
  for (const axis of [across, along]) {
    const lines = (one: Box) => [one.low[axis]!, (one.low[axis]! + one.high[axis]!) / 2, one.high[axis]!];
    // Heights meet at the edges, the rest also in the middle, and in the middle of it all.
    const rests = axis === 1 ? [0, ...boxes.flatMap((one) => [one.low[1], one.high[1]])] : [0, ...boxes.flatMap(lines)];
    const mine = axis === 1 ? [box.low[1], box.high[1]] : lines(box);
    const steps = rests.flatMap((rest) => mine.map((line) => rest - line - by[axis]!));
    const least = steps.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a), Infinity);
    if (Math.abs(least) <= NEAR) by[axis]! += least;
  }
  return shifted(solid, by);
}

/** As wide and as tall as that, seen from there. It grows to both sides, and up from its foot. */
export function sized(solid: MapSolid, view: View, wide: number, high: number): MapSolid {
  const [across, along] = AXES[view];
  const size: Three = [...solid.size];
  size[across] = whole(wide, 2, REACH * 2);
  size[along] = whole(high, 2, REACH * 2);
  // What is round stays round.
  if (isRound(solid) && view !== "above") {
    const other = across === 0 ? 2 : 0;
    size[other] = whole((solid.size[other] * size[across]) / solid.size[across], 2, REACH * 2);
  }
  return shifted({ ...solid, size }, [0, 0, 0]);
}
/** One of its three measures. */
export function measured(solid: MapSolid, axis: 0 | 1 | 2, value: number): MapSolid {
  const size: Three = [...solid.size];
  size[axis] = whole(value, 1, FAR);
  return shifted({ ...solid, size }, [0, 0, 0]);
}

const TURNS = { front: 2, side: 0, above: 1 } as const;
/** How much it leans, seen from there. */
export const leaning = (solid: MapSolid, view: View): number => {
  const degrees = solid.turn[TURNS[view]];
  return degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees;
};
/** Turned around its middle, which stays where it is. */
export function leant(solid: MapSolid, view: View, degrees: number): MapSolid {
  const turn: Three = [...solid.turn];
  turn[TURNS[view]] = whole(degrees, -180, 180);
  const middle: P = [0, solid.size[1] / 2, 0];
  const before = turned(solid.turn, solid.at)(middle);
  const after = turned(turn, solid.at)(middle);
  const at = solid.at.map((one, axis) => whole(one + before[axis]! - after[axis]!, -FAR, FAR)) as Three;
  return shifted({ ...solid, turn, at }, [0, 0, 0]);
}

/** One solid as it is drawn from there: to the right, and down. */
export function drawn(solid: MapSolid, view: View): string {
  if (view === "front") return flat([solid])[0]!.d;
  const [across, along] = AXES[view];
  const corners = sides([solid], true, 20).flatMap((side) => side.corners);
  return around(corners.map((one): P => [one[across]!, view === "above" ? -one[2] : one[along]!, 0]));
}
/** Where they are in the list, those behind first. */
export function behindFirst(solids: readonly MapSolid[], view: View): number[] {
  const near = ({ at, size }: MapSolid) =>
    view === "front" ? at[2] + size[2] / 2 : view === "side" ? size[0] / 2 - at[0] : at[1] + size[1];
  const all = solids.map((one, index) => [near(one), index] as const);
  return all.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, index]) => index);
}
/** What it covers from there: left, top, and how wide and high. */
export function frame(solid: MapSolid, view: View): { x: number; y: number; wide: number; high: number } {
  const [across, along] = AXES[view];
  const { low, high } = boxOf(solid);
  const [wide, tall] = [high[across] - low[across], high[along] - low[along]];
  return { x: low[across], y: view === "above" ? low[2] : -high[along], wide, high: tall };
}

/** Marks the largest few, by which one knows the thing. The plain look draws only those. */
export function withMain(solids: readonly MapSolid[]): MapSolid[] {
  const large = ({ size: [wide, tall, deep] }: MapSolid) => wide * tall * deep;
  const main = new Set([...solids].sort((a, b) => large(b) - large(a)).slice(0, 3));
  return solids.map((one) => ({ ...one, main: main.has(one) }));
}
