import { recipeFor, recipes, type Side, sides, type Solid as Part } from "./map-things";
import { blend, buildings, colourOf, type MapTheme, paintIn, themes, trees } from "./map-themes";
import { inside, type Made, outlines, type Painted, type Room, type Scenery, type Spot, type Stairs, walled, walls } from "./map";

/**
 * The map in three dimensions, drawn by a few hundred lines of our own: no
 * library, one draw call, and nothing at all while nothing moves.
 */
export type Camera = {
  /** What it looks at. */
  middle: Spot;
  /** Pixels for one step, at the middle. */
  scale: number;
  /** Turned by, in radians. */
  turn: number;
  width: number;
  height: number;
};
export type Building = "house" | "tower" | "open";

/** How far down it looks, and how strongly far things shrink. */
const pitch = (47 * Math.PI) / 180;
const [down, flat] = [Math.sin(pitch), Math.cos(pitch)];
const lens = 1.9;
const near = 0.3;

const measures = ({ scale, turn, width, height }: Camera) => {
  const focus = Math.max(width, height) * lens;
  return { focus, far: focus / scale, cos: Math.cos(turn), sin: Math.sin(turn) };
};

/** Where a point of the ground, or above it, is on the screen. */
export function toScreen(camera: Camera, { x, y }: Spot, high = 0): Spot & { depth: number } {
  const { focus, far, cos, sin } = measures(camera);
  const [dx, dy] = [x - camera.middle.x, y - camera.middle.y];
  const across = dx * cos + dy * sin;
  const toward = -dx * sin + dy * cos;
  const depth = Math.max(near, far - toward * flat - high * down);
  return { x: camera.width / 2 + (focus * across) / depth, y: camera.height / 2 - (focus * (high * flat - toward * down)) / depth, depth };
}
/** And back: which point of the ground is under a finger. */
export function toGround(camera: Camera, at: Spot): Spot {
  const { focus, far, cos, sin } = measures(camera);
  const up = Math.min((camera.height / 2 - at.y) / focus, (down / flat) * 0.8);
  const toward = (up * far) / (up * flat - down);
  const across = ((at.x - camera.width / 2) / focus) * (far - toward * flat);
  return { x: camera.middle.x + across * cos - toward * sin, y: camera.middle.y + across * sin + toward * cos };
}

type Rgb = readonly [number, number, number];
const hex = (text: string): Rgb => [0, 2, 4].map((at) => parseInt(text.slice(at, at + 2), 16) / 255) as unknown as Rgb;
/** The colours of a theme as numbers, with those that only three dimensions need. */
function coloursOf(theme: MapTheme, dark: boolean) {
  const all = dark ? theme.night : theme.day;
  return {
    ...(Object.fromEntries(Object.entries(all).map(([name, colour]) => [name, hex(colour.slice(1))])) as Record<keyof typeof all, Rgb>),
    room: hex(blend(all.land, all.wall, 0.5).slice(1)),
    side: hex(blend(all.shore, "#000000", 0.22).slice(1)),
    shade: hex(blend(all.land, all.shore, 0.55).slice(1)),
  };
}

export type World = {
  places: readonly (Spot & { id: string; building: Building; loose?: boolean; now?: boolean })[];
  /** Points along each way. */
  ways: readonly (readonly Spot[])[];
  scenery: readonly Scenery[];
  painted?: readonly Painted[];
  /** Roofs, trunks and windows. Otherwise one shape in one colour for each thing. */
  rich?: boolean;
  theme?: MapTheme;
  /** The assistant's draft shows in the colour of the lamp. */
  proposed?: Readonly<Record<string, string>>;
  /** Rooms and any other ground of the floor that is looked at, and faint outlines of the rooms below it. */
  rooms?: readonly Room[];
  /** `up` where they lead to a floor above this one. */
  stairs?: readonly (Stairs & { up: boolean })[];
  below?: readonly Room[];
};
/** How high one step of a raised part is. */
export const rise = 0.05;

