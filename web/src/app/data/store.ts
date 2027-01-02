import type { Collection } from "../../protocol/Collection";
import type { PictureInfo } from "../../protocol/PictureInfo";
import type { Record as WireRecord } from "../../protocol/Record";
import type { RecordPage } from "../../protocol/RecordPage";
import { fromBase64, onLock, openOldVault, type OpenVault, type Place, toBase64, VaultError, vaultOf } from "../vault";
import { ApiError, type Key, type Problem, RecordApi, ServerClock } from "./api";
import { type Confirmed, done, type Found, LocalRecords, type Pending, type Prepared } from "./local";
import { withLock } from "./lock";
import {
  claimsOldKeys,
  hashOf,
  isAboutOldKeys,
  Listing,
  type OldKey,
  type OldRecords,
  OldVaults,
} from "./old";
import { isTrash, Lying, settled, type Trash, without, withPlaces } from "./trash";

export type Item<T = unknown> = {
  id: string;
  collection: Collection;
  parent: string | null;
  /** The server has it. */
  synced: boolean;
} & (
  | { state: "open"; content: T }
  /**
   * `locked` is from before a fresh start, or was sealed with a key from before
   * "change my vault key" by someone who should no longer have it. `damaged` was altered or moved.
   * `newer` was written by a newer InnKeeper: reloading the page helps.
   * `last` is the content of the last version that did open here, if any. Show
   * it, and say that the server sent something that does not open. Saving it
   * again repairs the record, except for `newer`, which refuses to be saved.
   *
   * Nothing that is not `open` ever goes to an AI, with `last` or without.
   */
  | { state: "locked" | "damaged" | "newer"; last?: T }
);

/** A record changed both here and elsewhere. Nothing is lost until someone picks. */
export interface Conflict {
  id: string;
  /** Undefined if it was deleted on that side. */
  mine: Item | undefined;
  theirs: Item | undefined;
  /** The last version that both had, if it is known. It shows which side changed what. */
  common: Item | undefined;
  /** Stands for exactly these two versions. See `Data.join`. */
  versions: string;
  /** What `mine` belongs to was deleted elsewhere, and `theirs` has no other place
   * for it. Lore needs another lorebook: offer to pick one, or to discard the
   * piece. If the other device moved it first, `mine` has moved along. */
  orphaned: boolean;
}

/** What a key from before a fresh start opens. */
export interface FoundBefore {
  counts: Partial<Record<Collection, number>>;
  /** Somebody else may have added one, so the person says which to take along. */
  services: (SeenService & { content: unknown })[];
}

/** An AI service exactly as the person saw it. */
export interface SeenService {
  id: string;
  /** The hash of its sealed record. */
  seal: string;
}

/** As the vault seals it, for a copy in a file. */
export interface SealedRecord {
  id: string;
  collection: Collection;
  parent: string | null;
  version: number;
  /** Base64. */
  blob: string;
}

/** Some of the records for a copy, and how many could not go into it. */
export interface ForCopy {
  records: SealedRecord[];
  /** From before a fresh start. */
  locked: number;
  damaged: number;
}

/** Where the records of a copy went, by id. */
export interface PutBack {
  saved: string[];
  /** Something else was here, or something damaged, and the copy took its place. */
  replaced: string[];
  /** Nothing to do. */
  same: string[];
  /** Something else was here, and stays. */
  kept: string[];
  /** What is here is locked, and could be newer. It stays, whatever was asked. */
  locked: string[];
  /** Deleted here since, from a story or lorebook that is still here, or about to be
   * deleted for good. */
  deleted: string[];
  /** What it belongs to is not here. */
  alone: string[];
  /** Too large to save, or no content that can be written down. */
  unfit: string[];
}

type Saved = "saved" | "replaced";

export interface PutBackChoice {
  /** Where something else is here now, the copy counts. */
  over: boolean;
  /** Also what was deleted since from something that is still here. */
  deleted: boolean;
  /** What came back whole a moment ago, so that everything below it does too. */
  revived: ReadonlySet<string>;
  /** What of it may be saved, beside what is here. That is missing if it is gone,
   * and its content is undefined if it is damaged. "kept" or "same": what is here
   * stays in any case. */
  fit: (record: Draft, here?: { content: unknown }) => { content: unknown } | "kept" | "same";
  /** Only say where they would go, as if what is in `revived` were here. */
  dry?: boolean;
}

type ForPutBack = Draft & { id: string; parent: string | null };

export interface Draft {
  /** Leave out to create a record. */
  id?: string;
  collection: Collection;
  /** Leave out to keep it where it is. */
  parent?: string | null;
  content: unknown;
}

/** Why the vault key cannot change yet. */
export class NotReady extends Error {
  /** `conflicts`: someone has to pick first. `newer`: the page has to reload.
   * `busy`: something is still being written, here or elsewhere. Try again.
   * `services`: they are not the ones that the person looked at. */
  constructor(readonly reason: "conflicts" | "newer" | "busy" | "services") {
    super(reason);
  }
}

/** Says which record is new, different or gone. Carries no content. */
export interface Change {
  id: string;
  collection: Collection;
  parent: string | null;
}

export interface DataOptions {
  user: string;
  vault: OpenVault;
  fetch?: typeof globalThis.fetch;
  indexedDB?: IDBFactory;
}

const A_DAY = 86_400_000;
const SYNC_EVERY_MS = 20_000;
/** The server takes 200 writes and 8 MB at once. */
const BATCH_WRITES = 200;
const BATCH_CHARS = 6 << 20;
/** The server's limits for one sealed record and picture. */
const MAX_RECORD = 133 + (1 << 20);
const MAX_PICTURE = 133 + (16 << 20);
const RESEND_AT_ONCE = 200;

const storeName = (user: string) => `innkeeper-records-${user}`;

/**
 * The user's records, readable. Screens read and write here and never call the
 * record store themselves.
 *
 * Changes are encrypted, kept in this browser and sent in the background, so
 * nothing is lost when the connection drops or the page closes.
 *
 * Closes by itself when the vault locks or another tab signs out. `problem` is
 * then `closed`, and subscribers are told.
 */
export class Data {
  /** Why the last sync failed, if it did. */
  problem: Problem | null = null;

  private readonly listeners = new Set<(changes: Change[]) => void>();
  private readonly tabs: BroadcastChannel;
  private readonly stop = new AbortController();
  private readonly stopLockListener: () => void;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  /** Someone's own action asked for the next sync, and not only the clock. */
  private asked = false;
  private readonly api: RecordApi;
  private readonly quietApi: RecordApi;
  private readonly clock = new ServerClock();
  private readonly old: OldVaults;
  private learning: Promise<void> | undefined;
  private moving: Promise<void> | undefined;
  /** What an earlier page wrote for a change of the vault key, and then ended. */
  private leftover: Prepared | undefined;
  /** Some came from the server, and may be about older keys. */
  private newSettings = false;
  private readonly lies: Lying;
  /** What lay in the trash can when the listeners last heard something. */
  private told: ReadonlySet<string> = new Set();
  /** Notices go on one after the other, each once it is known what is hidden. */
  private telling: Promise<void> = Promise.resolve();

  private constructor(
    private readonly name: string,
    private readonly vault: OpenVault,
    send: typeof globalThis.fetch,
    private readonly local: LocalRecords,
    private readonly factory: IDBFactory,
  ) {
    this.old = new OldVaults(vault);
    this.api = new RecordApi(send, false, () => this.keys(), this.clock);
    this.quietApi = new RecordApi(send, true, () => this.keys(), this.clock);
    this.lies = new Lying(local, (row) => this.contentOf(row));
    this.tabs = new BroadcastChannel(name);
    this.tabs.onmessage = ({ data }: MessageEvent<Change[]>) => {
      // Whatever version of the app the other tab runs.
      if (data.some(({ collection }) => collection === "settings")) this.lies.forget();
      void this.hear(data);
    };
    this.stopLockListener = onLock((vaults) => {
      if (!vaults || vaults.includes(vault.id)) this.close();
    });
    local.onlost = () => this.close();
  }

  static async open(options: DataOptions): Promise<Data> {
    const name = storeName(options.user);
    const factory = options.indexedDB ?? indexedDB;
    const send = options.fetch ?? fetch.bind(globalThis);
    const local = await LocalRecords.open(name, factory);
    const data = new Data(name, options.vault, send, local, factory);
    // It may have locked while the local copy was opening.
    if (options.vault.locked) {
      data.close();
      throw new VaultError("locked");
    }
    await data.learnHere();
    data.leftover = (await local.meta("prepared")) ?? undefined;
    data.told = await data.lies.now();
    return data;
  }

  // Reading. Whatever lies in the trash can is not there, with all that is below it. This
  // is the only place that hides it. Sync, conflicts, a change of the vault key and
  // whatever else reads the local copy itself still see it.

  async get<T>(id: string): Promise<Item<T> | undefined> {
    const hidden = await this.lies.now();
    const { pending, confirmed } = await this.local.find(id);
    const row = pending ?? confirmed;
    return row && !lies(row, hidden) ? this.item<T>(row) : undefined;
  }

  /**
   * Everything in one place, in no particular order. Pictures are not part of
   * it: records name them, and `loadPicture` fetches one when it is needed.
   */
  async list<T>(collection: Collection, parent: string | null = null): Promise<Item<T>[]> {
    return this.opened(await this.shownIn(collection, parent));
  }

  /** How many `list` would give, without opening any of them. */
  async count(collection: Collection, parent: string | null = null): Promise<number> {
    return (await this.shownIn(collection, parent)).filter(({ blob }) => blob !== null).length;
  }

  private async shownIn(collection: Collection, parent: string | null): Promise<(Confirmed | Pending)[]> {
    const hidden = await this.lies.now();
    if (parent !== null && hidden.has(parent)) return [];
    const rows = await this.local.in(collection, parent ?? "");
    return hidden.size ? rows.filter((row) => !lies(row, hidden)) : rows;
  }

  private async opened<T>(rows: readonly (Confirmed | Pending)[]): Promise<Item<T>[]> {
    const items = await Promise.all(rows.map((row) => this.item<T>(row)));
    return items.filter((item) => item !== undefined);
  }

  /**
   * Fetches part of a chat, newest first, so that a new device can show it
   * before the first full sync is done. Returns where to continue, or null.
   */
  async fetchPage(
    collection: Collection,
    parent: string | null,
    before?: number,
  ): Promise<number | null> {
    // The server's copy may be behind ours, and must not replace it.
    if (await this.local.meta("restored")) throw new ApiError("restored");
    // The settings come first, and say what lies in the trash can.
    await this.learn(this.api);
    if (parent !== null && (await this.lies.now()).has(parent)) return null;
    const page = checked(await this.api.list(collection, parent, before));
    await this.receive(page.records);
    return page.next;
  }

