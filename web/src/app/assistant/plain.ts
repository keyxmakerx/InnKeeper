import { isNewKind } from "./drafts.svelte";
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
const FIELD = /^\W*(name|line|age|words)\W*:\W*(.*?)\**\s*$/i;
const NAME = /^\W*name\W*:\W*\w/i;
/** Only who reads the section, on a line of its own. */
const READER = /^\W*(everyone|character|narrator|nobody)\W*$/i;

/** The title in a line, also if the model forgot the signs in front of it. */
function headingIn(line: string, usual: readonly string[]): string | undefined {
  const marked = (HEADING.exec(line) ?? BOLD.exec(line))?.[1];
  if (marked) return marked;
  const { title } = titleIn(line);
  return usual.some((one) => isSameTitle(one, title)) ? line : undefined;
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
  const lines = answer.split("\n");
  const begin = (kind: string) => {
    sections = [];
    usual = isNewKind(kind) ? usualSections(kind).map(({ title }) => title) : [];
    drafts.push({ kind, wanted: { sections } });
  };
  for (const [at, line] of lines.entries()) {
    const next = lines[at + 1] ?? "";
    const start = START.exec(line) ?? (NAME.test(next) && isNewKind(line.trim()) ? [line, line.trim()] : null);
    if (start) {
      begin(start[1]!.toLowerCase());
      continue;
    }
    if (!sections && !drafts.length && NAME.test(line) && isCharacter(lines.slice(at))) begin("character");
    if (!sections) said.push(line);
    else if (END.test(line)) sections = undefined;
    else {
      const [, key, value] = (!sections.length && FIELD.exec(line)) || [];
      const heading = headingIn(line, usual);
      if (key) drafts.at(-1)!.wanted[key.toLowerCase()] = value;
      else if (heading) sections.push({ ...titleIn(heading), text: [] });
      else if (!READER.test(line)) sections.at(-1)?.text.push(line);
    }
  }
  return {
    said: said.join("\n").trim(),
    drafts: drafts.map(({ kind, wanted }) => ({
      kind,
      wanted: {
        ...wanted,
        ...(typeof wanted.words === "string" ? { words: wanted.words.split(",") } : {}),
        sections: (wanted.sections as NonNullable<typeof sections>).map(({ text, ...one }) => ({
          ...one,
          text: text.join("\n").trim(),
        })),
      },
    })),
  };
}

const LOOKS = ["Appearance", "Personality"];
/** Whether a draft of a character follows that only lacks its first line. */
function isCharacter([, ...lines]: readonly string[]): boolean {
  const next = lines.find((line) => line.trim()) ?? "";
  if (!/^\W*(line|age)\W*:/i.test(next)) return false;
  return lines.some((line) => {
    const title = headingIn(line, LOOKS);
    return title !== undefined && LOOKS.some((one) => isSameTitle(one, titleIn(title).title));
  });
}
