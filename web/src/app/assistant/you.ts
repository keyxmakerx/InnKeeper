/** “{{user}}” as the person reads it on a card. */
const USER = /\{\{user\}\}(['’]s\b)?/gi;
/** What comes before somebody to whom something is done. Not “before” or “until”, after
 * which a sentence can begin. */
const TO = /(?:^|[^\p{L}\p{N}])(?:to|for|with|without|at|by|of|from|on|onto|in|into|near|beside|behind|toward|towards|about|around|against|between|among|over|under|past|opposite|and to|next to)\s+$/iu;
/** Words that are the same after “you” as after a name. */
const SAME_AFTER = /^\s+(?:can|could|will|would|shall|should|may|might|must|had|did)\b/iu;
const ENDS = /^\s*(?:$|[.,;:!?…”"’)\]\n])/u;
/** Where a sentence begins. */
const STARTS = /(?:^|[.!?…:]["”’)]*\s+|\n\s*|[“"(]\s*)$/u;

const upper = (words: string) => words.charAt(0).toLocaleUpperCase("en") + words.slice(1);

/** “Tom looks at you”, but “Ada waits” and never “you waits”. The text says one of the two all
 * through, or it would tell of two people. `name` is of whoever the person plays, if known. */
export function forPerson(text: string, name: string | undefined): string {
  const all = [...text.matchAll(USER)];
  if (!all.length) return text;
  const isRight = ([found, owns]: RegExpExecArray | RegExpMatchArray, at: number) => {
    const [before, after] = [text.slice(0, at), text.slice(at + found.length)];
    return !!owns || TO.test(before) || SAME_AFTER.test(after) || (ENDS.test(after) && !STARTS.test(before));
  };
  const isYou = all.every((one) => isRight(one, one.index));
  return text.replace(USER, (_, owns: string | undefined, at: number) => {
    const words = isYou ? (owns ? "your" : "you") : `${name || "your character"}${owns ?? ""}`;
    return STARTS.test(text.slice(0, at)) ? upper(words) : words;
  });
}