/** Everything as triangles: place, direction and colour, nine numbers for each corner. `part` leaves out the things, or gives only those. */
export function shape({ places, ways, scenery, rooms = [], stairs = [], below = [], rich = false, proposed = {}, painted = [], theme = themes.plain }: World, dark: boolean, part?: "land" | "things"): Float32Array<ArrayBuffer> {
  const paint = coloursOf(theme, dark);
  const out: number[] = [];
  /** Mixed into every colour while something of a draft is drawn. */
  let soft: Rgb | undefined;
  const drafts = (id: string) => (soft = proposed[id] === "gone" ? paint.back : proposed[id] ? paint.lamp : undefined);
  const face = (corners: readonly P[], colour: Rgb) => {
    const [a, b, c] = corners as [P, P, P];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const long = Math.hypot(...n) || 1;
    const shown = soft ? colour.map((part, index) => part * 0.4 + soft![index]! * 0.6) : colour;
    for (let at = 2; at < corners.length; at++) for (const p of [a, corners[at - 1]!, corners[at]!]) out.push(...p, n[0] / long, n[1] / long, n[2] / long, ...shown);
  };
  /** A prism or a cone with this many sides. Its height is the third number. */
  const solid = (x: number, y: number, low: number, high: number, wide: number, top: number, sides: number, colour: Rgb, cap = colour, turn = 0, deep = 1) => {
    const ring = (r: number, h: number): P[] => Array.from({ length: sides }, (_, i) => [x + r * Math.cos(turn + (i * 2 * Math.PI) / sides), y + r * deep * Math.sin(turn + (i * 2 * Math.PI) / sides), h]);
    const [under, over] = [ring(wide, low), ring(top, high)];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      face(top ? [under[i]!, under[j]!, over[j]!, over[i]!] : [under[i]!, under[j]!, [x, y, high]], colour);
    }
    if (top) face(over, cap);
  };
  // A large map is drawn with fewer corners, or an older phone could not turn it.
  const large = places.length + scenery.length > 150;
  const plain = !rich || large;
  const shade = (x: number, y: number, wide: number) => {
    if (!plain) solid(x, y, 0, 0.004, wide, wide, 14, paint.shade);
  };
  /** A box from one corner to the other. */
  const box = (x: number, y: number, wide: number, deep: number, low: number, high: number, colour: Rgb, cap = colour) => {
    const ring = (h: number): P[] => [[x, y, h], [x + wide, y, h], [x + wide, y + deep, h], [x, y + deep, h]];
    const [under, over] = [ring(low), ring(high)];
    for (let i = 0; i < 4; i++) face([under[i]!, under[(i + 1) % 4]!, over[(i + 1) % 4]!, over[i]!], colour);
    face(over, cap);
  };
  /** A wall from one point to another, whichever way it runs. */
  const line = (a: Spot, b: Spot, thick: number, low: number, high: number, colour: Rgb, cap = colour) => {
    const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const [u, v] = [(((b.x - a.x) / long) * thick) / 2, (((b.y - a.y) / long) * thick) / 2];
    upright([{ x: a.x - u + v, y: a.y - v - u }, { x: b.x + u + v, y: b.y + v - u }, { x: b.x + u - v, y: b.y + v + u }, { x: a.x - u - v, y: a.y - v + u }], low, high, colour, cap);
  };
  /** Anything with an outline, as high as it is said to be. */
  function upright(outline: readonly Spot[], low: number, high: number, colour: Rgb, cap = colour) {
    const fine = every(outline, mostCorners);
    const ring = area(fine) < 0 ? fine.toReversed() : fine;
    ring.forEach((a, index) => {
      const b = ring[(index + 1) % ring.length]!;
      face([[a.x, a.y, low], [b.x, b.y, low], [b.x, b.y, high], [a.x, a.y, high]], colour);
    });
    for (const corners of ears(ring)) face(corners.map(({ x, y }): P => [x, y, high]), cap);
  }

  /** A dome, out of rings. */
  const dome = (x: number, y: number, wide: number, high: number, colour: Rgb) => {
    const rings = large ? 2 : 4;
    for (let i = 0; i < rings; i++) {
      const [a, b] = [(i * Math.PI) / 2 / rings, ((i + 1) * Math.PI) / 2 / rings];
      solid(x, y, high * Math.sin(a), high * Math.sin(b), wide * Math.cos(a), i === rings - 1 ? 0 : wide * Math.cos(b), large ? 7 : 16, colour);
    }
  };
  const house = (x: number, y: number, size: number, turn: number, one = false, form = theme.house) => {
    shade(x + size * 0.12, y + size * 0.16, size * 0.92);
    if (form === "dome") return dome(x, y, size * 0.62, size * 0.85, one ? paint.roof : paint.wall);
    if (form === "block") {
      const tall = size * (one ? 2.1 : 1.5 + ((Math.abs(x * 7 + y * 13) * 10) % 10) / 6);
      box(x - size * 0.5, y - size * 0.42, size, size * 0.84, 0, tall, one ? paint.roof : paint.wall);
      if (!plain) for (let h = 0.12; h < tall - 0.06; h += 0.11) for (const u of [-0.3, 0, 0.3]) face([[x + (u - 0.09) * size, y + size * 0.43, h], [x + (u + 0.09) * size, y + size * 0.43, h], [x + (u + 0.09) * size, y + size * 0.43, h + 0.05], [x + (u - 0.09) * size, y + size * 0.43, h + 0.05]], paint.lamp);
      return;
    }
    if (form === "flat") {
      box(x - size * 0.7, y - size * 0.5, size * 1.4, size, 0, size * 0.6, paint.wall, one ? paint.roof : paint.wall);
      if (!plain) box(x - size * 0.45, y - size * 0.4, size * 0.7, size * 0.6, size * 0.6, size * 1.05, paint.wall, paint.roof);
      return;
    }
    if (plain) return box(x - size * 0.6, y - size * 0.45, size * 1.2, size * 0.9, 0, size * 0.85, one ? paint.roof : paint.wall);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const at = (u: number, v: number, h: number): P => [x + (u * c - v * s) * size, y + (u * s + v * c) * size, h * size];
    const [w, d, h, r] = [0.62, 0.44, 0.55, 1.02];
    const walls: [number, number][] = [[-w, -d], [w, -d], [w, d], [-w, d]];
    walls.forEach(([u, v], i) => {
      const [p, q] = walls[(i + 1) % 4]!;
      face([at(u, v, 0), at(p, q, 0), at(p, q, h), at(u, v, h)], paint.wall);
    });
    face([at(w, -d, h), at(w, d, h), at(w, 0, r)], paint.wall);
    face([at(-w, d, h), at(-w, -d, h), at(-w, 0, r)], paint.wall);
    const [e, o] = [w + 0.09, d + 0.1];
    face([at(-e, o, h - 0.1), at(e, o, h - 0.1), at(e, 0, r + 0.03), at(-e, 0, r + 0.03)], paint.roof);
    face([at(e, -o, h - 0.1), at(-e, -o, h - 0.1), at(-e, 0, r + 0.03), at(e, 0, r + 0.03)], paint.roof);
    // A door and two lit windows on the front.
    const patch = (u: number, low: number, wide: number, high: number, colour: Rgb) => face([at(u - wide, d + 0.01, low), at(u + wide, d + 0.01, low), at(u + wide, d + 0.01, high), at(u - wide, d + 0.01, high)], colour);
    patch(0, 0, 0.1, 0.36, paint.trunk);
    for (const u of [-0.36, 0.36]) patch(u, 0.2, 0.09, 0.4, paint.lamp);
  };


  const indoors = rooms.some(walled);
  if (part !== "things") {
    const faint = paint.back.map((part, index) => part * 0.72 + paint.side[index]! * 0.28) as unknown as Rgb;
    if (indoors) for (const one of below.filter(walled)) for (const [a, b] of walls({ ...one, doors: [] })) line(a, b, 0.025, -0.624, -0.62, faint);
    for (const one of rooms) {
      drafts(one.id);
      const own = one.colour && colourOf(one.colour) ? hex(paintIn(theme, dark, { colour: one.colour }).slice(1)) : undefined;
      const [edge] = outlines(one);
      if (!edge?.length) continue;
      const high = one.high ?? 0;
      if (walled(one)) {
        upright(edge, -0.12, 0, paint.side, own ?? (one.place ? paint.room : paint.shade));
        for (const [a, b] of walls(one)) line(a, b, 0.05, 0, 0.17, paint.wall, paint.side);
      } else if (one.ground === "wall" || (one.ground === "building" && one.line !== undefined)) {
        edge.slice(1).forEach((b, index) => line(edge[index]!, b, one.line ?? 0.06, 0, 0.14 + Math.max(0, high) * rise, own ?? paint.stone));
      } else if (one.line !== undefined) continue;
      else if (one.ground === "building") upright(edge, 0, 0.3 + Math.max(0, high) * rise, paint.wall, own ?? paint.roof);
      else if (one.ground === "rise" || high > 0) upright(edge, 0, Math.max(high, one.ground === "rise" ? 2 : 0) * rise, one.ground ? (own ?? paint.hill) : paint.trunk, own ?? (one.ground ? paint.hill : paint.way));
      // A hole would need a floor with a gap, so what is sunk is dark with a low rim.
      else if (high < 0) upright(edge, 0, 0.004, paint.side);
    }
    for (const { id, x, y, up } of stairs) {
      drafts(id);
      if (up) for (let i = 0; i < 5; i++) box(x - 0.2 + i * 0.08, y - 0.13, 0.08, 0.26, 0, 0.05 + i * 0.05, paint.stone);
      else for (let i = 0; i < 5; i++) box(x - 0.2 + i * 0.08, y - 0.13, 0.07, 0.26, 0, 0.005, i % 2 ? paint.side : paint.trunk);
    }
    soft = undefined;
    // The land: a disc under each place and a dam under each way, all as high as each other.
    const discs: (Spot & { wide: number; sides: number })[] = [];
    const disc = (x: number, y: number, wide: number, sides: number) => discs.push({ x, y, wide, sides });
    if (!indoors) {
      for (const { x, y } of places) disc(x, y, 0.56, large ? 10 : 24);
      for (const { x, y } of scenery.filter((one) => !one.sown)) disc(x, y, 0.4, large ? 7 : 16);
    }
    for (const way of ways) {
      way.forEach((spot, index) => {
        if (index % (large ? 4 : 2) === 1) disc(spot.x, spot.y, 0.33, large ? 6 : 14);
        if (!large || index % 2) solid(spot.x, spot.y, 0, 0.012, 0.035, 0.035, large ? 4 : 6, paint.way);
      });
    }
    // Land under all other ground. What it is made of is painted on it, see `sheetOf`.
    // Where there is very much of it, every piece gets fewer and larger ones.
    const grounds = rooms.filter((one) => one.ground && one.ground !== "colour").map(cover);
    discs.splice(mostLand);
    const fits = fairShare(grounds.map((all) => all.length), mostLand - discs.length);
    for (const all of grounds) for (const [spot, wide] of thinned(all, fits)) disc(spot.x, spot.y, wide, 9);
    for (const one of painted) if (one.ground) for (const { x, y } of spaced(one.line, one.wide * 0.35)) disc(x, y, one.wide / 2 + 0.08, 9);
    // Sides that lie under other land are left out: they cost time, and would show through as thin dark lines.
    // Each square of one step knows the land that reaches into it, or a large map would take seconds here.
    const squares = new Map<string, typeof discs>();
    for (const one of discs) {
      for (let x = Math.floor(one.x - one.wide); x <= one.x + one.wide; x++) for (let y = Math.floor(one.y - one.wide); y <= one.y + one.wide; y++) {
        const [key, list] = [`${x} ${y}`, squares.get(`${x} ${y}`)];
        if (list) {
          if (list.length < mostNear) list.push(one);
        } else squares.set(key, [one]);
      }
    }
    const hidden = (spot: Spot, own: Spot) => !!squares.get(`${Math.floor(spot.x)} ${Math.floor(spot.y)}`)?.some((one) => one !== own && Math.hypot(spot.x - one.x, spot.y - one.y) < one.wide * Math.cos(Math.PI / one.sides));
    for (const one of discs) {
      const ring = (wide: number, high: number) => Array.from({ length: one.sides }, (_, i): P => [one.x + wide * Math.cos((i * 2 * Math.PI) / one.sides), one.y + wide * Math.sin((i * 2 * Math.PI) / one.sides), high]);
      // The side begins a little lower, or it would show through the land next to it.
      const [under, over] = [ring(one.wide * 1.08, -0.2), ring(one.wide * 1.012, -0.03)];
      const covered = under.map(([x, y]) => hidden({ x, y }, one));
      under.forEach((corner, i) => {
        const next = (i + 1) % one.sides;
        if (!covered[i] || !covered[next]) face([corner, under[next]!, over[next]!, over[i]!], paint.side);
      });
      if (covered.includes(false)) face(over, paint.land);
      face(ring(one.wide, 0), paint.land);
    }
    for (const one of places) {
      drafts(one.id);
      if (one.loose || indoors) continue;
      // Behind its sign, so that people stand before it.
      if (one.building === "house") house(one.x, one.y - 0.12, 0.34, 0, true);
      if (one.building === "tower") {
        shade(one.x + 0.05, one.y - 0.04, 0.24);
        solid(one.x, one.y - 0.12, 0, 0.52, 0.17, 0.15, 10, paint.stone);
        if (!plain) solid(one.x, one.y - 0.12, 0.52, 0.82, 0.21, 0, 10, paint.roof);
      }
      if (one.building === "open" && !plain) for (let i = 0; i < 7; i++) solid(one.x + 0.36 * Math.cos((i * 2 * Math.PI) / 7 + 0.4), one.y + 0.32 * Math.sin((i * 2 * Math.PI) / 7 + 0.4), 0, 0.09, 0.05, 0.035, 5, paint.stone);
    }
  }
  if (part !== "land") for (const one of scenery) {
    const { kind, x, y, id } = one;
    if (solidsOf(one, theme) || kind === "exit") continue;
    drafts(id);
    const luck = luckOf(id);
    if (kind === "trees") {
      const tree = trees.find((each) => each === one.form) ?? theme.tree;
      for (const [u, v, size] of [[-0.14, -0.06, 1], [0.13, -0.1, 0.8], [0.02, 0.13, 0.9]] as const) {
        const tall = size * (0.85 + luck * 0.3);
        shade(x + u + 0.03, y + v + 0.04, 0.13 * tall);
        if (tree === "glass") {
          solid(x + u, y + v, 0, 0.16 * tall, 0.02, 0.02, 5, paint.trunk);
          for (const [low, high, wide, top] of [[0.13, 0.22, 0.06, 0.12], [0.22, 0.32, 0.12, 0.11], [0.32, 0.4, 0.11, 0]] as const) solid(x + u, y + v, low * tall, high * tall, wide * tall, top * tall, large ? 5 : 10, paint.leaf);
          continue;
        }
        if (tree === "palm") {
          solid(x + u, y + v, 0, 0.36 * tall, 0.028, 0.02, 5, paint.trunk);
          for (let i = 0; i < 6; i++) {
            const [c, s] = [Math.cos(i * 1.047 + luck * 6), Math.sin(i * 1.047 + luck * 6)];
            const tip = (long: number, wide: number, h: number): P => [x + u + c * long - s * wide, y + v + s * long + c * wide, h * tall];
            face([tip(0, 0, 0.37), tip(0.1, -0.035, 0.4), tip(0.21, 0, 0.27), tip(0.1, 0.035, 0.4)], i % 2 ? paint.leaf : paint.dark);
          }
          continue;
        }
        if (tree === "cactus") {
          solid(x + u, y + v, 0, 0.32 * tall, 0.045, 0.04, 7, paint.dark);
          for (const way of [-1, 1]) solid(x + u + way * 0.075, y + v, 0.12, 0.24 * tall, 0.028, 0.026, 6, paint.dark);
          continue;
        }
        for (const [a, b] of [[0, 0], [0.06, 0.03], [-0.05, 0.05]] as const) solid(x + u + a, y + v + b, 0, (0.3 - Math.abs(a)) * tall, 0.02, 0.05, 6, a ? paint.dark : paint.leaf);
      }
    } else if (kind === "hill") {
      if (plain) {
        dome(x, y, 0.36, 0.3, paint.hill);
        continue;
      }
      solid(x, y, 0, 0.2, 0.36, 0.22, 11, paint.hill, paint.hill, luck * 6, 0.85);
      solid(x + 0.03, y - 0.02, 0.18, 0.36, 0.23, 0.05, 9, paint.hill, paint.hill, luck * 4);
    } else if (kind === "water") {
      solid(x, y, 0, 0.006, 0.36, 0.35, 20, paint.water, paint.water, 0, 0.75);
    } else if (kind === "other") box(x - 0.08, y - 0.08, 0.16, 0.16, 0, 0.14, paint.stone);
    else house(x, y, 0.19, luck * 1.2 - 0.6, false, buildings.find((each) => each === one.form));
  }
  return new Float32Array(out);
}

