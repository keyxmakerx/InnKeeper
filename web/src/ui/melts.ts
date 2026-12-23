/**
 * Marks a row that scrolls sideways with `data-more` while something of it lies past
 * its end, so that it can fade out there. Its own padding does not count. Use it as an attachment.
 */
export function melts(row: HTMLElement): () => void {
  const look = () => {
    row.toggleAttribute("data-more", row.scrollWidth - row.clientWidth - row.scrollLeft > 12);
  };
  const sizes = new ResizeObserver(look);
  const watch = () => {
    sizes.disconnect();
    for (const one of [row, ...row.children]) sizes.observe(one);
    look();
  };
  const changes = new MutationObserver(watch);
  changes.observe(row, { childList: true });
  row.addEventListener("scroll", look, { passive: true });
  watch();
  return () => {
    sizes.disconnect();
    changes.disconnect();
    row.removeEventListener("scroll", look);
  };
}
