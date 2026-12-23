export type Side = "here" | "there";
/** Words, and whether only this side has them. */
export type Run = { text: string; only: boolean };

/**
 * Marks what one text has and the other does not, word by word. Over about
 * 1,000 words on both sides it marks everything between the parts they share
 * at the start and the end, so that a long text never holds up the page.
 */
export function differing(mine: string, other: string): Run[] {
  const { a, shared } = compare(mine, other);
  const words = a.map((text, at) => ({
    text,
    only: !shared.has(at),
  }));
  // A space between two marked words belongs to the mark.
  words.forEach((word, at) => {
    if (!word.text.trim()) word.only = !!(words[at - 1]?.only && words[at + 1]?.only);
  });
  return words.reduce<Run[]>((runs, word) => {
    const last = runs.at(-1);
    if (last?.only === word.only) last.text += word.text;
    else runs.push({ ...word });
    return runs;
  }, []);
}

/** A stretch that both texts have, or what stands in one where the other has something else. */
export type Change = { same: string } | { gone: string; added: string };

/** One text turning into another, in the order of reading. */
export function changes(before: string, now: string): Change[] {
  const { a, b, shared } = compare(before, now);
  const found: Change[] = [];
  let i = 0;
  let j = 0;
  for (const [toA, toB] of [...shared, [a.length, b.length] as const]) {
    if (toA > i || toB > j) {
      const gone = a.slice(i, toA).join("");
      const added = b.slice(j, toB).join("");
      const last = found.at(-1);
      const beforeLast = found.at(-2);
      // A lone space between two changes belongs to them.
      if (last && beforeLast && "same" in last && !last.same.trim() && "gone" in beforeLast) {
        found.pop();
        beforeLast.gone += last.same + gone;
        beforeLast.added += last.same + added;
      } else found.push({ gone, added });
    }
    if (toA < a.length) {
      const last = found.at(-1);
      if (last && "same" in last) last.same += a[toA];
      else found.push({ same: a[toA]! });
    }
    i = toA + 1;
    j = toB + 1;
  }
  return found;
}

/** The words of both, and which of the first stands where in the second. */
function compare(mine: string, other: string) {
  const a = mine.match(/\s+|\S+/g) ?? [];
  const b = other.match(/\s+|\S+/g) ?? [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  const shared = new Map<number, number>();
  for (let at = 0; at < start; at++) shared.set(at, at);
  if (left.length * right.length <= 4_000_000) for (const [i, j] of inBoth(left, right)) shared.set(start + i, start + j);
  for (let at = end; at > 0; at--) shared.set(a.length - at, b.length - at);
  return { a, b, shared: withoutChance(a, b, shared) };
}

/** Without single words such as "and" that two quite different passages only happen to share. */
function withoutChance(a: string[], b: string[], shared: Map<number, number>) {
  const counted = (words: string[], from: number, to: number) => words.slice(from, to).filter((word) => word.trim()).length;
  const runs: { a: number; b: number; long: number }[] = [];
  for (const [i, j] of shared) {
    const last = runs.at(-1);
    if (last && last.a + last.long === i && last.b + last.long === j) last.long++;
    else runs.push({ a: i, b: j, long: 1 });
  }
  const told = runs.filter((run) => counted(a, run.a, run.a + run.long));
  /** How many words differ between two of them, in the longer text. */
  const between = (one = { a: 0, b: 0, long: 0 }, next = { a: a.length, b: b.length }) =>
    Math.max(counted(a, one.a + one.long, next.a), counted(b, one.b + one.long, next.b));
  for (const [at, run] of told.entries())
    if (counted(a, run.a, run.a + run.long) === 1 && between(told[at - 1], run) > 1 && between(run, told[at + 1]) > 1)
      for (let i = run.a; i < run.a + run.long; i++) shared.delete(i);
  return shared;
}

/** The longest run of words that both have in order: where each stands in `a` and in `b`. */
function inBoth(a: string[], b: string[]): Map<number, number> {
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      best[i * width + j] =
        a[i] === b[j]
          ? best[(i + 1) * width + j + 1]! + 1
          : Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!);
  const found = new Map<number, number>();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      found.set(i++, j++);
    } else if (best[(i + 1) * width + j]! >= best[i * width + j + 1]!) i++;
    else j++;
  }
  return found;
}
