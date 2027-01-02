/**
 * Who and what belongs to a character, as the assistant reads and drafts it: one short text for
 * each, such as “brother: Osric owes Marta a boat”, so that the person can change it on the card.
 */
import type { Piece } from "../../protocol/Piece";
import type { Reader } from "../../protocol/Reader";
import type { Tie } from "../../protocol/Tie";
import { hasMinors } from "../characters/level";
import { bondOf, isWhoeverPlays, LIVES_HERE, newTie, TIE_LIMITS, WHOEVER_PLAYS, withTie } from "../characters/ties";
import type { Field } from "./apply";

export type TieField = Pick<Field, "title" | "reader" | "to" | "links">;

/** What an AI asked for. All of it is text from outside. */
export interface WantedTie {
  /** A ref or a name. */
  who: string;
  what: string;
  line: string;
  knows?: Reader;
  /** What the one who is drafted is to the other. */
  back?: { what: string; line: string };
  off?: boolean;
}

/** More than fits into one answer is a trick. */
const MOST = 12;
const plain = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, most: number) => [...text].slice(0, most).join("").trim();
const isSame = (one: string, two: string) => plain(one).toLocaleLowerCase() === plain(two).toLocaleLowerCase();
/** It has a meaning in this text. */
const wordIn = (value: unknown) => (typeof value === "string" ? plain(value.replaceAll(":", " ")) : "");
const lineIn = (value: unknown) => (typeof value === "string" ? plain(value) : "");
/** One that no AI may read is as good as not there. */
const isOpen = ({ reader }: Tie) => reader !== "nobody";
const leadsThere = (tie: Tie, { to, title }: TieField) => (to ? tie.to === to : tie.to === null && isSame(tie.name, title));

/** The connection that a part of a draft is about. */
export const tieOf = (piece: Piece, field: TieField): Tie | undefined => piece.ties?.find((tie) => isOpen(tie) && leadsThere(tie, field));

export const tieText = ({ what, line }: Pick<Tie, "what" | "line">): string => (what && line ? `${what}: ${line}` : what || line);

/** Of several who may know something, those that leave the fewest. Who is not said, everybody. */
export const fewest = (all: readonly (Reader | undefined)[]): Reader =>
  (["nobody", "narrator", "character"] as const).find((one) => all.includes(one)) ?? "everyone";

/** What a text says. Undefined if it does not fit. */
export function tieIn(text: string): Pick<Tie, "what" | "line"> | undefined {
  const said = plain(text);
  const [, first = "", rest = ""] = /^([^:]*):\s*(.*)$/u.exec(said) ?? [];
  const isLine = !said.includes(":") && [...said].length > TIE_LIMITS.what;
  const { what, line } = said.includes(":") ? { what: first.trim(), line: rest } : isLine ? { what: "", line: said } : { what: said, line: "" };
  return !said || [...what].length > TIE_LIMITS.what || [...line].length > TIE_LIMITS.line ? undefined : { what, line };
}

/** Puts it in its place, and touches no other. An empty text takes it out. `called` is what they
 * are called now. Undefined if it does not fit. */
export function withTied(piece: Piece, field: TieField & Pick<Field, "id" | "home">, text: string, called = field.title): Piece | undefined {
  const { to, title, links, id, home, reader = "everyone" } = field;
  const old = tieOf(piece, field);
  const others = piece.links.filter((one) => one !== to);
  if (!text.trim()) return { ...piece, ties: (piece.ties ?? []).filter((one) => one !== old), ...(links ? { links: others } : {}) };
  const says = tieIn(text);
  if (!says || (!old && (piece.ties?.length ?? 0) >= TIE_LIMITS.ties)) return undefined;
  const tie = old ? { ...old, ...says } : newTie(to ?? null, title === WHOEVER_PLAYS ? title : called, { ...says, reader, id: home ?? id });
  return { ...piece, ties: withTie(piece.ties, tie), ...(links && to ? { links: [...others, to] } : {}) };
}