/** Twice how much an outline covers, less than nothing if it runs the other way round. */
const area = (ring: readonly Spot[]) => ring.reduce((sum, a, index) => { const b = ring[(index + 1) % ring.length]!; return sum + a.x * b.y - b.x * a.y; }, 0);
const cross = (a: Spot, b: Spot, c: Spot) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
/** An outline cut into triangles. One that crosses itself still gives as many as it has corners at most. */
export function ears(outline: readonly Spot[]): [Spot, Spot, Spot][] {
  const ring = [...outline];
  const out: [Spot, Spot, Spot][] = [];
  while (ring.length > 3) {
    const at = ring.findIndex((b, index) => {
      const [a, c] = [ring.at(index - 1)!, ring[(index + 1) % ring.length]!];
      return cross(a, b, c) > 0 && !ring.some((p) => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0);
    });
    const index = Math.max(0, at);
    if (at >= 0) out.push([ring.at(index - 1)!, ring[index]!, ring[(index + 1) % ring.length]!]);
    ring.splice(index, 1);
  }
  if (ring.length === 3) out.push(ring as [Spot, Spot, Spot]);
  return out;
}
/** How many circles of land a map can have, and how many of them are looked at in one square of one step. */
const [mostLand, mostNear] = [4000, 150];
/** Corners of anything that stands upright. */
const mostCorners = 240;
/** Evenly taken from all of them, if there are more than `most`. */
const every = <T>(all: readonly T[], most: number): readonly T[] => (all.length <= most ? all : Array.from({ length: most }, (_, index) => all[Math.floor((index * all.length) / most)]!));
/** The most that each can have, so that all of them together have no more than `most`. */
function fairShare(counts: readonly number[], most: number): number {
  let left = Math.max(0, most);
  for (const [index, count] of counts.toSorted((a, b) => a - b).entries()) {
    const share = Math.floor(left / (counts.length - index));
    if (count > share) return share;
    left -= count;
  }
  return Infinity;
}
/** Fewer circles, and each a little larger. */
const thinned = (all: readonly [Spot, number][], most: number) => {
  const larger = Math.min(2, Math.sqrt(all.length / Math.max(1, most)));
  return all.length <= most ? all : every(all, most).map(([spot, wide]): [Spot, number] => [spot, wide * larger]);
};
/** The rings of a line that crosses or touches itself, such as the body and the tail of a fish drawn in one go. */
export function rings(line: readonly Spot[]): (readonly Spot[])[] {
  const count = line.length;
  for (let i = 0; i < count; i++) for (let j = i + 2; j < count; j++) {
    // The last one ends where the first begins.
    if (!i && j === count - 1) continue;
    const [a, b, c, d] = [line[i]!, line[i + 1]!, line[j]!, line[(j + 1) % count]!];
    const [from, to] = [cross(c, d, a), cross(c, d, b)];
    if (from === to || from * to > 0 || cross(a, b, c) * cross(a, b, d) > 0) continue;
    const part = from / (from - to);
    const at = { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part };
    const others = (points: readonly Spot[]) => [at, ...points.filter(({ x, y }) => Math.hypot(x - at.x, y - at.y) > 0.001)];
    return [...rings(others(line.slice(i + 1, j + 1))), ...rings(others([...line.slice(j + 1), ...line.slice(0, i + 1)]))];
  }
  return count > 2 ? [line] : [];
}
/** Points along a line that are no further apart than this. */
function spaced(line: readonly Spot[], apart: number): Spot[] {
  const out = line.slice(0, 1);
  for (const [index, b] of line.slice(1).entries()) {
    const a = line[index]!;
    const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.05, apart)));
    for (let i = 1; i <= count; i++) out.push({ x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count });
  }
  return out;
}
/** Circles that leave no gap over some ground, about as many for a large piece as for a small one. */
export function cover(room: Room): [Spot, number][] {
  if (room.line !== undefined) return outlines(room).flatMap((edge) => spaced(edge, 0.3).map((spot): [Spot, number] => [spot, room.line! / 2 + 0.16]));
  const step = Math.max(0.26, Math.sqrt((room.wide * room.deep) / 60));
  const spots: Spot[] = outlines(room).flatMap((edge) => (edge.length ? spaced([...edge, edge[0]!], step * 0.45) : []));
  for (let x = room.x + step / 2; x < room.x + room.wide; x += step) for (let y = room.y + step / 2; y < room.y + room.deep; y += step) if (inside(room, { x, y })) spots.push({ x, y });
  return spots.map((spot) => [spot, step * 0.8]);
}

