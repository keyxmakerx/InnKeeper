import type { Conflict, Data } from "../../data";
import { type Compared, compare } from "./compare";

/** Opens on both sides, so that the two can be put together. */
export function together(conflict: Conflict): Compared | undefined {
  const { mine, theirs, common, orphaned } = conflict;
  if (orphaned || mine?.state !== "open" || theirs?.state !== "open") return undefined;
  return compare(common?.state === "open" ? common.content : undefined, mine.content, theirs.content);
}

/**
 * What was changed in two places and waits for the person. Where the changes do
 * not touch the same thing, it puts them together without asking.
 */
export class Conflicts {
  list: readonly Conflict[] = $state.raw([]);
  /** The list was read at least once. */
  ready = $state(false);

  private stopped = false;
  private readonly unsubscribe: () => void;
  private queue: Promise<void> = Promise.resolve();
  private waiting = false;

  constructor(private readonly data: Data) {
    this.unsubscribe = data.subscribe(() => this.look());
    this.look();
  }

  close(): void {
    this.stopped = true;
    this.unsubscribe();
    this.list = [];
  }

  /** Changes come in bursts, and one look afterwards is enough. */
  look(): void {
    if (this.waiting) return;
    this.waiting = true;
    this.queue = this.queue
      .then(async () => {
        this.waiting = false;
        const all = this.stopped ? [] : await this.data.conflicts();
        const left: Conflict[] = [];
        for (const one of all) if (!(await this.fits(one))) left.push(one);
        if (this.stopped) return;
        this.list = left;
        this.ready = true;
      })
      // It closed, or the next change brings another look.
      .catch(() => undefined);
  }

  private async fits(conflict: Conflict): Promise<boolean> {
    const compared = together(conflict);
    if (!compared || compared.clashes.length > 0) return false;
    return this.data.join(conflict, compared.joined);
  }
}
