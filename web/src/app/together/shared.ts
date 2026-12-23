import type { ReportMessage } from "../../protocol/ReportMessage";
import type { TogetherKind } from "../../protocol/TogetherKind";
import type { TogetherState } from "../../protocol/TogetherState";
import { ApiError } from "../data";
import { fromBase64, type OpenVault, toBase64, together, VaultError, vaultOf } from "../vault";
import type { TogetherInfo } from "../../protocol/TogetherInfo";
import type { TogetherNews } from "../../protocol/TogetherNews";
import type { TogetherRecord } from "../../protocol/TogetherRecord";
import type { TogetherWrite } from "../../protocol/TogetherWrite";
import { readMessage } from "../../wasm/inn_wasm";
import { isNoPicture, shownIn } from "./album";
import type { Server, Shown } from "./parts";

type Bytes = Uint8Array<ArrayBuffer>;
export type Player = together.Player;

/** Somebody's place in a shared story. Kept in their own records. */
export interface Seat {
  story: string;
  /** Made for this story, as everything here. */
  me: Player;
  secrets: together.PlayerSecrets;
  host: Player;
  /** The newest list of players that this person's browsers have trusted. */
  seen: together.SeenList | null;
  /** The oldest first. */
  story_keys: together.StoryKey[];
}

/** What of it changes, and has to be kept. */
export type Learned = Pick<Seat, "seen" | "story_keys">;

/** One record of the shared story, as far as it can be read here. */
export interface Entry {
  readonly id: string;
  readonly kind: TogetherKind;
  /** Whoever signed the first version. What the server says, if it cannot be read. */
  readonly author: string;
  readonly only: string | null;
  /** For messages: where it stands among those under the same key, from 1. */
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
  /** Unreadable, but certainly by its author: not a message as this app writes it.
   * What it says is never shown, and it can still be reported. */
  readonly signed?: true;
  readonly content: unknown;
}

export type Write = {
  kind: TogetherKind;
  /** Only this player and the host. */
  only?: string | null;
  /** Undefined takes it away for good. */
  content: unknown;
} & (
  | { /** The id comes from it, so the same seed always writes the same record. */
      seed: string }
  | { /** One that is there already. Only the host may name somebody else's, to remove it. */
      id: string }
);

interface Kept {
  wire: TogetherRecord;
  entry: Entry;
  /** As it was signed. */
  read?: together.Read;
}

/** One key of the story, with what was locked by it. */
interface Chapter {
  key: together.StoryKey;
  vault: OpenVault;
  /** How it ended. None for the newest, or if the server does not show it. */
  closing?: together.Closing;
  /** The hash that names the closing. */
  named?: string;
}

/** A stretch of the chain that was followed before. */
interface Followed {
  messages: together.InOrder[];
  link: string;
}

const ALONE: readonly TogetherKind[] = ["persona", "yes", "ledger", "notes"];
const TRIES = 8;
/** The server keeps the next place for somebody else for a moment. */
const WAIT_MS = 1500;
/** How often a message waits so long for a new key. */
const WAITS = 3;

export const encode = (content: unknown): Bytes => new TextEncoder().encode(JSON.stringify(content));
/** Nothing that this app writes comes near. `JSON.parse` takes far more, and whatever
 * handles it later would then fail for everybody. */
const DEEPEST = 32;
function isShallow(bytes: Bytes): boolean {
  let depth = 0;
  let isText = false;
  for (let at = 0; at < bytes.length; at++) {
    const char = String.fromCharCode(bytes[at]!);
    if (isText) {
      if (char === "\\") at++;
      else if (char === '"') isText = false;
    } else if (char === '"') isText = true;
    else if (char === "[" || char === "{") {
      if (++depth > DEEPEST) return false;
    } else if (char === "]" || char === "}") depth--;
  }
  return true;
}

/** Whether an error is about what somebody's record says, and not about the way to it.
 * One odd record must spoil nothing but itself. */
export const isAboutContent = (error: unknown): boolean =>
  !(error instanceof ApiError || (error instanceof VaultError && error.code === "locked"));