export type Sheet = { image: HTMLCanvasElement; x: number; y: number; wide: number; deep: number };
/** Everything that lies flat on the ground as one picture, however much of it there is. */
function sheetOf({ rooms = [], painted = [], theme = themes.plain }: World, dark: boolean): Sheet | undefined {
  const lies = (one: Room) => !!one.ground && !one.high && !["rise", "building", "wall"].includes(one.ground) && (one.ground !== "ground" || !!one.colour);
  if (!rooms.some(lies) && !painted.length) return undefined;
  const reach = [
    ...rooms.filter(lies).map((one): [number, number, number, number] => { const by = (one.line ?? 0) / 2; return [one.x - by, one.y - by, one.x + one.wide + by, one.y + one.deep + by]; }),
    ...painted.flatMap((one) => one.line.map(({ x, y }): [number, number, number, number] => [x - one.wide / 2, y - one.wide / 2, x + one.wide / 2, y + one.wide / 2])),
  ];
  const [x, y, right, bottom] = reach.reduce(([a, b, c, d], [e, f, g, h]) => [Math.min(a, e), Math.min(b, f), Math.max(c, g), Math.max(d, h)], [Infinity, Infinity, -Infinity, -Infinity]).map((one, index) => one + (index < 2 ? -0.1 : 0.1)) as [number, number, number, number];
  const [wide, deep] = [right - x, bottom - y];
  const fine = Math.min(170, 2048 / Math.max(wide, deep));
  const image = document.createElement("canvas");
  [image.width, image.height] = [Math.max(1, Math.round(wide * fine)), Math.max(1, Math.round(deep * fine))];
  const pen = image.getContext("2d");
  if (!pen) return undefined;
  pen.lineCap = pen.lineJoin = "round";
  const trace = (edges: readonly (readonly Spot[])[], shut: boolean) => {
    pen.beginPath();
    for (const edge of edges) {
      edge.forEach((spot, index) => pen[index ? "lineTo" : "moveTo"]((spot.x - x) * fine, (spot.y - y) * fine));
      if (edge.length === 1) pen.lineTo((edge[0]!.x - x) * fine + 0.1, (edge[0]!.y - y) * fine);
      if (shut) pen.closePath();
    }
  };
  const first = rooms.findIndex(walled);
  rooms.forEach((one, index) => {
    // The floors of rooms lie on what is under them.
    if (index === first) for (const room of rooms.filter(walled)) {
      trace(outlines(room), true);
      pen.globalCompositeOperation = "destination-out";
      pen.fill("evenodd");
      pen.globalCompositeOperation = "source-over";
    }
    if (!lies(one)) return;
    const colour = one.colour && colourOf(one.colour) ? paintIn(theme, dark, { colour: one.colour }) : paintIn(theme, dark, { ground: one.ground as "water" });
    trace(outlines(one), one.line === undefined);
    pen.fillStyle = pen.strokeStyle = colour;
    pen.lineWidth = (one.line ?? 0) * fine;
    if (one.line === undefined) pen.fill("evenodd");
    else pen.stroke();
  });
  for (const one of painted) {
    trace([one.line], false);
    pen.strokeStyle = paintIn(theme, dark, one);
    pen.lineWidth = one.wide * fine;
    pen.stroke();
  }
  return { image, x, y, wide, deep };
}

