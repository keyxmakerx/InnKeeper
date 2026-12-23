/** What is played after one another, each after a silence. */
export type Piece<T> = { of: T; pause: number };

/** Says one piece. Resolves when it has been heard, or throws the signal's reason. */
export interface Mouth<T> {
  /** Gets the sound ready. Called for the piece that is heard next, and for no other. */
  prepare(piece: T, signal: AbortSignal): Promise<Ready>;
  /** Called on the user's tap, because browsers allow sound only then. */
  open(): void;
  close(): void;
}

/** Plays it. `begun` is called with the first sound. */
export type Ready = (signal: AbortSignal, begun: () => void) => Promise<void>;

/**
 * Plays all pieces. While one is heard, the next is made, and never more than
 * that: whoever pays for a service pays only for what they may hear.
 */
export async function playAll<T>(
  pieces: readonly Piece<T>[],
  mouth: Mouth<T>,
  signal: AbortSignal,
  onpiece: (piece: T) => void,
): Promise<void> {
  const make = (at: number) => {
    const piece = pieces[at];
    const made = piece && mouth.prepare(piece.of, signal);
    // It is awaited later. Until then a failure must not count as forgotten.
    made?.catch(() => {});
    return made;
  };
  let next = make(0);
  for (const [at, { of, pause }] of pieces.entries()) {
    const quiet = at === 0 ? Promise.resolve() : wait(pause * 1000, signal);
    const [ready] = await Promise.all([next!, quiet]);
    signal.throwIfAborted();
    next = make(at + 1);
    await ready(signal, () => onpiece(of));
  }
}

export function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", stop, { once: true });
  });
}
