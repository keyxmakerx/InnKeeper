const queues = new Map<string, Promise<unknown>>();

/**
 * Runs one task at a time per name, across all tabs of this browser. Browsers
 * offer Web Locks only on secure addresses, which InnKeeper needs anyway for
 * encryption. The fallback covers a single page.
 */
export function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) {
    return navigator.locks.request(name, task) as Promise<T>;
  }
  const result = (queues.get(name) ?? Promise.resolve()).then(task);
  queues.set(
    name,
    result.catch(() => undefined),
  );
  return result;
}