type Cut = Extract<Made, { outline: unknown }>;
/** Something that was cut out of a sheet as thick as it says, like the sides of solids. It stands on the ground or lies there. */
export function plate({ outline, colour, upright, thick }: Cut): Side[] {
  const [deep, middle] = [Math.max(1, thick), Math.min(0, ...outline.map(({ y }) => y)) / 2];
  const put = ({ x, y }: Spot, up: number): P => (upright ? [x, -y, up - deep / 2] : [x, up, y - middle]);
  const parts = rings(outline).map((ring) => (area(ring) < 0 ? [...ring].reverse() : ring));
  const caps = parts.flatMap(ears);
  return [
    ...parts.flatMap((ring) => ring.map((a, index) => {
      const b = ring[(index + 1) % ring.length]!;
      return [put(a, 0), put(b, 0), put(b, deep), put(a, deep)];
    })),
    ...caps.map((corners) => corners.map((one) => put(one, deep))),
    // Nobody sees the underside of what lies.
    ...(upright ? caps.map((corners) => corners.map((one) => put(one, 0)).reverse()) : []),
  ].map((corners) => ({ corners, colour }));
}

/** What a thing is drawn from. The others have a shape of their own above, and a picture has none. */
function solidsOf({ kind, form, made }: Scenery, theme: MapTheme): readonly Part[] | Made | undefined {
  if (made) return made;
  const entry = recipeFor({ kind, form }, theme);
  return entry && recipes[entry.id];
}
function sidesOf(from: readonly Part[] | Made, rich: boolean): Side[] {
  if (!("solids" in from)) return "outline" in from ? plate(from) : "src" in from ? [] : sides(from, rich);
  const { solids, tall = 1 } = from;
  return tall === 1 ? sides(solids, rich) : sides(solids, rich).map(({ corners, colour }) => ({ colour, corners: corners.map(([x, up, front]): P => [x, up * tall, front]) }));
}
/** Steps for a hundredth of a thing. */
const small = 0.003;

