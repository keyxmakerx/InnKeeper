import { words } from "./words";

type Own = Parameters<typeof words>[1];

/** One form: at work or not, and what went wrong the last time. */
export class Sending {
  busy = $state(false);
  problem = $state<string>();
  readonly #own: () => Own;

  /** `own`: words of this form for some problems. */
  constructor(own?: Own | (() => Own)) {
    this.#own = typeof own === "function" ? own : () => own;
  }

  /** For `onsubmit`. */
  run = async (event: Event, work: () => Promise<unknown>): Promise<void> => {
    event.preventDefault();
    if (this.busy) return;
    this.busy = true;
    this.problem = undefined;
    try {
      await work();
    } catch (error) {
      this.problem = words(error, this.#own());
    } finally {
      this.busy = false;
    }
  };
}
