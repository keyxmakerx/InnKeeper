/** About five lines on a computer. */
const MOST = 420;
/** Cut only if this much more is left, or the button hides less than it takes. */
const SPARE = 80;

/** A text up to the end of a word. Undefined if it is short enough to stand there whole. */
export function beginningOf(text: string): string | undefined {
  const letters = [...text.trim()];
  if (letters.length <= MOST + SPARE) return undefined;
  const start = letters.slice(0, MOST).join("");
  // One word without an end is cut where it is.
  const word = start.search(/\s\S*$/);
  return `${(word > start.length / 2 ? start.slice(0, word) : start).trimEnd()}…`;
}