export type Batch = { mesh: Float32Array<ArrayBuffer>; copies: Float32Array<ArrayBuffer>; count: number };
/** Equal things once, with a list of where they stand: x, y, how large, turned by, and how much of a draft. */
export function batches({ scenery, rich = false, proposed = {}, theme = themes.plain }: World, dark: boolean): Batch[] {
  const groups = new Map<readonly Part[] | Made, Map<string, number[]>>();
  for (const one of scenery) {
    const { kind, x, y, id, size = 1, turn, colour = "", made } = one;
    const solids = solidsOf(one, theme);
    if (!solids || (made && "src" in made)) continue;
    const luck = luckOf(id);
    const kinds = groups.get(solids) ?? groups.set(solids, new Map()).get(solids)!;
    const word = made ? "" : `${recipeFor(one, theme)?.tint ?? ""} ${colour}`;
    const list = kinds.get(word) ?? kinds.set(word, []).get(word)!;
    const draft = proposed[id] ? 1 : 0;
    if (kind === "trees" && !made) for (const [u, v, large] of grove) list.push(x + u * size, y + v * size, large * size * (0.85 + luck * 0.3), luck * 6, draft);
    else list.push(x, y, kind === "house" && !made ? size * (0.9 + luck * 0.25) : size, turn ?? (kind === "house" && !made ? luck * 1.2 - 0.6 : 0), draft);
  }
  return [...groups].flatMap(([solids, kinds]) => [...kinds].map(([word, list]) => {
    const [role, colour] = word.split(" ") as [string, string];
    const tint = (name: string): Rgb => {
      const shown = name === role && colour ? colour : name;
      const known = (word: string) => paintIn(theme, dark, { colour: colourOf(word) ? word : "wall" });
      if (role === "leaf" && name === "dark" && colour) return hex(blend(known(colour), "#000000", 0.22).slice(1));
      return hex(known(shown).slice(1));
    };
    const out: number[] = [];
    for (const { corners, colour: name } of sidesOf(solids, rich)) {
      const at = corners.map(([right, up, front]): P => [right * small, front * small, up * small]);
      const [a, b, c] = at as [P, P, P];
      const [u, v] = [b.map((one, index) => one - a[index]!), c.map((one, index) => one - a[index]!)] as [number[], number[]];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const long = Math.hypot(...n) || 1;
      const shown = tint(name);
      for (let next = 2; next < at.length; next++) for (const p of [a, at[next - 1]!, at[next]!]) out.push(...p, n[0]! / long, n[1]! / long, n[2]! / long, ...shown);
    }
    return { mesh: new Float32Array(out), copies: new Float32Array(list), count: list.length / 5 };
  }));
}
/** Three trees stand together. */
const grove = [[-0.14, -0.06, 1], [0.13, -0.1, 0.8], [0.02, 0.13, 0.9]] as const;
const luckOf = (id: string) => [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 997, 7) / 997;
type P = readonly [number, number, number];