  // Writing

  async save(draft: Draft): Promise<string> {
    return (await this.saveAll([draft]))[0]!;
  }

  /**
   * Saves many records at once, as an import needs. Stores all or none. Throws
   * `unsupported` over a version from a newer InnKeeper, whose content would be
   * lost. The page has to reload first.
   */
  async saveAll(drafts: Draft[]): Promise<string[]> {
    const ids = drafts.map((draft) => draft.id ?? crypto.randomUUID());
    await this.changed(await this.locally(() => this.write(drafts, ids)));
    return ids;
  }

  /** Call it inside `locally`. With `first` it is sent before all that waits already. */
  private async write(drafts: readonly Draft[], ids: readonly string[], first = false): Promise<Pending[]> {
    const parents = drafts.flatMap((draft) => draft.parent ?? []);
    const found = await this.local.findAll([...ids, ...parents]);
    let order = (await this.local.meta("order")) ?? 0;
    const pending = await Promise.all(
      drafts.map(async ({ collection, parent, content }, n): Promise<Pending> => {
        const id = ids[n]!;
        const { pending: before, confirmed: known } = found.get(id)!;
        if (known?.blob && !before && (await this.problemWith(known)) === "unsupported") {
          throw new VaultError("unsupported");
        }
        const base = before?.base ?? known?.version ?? 0;
        const above =
          parent === undefined ? ((before ?? known)?.parent ?? "") : (parent ?? "");
        // An unchanged parent was checked before.
        if (parent !== undefined || above === "") {
          checkParent({ collection, parent: above }, found);
        }
        return {
          id,
          collection,
          parent: above,
          base,
          sent: before?.sent ?? [],
          conflict: before?.conflict ?? 0,
          ...(before?.common && { common: before.common }),
          order: first ? 0 : (before?.order ?? ++order),
          blob: await this.seal(collection, id, above, base + 1, encode(content)),
        };
      }),
    );
    await this.local.edit({ pending, order });
    return pending;
  }

  /** Deletes a record, everything below it and all their pictures. */
  async remove(id: string): Promise<void> {
    const gone = await this.locally(async () => {
      const { pending: before, confirmed: known } = await this.local.find(id);
      const row = before ?? known;
      if (!row) return [];
      const below = await this.local.pendingBelow(id);
      const settled = below.map((change) => change.id);
      if (!known && before?.sent.length === 0) {
        await this.local.edit({ settled: [...settled, id] });
      } else {
        const order = before?.order ?? ((await this.local.meta("order")) ?? 0) + 1;
        const deletion: Pending = {
          id,
          collection: row.collection,
          parent: row.parent,
          base: before?.base ?? known?.version ?? 0,
          blob: null,
          sent: before?.sent ?? [],
          conflict: before?.conflict ?? 0,
          order,
        };
        await this.local.edit({ settled, pending: [deletion], ...(before ? {} : { order }) });
      }
      return [row, ...below];
    });
    await this.changed(gone);
  }

  // The trash can

  /** Every deletion that can be taken back, with the id of its record. */
  async lying(): Promise<{ id: string; trash: Trash }[]> {
    await this.lies.now();
    return this.lies.all().filter(({ trash }) => trash.things.length > 0);
  }

  /** For the page of the trash can, and to keep a surprise covered that lies there.
   * Everybody else asks `get`. */
  async getLying<T>(id: string): Promise<Item<T> | undefined> {
    const { pending, confirmed } = await this.local.find(id);
    const row = pending ?? confirmed;
    return row && this.item<T>(row);
  }

  /** The same for what is below something that lies there. */
  async listLying<T>(collection: Collection, parent: string): Promise<Item<T>[]> {
    return this.opened(await this.local.in(collection, parent));
  }

  /**
   * Hides these things, with all that is below them, until they come back or are deleted
   * for good. `drafts` are saved in the same step, all or nothing: what stays has to stop
   * naming them. Nothing happens for what is gone, or lies there already.
   */
  async putAway(
    ids: readonly string[],
    { chosen, places, books }: Pick<Trash, "chosen" | "places" | "books">,
    drafts: readonly Draft[] = [],
  ): Promise<void> {
    const at = this.serverNow();
    const rows = await this.locally(async () => {
      const hidden = await this.lies.now();
      const things: Trash["things"] = [];
      for (const id of new Set(ids)) {
        const sum = hidden.has(id) ? 0 : await this.sumOf(id);
        if (sum > 0) things.push({ id, sum });
      }
      if (things.length === 0) return [];
      const content: Trash = { about: "trash", form: 1, at, chosen: [...chosen], things, places, books };
      // It goes out first, so that another device never shows a part of it.
      const all: Draft[] = [{ collection: "settings", content }, ...drafts];
      return this.write(all, all.map((draft) => draft.id ?? crypto.randomUUID()));
    });
    if (rows.length > 0) await this.changed(rows);
  }

  /** Shows these again, and saves `drafts` in the same step. Those that are being deleted
   * for good stay where they are. Returns the others. */
  async takeBack(ids: readonly string[], drafts: readonly Draft[] = []): Promise<string[]> {
    const back = new Set<string>();
    const rows = await this.locally(async () => {
      const edits = await this.takenOut(ids, back);
      if (back.size === 0) return [];
      const all = [...(await this.counted(edits, drafts)), ...drafts];
      return this.write(all, all.map((draft) => draft.id ?? crypto.randomUUID()));
    });
    if (rows.length > 0) await this.changed(rows);
    await this.dropEmpty();
    return [...back];
  }

  /**
   * Another device put them into a scene when they lay here already. `drafts` are those
   * scenes without them, and the places are noted, so that they can still go back there.
   */
  async leaveLater({ places, books }: Pick<Trash, "places" | "books">, drafts: readonly Draft[]): Promise<void> {
    const rows = await this.locally(async () => {
      await this.lies.now();
      const edits = this.lies.all().flatMap(({ id, trash }): Draft[] => {
        const has = (one: string) => trash.things.some((thing) => thing.id === one && thing.sum !== 0);
        const content = withPlaces(trash, places.filter(({ member }) => has(member.piece)), books.filter(({ book }) => has(book)));
        return content === trash ? [] : [{ id, collection: "settings", content }];
      });
      const all = [...edits, ...drafts];
      return this.write(all, all.map((draft) => draft.id!));
    });
    if (rows.length > 0) await this.changed(rows);
  }

  /** `edits` and the other records of the trash can, so that saving `drafts` does not look
   * like a change that somebody made to what lies there. Call it inside `locally`. */
  private async counted(edits: readonly Draft[], drafts: readonly Draft[]): Promise<Draft[]> {
    const next = new Map<string, number>();
    for (const { id } of drafts) {
      // What waits already keeps its version.
      if (!id || (await this.local.find(id)).pending) continue;
      const sum = await this.sumOf(id);
      if (sum > 0) next.set(id, sum);
    }
    const edited = new Map(edits.map((one) => [one.id, one.content as Trash]));
    return this.lies.all().flatMap(({ id, trash }): Draft[] => {
      const now = edited.get(id) ?? trash;
      const things = now.things.map((one) => (next.get(one.id) === one.sum ? { ...one, sum: one.sum + 1 } : one));
      const isSame = now === trash && things.every((one, at) => one === trash.things[at]);
      return isSame ? [] : [{ id, collection: "settings", content: { ...now, things } }];
    });
  }

  /** The records of the trash can without these. Call it inside `locally`. */
  private async takenOut(ids: readonly string[], back: Set<string>): Promise<Draft[]> {
    await this.lies.now();
    return this.lies.all().flatMap(({ id, trash }) => {
      const out = trash.things.filter((one) => one.sum !== 0 && ids.includes(one.id)).map((one) => one.id);
      for (const one of out) back.add(one);
      return out.length ? [{ id, collection: "settings" as const, content: without(trash, new Set(out)) }] : [];
    });
  }

  /**
   * Deletes these for good. First the server has to take a mark that says so: without it
   * something could be deleted that another device has just brought back. So it needs a
   * connection. If that is lost halfway, the next sync of any device goes on with it.
   */
  async clearLying(ids: readonly string[]): Promise<void> {
    const rows = await this.locally(async () => {
      await this.lies.now();
      const drafts = this.lies.all().flatMap(({ id, trash }) => {
        if (!trash.things.some((one) => one.sum !== 0 && ids.includes(one.id))) return [];
        const things = trash.things.map((one) => (ids.includes(one.id) ? { ...one, sum: 0 } : one));
        return [{ id, collection: "settings" as const, content: { ...trash, things } }];
      });
      // Without room, something that waits before it would hold it up, and with it the
      // deletion that makes room.
      return this.write(drafts, drafts.map(({ id }) => id), true);
    });
    if (rows.length > 0) await this.changed(rows);
    await this.sync();
  }

  /** Deletes what the server has the mark for. Says whether there is something to send. */
  private async goOn(isFull = false): Promise<boolean> {
    await this.lies.now();
    let any = false;
    for (const { id, trash } of this.lies.all()) {
      // Two devices can have thrown away the same, and one of them deleted it for good.
      const there = await this.local.findAll(trash.things.map((one) => one.id));
      const lost = [...there].flatMap(([one, { pending, confirmed }]) => ((pending ?? confirmed)?.blob ? [] : [one]));
      if (lost.length > 0) {
        await this.strike(id, new Set(lost));
        any = true;
      }
      const going = trash.things.filter((one) => one.sum === 0 && !lost.includes(one.id)).map((one) => one.id);
      if (going.length === 0) continue;
      const { pending, confirmed } = await this.local.find(id);
      // Without room the server may never take the record. If it never had it, no other
      // device knows of it, and nobody can have taken anything out.
      if (pending && !(isFull && !confirmed)) continue;
      for (const one of going) if ((await this.sumOf(one)) > 0) await this.remove(one);
      // The record goes last, so that nothing shows again if this is cut short.
      await this.strike(id, new Set(going));
      any = true;
    }
    return (await this.dropEmpty()) || any;
  }

  /** Takes these out of one record as it is by now: meanwhile somebody can have brought
   * back something else of it. */
  private async strike(id: string, gone: ReadonlySet<string>): Promise<void> {
    const rows = await this.locally(async () => {
      await this.lies.now();
      const now = this.lies.all().find((one) => one.id === id);
      return now ? this.write([{ id, collection: "settings", content: without(now.trash, gone) }], [id]) : [];
    });
    if (rows.length > 0) await this.changed(rows);
  }

  /** Deletes the records of deletions of which nothing is left. */
  private async dropEmpty(): Promise<boolean> {
    await this.lies.now();
    const empty = this.lies.all().filter(({ trash }) => trash.things.length === 0);
    for (const { id } of empty) await this.remove(id);
    return empty.length > 0;
  }

