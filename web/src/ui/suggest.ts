/** Something to pick by typing. */
export type Suggestion = {
  name: string;
  /** What it means, in a sentence. */
  text: string;
  /** Other words that find it. */
  also: readonly string[];
  /** Where it comes from, if it is not ready-made. */
  from?: string;
};

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().trim();

export const isNamed = (one: { name: string }, name: string): boolean => plain(one.name) === plain(name);

/** What fits the typed words, the closest first. Without words, all as they are. */
export function matching(all: readonly Suggestion[], typed: string): Suggestion[] {
  const wanted = plain(typed);
  if (!wanted) return [...all];
  const rank = ({ name, also }: Suggestion) => {
    const own = plain(name);
    if (own.startsWith(wanted)) return 0;
    if (own.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(wanted))) return 1;
    return also.some((word) => plain(word).startsWith(wanted)) ? 2 : 3;
  };
  return [0, 1, 2].flatMap((place) => all.filter((one) => rank(one) === place));
}
