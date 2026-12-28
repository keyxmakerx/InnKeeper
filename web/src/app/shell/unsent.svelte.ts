import { onDestroy } from "svelte";
import { address } from "./address";

/** The forms on the page that are sent with a button. Each says whether leaving would lose something.
 * True for one that keeps it while the app is open: then only closing the tab would. */
const forms = new Map<() => boolean, boolean>();

/**
 * For a form that keeps nothing until it is sent. While `typed` answers true,
 * the shell asks before another screen takes the form's place, and the browser
 * asks before the tab closes. A screen that saves by itself does not need it. With
 * `isKept` it is there again when somebody comes back, and only the browser asks.
 */
export function askBeforeLeaving(typed: () => boolean, isKept = false): void {
  forms.set(typed, isKept);
  onDestroy(() => forms.delete(typed));
}

export const somethingTyped = (closing = false): boolean => [...forms].some(([typed, isKept]) => (closing || !isKept) && typed());

/**
 * How far along the browser's history an entry is, counted within one `run`.
 * It is kept in the entry, so that a step can be taken back the way it came,
 * with the back button too. Only numbers of the same run can be compared.
 */
interface Place {
  run: string;
  at: number;
}

function placeOf(state: unknown): Place | undefined {
  const { run, at } = (state ?? {}) as Partial<Record<keyof Place, unknown>>;
  return typeof run === "string" && typeof at === "number" ? { run, at } : undefined;
}

/** The shell's part: one of these stands between a new address and the screen. */
export class Leaving {
  /** Where the person wants to go, while they are asked. `step` is 0 for a link. */
  asking = $state.raw<{ to: string; step: number }>();
  #here: Place;
  #from = location.hash;
  #check: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // After a reload the entry still has its place, and so have the ones around it.
    this.#here = placeOf(history.state) ?? { run: crypto.randomUUID(), at: 0 };
    history.replaceState(this.#here, "");
  }

  /**
   * Call it when the address has changed. True means the screen may follow it.
   * `open` is for an address that must be followed whatever is typed.
   */
  moved(open = false): boolean {
    const to = location.hash;
    const there = placeOf(history.state);
    if (this.asking && to === this.#from) {
      // The step back that this asked for has arrived, if it is the same entry.
      clearTimeout(this.#check);
      if (there?.run !== this.#here.run || there.at !== this.#here.at) this.#putBack();
      return false;
    }
    // A link makes a new entry, which is one step ahead and has no place yet.
    const next = there ?? { run: this.#here.run, at: this.#here.at + 1 };
    if (!there) history.replaceState(next, "");
    // Zero when it cannot be told, as for an entry of an earlier run.
    const step = next.run === this.#here.run ? next.at - this.#here.at : 0;
    if (this.asking) {
      // Somewhere else again, by the back button for one. Only the address is put back.
      this.#putBack();
      return false;
    }
    if (!open && somethingTyped()) {
      this.asking = { to, step: there ? step : 0 };
      if (step) {
        history.go(-step);
        // A step that led nowhere, or not to the form, must not leave another address standing.
        this.#check = setTimeout(() => location.hash === this.#from || this.#putBack(), 500);
      } else this.#putBack();
      return false;
    }
    this.#here = next;
    this.#from = to;
    return true;
  }

  stay(): void {
    this.asking = undefined;
  }

  leave(): void {
    const asked = this.asking;
    if (!asked) return;
    this.asking = undefined;
    clearTimeout(this.#check);
    // They are about to go. One that stays on the page no longer asks.
    forms.clear();
    if (asked.step && location.hash === this.#from) history.go(asked.step);
    else location.hash = asked.to || address.start;
  }

  /** Writes the form's address over the one that is there. The steps around it are unknown from then on. */
  #putBack(): void {
    clearTimeout(this.#check);
    this.#here = { run: crypto.randomUUID(), at: 0 };
    history.replaceState(this.#here, "", location.pathname + location.search + this.#from);
    if (this.asking) this.asking = { to: this.asking.to, step: 0 };
  }

  close(): void {
    clearTimeout(this.#check);
  }
}
