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

/** Longer text takes several lines, so that a page can show it in steps. */
const LONGEST = 2000;
/** A longer name is a text in disguise. */
const LONGEST_NAME = 120;
/** From here on, a list no longer counts all the lists around it. */
const DEEP = 20;

/** Something that is being gone through. */
type Open = { label: string; depth: number; keys?: string[]; values: unknown[]; at: number };

const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  (typeof value === "object" && Object.keys(value).length === 0);

/** Never calls itself, because the content decides how deep it goes. */
export function linesOf(content: unknown, title: string): Line[] {
  const lines: Line[] = [];
  const say = (depth: number, label: string, text: string) => {
    for (let from = 0; from < text.length; ) {
      let to = Math.min(from + LONGEST, text.length);
      // Not through the middle of an emoji.
      if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1]!)) to += 1;
      lines.push({ depth, label: from ? "Goes on" : label, text: seen(text.slice(from, to)) });
      from = to;
    }
  };
  const open: Open[] = [];
  const enter = (value: unknown, label: string, depth: number) => {
    if (isEmpty(value)) return;
    if (typeof value !== "object") {
      say(depth, label, String(value));
      return;
    }
    lines.push({ depth, label });
    if (Array.isArray(value)) open.push({ label, depth, values: value, at: 0 });
    else {
      const keys = Object.keys(value!);
      open.push({ label, depth, keys, values: Object.values(value!), at: 0 });
      // The names were written by somebody too.
      const empty = keys.filter((key) => isEmpty((value as Record<string, unknown>)[key]));
      if (empty.length) say(depth + 1, "Left empty", empty.map(words).join(", "));
    }
  };

  enter(content, title, 0);
  for (let now = open.at(-1); now; now = open.at(-1)) {
    if (now.at === now.values.length) {
      open.pop();
      continue;
    }
    const at = now.at++;
    const depth = now.depth + 1;
    let label: string;
    const key = now.keys?.[at];
    if (key === undefined) label = depth < DEEP ? `${now.label} ${at + 1}` : `Number ${at + 1}`;
    else if (key.length <= LONGEST_NAME) label = seen(words(key));
    else {
      if (!isEmpty(now.values[at])) say(depth, "A long name", key);
      label = "What has the long name";
    }
    enter(now.values[at], label, depth);
  }
  return lines;
}

/** `look_back` becomes "Look back". */
function words(key: string): string {
  const text = key.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Names the characters that nobody can see, so that none can hide words or
    turn a line around. What joins and colours emoji stays as it is. */
export const seen = (text: string): string =>
  text.replaceAll(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}]/gu,
    (one) =>
      one === "\n" || one === "\u{200D}" || one === "\u{FE0F}"
        ? one
        : `[U+${one.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}]`,
  );

/** How many lines to show next: 400, or fewer if they are long. */
export function nextStep(lines: Line[], from: number): number {
  let to = from;
  for (let letters = 0; to < lines.length && to < from + 400 && letters < 60_000; to += 1) {
    letters += lines[to]!.text?.length ?? 0;
  }
  return to;
}
