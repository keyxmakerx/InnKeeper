type Step<Value> = { at: string; before: Value };

const MOST = 100;

/**
 * What a thing was before each change, so that Undo can sit where the last
 * change happened. Lives only as long as the page.
 */
export class History<Value> {
  #steps = $state.raw<readonly Step<Value>[]>([]);
  #typing = false;

  /** Where the last change happened, or undefined when there is nothing to undo. */
  get at(): string | undefined {
    return this.#steps.at(-1)?.at;
  }

  /** Call before a change. Typing in one place counts as one change. */
  add(at: string, before: Value, typing = false): void {
    const same = typing && this.#typing && this.at === at;
    this.#typing = typing;
    if (!same) this.#steps = [...this.#steps, { at, before }].slice(-MOST);
  }

  /** After a change from elsewhere, which Undo must not take back. */
  rewrite(change: (before: Value) => Value): void {
    this.#steps = this.#steps.map(({ at, before }) => ({ at, before: change(before) }));
  }

  /** What it was before the last change. */
  undo(): Value | undefined {
    const last = this.#steps.at(-1);
    this.#steps = this.#steps.slice(0, -1);
    this.#typing = false;
    return last?.before;
  }
}
