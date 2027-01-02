import type { Collection } from "../../protocol/Collection";
import { ApiError } from "./api";

/** A record as the server last confirmed it. */
export interface Confirmed {
  id: string;
  collection: Collection;
  /** Empty instead of null, which IndexedDB cannot index. */
  parent: string;
  version: number;
  /** Base64 ciphertext, or null once deleted. */
  blob: string | null;
  /** The last version that opened, if this one does not. */
  opened?: Confirmed;
}

/** A change made here that the server has not confirmed. */
export interface Pending {
  id: string;
  collection: Collection;
  parent: string;
  /** The version it replaces. `blob` is sealed for the one after it. */
  base: number;
  blob: string | null;
  /** What was sent for this `base`. An answer can get lost, so this is how a
   * record that comes back is recognised as our own. */
  sent: (string | null)[];
  /** Changes go out in the order they were made. */
  order: number;
  /** 1 while it waits for someone to choose. A number, so it can be indexed. */
  conflict: 0 | 1;
  /** In a conflict: the last version that both sides had. */
  common?: Confirmed;
  /** Only the seal is new, after a change of the vault key. It never becomes a
   * conflict, and nothing is lost without it. */
  moved?: 1;
  /** Made from what the server sent, and not by someone writing here. */
  copied?: true;
}

export interface Prepared {
  vault: string;
  ids: string[];
  /** One more, which says nothing. Deleting it first stops a change that is late. */
  fence?: string;
}

interface Meta {
  /** Everything up to this `seq` has been fetched. */
  cursor: number;
  /** The highest `order` given out. */
  order: number;
  /** The server went back to an older backup, and sync waits for the user. */
  restored: boolean;
  /** The vault whose settings were fetched to learn about older keys. */
  learned: string;
  /** Written for a change of the vault key that may not have happened. */
  prepared: Prepared | null;
  /** What could not be deleted, until the person has read why. */
  undeletable: string[];
  /** Goes up with every change that may touch the settings, in every tab. */
  changes: number;
}

export interface Edits extends Partial<Omit<Meta, "changes">> {
  confirmed?: Confirmed[];
  /** Ids to drop from the confirmed records. */
  missing?: string[];
  pending?: Pending[];
  /** Ids to drop from the pending changes. */
  settled?: string[];
}

export interface Found {
  confirmed?: Confirmed;
  pending?: Pending;
}

/**
 * This browser's copy of the user's records. It holds ciphertext only, the same
 * as the server's, so someone who copies the browser's files cannot read it.
 */
export class LocalRecords {
  /** Called when the copy is gone or about to go, as at sign-out in another tab. */
  onlost: () => void = () => undefined;
  private closed = false;

  private constructor(private readonly db: IDBDatabase) {
    const lost = () => {
      this.close();
      this.onlost();
    };
    // Lets the other tab delete the copy.
    db.onversionchange = lost;
    db.onclose = lost;
  }

