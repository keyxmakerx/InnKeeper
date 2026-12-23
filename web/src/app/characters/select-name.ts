/**
 * Selects the name in this part of the page, so that typing replaces the one that
 * something new begins with.
 */
export function selectName(part: HTMLElement): void {
  const name = part.querySelector<HTMLInputElement>('input[aria-label="Name"]');
  if (!name) return;
  // One that unfolded in a list comes into sight as a whole, and not only its name.
  part.closest("[data-open]")?.scrollIntoView({ block: "start" });
  name.focus({ preventScroll: true });
  name.select();
}
