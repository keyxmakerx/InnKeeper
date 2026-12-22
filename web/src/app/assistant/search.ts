import { lineForAi, sectionsForAi, type Thing } from "./things";

/** Without accents or capitals, so that “jose” finds “José”. */
const plain = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

/** The words to look for. Short ones such as “a” would find everything. */
const wordsOf = (words: string) => [
  ...new Set(plain(words).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1)),
];

/**
 * How well a thing fits, or 0. Looks only at what an AI may read. If a note for
 * no AI counted, an AI could work out its words by asking for one after another.
 */
function fit(thing: Thing, kind: string, words: readonly string[]): number {
  const tags = "tags" in thing.content ? thing.content.tags : [];
  const texts: [number, string][] = [
    [8, thing.name],
    [4, [kind, ...tags].join(" ")],
    [3, lineForAi(thing)],
    [1, sectionsForAi(thing).map(({ title, text }) => `${title} ${text}`).join(" ")],
  ];
  const known = texts.map(([worth, text]) => [worth, plain(text)] as const);
  return words.reduce(
    (sum, word) => sum + (known.find(([, text]) => text.includes(word))?.[0] ?? 0),
    0,
  );
}

/** The best first. Without words, everything by name. */
export function find(
  things: readonly Thing[],
  kindOf: (thing: Thing) => string,
  words: string,
): Thing[] {
  const wanted = wordsOf(words);
  const byName = (a: Thing, b: Thing) => a.name.localeCompare(b.name, undefined, { numeric: true });
  if (!wanted.length) return words.trim() ? [] : [...things].sort(byName);
  return things
    .map((thing) => ({ thing, fit: fit(thing, kindOf(thing), wanted) }))
    .filter(({ fit }) => fit > 0)
    .sort((a, b) => b.fit - a.fit || byName(a.thing, b.thing))
    .map(({ thing }) => thing);
}
