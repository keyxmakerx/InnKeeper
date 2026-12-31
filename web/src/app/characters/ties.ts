import type { Kind } from "../../protocol/Kind";
import type { Piece } from "../../protocol/Piece";
import type { Reader } from "../../protocol/Reader";
import type { Tie } from "../../protocol/Tie";
import { hasMinors } from "./level";
import { isPerson, partOf } from "./story/values";

/** Whom a tie leads to and what they are, such as "Tobias, brother". */
export const tieText = ({ name, what }: Pick<Tie, "name" | "what">): string => [name, what].filter(Boolean).join(", ");

/** What to call somebody whom a tie names as well. If the two differ, nobody may miss it. */
export const nameHere = (name: string, inTie: string): string =>
  !name || !inTie || name === inTie ? name || inTie : `${name} (${inTie})`;

/** A tie that stays behind, as the person who wrote it reads of it. */
export interface Behind {
  id: string;
  label: string;
  line: string;
  reader: Reader;
  /** What it says would give something away here. `lost`: whom it leads to can't be found, so nobody can tell. */
  hidden?: "secret" | "lost";
}

/** Its name is a surprise. */
export const isSurprise = (piece: Piece): boolean => piece.spoiler && partOf(piece) === "events";

/** Which ties these are, each with whose it is. `known` is where whom they lead to is looked for.
 * What only the narrator knows has no name here, and an event that is a surprise has none either. */
export function behind(pieces: readonly Piece[], ids: readonly string[], known: readonly Piece[]): Behind[] {
  const all = new Map(pieces.flatMap(({ name, ties = [] }) => ties.map((tie) => [tie.id, { tie, of: name || "No name" }] as const)));
  return ids.flatMap((id): Behind[] => {
    const found = all.get(id);
    if (!found) return [];
    const { tie, of } = found;
    const to = tie.to === null ? undefined : [...pieces, ...known].find((piece) => piece.id === tie.to);
    const hidden = tie.reader === "narrator" || (to && isSurprise(to)) ? "secret" : tie.to !== null && !to ? "lost" : undefined;
    const says = hidden === "secret" ? "a secret" : hidden ? "a connection to somebody who can’t be found" : tieText({ name: nameHere(to?.name ?? "", tie.name), what: tie.what });
    return [{ id, label: `${of}: ${says}`, line: hidden ? "" : tie.line, reader: tie.reader, ...(hidden && { hidden }) }];
  });
}

/** The name in a tie to whoever is played, as the engine has it. */
export const WHOEVER_PLAYS = "{{user}}";
/** The word in a tie to somebody's home, as the engine has it. */
export const LIVES_HERE = "lives here";
/** As the shared core allows them. */
export const TIE_LIMITS = { ties: 40, name: 200, what: 60, line: 200 };

export type Sort = "people" | "place" | "thing";
export type Bond = "family" | "love" | "friends" | "trouble" | "place" | "thing" | "other";

const isKind = ({ kind }: Piece, wanted: string) => "built_in" in kind && kind.built_in === wanted;
export const sortOf = (piece: Piece, kinds: readonly Kind[]): Sort =>
  piece.voice || isPerson(piece, kinds) ? "people" : isKind(piece, "place") ? "place" : "thing";

const PLACE = /\b(lives?|works?|grew up|born|stays?|sleeps?) (here|there)\b/i;
/** Told by the words that people use for it. In what it does not know, it guesses nothing. */
const BONDS: readonly [Bond, RegExp][] = [
  ["love", /\b(wife|husband|spouse|partner|lovers?|married|engaged|fianc[eé]e?|girlfriend|boyfriend|sweetheart|crush|ex|in love|loves?|dating|betrothed)\b/i],
  ["family", /\b((grand|god|step|half|foster)?-?(mother|father|parent|son|daughter|child|brother|sister|sibling|mum|mom|dad)|aunt|uncle|cousin|niece|nephew|twin|family|kin|guardian|ward|\w+-in-law)\b/i],
  ["trouble", /\b(rivals?|enem(y|ies)|nemesis|owes?|owed|debt|hates?|fears?|afraid|hunts?|blackmails?|betray(s|ed)?|distrusts?|traitor|prey|captor|prisoner|wants .* dead)\b/i],
  ["friends", /\b(friends?|boss|employer|employee|colleague|co-?worker|works? (for|with)|neighbou?r|mentor|teacher|student|pupil|apprentice|guest|host|all(y|ies)|captain|crew|room-?mate|house-?mate|customer|client|doctor|patient)\b/i],
];

/** Which kind of line it is in the mind map. */
export function bondOf(what: string, sort: Sort): Bond {
  if (sort !== "people") return sort;
  return BONDS.find(([, words]) => words.test(what))?.[0] ?? "other";
}

/** Where somebody without a page stands is told by the word alone. */
export const sortByWord = (what: string): Sort => (PLACE.test(what) ? "place" : "people");

/** Words to pick, each with what the other side then is, where that is sure. */
export const suggested: Record<Sort, readonly { what: string; back?: string }[]> = {
  people: [
    { what: "brother", back: "sibling" },
    { what: "sister", back: "sibling" },
    { what: "mother", back: "child" },
    { what: "father", back: "child" },
    { what: "best friend", back: "best friend" },
    { what: "partner", back: "partner" },
    { what: "boss" },
    { what: "neighbour", back: "neighbour" },
    { what: "rival", back: "rival" },
  ],
  place: [{ what: LIVES_HERE }, { what: "works here" }, { what: "grew up here" }],
  thing: [{ what: "in their past" }, { what: "owns it" }, { what: "belongs to it" }],
};

/** No word about love is offered where one of the two is under 18. */
export const wordsFor = (sort: Sort, two: readonly Pick<Piece, "age">[]) =>
  suggested[sort].filter(({ what }) => bondOf(what, sort) !== "love" || !hasMinors(two));

/** One line, as short as it may be. */
export const oneLine = (text: string, most: number) => [...text.replace(/[\r\n]+/g, " ")].slice(0, most).join("");

export const newTie = (to: string | null, name: string, more: Partial<Tie> = {}): Tie => ({
  id: crypto.randomUUID(),
  to,
  name: oneLine(name, TIE_LIMITS.name),
  what: "",
  line: "",
  reader: "everyone",
  ...more,
});

/** The ties with this one changed or added. */
export const withTie = (ties: readonly Tie[] = [], tie: Tie): Tie[] =>
  ties.some(({ id }) => id === tie.id) ? ties.map((one) => (one.id === tie.id ? tie : one)) : [...ties, tie];

export const isWhoeverPlays = ({ to, name }: Pick<Tie, "to" | "name">) => to === null && name.trim() === WHOEVER_PLAYS;

/** Whom a tie leads to. `player` is who is played, where somebody is. */
export const leadsTo = (tie: Tie, player: string | undefined): string | undefined =>
  tie.to ?? (isWhoeverPlays(tie) ? player : undefined);

/** What `from` says of `to` first. */
export const sideOf = (from: Piece | undefined, to: string, player: string | undefined): Tie | undefined =>
  from?.ties?.find((tie) => leadsTo(tie, player) === to);
