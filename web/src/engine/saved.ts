/**
 * Roleplays and messages on their way to and from the encrypted store. Load the
 * WebAssembly module first. Nothing here stores anything itself.
 */
import type { CloseMenus } from "../protocol/CloseMenus";
import type { Preset } from "../protocol/Preset";
import type { SavedMessage } from "../protocol/SavedMessage";
import type { SavedRoleplay } from "../protocol/SavedRoleplay";
import type { StoryMap } from "../protocol/StoryMap";
import type { StoryProblem } from "../protocol/StoryProblem";
import type { Tuning } from "../protocol/Tuning";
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

/** Settings with a name. A record of the kind `preset`. */
export const openPreset = (saved: string) =>
  JSON.parse(run(() => core.openPreset(saved))) as Preset;

/** The text to encrypt. Throws if a number is out of its range or it has no name. */
export const savePreset = (preset: Preset) =>
  run(() => core.savePreset(JSON.stringify(preset)));

/** One map of a story. Fills in what an older record leaves out. */
export const openMap = (saved: string) => JSON.parse(run(() => core.openMap(saved))) as StoryMap;

/** The text to encrypt. Throws if something is too long or there is too much of it. */
export const saveMap = (map: StoryMap) => run(() => core.saveMap(JSON.stringify(map)));

/** What the user set for close moments. Fills in what an older record leaves out. */
export const openClose = (saved: string) => JSON.parse(run(() => core.openClose(saved))) as CloseMenus;

/** The text to encrypt. Throws if something is too long or there is too much of it. */
export const saveClose = (menus: CloseMenus) => run(() => core.saveClose(JSON.stringify(menus)));

/** Throws if a number is out of its range. For the user's own settings of a model. */
export const checkSettings = (settings: Tuning) =>
  void run(() => {
    core.checkSettings(JSON.stringify(settings));
    return "";
  });

/**
 * For deleting one message: what it says is gone, and its place in the tree
 * stays. Do the same with every other version of it, then save them.
 */
export const emptyMessage = (message: SavedMessage) =>
  JSON.parse(run(() => core.emptyMessage(JSON.stringify(message)))) as SavedMessage;
