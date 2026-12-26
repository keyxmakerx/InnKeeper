import { newPiece } from "../../engine";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Piece } from "../../protocol/Piece";
import type { Story } from "./story.svelte";
import { WORLDS } from "./talk-worlds";

/** What the rule of a story is called that says how people talk in its world. */
export const TALK_RULE = "How people talk here";

/**
 * How people talk in a story: nothing said, the text of one of `WORLDS`, or the person's
 * own words. It is an ordinary rule, so nothing else is stored, and it can be read,
 * changed and shared like any other.
 */
export interface TalkHere {
  /** `off`, `own` or the id of a world. */
  is: string;
  rule?: Piece;
}

const textOf = (rule: Piece) => rule.sections.flatMap(({ text }) => text.trim() || []).join("\n\n");
const worldOf = (rule: Piece) => WORLDS.find(({ text }) => text === textOf(rule))?.id ?? "own";

export function talkHere(books: readonly StoryBook[]): TalkHere {
  const rules = books
    .flatMap(({ pieces }) => pieces)
    .filter(({ kind, name }) => "built_in" in kind && kind.built_in === "rule" && name.trim() === TALK_RULE);
  const rule = rules.find(({ usage }) => usage.enabled) ?? rules[0];
  return rule ? { is: rule.usage.enabled ? worldOf(rule) : "off", rule } : { is: "off" };
}

/** Whether the rule holds words that no world has, and that picking one would lose. */
export const hasOwnWords = ({ rule }: TalkHere): boolean => !!rule && textOf(rule) !== "" && worldOf(rule) === "own";

/** Picks a world for this story alone. Off only rests the rule, and its own words always stay. */
export async function talkAs(story: Story, is: string): Promise<void> {
  const here = talkHere(story.books);
  const text = hasOwnWords(here) ? undefined : WORLDS.find(({ id }) => id === is)?.text;
  const withText = (rule: Piece) => rule.sections.map((one, at) => (text && at === 0 ? { ...one, text } : one));
  if (here.rule) {
    const enabled = is !== "off";
    await story.changeHere(here.rule.id, (now) => ({ ...now, sections: withText(now), usage: { ...now.usage, enabled } }));
  } else if (text) {
    const made = newPiece({ built_in: "rule" }, []);
    await story.addHere(TALK_RULE, { ...made, name: TALK_RULE, sections: withText(made) });
  }
}
