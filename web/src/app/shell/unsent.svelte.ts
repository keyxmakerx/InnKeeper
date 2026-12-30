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

/** `step` is 0 for a link. */
type Asked = { to: string; step: number };

/** The shell's part: one of these stands between a new address and the screen. */
export class Leaving {
  /** Where the person wants to go, while they are asked. */
  asking = $state.raw<Asked>();
  #here: Place;
  #from = location.hash;
  #check: ReturnType<typeof setTimeout> | undefined;
  /** The step back to the form is on its way. The browser takes it in its own time. */
  #isStepping = false;
  /** They pressed “Leave” meanwhile, so it goes on from the form once that has arrived. */
  #left: Asked | undefined;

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
    if ((this.asking || this.#isStepping) && to === this.#from) {
      // The step back that this asked for has arrived, if it is the same entry.
      if (there?.run !== this.#here.run || there.at !== this.#here.at) this.#putBack();
      this.#arrived();
      return false;
    }
    // A link makes a new entry, which is one step ahead and has no place yet.
    const next = there ?? { run: this.#here.run, at: this.#here.at + 1 };
    if (!there) history.replaceState(next, "");
    // Zero when it cannot be told, as for an entry of an earlier run.
    const step = next.run === this.#here.run ? next.at - this.#here.at : 0;
    if (this.asking || this.#isStepping) {
      // Somewhere else again, by the back button for one. Only the address is put back.
      this.#putBack();
      this.#arrived();
      return false;
    }
    if (!open && somethingTyped()) {
      this.asking = { to, step: there ? step : 0 };
      if (step) {
        this.#isStepping = true;
        history.go(-step);
        // A step that led nowhere, or not to the form, must not leave another address standing.
        this.#check = setTimeout(() => {
          if (location.hash !== this.#from) this.#putBack();
          this.#arrived();
        }, 500);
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
    // They are about to go. One that stays on the page no longer asks.
    forms.clear();
    // Its address still stands there, so going to it now would do nothing.
    if (this.#isStepping) this.#left = asked;
    else this.#goOn(asked);
  }

  #goOn({ to, step }: Asked): void {
    if (step && location.hash === this.#from) history.go(step);
    else location.hash = to || address.start;
  }

  /** The form's address stands again. */
  #arrived(): void {
    clearTimeout(this.#check);
    this.#isStepping = false;
    const left = this.#left;
    this.#left = undefined;
    if (left) this.#goOn(left);
  }

  /** Writes the form's address over the one that is there. The steps around it are unknown from then on. */
  #putBack(): void {
    this.#here = { run: crypto.randomUUID(), at: 0 };
    history.replaceState(this.#here, "", location.pathname + location.search + this.#from);
    if (this.asking) this.asking = { to: this.asking.to, step: 0 };
    if (this.#left) this.#left = { to: this.#left.to, step: 0 };
  }

  close(): void {
    clearTimeout(this.#check);
  }
}
