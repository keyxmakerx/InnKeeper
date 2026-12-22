import { words } from "./words";

/** One form: at work or not, and what went wrong the last time. */
export class Sending {
  busy = $state(false);
  problem = $state<string>();
  readonly #own: Parameters<typeof words>[1];

  constructor(own?: Parameters<typeof words>[1]) {
    this.#own = own;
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
      this.problem = words(error, this.#own);
    } finally {
      this.busy = false;
    }
  };
}
