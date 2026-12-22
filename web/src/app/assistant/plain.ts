import { isNewKind, NEW_KINDS } from "./drafts.svelte";
import { isSameTitle, titleIn, usualSections } from "./tidy";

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
const FIELD = /^\W*(name|line|linie|age|alter|words)\W*:[\s*_]*(.*?)[*_]*\s*$/iu;
const NAME = /^([\s*_-]*)name\W*:[\s*_]*[^\s*_]/i;
const FIELDS: Record<string, string> = { linie: "line", alter: "age" };
/** “place: Description”, without a line that begins the draft. */
const KIND = /^\W*(\w+)\s*:\s*\S/;
const KINDS = NEW_KINDS.join("|");
/** Nothing but a kind or a ref, or that a draft is there. The card shows that. */
const CODE = new RegExp(`^\\W*((${KINDS})(-\\d+)?|(draft \\w+ (as )?)?draft-\\d+)\\W*$`, "i");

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
 * rest of the answer is what to show as said.
 */
export function readDrafts(answer: string): { said: string; drafts: Written[] } {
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
      if (NAME.test(line) && isCharacter(lines.slice(at))) {
        begin("character", true);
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
    } else if (!READER.test(line)) sections.at(-1)?.text.push(line);
  }
  return { said: said.join("\n").trim(), drafts: drafts.map(inOrder) };
}

/** A draft as the tool takes it. */
function inOrder({ kind, wanted }: Written): Written {
  const all = (wanted.sections as { title: string; text: string[] }[]).map(({ text, ...one }) => ({
    ...one,
    text: text.join("\n").trim(),
  }));
  const isOpening = ({ title }: Title) => hasOpening(kind) && isSameTitle(title, OPENING);
  const opening = all.find(isOpening);
  return {
    kind,
    wanted: {
      ...wanted,
      ...(typeof wanted.words === "string" ? { words: wanted.words.split(",") } : {}),
      ...(opening ? { opening: { title: "", text: opening.text } } : {}),
      sections: all.filter((one) => !isOpening(one)),
    },
  };
}

const OPENING = "Opening";
const hasOpening = (kind: string) => kind === "character" || kind === "scene";

const LOOKS = ["Appearance", "Personality", OPENING];
/** Whether a draft of a character follows that only lacks its first line. */
function isCharacter([first = "", ...others]: readonly string[]): boolean {
  const lines = others.filter((line) => line.trim());
  if (!lines.slice(0, 2).some((line) => /^\W*(line|linie|age|alter)\W*:/i.test(line))) return false;
  if (lines.some(isLook)) return true;
  // In another language it has titles of its own.
  const listed = listedAs(first);
  return !!listed && lines.filter((line) => listed.test(line)).length >= 3;
}
const isLook = (line: string) => {
  const title = headingIn(line, LOOKS)?.title;
  return title !== undefined && LOOKS.some((one) => isSameTitle(one, titleIn(title).title));
};