function decode(bytes: Bytes): unknown {
  if (!isShallow(bytes)) throw new SyntaxError("Nested too deeply");
  return parse(bytes);
}
const parse = (bytes: Bytes): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

/** Undefined if the server could read it in another way, once it is reported. */
function decodeMessage(bytes: Bytes): object | null | undefined {
  if (!isShallow(bytes)) return undefined;
  const content = parse(bytes) as object | null;
  // Its author keeps it from the others.
  if (content === null) return null;
  const read = readMessage(bytes);
  if (read === undefined) return undefined;
  // Nothing is added that is not in it.
  const said = Object.entries(JSON.parse(read) as object).filter(([part]) => Object.hasOwn(content, part));
  return { ...content, ...Object.fromEntries(said) };
}

/**
 * One shared story as this person can read it. Fetches, opens and checks what the
 * server has, and locks, signs and sends what is written here. Knows nothing of
 * what the records mean. Everything stays in memory.
 */
export class Shared {
  /** Who plays, as the host has signed it. */
  list!: together.PlayerList;

  private table!: together.Table;
  /** The oldest first. The last one is in use. */
  private chapters: Chapter[] = [];
  private readonly records = new Map<string, Kept>();
  private line: readonly Entry[] = [];
  private gaps: ReadonlySet<string> = new Set();
  private odd: ReadonlySet<string> = new Set();
  /** For the next message. */
  private link = "";
  private readonly followed = new Map<string, Followed>();
  /** The link that belongs to a message which does not open. */
  private readonly unlinked = new Map<string, string>();
  /** The `place` of the newest message under the key in use. */
  private seen = 0;
  /** Something is missing at the very end, or a whole stretch of the past. */
  private missing = false;
  private missingAlone = false;
  /** What `sinceAlone` was when that was looked at. */
  private checkedAlone = -1;
  private since = 0;
  /** Records for one player have a count of their own. */
  private sinceAlone = 0;
  /** Records in which the host names a list of players that the server does not show. */
  private readonly held = new Set<string>();
  /** Vaults of this story that this person has no key for. */
  private readonly strange = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(changed: ReadonlySet<string>) => void>();
  private closed = false;

  private constructor(
    private readonly server: Server,
    readonly seat: Seat,
    readonly me: together.Me,
    private readonly own: OpenVault,
    /** Keeps the seat in the person's own records. */
    private readonly remember: (learned: Learned) => Promise<void>,
    public info: TogetherInfo,
  ) {}

  /** `own` is the person's own vault: when it locks, this story does too. */
  static async open(
    server: Server,
    seat: Seat,
    own: OpenVault,
    remember: (learned: Learned) => Promise<void>,
  ): Promise<Shared> {
    const me = await together.Me.from(seat.me, seat.secrets, own);
    const shared = new Shared(server, { ...seat }, me, own, remember, await infoOf(server, seat.story));
    await shared.takeInfo(shared.info);
    return shared;
  }

  close(): void {
    this.closed = true;
    this.records.clear();
    this.line = [];
    this.followed.clear();
    this.chapters = [];
    this.listeners.clear();
  }

