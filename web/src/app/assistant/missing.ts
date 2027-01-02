/** What is still empty on somebody's page. No AI works it out, and nothing is sent for it. */
import type { EmptyPart } from "../../protocol/EmptyPart";
import type { Piece } from "../../protocol/Piece";
import type { Tie } from "../../protocol/Tie";
import { leadsTo, LIVES_HERE, sortByWord, WHOEVER_PLAYS } from "../characters/ties";
import { wholeText } from "../characters/whole";
import { isStated, textsOf } from "./ages";
import type { Wanted } from "./drafts.svelte";
import { tieIn } from "./tied";

/** What can be missing. Clothes are those in the Ledger of the open story, right now. `place` is
 * the description of a place on the map, and then the id is how the map names it. */
export type Part = EmptyPart | "clothes" | "place";
export interface Gap {
  part: Part;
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
  return all.filter(({ part }) => !(left as readonly Part[]).includes(part));
}

export const isBare = ({ summary, sections, voice, age }: Piece): boolean =>
  age === null && ![summary, voice?.examples ?? "", ...sections.map(wholeText)].some((text) => text.trim());

/** What the person's own screen shows of somebody's connections without a press. */
const openTies = ({ ties = [] }: Piece): Tie[] => ties.filter(({ reader }) => reader !== "narrator");

/** What there is around somebody. */
export interface Company {
  /** Everybody else whom the person knows of, as they are here. */
  others: readonly Piece[];
  /** Whom the person plays here. */
  player?: string;
  /** What has this id. Undefined if nothing is found, and then the word of the connection tells. */
  sortOf: (id: string) => "person" | "other" | "hidden" | undefined;
  /** They live somewhere by the map of the story. */
  isHoused?: boolean;
}

/**
 * Whether somebody belongs to nobody, or lives nowhere. What only the narrator knows, and whoever
 * is hidden, count as not there, as in the window that shows all this while playing. So neither
 * this nor its absence tells of a secret.
 */
export function tieGapsOf(piece: Piece, { others, player, sortOf, isHoused = false }: Company): Gap[] {
  const { left_empty: left = [] } = piece;
  const sortOfTie = (tie: Tie) => {
    const to = leadsTo(tie, player);
    return (to === undefined ? undefined : sortOf(to)) ?? (sortByWord(tie.what) === "people" ? "person" : "other");
  };
  const own = openTies(piece).map((tie) => ({ tie, sort: sortOfTie(tie) }));
  const isNamed = others.some((one) => one.id !== piece.id && openTies(one).some((tie) => leadsTo(tie, player) === piece.id));
  const livesSomewhere = isHoused || own.some(({ tie, sort }) => sort !== "hidden" && tie.what.trim().toLowerCase() === LIVES_HERE);
  return [
    ...(isNamed || own.some(({ sort }) => sort === "person") ? [] : [{ part: "ties" as const, title: "" }]),
    ...(livesSomewhere ? [] : [{ part: "home" as const, title: "" }]),
  ].filter(({ part }) => !left.includes(part));
}

/** Whether it is a secret that the two belong together: only the narrator knows it by the page of
 * either, or only the other one. Such a one can count as not there above, so an AI that read of it
 * could be asked to write it for everybody. */
export function isSecretTie(piece: Piece, { to, title }: { to?: string; title: string }, { others, player }: Company): boolean {
  const isSame = (one: string, two: string) => one.trim().toLowerCase() === two.trim().toLowerCase();
  const leads = (from: Piece, id: string | undefined, name: string, readers: readonly string[]) =>
    (from.ties ?? []).some((tie) => readers.includes(tie.reader) && ((id !== undefined && leadsTo(tie, player) === id) || isSame(tie.name, name)));
  const id = to ?? (title === WHOEVER_PLAYS ? player : undefined);
  const other = others.find((one) => (id === undefined ? isSame(one.name, title) : one.id === id));
  return leads(piece, id, title, ["narrator"]) || (!!other && leads(other, piece.id, piece.name, ["narrator", "character"]));
}

