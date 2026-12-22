import { words } from "./words";

/** One form or button: at work or not, and what went wrong the last time. */
export class Sending {
  busy = $state(false);
  problem = $state<string>();
  readonly #own: Parameters<typeof words>[1];

  constructor(own?: Parameters<typeof words>[1]) {
    this.#own = own;
  }

  /** For `onsubmit` and `onclick`. True if it worked. */
  run = async (event: Event | undefined, work: () => Promise<unknown>): Promise<boolean> => {
    event?.preventDefault();
    if (this.busy) return false;
    this.busy = true;
    this.problem = undefined;
    try {
      await work();
      return true;
    } catch (error) {
      this.problem = words(error, this.#own);
      return false;
    } finally {
      this.busy = false;
    }
  };
}
