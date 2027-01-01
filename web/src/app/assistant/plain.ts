import { isNewKind, NEW_KINDS, type NewKind } from "./drafts.svelte";
import { isForAll, isSameTitle, narrower, titleIn, usualSections } from "./tidy";

/** A draft in the words of a model that cannot call tools. */
export interface Written {
  kind: string;
  wanted: Record<string, unknown>;
}

const START = /^\W*DRAFT\W+(\w+)\W*$/;
const END = /^\W*END( OF)?( DRAFT)?\W*$/;
const HEADING = /^\s*#+\s*(.+?)\s*$/;
/** A line that is bold from end to end. */
const BOLD = /^\s*\*\*([^*]+)\*\*:?\s*$/;
const FIELD = /^\W*(name|nicknames|made up|line|linie|age|alter|words|traits|cast|besetzung)\W*:[\s*_]*(.*?)[*_]*\s*$/iu;
const NAME = /^([\s*_-]*)name\W*:[\s*_]*[^\s*_]/i;
const FIELDS: Record<string, string> = { "made up": "made_up", linie: "line", alter: "age", besetzung: "cast" };
/** “place: Description”, without a line that begins the draft. */
const KIND = /^\W*(\w+)\s*:\s*\S/;
const KINDS = NEW_KINDS.join("|");
/** Nothing but a kind or a ref, or that a draft is there. The card shows that. */
const CODE = new RegExp(`^\\W*((${KINDS})(-\\d+)?|(draft \\w+ (as )?)?draft-\\d+)\\W*$`, "i");

const CHANGES = /^\W*MAP\W*$/;
/** Of a plan for a map. */
const PART = /^\W*(INSIDE|OUTSIDE|AROUND IT)\b/;

