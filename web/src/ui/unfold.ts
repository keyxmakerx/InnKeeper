import { tick } from "svelte";

/**
 * Moves the focus along when something unfolds in place and when it folds
 * again. Call it from an effect that reads `open`.
 */
export function followUnfolding(
  /** The element that holds the rows and the unfolded one. */
  place: () => HTMLElement | undefined,
): (open: string | undefined) => void {
  let was: string | undefined;
  return (open) => {
    const before = was;
    was = open;
    if (open === before) return;
    tick().then(() => {
      if (open) {
        // Someone is typing, in the search box for example. Leave them there.
        if (document.activeElement?.matches("input, textarea")) return;
        const unfolded = place()?.querySelector<HTMLElement>("[data-open]");
        unfolded?.scrollIntoView({ block: "start" });
        unfolded?.focus({ preventScroll: true });
      } else if (document.activeElement === document.body && before) {
        place()?.querySelector<HTMLElement>(`[data-row="${CSS.escape(before)}"]`)?.focus();
      }
    });
  };
}