const vertex = `#version 300 es
in vec3 place; in vec3 side; in vec3 colour; in vec4 copy; in float draft;
uniform vec4 turned; uniform vec4 seen; uniform vec2 middle; uniform vec3 lamp;
out vec3 paint; out vec3 light; out float fog; out vec3 ground;
void main() {
  float c = cos(copy.w); float s = sin(copy.w);
  vec3 at = vec3(copy.xy + copy.z * vec2(place.x * c - place.y * s, place.x * s + place.y * c), copy.z * place.z);
  vec3 out_ = vec3(side.x * c - side.y * s, side.x * s + side.y * c, side.z);
  vec3 tint = mix(colour, vec3(1.0, 0.85, 0.55), draft * 0.6);
  vec2 d = at.xy - middle;
  float across = d.x * turned.x + d.y * turned.y;
  float toward = -d.x * turned.y + d.y * turned.x;
  float depth = seen.y - toward * turned.w - at.z * turned.z;
  float up = at.z * turned.w - toward * turned.z;
  float n = ${near.toFixed(1)}; float f = seen.y * 4.0;
  gl_Position = vec4(2.0 * seen.x * across / seen.z, 2.0 * seen.x * up / seen.w, (depth * (f + n) - 2.0 * f * n) / (f - n), depth);
  float sun = 0.72 + 0.34 * max(0.0, dot(out_, normalize(vec3(-0.5, 0.35, 0.8))));
  float glow = lamp.z * exp(-dot(at.xy - lamp.xy, at.xy - lamp.xy) * 1.6);
  light = vec3(sun) + vec3(1.0, 0.78, 0.45) * glow;
  paint = tint * light;
  ground = vec3(at.xy, step(0.9, out_.z) * step(abs(at.z + 0.004), 0.005));
  fog = smoothstep(seen.y * 1.12, seen.y * 1.75, depth);
}`;
const fragment = `#version 300 es
precision mediump float;
in vec3 paint; in vec3 light; in float fog; in highp vec3 ground;
uniform vec3 sky; uniform highp vec4 lies; uniform sampler2D sheet; out vec4 colour;
void main() {
  vec3 shown = paint;
  highp vec2 at = (ground.xy - lies.xy) / lies.zw;
  if (ground.z > 0.5 && lies.z > 0.0 && at == clamp(at, 0.0, 1.0)) {
    vec4 over = texture(sheet, at);
    shown = shown * (1.0 - over.a) + over.rgb * light;
  }
  colour = vec4(mix(shown, sky, fog), 1.0);
}`;

/** So many things of a large map are made at a time. */
const portion = 400;

export type Solid = { build: (world: World, dark: boolean) => void; draw: (camera: Camera, lamp?: Spot) => void; free: () => void; triangles: () => number };