const IN_LOVE = /\b(in love with|lovers?|crush on|dating|engaged to|married|sleeps with|kiss(?:es|ed)?)\b/iu;
/** No word about love where one of the two is under 18. */
export const isTooYoung = ({ what, line }: Pick<Tie, "what" | "line">, two: readonly Pick<Piece, "age">[]): boolean =>
  (bondOf(what, "people") === "love" || IN_LOVE.test(what) || IN_LOVE.test(line)) && hasMinors(two);

const FAMILY = /\b(?:connect(?:s|ed|ions?)?|relat(?:es?|ed|ions?|ionships?|ives?)|famil(?:y|ies)|kin|siblings?|brothers?|sisters?|(?:grand|step|god)?(?:mothers?|fathers?|parents?|sons?|daughters?|child(?:ren)?)|mum|mom|dad|aunts?|uncles?|cousins?|nieces?|nephews?|twins?|wife|wives|husbands?|spouses?|partners?|married|girlfriend|boyfriend|lovers?|exe?s?|friends?|rivals?|enem(?:y|ies)|bosse?s?|neighbou?rs?|mentors?|apprentices?|colleagues?|room-?mates?|lives? (?:in|at|with|on)|where .{1,40} lives?|home|know each other|knows? (?:her|him|them)|owes?|belongs? (?:to|with))\b/iu;
/** Whether words are about who belongs to whom. */
export const isAboutTies = (words: string): boolean => FAMILY.test(words);

