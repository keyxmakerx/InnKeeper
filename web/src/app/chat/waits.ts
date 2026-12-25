import type { Thinks } from "../../engine/types/Thinks";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Data } from "../data";

/** So many of the last ones count, because a service can be quick today and slow tomorrow. */
const REMEMBERED = 5;
/** Once is chance. */
const LEAST = 2;
/** A shorter wait needs no words. */
const SHORT_MS = 4000;

const keyOf = (ref: ModelRef, thinks?: Thinks) => JSON.stringify([ref, thinks]);

/** How long each model takes to its first word, in milliseconds. It holds times and the
 * names of models, and nothing of any story. */
export class Waits {
  private readonly found = new Map<string, readonly number[]>();

  /** Whether it thinks first makes such a difference that each way counts by itself. */
  add(model: ModelRef, thinks: Thinks, ms: number): void {
    const key = keyOf(model, thinks);
    this.found.set(key, [...(this.found.get(key) ?? []), ms].slice(-REMEMBERED));
    this.found.set(keyOf(model), [ms]);
  }

  /** What it took the last time, in whichever way. */
  last(model: ModelRef): number {
    return this.found.get(keyOf(model))?.[0] ?? 0;
  }

  /** What it usually takes, once that is known. */
  usual(model: ModelRef, thinks: Thinks): number | undefined {
    const all = this.found.get(keyOf(model, thinks)) ?? [];
    if (all.length < LEAST) return undefined;
    return all.toSorted((one, other) => one - other)[Math.floor(all.length / 2)];
  }

  clear(): void {
    this.found.clear();
  }
}

/** In words, and never more exact than it is. */
export function inWords(ms: number): string | undefined {
  if (ms < SHORT_MS) return undefined;
  const seconds = ms / 1000;
  if (seconds < 57.5) return `${seconds < 10 ? Math.round(seconds) : Math.round(seconds / 5) * 5} seconds`;
  return seconds < 90 ? "a minute" : `${Math.round(seconds / 60)} minutes`;
}

const kept = new WeakMap<Data, Waits>();

/** The same for all stories, never stored, and gone once the vault locks. */
export function waitsIn(data: Data): Waits {
  const known = kept.get(data);
  if (known) return known;
  const waits = new Waits();
  if (data.problem === "closed") return waits;
  kept.set(data, waits);
  const stop = data.subscribe(() => {
    if (data.problem !== "closed") return;
    waits.clear();
    kept.delete(data);
    stop();
  });
  return waits;
}
