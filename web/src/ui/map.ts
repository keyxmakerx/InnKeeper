import type { Speaker } from "./cast";
import type { IconName } from "./icons";
import type { Building } from "./solid";

/** Where something is on the map. One step is about the room that one place needs. */
export type Spot = { x: number; y: number };

/** Somewhere the persona knows of. What they don't know may not be passed at all. */
export type MapPlace = {
  id: string;
  name: string;
  /** What everybody may read about it. */
  text?: string;
  /** Its picture, made from the decrypted bytes. */
  src?: string;
  icon?: IconName;
  /** Named in the story, and not a piece of it yet. */
  loose?: boolean;
  /** When the persona was last there, such as "Day 2, dusk". Leave out if never. */
  been?: string;
  /** What stands there in three dimensions. */
  building?: Building;
  /** On which floor of a building. */
  floor?: string;
  /** It has a map of its own, and this many people whom the persona knows about are in there. */
  map?: { inside: number };
};

export type Floor = { id: string; name: string };
/** A room with walls, or a part of the floor that lies higher or lower. Its corner, how wide and how deep. */
export type Room = Spot & {
  id: string;
  wide: number;
  deep: number;
  floor?: string;
  /** The place that it is. */
  place?: string;
  /** Without walls: how many steps up or down, from -4 to 8. */
  high?: number;
  /** Points on its walls. */
  doors?: readonly Spot[];
};
/** Stairs, a lift or a ladder, at the same spot on each of these floors. */
export type Stairs = Spot & { id: string; floors: readonly string[] };

/** Something to look at, that no story knows about. */
export type Scenery = Spot & { id: string; kind: "trees" | "hill" | "water" | "house" | "fire" | "well" | "boat" | "lamp"; /** Laid by a brush, with many others. */ sown?: boolean; /** How large, 1 is usual. */ size?: number };
/** What a finger lays down. It keeps what each of the three was, for going back to it. */
export type Brush = {
  hold: "things" | "ground" | "colour";
  mix: { kind: Scenery["kind"]; many: boolean }[];
  /** How far apart things lie, in steps. */
  apart: number;
  ground: "growth" | "water" | "paved" | "open";
  /** The name of one of the theme's colours, or any as "#rrggbb". */
  colour: string;
  wide: number;
  /** The rubber: takes off what it holds. */
  wipe: boolean;
};
/** Ground or colour that was painted. The later ones lie on top. */
export type Painted = { id: string; ground?: Brush["ground"]; colour?: string; wide: number; line: readonly Spot[] };

/** A point that somebody passes, and on which floor. */
export type Step = Spot & { floor?: string };

/** Somebody, where the persona last saw or heard of them. */
export type MapPerson = Speaker & {
  place: string;
  /** The persona themselves. */
  self?: boolean;
  /** When they were last seen there, once the story has moved on. */
  seen?: string;
  /** Nobody saw it, the persona only heard of it. */
  said?: boolean;
  /** On the way from `place` to somewhere, and how much of it is done, from 0 to 1. Worked out by the engine from the messages, and so is the path through doors and over stairs. */
  heading?: { to: string; done: number; path?: readonly Step[] };
  /** The persona doesn't know this. Only "Show everyone" shows it. */
  revealed?: boolean;
  /** Such a person, at a place that must not be named. They stand at the edge. `place` is then empty. */
  somewhere?: boolean;
};

export type Way = readonly [string, string];

/** A number that is always the same for the same words. */
function hash(text: string): number {
  let sum = 2166136261;
  for (const letter of text) sum = Math.imul(sum ^ letter.codePointAt(0)!, 16777619);
  return sum >>> 0;
}

const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

