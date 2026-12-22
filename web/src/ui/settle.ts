export type Side = "here" | "there";
/** Words, and whether only this side has them. */
export type Run = { text: string; only: boolean };

/**
 * Marks what one text has and the other does not, word by word. Over about
 * 1,000 words on both sides it marks everything between the parts they share
 * at the start and the end, so that a long text never holds up the page.
 */
export function differing(mine: string, other: string): Run[] {
  const a = mine.match(/\s+|\S+/g) ?? [];
  const b = other.match(/\s+|\S+/g) ?? [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  const shared = left.length * right.length > 4_000_000 ? new Set<number>() : inBoth(left, right);
  const words = a.map((text, at) => ({
    text,
    only: at >= start && at < a.length - end && !shared.has(at - start),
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

/** Where the words of the longest common run of words stand in `a`. */
function inBoth(a: string[], b: string[]): Set<number> {
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      best[i * width + j] =
        a[i] === b[j]
          ? best[(i + 1) * width + j + 1]! + 1
          : Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!);
  const found = new Set<number>();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      found.add(i++);
      j++;
    } else if (best[(i + 1) * width + j]! >= best[i * width + j + 1]!) i++;
    else j++;
  }
  return found;
}
