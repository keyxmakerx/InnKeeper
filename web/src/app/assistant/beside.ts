/**
 * What a character has beside their texts: outfits, how they begin a story, how much they
 * say, how important they are, and tags. The assistant reads and drafts it as short texts,
 * one for each outfit and each line, so that the person can change them on the card.
 */
import type { Importance } from "../../protocol/Importance";
import type { LedgerValue } from "../../protocol/LedgerValue";
import type { Outfit } from "../../protocol/Outfit";
import type { Piece } from "../../protocol/Piece";
import type { StartLine } from "../../protocol/StartLine";
import type { Voice } from "../../protocol/Voice";
import type { Wordiness } from "../../protocol/Wordiness";
import { newPiece } from "../../engine";
import { importanceNames, importances } from "../../ui/importance";
import { highestNumber, longestName, longestValue, mostLines } from "../../ui/ledger";
import { lineName, valueText } from "../characters/drafted";
import { MOST_OUTFITS, MOST_PIECES, named, wordsOf } from "../characters/starting";
import { isCourting } from "../chat/moods";
import type { Field } from "./apply";

export const BESIDE = ["outfit", "starts", "says", "speaks_up", "importance", "tags"] as const;
export type Beside = (typeof BESIDE)[number];
export type BesideField = Pick<Field, "title" | "id" | "home" | "isSecret"> & { what: Beside };
export const isBeside = (what: string): what is Beside => (BESIDE as readonly string[]).includes(what);

/** The title of all that somebody wears when a story begins. */
export const WEARS = "Wears";
export const GONE = "Taken out";
/** As the page of a character calls them. */
const SAYS: Record<Wordiness, string> = { few_words: "Few words", usual: "Usual", talkative: "A lot" };
const MOST_TAGS = 100;

interface Garment {
  name: string;
  state: string;
  secret: boolean;
}

const SECRET = "secret";
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const isWears = (title: string): boolean => wordsOf(title) === wordsOf(WEARS) || named(title) === "clothing";
const isSameName = (one: string, two: string) => wordsOf(one) === wordsOf(two);
/** A line by its name, whichever way it is written. */
const isLine = (line: StartLine["line"], title: string) => {
  const it = named(title);
  return typeof it === "string" ? line === it : typeof line === "object" && "other" in line && isSameName(line.other, title);
};

/** “Grey cloak, boots (open), knife (up the sleeve, secret)”. */
export function clothesText(all: readonly { name: string; state: string; secret?: boolean }[]): string {
  return all
    .map(({ name: called, state: how, secret }) => {
      // They have a meaning in this text.
      const name = oneLine(called.replace(/[,;]/g, " "));
      const state = oneLine(how.replace(/[()]/g, " "));
      const marks = [...(state && state !== "worn" ? [state] : []), ...(secret ? [SECRET] : [])];
      return marks.length ? `${name} (${marks.join(", ")})` : name;
    })
    .join(", ");
}

/** Undefined if it cannot be stored like that. */
function clothesIn(text: string): Garment[] | undefined {
  // Not at a comma inside of brackets.
  const parts = text.split(/[,;\n](?![^()]*\))/u).map(oneLine).filter(Boolean);
  const all = parts.map((part): Garment => {
    const [, name = part, marks = ""] = /^(.*?)\s*\(([^()]*)\)\.?$/u.exec(part) ?? [];
    const those = marks.split(",").map((one) => one.trim()).filter(Boolean);
    const state = those.filter((one) => one.toLowerCase() !== SECRET).join(", ");
    return { name: name.trim().replace(/\.$/, ""), state: state || "worn", secret: those.some((one) => one.toLowerCase() === SECRET) };
  });
  const isBad = ({ name, state }: Garment, at: number) =>
    !wordsOf(name) || [...name].length > longestName || [...state].length > longestValue || all.findIndex((one) => isSameName(one.name, name)) !== at;
  return !all.length || all.length > MOST_PIECES || all.some(isBad) ? undefined : all;
}

/** What somebody new has on, made to fit: no AI is asked again because of a long word. Empty if
 * nothing of it is a garment. */
