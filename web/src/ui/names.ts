/** Around the spot that a mark stands on, in pixels. */
export type Box = { left: number; right: number; top: number; bottom: number };

export type Named = {
  id: string;
  /** Where its name would be written. */
  name: Box;
  /** What is always there: its sign, and the faces of those who are at it. */
  rest: readonly Box[];
};

/** This much of one may lie under another. */
const spare = 5;
const meet = (a: Box, b: Box) => a.left + spare < b.right && b.left + spare < a.right && a.top + spare < b.bottom && b.top + spare < a.bottom;

/** Whose names have no room. Of two that would lie on each other, the first in `all` stays. */
export function withoutRoom(all: readonly Named[]): Set<string> {
  const left = new Set<string>();
  const taken: Box[] = [];
  for (const { id, name, rest } of all) {
    if (taken.some((box) => meet(name, box))) left.add(id);
    else taken.push(name);
    taken.push(...rest);
  }
  return left;
}
