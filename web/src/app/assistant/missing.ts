/** What is still empty on somebody's page. No AI works it out, and nothing is sent for it. */
import type { EmptyPart } from "../../protocol/EmptyPart";
import type { Piece } from "../../protocol/Piece";
import { wholeText } from "../characters/whole";
import { isStated, textsOf } from "./ages";
import type { Wanted } from "./drafts.svelte";

export interface Gap {
  part: EmptyPart;
  /** What the section is called there, or would be. Empty for what is no section. */
  title: string;
}
/** Somebody with empty parts, as they are on the open page. */
export interface Missing {
  id: string;
  name: string;
  gaps: readonly Gap[];
  /** Nothing but a name stands there. */
  isBare: boolean;
}

/** More people at once are not read. */
export const MOST_PEOPLE = 3;
/** With so many letters a page is not thin, whatever its sections are called: some cards are
 * one long text. A guess. */
const ENOUGH = 600;
/** Named on the line. */
const MOST_NAMED = 3;

/** In the order in which they matter for playing. */
const SECTIONS = [
  ["personality", "Personality"],
  ["appearance", "Appearance"],
  ["way_of_talking", "Way of talking"],
  ["profile", "Profile"],
  ["background", "Background"],
] as const satisfies readonly (readonly [EmptyPart, string])[];
type SectionPart = (typeof SECTIONS)[number][0];
/** People give sections titles of their own. The first that fits counts: a “physical
 * description” is how they look. */
const TITLES: readonly (readonly [SectionPart, RegExp])[] = [
  ["appearance", /\b(?:appearance|looks?|physical|body)\b/i],
  ["way_of_talking", /\b(?:talk(?:s|ing)?|voice|speech|speak(?:s|ing)?|dialogue)\b/i],
  ["background", /\b(?:background|backstory|history|past|biography|bio|origins?)\b/i],
  ["personality", /\b(?:personality|temperament|nature|traits?|demeanou?r)\b|^\W*character\W*$/i],
  ["profile", /\b(?:profile|about|overview|description|basics|who (?:they are|s?he is))\b/i],
];
/** What a section with this title is, if it is one of those. */
const partOf = (title: string): SectionPart | undefined => TITLES.find(([, words]) => words.test(title))?.[0];

/** What is empty and may be filled. A section for no AI counts as filled, also if nothing stands
 * in it, and no AI is told of either. Secrets are never missing. */
export function gapsOf({ summary, age, sections, voice, left_empty: left = [] }: Piece): Gap[] {
  const letters = [summary, voice?.examples ?? "", ...sections.map(wholeText)].join("").trim().length;
  const all: Gap[] = [
    ...(summary.trim() ? [] : [{ part: "line" as const, title: "" }]),
    ...SECTIONS.flatMap(([part, title]): Gap[] => {
      const those = sections.filter((one) => partOf(one.title) === part);
      if (!those.length) return letters < ENOUGH ? [{ part, title }] : [];
      const isEmpty = those.every((one) => one.reader !== "nobody" && !one.locked && !wholeText(one).trim());
      return isEmpty ? [{ part, title: those[0]!.title }] : [];
    }),
    ...(voice && !voice.examples.trim() ? [{ part: "examples" as const, title: "" }] : []),
    ...(age === null ? [{ part: "age" as const, title: "" }] : []),
  ];
  return all.filter(({ part }) => !left.includes(part));
}

export const isBare = ({ summary, sections, voice, age }: Piece): boolean =>
  age === null && ![summary, voice?.examples ?? "", ...sections.map(wholeText)].some((text) => text.trim());

/** What a drafted part fills. */
export const filledBy = ({ what, title }: { what: string; title: string }): EmptyPart | undefined =>
  what === "section" ? partOf(title) : what === "line" || what === "age" || what === "examples" ? what : undefined;

const NAMES: Partial<Record<EmptyPart, string>> = { line: "line under the name", age: "age", examples: "example lines" };
const nameOf = ({ part, title }: Gap): string => NAMES[part] ?? title;

/** For the person: “Tim has no Appearance and no age yet.” */
export function saidOf({ name, gaps, isBare }: Missing): string {
  const who = name.trim() || "Somebody without a name";
  if (isBare) return `${who} has only a name so far.`;
  const named = gaps.slice(0, MOST_NAMED).map((one) => `no ${nameOf(one)}`);
  const more = gaps.length - named.length;
  return `${who} has ${new Intl.ListFormat("en").format([...named, ...(more ? [`${more} more empty ${more === 1 ? "part" : "parts"}`] : [])])}${more ? "" : " yet"}.`;
}

/** For the AI, by the names that its tool has for them. */
export const toFill = (gaps: readonly Gap[]): string =>
  gaps.map(({ part, title }) => (part === "line" || part === "age" || part === "examples" ? part : `section “${title}”`)).join(", ");

export const NO_AGE = "No age stands there, and a guess would be wrong. Ask the person how old they are.";

/** Of what the AI wrote, only what fills one of these parts, if it is empty now. */
export function onlyMissing(wanted: Wanted, now: Piece, asked: readonly EmptyPart[]): { fitting: Wanted; problems: string[] } {
  const gaps = gapsOf(now).filter(({ part }) => asked.includes(part));
  const may = (part: EmptyPart) => gaps.some((one) => one.part === part);
  const isGuess = may("age") && !!wanted.age?.trim() && !isStated(Number(wanted.age), textsOf(now, true));
  return {
    problems: isGuess ? [NO_AGE] : [],
    fitting: {
      line: may("line") ? wanted.line : undefined,
      age: may("age") && !isGuess ? wanted.age : undefined,
      examples: may("examples") ? wanted.examples : undefined,
      // Under the title that stands there, or it would come a second time.
      sections: gaps.flatMap(({ part, title }) => {
        const one = wanted.sections.find((one) => one.title === title) ?? wanted.sections.find((one) => partOf(one.title) === part);
        return one?.text.trim() ? [{ ...one, title }] : [];
      }),
    },
  };
}