export function dressedIn(text: string): string {
  if (/^\W*(?:none|nothing|n\/?a|unknown)\b[^,;]*$/i.test(text)) return "";
  if (clothesIn(text) && !/(?:^|,)\s*no /i.test(text)) return text;
  const fitting = text.split(/[,;\n](?![^()]*\))/u).map(oneLine).flatMap((part) => {
    const isLong = [...part].length > longestName && !part.includes("(");
    // “A scarf tied over her hair”, and then “an apron over a shirt”.
    const all = isLong ? part.replace(/ (?:with|that|which|tied|from|in|at|on) .*$/i, "").split(/ (?:over|under|and|beneath) /i) : [part];
    return all.flatMap((one) => {
      const whole = one.replace(/^(?:and|an?|the|his|her|their) /i, "");
      // “Heavy ring of kitchen keys” says more than “heavy ring”, if there is room for it.
      const name = [...whole].length > longestName && !whole.includes("(") ? whole.replace(/ of .*$/i, "") : whole;
      // “No hat” is nothing to wear.
      return /^no /i.test(name) ? [] : (clothesIn(name) ?? []);
    });
  });
  return clothesText(fitting.filter(({ name }, at) => fitting.findIndex((one) => isSameName(one.name, name)) === at).slice(0, MOST_PIECES));
}

const NUMBER = /^(\d{1,4})\s*(?:of|\/)\s*(\d{1,4})$/;
/** Words, or a number with a most, such as 30 of 50. Built-in lines hold only words. */
function valueIn(title: string, text: string): LedgerValue | undefined {
  const said = oneLine(text);
  const [, now, most] = NUMBER.exec(said) ?? [];
  if (most !== undefined && typeof named(title) === "object") {
    const [one, all] = [Number(now), Number(most)];
    return all >= 1 && all <= highestNumber && one <= all ? { now: one, most: all } : undefined;
  }
  return said && [...said].length <= longestValue ? said : undefined;
}

const ledgerOf = (piece: Piece) => piece.voice?.ledger ?? { lines: [], outfits: [] };
const worn = (lines: readonly StartLine[]) =>
  lines.flatMap(({ line, now, secret }) => (typeof line === "object" && "piece" in line ? [{ name: line.piece, state: valueText(now), secret }] : []));

/** What stands there now. Undefined if somebody cannot have it, and empty if they have none yet. */
export function besideNow(piece: Piece, { what, title }: Pick<BesideField, "what" | "title">): string | undefined {
  // A persona gets a voice with the first outfit, and lore never has one.
  const isPerson = piece.voice !== null || ("built_in" in piece.kind && piece.kind.built_in === "person");
  if (!isPerson) return what === "tags" ? piece.tags.join(", ") : what === "importance" ? importanceNames[piece.importance] : undefined;
  const { lines, outfits } = ledgerOf(piece);
  switch (what) {
    case "outfit":
      return clothesText(outfits.find(({ name }) => isSameName(name, title))?.pieces ?? []);
    case "starts": {
      if (isWears(title)) return clothesText(worn(lines));
      const line = lines.find((one) => isLine(one.line, title));
      return line ? valueText(line.now) : "";
    }
    case "says":
      return piece.voice ? SAYS[piece.voice.wordiness] : undefined;
    case "speaks_up":
      return piece.voice ? `${piece.voice.talkativeness}%` : undefined;
    case "importance":
      return importanceNames[piece.importance];
    case "tags":
      return piece.tags.join(", ");
  }
}

/** Whether only they and the narrator know some of it. */
function isSecretNow(piece: Piece, { what, title }: Pick<BesideField, "what" | "title">): boolean {
  if (what !== "starts") return false;
  const { lines } = ledgerOf(piece);
  if (isWears(title)) return worn(lines).some(({ secret }) => secret);
  return named(title) === "feeling" || lines.some((one) => isLine(one.line, title) && one.secret);
}

const sayingOf = (text: string) => (Object.keys(SAYS) as Wordiness[]).find((one) => isSameName(SAYS[one], text) || isSameName(one, text));
const importanceOf = (text: string): Importance | undefined => importances.find((one) => isSameName(importanceNames[one], text) || isSameName(one, text));
const tagsIn = (text: string): string[] => [...new Map(text.split(/[,\n]/).map(oneLine).filter(Boolean).map((one) => [one.toLowerCase(), one])).values()];

