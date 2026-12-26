import type { Data } from "../data";
import { type Follow, saveFollow } from "./notes";

const MINUTE = 60_000;
/** It waits this long after the last look, and by chance up to twice as long. */
const WAIT = 4 * MINUTE;

type Store = Pick<Data, "list" | "saveAll" | "save" | "remove" | "subscribe" | "problem">;

/**
 * What the user has looked at of people they follow, until it is saved.
 * Looking is no reason to save. It waits for a while, and then goes along with
 * the next other change. If the page closes before that, it counts as new again.
 */
export class Later {
  private waiting = new Map<string, Map<string, number>>();
  private due = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly data: Store) {
    const stop = data.subscribe((changes) => {
      if (data.problem === "closed") {
        this.waiting.clear();
        stop();
      } else if (changes.length && this.waiting.size && Date.now() >= this.due) {
        // It stays waiting if this fails, and goes with the change after.
        void this.save().catch(() => {});
      }
    });
  }

  add(seen: ReadonlyMap<string, ReadonlyMap<string, number>>): void {
    for (const [creator, some] of seen) {
      this.waiting.set(creator, new Map([...(this.waiting.get(creator) ?? []), ...some]));
    }
    this.due = Date.now() + WAIT * (1 + Math.random());
  }

  /** What is saved, together with what waits. */
  over(follows: readonly Follow[]): Follow[] {
    return follows.map(({ creator, seen }) => {
      const all = new Map(seen);
      for (const [item, revision] of this.waiting.get(creator) ?? []) {
        all.set(item, Math.max(revision, all.get(item) ?? 0));
      }
      return { creator, seen: all };
    });
  }

  /** One change after the other, because each reads what is there first. */
  inTurn(change: () => Promise<void>): Promise<void> {
    const next = this.queue.then(change);
    this.queue = next.catch(() => {});
    return next;
  }

  private save(): Promise<void> {
    return this.inTurn(async () => {
      for (const [creator, seen] of [...this.waiting]) {
        await saveFollow(this.data, { creator, seen });
        // More may have come while it was being saved.
        if (this.waiting.get(creator) === seen) this.waiting.delete(creator);
      }
    });
  }
}

const all = new WeakMap<Store, Later>();

/** One for each store, because it outlives the library's screens. */
export function laterFor(data: Store): Later {
  const later = all.get(data) ?? new Later(data);
  all.set(data, later);
  return later;
}
