/** Whether somebody whom an AI drafted can be played as they are. */
import type { Field } from "./apply";
import type { Draft, Wanted } from "./drafts.svelte";
import { isSameTitle } from "./tidy";

/** Small models write the people of a scene into the scene as well. They get cards of their own. */
export function withoutPeople(wanted: Wanted): Wanted {
  const isPart = ({ title }: { title: string }) => [...PARTS, "Secrets"].some((one) => isSameTitle(title, one));
  const [theirs, rest] = [wanted.sections.filter(isPart), wanted.sections.filter((one) => !isPart(one))];
  if (new Set(theirs.map(({ title }) => title)).size < 2) return wanted;
  return { ...wanted, sections: rest, age: undefined, examples: undefined };
}

/** Small models count from the first person and not from the scene, and write one's text under
 * another's ref. Whom at least two of the texts begin with, and none with `draft`'s own name. */
export function meansOther({ line, sections }: Pick<Wanted, "line" | "sections">, draft: Draft, all: readonly Draft[]): Draft | undefined {
  const first = (one: Draft) => one.title.toLocaleLowerCase().match(/[\p{L}\p{M}]+/u)?.[0] ?? "";
  const begins = [line ?? "", ...sections.map(({ text }) => text)].map((text) => text.toLocaleLowerCase().match(/[\p{L}\p{M}]+/u)?.[0] ?? "");
  const count = (one: Draft) => begins.filter((word) => word.length > 1 && word === first(one)).length;
  if (count(draft)) return;
  const meant = all.filter((one) => one !== draft && one.kind === "character" && one.isNew && count(one) > 1);
  return meant.length === 1 ? meant[0] : undefined;
}

/** What stands under their name everywhere, and all that others in a story hear of them at first. */
export const LINE = "the line";
const PARTS = ["Profile", "Appearance", "Personality", "Background", "Way of talking"];

/** Names of the parts that a character still needs. Secrets and traits they can do without.
 * Only what is empty is missing: how much stands there says nothing of how good it is. */
export function lackingIn({ kind, isNew, fields, decided }: Draft): string[] {
  if (kind !== "character" || !isNew) return [];
  const all = [...fields, ...decided];
  const sections = PARTS.filter((title) => !all.some((one) => one.what === "section" && isSameTitle(one.title, title)));
  const has = (what: Field["what"]) => all.some((one) => one.what === what);
  // One that the person threw away stays among them, and is not asked for again.
  return [...(has("line") ? [] : [LINE]), ...sections, ...(has("examples") ? [] : ["example lines"])];
}