/** The same text as it reads once it is stored. Undefined if it does not fit. */
export function asStored({ what, title }: Pick<BesideField, "what" | "title">, text: string): string | undefined {
  if (!text.trim()) return what === "tags" ? "" : undefined;
  switch (what) {
    case "outfit": {
      const all = clothesIn(text);
      // An outfit can be shown to anybody, so nothing in it is a secret.
      return all && clothesText(all.map(({ name, state }) => ({ name, state })));
    }
    case "starts": {
      if (isWears(title)) {
        const all = clothesIn(text);
        return all && clothesText(all);
      }
      // Where somebody is heading comes from the map.
      const value = wordsOf(title) === "heading to" ? undefined : valueIn(title, text);
      return value === undefined ? undefined : valueText(value);
    }
    case "says": {
      const says = sayingOf(text);
      return says && SAYS[says];
    }
    case "speaks_up": {
      const [, number] = /^\s*(\d{1,3})\s*%?\s*$/.exec(text) ?? [];
      return number !== undefined && Number(number) <= 100 ? `${Number(number)}%` : undefined;
    }
    case "importance": {
      const one = importanceOf(text);
      return one && importanceNames[one];
    }
    case "tags": {
      const all = tagsIn(text);
      return all.length <= MOST_TAGS ? all.join(", ") : undefined;
    }
  }
}

/** Puts one of them in its place. An empty text takes it out. Undefined if it does not fit. */
export function withBeside(piece: Piece, field: BesideField, text: string): Piece | undefined {
  const { what, title, id, home, isSecret = false } = field;
  if (besideNow(piece, field) === undefined) return undefined;
  const stored = text.trim() ? asStored(field, text) : "";
  if (stored === undefined || (!stored && what !== "outfit" && what !== "starts" && what !== "tags")) return undefined;
  if (what === "importance") return { ...piece, importance: importanceOf(stored)! };
  if (what === "tags") return { ...piece, tags: tagsIn(stored) };
  const voice: Voice = piece.voice ?? newPiece({ built_in: "person" }, []).voice!;
  if (what === "says") return { ...piece, voice: { ...voice, wordiness: sayingOf(stored)! } };
  if (what === "speaks_up") return { ...piece, voice: { ...voice, talkativeness: Number.parseInt(stored, 10) } };
  const { lines, outfits } = voice.ledger;
  const put = (ledger: Partial<Voice["ledger"]>): Piece => ({ ...piece, voice: { ...voice, ledger: { ...voice.ledger, ...ledger } } });
  if (what === "outfit") {
    const old = outfits.find(({ name }) => isSameName(name, title));
    if (!stored) return put({ outfits: outfits.filter((one) => one !== old) });
    const pieces = clothesIn(stored)!.map(({ name, state }) => ({ name, state }));
    const now: Outfit = { id: old?.id ?? home ?? id, name: old?.name ?? title, pieces };
    if (!old && (outfits.length >= MOST_OUTFITS || [...title].length > longestName)) return undefined;
    return put({ outfits: old ? outfits.map((one) => (one === old ? now : one)) : [...outfits, now] });
  }
  if (isWears(title)) {
    const others = lines.filter(({ line }) => !(typeof line === "object" && "piece" in line));
    const now = stored ? clothesIn(stored)! : [];
    const clothes = now.map(({ name, state, secret }): StartLine => ({ line: { piece: name }, now: state, secret }));
    return others.length + (clothes.length ? 1 : 0) > mostLines ? undefined : put({ lines: [...clothes, ...others] });
  }
  const old = lines.find((one) => isLine(one.line, title));
  if (!stored) return put({ lines: lines.filter((one) => one !== old) });
  const line = old?.line ?? named(title);
  const now: StartLine = { line, now: valueIn(title, stored)!, secret: line === "feeling" || (old?.secret ?? isSecret) };
  const count = lines.filter((one) => !(typeof one.line === "object" && "piece" in one.line)).length + (worn(lines).length ? 1 : 0);
  if (!old && (count >= mostLines || (typeof line === "object" && "other" in line && [...line.other].length > longestName))) return undefined;
  return put({ lines: old ? lines.map((one) => (one === old ? now : one)) : [...lines, now] });
}

/** For the AI, after their texts. In an open story they have begun already, and what is a secret
 * there is no longer told with it. */
