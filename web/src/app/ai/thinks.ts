import type { ReasoningEffort } from "../../protocol/ReasoningEffort";
import { accepts, type Target } from "./index";
import { keyOf } from "./spent";

/** What the makers say, once it has been looked up. */
const told = new Map<string, { first: boolean; canBeSet: boolean }>();
/** Those that sent thoughts, until the page is reloaded. */
const seen = new Set<string>();

/** Looks up what `thinksByItself` needs to know. Undefined if it is known already. */
export function lookUpThinking(target: Target): Promise<void> | undefined {
  const key = keyOf(target);
  if (told.has(key)) return undefined;
  return accepts(target).then(
    ({ thinks_first, settings }) => {
      const effort = settings.find((one) => one.key === "reasoning_effort");
      told.set(key, { first: thinks_first, canBeSet: effort?.used === "yes" });
    },
    // The request itself says what is wrong with the service.
    () => void told.set(key, { first: false, canBeSet: false }),
  );
}

/** The service sent thoughts apart from the reply. */
export const sawThinking = (target: Target): void => void seen.add(keyOf(target));

/**
 * Whether the model thinks before it answers, whatever it is told. `effort` is how
 * long the user wants it to. Most programs at home do not say, so the first answer
 * of such a model tells.
 */
export function thinksByItself(target: Target, effort: ReasoningEffort | null): boolean {
  const key = keyOf(target);
  const known = told.get(key);
  return seen.has(key) || known?.first === true || (effort !== null && known?.canBeSet === true);
}
