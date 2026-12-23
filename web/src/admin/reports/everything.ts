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
  /** What it is a field of, where many of its kind have the same fields. */
  of?: string;
  /** A setting or a mere heading of InnKeeper's own, with nothing to judge. */
  aside?: boolean;
};

import { CHOICES, FIELDS, isDrawing, NUMBERS, THINGS } from "./settings";

/** Longer text takes several lines, so that a page can show it in steps. */
const LONGEST = 2000;
/** A longer name is a text in disguise. */
const LONGEST_NAME = 120;
/** From here on, a list no longer counts all the lists around it. */
const DEEP = 20;

/** Something that is being gone through. */
type Open = { label: string; of?: string | undefined; depth: number; known: boolean; key?: string; keys?: string[]; values: unknown[]; at: number };

const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  (typeof value === "object" && Object.keys(value).length === 0);

/** Never calls itself, because the content decides how deep it goes. */
export function linesOf(content: unknown, title: string): Line[] {
  const lines: Line[] = [];
  const say = (depth: number, label: string, text: string, aside = false, of?: string) => {
    for (let from = 0; from < text.length; ) {
      let to = Math.min(from + LONGEST, text.length);
      // Not through the middle of an emoji.
      if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1]!)) to += 1;
      lines.push({ depth, label: from ? "Goes on" : label, text: seen(text.slice(from, to)), ...(aside && { aside }), ...(of && { of }) });
      from = to;
    }
  };
  const open: Open[] = [];
  const enter = (value: unknown, label: string, depth: number, known: boolean, key?: string, of?: string) => {
    if (isEmpty(value)) return;
    if (typeof value !== "object") {
      say(depth, label, String(value), known && isSetting(value, key), of);
      return;
    }
    lines.push({ depth, label, ...(known && { aside: true }) });
    if (Array.isArray(value)) open.push({ label, of, depth, known, key, values: value, at: 0 });
    else {
      const keys = Object.keys(value!);
      open.push({ label, of, depth, known, key, keys, values: Object.values(value!), at: 0 });
      // The names that are not ours were written by somebody too.
      const empty = keys.filter((key) => !FIELDS.has(key) && isEmpty((value as Record<string, unknown>)[key]));
      if (empty.length) say(depth + 1, "Left empty", empty.map(words).join(", "));
    }
  };

  enter(content, title, 0, false);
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
    // What stands in a list belongs to the name of the list.
    const known = key === undefined ? now.known : FIELDS.has(key);
    const called = known ? THINGS.get(key ?? now.key ?? "") : undefined;
    const isOne = key === undefined || !Array.isArray(now.values[at]);
    const of = called && isOne ? (key === undefined ? `${called} ${at + 1}` : called) : now.of;
    enter(now.values[at], label, depth, known, key ?? now.key, of);
  }
  return lines;
}

function isSetting(value: unknown, key = ""): boolean {
  if (typeof value !== "string") return NUMBERS.has(key);
  return CHOICES.get(key)?.has(value) || isDrawing(value, key) || (NUMBERS.has(key) && UUID.test(value));
}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Only what there is to judge, each text under its own title. Goes by the lines,
    so whatever is not known to be a setting is in it. */
export function textsOf(lines: Line[]): Line[] {
  const texts: Line[] = [];
  let title: Line | undefined;
  for (const line of lines) {
    if (line.aside) continue;
    const depth = Math.min(line.depth, 1);
    const label = line.of ? `${line.of}: ${line.label === "Named" ? "name" : line.label.toLowerCase()}` : line.label;
    const titled = title?.depth === line.depth && line.label === "Text";
    if (titled) texts.pop();
    texts.push({ depth, label: titled ? title!.text! : label, text: line.text });
    const isTitle = line.label === "Title" && line.text && line.text.length <= LONGEST_NAME;
    title = isTitle ? line : undefined;
  }
  return texts;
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
