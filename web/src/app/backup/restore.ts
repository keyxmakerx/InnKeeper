import type { Collection } from "../../protocol/Collection";
import { ApiError, type Data, type Item, type PutBack } from "../data";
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
  /** How many of them are locked here, from before a fresh start. They stay so. */
  locked: number;
  /** How many were deleted since from stories and lorebooks that are still here. */
  deleted: number;
  /** AI services that have another address here. Those always stay. */
  otherAddress: number;
  /** AI services that were deleted here. They stay so. */
  deletedServices: number;
  /** Somebody else could have put one in, so the person says if they are theirs. */
  services: Service[];
}

export interface Choice {
  /** The ids of the AI services to take along. */
  services: readonly string[];
  /** Where something else is here now, the file counts. */
  over: boolean;
  /** Also what was deleted since from stories and lorebooks that are still here. */
  deleted: boolean;
}

const PLACES = [
  "saved", "replaced", "same", "kept", "locked", "deleted", "alone", "unfit",
] as const satisfies (keyof PutBack)[];

/** How many records went where, and how many pictures came back. */
export type Done = Record<(typeof PLACES)[number] | "pictures", number>;

interface Opened {
  id: string;
  collection: Collection;
  parent: string | null;
  content: unknown;
}

/** A copy that its password or code has opened. */
export class OpenCopy {
  /** What came back although it was gone. It stays known for another try. */
  private readonly revived = new Set<string>();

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

