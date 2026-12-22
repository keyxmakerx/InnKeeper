/** Whether two values hold the same. Both come from the shared core, which
    always writes fields in the same order. */
export const same = (one: unknown, two: unknown) => JSON.stringify(one) === JSON.stringify(two);

/**
 * Puts the fields changed here into what another tab or the chat has saved
 * since. A field that both changed keeps ours.
 */
export function merge<T extends object>(base: T, mine: T, theirs: T): T {
  const merged = { ...theirs };
  for (const key of Object.keys(mine) as (keyof T)[]) {
    if (!same(mine[key], base[key])) merged[key] = mine[key];
  }
  return merged;
}