  static async open(name: string, factory: IDBFactory): Promise<LocalRecords> {
    const request = factory.open(name, 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion === 1) {
        request.transaction!.objectStore("pending").createIndex("moved", "moved");
        return;
      }
      const confirmed = db.createObjectStore("confirmed", { keyPath: "id" });
      const pending = db.createObjectStore("pending", { keyPath: "id" });
      for (const store of [confirmed, pending]) {
        store.createIndex("place", ["collection", "parent"]);
      }
      pending.createIndex("parent", "parent");
      pending.createIndex("queue", ["conflict", "order"]);
      pending.createIndex("moved", "moved");
      db.createObjectStore("meta");
    };
    return new LocalRecords(await done(request));
  }

  async find(id: string): Promise<Found> {
    return (await this.findAll([id])).get(id)!;
  }

  async findAll(ids: string[]): Promise<Map<string, Found>> {
    const tx = this.transaction(["confirmed", "pending"]);
    const [confirmed, pending] = [tx.objectStore("confirmed"), tx.objectStore("pending")];
    const found = ids.map(async (id): Promise<[string, Found]> => {
      const both = [done(confirmed.get(id)), done(pending.get(id))] as const;
      return [id, { confirmed: await both[0], pending: await both[1] }];
    });
    return new Map(await Promise.all(found));
  }

  /** What is in one place, with changes made here on top. */
  async in(collection: Collection, parent: string): Promise<(Confirmed | Pending)[]> {
    const tx = this.transaction(["confirmed", "pending"]);
    const [confirmed, pending] = [tx.objectStore("confirmed"), tx.objectStore("pending")];
    const [known, changed, changedIds] = await Promise.all([
      done<Confirmed[]>(confirmed.index("place").getAll([collection, parent])),
      done<Pending[]>(pending.index("place").getAll([collection, parent])),
      // Also leaves out records that a change here has moved elsewhere.
      done(pending.getAllKeys()),
    ]);
    const hidden = new Set(changedIds);
    return [...known.filter((record) => !hidden.has(record.id)), ...changed];
  }

  /** What the server confirmed in one place, whatever was changed here since. */
  async confirmedIn(collection: Collection, parent: string): Promise<Confirmed[]> {
    return done(this.read("confirmed").index("place").getAll([collection, parent]));
  }

  async confirmedIds(): Promise<string[]> {
    return done(this.read("confirmed").getAllKeys()) as Promise<string[]>;
  }

  /** Everything the server confirmed, a few at a time. */
  async *all(most: number): AsyncGenerator<Found[]> {
    const ids = await this.confirmedIds();
    for (let at = 0; at < ids.length; at += most) {
      yield [...(await this.findAll(ids.slice(at, at + most))).values()];
    }
  }

  /** The ids of all that may be below something, without opening or counting any. */
  async idsBelow(collection: Collection, parent: string): Promise<string[]> {
    const tx = this.transaction(["confirmed", "pending"]);
    const ids = await Promise.all(
      ["confirmed", "pending"].map((store) => done(tx.objectStore(store).index("place").getAllKeys([collection, parent]))),
    );
    return [...new Set(ids.flat() as string[])];
  }

  async pendingBelow(parent: string): Promise<Pending[]> {
    return done(this.read("pending").index("parent").getAll(parent));
  }

  /** Without those that only have a new seal. */
  async pendingCount(): Promise<number> {
    const pending = this.read("pending");
    const [all, moved] = await Promise.all([
      done(pending.count()),
      done(pending.index("moved").count()),
    ]);
    return all - moved;
  }

  /** Changes ready to send, oldest first. */
  async queue(most?: number): Promise<Pending[]> {
    return done(this.read("pending").index("queue").getAll(queued(0), most));
  }

  async conflicts(): Promise<Pending[]> {
    return done(this.read("pending").index("queue").getAll(queued(1)));
  }

  async meta<K extends keyof Meta>(key: K): Promise<Meta[K] | undefined> {
    return done(this.read("meta").get(key));
  }

  /** Another number than before says that the settings may have changed. */
  async changes(): Promise<number> {
    return (await this.meta("changes")) ?? 0;
  }

  /** Makes all edits or none. */
  async edit({ confirmed, missing, pending, settled, ...meta }: Edits): Promise<void> {
    const tx = this.transaction(["confirmed", "pending", "meta"], "readwrite");
    // Of what is dropped only the id is known.
    const mayTouchSettings =
      Boolean(missing?.length || settled?.length) ||
      [...(confirmed ?? []), ...(pending ?? [])].some(({ collection }) => collection === "settings");
    if (mayTouchSettings) {
      const store = tx.objectStore("meta");
      const before: IDBRequest<number | undefined> = store.get("changes");
      before.onsuccess = () => store.put((before.result ?? 0) + 1, "changes");
    }
    for (const id of missing ?? []) tx.objectStore("confirmed").delete(id);
    for (const record of confirmed ?? []) tx.objectStore("confirmed").put(record);
    for (const id of settled ?? []) tx.objectStore("pending").delete(id);
    for (const change of pending ?? []) tx.objectStore("pending").put(change);
    for (const [key, value] of Object.entries(meta)) {
      if (value !== undefined) tx.objectStore("meta").put(value, key);
    }
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }

  close(): void {
    this.closed = true;
    this.db.close();
  }

  private transaction(stores: string[], mode?: IDBTransactionMode): IDBTransaction {
    if (this.closed) throw new ApiError("closed");
    return this.db.transaction(stores, mode);
  }

  private read(store: string): IDBObjectStore {
    return this.transaction([store]).objectStore(store);
  }
}

function queued(conflict: 0 | 1): IDBKeyRange {
  return IDBKeyRange.bound([conflict], [conflict + 1], false, true);
}

export function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
