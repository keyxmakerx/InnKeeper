import { ApiError } from "../data";
import { NotAPicture, redraw } from "../characters/pictures.svelte";
import { VaultError } from "../vault";
import { cleanPicture } from "../../wasm/inn_wasm";
import { heldBy, type Shown } from "./parts";
import type { Shared } from "./shared";

export type Draw = (picture: Uint8Array) => Promise<Uint8Array>;

/** A picture drawn anew, for both ways: it leaves without what a photo carries, and
 * what comes from somebody else is a picture and nothing more. */
export const drawAnew: Draw = async (picture) => {
  const file = cleanPicture(picture);
  if (!file) throw new NotAPicture();
  return redraw(new Blob([file as Uint8Array<ArrayBuffer>]));
};

/** The picture that a record names. Throws a TypeError for anything else in its place. */
export function shownIn(content: unknown): Shown | null {
  const { picture } = (content ?? {}) as { picture?: unknown };
  if (picture === null || picture === undefined) return null;
  const { id, hash, key } = picture as Partial<Shown>;
  if (typeof id !== "string" || typeof hash !== "string") throw new TypeError("No picture");
  return { id, hash, ...(key && { key }) };
}

/** The same with nothing but the picture's id, as the engine wants it. */
export const withPictureId = <T extends object>(content: T) => ({ ...content, picture: shownIn(content)?.id ?? null });

/** Whether a picture could not be had or shown, and trying again soon does not help. */
export const isNoPicture = (error: unknown): boolean =>
  error instanceof NotAPicture ||
  error instanceof TypeError ||
  (error instanceof VaultError && error.code !== "locked") ||
  (error instanceof ApiError && !["offline", "rate_limited", "closed"].includes(error.code));

/**
 * Brings pictures of one's own into the shared story. The server takes one only for a
 * record that is there, so a record is written without its picture first and names it
 * once it has arrived.
 */
export class Album {
  private readonly ready = new Map<string, Shown>();
  private readonly wanted = new Map<string, { record: string; own: string; alone: boolean }>();
  private readonly broken = new Set<string>();

  constructor(
    private readonly shared: Shared,
    /** Loads one of one's own, by its own id. */
    private readonly load: (own: string) => Promise<Uint8Array>,
    private readonly draw: Draw,
  ) {}

  /** What the record with this seed names for now. `alone`: only one player and the host
   * get that record. */
  async show(seed: string, own: string | null, alone = false): Promise<Shown | null> {
    if (own === null) return null;
    const { shared } = this;
    const record = await shared.idOf(seed);
    const id = await shared.idOf(`picture/${seed}/${own}`);
    const known = shared.get(record);
    const now = known?.state === "open" ? shownIn(heldBy(known.content)) : null;
    if (now?.id === id) return now;
    const made = this.ready.get(id);
    if (made) return made;
    if (this.broken.has(id)) return null;
    // Nothing under an old key changes any more.
    if (!known || alone || known.vault === shared.vault) this.wanted.set(id, { record, own, alone });
    return now;
  }

  waitsFor(record: string): boolean {
    return [...this.wanted.values()].some((one) => one.record === record);
  }

  /** Sends those that their records wait for. Whether there were any. */
  async send(): Promise<boolean> {
    let any = false;
    for (const [id, { record, own, alone }] of [...this.wanted]) {
      this.wanted.delete(id);
      if (this.shared.get(record)?.state !== "open") continue;
      try {
        this.ready.set(id, await this.shared.putPicture(record, id, await this.draw(await this.load(own)), alone));
        any = true;
      } catch (error) {
        if (!isNoPicture(error)) throw error;
        // Under a new key it gets another id and another try.
        this.broken.add(id);
      }
    }
    return any;
  }
}
