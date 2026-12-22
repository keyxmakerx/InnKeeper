/** Fewer signs than this can be the same by chance. */
const LEAST = 8;

/**
 * Joins a reply that broke off with what the AI wrote to finish it. Models often
 * begin with the last words once more, or with the whole reply, and seldom say
 * whether a space belongs in between.
 */
export function seam(begun: string, more: string): string {
  if (!begun || !more.trim()) return begun || more;
  const next = more.trimStart();
  for (let length = Math.min(begun.length, next.length); length >= LEAST; length--) {
    if (begun.endsWith(next.slice(0, length))) return begun + next.slice(length);
  }
  const touches = /\s$/.test(begun) || /^[\s,.;:!?…’”)\]]/.test(more);
  return touches ? begun + more : `${begun} ${more}`;
}
