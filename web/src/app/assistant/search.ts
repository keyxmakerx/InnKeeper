import { wholeText } from "../characters/whole";
import { lineForAi, sectionsForAi, type Thing } from "./things";

/** Without accents or capitals, so that “jose” finds “José”. */
export const plain = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

/** The words to look for. Short ones such as “a” would find everything. */
const wordsOf = (words: string) => [
  ...new Set(plain(words).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1)),
];

/** What is looked through, and how much a word in it is worth. */
type Texts = readonly (readonly [worth: number, text: string])[];

/** What fits best comes first, and otherwise the order stays. Without words, everything. */
export function best<T>(all: readonly T[], words: string, textsOf: (one: T) => Texts): T[] {
  const wanted = wordsOf(words);
  if (!wanted.length) return words.trim() ? [] : [...all];
  return all
    .map((one) => {
      const known = textsOf(one).map(([worth, text]) => [worth, plain(text)] as const);
      const fit = wanted.reduce(
        (sum, word) => sum + (known.find(([, text]) => text.includes(word))?.[0] ?? 0),
        0,
      );
      return { one, fit };
    })
    .filter(({ fit }) => fit > 0)
    .sort((a, b) => b.fit - a.fit)
    .map(({ one }) => one);
}

/**
 * Looks only at what an AI may read. If a note for no AI counted, an AI could
 * work out its words by asking for one after another. By name if all else is equal.
 */
export function find(
  things: readonly Thing[],
  kindOf: (thing: Thing) => string,
  words: string,
): Thing[] {
  const byName = things.toSorted((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  return best(byName, words, (thing) => [
    [8, thing.name],
    [4, [kindOf(thing), ...("tags" in thing.content ? thing.content.tags : [])].join(" ")],
    [3, lineForAi(thing)],
    [1, sectionsForAi(thing).map((one) => `${one.title} ${wholeText(one)}`).join(" ")],
  ]);
}