  /** The versions of something and of all below it. 0 if it is not there. What was deleted
   * below it counts too, or a new message in place of an old one would not be noticed. */
  private async sumOf(id: string): Promise<number> {
    const { pending, confirmed } = await this.local.find(id);
    const row = pending ?? confirmed;
    if (!row || row.blob === null) return 0;
    let sum = place(row).version;
    for (const collection of kindsBelow(row.collection)) {
      for (const one of await this.local.in(collection, id)) sum += place(one).version;
    }
    return sum;
  }

  /**
   * What time it is by the server's clock, in milliseconds. Null before its first answer,
   * and while that is more than a day away from what this device says: one of the two is
   * wrong, as after a start without a network, and nothing may be cleared by that.
   */
  serverNow(): number | null {
    const now = this.clock.now();
    return now !== null && Math.abs(now - Date.now()) < A_DAY ? now : null;
  }

  /** Counts the time from now for these, and takes them as they are now. */
  async layAnew(ids: readonly string[]): Promise<void> {
    const at = this.serverNow();
    const rows = await this.locally(async () => {
      await this.lies.now();
      const drafts: Draft[] = [];
      for (const { id, trash } of this.lies.all()) {
        const again = trash.things.filter((one) => one.sum !== 0 && ids.includes(one.id));
        if (again.length === 0) continue;
        const moves = new Set(again.map((one) => one.id));
        const stays = trash.things.filter((one) => !moves.has(one.id));
        const things: Trash["things"] = [];
        for (const one of again) things.push({ id: one.id, sum: (await this.sumOf(one.id)) || one.sum });
        const content = { ...without(trash, new Set(stays.map((one) => one.id))), at, things };
        // The rest goes on counting from its own day.
        drafts.push({ ...(stays.length ? {} : { id }), collection: "settings", content });
        if (stays.length) drafts.push({ id, collection: "settings", content: without(trash, moves) });
      }
      return this.write(drafts, drafts.map((draft) => draft.id ?? crypto.randomUUID()));
    });
    if (rows.length > 0) await this.changed(rows);
  }

  /** Which of these were changed since they went in, by their ids. */
  async changedLying(): Promise<Set<string>> {
    const changed = new Set<string>();
    for (const { trash } of await this.lying()) {
      for (const { id, sum } of trash.things) if (sum !== 0 && (await this.sumOf(id)) !== sum) changed.add(id);
    }
    return changed;
  }

  /** Nobody is ever asked which version of such a record counts. */
  private async settleTrash(): Promise<void> {
    const waiting = (await this.local.conflicts()).filter(({ collection }) => collection === "settings");
    if (waiting.length === 0) return;
    const rows = await this.locally(async () => {
      const found = await this.local.findAll(waiting.map(({ id }) => id));
      const pending: Pending[] = [];
      const done: string[] = [];
      for (const { pending: mine, confirmed: theirs } of found.values()) {
        if (!mine?.conflict || !theirs) continue;
        const ours = mine.blob === null ? null : await this.contentOf(mine);
        const other = theirs.blob === null ? null : await this.contentOf(theirs);
        if (![ours, other].every((one) => one === null || isTrash(one))) continue;
        done.push(mine.id);
        // Gone stays gone.
        if (!isTrash(other)) continue;
        const content = settled(isTrash(ours) ? ours : { ...other, things: [] }, other);
        if (JSON.stringify(content) === JSON.stringify(other)) continue;
        const { id, collection, parent, order } = mine;
        const base = theirs.version;
        const blob = await this.seal(collection, id, parent, base + 1, encode(content));
        pending.push({ id, collection, parent, base, blob, sent: [], order, conflict: 0 });
      }
      await this.local.edit({ settled: done, pending });
      return [...found.values()].flatMap(({ confirmed }) => confirmed ?? []);
    });
    await this.announce(rows);
  }

  // Conflicts

  async conflicts(): Promise<Conflict[]> {
    const pending = await this.local.conflicts();
    const ids = pending.flatMap(({ id, parent }) => (parent ? [id, parent] : [id]));
    const found = await this.local.findAll(ids);
    const others = [...found.values()].flatMap(({ confirmed }) => confirmed?.parent || []);
    const places = await this.local.findAll(others);
    const all = await Promise.all(
      pending.map(async (change) => {
        const theirs = found.get(change.id)?.confirmed;
        const parent = placeOf(change, theirs, new Map([...places, ...found]));
        return {
          id: change.id,
          mine: await this.item(change).then((mine) => mine && { ...mine, parent: parent || null }),
          theirs: theirs && (await this.item(theirs)),
          common: change.common && (await this.item(asOwn(change.common))),
          versions: versions(change, theirs),
          orphaned: parent === change.parent && isDeleted(found.get(parent)),
        };
      }),
    );
    // `settleTrash` is about to settle those.
    const aboutTrash = (item: Item | undefined) => item?.state === "open" && isTrash(item.content);
    return all.filter(
      ({ mine, theirs }) => ![mine, theirs].some(aboutTrash) || ![mine, theirs].every((one) => !one || aboutTrash(one)),
    );
  }

  /**
   * Settles a conflict with one version made of both, and keeps no copy. False,
   * and nothing changed, if either side is not what `conflict` showed any more.
   */
  async join(
    { id, versions: seen }: Conflict,
    content: unknown,
    parent?: string | null,
  ): Promise<boolean> {
    const joined = await this.locally(async () => {
      const { pending: mine, confirmed: theirs } = await this.local.find(id);
      if (!mine?.conflict || !theirs || versions(mine, theirs) !== seen) return undefined;
      const { collection, order } = mine;
      const above = parent === undefined ? mine.parent : (parent ?? "");
      const found = await this.local.findAll([above]);
      checkParent({ collection, parent: above }, found);
      if (isDeleted(found.get(above))) return undefined;
      const base = theirs.version;
      const blob = await this.seal(collection, id, above, base + 1, encode(content));
      const joined: Pending = { id, collection, parent: above, base, blob, sent: [], order, conflict: 0 };
      await this.local.edit({ pending: [joined] });
      return joined;
    });
    if (joined) await this.changed([joined]);
    return joined !== undefined;
  }

  /**
   * Settles a conflict by taking one side. To put both together, use `join`.
   *
   * The version not picked is kept as a new record in the same place, whose id
   * is returned, because a wrong choice could not be undone otherwise. If the
   * chat it was written in has been deleted, a message is kept without one. If
   * you pick "mine" and the other version does not open, there is no copy.
   * One from a newer InnKeeper is refused, because it opens after a reload.
   *
   * If "theirs" is refused because your own version does not open, `remove` the
   * record first, which discards yours. Do not offer that for `newer`.
   *
   * Without `keep`, the other version is gone, so ask before.
   *
   * Orphaned lore cannot stand alone. Pick "mine" with another lorebook as
   * `parent` to keep it. Picking "theirs" discards it for good.
   */
  async pick(
    id: string,
    side: "mine" | "theirs",
    parent?: string,
    keep = true,
  ): Promise<string | undefined> {
    const { rows, copy } = await this.locally(async () => {
      const { pending: mine, confirmed: theirs } = await this.local.find(id);
      if (!mine?.conflict) return { rows: [] };
      const { collection } = mine;
      const places = [mine.parent, theirs?.parent ?? "", parent ?? ""];
      const found = await this.local.findAll(places);
      const above = parent ?? placeOf(mine, theirs, found);
      if (parent !== undefined) checkParent({ collection, parent }, found);
      const home = isDeleted(found.get(above)) ? "" : above;
      const homeless = home === "" && collection === "lore";
      if (homeless && side === "mine") throw new TypeError("This lore needs another lorebook");

      const pending: Pending[] = [];
      if (side === "mine") pending.push(await this.rebase(mine, theirs?.version ?? 0, home));
      const other = side === "mine" ? theirs : mine;
      let copy: string | undefined;
      let order = (await this.local.meta("order")) ?? 0;
      const wanted = keep && !homeless;
      if (!keep && other && (await this.problemWith(other)) === "unsupported") {
        throw new VaultError("unsupported");
      }
      const content = wanted && other && other.blob !== null && (await this.contentFor(side, other));
      if (content) {
        copy = crypto.randomUUID();
        const blob = await this.seal(collection, copy, home, 1, content);
        order += 1;
        pending.push({ id: copy, collection, parent: home, base: 0, blob, sent: [], order, conflict: 0 });
      }
      await this.local.edit({ settled: [id], pending, order });
      return { rows: [mine, ...pending], copy };
    });
    await this.changed(rows);
    return copy;
  }

  /** What to keep of the version not picked. Theirs may be one that never opens,
   * and must not stand in the way of ours. A newer InnKeeper can open its own. */
  private async contentFor(
    side: "mine" | "theirs",
    other: Confirmed | Pending,
  ): Promise<Uint8Array | undefined> {
    try {
      return await this.unseal(other);
    } catch (error) {
      if (side === "mine" && cannotOpen(error) && error.code !== "unsupported") return undefined;
      throw error;
    }
  }

  /** See `OpenVault.idFor`. */
  idFor(what: string): Promise<string> {
    return this.vault.idFor(what);
  }

  // Pictures

  /**
   * Encrypts and uploads a picture for a saved record, and returns its id to
   * keep in that record. The picture is deleted together with the record. It
   * never changes: a new one gets a new id. Needs a connection.
   */
  async savePicture(record: string, bytes: Uint8Array, id = crypto.randomUUID() as string): Promise<string> {
    // The server takes a picture only for a record it has.
    if (!(await this.local.find(record)).confirmed) await this.sync();
    const blob = await this.vault.seal(picture(id), bytes);
    if (blob.length > MAX_PICTURE) throw new ApiError("too_large");
    await this.api.putPicture(id, record, blob);
    return id;
  }

  async loadPicture(id: string): Promise<Uint8Array<ArrayBuffer>> {
    return this.openPicture(id, await this.api.getPicture(id));
  }

  private async openPicture(
    id: string,
    blob: Uint8Array<ArrayBuffer>,
  ): Promise<Uint8Array<ArrayBuffer>> {
    try {
      return await this.vault.open(picture(id), blob);
    } catch (error) {
      if (!isOtherVault(error)) throw error;
      return this.old.picture(picture(id), blob);
    }
  }

  async removePicture(id: string): Promise<void> {
    await this.api.deletePicture(id);
  }

