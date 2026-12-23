import type { MapItem } from "../../../engine/types/MapItem";
import type { MapMade } from "../../../protocol/MapMade";
import type { MapOwnThing } from "../../../protocol/MapOwnThing";
import type { MapPoint } from "../../../protocol/MapPoint";
import type { MapThingKind } from "../../../protocol/MapThingKind";
import { lookOf } from "../../../ui/ground";
import type { Scenery } from "../../../ui/map";
import { type Paint, paints, trees } from "../../../ui/map-themes";
import { entryOf, recipes, usualFor } from "../../../ui/map-things";
import { type ThingOffer, things } from "../things";
import { withMain } from "./build";

export type Form = Extract<MapMade, { form: unknown }>["form"];
export type Outline = Extract<MapMade, { outline: unknown }>["outline"];
export type Solids = Extract<MapMade, { solids: unknown }>["solids"];
/** A picture is only stored once somebody keeps it, so until then it has no id. */
export interface Picture {
  id?: string;
  bytes?: Uint8Array<ArrayBuffer>;
  src?: string | undefined;
}
export type Work = Exclude<MapMade, { picture: unknown }> | { picture: Picture };

/** A thing of one's own while somebody makes it. Nothing of it is stored before they keep it. */
export interface Making {
  id: string;
  name: string;
  work: Work;
  /** It was kept before, and all that stand on the maps change with it. */
  isKept: boolean;
  /** What becomes one of these. Otherwise a new one is put on the map, or a new sign. */
  where?: MapItem | "new" | "sign" | undefined;
}

/** How it looks so far. */
export const seen = (work: Work): Partial<Scenery> => {
  if (!("picture" in work)) return lookOf(work);
  return work.picture.src ? { made: { src: work.picture.src } } : {};
};

export const again = ({ id, name, made }: MapOwnThing, src?: string): Making => ({
  id,
  name,
  isKept: true,
  work: "picture" in made ? { picture: { id: made.picture, src } } : made,
});

/** Whether there is anything to keep yet. */
export function isSomething(work: Work): boolean {
  if ("solids" in work) return work.solids.length > 0;
  if ("outline" in work) return work.outline.points.length > 2;
  return "picture" in work ? work.picture.src !== undefined : true;
}

/** What is stored of it. `picture` is the id under which the picture was kept. */
export function toStore({ id, name, work }: Making, picture = ""): MapOwnThing {
  const made: MapMade =
    "picture" in work ? { picture } : "solids" in work ? { solids: withMain(work.solids) } : work;
  return { id, name: name.trim().split(/\s+/).join(" "), made };
}

export function freshName(name: string, own: readonly { name: string }[]): string {
  const isTaken = (one: string) => own.some((other) => other.name.toLowerCase() === one.toLowerCase());
  if (!isTaken(name)) return name;
  let number = 2;
  while (isTaken(`${name} ${number}`)) number += 1;
  return `${name} ${number}`;
}

/** What the map calls a thing of the app's, to begin from it. */
export const formOf = ({ form, thing }: Pick<ThingOffer, "form" | "thing">, theme: { tree: string; house: string }): string =>
  form || (thing === "tall_plant" ? theme.tree : thing === "dwelling" ? theme.house : "");

/** To begin with one that stands on a map. Undefined for what has no form that could be changed. */
export function madeFrom(
  { thing, form, colour }: { thing: MapThingKind; form: string; colour: string },
  theme: { tree: string; house: string },
): { name: string; work: Work } | undefined {
  if (typeof thing !== "string") return undefined;
  // As it is drawn, also where only the theme says what that is.
  const begun = formOf({ thing, form }, theme) || usualFor(thing, theme.house === "block");
  const label = things.find((one) => one.form === begun)?.label ?? entryOf(begun)?.name;
  if (!begun || !label) return undefined;
  const [main] = rolesOf(begun);
  const colours = colour ? [{ part: main!.role, word: colour }] : [];
  return { name: `My ${label.toLowerCase()}`, work: { form: { form: begun, colours, size: 100, tall: 100 } } };
}

const ROLES: Partial<Record<keyof Paint, string>> = {
  wall: "Light parts",
  roof: "Roof",
  leaf: "Leaves",
  dark: "Shaded leaves",
  trunk: "Dark parts",
  stone: "Stone",
  lamp: "Glowing parts",
  water: "Glass and water",
  way: "Boards",
};
/** Which colours a thing of the app's has, the one that shows most first. */
export function rolesOf(form: string): { role: keyof Paint; label: string }[] {
  const entry = entryOf(form);
  if (!entry) return [{ role: trees.some((one) => one === form) ? "leaf" : "roof", label: "Main colour" }];
  const words = new Set([entry.tint, ...recipes[entry.id].map(({ colour }) => colour)]);
  return paints
    .filter((one) => words.has(one))
    .sort((a, b) => Number(b === entry.tint) - Number(a === entry.tint))
    .map((role) => ({ role, label: role === entry.tint ? "Main colour" : (ROLES[role] ?? role) }));
}
/** One that is drawn by hand has no height of its own. */
export const hasHeight = (form: string) => entryOf(form) !== undefined;

