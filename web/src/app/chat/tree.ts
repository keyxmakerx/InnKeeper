import type { SavedMessage } from "../../protocol/SavedMessage";

const older = (a: SavedMessage, b: SavedMessage) =>
  a.written - b.written || (a.id < b.id ? -1 : 1);

/**
 * The messages of one roleplay. Each names the one before it, so those with the
 * same `after` are versions of the same moment.
 */
export class Tree {
  private readonly all = new Map<string, SavedMessage>();
  /** By `after`, oldest first. The first messages are under null. */
  private readonly below = new Map<string | null, SavedMessage[]>();

  constructor(messages: Iterable<SavedMessage> = []) {
    for (const message of messages) {
      this.all.set(message.id, message);
      const siblings = this.below.get(message.after);
      if (siblings) siblings.push(message);
      else this.below.set(message.after, [message]);
    }
    for (const siblings of this.below.values()) siblings.sort(older);
  }

  get(id: string): SavedMessage | undefined {
    return this.all.get(id);
  }

  everything(): SavedMessage[] {
    return [...this.all.values()];
  }

  /** The messages with these ids that are there. */
  some(ids: readonly string[]): SavedMessage[] {
    return ids.flatMap((id) => this.all.get(id) ?? []);
  }

  /** Adds a message, or puts a changed one in place of the old. */
  put(message: SavedMessage): void {
    this.remove(message.id);
    this.all.set(message.id, message);
    this.below.set(message.after, [...this.versions(message), message].sort(older));
  }

  remove(id: string): void {
    const known = this.all.get(id);
    if (!known) return;
    this.all.delete(id);
    this.below.set(known.after, this.versions(known).filter((one) => one.id !== id));
  }

  /** The way from the first message to this one. `whole` is false if one on the
   * way is missing, and the branch then begins after it. */
  branch(newest: string | null): { messages: SavedMessage[]; whole: boolean } {
    const messages: SavedMessage[] = [];
    const seen = new Set<string>();
    let next = newest;
    while (next !== null) {
      const message = this.all.get(next);
      // A circle can only come from damaged data, and must not hang the page.
      if (!message || seen.has(next)) return { messages: messages.reverse(), whole: false };
      seen.add(next);
      messages.push(message);
      next = message.after;
    }
    return { messages: messages.reverse(), whole: true };
  }

  /** Every version of the moment that `message` belongs to, oldest first. */
  versions({ after }: Pick<SavedMessage, "after">): readonly SavedMessage[] {
    return this.below.get(after) ?? [];
  }

  /** Where a branch ends that goes on from `id`. Where it splits, the version
   * written latest counts. */
  end(id: string): string {
    const seen = new Set<string>();
    let at = id;
    while (!seen.has(at)) {
      seen.add(at);
      const next = this.below.get(at)?.at(-1);
      if (!next) break;
      at = next.id;
    }
    return at;
  }

  /** Everything that was written after this message, on every branch. */
  after(id: string): SavedMessage[] {
    const found: SavedMessage[] = [];
    const seen = new Set([id]);
    const open = [id];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      for (const message of this.below.get(at) ?? []) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
        found.push(message);
        open.push(message.id);
      }
    }
    return found;
  }

  /** The end of the branch that was written to last. */
  latest(): string | null {
    let latest: SavedMessage | undefined;
    for (const message of this.all.values()) {
      if (!latest || older(latest, message) < 0) latest = message;
    }
    return latest?.id ?? null;
  }
}
