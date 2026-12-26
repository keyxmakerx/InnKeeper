import type { Choice } from "../../ai/mine.svelte";
import type { Draft } from "./piece";

/** Writes somebody from one sentence. It sends that sentence and the rules, and nothing
 * that the person has saved. Throws an `AiError`. */
export type Writer = (sentence: string, choice: Choice, signal: AbortSignal) => Promise<Draft>;

/** Missing until Keeper can do it. Then the person writes the next pages themselves. */
export const writer: Writer | undefined = undefined as Writer | undefined;
