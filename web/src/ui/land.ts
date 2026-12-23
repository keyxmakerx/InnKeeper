import { inside, outlines, type Room, type Spot } from "./map";

/** A round piece of land. */
export type Disc = Spot & { wide: number };

/** Points along a line that are no further apart than this. */
export function spaced(line: readonly Spot[], apart: number): Spot[] {
  const out = line.slice(0, 1);
  for (const [index, b] of line.slice(1).entries()) {
    const a = line[index]!;
    const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.05, apart)));
    for (let i = 1; i <= count; i++) out.push({ x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count });
  }
  return out;
}
/** One of several things that stand close together is enough to bring land for all of them. */
export function sparse<T extends Spot>(things: readonly T[]): T[] {
  const taken = new Set<string>();
  return things.filter(({ x, y }) => {
    const near = `${Math.round(x / 0.35)} ${Math.round(y / 0.35)}`;
    return !taken.has(near) && taken.add(near);
  });
}
/** Circles that leave no gap over some ground, about as many for a large piece as for a small one. */
export function cover(room: Room): [Spot, number][] {
  if (room.line !== undefined) return outlines(room).flatMap((edge) => spaced(edge, 0.3).map((spot): [Spot, number] => [spot, room.line! / 2 + 0.16]));
  const step = Math.max(0.26, Math.sqrt((room.wide * room.deep) / 60));
  const spots: Spot[] = outlines(room).flatMap((edge) => (edge.length ? spaced([...edge, edge[0]!], step * 0.45) : []));
  for (let x = room.x + step / 2; x < room.x + room.wide; x += step) for (let y = room.y + step / 2; y < room.y + room.deep; y += step) if (inside(room, { x, y })) spots.push({ x, y });
  return spots.map((spot) => [spot, step * 0.8]);
}

/** Places further apart than this lie on land of their own. */
const FAR = 5;
/** Land from each place to the next one, where no way leads there. A few places are one country and no islands. */
export function bridges(spots: ReadonlyMap<string, Spot>, ways: readonly (readonly [string, string, ...unknown[]])[]): Disc[] {
  const joined = new Set(ways.flatMap(([a, b]) => [`${a}\n${b}`, `${b}\n${a}`]));
  const left = new Map([...spots].map(([id, spot]) => [id, { id, spot, far: Infinity, from: spot }]));
  const out: Disc[] = [];
  // Always the nearest one next, seen from all that belong together already.
  while (left.size) {
    const next = [...left.values()].reduce((a, b) => (b.far < a.far ? b : a));
    left.delete(next.id);
    if (next.far > 0 && next.far <= FAR) {
      const line = spaced([next.from, next.spot], 0.25);
      out.push(...line.map((spot, index) => ({ ...spot, wide: 0.32 + 0.2 * Math.abs((2 * index) / (line.length - 1) - 1) })));
    }
    for (const one of left.values()) {
      const far = joined.has(`${next.id}\n${one.id}`) ? 0 : Math.hypot(one.spot.x - next.spot.x, one.spot.y - next.spot.y);
      if (far < one.far) Object.assign(one, { far, from: next.spot });
    }
  }
  return out;
}

/** Bays that are narrower than twice this are land too. */
const NARROW = 0.5;
/** No finer than this many squares, however large the map is. */
const MOST = 40_000;
/**
 * More land for the gaps between these: those that land goes all the way around, and
 * narrow bays. Otherwise a town with a few ways through it looks as if it stood among pits.
 */
export function gaps(land: readonly Disc[]): Disc[] {
  if (land.length < 3) return [];
  const edge = NARROW * 2;
  const [left, top, right, bottom] = land.reduce(
    ([a, b, c, d], { x, y, wide }) => [Math.min(a, x - wide), Math.min(b, y - wide), Math.max(c, x + wide), Math.max(d, y + wide)] as const,
    [Infinity, Infinity, -Infinity, -Infinity] as const,
  );
  const [across, along] = [right - left + 2 * edge, bottom - top + 2 * edge];
  const size = Math.max(0.12, Math.sqrt((across * along) / MOST));
  const [columns, rows] = [Math.ceil(across / size), Math.ceil(along / size)];
  const middle = (at: number): Spot => ({ x: left - edge + ((at % columns) + 0.5) * size, y: top - edge + (Math.floor(at / columns) + 0.5) * size });
  /** Marks every square whose middle is in this circle. */
  const mark = (squares: Uint8Array, { x, y, wide }: Disc) => {
    const [cx, cy] = [(x - left + edge) / size - 0.5, (y - top + edge) / size - 0.5];
    const reach = wide / size;
    for (let row = Math.max(0, Math.ceil(cy - reach)); row <= Math.min(rows - 1, cy + reach); row++) {
      const half = Math.sqrt(Math.max(0, reach ** 2 - (row - cy) ** 2));
      const from = Math.max(0, Math.ceil(cx - half));
      squares.fill(1, row * columns + from, Math.max(row * columns + from, row * columns + Math.min(columns - 1, Math.floor(cx + half)) + 1));
    }
  };
  const covered = new Uint8Array(columns * rows);
  const near = new Uint8Array(columns * rows);
  for (const one of land) {
    mark(covered, one);
    mark(near, { ...one, wide: one.wide + NARROW });
  }
  // How far each square is from what lies outside, going in from the edge of the map.
  const far = new Float32Array(columns * rows).fill(Infinity);
  const next = [0];
  far[0] = 0;
  while (next.length) {
    const at = next.pop()!;
    const column = at % columns;
    for (const [to, is] of [[at - 1, column > 0], [at + 1, column < columns - 1], [at - columns, at >= columns], [at + columns, at < columns * (rows - 1)]] as const) {
      if (!is || near[to] || far[to] === 0) continue;
      far[to] = 0;
      next.push(to);
    }
  }
  const step = (at: number, from: number, by: number, is: boolean) => {
    if (is && far[from]! + by < far[at]!) far[at] = far[from]! + by;
  };
  const slant = size * Math.SQRT2;
  for (let at = 0; at < far.length; at++) {
    const [first, last] = [at % columns === 0, at % columns === columns - 1];
    step(at, at - 1, size, !first);
    step(at, at - columns, size, at >= columns);
    step(at, at - columns - 1, slant, !first && at >= columns);
    step(at, at - columns + 1, slant, !last && at >= columns);
  }
  for (let at = far.length - 1; at >= 0; at--) {
    const [first, last, below] = [at % columns === 0, at % columns === columns - 1, at + columns < far.length];
    step(at, at + 1, size, !last);
    step(at, at + columns, size, below);
    step(at, at + columns + 1, slant, !last && below);
    step(at, at + columns - 1, slant, !first && below);
  }
  const open = Array.from(far.keys()).filter((at) => !covered[at] && far[at]! > NARROW + size);
  const out: Disc[] = [];
  // The widest first, so that a few of them do.
  for (const at of open.sort((a, b) => far[b]! - far[a]!)) {
    if (covered[at]) continue;
    // Counted along the squares, a slanting way comes out up to a twelfth too long.
    const one = { ...middle(at), wide: Math.min(1.2, Math.max(0, far[at]! / 1.083 - NARROW)) + size };
    // A little less than it is, because it is drawn with corners.
    mark(covered, { ...one, wide: one.wide * 0.85 });
    out.push(one);
  }
  return out;
}
