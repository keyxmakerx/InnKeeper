/**
 * What happens by itself in a story that begins from a new scene. The AI writes only what
 * happens. When it starts is the app's to say, and the person can change it as in any event.
 */
import type { Piece } from "../../protocol/Piece";
import type { Plan } from "../../protocol/Plan";
import type { Start } from "../../protocol/Start";
import { fold } from "../search/words";
import type { Content } from "./apply";
import type { Draft, Wanted } from "./drafts.svelte";

/** The first one starts after so many messages. As in the plays that this was tried in. */
export const STARTS_AFTER = 12;
const LASTS = 14;
/** A scene gets two. More than these are no beginning any more. */
export const EVENTS = 2;
const MOST = 4;

/** The one section of an event, as the app starts each with. */
const WHAT_HAPPENS = "What happens";

export interface Happening {
  /** Which one it is, from 1, if the AI said so. */
  at?: number;
  title: string;
  text: string;
}

/** Small models write the title once more before the text, or instead of it. */
function withoutTitle(text: string, title: string): string {
  const [first = "", ...others] = text.trim().split("\n");
  const plain = first.replace(/[*_#]/g, "").trim();
  const said = plain.replace(/^event \d{1,2}\s*[:.–—-]\s*/i, "");
  // “The bell rings” only begins like “The bell”.
  const isTitle = !!title && said.toLowerCase().startsWith(title.toLowerCase()) && /^\s*(?:$|[:.–—-])/u.test(said.slice(title.length));
  if (!isTitle && said === plain) return text;
  return [isTitle ? said.slice(title.length).replace(/^[\s:.–—-]+/u, "") : said, ...others].join("\n").trim();
}
/** “Event 1: The toll boat”, “First event” and “Events”, also in a few other languages. */
const EVENT =
  /^[^\p{L}\p{N}]*(?:(first|second)\s+)?(?:events?|ereignis(?:se)?|eventos?|événements?|evenements?|gebeurtenis|avvenimento|wydarzenie)\s*(\d{1,2}|one|two)?\s*(?:$|[:.\-–—()]+\s*(.*)$)/iu;
const NUMBERS: Record<string, number> = { first: 1, second: 2, one: 1, two: 2 };
const numberOf = (word: string | undefined) => (word ? (NUMBERS[word.toLowerCase()] ?? Number(word)) : undefined);
/** A new one inside a text. */
const NEXT = /^\W*(?:event\s*)?(?=\d{1,2}\s*[.:)])/imu;

/** The events among the sections that an AI wrote for a scene, and what is left. Nothing of an
 * event may stay behind, because everybody reads what stands in a scene. */
export function eventsIn(sections: Wanted["sections"]): { events: Happening[]; rest: Wanted["sections"] } {
  const events: Happening[] = [];
  const rest = sections.filter(({ title, text }) => {
    const [found, first, digit, name = ""] = EVENT.exec(title.replace(/[*_#]/g, "")) ?? [];
    if (found === undefined) return true;
    const at = numberOf(first ?? digit);
    const parts = at ? [] : text.split(NEXT).filter((one) => one.trim());
    if (parts.length > 1) {
      for (const part of parts) {
        const [, number, words = ""] = /^(\d{1,2})\s*[.:)]\s*([\s\S]*)$/u.exec(part.trim()) ?? [];
        if (words) events.push({ at: Number(number), title: "", text: words.trim() });
      }
      return false;
    }
    const named = name.replace(/^["“„']+|["”“')]+$/gu, "").trim();
    events.push({ ...(at ? { at } : {}), title: named, text: withoutTitle(text, named) });
    return false;
  });
  // Only a title tells the narrator nothing.
  return { events: events.filter(({ text }) => /[\p{L}\p{N}]/u.test(text)).slice(0, MOST), rest };
}

/** As the draft of an event takes it. Without a title it is told by its number. */
export const asWanted = ({ title, text }: Happening, at: number): Wanted => ({
  name: title || ["First event", "Second event"][at - 1] || `Event ${at}`,
  sections: [{ title: WHAT_HAPPENS, text, reader: "narrator" }],
});

/** Those that were written for this scene, in the order in which they happen. */
export const eventsOf = (all: readonly Draft[], scene: string): Draft[] =>
  all.filter(({ kind, forScene }) => kind === "event" && forScene === scene);

const withStart = (content: Content, start: Start<string>): Content => {
  const { plan } = content as Piece;
  return plan ? { ...content, plan: { ...plan, starts: [start], lasts: plan.lasts ?? LASTS } satisfies Plan<string> } : content;
};
/** It starts once the one before is over, or after some messages if there is none. */
export const planned = (content: Content, before: string | undefined): Content =>
  withStart(content, before ? { after_event: { event: before, outcome: null } } : { after_messages: { messages: STARTS_AFTER } });

const startsAfter = ({ plan }: Piece, event: string): boolean =>
  plan?.starts.length === 1 && plan.starts.every((one) => "after_event" in one && one.after_event.event === event);
/** It waited for one that is gone. Undefined if it did not, or if the person changed that. */
export const withoutWait = (content: Content, gone: string): Content | undefined =>
  startsAfter(content as Piece, gone) ? planned(content, undefined) : undefined;

/** The plan as the app gave it is none of the person's work. */
export function isPlannedAs(now: Content, start: Content): boolean {
  const [is, was] = [(now as Piece).plan, (start as Piece).plan];
  if (!is || !was) return true;
  const [first] = is.starts;
  const isOurs = is.starts.length === 1 && !!first && (("after_messages" in first && first.after_messages.messages === STARTS_AFTER) || "after_event" in first);
  return isOurs && is.lasts === (was.lasts ?? LASTS);
}

/** The person wrote about events, or of something that is to happen. English and German only:
 * in another language a scene that is there gets none, and they write it by hand. */
export const asksForEvents = (words: string): boolean => /\b(?:events?|ereignis\w*|(?:should|to|can|could|must|will) happen|happens?|passier\w*|gescheh\w*)\b/iu.test(words);
/** “With a storm” speaks of “The Storm”. */
export function isSpokenOf(name: string, words: string): boolean {
  const said = fold(words);
  return (fold(name).match(/[\p{L}\p{N}]{4,}/gu) ?? []).some((word) => said.includes(word));
}
/** “Without events”. */
export const wantsNoEvents = (words: string): boolean =>
  /\b(?:no|without|don['’]?t (?:want|add|write|need)(?: any)?|not any|ohne|keine?)\s+(?:\p{L}+\s+)?(?:events?|ereignis\w*)\b/iu.test(words);

const TITLED = "Mr|Mrs|Ms|Miss|Dr|Sir|Lady|Lord|Captain|Officer|Inspector|Father|Mother|Sister|Brother|Uncle|Aunt|Herr|Frau";
const PEOPLE = new RegExp(`\\p{Lu}[\\p{L}'’]+\\.?(?:\\s+\\p{Lu}[\\p{L}'’]+)+`, "gu");
const FIRST = /^(?:The|An?|In|On|At|When|Then|And|But|From|As|After|Before|While|Just|Suddenly|Now|This|That|His|Her|Their|One|Some|Der|Die|Das|Ein|Eine|Als|Wenn)\s+/u;

/** Full names in the text of an event that nobody in the scene reads anything of. They may be
 * known there, and only the narrator is told what an event is about. */
export function strangersIn(text: string, known: string): string[] {
  const read = known.toLocaleLowerCase();
  const names = (text.match(PEOPLE) ?? []).map((one) => one.replace(FIRST, "")).filter((one) => /\s/.test(one));
  const last = (name: string) => name.split(/\s+/).at(-1)!.replace(/['’]s?$/u, "").toLocaleLowerCase();
  return [...new Set(names)].filter((one) => new RegExp(`^(?:${TITLED})\\b|^\\p{Lu}[\\p{L}'’]+\\s+\\p{Lu}[\\p{L}'’]+$`, "u").test(one) && !read.includes(last(one))).slice(0, 4);
}