/** Nothing where the browser has no WebGL. Show the flat map then. `onback`: draw it again, because more of a large map is ready, or the device took the drawing away and gave it back. */
export function solidOn(canvas: HTMLCanvasElement, onback: () => void): Solid | undefined {
  const context = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  if (!context) return undefined;
  const gl = context;
  type Drawn = { array: WebGLVertexArrayObject; buffers: WebGLBuffer[]; corners: number; count: number };
  let program: WebGLProgram | undefined;
  let uniforms: Record<"turned" | "seen" | "middle" | "lamp" | "sky" | "lies", WebGLUniformLocation | null>;
  let drawn: Drawn[] = [];
  let sheet: { texture: WebGLTexture; lies: Omit<Sheet, "image"> } | undefined;
  let world: World | undefined;
  let isDark = false;
  let sky: Rgb = [0, 0, 0];
  /** What a large map still has to come, one portion after the other. */
  let later: ReturnType<typeof setTimeout> | undefined;

  function begin(): boolean {
    const fresh = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(fresh, shader);
    }
    ["place", "side", "colour", "copy", "draft"].forEach((name, index) => gl.bindAttribLocation(fresh, index, name));
    gl.linkProgram(fresh);
    if (!gl.getProgramParameter(fresh, gl.LINK_STATUS)) return false;
    gl.useProgram(fresh);
    gl.enable(gl.DEPTH_TEST);
    const at = (name: string) => gl.getUniformLocation(fresh, name);
    uniforms = { turned: at("turned"), seen: at("seen"), middle: at("middle"), lamp: at("lamp"), sky: at("sky"), lies: at("lies") };
    program = fresh;
    return true;
  }
  function load({ mesh, copies, count }: Batch): Drawn {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    const buffers = [mesh, copies].map((data, which) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (const [index, size, stride, from] of which ? [[3, 4, 20, 0], [4, 1, 20, 16]] as const : [[0, 3, 36, 0], [1, 3, 36, 12], [2, 3, 36, 24]] as const) {
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, from);
        gl.vertexAttribDivisor(index, which);
      }
      return buffer;
    });
    return { array, buffers, corners: mesh.length / 9, count };
  }
  function build(next: World, dark: boolean) {
    clearTimeout(later);
    later = undefined;
    const first = !world;
    [world, isDark] = [next, dark];
    const theme = next.theme ?? themes.plain;
    sky = hex((dark ? theme.night : theme.day).back.slice(1));
    if (!program) return;
    for (const { array, buffers } of drawn) {
      gl.deleteVertexArray(array);
      for (const one of buffers) gl.deleteBuffer(one);
    }
    if (sheet) gl.deleteTexture(sheet.texture);
    sheet = undefined;
    const ground = sheetOf(next, dark);
    if (ground) {
      sheet = { texture: gl.createTexture(), lies: ground };
      gl.bindTexture(gl.TEXTURE_2D, sheet.texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ground.image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    const once = (mesh: Batch["mesh"]): Batch => ({ mesh, copies: new Float32Array([0, 0, 1, 0, 0]), count: 1 });
    if (!first || next.scenery.length < portion) {
      drawn = [once(shape(next, dark)), ...batches(next, dark)].map(load);
      return;
    }
    // The first time a large map comes up, the page with its names is there at once. The land follows, then the things, those that brushes laid last.
    drawn = [];
    const things = [...next.scenery].sort((a, b) => Number(!!a.sown) - Number(!!b.sown));
    const more = (from: number) => {
      later = setTimeout(() => {
        later = undefined;
        if (!program) return;
        const some = { ...next, scenery: things.slice(Math.max(0, from), from + portion) };
        drawn.push(...(from < 0 ? [once(shape(next, dark, "land"))] : [once(shape(some, dark, "things")), ...batches(some, dark)]).filter(({ mesh }) => mesh.length).map(load));
        if (from + portion < things.length) more(from + portion);
        onback();
      });
    };
    more(-portion);
  }
  if (!begin()) return undefined;

  const lost = (event: Event) => {
    event.preventDefault();
    clearTimeout(later);
    program = undefined;
    sheet = undefined;
    drawn = [];
  };
  const back = () => {
    if (!begin() || !world) return;
    build(world, isDark);
    onback();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", back);
  return {
    build,
    draw(camera, lamp) {
      if (!program) return;
      const { focus, far, cos, sin } = measures(camera);
      // More than two dots for each point costs a phone a lot and shows nothing.
      const fine = Math.min(2, devicePixelRatio);
      const [w, h] = [Math.round(camera.width * fine), Math.round(camera.height * fine)];
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      gl.viewport(0, 0, w, h);
      gl.clearColor(...(sky as [number, number, number]), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(uniforms.turned, cos, sin, down, flat);
      gl.uniform4f(uniforms.seen, focus, far, camera.width, camera.height);
      gl.uniform2f(uniforms.middle, camera.middle.x, camera.middle.y);
      gl.uniform3f(uniforms.lamp, lamp?.x ?? 0, lamp?.y ?? 0, lamp ? (isDark ? 0.6 : 0.14) : 0);
      gl.uniform3f(uniforms.sky, ...(sky as [number, number, number]));
      gl.uniform4f(uniforms.lies, sheet?.lies.x ?? 0, sheet?.lies.y ?? 0, sheet?.lies.wide ?? 0, sheet?.lies.deep ?? 0);
      for (const { array, corners, count } of drawn) {
        gl.bindVertexArray(array);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, corners, count);
      }
    },
    free() {
      clearTimeout(later);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", back);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
    triangles: () => drawn.reduce((sum, one) => sum + (one.corners / 3) * one.count, 0),
  };
}

/** The thing under a finger: the nearest one whose foot or body is no more than this many pixels away. */
export function under<T extends Spot>(things: readonly T[], at: Spot, place: (thing: T) => Spot, reach = 24): T | undefined {
  let [best, least]: [T | undefined, number] = [undefined, reach];
  for (const one of things) {
    const { x, y } = place(one);
    const far = Math.hypot(x - at.x, y - at.y);
    if (far <= least) [best, least] = [one, far];
  }
  return best;
}
