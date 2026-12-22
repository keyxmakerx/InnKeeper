/**
 * Roleplays and messages on their way to and from the encrypted store. Load the
 * WebAssembly module first. Nothing here stores anything itself.
 */
import type { SavedMessage } from "../protocol/SavedMessage";
import type { SavedRoleplay } from "../protocol/SavedRoleplay";
import type { StoryProblem } from "../protocol/StoryProblem";
import * as core from "../wasm/inn_wasm";

export class SavedError extends Error {
  /** `bad_input` means that a newer version of the app wrote it, or a fault. */
  constructor(readonly problem: StoryProblem | "bad_input" | "bad_output") {
    super(typeof problem === "string" ? problem : Object.keys(problem)[0]);
  }
}

function run(call: () => string): string {
  try {
    return call();
  } catch (error) {
    // The core throws a code as JSON text. Anything else is a real fault.
    if (typeof error !== "string") throw error;
    throw new SavedError(JSON.parse(error));
  }
}

/** Fills in what an older record leaves out. */
export const openRoleplay = (saved: string) =>
  JSON.parse(run(() => core.openRoleplay(saved))) as SavedRoleplay;

/** The text to encrypt. Throws if something is too long or missing. */
export const saveRoleplay = (roleplay: SavedRoleplay) =>
  run(() => core.saveRoleplay(JSON.stringify(roleplay)));

/** Fills in what an older record leaves out. */
export const openMessage = (saved: string) =>
  JSON.parse(run(() => core.openMessage(saved))) as SavedMessage;

/** The text to encrypt. Throws if something is too long or missing. */
export const saveMessage = (message: SavedMessage) =>
  run(() => core.saveMessage(JSON.stringify(message)));

/**
 * For deleting one message: what it says is gone, and its place in the tree
 * stays. Do the same with every other version of it, then save them.
 */
export const emptyMessage = (message: SavedMessage) =>
  JSON.parse(run(() => core.emptyMessage(JSON.stringify(message)))) as SavedMessage;
