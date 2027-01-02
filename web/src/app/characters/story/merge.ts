/** Whether two values hold the same. Both come from the shared core, which
    always writes fields in the same order. */
export const same = (one: unknown, two: unknown) => JSON.stringify(one) === JSON.stringify(two);

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Widest first. Each of them reads all that the ones after it do. */
const READERS: readonly unknown[] = ["everyone", "character", "narrator", "nobody"];
const narrower = (one: unknown, two: unknown) => READERS[Math.max(READERS.indexOf(one), READERS.indexOf(two))];

/** What tells the entries of a list apart. Undefined if nothing does. */
function keyOf(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry;
  if (!isObject(entry)) return undefined;
  const key = entry.id ?? entry.piece;
  if (typeof key === "string") return key;
  // A line of the Ledger, by itself or with whose it is.
  if ("line" in entry) return JSON.stringify([entry.whose, entry.line]);
  // An AI service that may read the story: `own` or `global` with its id.
  const [[kind, id] = [], ...more] = Object.entries(entry);
  return typeof id === "string" && more.length === 0 ? `${kind}:${id}` : undefined;
}

/** Undefined if its entries cannot be told apart. */
function byKey(list: readonly unknown[]): Map<string, unknown> | undefined {
  const entries = new Map<string, unknown>();
  for (const entry of list) {
    const key = keyOf(entry);
    if (key === undefined || entries.has(key)) return undefined;
    entries.set(key, entry);
  }
  return entries;
}

/**
 * Puts what changed here into what another tab or the chat has saved since:
 * lists entry by entry, and entries field by field. Where both changed the
 * same, ours stays. A section that both changed keeps the narrower reader, so
 * that nothing opens up to an AI that one side had kept it from. A mark that the
 * assistant drafted some of it from private things stays if either side has it.
 */
export function merge<T>(base: T, mine: T, theirs: T): T {
  return both(base, mine, theirs) as T;
}

function both(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(mine, base)) return theirs;
  if (same(theirs, base) || same(mine, theirs)) return mine;
  if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs)) {
    return lists(base, mine, theirs) ?? mine;
  }
  if (isObject(base) && isObject(mine) && isObject(theirs)) {
    return withLists(base, mine, theirs);
  }
  return mine;
}

/** The lists that the shared core leaves out while they are empty. Whoever has one and
 * whoever has none have the same shape all the same. */
const LISTS = ["traits", "nicknames", "ties", "left_empty"];

function withLists(base: Fields, mine: Fields, theirs: Fields): Fields {
  /** Each list that somebody has, with the field that it stands behind there. */
  const behind = LISTS.flatMap((list) => {
    const whole = [mine, theirs, base].find((one) => one[list]);
    const fields = Object.keys(whole ?? {});
    return whole ? [[list, fields[fields.indexOf(list) - 1]] as const] : [];
  });
  if (!behind.length) return objects(base, mine, theirs);
  const filled = (all: Fields): Fields =>
    Object.fromEntries(
      Object.entries(all).flatMap(([field, value]) => [
        ...(LISTS.includes(field) ? [] : [[field, value] as const]),
        ...behind.flatMap(([list, after]) => (after === field ? [[list, all[list] ?? []] as const] : [])),
      ]),
    );
  const ours = filled(mine);
  const merged = objects(filled(base), ours, filled(theirs));
  // Of another shape.
  if (merged === ours) return mine;
  return Object.fromEntries(Object.entries(merged).filter(([field, value]) => !LISTS.includes(field) || !same(value, [])));
}

function objects(base: Fields, mine: Fields, theirs: Fields): Fields {
  const fields = Object.keys(mine);
  // Of another shape, so the fields do not belong together.
  if (!same(fields, Object.keys(theirs)) || !same(fields, Object.keys(base))) return mine;
  // A model belongs to its service, so half of each would name none.
  if ("service" in mine && "model" in mine) return mine;
  const merged = Object.fromEntries(
    fields.map((field) => [field, both(base[field], mine[field], theirs[field])]),
  );
  if ("reader" in merged) {
    merged.reader = narrower(mine.reader, theirs.reader);
  }
  for (const mark of ["drafted_from_private", "drafted_from_outside"]) {
    if (mark in merged) merged[mark] = mine[mark] || theirs[mark];
  }
  if ("shipped" in merged) merged.shipped = mine.shipped && theirs.shipped;
  return merged;
}

/** Added on both sides: there is nothing to compare with, so ours stays. */
function added(mine: unknown, theirs: unknown): unknown {
  if (!isObject(mine) || !isObject(theirs) || !("reader" in mine) || !("reader" in theirs)) return mine;
  return { ...mine, reader: narrower(mine.reader, theirs.reader) };
}

function lists(
  base: readonly unknown[],
  mine: readonly unknown[],
  theirs: readonly unknown[],
): unknown[] | undefined {
  const [was, ours, others] = [byKey(base), byKey(mine), byKey(theirs)];
  if (!was || !ours || !others) return undefined;
  const merged = new Map<string, unknown>();
  for (const key of new Set([...ours.keys(), ...others.keys()])) {
    const [here, there] = [ours.get(key), others.get(key)];
    if (here !== undefined && there !== undefined) {
      merged.set(key, was.has(key) ? both(was.get(key), here, there) : added(here, there));
    } else {
      // Taken out on one side. It stays only if the other changed it.
      const left = here ?? there;
      if (!was.has(key) || !same(left, was.get(key))) merged.set(key, left);
    }
  }
  const kept = (keys: Iterable<string>, among: ReadonlyMap<string, unknown>) =>
    [...keys].filter((key) => among.has(key));
  const moved = !same(kept(ours.keys(), was), kept(was.keys(), ours));
  const [first, second] = moved ? [ours, others] : [others, ours];
  const order = kept(first.keys(), merged);
  // What only the second has goes behind the one it follows there.
  let before: string | undefined;
  for (const key of kept(second.keys(), merged)) {
    if (!first.has(key)) order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, key);
    before = key;
  }
  return order.map((key) => merged.get(key));
}