export function besideForAi(piece: Piece, { isPersona, isInStory }: { isPersona: boolean; isInStory: boolean }): string[] {
  const { lines, outfits } = ledgerOf(piece);
  const clothes = clothesText(worn(lines));
  const starts = [
    ...(clothes ? [`${WEARS}: ${clothes}`] : []),
    ...lines.flatMap(({ line, now, secret }) =>
      typeof line === "object" && "piece" in line ? [] : [`${lineName(line)}: ${valueText(now)}${secret || line === "feeling" ? ` (${SECRET})` : ""}`],
    ),
  ];
  return [
    `## Outfits\n${outfits.map(({ name, pieces }) => `${name}: ${clothesText(pieces)}`).join("\n") || "None yet."}`,
    `## How they begin a story\n${isInStory ? "They are in this story already, so its Ledger says what is true now." : starts.join("\n") || "Nothing yet."}`,
    ...(piece.voice && !isPersona
      ? [`## Beside that\nHow much they say: ${SAYS[piece.voice.wordiness]}. Speaks up unasked: ${piece.voice.talkativeness}%. How important: ${importanceNames[piece.importance]}.`]
      : []),
  ];
}

/** Whether words are about any of it. */
export const isAboutBeside = (words: string): boolean =>
  /\b(?:outfits?|wardrobe|wear(?:s|ing)?|cloth(?:es|ing)|dressed|tags?|(?:start|begin)s? (?:the|a|every|each|new|out|off|with|their|his|her) ?)/i.test(words);

