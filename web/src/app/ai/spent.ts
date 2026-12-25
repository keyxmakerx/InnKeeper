import { AiError, type Problem } from "./problem";
import type { Target } from ".";

/** Waiting does not help with these: somebody has to pay, or look at the key. */
const LASTING: ReadonlySet<Problem> = new Set([
  "bad_credentials",
  "not_allowed",
  "out_of_credit",
  "shared_no_access",
  "shared_out_of_credit",
]);

/** Whether trying again would fail as well, until somebody has done something. */
export const lasts = (thrown: unknown): thrown is AiError =>
  thrown instanceof AiError && LASTING.has(thrown.problem);

/** By model and not by service, because a plan can leave out a single model. */
const spent = new Map<string, Problem>();

export const keyOf = (target: Target) =>
  "own" in target ? `${target.own.id} ${target.own.model}` : target.global.id;

export const nameOf = (target: Target) =>
  "own" in target ? target.own.model : target.global.name;

/** What was thrown, with the name of the model that it is about. */
export function failed(target: Target, thrown: unknown): unknown {
  if (!(thrown instanceof AiError)) return thrown;
  if (lasts(thrown)) spent.set(keyOf(target), thrown.problem);
  return new AiError(thrown.problem, thrown.detail, nameOf(target));
}

export const worked = (target: Target): void => void spent.delete(keyOf(target));

/**
 * For requests that nobody waits for, such as those of the memory and the Ledger.
 * Throws if this model wanted money or another key the last time, so that it is not
 * asked over and over. `askAgain` ends that.
 */
export function checkWorks(target: Target): void {
  const problem = spent.get(keyOf(target));
  if (problem) throw new AiError(problem, null, nameOf(target));
}

/** Somebody wrote or pressed something, so every model gets another chance. */
export const askAgain = (): void => spent.clear();