const ALONE = [
  /(?<!\bnot )\b(?:only|just|no ?-?one (?:but|except)|nobody (?:but|except)) the narrator (?:may |can |should |must |is to |is allowed to |gets to )?(?:ever )?(?:know|read|hear|see|learn|be told)s?\b/iu,
  /\bthe narrator alone (?:may |can |should )?knows?\b/iu,
  /\bknown (?:(?:only|just) to|to (?:only|just)) the narrator\b|\bknown to the narrator (?:only|alone)\b/iu,
  /\b(?:only|just) for the narrator\b|\bfor the narrator(?:['’]s eyes)? (?:only|alone)\b/iu,
  /\bnarrator[- ]only\b(?! \p{L})/iu,
];
/** Whether words say that nobody but the narrator may know something. Not every narrator who
 * knows something, and no secret that somebody keeps. */
export const isForNarrator = (words: string): boolean => ALONE.some((one) => one.test(words));

/** What somebody knows nothing of is told all the same by saying so. “She does not know who did
 * it” tells nothing. */
const UNAWARE =
  /\b(?:(?:does|do|did)(?: not|n['’]t) (?:yet |even |actually )?(?:know|realise|realize|suspect)(?: yet)?|(?:is|are|was|were) unaware|ha(?:s|ve|d) no idea) (?:that \S+ \S|(?:he|she|they|his|her|their|\p{Lu}\p{L}*)\b[^.,;!?]*\b(?:is|are|was|were|has|had|did)\b)/u;
/** Whether words about somebody say what they themselves don't know. Only if it is clear that
 * they are meant: on a father's page “she” is somebody else. */
export const tellsTheUnaware = (text: string, names: readonly string[]): boolean => withoutTheUnaware(text, names) !== text;

/** The same words without the sentences that say so. */
export function withoutTheUnaware(text: string, names: readonly string[]): string {
  const own = new Set(names.flatMap((one) => one.match(/\p{L}+/gu) ?? []));
  const namesOthers = (words: string) => (words.match(/\p{Lu}\p{L}+/gu) ?? []).some((one) => !own.has(one) && !/^(?:She|He|They|His|Her|Their|The|An?|It|In|At|On|When|But|And|Now|Once|This|That)$/.test(one));
  let before = "";
  const tells = (sentence: string) => {
    const at = UNAWARE.exec(sentence)?.index;
    const [subject = ""] = sentence.match(/^\W*\p{L}+/u) ?? [];
    const who = subject.replace(/\W/gu, "");
    const isOwn = own.has(who) || (/^(?:She|He|They)$/.test(who) && !namesOthers(before));
    before += sentence;
    if (at === undefined || !isOwn) return false;
    const between = sentence.slice(subject.length, at);
    return !/\b(?:he|she|they|who|neither|nobody|none|both)\b/u.test(between) && !namesOthers(between);
  };
  // Each with the space before it, so that the others stay as they are. What goes on about
  // it goes too: “He has never told her.”
  const sentences = text.split(/(?<=[.!?])(?=\s)|(?=\n)/);
  let told = "";
  const kept = sentences.filter((one) => {
    if (tells(one)) told = one;
    else if (!goesOnAbout(told, one, own)) told = "";
    return !told;
  });
  return kept.length === sentences.length ? text : kept.join("").trim();
}

/** Whether a sentence speaks of the others in the one before it, or of the whole of it. */
function goesOnAbout(told: string, sentence: string, own: ReadonlySet<string>): boolean {
  const [first = ""] = sentence.match(/\p{L}+/u) ?? [];
  if (!told || own.has(first)) return false;
  if (/^(?:That|This|It|Nobody|Everybody|Everyone|Only)$/.test(first)) return true;
  if (/^(?:He|She|They|His|Her|Their)$/.test(first)) {
    const kinds = [/\b(?:he|his|him)\b/i, /\b(?:she|hers?)\b/i, /\b(?:they|their|them)\b/i];
    const isOf = (words: string) => kinds.findIndex((kind) => kind.test(words));
    const [subject = ""] = told.match(/\p{L}+/u) ?? [];
    // Behind a name, “her father” says who is meant.
    const [owns = ""] = told.match(/\b(?:his|her|their)\b/) ?? [];
    return isOf(first) !== isOf(own.has(subject) ? owns : subject);
  }
  return new RegExp(`(?<!\\p{L})${first}(?!\\p{L})`, "u").test(told) && /^\p{Lu}/u.test(first);
}

/** The app knows a home by one word alone. */
const HOME = /^(?:(?:their |her |his )?home|house|residence|lives (?:here|there|in|at))$/iu;

export function tiesIn(wanted: unknown): WantedTie[] {
  const all = (Array.isArray(wanted) ? wanted : []).slice(0, MOST).filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null);
  return all.flatMap(({ who, what, line, back, back_line, knows, remove }): WantedTie[] => {
    const name = cut(lineIn(who), TIE_LIMITS.name);
    const [says, tells, theirs, backLine] = [wordIn(what), lineIn(line), wordIn(back), lineIn(back_line)];
    if (!name || (remove !== true && !says && !tells)) return [];
    return [
      {
        who: name,
        what: remove === true ? "" : HOME.test(says) ? LIVES_HERE : says,
        line: remove === true ? "" : tells,
        ...(knows === "everyone" || knows === "character" || knows === "narrator" ? { knows } : {}),
        ...(remove === true ? { off: true } : theirs || backLine ? { back: { what: theirs, line: backLine } } : {}),
      },
    ];
  });
}

/** Whom the connections of somebody lead to, for an AI. `named` has everybody whom it may hear of:
 * whoever is not in there is left out without a word, or it would tell that they are there. */
export function tiesForAi(piece: Piece, named: (id: string) => string | undefined): string[] {
  return (piece.ties ?? []).filter(isOpen).flatMap((tie) => {
    const who = tie.to === null ? (isWhoeverPlays(tie) ? "whoever the person plays" : plain(tie.name)) : named(tie.to);
    if (!who) return [];
    const secret = tie.reader === "narrator" ? " (only the narrator knows)" : tie.reader === "character" ? " (only they and the narrator know)" : "";
    return [`${who}, ${tieText(tie) || "no word yet"}${secret}`];
  });
}
