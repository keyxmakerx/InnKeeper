/** The changes to each story, one after another. The chat, the page of its map, the
 * assistant and what comes in from other people have the same story open side by
 * side, and none may save over another. */
const changes = new WeakMap<object, Map<string, Promise<unknown>>>();

function queuesOf(records: object): Map<string, Promise<unknown>> {
  const known = changes.get(records) ?? new Map<string, Promise<unknown>>();
  changes.set(records, known);
  return known;
}

/**
 * Reads, changes and saves a story while nothing else does. `records` is where it is
 * kept. Never call it from within another turn of the same story: it would wait for
 * itself.
 */
export function inTurnFor<T>(records: object, story: string, task: () => Promise<T>): Promise<T> {
  const queues = queuesOf(records);
  const result = (queues.get(story) ?? Promise.resolve()).then(task);
  queues.set(story, result.catch(() => undefined));
  return result;
}

/** For something that stands before the records: its turns are theirs. */
export function shareTurns(before: object, records: object): void {
  changes.set(before, queuesOf(records));
}
