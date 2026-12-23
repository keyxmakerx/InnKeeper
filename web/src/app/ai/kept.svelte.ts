import { openPreset, savePreset } from "../../engine/saved";
import type { Preset } from "../../protocol/Preset";
import type { Tuning } from "../../protocol/Tuning";
import { core } from "./core";
import type { Records } from "./mine.svelte";

/**
 * Settings that the user has kept under a name, to use for another model. One that is
 * used is copied, so changing or deleting it later changes no model. Stays in step
 * with other tabs until `close`.
 */
export class Kept {
  all: readonly Preset[] = $state.raw([]);
  private closed = false;
  readonly close: () => void;

  constructor(private readonly records: Records) {
    const look = () => void this.read().catch(() => {});
    const stop = records.subscribe((changes) => {
      if (records.problem === "closed") return this.close();
      if (changes.some(({ collection }) => collection === "preset")) look();
    });
    this.close = () => {
      this.closed = true;
      this.all = [];
      stop();
    };
    look();
  }

  /** Under a name that is there already, they take the place of the old ones. Rejects
   * if they cannot be saved. */
  async keep(called: string, settings: Tuning): Promise<void> {
    const name = called.trim();
    await core();
    const id = this.named(name)?.id ?? crypto.randomUUID();
    const content = JSON.parse(savePreset({ id, name, settings })) as unknown;
    if (!this.closed) await this.records.save({ id, collection: "preset", content });
  }

  named(name: string): Preset | undefined {
    return this.all.find((one) => one.name === name.trim());
  }

  remove(id: string): Promise<void> {
    return this.records.remove(id);
  }

  private async read(): Promise<void> {
    const [items] = await Promise.all([this.records.list<Preset>("preset"), core()]);
    if (this.closed) return;
    this.all = items
      .flatMap((item) => {
        if (item.state !== "open") return [];
        try {
          return [{ ...openPreset(JSON.stringify(item.content)), id: item.id }];
        } catch {
          // Of a newer version, or damaged. It spoils only itself.
          return [];
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  }
}
