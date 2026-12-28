/** Whether somebody whom an AI drafted can be played as they are. */
import type { Draft } from "./drafts.svelte";
import { isSameTitle } from "./tidy";

const PARTS = ["Profile", "Appearance", "Personality", "Background", "Way of talking"];

/** Names of the parts that a character still needs. Secrets and traits they can do without.
 * Only what is empty is missing: how much stands there says nothing of how good it is. */
export function lackingIn({ kind, isNew, fields, decided }: Draft): string[] {
  if (kind !== "character" || !isNew) return [];
  const all = [...fields, ...decided];
  const sections = PARTS.filter((title) => !all.some((one) => one.what === "section" && isSameTitle(one.title, title)));
  return all.some(({ what }) => what === "examples") ? sections : [...sections, "example lines"];
}