/** Whether they ask for clothes under a name. “No outfits” does not. */
export const wantsOutfit = (words: string): boolean =>
  /\b(?:outfits?|wardrobe)\b/i.test(words.replace(/\b(?:no|not|without|don['’]?t|never)\b[^.,;!?]*?\b(?:outfits?|wardrobe)\b/gi, ""));

/** One thing that an AI asked for. An empty text means that it goes. */
export interface BesidePart {
  what: Beside;
  title: string;
  text: string;
  isSecret?: boolean;
}

/** What an AI asked for. All of it is text from outside. */
export function besideIn(wanted: Record<string, unknown>): BesidePart[] {
  const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? oneLine(String(value)) : undefined);
  const list = (value: unknown) =>
    (Array.isArray(value) ? value : []).slice(0, MOST_OUTFITS).filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null);
  const parts: BesidePart[] = [];
  for (const { name, wears, remove } of list(wanted.outfits)) {
    const title = text(name);
    if (title && (remove === true || text(wears))) parts.push({ what: "outfit", title, text: remove === true ? "" : text(wears)! });
  }
  for (const { line, now, secret, remove } of list(wanted.starts)) {
    const name = text(line);
    if (!name || (remove !== true && !text(now))) continue;
    const title = isWears(name) ? WEARS : lineName(named(name));
    parts.push({ what: "starts", title, text: remove === true ? "" : text(now)!, ...(secret === true ? { isSecret: true } : {}) });
  }
  for (const what of ["says", "speaks_up", "importance"] as const) {
    const value = text(wanted[what]);
    if (value) parts.push({ what, title: "", text: value });
  }
  const tags = Array.isArray(wanted.tags) ? wanted.tags.flatMap((one) => text(one) || []) : [];
  if (tags.length) parts.push({ what: "tags", title: "", text: tags.join(", ") });
  return parts;
}

const HOW: Record<Beside, string> = {
  outfit: `Clothes are a list with commas, such as “grey cloak, boots (open)”. At most ${MOST_PIECES} pieces, each with a name of up to ${longestName} letters.`,
  starts: `A line holds up to ${longestValue} letters, or a number such as 30 of 50. Clothes are a list with commas, at most ${MOST_PIECES} pieces with names of up to ${longestName} letters. Where they are heading comes from the map.`,
  says: "How much they say is few_words, usual or talkative.",
  speaks_up: "How often they speak up unasked goes from 0 to 100.",
  importance: `Importance is one of: ${importances.join(", ")}.`,
  tags: `At most ${MOST_TAGS} tags.`,
};

type Part = Omit<Field, "id" | "before" | "state">;
type Goal = { collection: string; only?: unknown; nameForAi: string; fields: readonly Field[] };

/** What an AI asked for as parts of a draft, as they read once they are stored, and in words
 * for it what does not fit. `original` is who they are outside of an open story. */
export function besideParts(wanted: readonly BesidePart[], draft: Goal, piece: Piece | undefined, original = piece): { parts: Part[]; problems: string[] } {
  const parts: Part[] = [];
  const problems = new Set<string>();
  const isPersona = draft.collection === "persona";
  if (!piece || (!isPersona && draft.collection !== "character")) {
    // Small models fill in tags for lore too, and nothing is lost with them.
    const isLost = wanted.some(({ what }) => what === "outfit" || what === "starts");
    return { parts, problems: isLost ? ["Only a character or a persona has outfits and a beginning."] : [] };
  }
  const drafted = Number(draft.fields.find(({ what, state }) => what === "age" && state !== "gone")?.text || Number.NaN);
  const ages = [piece.age, original?.age ?? null, Number.isNaN(drafted) ? null : drafted];
  // With all that waits on the card already.
  let whole = draft.fields.reduce((now, one) => (one.state || !isBeside(one.what) ? now : (withBeside(now, one as BesideField, one.off ? "" : one.text) ?? now)), piece);
  for (const { what, title: said, text, isSecret: wish } of wanted) {
    if (isPersona && what !== "outfit" && what !== "starts") {
      problems.add("Whom the person plays has outfits and a beginning, but none of the rest.");
      continue;
    }
    if (draft.only && what === "starts") {
      problems.add("They are in the open story already, so how they begin one changes nothing there. What is true of them now is in the Ledger: use correct for that. How they begin other stories, the person changes on their page in the collection.");
      continue;
    }
    if (draft.only && what === "importance") {
      problems.add("How important somebody is in the open story, the person sets on the page of the story.");
      continue;
    }
    const { lines, outfits } = ledgerOf(whole);
    const outfit = what === "outfit" ? outfits.find(({ name }) => isSameName(name, said)) : undefined;
    const line = what === "starts" ? lines.find((one) => isLine(one.line, said)) : undefined;
    const title = outfit?.name ?? (line ? lineName(line.line) : what === "starts" ? said.replace(/^\p{Ll}/u, (first) => first.toUpperCase()) : said);
    const home = outfit ? { home: outfit.id } : {};
    if (!text) {
      const there = besideNow(piece, { what, title });
      const isSecret = !isWears(title) && isSecretNow(piece, { what, title });
      if (there) parts.push({ what, title, text: GONE, off: true, ...home, ...(isSecret ? { isSecret } : {}) });
      else problems.add(`There is no “${title}” to take out.`);
      continue;
    }
    if (what === "starts" && named(title) === "feeling" && ages.some((age) => isCourting(text, age))) {
      problems.add(`That mood is not for ${draft.nameForAi}, who is under 18.`);
      continue;
    }
    const isSecret = what === "starts" && !isWears(title) && (wish === true || isSecretNow(whole, { what, title }));
    const now = asStored({ what, title }, what === "starts" && isWears(title) ? stillSecret(inPieces(text, outfits), whole, wish) : text);
    const part = { what, title, text: now ?? "", ...home, ...(isSecret ? { isSecret } : {}) };
    const next = now && withBeside(whole, { ...part, id: "new" }, now);
    if (!next) {
      problems.add(HOW[what]);
      continue;
    }
    whole = next;
    parts.push({ ...part, ...(isSecret ? { known: `${draft.nameForAi} and the narrator alone` } : {}) });
  }
  return { parts, problems: [...problems] };
}

const plainOutfit = (name: string) => wordsOf(name).replace(/^(?:the|an?|his|her|their|my) /, "").replace(/ (?:outfit|clothes|clothing)$/, "");
/** “Work outfit” is no garment. Whoever wears it wears what is in there. */
function inPieces(text: string, outfits: readonly Outfit[]): string {
  const all = clothesIn(text);
  if (!all) return text;
  const whole = all.flatMap((one) => {
    const outfit = outfits.find(({ name, pieces }) => pieces.length && plainOutfit(name) === plainOutfit(one.name));
    return outfit ? outfit.pieces.map((piece) => ({ ...piece, secret: one.secret })) : [one];
  });
  return clothesText(whole.filter(({ name }, at) => whole.findIndex((one) => isSameName(one.name, name)) === at));
}

/** A piece that only they knew of stays so, also where the AI forgets to say it. */
function stillSecret(text: string, piece: Piece, isAll = false): string {
  const hidden = worn(ledgerOf(piece).lines).filter(({ secret }) => secret);
  const all = clothesIn(text);
  return all ? clothesText(all.map((one) => ({ ...one, secret: one.secret || isAll || hidden.some(({ name }) => isSameName(name, one.name)) }))) : text;
}
