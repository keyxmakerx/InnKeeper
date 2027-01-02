import type { LedgerLine } from "../../protocol/LedgerLine";
import type { LedgerStart } from "../../protocol/LedgerStart";
import type { Outfit } from "../../protocol/Outfit";
import type { StartLine } from "../../protocol/StartLine";
import type { Worn } from "../../protocol/Worn";
import { type LedgerLine as ShownLine, mostLines, type Outfit as ShownOutfit } from "../../ui/ledger";
import { lineName } from "./drafted";
import { same } from "./story/merge";

/** `LEDGER_LIMITS.pieces` and `LEDGER_LIMITS.outfits` in inn-protocol. */
export const MOST_PIECES = 12;
export const MOST_OUTFITS = 30;

const CLOTHING = "clothing";

/** Only the words count in a name, as in the engine: "Bite-mark" is "bite mark". */
export const wordsOf = (name: string): string =>
  name.toLowerCase().match(/[\p{Alphabetic}\p{N}]+/gu)?.join(" ") ?? name.toLowerCase();

/** The line that is meant by a name. Built-in ones have rules of their own. */
export function named(name: string): LedgerLine {
  const words = wordsOf(name);
  if (words === "doing" || words === "feeling") return words;
  return ["clothing", "clothes", "wearing"].includes(words) ? CLOTHING : { other: name };
}

/** A feeling is always between a character and the narrator. */
export const withSecrecy = (line: ShownLine): ShownLine =>
  !("pieces" in line) && named(line.name) === "feeling" ? { ...line, secret: "always" } : line;

/** What most people have something to say about when a story begins. Always there to fill in,
 * under the names that the AI of the Ledger uses too (`form.rs` in inn-engine). */
const USUAL = ["Doing", "Feeling", "Carries", "Wound"];
const isUsual = (name: string) => USUAL.some((one) => wordsOf(one) === wordsOf(name));
const empty = (name: string): ShownLine => withSecrecy({ id: JSON.stringify(named(name)), name, text: "", fixed: true });
const isEmpty = (line: ShownLine) => "text" in line && !line.text;

/** The page once somebody has written a line. One with the name of a usual line that is still
 * empty takes its place. */
export function withLine(shown: readonly ShownLine[], line: ShownLine): ShownLine[] {
  const now = withSecrecy(line);
  const at = shown.findIndex(({ id }) => id === line.id);
  const place = at >= 0 ? at : shown.findIndex((one) => isEmpty(one) && one.fixed && wordsOf(one.name) === wordsOf(line.name));
  return place < 0 ? [...shown, now] : shown.with(place, now);
}
/** A usual line stays, and is empty again. */
export const withoutLine = (shown: readonly ShownLine[], { id, name }: ShownLine): ShownLine[] =>
  isUsual(name) ? shown.map((one) => (one.id === id ? empty(name) : one)) : shown.filter((one) => one.id !== id);

/** A starting page as the screen shows it, with the clothing first and then the usual lines. */
export function shownLines({ lines }: LedgerStart): ShownLine[] {
  const pieces = lines.flatMap(({ line, now, secret }) =>
    typeof line === "object" && "piece" in line && typeof now === "string"
      ? [{ id: line.piece, name: line.piece, state: now, secret }]
      : [],
  );
  const others = lines.flatMap(({ line, now, secret }): ShownLine[] => {
    if (typeof line === "object" && "piece" in line) return [];
    const one = { id: JSON.stringify(line), name: lineName(line), secret };
    if (typeof now === "string") return [withSecrecy({ ...one, text: now })];
    return "by" in now ? [] : [{ ...one, now: now.now, most: now.most }];
  });
  const clothing: ShownLine = { id: CLOTHING, name: "Clothing", fixed: true, pieces };
  const isFull = others.length + 1 >= mostLines;
  const usual = USUAL.flatMap((name) => others.find((one) => wordsOf(one.name) === wordsOf(name)) ?? (isFull ? [] : empty(name)));
  return [clothing, ...usual, ...others.filter((one) => !usual.includes(one))];
}

export const shownOutfits = ({ outfits }: LedgerStart): ShownOutfit[] =>
  outfits.map((one) => ({ ...one, pieces: one.pieces.map((worn) => ({ ...worn, id: worn.name })) }));

/**
 * What is shown now, with the entries themselves from before where they still say
 * the same. A field that is given a new one forgets what is being typed in it.
 */
export function asBefore<T extends { id: string }>(before: readonly T[], now: readonly T[]): T[] {
  return now.map((one) => {
    const old = before.find(({ id }) => id === one.id);
    if (!old) return one;
    if (same(old, one)) return old;
    const [had, has] = [old, one] as { pieces?: { id: string }[] }[];
    return had!.pieces && has!.pieces ? { ...one, pieces: asBefore(had!.pieces, has!.pieces) } : one;
  });
}

/** What can be stored of the page, and why the rest cannot be. */
export interface Fitting<T> {
  fits: T[];
  /** One sentence for each reason. What is only not filled in yet has none. */
  left: string[];
}

/** Keeps the first of each name, and no more than fit. */
function pick<T extends { name: string }>(all: readonly T[], most: number, tooMany: string): Fitting<T> {
  const seen = new Set<string>();
  const left = new Set<string>();
  const fits = all.filter(({ name }) => {
    if (!name) return false;
    const words = wordsOf(name);
    if (seen.has(words)) left.add(`“${name}” is there twice. Give one of them another name.`);
    else if (seen.size >= most) left.add(tooMany);
    else return seen.add(words);
    return false;
  });
  return { fits, left: [...left] };
}

const clothes = <T extends { name: string }>(pieces: readonly T[]) =>
  pick(pieces, MOST_PIECES, `Only ${MOST_PIECES} pieces fit.`);

export function storedLines(shown: readonly ShownLine[]): Fitting<StartLine> {
  const worn = clothes(shown.flatMap((line) => ("pieces" in line ? line.pieces : [])));
  const left = [...worn.left];
  const filled = shown.filter((line) => {
    if ("pieces" in line || ("text" in line && !line.text)) return false;
    const kind = named(line.name);
    if (kind === CLOTHING) left.push("Clothes have a line of their own already. Add a piece there.");
    else if ("most" in line && typeof kind === "string") {
      left.push(`“${line.name}” holds words. Give the number another name.`);
    } else return true;
    return false;
  });
  const room = mostLines - (worn.fits.length ? 1 : 0);
  const others = pick(filled, room, `Only ${mostLines} lines fit.`);
  return {
    fits: [
      ...worn.fits.map(({ name, state, secret }) => ({ line: { piece: name }, now: state, secret: !!secret })),
      ...others.fits.flatMap((line) => {
        if ("pieces" in line) return [];
        const now = "text" in line ? line.text : { now: line.now, most: line.most };
        return [{ line: named(line.name), now, secret: !!line.secret }];
      }),
    ],
    left: [...left, ...others.left],
  };
}

export function storedOutfits(shown: readonly ShownOutfit[]): Fitting<Outfit> {
  const some = pick(shown, MOST_OUTFITS, `Only ${MOST_OUTFITS} outfits fit.`);
  const left = [...some.left];
  const fits = some.fits.map(({ id, name, pieces }) => {
    const worn = clothes(pieces);
    left.push(...worn.left.map((why) => `${name}: ${why}`));
    return { id, name, pieces: worn.fits.map(({ name, state }): Worn => ({ name, state })) };
  });
  return { fits, left };
}