  /**
   * Deletes the pictures that a saved record no longer uses, also ones that were
   * left behind when something failed. `used` names all that must stay. When a
   * conflict is settled, the copy keeps using the pictures of the first record,
   * so name every picture of the whole chat and not only this message's. At most
   * 1000.
   *
   * Do not call it while a message of that chat does not open, because nobody can
   * say then which pictures it uses.
   *
   * One that was uploaded since the record was last saved stays until the next
   * call. Throws `conflict` if the record waits for someone to pick or has just
   * changed elsewhere. Calling it again is always fine. Needs a connection.
   */
  async keepPictures(record: string, used: string[]): Promise<void> {
    await this.sync();
    const { confirmed, pending } = await this.local.find(record);
    if (!confirmed) throw new ApiError("not_found");
    if (pending) throw new ApiError("conflict");
    await this.api.keepPictures({ record, version: confirmed.version, keep: used });
  }

  // A copy in a file

  /**
   * Every record of this account, as it is sealed, with those first that others
   * belong to. Leaves out and counts what does not open, unless this browser still
   * has the version before. The trash can and what lies in it stay out. Throws `NotReady` if somebody has to pick a side first.
   */
  async *forCopy(): AsyncGenerator<ForCopy> {
    await this.sync().catch((error) => {
      // What is only here goes into the copy all the same.
      if (!(error instanceof ApiError) || error.code !== "storage_full") throw error;
    });
    if ((await this.local.conflicts()).length > 0) throw new NotReady("conflicts");
    for (const below of [false, true]) {
      const pick = async (rows: readonly (Confirmed | Pending)[]) => {
        const hidden = await this.lies.now();
        const trash = new Set(this.lies.all().map(({ id }) => id));
        const isIn = (row: Confirmed | Pending) => !lies(row, hidden) && !trash.has(row.id);
        const some = rows.filter((row) => row.blob !== null && (row.parent !== "") === below && isIn(row));
        const all = await Promise.all(some.map((row) => this.sealedForCopy(row)));
        return {
          records: all.filter((one) => typeof one === "object"),
          locked: all.filter((one) => one === "locked").length,
          damaged: all.filter((one) => one === "damaged").length,
        };
      };
      for await (const some of this.local.all(RESEND_AT_ONCE)) {
        yield pick(some.flatMap(({ confirmed, pending }) => pending ?? confirmed ?? []));
      }
      yield pick((await this.local.queue()).filter(({ base }) => base === 0));
    }
  }

  private async sealedForCopy(
    row: Confirmed | Pending,
  ): Promise<SealedRecord | "locked" | "damaged"> {
    const { id, collection, parent } = row;
    const { version } = place(row);
    const as = (blob: string) => ({ id, collection, parent: parent || null, version, blob });
    const problem = await this.problemWith(row);
    // A newer InnKeeper can open its own.
    if (!problem || problem === "unsupported") {
      return as(("base" in row ? await this.freshSeal(row) : row.blob)!);
    }
    const content = "base" in row || !row.opened ? undefined : await this.contentOf(row.opened);
    if (content === undefined) return problem === "other_vault" ? "locked" : "damaged";
    return as(await this.seal(collection, id, parent, version, encode(content)));
  }

  /** Those of all that is not in the trash can, or with `lying` of everything. */
  async *pictures(lying = false): AsyncGenerator<PictureInfo[]> {
    for (let after: string | null = null; ; ) {
      const { pictures, next } = await this.api.pictures(after);
      const hidden = await this.lies.now();
      const found = hidden.size && !lying ? await this.local.findAll(pictures.map(({ record }) => record)) : undefined;
      // A picture names its record, and that names the story it is in.
      const isIn = ({ record }: PictureInfo) => {
        const { pending, confirmed } = found!.get(record)!;
        return !lies({ id: record, parent: (pending ?? confirmed)?.parent ?? null }, hidden);
      };
      yield found ? pictures.filter(isIn) : pictures;
      if (next === null) return;
      after = next;
    }
  }