/** The changes to a map in an answer, and what was said beside them. */
export function readChanges(answer: string): { said: string; changes?: string } {
  const lines = answer.split("\n");
  // Each part of a plan can have an end of its own, and what comes last counts.
  const last = lines.findLastIndex((line) => PART.test(line));
  const isEnd = (line: string, at: number) => at > last && END.test(line);
  const from = lines.findIndex((line) => CHANGES.test(line));
  if (from < 0) {
    // Small models forget the first line, and not the last.
    const end = lines.findIndex(isEnd);
    return end > 0 ? { said: "", changes: lines.slice(0, end).join("\n") } : { said: answer.trim() };
  }
  const end = lines.findIndex((line, at) => at > from && isEnd(line, at));
  const to = end < 0 ? lines.length : end;
  const said = [...lines.slice(0, from), ...lines.slice(to + 1)].filter((line) => !/^\s*```\w*\s*$/.test(line));
  return { said: said.join("\n").trim(), changes: lines.slice(from + 1, to).join("\n") };
}

/**
 * An answer that broke off, without the draft that it was in the middle of. Undefined if no
 * draft had begun.
 */
export function withoutHalf(answer: string): string | undefined {
  const lines = answer.split("\n");
  const last = lines.findLastIndex((line) => START.test(line));
  if (last < 0) return undefined;
  return lines.slice(last).some((line) => END.test(line)) ? answer : lines.slice(0, last).join("\n");
}

/** The same for an answer with only one draft: the part that it was in the middle of goes. */
export function wholeParts(answer: string): string {
  const lines = answer.split("\n");
  if (lines.some((line) => END.test(line))) return answer;
  const last = lines.findLastIndex((line) => HEADING.test(line) || BOLD.test(line));
  return lines.slice(0, last < 0 ? -1 : last).join("\n");
}

/** Some models repeat what a tool gave back in place of an answer. */
export function isToolAnswer(text: string): boolean {
  if (!/^\s*\{\s*"(draft|problem|done|ref)"/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** An answer without the lines that were only meant for the app. */
export const withoutCodes = (text: string): string =>
  text.split("\n").filter((line) => !CODE.test(line)).join("\n").trim();

/** Only who reads the section, on a line of its own. */
const READER = /^\W*(everyone|character|narrator|nobody)\W*$/i;

interface Title {
  title: string;
  /** What stands behind it on the same line. */
  text?: string;
}
/** “- Looks: tall” and “**Looks:** tall”. */
const LISTED = /^\s*[-*•]\s+[*_]*([^*:.!?]{1,40}?)[*_]*:[*_]*\s+(\S.*)$/;
const BOLD_BEGINNING = /^\s*\*\*([^*:]{1,40}):?\*\*:?\s+(\S.*)$/;
const BEFORE_COLON = /^([^:]{1,40}):[\s*_]*(\S.*)$/;

/** The title in a line, also if the model forgot the signs in front of it. */
function headingIn(line: string, usual: readonly string[], listed?: RegExp): Title | undefined {
  const marked = (HEADING.exec(line) ?? BOLD.exec(line))?.[1];
  if (marked) return { title: marked };
  const isUsual = (title: string) => usual.some((one) => isSameTitle(one, titleIn(title).title));
  if (isUsual(line)) return { title: line };
  const [, title = "", text = ""] = listed?.exec(line) ?? BEFORE_COLON.exec(line.replace(/^\s*[-*•]\s+/, "")) ?? [];
  return listed?.test(line) || isUsual(title) ? { title, text } : undefined;
}

/** How a list of titles is written that begins with this line. */
function listedAs(line: string): RegExp | undefined {
  const signs = NAME.exec(line)?.[1] ?? "";
  if (/[-*]\s/.test(signs)) return LISTED;
  return signs.includes("**") ? BOLD_BEGINNING : undefined;
}

/**
 * Finds the drafts in an answer, in the form that `instructions` ask for. The
 * rest of the answer is what to show as said. What the person `asked` for tells
 * what a draft without its first line is.
 */
export function readDrafts(answer: string, asked = ""): { said: string; drafts: Written[] } {
  const said: string[] = [];
  const drafts: Written[] = [];
  let sections: { title: string; text: string[]; reader?: string }[] | undefined;
  let usual: string[] = [];
  /** Its first line is missing, so nothing says where it ends either. */
  let isLoose = false;
  let listed: RegExp | undefined;
  /** The text of the last section stands behind its title. */
  let isShort = true;
  const lines = answer.split("\n");
  const begin = (kind: string, loose = false) => {
    sections = [];
    isLoose = loose;
    listed = undefined;
    isShort = true;
    usual = isNewKind(kind) ? usualSections(kind).map(({ title }) => title) : [];
    if (hasOpening(kind)) usual.push(OPENING);
    if (kind === "character") usual.push(EXAMPLES);
    drafts.push({ kind, wanted: { sections } });
  };
  for (const [at, line] of lines.entries()) {
    const next = lines[at + 1] ?? "";
    const start = START.exec(line) ?? (NAME.test(next) && isNewKind(line.trim()) ? [line, line.trim()] : null);
    if (start) {
      begin(start[1]!.toLowerCase());
      continue;
    }
    if (!sections && !drafts.length) {
      const kind = KIND.exec(line)?.[1]!.toLowerCase();
      const loose = NAME.test(line) ? looseKind(lines.slice(at), asked) : undefined;
      if (loose) {
        begin(loose, true);
        listed = listedAs(line);
      } else if (isNewKind(kind) && usualSections(kind).some(({ title }) => isSameTitle(title, titleIn(line).title))) {
        begin(kind);
      }
    }
    if (!sections) {
      said.push(line);
      continue;
    }
    if (END.test(line)) {
      sections = undefined;
      continue;
    }
    const [, key, value] = (!sections.length && FIELD.exec(line)) || [];
    const heading = headingIn(line, usual, listed);
    if (key) drafts.at(-1)!.wanted[FIELDS[key.toLowerCase()] ?? key.toLowerCase()] = value;
    else if (heading) {
      isShort = heading.text !== undefined;
      sections.push({ ...titleIn(heading.title), text: isShort ? [heading.text!] : [] });
    } else if (isLoose && isShort && line.trim() && !lines[at - 1]?.trim()) {
      // Such as the next question.
      sections = undefined;
      said.push(line);
    } else {
      const reader = READER.exec(line)?.[1]!.toLowerCase();
      const last = sections.at(-1);
      if (!reader) last?.text.push(line);
      // The narrowest is what a note for nobody comes to.
      else if (last) last.reader = last.reader ? narrower(last.reader, reader) : reader === "nobody" ? "narrator" : reader;
    }
  }
  return { said: said.join("\n").trim(), drafts: drafts.map(inOrder) };
}

/** A draft as the tool takes it. */
function inOrder({ kind, wanted }: Written): Written {
  const all = (wanted.sections as { title: string; text: string[]; reader?: string }[]).map(({ text, ...one }) => ({
    ...one,
    text: text.join("\n").trim(),
  }));
  const isOpening = (one: { title: string; reader?: string }) =>
    hasOpening(kind) && isSameTitle(one.title, OPENING) && isForAll(one);
  const opening = all.find(isOpening);
  const isExamples = (one: { title: string; reader?: string }) =>
    kind === "character" && isSameTitle(one.title, EXAMPLES) && isForAll(one);
  const examples = all.find(isExamples);
  return {
    kind,
    wanted: {
      ...wanted,
      ...(typeof wanted.words === "string" ? { words: wanted.words.split(",") } : {}),
      ...(typeof wanted.nicknames === "string" ? { nicknames: wanted.nicknames.split(",") } : {}),
      ...(typeof wanted.traits === "string" ? { traits: wanted.traits.split(wanted.traits.includes(":") ? ";" : ",") } : {}),
      ...(typeof wanted.cast === "string" ? { cast: wanted.cast.split(",").map((one) => one.trim()) } : {}),
      ...(opening ? { opening: { title: "", text: opening.text } } : {}),
      ...(examples ? { examples: examples.text } : {}),
      sections: all.filter((one) => !isOpening(one) && !isExamples(one)),
    },
  };
}

const OPENING = "Opening";
const EXAMPLES = "Example lines";
const hasOpening = (kind: string) => kind === "character" || kind === "scene";

const LOOKS = ["Appearance", "Personality", OPENING];
/** What a draft is of that only lacks its first line, if that is one. */
function looseKind([first = "", ...others]: readonly string[], asked: string): NewKind | undefined {
  const lines = others.filter((line) => line.trim());
  const listed = listedAs(first);
  if (!lines.slice(0, 2).some((line) => /^\W*(line|linie|age|alter)\W*:/i.test(line))) {
    // Only a draft says who reads a section.
    const saysReader = (line: string) => titleIn(headingIn(line, LOOKS, listed)?.title ?? "").reader !== undefined;
    return lines.some((line) => isLook(line) && saysReader(line)) ? "character" : undefined;
  }
  if (lines.some(isLook)) return "character";
  const titles = lines.flatMap((line) => HEADING.exec(line)?.[1] ?? []).map((title) => titleIn(title).title);
  const has = (kind: NewKind, title: string) => usualSections(kind).some((one) => isSameTitle(one.title, title));
  const fits = SIMPLE_FIRST.filter((kind) => titles.some((title) => has(kind, title)));
  const meant = fits.find((kind) => kind !== "other" && new RegExp(`\\b${kind}\\b`, "i").test(asked));
  if (fits.length) return meant ?? fits.find((kind) => titles.every((title) => has(kind, title))) ?? "other";
  // In another language it has titles of its own.
  return listed && lines.filter((line) => listed.test(line)).length >= 3 ? "character" : undefined;
}
/** Those with fewer usual sections come before others that have the same. */
const SIMPLE_FIRST: readonly NewKind[] = ["other", "place", "faction", "thing", "event", "rule", "plot", "scene"];
const isLook = (line: string) => {
  const title = headingIn(line, LOOKS)?.title;
  return title !== undefined && LOOKS.some((one) => isSameTitle(one, titleIn(title).title));
};
