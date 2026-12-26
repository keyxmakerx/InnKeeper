import type { Choice } from "../../ai/mine.svelte";
import { writeSomebody } from "../../assistant/somebody";
import type { Draft } from "./piece";

/** Writes somebody from one sentence. It sends that sentence and the rules, and nothing
 * that the person has saved. Throws an `AiError`. */
export type Writer = (sentence: string, choice: Choice, signal: AbortSignal) => Promise<Draft>;

export const writer: Writer = writeSomebody;
