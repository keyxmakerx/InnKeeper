import type { Collection } from "../../protocol/Collection";
import type { Data, PutBack } from "../data";
import { claimsOldKeys, isAboutOldKeys, OldVaults } from "../data/old";
import {
  fromBase64,
  openOldVault,
  type OpenVault,
  type Place,
  VaultError,
  vaultOf,
} from "../vault";
import { type CopyReader, type End } from "./file";
import type { Progress } from "./save";

export interface Service {
  id: string;
  name: string;
  address: string;
}

export interface Seen {
  /** What its end says. Missing if the file was cut short or changed. */
  end: End | undefined;
  counts: Partial<Record<Collection, number>>;
  /** How many of them are something else here now. */
  differ: number;
  /** Somebody else could have put one in, so the person says if they are theirs. */
  services: Service[];
}

export interface Choice {
  /** The ids of the AI services to take along. */
  services: readonly string[];
  /** Where something else is here now, the file counts. */
  over: boolean;
}

interface Opened {
  id: string;
  collection: Collection;
  parent: string | null;
  content: unknown;
}

/** A copy that its password or code has opened. */
export class OpenCopy {
  private constructor(
    private readonly reader: CopyReader,
    private readonly vault: OpenVault,
    /** For what was not sealed again yet after the vault key had changed. */
    private readonly older: OldVaults,
  ) {}

  /** `key` is the vault key inside one of the file's own copies. `beside` is the
   * vault in use, with which this one locks. */
  static async open(reader: CopyReader, key: string, beside: OpenVault): Promise<OpenCopy> {
    const vault = await openOldVault(reader.head.vault, key, beside);
    const older = new OldVaults(vault);
    const copy = new OpenCopy(reader, vault, older);
    for await (const { id, content } of copy.settings()) {
      if (isAboutOldKeys(content)) await older.learn(id, content);
    }
    return copy;
  }

  /** What is in it, before anything is saved. */
  async look(data: Data): Promise<Seen> {
    const counts: Seen["counts"] = {};
    const services: Service[] = [];
    let differ = 0;
    await data.sync();
    for await (const { id, collection, content } of this.records()) {
      counts[collection] = (counts[collection] ?? 0) + 1;
      const now = await data.get(id);
      const same = now?.state === "open" && JSON.stringify(now.content) === JSON.stringify(content);
      if (same || isOfItsOwn(content)) continue;
      if (now?.state === "open") differ += 1;
      // Not one that they use exactly like this already.
      if (collection !== "provider") continue;
      const { name, base_url } = (content ?? {}) as { name?: unknown; base_url?: unknown };
      services.push({ id, name: String(name ?? ""), address: String(base_url ?? "") });
    }
    return { end: await this.reader.check(this.vault), counts, differ, services };
  }

  /**
   * Saves it all here, sealed with the vault in use. It can be done again after
   * it stopped: what is here already is left alone.
   */
  async bringBack(
    data: Data,
    choice: Choice,
    onprogress: (progress: Progress) => void,
    signal: AbortSignal,
  ): Promise<PutBack & { pictures: number }> {
    const done: PutBack & { pictures: number } = { saved: 0, same: 0, kept: 0, alone: 0, pictures: 0 };
    const tell = () => {
      onprogress({ records: done.saved + done.same + done.kept + done.alone, pictures: done.pictures });
    };
    await data.sync();
    // What others belong to first, whatever the order in the file.
    for (const below of [false, true]) {
      let batch: Opened[] = [];
      const save = async () => {
        signal.throwIfAborted();
        const { saved, same, kept, alone } = await data.putBack(batch, choice.over);
        done.saved += saved;
        done.same += same;
        done.kept += kept;
        done.alone += alone;
        batch = [];
        if (saved > 0) await data.sync();
        tell();
      };
      for await (const one of this.records()) {
        if ((one.parent !== null) !== below || !isWanted(one, choice)) continue;
        batch.push(one);
        if (batch.length === 100) await save();
      }
      if (batch.length > 0) await save();
    }

    const here = new Set<string>();
    for await (const page of data.pictures()) for (const { id } of page) here.add(id);
    for await (const entry of this.reader.entries()) {
      if (!("picture" in entry)) continue;
      signal.throwIfAborted();
      const { id, record, blob } = entry.picture;
      if (here.has(id) || !(await data.get(record))) continue;
      const bytes = await this.picture(id, blob);
      if (!bytes) continue;
      await data.putBackPicture(id, record, bytes);
      done.pictures += 1;
      tell();
    }
    return done;
  }

  /** Every record that opens, each once. */
  private async *records(): AsyncGenerator<Opened> {
    const seen = new Set<string>();
    for await (const entry of this.reader.entries()) {
      if (!("records" in entry)) continue;
      for (const { id, collection, parent, version, blob } of entry.records) {
        if (seen.has(id)) continue;
        const content = await this.content({ id, collection, parent, version }, blob);
        if (content === undefined) continue;
        seen.add(id);
        yield { id, collection, parent, content };
      }
    }
  }

  /** The settings that the file's own vault opens. */
  private async *settings(): AsyncGenerator<{ id: string; content: unknown }> {
    for await (const one of this.records()) if (one.collection === "settings") yield one;
  }

  private async content(place: Place, text: string): Promise<unknown> {
    return tryToOpen(async () => {
      const blob = fromBase64(text);
      const own = (await vaultOf(blob)) === this.vault.id;
      const bytes = own ? await this.vault.open(place, blob) : await this.older.read(place, text, false);
      return JSON.parse(new TextDecoder().decode(bytes));
    });
  }

  private async picture(id: string, blob: Uint8Array): Promise<Uint8Array | undefined> {
    const place: Place = { collection: "blob", id, parent: null, version: 1 };
    return tryToOpen(async () =>
      (await vaultOf(blob)) === this.vault.id
        ? this.vault.open(place, blob)
        : this.older.picture(place, blob),
    );
  }
}

/** Undefined if it does not open. A vault that locked in between is no reason to skip. */
async function tryToOpen<T>(open: () => Promise<T>): Promise<T | undefined> {
  try {
    return await open();
  } catch (error) {
    if (error instanceof VaultError && error.code === "locked") throw error;
    return undefined;
  }
}

/** Names of devices and passkeys, and the keys of the file's vault. They mean
 * something only where they were made. */
function isOfItsOwn(content: unknown): boolean {
  const { about } = (content ?? {}) as { about?: unknown };
  return about === "name" || claimsOldKeys(content);
}

function isWanted({ id, collection, content }: Opened, { services }: Choice): boolean {
  if (collection === "provider") return services.includes(id);
  if (collection !== "settings") return true;
  if (isOfItsOwn(content)) return false;
  const { about } = (content ?? {}) as { about?: unknown };
  // Which model is the usual one, of a service that may not come along.
  return about !== "ai" || services.length > 0;
}
