/** Whether somebody whom an AI drafted can be played as they are. */
import type { Draft, Wanted } from "./drafts.svelte";
import { isSameTitle } from "./tidy";

/** Small models write the people of a scene into the scene as well. They get cards of their own. */
export function withoutPeople(wanted: Wanted): Wanted {
  const isPart = ({ title }: { title: string }) => [...PARTS, "Secrets"].some((one) => isSameTitle(title, one));
  const [theirs, rest] = [wanted.sections.filter(isPart), wanted.sections.filter((one) => !isPart(one))];
  if (new Set(theirs.map(({ title }) => title)).size < 2) return wanted;
  return { ...wanted, sections: rest, age: undefined, examples: undefined };
}

const PARTS = ["Profile", "Appearance", "Personality", "Background", "Way of talking"];

/** Names of the parts that a character still needs. Secrets and traits they can do without.
 * Only what is empty is missing: how much stands there says nothing of how good it is. */
export function lackingIn({ kind, isNew, fields, decided }: Draft): string[] {
  if (kind !== "character" || !isNew) return [];
  const all = [...fields, ...decided];
  const sections = PARTS.filter((title) => !all.some((one) => one.what === "section" && isSameTitle(one.title, title)));
  return all.some(({ what }) => what === "examples") ? sections : [...sections, "example lines"];
}
