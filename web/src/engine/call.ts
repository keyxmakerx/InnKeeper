/** Calls into the WebAssembly core and turns what it throws into errors. */
import type { PublishProblem } from "../protocol/PublishProblem";
import type { EditError } from "./types/EditError";
import type { StoryProblem } from "../protocol/StoryProblem";
import type { AnswerError } from "./types/AnswerError";
import type { ImportError } from "./types/ImportError";
import type { LedgerError } from "./types/LedgerError";
import type { PictureError } from "./types/PictureError";
import type { PromptError } from "./types/PromptError";

/** The kind of a piece was deleted, or there is too much for one item. */
type PrepareProblem = "too_many" | { kind_missing: { piece: string } };

export type EngineProblem =
  | PublishProblem
  | PrepareProblem
  | EditError
  | ImportError
  | PromptError
  | AnswerError
  | LedgerError
  | PictureError
  | StoryProblem
  | "bad_input"
  | "bad_output";

export class EngineError extends Error {
  constructor(readonly problem: EngineProblem) {
    super(typeof problem === "string" ? problem : Object.keys(problem)[0]);
  }
}

export function run<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    // The core throws a code as JSON text. Anything else is a real fault.
    if (typeof error !== "string") throw error;
    throw new EngineError(JSON.parse(error) as EngineProblem);
  }
}

export const answer = <T>(call: () => string): T => JSON.parse(run(call)) as T;
