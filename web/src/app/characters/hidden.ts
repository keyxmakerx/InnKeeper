import { showsEverything } from "../../engine";

export type Stretch = { text: string; hidden: boolean };

/** Everything that takes no room on the screen, or passes for a space. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zs}\p{Default_Ignorable_Code_Point}]/u;
const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const nameOf = (character: string) =>
  `[U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`;

/**
 * Splits a text so that characters which nobody can see get a name to show in
 * their place. Those that belong to an emoji or a script stay as they are.
 */
export function stretches(text: string): Stretch[] {
  if (showsEverything(text)) return [{ text, hidden: false }];
  const found: Stretch[] = [];
  const add = (text: string, hidden: boolean) => {
    const last = found.at(-1);
    if (last?.hidden === hidden) last.text += text;
    else found.push({ text, hidden });
  };
  for (const line of text.split(/(?<=\n)/)) {
    if (showsEverything(line)) {
      add(line, false);
      continue;
    }
    for (const { segment } of letters.segment(line)) {
      if (showsEverything(segment)) add(segment, false);
      else for (const one of segment) add(UNSEEN.test(one) ? nameOf(one) : one, UNSEEN.test(one));
    }
  }
  return found;
}
