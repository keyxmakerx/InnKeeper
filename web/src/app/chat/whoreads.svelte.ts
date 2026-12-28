import type { ModelRef } from "../../protocol/ModelRef";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Choice, Models } from "../ai/mine.svelte";
import { sameService } from "../ai/stream";
import { backgroundModel, mayRead, modelFor, modelKey } from "./models";

/** A model that a story uses from its start, and what for. */
export interface Reader {
  ref: ModelRef;
  name: string;
  service: string;
  does: readonly string[];
}

type Known = Pick<Models, "choices" | "default" | "suitedTo" | "wantedFor">;

/** Every model that would read a story from its start and is not allowed to yet. */
export function whoReads(saved: SavedRoleplay, models: Known): Reader[] {
  const all = new Map<string, { model: Choice; does: Set<string> }>();
  const add = (model: Choice | undefined, does: string) => {
    if (!model || mayRead(saved, model.ref)) return;
    const key = modelKey(model.ref);
    const known = all.get(key) ?? { model, does: new Set() };
    known.does.add(does);
    all.set(key, known);
  };
  const writer = (voice: Parameters<typeof modelFor>[1]) => modelFor(saved, voice, models.choices, models.default)?.model;
  if (saved.narrator.style !== "none") add(writer("narrator"), "writes");
  for (const { piece } of saved.cast) if (piece !== saved.playing) add(writer({ character: piece }), "writes");
  const { model: director } = saved.director;
  add(director ? models.suitedTo("director").find(({ ref }) => modelKey(ref) === modelKey(director)) : undefined, "picks who speaks next");
  const remembers = saved.memory.on || saved.ledger.runs !== "off";
  if (remembers) add(backgroundModel(saved, models.choices, models.default, models.wantedFor("background")), "remembers the story");
  return [...all.values()].map(({ model: { ref, name, service }, does }) => ({ ref, name, service, does: [...does] }));
}

const same = (one: readonly Reader[], other: readonly Reader[]) => {
  const keys = (all: readonly Reader[]) => all.map(({ ref, name, service }) => [modelKey(ref), name, service].join("\n")).sort();
  return JSON.stringify(keys(one)) === JSON.stringify(keys(other));
};

/**
 * The question who may read a story, on the page where it begins. Nothing is sent and
 * nothing is saved before the answer, and no answer counts for another story.
 */
export class WhoMayRead {
  /** Whom it asks about. Undefined while it asks nothing. */
  shown = $state.raw<readonly Reader[]>();
  /** They are others than those that were shown first. */
  hasChanged = $state(false);
  private look: () => Reader[] = () => [];
  private settle: ((allowed: ServiceRef[] | undefined) => void) | undefined;

  /** Those that the person allows, or none. Undefined if they went back to the page. */
  ask(look: () => Reader[]): Promise<ServiceRef[] | undefined> {
    this.close();
    const shown = look();
    if (shown.length === 0) return Promise.resolve([]);
    this.look = look;
    this.hasChanged = false;
    this.shown = shown;
    return new Promise((resolve) => (this.settle = resolve));
  }

  /** Counts only for what was on the screen. */
  allow(): void {
    const { shown } = this;
    if (!shown) return;
    const now = this.look();
    if (now.length === 0) return this.end([]);
    if (!same(shown, now)) {
      this.shown = now;
      this.hasChanged = true;
      return;
    }
    const services = shown.map(({ ref }) => ref.service);
    this.end(services.filter((one, at) => services.findIndex((other) => sameService(one, other)) === at));
  }

  /** The story begins, and asks when something is to be sent. */
  later(): void {
    this.end([]);
  }

  close(): void {
    this.end(undefined);
  }

  private end(allowed: ServiceRef[] | undefined): void {
    this.shown = undefined;
    this.look = () => [];
    const { settle } = this;
    this.settle = undefined;
    settle?.(allowed);
  }
}
