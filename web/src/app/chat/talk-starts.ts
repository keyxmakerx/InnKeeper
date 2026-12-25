import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** What a story does whose user never touched these switches: the same as the constants
 * in the engine's `story/scene.rs`, and a test compares them. */
export const TALK_STARTS = { short_lines: false, skip_dull: true, traits: true, moods: false } as const;

type Talks = keyof typeof TALK_STARTS;

export const isOn = (saved: Pick<SavedRoleplay, Talks>, which: Talks): boolean => saved[which] ?? TALK_STARTS[which];
