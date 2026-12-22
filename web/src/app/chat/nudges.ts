import type { Nudge } from "../../protocol/Nudge";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Push } from "./playing.svelte";

export const nudges: readonly { nudge: Nudge; label: string }[] = [
  { nudge: "raise_tension", label: "Raise the tension" },
  { nudge: "slow_down", label: "Slow down" },
  { nudge: "keep_it_short", label: "Keep it short" },
  { nudge: "take_your_time", label: "Take your time" },
  { nudge: "surprising_turn", label: "A surprising turn" },
  { nudge: "let_it_end", label: "Let it come to an end" },
];

/** What a roleplay can hold, as `SavedRoleplay` checks it. */
export const MOST_OWN = 30;
export const LONGEST_OWN = 200;

export const labelOf = (push: Push): string =>
  "own" in push ? push.own : nudges.find(({ nudge }) => nudge === push.nudge)!.label;

/** The roleplay with one more nudge of the user's own. The same if there is no
 * room, or if it is there already. */
export function withOwn(saved: SavedRoleplay, text: string): SavedRoleplay {
  const own = [...text.trim()].slice(0, LONGEST_OWN).join("");
  if (!own || saved.nudges.includes(own) || saved.nudges.length >= MOST_OWN) return saved;
  return { ...saved, nudges: [...saved.nudges, own] };
}

export const withoutOwn = (saved: SavedRoleplay, own: string): SavedRoleplay => ({
  ...saved,
  nudges: saved.nudges.filter((one) => one !== own),
});
