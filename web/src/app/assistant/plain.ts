/** A draft in the words of a model that cannot call tools. */
export interface Written {
  kind: string;
  wanted: Record<string, unknown>;
}

const START = /^\W*DRAFT\W+(\w+)\W*$/;
const END = /^\W*END( OF)?( DRAFT)?\W*$/;
const HEADING = /^#+\s*(.+?)\s*:?\s*$/;
const LINE = /^\W*(name|line|age|words)\W*:\W*(.*?)\**\s*$/i;

/**
 * Finds the drafts in an answer, in the form that `instructions` ask for. The
 * rest of the answer is what to show as said.
 */
export function readDrafts(answer: string): { said: string; drafts: Written[] } {
  const said: string[] = [];
  const drafts: Written[] = [];
  let sections: { title: string; text: string[] }[] | undefined;
  for (const line of answer.split("\n")) {
    const start = START.exec(line);
    if (start) {
      sections = [];
      drafts.push({ kind: start[1]!.toLowerCase(), wanted: { sections } });
      continue;
    }
    if (!sections) said.push(line);
    else if (END.test(line)) sections = undefined;
    else {
      const heading = HEADING.exec(line);
      const [, key, value] = (!sections.length && LINE.exec(line)) || [];
      if (heading) sections.push({ title: heading[1]!, text: [] });
      else if (key) drafts.at(-1)!.wanted[key.toLowerCase()] = value;
      else sections.at(-1)?.text.push(line);
    }
  }
  return {
    said: said.join("\n").trim(),
    drafts: drafts.map(({ kind, wanted }) => ({
      kind,
      wanted: {
        ...wanted,
        ...(typeof wanted.words === "string" ? { words: wanted.words.split(",") } : {}),
        sections: (wanted.sections as { title: string; text: string[] }[]).map(({ title, text }) => ({
          title,
          text: text.join("\n").trim(),
        })),
      },
    })),
  };
}