  /** What is in it and where it would go, before anything is saved. */
  async look(data: Data): Promise<Seen> {
    const counts: Seen["counts"] = {};
    const services: Service[] = [];
    let [differ, locked, deleted, otherAddress, deletedServices] = [0, 0, 0, 0, 0];
    await data.sync();
    const revived = new Set(this.revived);
    for await (const batch of this.batches((one) => !isOfItsOwn(one.content))) {
      const put = await data.putBack(batch, { ...LOOK, revived, dry: true });
      for (const id of put.saved) revived.add(id);
      const stays = new Set([...put.same, ...put.locked]);
      locked += put.locked.length;
      const [kept, gone] = [new Set(put.kept), new Set(put.deleted)];
      for (const { id, collection, content } of batch) {
        counts[collection] = (counts[collection] ?? 0) + 1;
        if (gone.has(id)) {
          if (collection === "provider") deletedServices += 1;
          else deleted += 1;
          continue;
        }
        const service = collection === "provider" ? serviceIn(content) : undefined;
        if (service && kept.has(id)) {
          const now = await data.get(id);
          if (now?.state !== "open" || addressDiffers(content, now.content)) {
            otherAddress += 1;
            continue;
          }
        }
        if (kept.has(id)) differ += 1;
        if (service && !stays.has(id)) services.push({ id, ...service });
      }
    }
    const end = await this.reader.check(this.vault);
    return { end, counts, differ, locked, deleted, otherAddress, deletedServices, services };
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
  ): Promise<Done> {
    const done = Object.fromEntries([...PLACES, "pictures"].map((name) => [name, 0])) as Done;
    const stays = new Set<string>();
    const { over, deleted } = choice;
    let records = 0;
    const tell = () => onprogress({ records, pictures: done.pictures });
    await data.sync();
    for await (const batch of this.batches((one) => isWanted(one, choice))) {
      signal.throwIfAborted();
      const put = await data.putBack(batch, { ...LOOK, over, deleted, revived: this.revived });
      for (const id of put.saved) this.revived.add(id);
      for (const where of PLACES) done[where] += put[where].length;
      for (const id of [...put.kept, ...put.locked]) stays.add(id);
      records += batch.length;
      if (put.saved.length + put.replaced.length > 0) await data.sync();
      tell();
    }

    const here = new Set<string>();
    for await (const page of data.pictures(true)) for (const { id } of page) here.add(id);
    for await (const entry of this.reader.entries()) {
      if (!("picture" in entry)) continue;
      signal.throwIfAborted();
      const { id, record, blob } = entry.picture;
      const owner = here.has(id) ? undefined : await data.get(record);
      if (!owner || (stays.has(record) && !stillNames(owner, id))) continue;
      const bytes = await this.picture(id, blob);
      if (!bytes) continue;
      try {
        await data.putBackPicture(id, record, bytes);
        done.pictures += 1;
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "too_large") throw error;
        done.unfit += 1;
      }
      tell();
    }
    return done;
  }

  /** What others belong to first, whatever the order in the file. */
  private async *batches(wanted: (one: Opened) => boolean): AsyncGenerator<Opened[]> {
    for (const below of [false, true]) {
      let batch: Opened[] = [];
      for await (const one of this.records()) {
        if ((one.parent !== null) !== below || !wanted(one)) continue;
        batch.push(one);
        if (batch.length < 100) continue;
        yield batch;
        batch = [];
      }
      if (batch.length > 0) yield batch;
    }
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

/** Whether what stayed here can use a picture of the file. Those of a story may
 * stand in its messages, and the story cleans up after itself. */
const stillNames = (item: Item, picture: string) =>
  item.state === "open" &&
  (item.collection === "chat" || JSON.stringify(item.content).includes(picture));

/** Undefined if it does not open. A vault that locked in between is no reason to skip. */
async function tryToOpen<T>(open: () => Promise<T>): Promise<T | undefined> {
  try {
    return await open();
  } catch (error) {
    if (error instanceof VaultError && error.code === "locked") throw error;
    return undefined;
  }
}

/** Undefined if it is not one at all. */
function serviceIn(content: unknown): Omit<Service, "id"> | undefined {
  const { name, base_url } = (content ?? {}) as { name?: unknown; base_url?: unknown };
  return typeof name === "string" && typeof base_url === "string" ? { name, address: base_url } : undefined;
}

/** Roleplays allow a service by its id alone, so another address under the same id
 * would get what they wrote without asking. The same goes for one that only passes
 * the text on, see `OwnService`. An honest file never has that. */
function addressDiffers(content: unknown, now: unknown): boolean {
  const parts = (one: unknown) => {
    const { base_url, kind, through } = (one ?? {}) as Record<string, unknown>;
    return JSON.stringify([base_url, kind, through]);
  };
  return parts(content) !== parts(now);
}

/**
 * Who may read a story is part of it, and so is who may get the user's taste. The story can have grown since the file was
 * saved, and somebody may have been taken off it. So only those come back that it
 * allows now as well, and InnKeeper asks about any other once.
 */
function withThose(who: "readers" | "services", content: unknown, here?: { content: unknown }) {
  type Those = Partial<Record<typeof who, unknown>>;
  const now = ((here?.content ?? {}) as Those)[who];
  const allowed = new Set((Array.isArray(now) ? now : []).map((one) => JSON.stringify(one)));
  const those = (content as Those)[who];
  const both = (Array.isArray(those) ? those : []).filter((one) => allowed.has(JSON.stringify(one)));
  const isSame = JSON.stringify({ ...(content as Those), [who]: now }) === JSON.stringify(here?.content);
  return isSame ? ("same" as const) : { content: { ...(content as Those), [who]: both } };
}

/** Nothing is replaced and nothing deleted comes back, and services stay what they are. */
const LOOK = {
  over: false,
  deleted: false,
  fit({ collection, content }: { collection: Collection; content: unknown }, here?: { content: unknown }) {
    if (collection === "provider" && here && addressDiffers(content, here.content)) return "kept";
    if (typeof content !== "object" || content === null) return { content };
    if (collection === "chat" && "readers" in content) return withThose("readers", content, here);
    const isTaste = collection === "settings" && "about" in content && content.about === "taste";
    return isTaste ? withThose("services", content, here) : { content };
  },
} as const;

/** Names of devices and passkeys, and the keys of the file's vault. They mean
 * something only where they were made. No conversation with the assistant either. */
function isOfItsOwn(content: unknown): boolean {
  const { about } = (content ?? {}) as { about?: unknown };
  return about === "name" || about === "keeper" || claimsOldKeys(content);
}

function isWanted({ id, collection, content }: Opened, { services }: Choice): boolean {
  if (collection === "provider") return services.includes(id) && serviceIn(content) !== undefined;
  // An older one would bring back a list of players that no longer holds.
  if (collection === "together") return false;
  if (collection !== "settings") return true;
  if (isOfItsOwn(content)) return false;
  const { about } = (content ?? {}) as { about?: unknown };
  // Which model is the usual one, of a service that may not come along.
  return about !== "ai" || services.length > 0;
}
