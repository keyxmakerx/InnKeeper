import type { AuthorNote } from "../../protocol/AuthorNote";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Data } from "../data";
import { readLevels } from "../levels/levels.svelte";

// What the person tells every AI that writes: a text for each level, and the author's note
// of a scene or story. Keeper is told one only when they ask about it.

/** One of these texts as a thing, so that the rules for the person's own things count for it. */
export interface Level {
  id: string;
  name: string;
  level: LibraryLevel;
  text: string;
  summary: "";
  picture: null;
  drafted_from_private: boolean;
  drafted_from_outside: boolean;
}

export const LEVELS: readonly LibraryLevel[] = ["sfw", "nsfw", "edge"];
export const LEVEL_NAMES: Readonly<Record<LibraryLevel, string>> = { sfw: "SFW", nsfw: "NSFW", edge: "Edge" };
/** What Keeper may write into an author's note, which goes along with every reply. */
export const LONGEST_NOTE = 2_000;

type Records = Pick<Data, "get" | "list" | "save" | "remove" | "idFor">;

/** All three stand in one record, so none has an id of its own there. This one is the same
 * on every device. */
const idOf = (data: Pick<Data, "idFor">, level: LibraryLevel) => data.idFor(`level ${level}`);

const levelOf = async (data: Pick<Data, "idFor">, level: LibraryLevel, text = ""): Promise<Level> => ({
  id: await idOf(data, level),
  name: `Your text for ${LEVEL_NAMES[level]}`,
  level,
  text,
  summary: "",
  picture: null,
  drafted_from_private: false,
  drafted_from_outside: false,
});

/** Without their texts, which are read only when the person asks for one. */
export const levelsAs = (data: Pick<Data, "idFor">): Promise<Level[]> => Promise.all(LEVELS.map((level) => levelOf(data, level)));

export const openLevel = async (data: Records, level: LibraryLevel): Promise<Level> =>
  levelOf(data, level, (await readLevels(data))[level]);

export async function openLevelById(data: Records, id: string): Promise<Level | undefined> {
  for (const level of LEVELS) if ((await idOf(data, level)) === id) return openLevel(data, level);
  return undefined;
}

/** Whether the person emptied one of these, which is how such a text is deleted. */
export async function isEmptied(data: Records, ids: readonly string[]): Promise<boolean> {
  if (!ids.length) return false;
  const all = await Promise.all(ids.map((id) => openLevelById(data, id)));
  return all.some((one) => !one?.text);
}

/** An empty one is none. Where it stands among the messages stays as it is. */
export const noteWith = (text: string, now: AuthorNote | null | undefined): AuthorNote | null =>
  text.trim() ? { below: 4, ...now, text } : null;

/** What the person's own words ask about. */
export interface AsksFor {
  levels: readonly LibraryLevel[];
  note: boolean;
  /** They want to see or change such a text, whether or not they said which. */
  any: boolean;
}

const NAMED: Readonly<Record<LibraryLevel, RegExp>> = {
  sfw: /(?<!not )\bsfw\b/i,
  nsfw: /\b(?:nsfw|not sfw)\b/i,
  // “The edge of the woods” is no level.
  edge: /\bEdge\b|\bedge(?= (?:stor|level|text|box|one|note|instruction|context)|[- ]rated)/,
};
export const levelsIn = (words: string): LibraryLevel[] => LEVELS.filter((one) => NAMED[one].test(words));

/** A text of theirs is meant, and not only a story of that level. English only: in another
 * language Keeper says on which page it stands. */
const TEXT =
  /\b(?:box(?:es)?|context|instructions?|guidelines?|notes?|texts?|what (?:i|i['’]ve|i have) (?:wrote|written)|did i write|my words|always|from now on|in general|in (?:all|every|each)|for (?:all|every|each))\b/iu;
const OF_LEVELS = /\b(?:text|box(?:es)?|context|instructions?|notes?|what i wrote) (?:for|of|on) (?:the |my |each |every |all )*levels?\b|\blevels?['’]? (?:text|box|note|context|instruction)/iu;
const NOTE =
  /\bauthor['’]?s?['’]? notes?\b|\b(?:notes?|box|context|instructions?) (?:for|of|on|in|to) (?:this|the|that|my|each|every|a) (?:\p{L}+ )?(?:scene|story)\b|\b(?:scene|story)(?:['’]s)? (?:notes?|context|instructions?|box)\b/iu;

/** Of something new, “in every room” says nothing about a level. Whoever wants a text for
 * a new scene says “note”. */
export function asksFor(words: string, isNew: boolean): AsksFor {
  const levels = !isNew && TEXT.test(words) ? levelsIn(words) : [];
  const note = NOTE.test(words);
  return { levels, note, any: note || levels.length > 0 || OF_LEVELS.test(words) };
}

/** A short answer goes on with what was asked before: “NSFW”, or “a bit shorter”. */
export function goesOn(before: AsksFor, words: string): AsksFor {
  if (!before.any) return before;
  const named = levelsIn(words);
  return { ...before, levels: named.length ? named : before.levels };
}
/** A press on an answer counts for nothing but this: which level they mean, after they asked
 * for such a text. The name of a level says nothing else, whoever wrote it on the button. */
export function picks(before: AsksFor, answer: string): AsksFor {
  const level = LEVELS.find((one) => LEVEL_NAMES[one].toLowerCase() === answer.trim().toLowerCase());
  return before.any && level ? { ...before, levels: [level] } : before;
}
export const ASKS_NOTHING: AsksFor = { levels: [], note: false, any: false };
