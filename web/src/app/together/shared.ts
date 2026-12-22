import type { PlayerKeys } from "../../protocol/PlayerKeys";
import type { TogetherKind } from "../../protocol/TogetherKind";
import type { TogetherState } from "../../protocol/TogetherState";
import { ApiError } from "../data";
import { fromBase64, toBase64, VaultError } from "../vault";
import type {
  Bytes,
  Closing,
  Info,
  Keys,
  ListSeen,
  Me,
  Member,
  News,
  Place,
  Players,
  PlayerSecrets,
  Server,
  StoryKey,
  WireRecord,
} from "./parts";

/** Somebody's place in a shared story. Kept in their own records. */
export interface Seat {
  story: string;
  player: string;
  keys: PlayerKeys;
  secrets: PlayerSecrets;
  host: Member;
  /** The newest list of players that this person's browsers have trusted. */
  list: ListSeen | null;
  story_keys: StoryKey[];
}

/** One record of the shared story, as far as it can be read here. */
export interface Entry {
  readonly id: string;
  readonly kind: TogetherKind;
  /** Whoever signed the first version. What the server says, if it cannot be read. */
  readonly author: string;
  readonly only: string | null;
  readonly version: number;
  /** For messages: where it stands in the story. */
  readonly place: number;
  readonly vault: string | undefined;
  readonly state:
    | "open"
    /** Its author took it away, or the host. */
    | "removed"
    /** Written before this person came. Says nothing. */
    | "before"
    /** Without a signature. The server does so for somebody who left and took their
     * words along, and could do it to anybody. */
    | "emptied"
    /** Altered, or written under a key that no longer counts. */
    | "unreadable";
  readonly content: unknown;
}

export type Write = {
  kind: TogetherKind;
  /** Only this player and the host. */
  only?: string | null;
  /** Undefined takes it away. */
  content: unknown;
} & (
  | { /** The id comes from it, so the same seed always writes the same record. */
      seed: string }
  | { /** One that is there already. Only the host may name somebody else's, to remove it. */
      id: string }
);

interface Kept {
  wire: WireRecord;
  entry: Entry;
  /** What the author gave as the link before it. */
  chain?: string;
  value?: string | null;
}

const BY_PLAYERS: readonly TogetherKind[] = ["message", "persona", "wish"];
const TRIES = 8;

export const encode = (content: unknown): Bytes => new TextEncoder().encode(JSON.stringify(content));
export const decode = (bytes: Bytes): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

/**
 * One shared story as this person can read it. Fetches, opens and checks what the
 * server has, and locks, signs and sends what is written here. Knows nothing of
 * what the records mean. Everything stays in memory.
 */
export class Shared {
  info: Info;
  players!: Players;

  private readonly records = new Map<string, Kept>();
  /** In the order of the story, with the link before each. */
  private line: { id: string; before: string; after: string }[] = [];
  private gaps: ReadonlySet<string> = new Set();
  /** From before this person came. */
  private early: ReadonlySet<string> = new Set();
  private readonly closings = new Map<string, Closing[]>();
  private since = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(changed: ReadonlySet<string>) => void>();
  private closed = false;

  private constructor(
    private readonly keys: Keys,
    private readonly server: Server,
    readonly seat: Seat,
    readonly me: Me,
    /** Keeps the seat in the person's own records. */
    private readonly remember: (seat: Pick<Seat, "list" | "story_keys">) => Promise<void>,
    info: Info,
  ) {
    this.info = info;
  }

  static async open(
    keys: Keys,
    server: Server,
    seat: Seat,
    remember: (seat: Pick<Seat, "list" | "story_keys">) => Promise<void>,
  ): Promise<Shared> {
    const me = await keys.usePlayer({ player: seat.player, keys: seat.keys }, seat.secrets);
    const shared = new Shared(keys, server, { ...seat }, me, remember, await infoOf(server, seat));
    await shared.takeInfo(shared.info);
    return shared;
  }

  close(): void {
    this.closed = true;
    this.records.clear();
    this.line = [];
    this.listeners.clear();
  }