function crosses(a: Spot, b: Spot, c: Spot, d: Spot): boolean {
  const side = (p: Spot, q: Spot, r: Spot) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** How near a way comes to a place that it does not lead to. */
function passes(place: Spot, a: Spot, b: Spot): number {
  const long = far(a, b) ** 2;
  const at = long ? Math.max(0, Math.min(1, ((place.x - a.x) * (b.x - a.x) + (place.y - a.y) * (b.y - a.y)) / long)) : 0;
  return far(place, { x: a.x + at * (b.x - a.x), y: a.y + at * (b.y - a.y) });
}

/**
 * Where each place is drawn. The same places in the same order always give the
 * same map, and one that is added at the end moves none of the others.
 * `moved` holds those that the person put somewhere themselves.
 */
export function layOut(ids: readonly string[], ways: readonly Way[], moved: Readonly<Record<string, Spot>> = {}): Map<string, Spot> {
  const spots = new Map<string, Spot>();
  // Laid out as if nothing had been moved, so that moving one never shifts another.
  const lines: [Spot, Spot][] = [];
  for (const id of ids) {
    if (spots.has(id)) continue;
    const from = ways.map(([a, b]) => (a === id ? b : b === id ? a : undefined)).find((one) => one !== undefined && spots.has(one));
    const near = spots.get(from ?? [...spots.keys()].at(-1) ?? "");
    let best: Spot = { x: 0, y: 0 };
    let least = Infinity;
    const turn = ((hash(id) % 360) * Math.PI) / 180;
    // A ring far enough out always has room.
    for (let ring = 0; near && (ring < 5 || least === Infinity); ring++) {
      const long = (from === undefined ? 1.6 : 1.15) + ring * 0.45;
      for (let step = 0; step < 24; step++) {
        const angle = turn + (step * Math.PI) / 12;
        const spot = { x: near.x + long * 1.15 * Math.cos(angle), y: near.y + long * 0.9 * Math.sin(angle) };
        let cost = long * 1.5 + 0.12 * Math.hypot(spot.x * 0.8, spot.y);
        let free = true;
        for (const other of spots.values()) {
          if (Math.hypot((other.x - spot.x) / 1.15, (other.y - spot.y) / 0.9) < 0.98) free = false;
          if (from !== undefined && other !== near) cost += 6 * Math.max(0, 0.6 - passes(other, near, spot));
        }
        if (!free) continue;
        for (const [a, b] of lines) {
          cost += 6 * Math.max(0, 0.6 - passes(spot, a, b));
          if (from !== undefined && crosses(a, b, near, spot)) cost += 4;
        }
        if (cost < least) [least, best] = [cost, spot];
      }
    }
    spots.set(id, best);
    if (near && from !== undefined) lines.push([near, best]);
  }
  for (const id of spots.keys()) if (Object.hasOwn(moved, id)) spots.set(id, moved[id]!);
  return spots;
}

/** What is said of somebody at a place. */
export const whereabouts = ({ self, seen, said, revealed }: MapPerson) => (revealed ? "here, and you don’t know it" : self ? "here now" : said ? "said to be here" : seen ? `last seen here, ${seen}` : "here now");

export const inside = (room: Room, { x, y }: Spot) => x >= room.x && x <= room.x + room.wide && y >= room.y && y <= room.y + room.deep;
export const middleOf = (room: Room): Spot => ({ x: room.x + room.wide / 2, y: room.y + room.deep / 2 });

/** The walls of a room without the gaps for its doors. */
export function walls({ x, y, wide, deep, doors = [] }: Room): [Spot, Spot][] {
  const gap = 0.13;
  const [right, bottom] = [x + wide, y + deep];
  const near = (a: number, b: number) => Math.abs(a - b) < 0.03;
  const pieces = (low: number, high: number, gaps: number[]): [number, number][] => {
    const out: [number, number][] = [];
    let from = low;
    for (const at of gaps.sort((a, b) => a - b)) {
      if (at - gap > from) out.push([from, at - gap]);
      from = Math.max(from, at + gap);
    }
    if (from < high) out.push([from, high]);
    return out;
  };
  return [
    ...[y, bottom].flatMap((line) => pieces(x, right, doors.filter((one) => near(one.y, line)).map((one) => one.x)).map(([a, b]): [Spot, Spot] => [{ x: a, y: line }, { x: b, y: line }])),
    ...[x, right].flatMap((line) => pieces(y, bottom, doors.filter((one) => near(one.x, line)).map((one) => one.y)).map(([a, b]): [Spot, Spot] => [{ x: line, y: a }, { x: line, y: b }])),
  ];
}

/** How high the floor is there, in steps. The topmost part counts. */
export const heightAt = (rooms: readonly Room[], spot: Spot) => rooms.findLast((one) => one.high !== undefined && inside(one, spot))?.high ?? 0;
