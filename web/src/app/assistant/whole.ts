/** Whether somebody whom an AI drafted can be played as they are. */
import { estimateTokens } from "../../engine";
import type { Draft } from "./drafts.svelte";
import { isSameTitle } from "./tidy";

/** Fewer tokens than this in a section say next to nothing of somebody. In tokens and not in
 * words, because Japanese has no spaces. */
const LEAST: Readonly<Record<string, number>> = { Profile: 35, Appearance: 25, Personality: 40, Background: 30, "Way of talking": 12 };

/** Names of the parts that a character still needs. Secrets and traits they can do without. */
export function lackingIn({ kind, isNew, fields, decided }: Draft): string[] {
  if (kind !== "character" || !isNew) return [];
  const isIn = (one: { what: string; title: string }, title: string) => one.what === "section" && isSameTitle(one.title, title);
  const sections = Object.entries(LEAST).flatMap(([title, least]) =>
    // What the person has decided about is as they want it.
    fields.some((one) => isIn(one, title) && (one.state || estimateTokens(one.text) >= least)) || decided.some((one) => isIn(one, title)) ? [] : [title],
  );
  return [...fields, ...decided].some(({ what }) => what === "examples") ? sections : [...sections, "example lines"];
}

/** They asked for little, so little is right. Not for somebody short, or short-tempered. */
export const wantsLittle = (words: string): boolean =>
  /\b(?:(?:short|brief|simple|quick|rough|minor|nameless|unimportant)\s+(?:sketch|character|description|draft|version|extra|npc|side character)|sketch of|just a sketch|nameless|unimportant|(?:keep|make) (?:it|them|her|him) (?:short|brief|simple))\b/iu.test(words);