/** The solids that a changed thing is made of, to go on building with them. */
export function apart({ form }: { form: Form }): Solids | undefined {
  const { made, size = 1 } = lookOf({ form });
  if (!made || !("solids" in made)) return undefined;
  const { solids, tall = 1 } = made;
  const whole = (value: number, by: number, least: number) =>
    Math.max(least, Math.min(400, Math.round(value * by)));
  return solids.map(({ at: [x, up, front], size: [wide, high, deep], ...rest }) => ({
    ...rest,
    turn: [...rest.turn] as [number, number, number],
    at: [whole(x, size, -400), whole(up, size * tall, -400), whole(front, size, -400)],
    // Something that leans keeps its form, and only moves up.
    size: [whole(wide, size, 1), whole(high, rest.turn.some(Boolean) ? size : size * tall, 1), whole(deep, size, 1)],
  }));
}

/** How far a point lies from the line between two others. */
function off([x, y]: MapPoint, [ax, ay]: MapPoint, [bx, by]: MapPoint): number {
  const [dx, dy] = [bx - ax, by - ay];
  const long = dx * dx + dy * dy;
  const at = long ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
  return Math.hypot(x - ax - at * dx, y - ay - at * dy);
}
function thinned(line: readonly MapPoint[], least: number): MapPoint[] {
  const [first, last] = [line[0]!, line.at(-1)!];
  let [far, which] = [0, 0];
  line.forEach((point, index) => {
    const by = off(point, first, last);
    if (by > far) [far, which] = [by, index];
  });
  if (far <= least) return [first, last];
  return [...thinned(line.slice(0, which + 1), least).slice(0, -1), ...thinned(line.slice(which), least)];
}
/** So many corners are stored of an outline. */
const MOST_CORNERS = 40;
/** What a finger drew, with only the corners that matter. Undefined if it was no more than a tap or a line. */
export function cornersOf(line: readonly MapPoint[]): MapPoint[] | undefined {
  if (line.length < 3) return undefined;
  // The point furthest from the first splits the ring into two lines.
  const [first] = line as [MapPoint];
  const far = (point: MapPoint) => Math.hypot(point[0] - first[0], point[1] - first[1]);
  const opposite = line.reduce((best, point, index) => (far(point) > far(line[best]!) ? index : best), 0);
  let corners: MapPoint[] = [];
  for (let least = 18; !corners.length || corners.length > MOST_CORNERS; least *= 1.3) {
    const there = thinned(line.slice(0, opposite + 1), least);
    const back = thinned([...line.slice(opposite), first], least);
    corners = [...there.slice(0, -1), ...back.slice(0, -1)];
  }
  const covers = Math.abs(
    corners.reduce((sum, [x, y], index) => {
      const [u, v] = corners[(index + 1) % corners.length]!;
      return sum + x * v - u * y;
    }, 0),
  );
  return corners.length > 2 && covers / 2 > 40_000 ? corners : undefined;
}

const ring = (corners: number, far: (index: number) => number, from = -Math.PI / 2): MapPoint[] =>
  Array.from({ length: corners }, (_, index) => {
    const angle = from + (index * 2 * Math.PI) / corners;
    return [Math.round(2048 + far(index) * Math.cos(angle)), Math.round(2048 + far(index) * Math.sin(angle))];
  });
/** Outlines to begin with, also for whoever cannot draw one. */
export const starts: readonly { name: string; points: readonly MapPoint[] }[] = [
  { name: "Flag", points: [[900, 400], [1150, 400], [1150, 560], [3300, 560], [2800, 1250], [3300, 1950], [1150, 1950], [1150, 3700], [900, 3700]] },
  { name: "Star", points: ring(10, (index) => (index % 2 ? 700 : 1700)) },
  { name: "Heart", points: [[2048, 3500], [1100, 2600], [560, 1900], [500, 1350], [760, 880], [1250, 720], [1720, 880], [2048, 1300], [2376, 880], [2846, 720], [3336, 880], [3596, 1350], [3536, 1900], [2996, 2600]] },
  { name: "Leaf", points: [[2048, 400], [2650, 1000], [3000, 1750], [2880, 2500], [2400, 3000], [2130, 3120], [2130, 3700], [1966, 3700], [1966, 3120], [1696, 3000], [1216, 2500], [1096, 1750], [1446, 1000]] },
  { name: "Arrow", points: [[500, 1600], [2300, 1600], [2300, 900], [3600, 2048], [2300, 3196], [2300, 2496], [500, 2496]] },
  { name: "Round", points: ring(24, () => 1600) },
];
