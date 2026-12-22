/**
 * Turns reported content into lines of plain text. It goes through the data and
 * not through a list of known fields, so nothing in it can stay out of sight,
 * whoever wrote it and whichever version made it.
 */
export type Line = {
  /** How far inside other things it stands. */
  depth: number;
  label: string;
  /** Undefined for a line that only names what follows. */
  text?: string;
};

/** Leaves out only what holds nothing: null, empty text and empty lists. */
export function linesOf(value: unknown, label: string, depth = 0): Line[] {
  if (value === null || value === undefined || value === "") return [];
  if (typeof value !== "object") return [{ depth, label, text: seen(String(value)) }];
  const inside = Array.isArray(value)
    ? value.flatMap((one, at) => linesOf(one, `${label} ${at + 1}`, depth + 1))
    : Object.entries(value).flatMap(([key, one]) => linesOf(one, words(key), depth + 1));
  return inside.length ? [{ depth, label }, ...inside] : [];
}

/** `look_back` becomes "Look back". */
function words(key: string): string {
  const text = seen(key).replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Names the characters that nobody can see, so that none can hide words or
    turn a line around. The joiner inside emoji stays as it is. */
export const seen = (text: string): string =>
  text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\u{E0100}-\u{E01EF}]/gu, (one) =>
    one === "\n" || one === "\u{200D}"
      ? one
      : `[U+${one.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}]`,
  );
