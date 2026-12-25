import type { OwnPiece } from "../../protocol/OwnPiece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Noticed } from "../taste/taste.svelte";

const NAME = "innkeeper-worth-a-look";

function read(): number {
  try {
    return Number(localStorage.getItem(NAME)) || 0;
  } catch {
    return 0; // Storage is blocked.
  }
}

let last = $state(read());

/** When "Worth a look" was last opened on this device. It keeps nothing else of it: no
 * text, no name and no id. */
export const seen = {
  get at(): number {
    return last;
  },
  /** The page is open, so nothing on it is new any more. */
  now(): void {
    last = Date.now();
    try {
      localStorage.setItem(NAME, String(last));
    } catch {
      // Then it lasts until the page is closed.
    }
  },
};

/** What a screen reader hears where others see a dot. */
export const WORTH = "Something is worth a look";

/** What the Scribe would change in this story, and waits for a yes. While the group is at
 * several places nobody can say who would learn of it, so nothing is asked. */
export const openWith = (
  own: readonly OwnPiece[],
  branch: readonly Pick<SavedMessage, "id">[],
  isApart: boolean,
): readonly OwnPiece[] =>
  isApart
    ? []
    : own.filter(
        ({ state, now, from }) =>
          state === "waits" && !("short" in now) && (from === null || branch.some(({ id }) => id === from)),
      );

/** Whether anything has come since the page was last opened. */
export const isNew = (waiting: Noticed | null, own: readonly OwnPiece[] = []): boolean =>
  (waiting !== null && waiting.at > last) || own.some(({ written }) => written > last);
