/**
 * Whoever reads the last lines of a box goes on seeing them when it gets lower, such as by the
 * keyboard of a phone, and when it is high again. Nobody else is moved. `inside` can grow by
 * itself, and that alone moves nothing.
 */
export function holdEnd(box: HTMLElement, inside?: HTMLElement): () => void {
  const isThere = () => box.scrollHeight - box.scrollTop - box.clientHeight < 30;
  let high = box.clientHeight;
  let was = isThere();
  const look = () => {
    // It has a new height, and the watcher below has yet to see the place that it was left at.
    if (box.clientHeight === high) was = isThere();
  };
  const watcher = new ResizeObserver(() => {
    // Closed for now, and it opens again at the same place.
    if (box.clientHeight === 0) return;
    if (was && box.clientHeight !== high) box.scrollTop = box.scrollHeight;
    high = box.clientHeight;
    was = isThere();
  });
  box.addEventListener("scroll", look, { passive: true });
  watcher.observe(box);
  if (inside) watcher.observe(inside);
  return () => {
    watcher.disconnect();
    box.removeEventListener("scroll", look);
  };
}
