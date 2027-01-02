/** A field of an object, or the entry of a list with this key. */
export type Step = string | { entry: string };

/** One thing that both sides changed, each in its own way. */
export interface Clash {
  /** The same as long as it is about the same thing. */
  id: string;
  path: readonly Step[];
  here: unknown;
  there: unknown;
}

export interface Compared {
  /** Both together. Where they clash, it holds what is here until `settle`. */
  joined: unknown;
  clashes: Clash[];
  /** How many changes of only one side are in it. */
  fitted: number;
}

type Fields = Record<string, unknown>;

export const same = (one: unknown, two: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(two);

export const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Widest first. Each of them reads all that the ones after it do. */
const READERS: readonly unknown[] = ["everyone", "character", "narrator", "nobody"];
const narrower = (one: unknown, two: unknown) => READERS[Math.max(READERS.indexOf(one), READERS.indexOf(two))];

/**
 * What decides who may read something, and when a new value lets nobody read
 * more than before. Only that is joined by itself. Everything else is asked,
 * because one side may have written a secret that the other did not know of when
 * it opened the reader.
 */
export const GUARDS: Record<string, (now: unknown, before: unknown) => boolean> = {
  reader: (now, before) =>
    READERS.includes(before) && READERS.indexOf(now) > READERS.indexOf(before),
  hidden: (now) => now === true,
  no_retention: (now) => now === true,
  // The line under the name is for the narrator alone.
  spoiler: (now) => now === true,
  // Nobody but the narrator remembers how the event ended.
  unnoticed: (now) => now === true,
  // Off is never sent at all.
  enabled: (now) => now === false,
  secret: (now) => now === true,
  // Of what the user enjoys: whether a story uses it, and whether a line stays with an
  // AI on the user's own computer.
  taste: (now) => now === false,
  home: (now) => now === true,
  // Of close moments: who may begin, and a theme that waits for a yes.
  may_begin: (now) => now === false,
  yes: (now) => now === false,
  first_move: (now) => now === "only_me",
  // Of the map: it shows where people are that the persona cannot see.
  everyone: (now) => now === false,
  // Of a memory: who is never told it, and who was told it all the same.
  forgotten: (now, before) => within(before, now),
  told: (now, before) => within(now, before),
  present: () => false,
  out_of_character: () => false,
};

/** Whether every entry of the one list is in the other. A missing list is empty. */
function within(few: unknown, all: unknown): boolean {
  const [one, two] = [few ?? [], all ?? []];
  if (!Array.isArray(one) || !Array.isArray(two)) return false;
  return one.every((entry) => two.some((other) => same(entry, other)));
}

/** Nobody sees them, or minds which of the two it is, so nobody is asked. What is here stays. */
const UNSEEN = new Set(["seed", "seen", "written", "made"]);
/** What the person wants to stay empty. A device that has none of it has no such field, and
 * nobody is asked about it. With so many at most, or the story would not open any more. */
const LEFT_EMPTY: Readonly<Record<string, number>> = { left_empty: 10, clothes_left: 100, plain_left: 600 };
/** The same, of a story's own version of a piece. Deeper inside, the words mean more. */
const UNSEEN_OF_OWN = new Set(["change", "turn", "original"]);

/**
 * What belongs together and must never be put together from two sides. With the
 * address of one AI service and the key of another, the key would go to the
 * wrong one.
 */
export const WHOLE: readonly (readonly string[])[] = [
  ["service", "model"],
  ["base_url", "key", "kind", "id"],
  // A memory, and who knows it.
  ["text", "known_by"],
  // Painted ground: which cells, and where they lie.
  ["cells", "grid", "left", "top", "wide", "high"],
  // Things that a brush laid. Each says by its number which of the mix it is.
  ["mix", "laid"],
  // A short form, and the text it was made from.
  ["text", "of"],
  // When an event comes some time.
  ["since", "from", "until"],
  // Whose secret comes out, and which.
  ["piece", "section"],
  // A line of the Ledger, and whether it is a secret.
  ["now", "secret"],
  // Whom the user plays is in no other group.
  ["playing", "elsewhere"],
];

/** What was made from a message's text, and says nothing beside another text. */
const MADE_FROM_TEXT = ["revision", "mark", "ledger", "events", "hints", "first_move", "stamp", "model", "ended"];

/** The fields of this record that stay together. */
function groupOf(names: ReadonlySet<string>, here: Fields, there: Fields) {
  if (["after", "from", "text", "revision"].every((name) => names.has(name))) {
    if (same(here.text, there.text)) return undefined;
    return ["text", ...MADE_FROM_TEXT.filter((name) => names.has(name))];
  }
  return WHOLE.find((all) => all.every((name) => names.has(name)));
}

/**
 * Puts two versions together, field by field and entry by entry. `was` is the
 * last version that both had. Without it nobody can say who changed what, so
 * every difference clashes.
 *
 * What one side wrote is never dropped without a question, and nothing opens up
 * to an AI that one side had kept it from.
 */
export function compare(was: unknown, here: unknown, there: unknown): Compared {
  const found: Compared = { joined: undefined, clashes: [], fitted: 0 };
  found.joined = both(found, [], was, here, there);
  return found;
}

function both(
  found: Compared,
  path: readonly Step[],
  was: unknown,
  here: unknown,
  there: unknown,
): unknown {
  if (same(here, there)) return here;
  const last = path.at(-1);
  // The mark stays if either side has it, even if the other took it off. Hints that
  // one side drafted stay covered even if the other had looked at older ones.
  if (last === "drafted_from_private" || last === "drafted_from_outside" || last === "covered") return Boolean(here || there);
  if (was !== undefined) {
    if (same(here, was) || same(there, was)) {
      found.fitted += 1;
      return same(here, was) ? there : here;
    }
  }
  // Nobody is asked: a wish waits, and a limit is firm.
  if (last === "on" && path.includes("wishes")) return Boolean(here && there);
  if (last === "firmness") return "never";
  // A memory that the user wrote is called the same as the time of a text.
  const small = typeof here !== "object" && typeof there !== "object";
  if (small && typeof last === "string") {
    if (UNSEEN.has(last) || (path.length === 2 && UNSEEN_OF_OWN.has(last))) return here;
  }
  // What an import left over. Nobody sees it, and nothing of it gets lost.
  if (last === "kept" && isFields(here) && isFields(there)) return { ...there, ...here };
  // Together they could let a service read again that one side took off.
  const unsure = (last === "readers" || last === "services") && was === undefined;
  if (!unsure && Array.isArray(here) && Array.isArray(there)) {
    const list = lists(found, path, Array.isArray(was) ? was : undefined, here, there);
    if (list) return list;
  }
  if (isFields(here) && isFields(there) && sameShape(here, there)) {
    return fields(found, path, isFields(was) ? was : undefined, here, there);
  }
  found.clashes.push({ id: JSON.stringify(path), path, here, there });
  return here;
}

/** A choice such as `{ own: id }` or `{ built_in: "person" }` is one thing. */
function sameShape(here: Fields, there: Fields): boolean {
  const [one, two] = [Object.keys(here), Object.keys(there)];
  return one.length > 1 || two.length > 1 || same(one, two);
}

function fields(
  found: Compared,
  path: readonly Step[],
  was: Fields | undefined,
  here: Fields,
  there: Fields,
): Fields {
  const names = new Set([...Object.keys(here), ...Object.keys(there)]);
  const joined: Fields = {};
  const group = groupOf(names, here, there);
  if (group) {
    const part = (side: Fields | undefined) =>
      side && Object.fromEntries(group.map((name) => [name, side[name]]));
    const [before, mine, theirs] = [part(was), part(here), part(there)];
    let chosen = mine;
    if (!same(mine, theirs)) {
      if (before && (same(mine, before) || same(theirs, before))) {
        found.fitted += 1;
        chosen = same(mine, before) ? theirs : mine;
      } else {
        if (group.includes("revision")) {
          // Either text is new to whatever was made from the other one.
          const revision = Math.max(Number(here.revision), Number(there.revision)) + 1;
          Object.assign(mine!, { revision });
          Object.assign(theirs!, { revision });
        }
        const at = [...path, group.join("+")];
        found.clashes.push({ id: JSON.stringify(at), path: at, here: mine, there: theirs });
      }
    }
    Object.assign(joined, chosen);
  }
  for (const name of names) {
    if (group?.includes(name)) continue;
    const [mine, theirs] = [here[name], there[name]];
    // Nobody can see a section that was deleted, so nobody is asked who could read it.
    if (name === "reader" && path[0] === "gone") {
      joined[name] = narrower(mine, theirs);
      continue;
    }
    // What one side wrote is not ours because the other side is.
    if (name === "shipped") {
      if (mine && theirs) joined[name] = true;
      continue;
    }
    // Of a message: somebody may have begun in it, whichever device knows.
    if (name === "first_move" && (mine === true || theirs === true)) {
      joined[name] = true;
      continue;
    }
    const most = LEFT_EMPTY[name];
    if (most !== undefined && !same(mine, theirs)) {
      const [one, two, before] = [mine ?? [], theirs ?? [], was?.[name] ?? []];
      const left = [one, two, before].every(Array.isArray) ? lists(found, [...path, name], before as unknown[], one as unknown[], two as unknown[]) : undefined;
      if (left) {
        // An empty one is never stored.
        if (left.length) joined[name] = left.slice(-most);
        continue;
      }
    }
    const narrows = GUARDS[name];
    const isNew = was && was[name] === undefined && (mine === undefined || theirs === undefined);
    if (isNew && !narrows) {
      // Only one side has it, and it is new there.
      found.fitted += 1;
      joined[name] = mine === undefined ? theirs : mine;
      continue;
    }
    if (narrows && !same(mine, theirs)) {
      const [now, before] = same(mine, was?.[name]) ? [theirs, mine] : [mine, theirs];
      if (was && same(before, was[name]) && narrows(now, before)) {
        found.fitted += 1;
        if (now !== undefined) joined[name] = now;
      } else {
        const at = [...path, name];
        if (mine !== undefined) joined[name] = mine;
        found.clashes.push({ id: JSON.stringify(at), path: at, here: mine, there: theirs });
      }
      continue;
    }
    const value = both(found, [...path, name], was?.[name], mine, theirs);
    if (value !== undefined) joined[name] = value;
  }
  // In the order that the record had.
  return Object.fromEntries([...names].flatMap((name) => (name in joined ? [[name, joined[name]]] : [])));
}

/** What tells the entries of a list apart. Undefined if nothing does. */
export function keyOf(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry;
  if (!isFields(entry)) return undefined;
  const key = entry.id ?? entry.piece;
  if (typeof key === "string") return key;
  // Where somebody goes on a map. Comes first, because the place can change.
  if (typeof entry.who === "string") return entry.who;
  // Things on a map.
  if (typeof entry.place === "string") return entry.place;
  if (typeof entry.from === "string" && typeof entry.to === "string") {
    return JSON.stringify([entry.from, entry.to].sort());
  }
  if (typeof entry.part === "string") return entry.part;
  // What became of a hint at a message.
  if (typeof entry.hint === "string") return JSON.stringify([entry.hint, entry.what]);
  // A line that the Ledger keeps as it is.
  if (typeof entry.whose === "string") return JSON.stringify([entry.whose, entry.line]);
  const [[kind, id] = [], ...more] = Object.entries(entry);
  return typeof id === "string" && more.length === 0 ? `${kind}:${id}` : undefined;
}

function byKey(list: readonly unknown[]): Map<string, unknown> | undefined {
  const entries = new Map<string, unknown>();
  for (const entry of list) {
    const key = keyOf(entry);
    if (key === undefined || entries.has(key)) return undefined;
    entries.set(key, entry);
  }
  return entries;
}

function lists(
  found: Compared,
  path: readonly Step[],
  before: readonly unknown[] | undefined,
  here: readonly unknown[],
  there: readonly unknown[],
): unknown[] | undefined {
  const [was, ours, others] = [byKey(before ?? []), byKey(here), byKey(there)];
  if (!was || !ours || !others) return undefined;
  const joined = new Map<string, unknown>();
  for (const key of new Set([...ours.keys(), ...others.keys()])) {
    const [mine, theirs] = [ours.get(key), others.get(key)];
    if (mine !== undefined && theirs !== undefined) {
      joined.set(key, both(found, [...path, { entry: key }], was.get(key), mine, theirs));
      continue;
    }
    found.fitted += 1;
    // Taken out on one side. It stays only if the other changed it.
    const left = mine ?? theirs;
    if (!was.has(key) || !same(left, was.get(key))) joined.set(key, left);
  }
  const kept = (keys: Iterable<string>, among: ReadonlyMap<string, unknown>) =>
    [...keys].filter((key) => among.has(key));
  const moved = !same(kept(ours.keys(), was), kept(was.keys(), ours));
  const [first, second] = moved || !before ? [ours, others] : [others, ours];
  const order = kept(first.keys(), joined);
  // What only the second has goes behind the one it follows there.
  let last: string | undefined;
  for (const key of kept(second.keys(), joined)) {
    if (!first.has(key)) order.splice(last === undefined ? 0 : order.indexOf(last) + 1, 0, key);
    last = key;
  }
  return order.map((key) => joined.get(key));
}

export type Picked = "here" | "there" | "both";

/** The joined version with what was picked. */
export function settle(
  { joined, clashes }: Compared,
  picks: Readonly<Record<string, Picked | undefined>>,
): unknown {
  let whole = joined;
  for (const { id, path, here, there } of clashes) {
    const pick = picks[id];
    if (!pick || pick === "here") continue;
    const value = pick === "both" ? `${here}\n\n${there}` : there;
    whole = put(whole, path, value);
  }
  return whole;
}

function put(inside: unknown, [step, ...rest]: readonly Step[], value: unknown): unknown {
  if (step === undefined) return value;
  if (typeof step !== "string") {
    const list = inside as unknown[];
    return list.map((entry) => (keyOf(entry) === step.entry ? put(entry, rest, value) : entry));
  }
  const fields = inside as Fields;
  // Several fields that belong together.
  if (step.includes("+")) return { ...fields, ...(value as Fields) };
  if (value === undefined && rest.length === 0) {
    const { [step]: _, ...others } = fields;
    return others;
  }
  return { ...fields, [step]: put(fields[step], rest, value) };
}
