import type { Conflict, Data, Item } from "../../data";
import { settleKept } from "../../assistant/kept";
import { type Compared, compare } from "./compare";

/** What is put together: a piece can also have moved to another lorebook. */
export interface Whole {
  parent: string | null;
  content: unknown;
}

const wholeOf = (item: Item | undefined): Whole | undefined =>
  item?.state === "open" ? { parent: item.parent, content: item.content } : undefined;

/** Undefined unless it opens on both sides. What is compared is a `Whole`. */
export function together(conflict: Conflict): Compared | undefined {
  const { mine, theirs, common, orphaned } = conflict;
  const [here, there] = [wholeOf(mine), wholeOf(theirs)];
  return orphaned || !here || !there ? undefined : compare(wholeOf(common), here, there);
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
    if (await settleKept(this.data, conflict)) return true;
    const compared = together(conflict);
    if (!compared || compared.clashes.length > 0) return false;
    const { content, parent } = compared.joined as Whole;
    return this.data.join(conflict, content, parent);
  }
}
