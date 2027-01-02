import type { ReasoningEffort } from "../../protocol/ReasoningEffort";
import { accepts, type Target } from "./index";
import { keyOf } from "./spent";

/** What the makers say, once it has been looked up. */
const told = new Map<string, { first: boolean; canSkip: boolean; canBeSet: boolean; lowIsBest: boolean }>();
/** Those that sent thoughts, until the page is reloaded. */
const seen = new Set<string>();
/** Those that sent some although they were told not to think. */
const stubborn = new Set<string>();

/** Looks up what the others here need to know. Undefined if it is known already. */
export function lookUpThinking(target: Target): Promise<void> | undefined {
  const key = keyOf(target);
  if (told.has(key)) return undefined;
  return accepts(target).then(
    ({ thinks_first, can_skip_thinking, low_for_replies, settings }) => {
      const effort = settings.find((one) => one.key === "reasoning_effort");
      told.set(key, { first: thinks_first, canSkip: can_skip_thinking, canBeSet: effort?.used === "yes", lowIsBest: low_for_replies });
    },
    // The request itself says what is wrong with the service.
    () => void told.set(key, { first: false, canSkip: false, canBeSet: false, lowIsBest: false }),
  );
}

/** The service sent thoughts apart from the reply. */
export function sawThinking(target: Target, wasToldNotTo = false): void {
  seen.add(keyOf(target));
  if (wasToldNotTo) stubborn.add(keyOf(target));
}

/** Whether it thinks unless it is told not to. */
export const canSkipThinking = (target: Target): boolean => told.get(keyOf(target))?.canSkip === true;

/** How long it thinks about a reply of a character if nobody has said. */
export const usualEffort = (target: Target): ReasoningEffort | null =>
  told.get(keyOf(target))?.lowIsBest ? "low" : null;

/** Whether it thinks before every answer, and nothing can be done about it. */
export function alwaysThinks(target: Target): boolean {
  const key = keyOf(target);
  if (canSkipThinking(target)) return stubborn.has(key);
  return seen.has(key) || told.get(key)?.first === true;
}

/**
 * Whether the model will think before it answers, without a word in the prompt.
 * `effort` is how long the user wants it to, and `isWanted` whether the story asks
 * for thoughts. Most programs at home do not say, so the first answer of such a
 * model tells.
 */
export function thinksByItself(target: Target, effort: ReasoningEffort | null, isWanted: boolean): boolean {
  if (alwaysThinks(target)) return true;
  if (canSkipThinking(target)) return isWanted || effort !== null;
  return effort !== null && told.get(keyOf(target))?.canBeSet === true;
}