  /** Calls back with the ids of what is new or different. */
  subscribe(listener: (changed: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  // Reading

  /** This person's id in the story. */
  get player(): string {
    return this.seat.me.player;
  }

  get host(): string {
    return this.seat.host.player;
  }

  get state(): TogetherState {
    return this.info.state;
  }

  /** The vault in use. Whoever came last can read what was written in it. */
  get vault(): string {
    return this.info.vault;
  }

  get(id: string): Entry | undefined {
    return this.records.get(id)?.entry;
  }

  /** All of a kind. */
  all(kind: TogetherKind): Entry[] {
    return [...this.records.values()].map(({ entry }) => entry).filter((one) => one.kind === kind);
  }

  /** In the order that everybody sees. Without those from before this person came. */
  messages(): readonly Entry[] {
    return this.line;
  }

  /** Whether something that others have is missing right before this message. */
  isGapBefore(id: string): boolean {
    return this.gaps.has(id);
  }

  /** Whether this one names another message before it than there is, and the next one
   * fits again. */
  isOdd(id: string): boolean {
    return this.odd.has(id);
  }

  /** Whether something is missing that has no message after it. */
  get isCut(): boolean {
    return this.missing;
  }

  /** The host has signed that there is a newer list of players, and the server does not
   * give it out. Nothing more may be written. */
  get isHeldBack(): boolean {
    return this.held.size > 0;
  }

  /** Whether something is missing of what the host wrote for this player alone. */
  get isAloneCut(): boolean {
    return this.missingAlone;
  }

  /** Whether a wish was made for what is newest now. */
  isAboutNow(id: string): boolean {
    return this.records.get(id)?.read?.link === this.link;
  }

  /** The id that this person's record with that seed has. */
  async idOf(seed: string): Promise<string> {
    return (await together.ownId(this.me, seed)).id;
  }

  member(player: string): Player | undefined {
    return this.list.players.find((one) => one.player === player);
  }

  // Fetching

  /** Fetches what is new. One after another with everything else that changes it. */
  pull(): Promise<void> {
    return this.inTurn(async () => {
      const changed = new Set<string>();
      await this.fetch(changed);
      // Locked with a key that this browser has not heard of: a new one, or an old one
      // that is not for this person.
      const vaults = [...changed].flatMap((id) => (this.get(id)?.state === "before" ? this.get(id)!.vault! : []));
      const isNew = vaults.some((one) => !this.strange.has(one));
      for (const one of vaults) this.strange.add(one);
      if (isNew) await this.renew(changed);
      else await this.settle(changed);
    });
  }

  /** Asks how the story stands too: its state, its players and its keys. */
  refresh(): Promise<void> {
    return this.inTurn(() => this.renew());
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => {
      if (this.closed) throw new ApiError("closed");
      return task();
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async renew(changed = new Set<string>()): Promise<void> {
    await this.takeInfo(await infoOf(this.server, this.seat.story));
    await this.fetch(changed);
    // A new key can open what did not open before, and a new list can end what counted.
    await this.readAgain(changed);
    await this.settle(changed);
  }

  private async fetch(changed: Set<string>): Promise<void> {
    this.since = await this.fetchFrom(this.since, false, changed);
    this.sinceAlone = await this.fetchFrom(this.sinceAlone, true, changed);
  }

  private async fetchFrom(since: number, isPrivate: boolean, changed: Set<string>): Promise<number> {
    for (let from = since; ; ) {
      const page = await this.server.changes({ story: this.seat.story, private: isPrivate, since: from });
      await this.take(page.records, changed);
      if (page.next === null) return Math.max(from, page.latest);
      from = page.next;
    }
  }

  private async takeInfo(info: TogetherInfo): Promise<void> {
    const { seat, me } = this;
    if (info.story !== seat.story || info.player !== this.player || info.host !== this.host) throw new VaultError("damaged");
    const story_keys = [...seat.story_keys];
    for (const { vault, blob } of info.handed) {
      if (story_keys.some((one) => one.vault === vault)) continue;
      story_keys.push((await together.takeOver(me, seat.story, vault, seat.host, fromBase64(blob))).key);
    }
    const chapters = await Promise.all(
      story_keys.map(async (key) => {
        const known = this.chapters.find((one) => one.key.vault === key.vault);
        return known ?? { key, vault: await together.openStory(key, this.own) };
      }),
    );
    const newest = chapters.find(({ key }) => key.vault === info.vault);
    if (!newest) throw new VaultError("other_vault");
    const blob = fromBase64(info.players.blob);
    const { list, table, seen } = await together.openPlayers(newest.vault, seat.story, seat.host, blob, seat.seen ?? undefined);
    if (list.number !== info.players.number) throw new VaultError("damaged");
    if (seat.seen?.number !== seen.number || story_keys.length !== seat.story_keys.length) {
      await this.remember({ seen, story_keys });
    }
    Object.assign(seat, { seen, story_keys } satisfies Learned);
    this.chapters = [...chapters.filter((one) => one !== newest), newest];
    // The chain starts again with each key.
    if (this.table && info.vault !== this.info.vault) this.link = "";
    this.list = list;
    this.table = table;
    this.info = info;
  }

  private async take(wires: readonly TogetherRecord[], changed: Set<string>): Promise<void> {
    for (const given of wires) {
      const known = this.records.get(given.id);
      // Never back to an older one, never to another place in the story, and nothing
      // comes back that was taken away.
      if (known && (given.version <= known.wire.version || given.kind !== known.wire.kind || known.entry.state === "removed")) continue;
      const wire = { ...given, place: known?.wire.place ?? given.place };
      let next = await this.read(wire);
      if (next instanceof together.NewerList) {
        await this.takeInfo(await infoOf(this.server, this.seat.story));
        next = await this.read(wire);
      }
      this.keepRecord(wire, next, known);
      changed.add(wire.id);
    }
  }

  private async readAgain(changed: Set<string>): Promise<void> {
    await this.takeClosings();
    for (const known of [...this.records.values()]) {
      const next = await this.read(known.wire);
      if (!(next instanceof together.NewerList) && next.entry.state === known.entry.state) continue;
      this.keepRecord(known.wire, next, known);
      changed.add(known.wire.id);
    }
  }

  private keepRecord(wire: TogetherRecord, next: Kept | together.NewerList, known: Kept | undefined): void {
    this.held.delete(wire.id);
    if (next instanceof together.NewerList) {
      if (next.author === this.host) this.held.add(wire.id);
      this.records.set(wire.id, { wire, entry: entryOf(wire, "unreadable") });
      return;
    }
    const { read, entry } = next;
    // It stays the message of whoever wrote it, also if the host takes it away, and
    // it keeps the link that it came with.
    if (!known?.read) this.records.set(wire.id, next);
    else {
      const link = known.read.link;
      this.records.set(wire.id, { wire, entry: { ...entry, author: known.entry.author }, read: { ...(read ?? known.read), link } });
    }
  }

  private async read(wire: TogetherRecord): Promise<Kept | together.NewerList> {
    const { id, kind, only, version } = wire;
    const said = wire.vault ?? undefined;
    // Its author has deleted all they wrote. The host has yet to sign that.
    if (wire.blob === null) return { wire, entry: entryOf(wire, "emptied", { vault: said }) };
    let vault = said;
    try {
      const blob = fromBase64(wire.blob);
      const place = { id, version };
      let read: together.Read;
      if (only !== null) {
        if (!ALONE.includes(kind)) throw new VaultError("damaged");
        read = await together.openAlone(this.me, this.table, only, kind as together.AloneKind, place, blob);
      } else {
        if ((await vaultOf(blob)) !== vault) throw new VaultError("damaged");
        const chapter = this.chapters.find((one) => one.key.vault === vault);
        // Under the key in use, it is not from before.
        if (!chapter) return { wire, entry: entryOf(wire, vault === this.vault ? "unreadable" : "before", { vault }) };
        // Those are read together, once all are there.
        if (kind === "closing") return { wire, entry: entryOf(wire, "open", { vault }) };
        const isNewest = vault === this.vault;
        if (!isNewest && !chapter.closing) return { wire, entry: entryOf(wire, "unreadable", { vault }) };
        const table = isNewest ? this.table : chapter.closing!.table;
        read = await together.openRecord(chapter.vault, table, kind as together.SharedKind, place, blob);
        if (!isNewest && !(await chapter.closing!.holds(place, blob, read))) throw new VaultError("damaged");
      }
      const { author, removed, content } = read;
      if (removed) return { wire, entry: entryOf(wire, "removed", { vault, author }), read };
      const said = kind === "message" ? decodeMessage(content) : decode(content);
      const entry = said === undefined ? entryOf(wire, "unreadable", { vault, author, signed: true }) : entryOf(wire, "open", { vault, author, content: said });
      return { wire, entry, read };
    } catch (error) {
      if (error instanceof together.NewerList) return error;
      if (error instanceof VaultError && error.code === "locked") throw error;
      // The browser throws a DOMException for text that is not base64.
      const isExpected = error instanceof VaultError || error instanceof SyntaxError || error instanceof TypeError || error instanceof DOMException;
      if (!isExpected) throw error;
      return { wire, entry: entryOf(wire, "unreadable", { vault }) };
    }
  }

  // The order of the story

  /** Reads how each key ended, from the newest back. Only the list of players and the
   * closing after it say which closing counts. Returns whether any is new. */
  private async takeClosings(): Promise<boolean> {
    let isNew = false;
    const [newest, ...older] = this.chapters.toReversed();
    const order = [newest!];
    const sealed = this.all("closing").map(({ id, vault }) => ({ id, vault, blob: this.records.get(id)!.wire.blob }));
    for (let named = this.list.closing; named !== null; ) {
      let found: Chapter | undefined;
      for (const chapter of older) {
        if (order.includes(chapter)) continue;
        if (chapter.named !== named) {
          const parts = sealed.flatMap(({ id, vault, blob }) => (blob && vault === chapter.key.vault ? [{ id, blob: fromBase64(blob) }] : []));
          if (parts.length === 0) continue;
          try {
            chapter.closing = await together.openClosing(chapter.vault, this.seat.story, this.seat.host, named, parts);
            chapter.named = named;
            isNew = true;
          } catch (error) {
            if (!(error instanceof VaultError) || error.code === "locked") throw error;
            continue;
          }
        }
        found = chapter;
        break;
      }
      // Before that this person was not there.
      if (!found) break;
      order.unshift(found);
      named = found.closing!.before;
    }
    this.chapters = [...older.filter((one) => !order.includes(one)), ...order];
    return isNew;
  }

  /** Works out what follows from all records together, and tells what is different. */
  private async settle(changed: Set<string>): Promise<void> {
    if ([...changed].some((id) => this.get(id)?.kind === "closing") && (await this.takeClosings())) await this.readAgain(changed);
    if (this.line.length === 0 || this.link === "" || [...changed].some((id) => this.get(id)?.kind === "message")) {
      await this.arrange(changed);
    }
    await this.checkAlone();
    if (changed.size === 0) return;
    for (const listener of [...this.listeners]) listener(new Set(changed));
  }

  private async arrange(changed: Set<string>): Promise<void> {
    const messages = this.all("message").sort((a, b) => a.place - b.place);
    const line: Entry[] = [];
    const gaps = new Set<string>();
    const odd = new Set<string>();
    let missing = false;
    for (const chapter of this.chapters) {
      const { key, closing } = chapter;
      const all = messages.filter(({ vault }) => vault === key.vault);
      // A key without its closing: nothing of it can be shown.
      if (!closing && key.vault !== this.vault) {
        missing ||= all.length > 0;
        continue;
      }
      const start = await together.firstLink(this.seat.story, key.vault);
      const its = closing ? await this.until(closing.link, start, all) : all;
      const found = await this.followFrom(chapter, start, its);
      for (const id of found.gaps) gaps.add(id);
      for (const id of found.odd) odd.add(id);
      // Shows before the first message under the next key, if there is one yet.
      if (missing && its[0]) gaps.add(its[0].id);
      missing = its[0] ? found.cut : missing || found.cut;
      this.link = found.link;
      this.seen = its.at(-1)?.place ?? 0;
      line.push(...its);
    }
    // Something else than a message, such as one of the cast.
    if (gaps.size === 0) missing ||= this.chapters.some(({ closing }) => closing && closing.missing(this.records.keys()).length > 0);
    for (const id of [...gaps, ...odd]) if (!this.gaps.has(id) && !this.odd.has(id)) changed.add(id);
    this.gaps = gaps;
    this.odd = odd;
    this.missing = missing;
    this.line = line;
  }

  /** The messages up to the last one that the closing knows. */
  private async until(end: string, start: string, messages: readonly Entry[]): Promise<Entry[]> {
    let link = start;
    for (const [at, { id }] of messages.entries()) {
      if (link === end) return messages.slice(0, at);
      link = await together.nextLink(link, id);
    }
    return [...messages];
  }

  /** Goes on from where it ended last time, if nothing before has changed. */
  private async followFrom({ key, closing }: Chapter, start: string, entries: readonly Entry[]): Promise<together.Followed> {
    const messages = entries.map(({ id }): together.InOrder => {
      const link = this.records.get(id)?.read?.link;
      return link === undefined ? { id } : { id, link };
    });
    if (messages.some(({ link }) => link === undefined)) {
      let link = start;
      for (const one of messages) {
        if (one.link === undefined) this.unlinked.set(one.id, link);
        link = await together.nextLink(link, one.id);
      }
    }
    const before = this.followed.get(key.vault);
    const isSame = before?.messages.every(({ id, link }, at) => messages[at]?.id === id && messages[at].link === link);
    const from = before && isSame ? before : { messages: [], link: start };
    const found = await together.followChain(from.link, messages.slice(from.messages.length), closing?.link);
    if (found.gaps.length + found.odd.length === 0) this.followed.set(key.vault, { messages, link: found.link });
    return found;
  }

  // Writing

  /**
   * Writes all of these or nothing. A new message goes after the newest one there
   * is, also if somebody else is faster. Returns the ids.
   */
  write(writes: readonly Write[]): Promise<string[]> {
    if (writes.length === 0) return Promise.resolve([]);
    return this.inTurn(async () => {
      if (this.link === "") await this.settle(new Set());
      for (let tries = 1; ; tries++) {
        const isOpen = this.state === "open" || (this.state !== "ended" && writes.every(({ content }) => content === undefined));
        if (!isOpen || this.isHeldBack) {
          // Somebody has just left. The host's browser makes a new key within a moment.
          if (this.state !== "waits_for_host" || this.isHeldBack || this.player === this.host || tries > WAITS) throw new ApiError("story_closed");
          await sleep(WAIT_MS);
          await this.renew();
          continue;
        }
        const sealed = await this.seal(writes);
        try {
          await this.server.write({ story: this.seat.story, vault: this.vault, seen: this.seen, writes: sealed });
        } catch (error) {
          const code = error instanceof ApiError ? error.code : undefined;
          if (tries === TRIES || (code !== "conflict" && code !== "story_closed" && code !== "rate_limited")) throw error;
          if (code === "rate_limited") await sleep(WAIT_MS);
          await this.renew();
          continue;
        }
        // It is written. If the way back breaks off now, the next round fetches it.
        const changed = new Set<string>();
        await this.fetch(changed).catch(isExpected);
        await this.settle(changed);
        return sealed.map(({ id }) => id);
      }
    });
  }

  private async seal(writes: readonly Write[]): Promise<TogetherWrite[]> {
    const { me, seat, table } = this;
    const newestKey = this.chapters.at(-1)!;
    let newest = this.link;
    const alone = new Map<string, string>();
    const batch: TogetherWrite[] = [];
    for (const write of writes) {
      const { kind, only = null, content } = write;
      const named = "id" in write ? this.records.get(write.id) : undefined;
      const isMine = named?.read?.author === this.player;
      const own = "seed" in write ? await together.ownId(me, write.seed) : { id: write.id, random: isMine ? named.read!.random : "" };
      const known = named ?? this.records.get(own.id);
      const version = (known?.wire.version ?? 0) + 1;
      // Taken away with the key that it was locked with.
      const { vault, closing } = this.chapters.find(({ key }) => key.vault === known?.wire.vault) ?? newestKey;
      const { number } = closing?.table ?? table;
      const at = { id: own.id, kind, only, base_version: version - 1, removes: content === undefined };
      if (only !== null) {
        const player = this.member(only);
        if (!player) throw new ApiError("not_found");
        const link = known?.read?.link ?? alone.get(only) ?? (await this.linkAlone(only));
        const blobs = await together.sealAlone(
          me, table, player, kind as together.AloneKind, { own, version, link, number },
          content === undefined ? "removed" : encode(content),
        );
        if (!known) alone.set(only, await together.nextLink(link, own.id));
        batch.push({ ...at, blob: toBase64(blobs.player), for_host: toBase64(blobs.host) });
        continue;
      }
      const link = known && kind === "message" ? (known.read?.link ?? this.unlinked.get(own.id) ?? newest) : newest;
      const shared = kind as together.SharedKind;
      const blob =
        content === undefined
          ? await together.sealRemoval(vault, me, seat.story, shared, { id: own.id, version, link, number, ...(own.random && { random: own.random }) })
          : await together.sealRecord(vault, me, seat.story, shared, { own, version, link, number }, encode(content));
      if (kind === "message" && !known) newest = await together.nextLink(newest, own.id);
      batch.push({ ...at, blob: toBase64(blob), for_host: null });
    }
    return batch;
  }

  /** What only one player gets has a chain of its own, for each of the two who write. */
  private async linkAlone(only: string): Promise<string> {
    return (await this.followAlone(only, this.player)).link;
  }

  /** The links say in which order they were written. Two devices of the host's may have
   * written after the same one, which is no gap. */
  private async followAlone(only: string, author: string): Promise<{ link: string; isWhole: boolean }> {
    const rest = new Map<string, string[]>();
    for (const { wire, entry, read } of this.records.values()) {
      if (wire.only !== only || entry.author !== author || !read) continue;
      rest.set(read.link, [...(rest.get(read.link) ?? []), wire.id].sort());
    }
    let link = await together.firstLinkAlone(this.seat.story, only, author);
    for (const open = [link]; open.length > 0; ) {
      const at = open.shift()!;
      const ids = rest.get(at) ?? [];
      rest.delete(at);
      for (const id of ids) open.push((link = await together.nextLink(at, id)));
    }
    return { link, isWhole: rest.size === 0 };
  }

  private async checkAlone(): Promise<void> {
    if (this.player === this.host || this.checkedAlone === this.sinceAlone) return;
    this.missingAlone = !(await this.followAlone(this.player, this.host)).isWhole;
    this.checkedAlone = this.sinceAlone;
  }

  // Pictures

  /** Sends a picture for a record that is there, and says how the record names it. If
   * `alone`, it gets a key of its own, because the story's opens it for everybody. */
  async putPicture(record: string, id: string, picture: Uint8Array, alone: boolean): Promise<Shown> {
    const key = alone ? together.newStoryKey() : undefined;
    const vault = key ? await together.openStory(key, this.own) : this.chapters.at(-1)!.vault;
    const { blob, hash } = await together.sealSharedPicture(vault, id, picture);
    const at = { story: this.seat.story, id };
    try {
      await this.server.putPicture(at, record, blob);
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "conflict") throw error;
      // From a try that broke off, so nothing names it yet.
      await this.server.removePicture(at);
      await this.server.putPicture(at, record, blob);
    }
    return { id, hash, ...(key && { key }) };
  }

  /** `vault`: of the record that names it. */
  async getPicture({ id, hash, key }: Shown, vault: string | undefined): Promise<Bytes> {
    const opened = key ? await together.openStory(key, this.own) : this.chapters.find((one) => one.key.vault === vault)?.vault;
    if (!opened) throw new ApiError("not_found");
    return together.openSharedPicture(opened, id, hash, await this.server.getPicture({ story: this.seat.story, id }));
  }

  /** Those that nothing names any more. One that stays behind goes with its record. */
  async removePictures(ids: Iterable<string>): Promise<void> {
    for (const id of ids) await this.server.removePicture({ story: this.seat.story, id }).catch(isExpected);
  }

  /** Hands over one message with its picture and the keys of these two, which open nothing
   * else. From then on whoever runs the server can read it. */
  async toReport(id: string): Promise<Omit<ReportMessage, "report">> {
    const kept = this.records.get(id);
    const vault = this.chapters.find(({ key }) => key.vault === kept?.entry.vault)?.vault;
    if (!vault || !kept?.wire.blob || (kept.entry.state !== "open" && !kept.entry.signed)) throw new ApiError("not_found");
    const { version, blob } = kept.wire;
    const key = await together.reportKey(vault, { id, version }, fromBase64(blob));
    const shown = shownIn(kept.entry.content);
    let picture: ReportMessage["picture"] = null;
    try {
      if (shown) {
        const locked = await this.server.getPicture({ story: this.seat.story, id: shown.id });
        picture = { key: await together.reportPictureKey(vault, shown.id, shown.hash, locked), blob: toBase64(locked) };
      }
    } catch (error) {
      // Nobody can see one that does not open, and the words count without it.
      if (!isNoPicture(error)) throw error;
    }
    return { id, version, key, blob, picture };
  }

  report(message: ReportMessage): Promise<void> {
    return this.server.report(message);
  }

  // Keys, for the host

  /** Which of the keys it is, from the oldest on. -1 if it is not here. */
  ageOf(vault: string | undefined): number {
    return this.chapters.findIndex(({ key }) => key.vault === vault);
  }

  /** Without one that was made for a change that did not happen. */
  get keys(): together.StoryKey[] {
    return this.chapters.filter(({ closing, key }) => closing || key.vault === this.vault).map(({ key }) => key);
  }

  /** Ends the vault in use. What does not count here does not count for anybody after it. */
  closeVault(): Promise<{ closing: TogetherWrite[]; hash: string; seen: number }> {
    return this.inTurn(async () => {
      const { vault, key } = this.chapters.at(-1)!;
      const records = [...this.records.values()].flatMap(({ wire: { id, version, blob }, entry }) =>
        entry.vault === key.vault && entry.kind !== "closing" && (entry.state === "open" || entry.state === "removed" || entry.signed) && blob
          ? [{ id, version, blob: fromBase64(blob) }]
          : [],
      );
      const { parts, hash } = await together.closeVault(vault, this.me, this.table, this.link, this.list.closing, records);
      const closing = parts.map(({ id, blob }): TogetherWrite => ({
        id, kind: "closing", only: null, base_version: 0, removes: false, blob: toBase64(blob), for_host: null,
      }));
      return { closing, hash, seen: this.seen };
    });
  }

  /** Keeps a key before anything is locked with it. */
  async keep(key: together.StoryKey): Promise<void> {
    const story_keys = [...this.seat.story_keys, key];
    await this.remember({ seen: this.seat.seen, story_keys });
    this.seat.story_keys = story_keys;
  }

  // News

  /**
   * Follows the story until the signal says stop. If the open request breaks, it
   * asks every few seconds. `take` gets what changes all the time, and undefined
   * while nothing comes.
   */
  async follow(take: (news: TogetherNews | undefined) => void, signal: AbortSignal, as: { tab: string; unseen: boolean }, pause = 4000): Promise<void> {
    while (!signal.aborted) {
      try {
        for await (const news of this.server.news({ story: this.seat.story, ...as }, signal)) {
          const isOther = news.state !== this.state || news.players > this.table.number;
          if (isOther) await this.refresh();
          else if (news.latest > this.since || news.private > this.sinceAlone) await this.pull();
          take(news);
        }
      } catch (error) {
        if (this.closed || signal.aborted) return;
        if (!(error instanceof ApiError)) throw error;
        // Taken out, or the story is gone.
        if (error.code === "not_found") {
          take(undefined);
          return;
        }
      }
      if (signal.aborted) return;
      take(undefined);
      await sleep(pause, signal);
      if (!signal.aborted) await this.pull().catch(isExpected);
    }
  }
}

function entryOf({ id, kind, author, only, place }: TogetherRecord, state: Entry["state"], more: Partial<Entry> = {}): Entry {
  return { id, kind, author, only, place, vault: undefined, state, content: undefined, ...more };
}

function isExpected(error: unknown): void {
  if (!(error instanceof ApiError)) throw error;
}

async function infoOf(server: Server, story: string): Promise<TogetherInfo> {
  const info = (await server.list()).stories.find((one) => one.story === story);
  if (!info) throw new ApiError("not_found");
  return info;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });
}
