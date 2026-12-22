import type { Spot, Step, Way } from "./map";

/** The shortest way there. Straight across where no way leads. */
export function route(from: string, to: string, ways: readonly Way[]): string[] {
  const came = new Map<string, string | undefined>([[from, undefined]]);
  const queue = [from];
  for (const here of queue) {
    if (here === to) break;
    for (const [a, b] of ways) {
      const next = a === here ? b : b === here ? a : undefined;
      if (next === undefined || came.has(next)) continue;
      came.set(next, here);
      queue.push(next);
    }
  }
  if (!came.has(to)) return [from, to];
  const path: string[] = [];
  for (let at: string | undefined = to; at !== undefined; at = came.get(at)) path.unshift(at);
  return path;
}

/** Which side a way bends to. The same from both ends. */
export const bendOf = (a: string, b: string) => (a < b ? 0.09 : -0.09);

/** A point of a bent way, as the map draws it. */
export function between(a: Spot, b: Spot, bend: number, part: number): Spot {
  const middle = { x: (a.x + b.x) / 2 + (b.y - a.y) * bend, y: (a.y + b.y) / 2 - (b.x - a.x) * bend };
  const rest = 1 - part;
  return {
    x: rest * rest * a.x + 2 * rest * part * middle.x + part * part * b.x,
    y: rest * rest * a.y + 2 * rest * part * middle.y + part * part * b.y,
  };
}

/** The points of a way, in the direction in which it is walked. */
export function lineOf(from: string, to: string, ways: readonly Way[]): readonly Spot[] | undefined {
  const [start, , line] = ways.find(([a, b, points]) => points && ((a === from && b === to) || (a === to && b === from))) ?? [];
  return line && (start === from ? line : [...line].reverse());
}

/**
 * Where somebody is who has done this part of the way, from 0 to 1. Who walks,
 * how far and until when is worked out by the engine from the messages.
 * Nothing if a place is not on the map: that must not give it away.
 */
export function onTheWay(from: string, to: string, done: number, spots: ReadonlyMap<string, Spot>, ways: readonly Way[]): (Spot & { left: boolean }) | undefined {
  const path = route(from, to, ways);
  if (path.some((id) => !spots.has(id))) return undefined;
  if (path.length === 1) return { ...spots.get(to)!, left: false };
  const legs = path.slice(1).map((id, index) => {
    const [a, b] = [spots.get(path[index]!)!, spots.get(id)!];
    const line = lineOf(path[index]!, id, ways);
    return { a, b, line, bend: bendOf(path[index]!, id), long: line ? lengthOf(line) : Math.hypot(a.x - b.x, a.y - b.y) };
  });
  let along = Math.max(0, Math.min(1, done)) * legs.reduce((sum, leg) => sum + leg.long, 0);
  for (const { a, b, line, bend, long } of legs) {
    if (along <= long && line) return onPath(line, long ? along / long : 1);
    if (along <= long) return { ...between(a, b, bend, long ? along / long : 1), left: b.x < a.x };
    along -= long;
  }
  return { ...spots.get(to)!, left: false };
}

/** The same along points that the engine gave, through doors and over stairs. A change of floor takes as long as a step across. */
export function onPath(path: readonly Step[], done: number): (Step & { left: boolean }) | undefined {
  const last = path.at(-1);
  if (!last) return undefined;
  let along = Math.max(0, Math.min(1, done)) * lengthOf(path);
  for (const [index, b] of path.slice(1).entries()) {
    const a = path[index]!;
    const long = lengthOf([a, b]);
    if (along < long) {
      const part = along / long;
      if (a.floor !== b.floor) return { ...(part < 0.5 ? a : b), left: false };
      return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part, floor: a.floor, left: b.x < a.x };
    }
    along -= long;
  }
  return { ...last, left: false };
}
export const lengthOf = (path: readonly Step[]) =>
  path.slice(1).reduce((sum, one, index) => sum + Math.hypot(one.x - path[index]!.x, one.y - path[index]!.y) + (one.floor === path[index]!.floor ? 0 : 1), 0);