  /** Calls back with the ids of what is new or different. */
  subscribe(listener: (changed: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  // Reading

  get isHost(): boolean {
    return this.me.player === this.seat.host.player;
  }

  get state(): TogetherState {
    return this.info.state;
  }

  get(id: string): Entry | undefined {
    return this.records.get(id)?.entry;
  }

  /** All of a kind but messages, in no particular order. */
  all(kind: TogetherKind): Entry[] {
    return [...this.records.values()].map(({ entry }) => entry).filter((one) => one.kind === kind);
  }

  /** In the order that everybody sees. Without those from before this person came. */
  messages(): Entry[] {
    return this.line.map(({ id }) => this.records.get(id)!.entry).filter(({ id }) => !this.early.has(id));
  }

  /** Whether something that others have is missing right before this message. */
  isGapBefore(id: string): boolean {
    return this.gaps.has(id);
  }

  idOf(seed: string): Promise<string> {
    return this.keys.ownId(this.seat.story, this.me.keys, seed);
  }

  member(player: string): Member | undefined {
    const { host } = this.seat;
    if (player === host.player) return host;
    const found = this.everybody().players.find(({ id }) => id === player);
    return found && { player, keys: found.keys };
  }

  // Fetching

  /** Fetches what is new. One after another with everything else that changes it. */
  pull(): Promise<void> {
    return this.inTurn(() => this.fetch());
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => {
      if (this.closed) throw new ApiError("closed");
      return task();
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async fetch(): Promise<void> {
    const changed = new Set<string>();
    for (;;) {
      const page = await this.server.changes(this.seat.story, this.since);
      await this.take(page.records, changed);
      this.since = page.next ?? Math.max(this.since, page.latest);
      if (page.next === null) break;
    }
    await this.settle(changed);
  }

  /** Asks how the story stands: its state, its players and its keys. */
  refresh(): Promise<void> {
    return this.inTurn(() => this.renew());
  }

  private async renew(): Promise<void> {
    await this.takeInfo(await infoOf(this.server, this.seat));
    const changed = new Set<string>();
    await this.readAgain(changed);
    await this.settle(changed);
  }

  private async takeInfo(info: Info): Promise<void> {
    const { seat, keys } = this;
    if (info.story !== seat.story || info.player !== seat.player || info.host !== seat.host.player) {
      throw new VaultError("damaged");
    }
    const known = new Map(seat.story_keys.map((one) => [one.vault, one]));
    for (const { vault, blob } of info.handed) {
      if (known.has(vault)) continue;
      for (const key of await keys.takeKeys(fromBase64(blob), seat.story, this.me, seat.host)) known.set(key.vault, key);
    }
    const story_keys = [...known.values()];
    const players = await keys.openPlayers(story_keys, seat.story, info.players, seat.host, seat.list);
    const { number, hash } = players;
    if (seat.list?.number !== number || story_keys.length !== seat.story_keys.length) {
      await this.remember({ list: { number, hash }, story_keys });
    }
    Object.assign(seat, { list: { number, hash }, story_keys });
    this.players = players;
    this.info = info;
  }

  private async take(wires: readonly WireRecord[], changed: Set<string>): Promise<void> {
    for (const wire of wires) {
      const known = this.records.get(wire.id);
      // Never back to an older one, and never to another place in the story.
      if (known && (wire.version <= known.wire.version || wire.kind !== known.wire.kind)) continue;
      const place = known?.wire.place ?? wire.place;
      let next = await this.read({ ...wire, place });
      if (next.stale) {
        await this.takeInfo(await infoOf(this.server, this.seat));
        next = await this.read({ ...wire, place });
      }
      // It stays the message of whoever wrote it, also if the host removes it.
      const isKnown = known && ["open", "removed"].includes(known.entry.state);
      const author = isKnown ? known.entry.author : next.entry.author;
      this.records.set(wire.id, { ...next, entry: { ...next.entry, author } });
      changed.add(wire.id);
    }
  }

  private async read(wire: WireRecord): Promise<Kept & { stale?: boolean }> {
    const { id, kind, only, version, place, author } = wire;
    const entry = (state: Entry["state"], more: Partial<Entry> = {}): Entry => ({
      id, kind, author, only, version, place, vault: undefined, state, content: undefined, ...more,
    });
    if (wire.blob === null) return { wire, entry: entry("emptied") };
    const where: Place = { story: this.seat.story, id, kind, version };
    let vault: string | undefined;
    try {
      const blob = fromBase64(wire.blob);
      if (only !== null) return { wire, entry: entry("open", await this.readForTwo(where, wire, blob)) };
      vault = this.keys.vaultOf(blob);
      const key = this.seat.story_keys.find((one) => one.vault === vault);
      if (!key) {
        // Under a key that the list names, it is not from before.
        const isNew = vault === this.info.vault;
        return { wire, entry: entry(isNew ? "unreadable" : "before", { vault }) };
      }
      if (!(await this.counts(vault, wire))) return { wire, entry: entry("unreadable", { vault }) };
      const opened = await this.keys.open(key, where, this.everybody(), blob);
      if (!BY_PLAYERS.includes(kind) && opened.author !== this.seat.host.player) return { wire, entry: entry("unreadable", { vault }) };
      const its = { vault, author: opened.author };
      const read = opened.removed ? entry("removed", its) : entry("open", { ...its, content: decode(opened.content) });
      return { wire, entry: read, chain: opened.chain, value: opened.value, stale: opened.list > this.players.number };
    } catch (error) {
      if (error instanceof VaultError && error.code === "locked") throw error;
      if (!(error instanceof VaultError || error instanceof SyntaxError || error instanceof TypeError)) throw error;
      // Perhaps by somebody whom this browser has not heard of yet.
      const stale = only === null && !this.players.players.some((one) => one.id === author);
      return { wire, entry: entry("unreadable", { vault }), stale };
    }
  }

  /** Whether a record under this key was there when the key was given up, if it was. */
  private async counts(vault: string, wire: WireRecord): Promise<boolean> {
    const closings = this.closings.get(vault);
    if (!closings) return true;
    for (const one of closings) if (await one.has(wire)) return true;
    return false;
  }

  /** With those who are gone, so that what they wrote before can be read. */
  private everybody(): Players {
    const former = [...this.closings.values()].flat().flatMap((one) => one.former);
    return { ...this.players, players: [...this.players.players, ...former] };
  }

  private async readForTwo(where: Place, { only, author }: WireRecord, blob: Bytes): Promise<Partial<Entry>> {
    const by = this.member(author);
    const isMine = this.isHost || only === this.me.player;
    if (!by || !isMine || (author !== only && author !== this.seat.host.player)) throw new VaultError("damaged");
    if (!BY_PLAYERS.includes(where.kind) && author !== this.seat.host.player) throw new VaultError("damaged");
    const content = decode(await this.keys.openForTwo(where, this.me, by, blob));
    return content === null ? { state: "removed" } : { content };
  }

  /** Works out what follows from all records together. */
  private async settle(changed: Set<string>): Promise<void> {
    await this.takeClosings(changed);
    const messages = [...this.records.values()].filter(({ entry }) => entry.kind === "message");
    messages.sort((a, b) => a.wire.place - b.wire.place);
    const { vaults } = this.players;
    // The chain goes on from one key to the next, so it begins with the first key here.
    const start = vaults.find(({ id }) => this.seat.story_keys.some(({ vault }) => vault === id))!.start;
    const line: typeof this.line = [];
    const gaps = new Set<string>();
    const early = new Set<string>();
    /** Emptied ones before anything that opens. They may be from before this person came. */
    let unsure: string[] = [];
    let link = start;
    const add = async (id: string, before: string) => {
      const known = this.line[line.length];
      const isSame = known?.id === id && known.before === before;
      link = isSame ? known.after : await this.keys.nextLink(before, id);
      line.push({ id, before, after: link });
    };
    for (const { entry, chain } of messages) {
      const { id, state } = entry;
      const isFirst = line.length === unsure.length;
      if (isFirst && state === "before") {
        early.add(id);
      } else if (isFirst && state === "emptied") {
        unsure.push(id);
        await add(id, link);
      } else {
        // As many of those as fit do not belong to it.
        while (chain !== undefined && chain !== link && unsure.length > 0 && isFirst) {
          early.add(unsure[0]!);
          unsure = unsure.slice(1);
          line.length = 0;
          link = start;
          for (const one of unsure) await add(one, link);
        }
        // An old message that was taken away later, under a key that is known here.
        if (isFirst && state === "removed" && chain !== link) {
          early.add(id);
          continue;
        }
        if (chain !== undefined && chain !== link) gaps.add(id);
        unsure = [];
        await add(id, chain ?? link);
      }
    }
    // Nobody can say yet.
    for (const id of unsure) early.add(id);
    this.early = early;
    for (const id of gaps) if (!this.gaps.has(id)) changed.add(id);
    this.gaps = gaps;
    this.line = line;
    this.tell(changed);
    changed.clear();
  }

  private async takeClosings(changed: Set<string>): Promise<void> {
    const fresh = this.all("closing").filter(({ id, state }) => state === "open" && changed.has(id));
    for (const { content } of fresh) {
      const closing = this.keys.readClosing(encode(content));
      if (closing.vault === this.info.vault) continue;
      this.closings.set(closing.vault, [...(this.closings.get(closing.vault) ?? []), closing]);
    }
    if (fresh.length > 0) await this.readAgain(changed);
  }

  /** A new key or list can change what opens, and what counts. */
  private async readAgain(changed: Set<string>): Promise<void> {
    for (const { wire, entry } of [...this.records.values()]) {
      const next = await this.read(wire);
      if (next.entry.state === entry.state) continue;
      this.records.set(wire.id, next);
      changed.add(wire.id);
    }
  }

  private tell(changed: ReadonlySet<string>): void {
    if (changed.size === 0) return;
    const ids = new Set(changed);
    for (const listener of [...this.listeners]) listener(ids);
  }

  // Writing

  private get newestPlace(): number {
    return Math.max(0, ...this.all("message").map(({ place }) => place));
  }

  /** The link after the newest message, for whoever writes next. */
  private get newest(): string {
    const link = this.line.at(-1)?.after;
    return link ?? this.players.vaults.find(({ id }) => id === this.info.vault)!.start;
  }

  /**
   * Writes all of these or nothing. A new message goes after the newest one there
   * is, also if somebody else is faster. Returns the ids.
   */
  write(writes: readonly Write[]): Promise<string[]> {
    if (writes.length === 0) return Promise.resolve([]);
    return this.inTurn(async () => {
      for (let tries = 1; ; tries++) {
        if (this.state !== "open") throw new ApiError("conflict");
        const batch = await this.seal(writes);
        try {
          const written = await this.server.write({
            story: this.seat.story,
            seen: this.newestPlace,
            writes: batch,
          });
          const changed = new Set<string>();
          await this.take(written, changed);
          await this.settle(changed);
          return batch.map(({ id }) => id);
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== "conflict" || tries === TRIES) throw error;
          await this.renew();
          await this.fetch();
        }
      }
    });
  }

  private async seal(writes: readonly Write[]) {
    const { seat, me, keys } = this;
    const key = seat.story_keys.find(({ vault }) => vault === this.info.vault);
    if (!key) throw new ApiError("conflict");
    let newest = this.newest;
    const batch = [];
    for (const write of writes) {
      const { kind, only = null, content } = write;
      const id = "id" in write ? write.id : await this.idOf(write.seed);
      const known = this.records.get(id);
      const value = known?.entry.author === me.player ? known.value : null;
      const from = "seed" in write ? { seed: write.seed } : value ? { value } : null;
      const place: Place = { story: seat.story, id, kind, version: (known?.wire.version ?? 0) + 1 };
      let blob: Bytes;
      if (only !== null) {
        const readers = [seat.host, this.member(only)].filter((one) => one !== undefined);
        blob = await keys.sealForTwo(place, me, readers, encode(content ?? null));
      } else {
        const chain = known && kind === "message" ? (this.line.find((one) => one.id === id)?.before ?? newest) : newest;
        const bytes = content === undefined ? undefined : encode(content);
        blob = await keys.seal(key, place, me, { list: this.players.number, chain, from, content: bytes });
        if (kind === "message" && !known) newest = await keys.nextLink(newest, id);
      }
      batch.push({ id, kind, only, base_version: place.version - 1, blob: toBase64(blob) });
    }
    return batch;
  }

  // Keys

  /** What the host's browser needs to change who plays. */
  get newestLink(): string {
    return this.newest;
  }

  /** Keeps a key before anything is locked with it. */
  async keep(key: StoryKey): Promise<void> {
    const story_keys = [...this.seat.story_keys, key];
    await this.remember({ list: this.seat.list, story_keys });
    this.seat.story_keys = story_keys;
  }

  /** Every record of a vault, as the server gave it. */
  sealedIn(vault: string): WireRecord[] {
    return [...this.records.values()].filter(({ entry }) => entry.vault === vault).map(({ wire }) => wire);
  }

  // News

  /**
   * Follows the story until the signal says stop. If the open request breaks, it
   * asks every few seconds. `take` gets what changes all the time.
   */
  async follow(take: (news: News | undefined) => void, signal: AbortSignal, window?: string, pause = 4000): Promise<void> {
    while (!signal.aborted) {
      try {
        for await (const news of this.server.news(this.seat.story, signal, window)) {
          take(news);
          if (news.state !== this.state || news.players !== this.players.number) await this.refresh();
          if (news.latest > this.since) await this.pull();
        }
      } catch (error) {
        if (this.closed || signal.aborted) return;
        if (!(error instanceof ApiError)) throw error;
        // Taken out, or the story is gone.
        if (error.code === "not_found") {
          this.info = { ...this.info, state: "ended" };
          take(undefined);
          return;
        }
      }
      take(undefined);
      await sleep(pause, signal);
      if (!signal.aborted) await this.pull().catch(isExpected);
    }
  }
}

function isExpected(error: unknown): void {
  if (!(error instanceof ApiError)) throw error;
}

async function infoOf(server: Server, { story }: Seat): Promise<Info> {
  const info = (await server.list()).find((one) => one.story === story);
  if (!info) throw new ApiError("not_found");
  return info;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });
}