/** Nobody but whom they belong to is missing, which can wait for everything else. */
export const canWait = ({ gaps }: Missing): boolean => gaps.every(({ part }) => part === "ties" || part === "home");

/** People and places in the order in which they are named. On a map its places come first, and
 * nobody is looking for whom somebody belongs to. */
export const inOrder = (people: readonly Missing[], places: readonly Missing[], isMap: boolean): Missing[] => {
  const first = people.filter((one) => !canWait(one));
  return isMap ? [...places, ...first] : [...first, ...places, ...people.filter(canWait)];
};

/** What a drafted part fills. */
export const filledBy = ({ what, title, text = "" }: { what: string; title: string; text?: string }): EmptyPart | undefined =>
  what === "tie" ? (tieIn(text)?.what === LIVES_HERE ? "home" : "ties") :
  what === "section" ? partOf(title) : what === "line" || what === "age" || what === "examples" ? what : undefined;

const NAMES: Partial<Record<Part, string>> = {
  clothes: "clothes in the Ledger",
  place: "description",
  line: "line under the name",
  age: "age",
  examples: "example lines",
  ties: "connections",
  home: "home",
};
const nameOf = ({ part, title }: Gap): string => NAMES[part] ?? title;

/** For the person: “Tim has no Appearance and no age yet.” */
export const saidOf = (one: Missing): string => `${whoIs(one)} has ${lacksOf(one)}.`;

/** Whoever lacks the same is said together. */
export function saidOfAll(all: readonly Missing[]): string {
  const same = new Map<string, Missing[]>();
  for (const one of all) same.set(lacksOf(one), [...(same.get(lacksOf(one)) ?? []), one]);
  const said = [...same].map(([lacks, those]) => `${new Intl.ListFormat("en").format(those.map(whoIs))} ${those.length > 1 ? "have" : "has"} ${lacks}.`);
  return said.join(" ");
}

const whoIs = ({ name }: Missing) => name.trim() || "Somebody without a name";
function lacksOf({ gaps, isBare }: Missing): string {
  if (isBare) return "only a name so far";
  const named = gaps.slice(0, MOST_NAMED).map((one) => `no ${nameOf(one)}`);
  const more = gaps.length - named.length;
  return `${new Intl.ListFormat("en").format([...named, ...(more ? [`${more} more empty ${more === 1 ? "part" : "parts"}`] : [])])}${more ? "" : " yet"}`;
}

const TOLD: Partial<Record<Part, string>> = { line: "line", age: "age", examples: "examples", ties: "ties to people", home: "a tie to where they live" };
/** For the AI, by the names that its tool has for them. */
export const toFill = (gaps: readonly Gap[]): string =>
  gaps.filter(({ part }) => part !== "clothes" && part !== "place").map(({ part, title }) => TOLD[part] ?? `section “${title}”`).join(", ");

/** Of what the AI wrote about a place, its line and what everybody may read. `name` is that of
 * a place that gets its page only now. */
export function describing(wanted: Wanted, now: Piece, name?: string): Wanted {
  const open = now.sections.flatMap((one) => (one.reader === "everyone" && !one.locked && !wholeText(one).trim() ? [one.title] : []));
  const texts = wanted.sections.filter(({ text, reader }) => text.trim() && (!reader || reader === "everyone"));
  return {
    ...(name === undefined ? {} : { name }),
    line: wanted.line,
    // An empty section that stands there is filled before another one is added.
    sections: texts.map((one) => {
      const at = open.findIndex((title) => title === one.title);
      const [title = one.title] = open.splice(Math.max(at, 0), 1);
      return { ...one, title };
    }),
  };
}

export const NO_AGE = "No age stands there, and a guess would be wrong. Ask the person how old they are.";

/** Of what the AI wrote, only what fills one of these parts, if it is empty now. */
export function onlyMissing(wanted: Wanted, now: Piece, asked: readonly Part[]): { fitting: Wanted; problems: string[] } {
  const gaps = gapsOf(now).filter(({ part }) => asked.includes(part));
  const may = (part: Part) => gaps.some((one) => one.part === part);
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