  /** A picture as it is sealed. Undefined if it does not open, or is gone. */
  async sealedPicture(id: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
    try {
      const blob = await this.api.getPicture(id);
      await this.openPicture(id, blob);
      return blob;
    } catch (error) {
      if (cannotOpen(error) || (error instanceof ApiError && error.code === "not_found")) {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Saves records of a copy under the ids they had, also where they were deleted
   * since. What others belong to has to come first. Does not send them: call
   * `sync` afterwards.
   */
  async putBack(records: readonly ForPutBack[], choice: PutBackChoice): Promise<PutBack> {
    const done: PutBack = {
      saved: [], replaced: [], same: [], kept: [], locked: [], deleted: [], alone: [], unfit: [],
    };
    // Under one lock, so that nothing arrives between the look and the change.
    const rows = await this.locally(async () => {
      const found = await this.local.findAll(records.flatMap(({ id, parent }) => [id, parent ?? ""]));
      const drafts: ForPutBack[] = [];
      const hidden = await this.lies.now();
      const going = new Set(this.lies.all().flatMap(({ trash }) => trash.things.flatMap(({ id, sum }) => (sum === 0 ? [id] : []))));
      for (const record of records) {
        // Its deletion for good is on the way and would take it again.
        const place = going.has(record.id) ? "deleted" : await this.placeInCopy(record, found, choice, hidden);
        const where = typeof place === "string" ? place : place.where;
        done[where].push(record.id);
        if (typeof place === "object") drafts.push({ ...record, content: place.content });
      }
      if (choice.dry || drafts.length === 0) return [];
      // What comes back from a copy does not lie in the trash can any more.
      const all = [...(await this.takenOut(drafts.map(({ id }) => id), new Set())), ...drafts];
      return this.write(all, all.map((draft) => draft.id!));
    });
    if (rows.length > 0) await this.changed(rows);
    return done;
  }

  private async placeInCopy(
    record: ForPutBack,
    found: Map<string, Found>,
    { over, deleted, revived, fit, dry }: PutBackChoice,
    hidden: ReadonlySet<string>,
  ): Promise<Exclude<keyof PutBack, Saved> | { where: Saved; content: unknown }> {
    const { id, collection, parent, content } = record;
    const comes = parent !== null && revived.has(parent);
    // To the person it was deleted, so nothing comes to stand below it unseen.
    const above = parent === null || hidden.has(parent) ? undefined : found.get(parent);
    if (!(dry && comes) && !fits(collection, parent, above)) return "alone";
    const { confirmed, pending } = found.get(id)!;
    const row = pending ?? confirmed;
    const isGone = row?.blob === null || hidden.has(id);
    if (row && (row.collection !== collection || pending?.conflict)) return "kept";
    // Stories allow a service by its id, and nobody knows any more which address a
    // deleted one had. Set up anew, it gets another id.
    if (isGone && collection === "provider") return "deleted";
    if (isGone && parent !== null && !comes && !deleted) return "deleted";
    if (!(await this.canSave(record))) return "unfit";
    if (!row || isGone) {
      const fitted = fit(record);
      return typeof fitted === "string" ? fitted : { where: "saved", ...fitted };
    }
    const problem = await this.problemWith(row);
    if (problem === "other_vault") return "locked";
    if (problem === "unsupported") return "kept";
    const now = await this.contentOf(row);
    if (now !== undefined && JSON.stringify(now) === JSON.stringify(content)) return "same";
    const fitted = fit(record, { content: now });
    if (typeof fitted === "string") return fitted;
    return now === undefined || over ? { where: "replaced", ...fitted } : "kept";
  }

  /** Anyone can have written a file. One bad record must not stop the others. */
  private async canSave({ id, collection, parent, content }: ForPutBack): Promise<boolean> {
    try {
      const bytes = encode(content);
      // Sealed once more only where it could be too large.
      if (bytes.length > MAX_RECORD / 2) await this.seal(collection, id, parent ?? "", 1, bytes);
      return true;
    } catch (error) {
      // Nested too deeply.
      if (error instanceof RangeError) return false;
      if (error instanceof ApiError && error.code === "too_large") return false;
      throw error;
    }
  }

  /** The same for a picture that is not here. Its record has to be on the server. */
  async putBackPicture(id: string, record: string, bytes: Uint8Array): Promise<void> {
    await this.api.putPicture(id, record, await this.vault.seal(picture(id), bytes));
  }

  // Sync

  /**
   * Calls back after a change made here, in another tab or on another device,
   * and with an empty list when `problem` may have changed.
   */
  subscribe(listener: (changes: Change[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Keeps this browser in step until `close`. */
  start(): void {
    const sync = () => {
      if (document.visibilityState === "visible") ignore(this.syncNow());
    };
    const { signal } = this.stop;
    document.addEventListener("visibilitychange", sync, { signal });
    addEventListener("online", sync, { signal });
    this.timer = setInterval(sync, SYNC_EVERY_MS);
    sync();
  }

  /**
   * Changes that exist only in this browser, unsettled conflicts included.
   * `forget` erases them, so warn the person before signing out if this is not 0.
   */
  unsent(): Promise<number> {
    return this.local.pendingCount();
  }

  /** Sends and fetches everything outstanding. Throws `ApiError` on failure. */
  sync(): Promise<void> {
    this.asked = true;
    return this.syncNow();
  }

  private syncNow(): Promise<void> {
    // A call during a sync may follow a change that the running one missed.
    if (this.running) this.again = true;
    this.running ??= (async () => {
      try {
        do {
          this.again = false;
          const api = this.asked ? this.api : this.quietApi;
          this.asked = false;
          try {
            await withLock(`${this.name}-sync`, () => this.exchange(api));
            if (await this.goOn()) this.again = true;
          } catch (error) {
            // The marks may have arrived all the same, and what they are for makes room.
            const isFull = error instanceof ApiError && error.code === "storage_full";
            if (isFull && (await this.goOn(true))) this.again = true;
            // Asked again meanwhile, as when the connection came back while an
            // earlier try was still failing.
            if (!this.again || this.stop.signal.aborted) throw error;
          }
        } while (this.again);
        if (!this.stop.signal.aborted) this.problem = null;
        ignore(this.moveOld());
      } catch (error) {
        if (this.stop.signal.aborted) throw new ApiError("closed");
        this.problem = error instanceof ApiError ? error.code : "internal";
        throw error;
      } finally {
        this.running = undefined;
        this.tell([]);
      }
    })();
    return this.running;
  }

  /**
   * For the problem `restored`. Sync stays paused until this is called, and all
   * local records are kept. What the server no longer has is sent again. Where
   * it has a different version, that becomes a conflict, because nothing tells
   * which one is newer.
   */
  async resend(): Promise<void> {
    await withLock(`${this.name}-sync`, async () => {
      if (!(await this.local.meta("restored"))) return;
      const internal = await this.learnAgain();
      const seen = new Set<string>();
      let cursor = 0;
      for await (const { records } of this.pages(this.api, 0, false)) {
        for (const record of records) seen.add(record.id);
        await this.compare(records, internal);
        cursor = records.at(-1)?.seq ?? cursor;
      }
      const missing = (await this.local.confirmedIds()).filter((id) => !seen.has(id));
      for (let at = 0; at < missing.length; at += RESEND_AT_ONCE) {
        await this.createAgain(missing.slice(at, at + RESEND_AT_ONCE));
      }
      await this.local.edit({ cursor, restored: false });
    });
    await this.sync();
  }

  close(): void {
    if (this.stop.signal.aborted) return;
    this.stop.abort();
    this.stopLockListener();
    clearInterval(this.timer);
    this.problem = "closed";
    this.tell([]);
    this.listeners.clear();
    this.tabs.close();
    this.local.close();
  }

  /** Signs this browser out for good: closes, and deletes the local copy. */
  async forget(): Promise<void> {
    this.close();
    await done(this.factory.deleteDatabase(this.name));
  }

  /** The same without opening it, for whoever may not go in. */
  static async forgetFor(user: string): Promise<void> {
    await done(indexedDB.deleteDatabase(storeName(user)));
  }

  // Changing the vault key

  /**
   * Writes down, for the vault `next` alone, how to read what is here now: the
   * old key, and a list of every record. Returns the number of the last change
   * on the server. If the vault then does not change, call `unprepare`.
   *
   * `services` is what `servicesNow` said when the person looked at them. If
   * somebody has added or changed one since, it stops.
   *
   * Throws `NotReady` if something has to be settled first, and `storage_full`
   * if there is no room for the lists. Nothing has changed then.
   */
  prepare(next: OpenVault, key: string, services: string): Promise<number> {
    return withLock(`${this.name}-sync`, async () => {
      await this.tryKey(key);
      // From a try whose `unprepare` failed too.
      this.leftover = (await this.local.meta("prepared")) ?? undefined;
      await this.settleAll();
      if (await this.keepLastGood()) await this.settleAll();
      // After the last look at the server: what comes with it is new to the
      // person too. A service that was just saved again counts as changed.
      if ((await this.servicesNow()) !== services) throw new NotReady("services");
      const known: OldKey[] = [{ about: "old key", vault: this.vault.id, key }];
      const lists = new Listing();
      for await (const some of this.local.all(RESEND_AT_ONCE)) {
        for (const { confirmed: row } of some) {
          if (!row?.blob) continue;
          const content = await this.contentOf(row);
          // It did not open before, and does not have to afterwards.
          if (content === undefined) continue;
          // Whoever had the key can have written one about the vault in use too.
          if (isAboutOldKeys(content) && content.about === "old key") {
            const { vault, key } = content;
            const have = known.some((one) => one.vault === vault && one.key === key);
            if (vault !== this.vault.id && !have) known.push({ about: "old key", vault, key });
          }
          await lists.add(this.vault.id, row.id, row.blob);
        }
      }
      return this.writeFor(next, [...known, ...lists.all()]);
    });
  }

  // Opening what a fresh start locked away

  /**
   * The vaults from before a fresh start whose records no key here opens. What
   * one of our keys does open and is still locked was put there by somebody else,
   * or left out on purpose. Having a key that only says it is for that vault is
   * not enough, because somebody else could have written that down.
   * `collection` looks only there, at what has no parent.
   */
  async lockedAway(collection?: Collection): Promise<Set<string>> {
    const vaults = new Set<string>();
    const look = async (row: Confirmed | Pending | undefined) => {
      const vault = await sealedFor(row?.blob);
      if (!row?.blob || !vault || vault === this.vault.id || vaults.has(vault)) return;
      if ((await contentIn(this.old, row, true)) === undefined) vaults.add(vault);
    };
    if (collection) {
      for (const row of await this.local.in(collection, "")) await look(row);
      return vaults;
    }
    for await (const some of this.local.all(RESEND_AT_ONCE)) {
      for (const { confirmed } of some) await look(confirmed);
    }
    return vaults;
  }

  /** What the key of an earlier vault opens, to be looked at before `bringBack`. */
  lookBefore(vault: string, key: string): Promise<FoundBefore> {
    return withLock(`${this.name}-sync`, async () => {
      await this.exchange(this.api);
      const { counts, services } = await this.openBefore(vault, key);
      return { counts, services };
    });
  }

  /**
   * Lets the vault in use read what the key of an earlier one opens, and seals it
   * again in the background, as after "change my vault key". `services` are the
   * AI services to take along. The others stay locked. Throws `NotReady` if one of
   * them is not what the person saw any more: `lookBefore` and ask again.
   */
  async bringBack(vault: string, key: string, services: readonly SeenService[]): Promise<void> {
    await withLock(`${this.name}-sync`, async () => {
      // From a try that stopped halfway.
      this.leftover = (await this.local.meta("prepared")) ?? undefined;
      await this.exchange(this.api);
      const { known, lists } = await this.openBefore(vault, key, services);
      const contents = [...known, ...lists.all()];
      const ids: string[] = contents.map(() => crypto.randomUUID());
      // For no vault, so that the next start deletes them unless all arrived.
      this.leftover = { vault: "", ids };
      await this.local.edit({ prepared: this.leftover });
      try {
        await this.writeAll(this.vault, ids, contents);
        await this.pull(this.api);
        await this.local.edit({ prepared: null });
        this.leftover = undefined;
      } catch (error) {
        // `exchange` deletes what did arrive.
        await this.exchange(this.api).catch(() => {});
        throw error;
      }
    });
    await this.learnHere();
    await this.announceAll();
    ignore(this.moveOld());
  }

  /** Without `services`, all of them count. */
  private async openBefore(vault: string, key: string, services?: readonly SeenService[]) {
    const before = new OldVaults(this.vault);
    const known: OldKey[] = [];
    const learn = async (id: string, content: OldKey | OldRecords) => {
      const isNew = await before.learn(id, content);
      if (isNew && content.about === "old key") {
        known.push({ about: "old key", vault: content.vault, key: content.key });
      }
    };
    await learn("", { about: "old key", vault, key });
    // Its own older vaults first: it may have changed its key, and not have
    // sealed everything again before the fresh start.
    for (const row of await this.local.in("settings", "")) {
      if ("base" in row || (await sealedFor(row.blob)) !== vault) continue;
      const content = await contentIn(before, row, true);
      const more = isAboutOldKeys(content) && !(content.about === "old key" && content.vault === vault);
      if (more) await learn(row.id, content);
    }
    const lists = new Listing();
    const found: FoundBefore = { counts: {}, services: [] };
    for await (const some of this.local.all(RESEND_AT_ONCE)) {
      for (const { confirmed: row } of some) {
        const from = await sealedFor(row?.blob);
        if (!row?.blob || !from || !before.knows(from)) continue;
        const content = await contentIn(before, row, from === vault);
        if (content === undefined) continue;
        // The usual model and the names of devices would stand beside today's. Without
        // its record, what lies in the trash can would be in the lists again.
        const isAboutTrash = isTrash(content);
        if (row.collection === "settings" && !claimsOldKeys(content) && !isAboutTrash) continue;
        if (row.collection === "provider") {
          const { id } = row;
          const seal = await hashOf(row.blob);
          if (services && !services.some((one) => one.id === id && one.seal === seal)) continue;
          found.services.push({ id, seal, content });
        }
        if (!isAboutTrash) found.counts[row.collection] = (found.counts[row.collection] ?? 0) + 1;
        await lists.add(from, row.id, row.blob);
      }
    }
    if (this.vault.locked) throw new VaultError("locked");
    if (services && services.length !== found.services.length) throw new NotReady("services");
    return { ...found, known, lists };
  }

  /** Deletes what `prepare` wrote. The next start does it if this fails. Throws
   * `conflict` if the vault did change after all. */
  async unprepare(): Promise<void> {
    this.leftover = (await this.local.meta("prepared")) ?? undefined;
    await this.sync();
  }

  /** Stands for all AI services as they are now, however little one changes. */
  async servicesNow(): Promise<string> {
    const rows = await this.local.in("provider", "");
    return JSON.stringify(rows.map(({ id, blob }) => [id, blob]).sort());
  }

  /** With another key, nothing from before would open after the change. */
  private async tryKey(key: string): Promise<void> {
    const place: Place = { collection: "settings", id: crypto.randomUUID(), parent: null, version: 1 };
    const sealed = await this.vault.seal(place, encode("the right key"));
    await (await openOldVault(this.vault.id, key, this.vault)).open(place, sealed);
  }

  /** Everything is on the server, and nobody has to pick. */
  private async settleAll(): Promise<void> {
    await this.exchange(this.api);
    if ((await this.local.conflicts()).length > 0) throw new NotReady("conflicts");
    if ((await this.unsent()) > 0 || this.old.next(1).length > 0) {
      ignore(this.moveOld());
      throw new NotReady("busy");
    }
  }

  /** Saves again what this browser still has of records that no longer open.
   * Afterwards nothing could tell that this version is a real one. */
  private async keepLastGood(): Promise<boolean> {
    const drafts: Draft[] = [];
    for await (const some of this.local.all(RESEND_AT_ONCE)) {
      for (const { confirmed: row } of some) {
        if (!row?.blob) continue;
        const problem = await this.problemWith(row);
        if (problem === "unsupported") throw new NotReady("newer");
        const content = problem && row.opened && (await this.contentOf(row.opened));
        if (content === undefined) continue;
        drafts.push({ id: row.id, collection: row.collection, content });
      }
    }
    if (drafts.length > 0) await this.saveAll(drafts);
    return drafts.length > 0;
  }

  private async writeFor(next: OpenVault, contents: (OldKey | OldRecords)[]): Promise<number> {
    const since = (await this.local.meta("cursor")) ?? 0;
    const ids: string[] = contents.map(() => crypto.randomUUID());
    const fence = crypto.randomUUID();
    await this.local.edit({ prepared: { vault: next.id, ids, fence } });
    // An empty list, which the new vault deletes like any other that is done.
    const empty: OldRecords = { about: "old key records", vault: this.vault.id, records: [] };
    await this.writeAll(next, [...ids, fence], [...contents, empty]);
    let last = since;
    for await (const { records } of this.pages(this.api, since, true)) {
      last = records.at(-1)?.seq ?? last;
      const others = records.some(({ id }) => id !== fence && !ids.includes(id));
      await this.receive(records, last);
      // What another device just wrote is on no list.
      if (others) throw new NotReady("busy");
    }
    return last;
  }

  private async writeAll(
    vault: OpenVault,
    ids: readonly string[],
    contents: readonly (OldKey | OldRecords)[],
  ): Promise<void> {
    for (const [n, content] of contents.entries()) {
      const id = ids[n]!;
      const blob = await this.seal("settings", id, "", 1, encode(content), vault);
      const write = { id, collection: "settings" as const, parent: null, base_version: 0, blob };
      await this.api.write([write]);
    }
  }

  /**
   * The request that changes the vault can arrive after the page has given up on
   * it. What tells how to read the old records must not be gone then. The server
   * refuses a change if anything was written since, so after this deletion it has
   * either come or never will. False if the server does not let us delete it.
   */
  private async stopLateChange(fence: string): Promise<boolean> {
    const gone = { id: fence, collection: "settings" as const, parent: null, base_version: 1, blob: null };
    try {
      await this.api.write([gone]);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === "vault_unproven") return false;
      // An earlier try has deleted it, or stopped before it was there.
      if (error.code !== "conflict") throw error;
    }
    if ((await this.api.vaultInUse()) !== this.vault.id) throw new ApiError("conflict");
    return true;
  }

  /** After a change of the vault key that did not happen. */
  private async tidy(): Promise<void> {
    if (!this.leftover) return;
    const { vault, ids, fence } = this.leftover;
    if (fence && vault !== this.vault.id && !(await this.stopLateChange(fence))) {
      // Only a session that has shown the key of that vault may delete these, or
      // any after 30 days. They do no harm until then.
      this.leftover = undefined;
      return;
    }
    await this.locally(async () => {
      const found = vault === this.vault.id ? [] : (await this.local.findAll(ids)).values();
      let order = (await this.local.meta("order")) ?? 0;
      const pending = [...found].flatMap(({ confirmed: row }) =>
        row?.blob ? [onlyMoved(row, null, ++order)] : [],
      );
      await this.local.edit({ pending, order, prepared: null });
    });
    this.leftover = undefined;
  }

  /** Learns about older keys from what is in this browser. Says if any was new. */
  private async learnHere(): Promise<boolean> {
    let learned = false;
    // From a try that stopped halfway, and about to be deleted.
    const { vault, ids: undone = [] } = this.leftover ?? {};
    for (const row of await this.local.in("settings", "")) {
      if (vault !== this.vault.id && undone.includes(row.id)) continue;
      const content = "base" in row ? undefined : await this.aboutOldKeys(row);
      if (content && (await this.old.learn(row.id, content))) learned = true;
    }
    // What lies in the trash can may be written with a key that is only known now.
    if (learned) this.lies.forget();
    return learned;
  }

  /** Learns about older keys before anything else is fetched, because without
   * them everything from before the change looks locked. */
  private learn(api: RecordApi): Promise<void> {
    this.learning ??= (async () => {
      if ((await this.local.meta("learned")) !== this.vault.id) {
        for await (const records of this.settings(api)) await this.receive(records);
        await this.local.edit({ learned: this.vault.id });
      }
      if (await this.learnHere()) await this.announceAll();
    })().catch((error) => {
      this.learning = undefined;
      throw error;
    });
    return this.learning;
  }

  /** For screens that show something as locked which now opens. */
  private async announceAll(): Promise<void> {
    for await (const some of this.local.all(RESEND_AT_ONCE)) {
      await this.announce(some.flatMap(({ confirmed }) => confirmed ?? []));
    }
  }

  /** After a restored backup, which may be from the middle of sealing records
   * again. Returns the ids of what it took in, which nobody has to compare. */
  private async learnAgain(): Promise<Set<string>> {
    const ids = new Set<string>();
    for await (const records of this.settings(this.api)) {
      for (const record of records) {
        const row = local(record);
        const content = await this.aboutOldKeys(row);
        if (!content) continue;
        ids.add(row.id);
        await this.locally(() => this.local.edit({ confirmed: [row], settled: [row.id] }));
        await this.old.learn(row.id, content);
      }
    }
    return ids;
  }

  private async *settings(api: RecordApi): AsyncGenerator<WireRecord[]> {
    for (let before: number | undefined; ; ) {
      const page = checked(await api.list("settings", null, before));
      yield page.records;
      if (page.next === null) return;
      before = page.next;
    }
  }

  /** Opens with the vault in use alone. What an older key opens could have been
   * put there to have this browser trust a key of someone else. */
  private async aboutOldKeys(row: Confirmed): Promise<OldKey | OldRecords | undefined> {
    if (row.collection !== "settings" || !row.blob) return undefined;
    try {
      const content = decode(await this.vault.open(place(row), fromBase64(row.blob)));
      return isAboutOldKeys(content) ? content : undefined;
    } catch {
      if (this.vault.locked) throw new VaultError("locked");
      return undefined;
    }
  }

  /** Undefined if it does not open. */
  private async contentOf(row: Confirmed | Pending): Promise<unknown> {
    try {
      return decode(await this.unseal(row));
    } catch (error) {
      if (cannotOpen(error)) return undefined;
      throw error;
    }
  }

  /** Seals records from before with the vault's own key, in the background. */
  private moveOld(): Promise<void> {
    this.moving ??= (async () => {
      try {
        do {
          let ids: string[];
          while ((ids = this.old.next(BATCH_WRITES)).length > 0) {
            await withLock(`${this.name}-sync`, () => this.moveSome(ids));
          }
        } while (await this.dropLists());
      } finally {
        this.moving = undefined;
      }
    })();
    return this.moving;
  }

  private async moveSome(ids: string[]): Promise<void> {
    await this.locally(async () => {
      let order = (await this.local.meta("order")) ?? 0;
      const pending: Pending[] = [];
      for (const { confirmed: row, pending: change } of (await this.local.findAll(ids)).values()) {
        if (change) {
          // `takeBatch` does it for the others, but does not see these.
          const blob = await this.freshSeal(change);
          if (blob !== change.blob) pending.push({ ...change, blob, copied: undefined });
        } else if (row && (await this.old.sealed(row.blob))) {
          if (await this.problemWith(row)) continue;
          const { collection, id, parent, version } = row;
          // Their keys were taken along, and nothing else may come from them.
          const blob = claimsOldKeys(await this.contentOf(row))
            ? null
            : await this.seal(collection, id, parent, version + 1, await this.unseal(row));
          pending.push(onlyMoved(row, blob, ++order));
        }
      }
      await this.local.edit({ pending, order });
    });
    await this.exchange(this.quietApi);
    for (const [id, { confirmed: row, pending: change }] of await this.local.findAll(ids)) {
      const opens = row && (row.blob === null || !(await this.problemWith(row)));
      this.old.looked(id, !change && opens === true && !(await this.old.sealed(row.blob)));
    }
  }

  /**
   * A list whose records are all settled goes, and with it the last way in for
   * anything that an older key sealed. So it looks once more: this tab may have
   * missed that a restored backup brought old seals back. True if it did.
   */
  private async dropLists(): Promise<boolean> {
    const done = this.old.done();
    if (done.length === 0) return false;
    return withLock(`${this.name}-sync`, async () => {
      for (const list of done) {
        const ids = this.old.listed(list);
        for (let at = 0; at < ids.length; at += RESEND_AT_ONCE) {
          const back: string[] = [];
          const found = await this.local.findAll(ids.slice(at, at + RESEND_AT_ONCE));
          for (const [id, { confirmed: row, pending: change }] of found) {
            const old = (await this.old.sealed(row?.blob)) || (await this.old.sealed(change?.blob));
            if (old) back.push(id);
          }
          this.old.lookAgain(back);
        }
      }
      if (this.old.next(1).length > 0) return true;
      await this.locally(async () => {
        const found = await this.local.findAll(done);
        let order = (await this.local.meta("order")) ?? 0;
        const pending = [...found.values()].flatMap(({ confirmed: row }) =>
          row?.blob ? [onlyMoved(row, null, ++order)] : [],
        );
        await this.local.edit({ pending, order });
      });
      await this.exchange(this.quietApi);
      return false;
    });
  }

  /** What a change made before the vault key did is sent as. */
  private async freshSeal(change: Pending): Promise<string | null> {
    if (!(await this.old.sealed(change.blob))) return change.blob;
    try {
      const content = await this.unseal(change);
      return await this.seal(change.collection, change.id, change.parent, change.base + 1, content);
    } catch (error) {
      if (cannotOpen(error)) return change.blob;
      throw error;
    }
  }

  /** Always fetches before sending, which settles writes whose answer got lost. */
  private async exchange(api: RecordApi): Promise<void> {
    api.forgetShown();
    if (await this.local.meta("restored")) throw new ApiError("restored");
    await this.learn(api);
    await this.pull(api);
    if (this.newSettings) {
      this.newSettings = false;
      // Another device may have opened what a fresh start had locked away.
      if (await this.learnHere()) {
        await this.announceAll();
        ignore(this.moveOld());
      }
    }
    await this.tidy();
    let sent = false;
    let most = BATCH_WRITES;
    let room: "unknown" | "only deletions" | "freed" = "unknown";
    for (;;) {
      const batch = await this.takeBatch(most, room === "only deletions");
      if (batch.length === 0) {
        if (room !== "only deletions") {
          // Moves on past our own writes. Until then, a server restored from a
          // backup made before them would look normal.
          if (sent) await this.pull(api);
          return;
        }
        room = "freed";
        continue;
      }
      try {
        await api.write(
          batch.map(({ id, collection, parent, base, blob }) => ({
            id,
            collection,
            parent: parent || null,
            base_version: base,
            blob,
          })),
        );
      } catch (error) {
        const code = error instanceof ApiError ? error.code : undefined;
        if (code === "storage_full" && room === "unknown") {
          // Deletions still work, and may make room for the rest.
          room = "only deletions";
        } else if (code === "storage_full" && batch.length > 1) {
          most = 1;
        } else if (code === "conflict") {
          // The server does not say which one it was. Fetching usually shows
          // it. If not, going one by one does.
          await this.pull(api);
          if (batch.length === 1) await this.flag(batch[0]!);
          most = 1;
        } else if (code === "vault_unproven") {
          if (batch.length === 1) await this.giveUp(batch[0]!, api);
          most = 1;
        } else {
          throw error;
        }
        continue;
      }
      await this.receive(
        batch.map(({ id, collection, parent, base, blob }) => ({
          id,
          collection,
          parent: parent || null,
          version: base + 1,
          blob,
        })),
      );
      sent = true;
      most = Math.min(most * 2, BATCH_WRITES);
    }
  }

  private async pull(api: RecordApi): Promise<void> {
    const since = (await this.local.meta("cursor")) ?? 0;
    let isFirst = true;
    for await (const { records, next } of this.pages(api, since, true)) {
      // Something can come long before the record that says it lies in the trash can, and
      // a page would show it until then, or until the next try if this one breaks off.
      if (isFirst && next !== null) for await (const settings of this.settings(api)) await this.receive(settings);
      isFirst = false;
      await this.receive(records, records.at(-1)?.seq);
    }
    await this.settleTrash();
  }

  /** Reads all changes after `since`. With `check`, stops if the server went back. */
  private async *pages(
    api: RecordApi,
    since: number,
    check: boolean,
  ): AsyncGenerator<RecordPage> {
    for (let next: number | null = since; next !== null; ) {
      let page = checked(await api.changes(next));
      if (check) {
        // Another tab may have fetched something newer in the meantime, so an
        // older version only counts if the server still gives it.
        if (await this.isBehind(page)) page = checked(await api.changes(next));
        if (page.latest < next || (await this.isBehind(page))) {
          await this.local.edit({ restored: true });
          throw new ApiError("restored");
        }
      }
      yield page;
      next = page.next;
    }
  }

  /** Whether the server gives an older or different form of what it confirmed. */
  private async isBehind({ records }: RecordPage): Promise<boolean> {
    const found = await this.local.findAll(records.map((record) => record.id));
    return records.some(({ id, version, blob }) => {
      const known = found.get(id)?.confirmed;
      if (!known || version === NO_VERSION) return false;
      return known.version > version || (known.version === version && known.blob !== blob);
    });
  }

  /** The next changes to send, noted as sent before they are. */
  private takeBatch(most: number, onlyDeletions: boolean): Promise<Pending[]> {
    return this.locally(async () => {
      const queue = onlyDeletions
        ? (await this.local.queue()).filter((change) => change.blob === null).slice(0, most)
        : await this.local.queue(most);
      const batch: Pending[] = [];
      let size = 0;
      for (const change of queue) {
        size += change.blob?.length ?? 0;
        if (batch.length > 0 && size > BATCH_CHARS) break;
        const { sent } = change;
        const blob = await this.freshSeal(change);
        batch.push({ ...change, blob, sent: sent.includes(blob) ? sent : [...sent, blob] });
      }
      // Created and deleted here, and the fetch showed that it never arrived.
      const never = batch.filter((change) => change.base === 0 && change.blob === null);
      const real = batch.filter((change) => !never.includes(change));
      await this.local.edit({ pending: real, settled: never.map((change) => change.id) });
      return { real, again: real.length === 0 && never.length > 0 };
    }).then(({ real, again }) => (again ? this.takeBatch(most, onlyDeletions) : real));
  }

  /** Takes in what the server holds and settles our own changes against it. */
  private async receive(records: Omit<WireRecord, "seq">[], cursor?: number): Promise<void> {
    if (records.some(({ collection }) => collection === "settings")) this.newSettings = true;
    const news = await this.locally(async () => {
      const found = await this.local.findAll(records.map((record) => record.id));
      const confirmed: Confirmed[] = [];
      const pending = new Map<string, Pending>();
      const settled: string[] = [];
      const quiet = new Set<string>();
      for (const record of records) {
        const { confirmed: known, pending: change } = found.get(record.id)!;
        // Versions only rise. Anything else is old news.
        if (known && known.version >= record.version) continue;
        const ours = change !== undefined && change.sent.includes(record.blob);
        const theirs = local(record);
        confirmed.push(ours ? theirs : await this.keepOpened(known, theirs));
        if (ours && change.moved && record.blob === change.blob) quiet.add(record.id);
        // The same from another device.
        if (!change && known && (await this.old.sealed(known.blob))) {
          if (await this.same(known, theirs)) quiet.add(record.id);
        }
        if (record.blob === null) {
          this.old.forgetList(record.id);
          // What was written below a deleted record needs a decision.
          for (const orphan of await this.local.pendingBelow(record.id)) {
            if (settled.includes(orphan.id)) continue;
            if (orphan.moved) settled.push(orphan.id);
            else if (orphan.blob !== null) {
              // Its own record may have come just before.
              pending.set(orphan.id, { ...(pending.get(orphan.id) ?? orphan), conflict: 1 });
            }
          }
        }
        if (!change || record.version <= change.base) continue;
        if (change.moved || record.blob === change.blob || (await this.same(change, theirs))) {
          settled.push(change.id);
          pending.delete(change.id);
          continue;
        }
        const onOurs = ours && record.version === change.base + 1;
        const next =
          (onOurs || (await this.isOnlyMoved(theirs, known, change))) &&
          (await this.tryRebase(change, record.version));
        // The first one stays while more arrive from the other side.
        const last = known?.version === change.base ? lastOpened(known) : undefined;
        const common = change.common ?? last;
        pending.set(change.id, next || { ...change, conflict: 1, ...(common && { common }) });
      }
      await this.local.edit({ confirmed, pending: [...pending.values()], settled, cursor });
      return [...confirmed.filter(({ id }) => !quiet.has(id)), ...pending.values()];
    });
    if (news.length > 0) await this.announce(news);
  }

  /** Whether the server's version says the same as one that our change builds on,
   * as when another device sealed it with a new key. */
  private async isOnlyMoved(
    theirs: Confirmed,
    known: Confirmed | undefined,
    change: Pending,
  ): Promise<boolean> {
    const before = change.sent.map((blob) => ({ ...change, blob }));
    // Read as our own, because the list for an older key may be gone by now. It
    // is only compared, and never shown.
    if (known) before.push(asOwn(known));
    for (const row of before) {
      if (await this.same(row, theirs)) return true;
    }
    return false;
  }

  /** Holds on to the version that opens when a new one does not. The server
   * could otherwise erase this copy by sending rubbish. */
  private async keepOpened(known: Confirmed | undefined, news: Confirmed): Promise<Confirmed> {
    if (!known || known.blob === null || news.blob === null) return news;
    const problem = await this.problemWith(news);
    if (!problem) return news;
    const opened = lastOpened(known);
    if (await this.problemWith(opened)) return news;
    if (problem !== "damaged") return { ...news, opened };
    // Rubbish does not get to move a message out of its chat either.
    const { collection, parent } = opened;
    return { ...news, collection, parent, opened };
  }

  private async problemWith(row: Confirmed | Pending): Promise<keyof typeof STATES | undefined> {
    try {
      await this.unseal(row);
      return undefined;
    } catch (error) {
      if (cannotOpen(error)) return error.code;
      throw error;
    }
  }

  /**
   * The server refuses a change because no key here opens what it would replace or
   * delete. Somebody who only got into the account can have put that there, or it
   * is from before a fresh start. The other changes must not wait for it.
   */
  private async giveUp(change: Pending, api: RecordApi): Promise<void> {
    if (!api.hasShown(this.vault) && !(await this.hasForeign(change))) {
      // Then it is about the vault in use, and unlocking again helps.
      throw new ApiError("vault_unproven");
    }
    const row = await this.locally(async () => {
      const { pending, confirmed } = await this.local.find(change.id);
      if (!pending) return undefined;
      if (pending.moved) {
        await this.local.edit({ settled: [pending.id] });
      } else if (pending.blob === null) {
        const known = (await this.local.meta("undeletable")) ?? [];
        const undeletable = [...new Set([...known, pending.id])];
        await this.local.edit({ settled: [pending.id], undeletable });
      } else {
        // What they wrote stays, and they decide.
        await this.local.edit({ pending: [{ ...pending, conflict: 1 }] });
      }
      return confirmed ?? pending;
    });
    if (row) await this.announce([row]);
  }

  /** Whether the change touches something that another vault locks: the record
   * itself, or for a deletion also what is below it. */
  private async hasForeign({ id, blob, collection }: Pending): Promise<boolean> {
    const rows = [(await this.local.find(id)).confirmed];
    for (const [kind, parents] of Object.entries(PARENTS)) {
      if (blob !== null || !parents.includes(collection)) continue;
      rows.push(...(await this.local.confirmedIn(kind as Collection, id)));
    }
    const vaults = await Promise.all(rows.map((row) => sealedFor(row?.blob)));
    return vaults.some((vault) => vault !== undefined && vault !== this.vault.id);
  }

  /** Records that the server would not delete, because something in them is locked
   * with a key that is not here. They are back in their place. */
  async undeletable(): Promise<string[]> {
    return (await this.local.meta("undeletable")) ?? [];
  }

  /** Once the person has read it. */
  async forgetUndeletable(): Promise<void> {
    await this.local.edit({ undeletable: [] });
    await this.announce([]);
  }

  /** Marks a refused change as a conflict, unless fetching already settled it. */
  private flag(refused: Pending): Promise<void> {
    return this.locally(async () => {
      const { pending } = await this.local.find(refused.id);
      if (pending?.base !== refused.base) return;
      if (pending.moved) {
        await this.local.edit({ settled: [pending.id] });
      } else {
        await this.local.edit({ pending: [{ ...pending, conflict: 1 }] });
      }
    });
  }

  /** After a restored backup: adopts the server's version, and keeps ours as a
   * conflict where they differ. */
  private async compare(records: WireRecord[], internal: Set<string>): Promise<void> {
    const news = await this.locally(async () => {
      const found = await this.local.findAll(records.map((record) => record.id));
      let order = (await this.local.meta("order")) ?? 0;
      const confirmed: Confirmed[] = [];
      const pending: Pending[] = [];
      const settled: string[] = [];
      for (const record of records) {
        // `learnAgain` took it in.
        if (internal.has(record.id)) continue;
        const { confirmed: known, pending: ours } = found.get(record.id)!;
        const change = ours?.moved ? undefined : ours;
        if (ours?.moved) settled.push(ours.id);
        const theirs = local(record);
        if (known && theirs.version === NO_VERSION) continue;
        if (known && (await this.same(lastOpened(known), theirs))) {
          if (known.version === theirs.version && known.blob === theirs.blob) continue;
        } else if (known && !change) {
          pending.push({ ...asPending(lastOpened(known), ++order), conflict: 1 });
        }
        // The server may be older than the version that both had.
        if (change) pending.push({ ...change, conflict: 1, common: undefined });
        confirmed.push(theirs);
      }
      await this.local.edit({ settled, confirmed, pending, order });
      return [...confirmed, ...pending];
    });
    if (news.length > 0) await this.announce(news);
  }

  /** After a restored backup: queues records that the server does not have. */
  private createAgain(ids: string[]): Promise<void> {
    return this.locally(async () => {
      const found = await this.local.findAll(ids);
      let order = (await this.local.meta("order")) ?? 0;
      const pending: Pending[] = [];
      const settled: string[] = [];
      const missing: string[] = [];
      for (const [id, { confirmed: known, pending: change }] of found) {
        if (!known) continue;
        const newest = change ?? known;
        if (newest.blob === null) {
          missing.push(id);
          settled.push(id);
          continue;
        }
        const next = await this.tryRebase(change ?? asPending(lastOpened(known), ++order), 0);
        // One that cannot be opened cannot be sealed again. It stays here.
        if (!next) continue;
        missing.push(id);
        pending.push(next);
      }
      await this.local.edit({ missing, settled, pending, order });
    });
  }

  private async same(a: Confirmed | Pending, b: Confirmed): Promise<boolean> {
    if (a.blob === b.blob) return true;
    if (a.blob === null || b.blob === null || a.parent !== b.parent) return false;
    try {
      const [one, two] = await Promise.all([this.unseal(a), this.unseal(b)]);
      return one.length === two.length && one.every((byte, n) => byte === two[n]);
    } catch (error) {
      if (cannotOpen(error)) return false;
      throw error;
    }
  }

  /** The same change on top of another version, which needs a new seal. */
  private async rebase(
    { moved: _, common: __, copied, ...change }: Pending,
    base: number,
    parent = change.parent,
  ): Promise<Pending> {
    let blob = change.blob;
    if (blob !== null) {
      const content = await this.unseal(copied ? { ...change, copied } : change);
      blob = await this.seal(change.collection, change.id, parent, base + 1, content);
    }
    return { ...change, parent, base, blob, sent: [], conflict: 0 };
  }

  /** Undefined for a change from before a fresh start, which no longer opens. */
  private async tryRebase(change: Pending, base: number): Promise<Pending | undefined> {
    try {
      return await this.rebase(change, base);
    } catch (error) {
      if (cannotOpen(error)) return undefined;
      throw error;
    }
  }

  private async seal(
    collection: Collection,
    id: string,
    parent: string,
    version: number,
    content: Uint8Array,
    vault = this.vault,
  ): Promise<string> {
    const blob = await vault.seal({ collection, id, parent: parent || null, version }, content);
    // Refused here, because the server's refusal would hold up later changes.
    if (blob.length > MAX_RECORD) throw new ApiError("too_large");
    return toBase64(blob);
  }

  /** Throws only `VaultError`, whatever the server put in this record. */
  private async unseal(row: Confirmed | Pending): Promise<Uint8Array<ArrayBuffer>> {
    const at = place(row);
    if (row.blob === null || at.version === NO_VERSION) throw new VaultError("damaged");
    let blob: Uint8Array;
    try {
      blob = fromBase64(row.blob);
    } catch {
      throw new VaultError("damaged");
    }
    try {
      return await this.vault.open(at, blob);
    } catch (error) {
      if (!isOtherVault(error)) throw error;
      return this.old.read(at, row.blob, "base" in row && !row.copied);
    }
  }

  private async item<T>(row: Confirmed | Pending): Promise<Item<T> | undefined> {
    if (row.blob === null) return undefined;
    const about = { ...change(row), synced: !("base" in row) || row.moved === 1 };
    try {
      return { ...about, state: "open", content: decode(await this.unseal(row)) as T };
    } catch (error) {
      if (!cannotOpen(error)) throw error;
      const state = STATES[error.code];
      const opened = "opened" in row && row.opened && (await this.item<T>(row.opened));
      return opened && opened.state === "open"
        ? { ...about, state, last: opened.content }
        : { ...about, state };
    }
  }

  private *keys(): Generator<Key> {
    yield this.vault;
    yield* this.old.keys();
  }

  /** Reading and then changing the local copy must not overlap with another. */
  private locally<T>(task: () => Promise<T>): Promise<T> {
    return withLock(this.name, task);
  }

  private async changed(rows: (Confirmed | Pending)[]): Promise<void> {
    await this.announce(rows);
    if (this.timer !== undefined) ignore(this.sync());
  }

  /** Other tabs work out for themselves what of it is hidden. */
  private announce(rows: (Confirmed | Pending)[]): Promise<void> {
    const changes = rows.map(change);
    if (!this.stop.signal.aborted) this.tabs.postMessage(changes);
    return this.hear(changes);
  }

  private hear(changes: Change[]): Promise<void> {
    this.telling = this.telling.then(() => this.passOn(changes)).catch(() => undefined);
    return this.telling;
  }

  /**
   * Nothing is said about what is hidden. What goes into the trash can or comes out of it
   * is named with all that is below it, because somebody may only hold on to a part.
   */
  private async passOn(changes: readonly Change[]): Promise<void> {
    const [before, hidden] = [this.told, await this.lies.now()];
    this.told = hidden;
    const turned = [...hidden, ...before].filter((id) => !(hidden.has(id) && before.has(id)));
    const seen = changes.filter((one) => !lies(one, hidden));
    const all = new Map([...(await this.withBelow(turned)), ...seen].map((one) => [one.id, one]));
    if (all.size || !changes.length) this.tell([...all.values()]);
  }

  private async withBelow(ids: string[]): Promise<Change[]> {
    const named: Change[] = [];
    for (const { confirmed, pending } of (await this.local.findAll(ids)).values()) {
      const row = pending ?? confirmed;
      if (!row) continue;
      named.push(change(row));
      for (const collection of kindsBelow(row.collection)) {
        const below = await this.local.idsBelow(collection, row.id);
        named.push(...below.map((id) => ({ id, collection, parent: row.id })));
      }
    }
    return named;
  }

  private tell(changes: Change[]): void {
    for (const listener of this.listeners) listener(changes);
  }
}

/** The reason stays in `problem`, and unsent changes wait for the next try. */
function ignore(sync: Promise<void>): void {
  sync.catch(() => undefined);
}

const PARENTS: Partial<Record<Collection, readonly Collection[]>> = {
  message: ["chat"],
  memory: ["chat"],
  map: ["chat", "scene"],
  own: ["chat"],
  lore: ["lorebook"],
};

/** Nothing stands below any of these, so the parent of a record tells enough about it. */
const kindsBelow = (collection: Collection): Collection[] =>
  (Object.keys(PARENTS) as Collection[]).filter((kind) => PARENTS[kind]!.includes(collection));

/** Whether it lies in the trash can, by itself or with what it belongs to. */
const lies = ({ id, parent }: { id: string; parent: string | null }, hidden: ReadonlySet<string>): boolean =>
  hidden.has(id) || (!!parent && hidden.has(parent));

/** The server refuses a wrong parent, which would hold up every later change. */
function checkParent(
  { collection, parent }: Pick<Draft, "collection" | "parent">,
  found: Map<string, Found>,
): void {
  const wanted = PARENTS[collection];
  if (!parent) {
    const alone = ["lore", "map", "own"].includes(collection);
    if (alone) throw new TypeError(`A ${collection} needs a parent`);
    return;
  }
  const { pending, confirmed } = found.get(parent)!;
  const above = (pending ?? confirmed)?.collection;
  if (!wanted || (above && !wanted.includes(above))) {
    throw new TypeError(`A ${collection} cannot go there`);
  }
}

function isDeleted(found: Found | undefined): boolean {
  return found?.confirmed?.blob === null;
}

/** Where a change of ours belongs. If its place was deleted, and the other device
 * had moved it to one that is still there, it goes along. */
function placeOf(mine: Pending, theirs: Confirmed | undefined, found: Map<string, Found>): string {
  const alive = (id: string) => {
    const place = found.get(id);
    return place?.confirmed !== undefined && !isDeleted(place) && place.pending?.blob !== null;
  };
  const other = theirs && theirs.blob !== null ? theirs.parent : "";
  return isDeleted(found.get(mine.parent)) && alive(other) ? other : mine.parent;
}

const STATES = { other_vault: "locked", damaged: "damaged", unsupported: "newer" } as const;

/** Whether this one record is the problem. A vault that was locked is not. */
function cannotOpen(error: unknown): error is VaultError & { code: keyof typeof STATES } {
  return error instanceof VaultError && error.code in STATES;
}

function isOtherVault(error: unknown): boolean {
  return error instanceof VaultError && error.code === "other_vault";
}

/** Stands for a version that is no version. The vault counts from 1. */
const NO_VERSION = 0;
/** One less than the vault takes, so that a change on top of it can be sealed. */
const HIGHEST_VERSION = 2 ** 32 - 2;

/** Turns fields that make no sense into ones that show as damaged, so that one
 * broken record does not get in the way of the others. */
function checked(page: RecordPage): RecordPage {
  const records = page.records.map((record) => {
    const { version, blob, parent } = record;
    const counts = Number.isInteger(version) && version > 0 && version <= HIGHEST_VERSION;
    return {
      ...record,
      version: counts ? version : NO_VERSION,
      blob: blob === null || typeof blob === "string" ? blob : "",
      parent: typeof parent === "string" ? parent : null,
    };
  });
  return { ...page, records };
}

/** Whether it can stand below this parent, which has to be here. */
function fits(collection: Collection, parent: string | null, above: Found | undefined): boolean {
  if (parent === null) return collection !== "lore";
  const row = above?.pending ?? above?.confirmed;
  return Boolean(row?.blob) && !!PARENTS[collection]?.includes(row!.collection);
}

function lastOpened(known: Confirmed): Confirmed {
  return known.opened ?? known;
}

function change({ id, collection, parent }: Confirmed | Pending): Change {
  return { id, collection, parent: parent || null };
}

function local({ id, collection, parent, version, blob }: Omit<WireRecord, "seq">): Confirmed {
  return { id, collection, parent: parent ?? "", version, blob };
}

/** Turns a confirmed record back into the change that made it. */
function asPending({ version, ...record }: Confirmed, order: number): Pending {
  return { ...record, base: version - 1, sent: [], order, conflict: 0, copied: true };
}

/** To open it also where the list for an older key is gone. Only for comparing. */
function asOwn(row: Confirmed): Pending {
  return { ...asPending(row, 0), copied: undefined };
}

/** The vault that a record says it was sealed for. */
async function sealedFor(blob: string | null | undefined): Promise<string | undefined> {
  if (!blob) return undefined;
  try {
    return await vaultOf(fromBase64(blob));
  } catch {
    return undefined;
  }
}

/** Undefined if it does not open. `own`: it needs to stand on no list. */
async function contentIn(
  vaults: OldVaults,
  row: Confirmed | Pending,
  own: boolean,
): Promise<unknown> {
  try {
    return decode(await vaults.read(place(row), row.blob!, own));
  } catch (error) {
    if (cannotOpen(error)) return undefined;
    throw error;
  }
}

function versions(mine: Pending, theirs: Confirmed | undefined): string {
  return JSON.stringify([mine.blob, theirs?.version, theirs?.blob]);
}

/** The same record with a new seal, or without one that has served its time. */
function onlyMoved(
  { id, collection, parent, version }: Confirmed,
  blob: string | null,
  order: number,
): Pending {
  return { id, collection, parent, base: version, blob, sent: [], order, conflict: 0, moved: 1 };
}

function place(row: Confirmed | Pending): Place {
  const version = "base" in row ? row.base + 1 : row.version;
  return { collection: row.collection, id: row.id, parent: row.parent || null, version };
}

function picture(id: string): Place {
  return { collection: "blob", id, parent: null, version: 1 };
}

function encode(content: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(content));
}

function decode(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // The parser's own error would quote the text.
    throw new VaultError("damaged");
  }
}
