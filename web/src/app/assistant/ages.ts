import type { Piece } from "../../protocol/Piece";
import { wholeText } from "../characters/whole";

/** From this age on somebody is grown up. */
export const GROWN = 18;

/** In a name or a line these leave no doubt. Plurals are whom somebody teaches or looks after. */
const YOUNG =
  /(?<![\p{L}\p{N}])(?:teenager|teenaged?|preteen|schoolboy|schoolgirl|school ?child|toddler|baby|infant|little (?:boy|girl)|(?:aged? |age: ?)(?:\d|1[0-7])|(?:\d|1[0-7])[- ]years?[- ]old|(?:\d|1[0-7]) years of age)(?![\p{L}\p{N}])/iu;
/** These can also be about somebody else, or a grown-up son. */
const MAYBE =
  /(?<![\p{L}\p{N}])(?:sons?|daughters?|child(?:ren)?|boys?|girls?|kids?|teens?|teenagers|pupils?|minors?|underage)(?![\p{L}\p{N}])/iu;
const STATED = /(?<![\p{L}\p{N}])(?:aged? |age: ?)?(\d{1,3})(?:[- ]years?[- ]old| years of age)?(?![\p{L}\p{N}])/giu;

export const soundsYoung = (text: string): boolean => YOUNG.test(text) || MAYBE.test(text);

type Written = Pick<Piece, "name" | "summary" | "sections">;

/** Everything that is written about somebody. An AI hears nothing of a section for no AI. */
export const textsOf = ({ name, summary, sections }: Written, toAi: boolean): string =>
  [name, summary, ...sections.filter(({ reader }) => !toAi || reader !== "nobody").map(wholeText)].join("\n");

/** The name or the line says that this is a child or a teenager. */
export const isWrittenYoung = ({ name, summary }: Pick<Written, "name" | "summary">): boolean => YOUNG.test(`${name}\n${summary}`);

/** Whether a text by or about others says of somebody what one says of a child: next to their
 * name, or of nobody by name, such as “his young son”. `names` are of everybody there. */
export function youngElsewhere(name: string, texts: string, names: readonly string[]): boolean {
  const has = (sentence: string, one: string) =>
    wordsOf(one).some((word) => new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "iu").test(sentence));
  return texts
    .split(/(?<=[.!?])\s+|\n+/)
    .some((one) => soundsYoung(one) && (has(one, name) || !names.some((other) => has(one, other))));
}
const wordsOf = (name: string): string[] => (name.match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2);

/** Whether this very age stands in what is written about them. Anything else is a guess. */
export const isStated = (age: number, texts: string): boolean =>
  [...texts.matchAll(STATED)].some(([whole, number]) => Number(number) === age && whole !== number);
