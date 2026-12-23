import type { AskToJoin } from "../../../protocol/AskToJoin";
import type { HandedKey } from "../../../protocol/HandedKey";
import type { JoinAsk } from "../../../protocol/JoinAsk";
import type { PlayerList } from "../../../protocol/PlayerList";
import type { TogetherInfo } from "../../../protocol/TogetherInfo";
import type { TogetherNews } from "../../../protocol/TogetherNews";
import type { TogetherRecord } from "../../../protocol/TogetherRecord";
import type { TogetherState } from "../../../protocol/TogetherState";
import type { TogetherWrite } from "../../../protocol/TogetherWrite";
import type { ReportMessage } from "../../../protocol/ReportMessage";
import { ApiError } from "../../data";
import { fromBase64, toBase64, vaultOf } from "../../vault";
import type { Server } from "../parts";

interface Seat {
  account: string;
  player: string;
  handed: HandedKey[];
  /** The newest record for this player alone. */
  latest: number;
}

interface Link {
  id: string;
  hash: string;
  blob: string;
}

/** `forHost`: the same, locked for the host. */
type Row = TogetherRecord & { forHost: string | null; hostSeq: number };

interface Kept {
  id: string;
  host: string;
  state: TogetherState;
  vault: string;
  players: PlayerList;
  seats: Seat[];
  links: Link[];
  asks: (JoinAsk & { account: string })[];
  /** Newest state of each, by id. */
  records: Map<string, Row>;
  pictures: Map<string, { record: string; author: string; blob: Uint8Array }>;
  /** The numbers of what everybody gets, and of what the host gets for one player. */
  seq: number;
  hostSeq: number;
  lastMessage: number;
  writing: Set<string>;
  goesOn: boolean;
  /** Tabs that listen, with whose they are. */
  tabs: Map<string, string>;
  plays: string | null;
  listeners: Set<() => void>;
}

const LAST_DAY = Math.floor(Date.now() / 86_400_000) * 86_400 + 7 * 86_400;
const MOST = 6;

const hashOf = async (base64: string): Promise<string> =>
  toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", fromBase64(base64))));

/**
 * Stands in for the server in tests, with everybody's story in one place. It
 * keeps the rules that the real one keeps, and tests may change what is in it,
 * as somebody who runs a server could.
 */
export class PretendServer {
  readonly stories = new Map<string, Kept>();
  /** What whoever runs the server can read of the messages. */
  readonly reports: ReportMessage[] = [];
  /** Everything that was ever sent, for looking through. */
  readonly sent: { account: string; call: string; what: unknown }[] = [];
  /** Accounts whose connection is down. */
  readonly offline = new Set<string>();
  /** Everything that an account was ever given. */
  readonly given: { account: string; what: unknown }[] = [];
  /** Changes that an account is not told of. */
  hide: (account: string, record: TogetherRecord) => TogetherRecord | undefined = (_account, record) => record;

  /** A call that is carried out, and whose answer never arrives. Only once. */
  loses: string | undefined;

  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly page = 3) {}

  tell(story: Kept): void {
    for (const listener of [...story.listeners]) listener();
  }

  as(account: string): Server {
    const call = async <T>(name: string, what: unknown, answer: () => T | Promise<T>): Promise<T> => {
      await Promise.resolve();
      if (this.offline.has(account)) throw new ApiError("offline");
      this.sent.push({ account, call: name, what: structuredClone(what) });
      // One after another, as in one database.
      const done = this.queue.then(answer);
      this.queue = done.catch(() => undefined);
      const given = structuredClone(await done);
      if (this.loses === name) {
        this.loses = undefined;
        throw new ApiError("offline");
      }
      this.given.push({ account, what: given });
      return given;
    };
    const seat = (id: string): { story: Kept; seat: Seat; isHost: boolean } => {
      const story = this.stories.get(id);
      const mine = story?.seats.find((one) => one.account === account);
      if (!story || !mine) throw new ApiError("not_found");
      return { story, seat: mine, isHost: mine.player === story.host };
    };
    const asHost = (id: string): Kept => {
      const { story, isHost } = seat(id);
      if (!isHost) throw new ApiError("forbidden");
      return story;
    };
    const infoOf = (id: string): TogetherInfo => {
      const { story, seat: mine } = seat(id);
      return {
        story: story.id,
        player: mine.player,
        host: story.host,
        state: story.state,
        vault: story.vault,
        players: story.players,
        still_in: story.seats.map(({ player }) => player),
        handed: mine.handed,
        last_day: story.state === "ended" ? LAST_DAY : null,
      };
    };
    const linkBy = async (find: string) => {
      const hash = await hashOf(find);
      for (const story of this.stories.values()) {
        const link = story.links.find((one) => one.hash === hash);
        const asked = link && story.asks.find((one) => one.link === link.id);
        if (link && story.state !== "ended" && (!asked || asked.account === account)) return { story, link, asked };
      }
      throw new ApiError("not_found");
    };
    const replace = (story: Kept, replaces: number, players: PlayerList) => {
      if (replaces !== story.players.number || players.number <= replaces) throw new ApiError("conflict");
      story.players = players;
    };
    const admit = (story: Kept, player: string) => {
      const asked = story.asks.find((one) => one.player === player);
      if (!asked) throw new ApiError("not_found");
      if (story.seats.length >= MOST) throw new ApiError("too_large");
      story.asks = story.asks.filter((one) => one !== asked);
      story.links = story.links.filter(({ id }) => id !== asked.link);
      story.seats.push({ account: asked.account, player, handed: [], latest: 0 });
    };
    const hand = (story: Kept, handed: HandedKey[]) => {
      for (const one of handed) story.seats.find(({ player }) => player === one.player)!.handed.push(one);
    };
    const cutOff = (story: Kept, player: string) => {
      if (!story.seats.some((one) => one.player === player)) throw new ApiError("not_found");
      story.seats = story.seats.filter((one) => one.player !== player);
      story.writing.delete(player);
      if (story.state === "open") story.state = "waits_for_host";
      this.tell(story);
    };
    const dropPictures = (story: Kept, which: (one: { record: string; author: string }) => boolean) => {
      for (const [id, one] of story.pictures) if (which(one)) story.pictures.delete(id);
    };
    const erase = (story: Kept, player: string) => {
      dropPictures(story, ({ author }) => author === player);
      for (const one of story.records.values()) {
        if (one.author !== player || one.blob === null || one.removed) continue;
        story.records.set(one.id, { ...one, blob: null, forHost: null, version: one.version + 1, ...next(story, one.only) });
      }
    };
    const next = (story: Kept, only: string | null): { seq: number; hostSeq: number } => {
      if (only === null) return { seq: ++story.seq, hostSeq: 0 };
      const whose = story.seats.find(({ player }) => player === only);
      return { seq: whose ? ++whose.latest : 0, hostSeq: ++story.hostSeq };
    };
    const put = async (story: Kept, mine: Seat, isHost: boolean, one: TogetherWrite) => {
      const known = story.records.get(one.id);
      if (known && known.author !== mine.player && !(isHost && one.removes)) throw new ApiError("forbidden");
      if (known?.removed || (known?.version ?? 0) !== one.base_version) throw new ApiError("conflict");
      if (known && (known.kind !== one.kind || known.only !== one.only)) throw new ApiError("bad_request");
      if (known && known.vault !== null && known.vault !== story.vault && !one.removes) throw new ApiError("forbidden");
      const { seq, hostSeq } = next(story, one.only);
      const place = one.kind === "message" ? story.lastMessage + 1 : 0;
      story.records.set(one.id, {
        id: one.id, kind: one.kind, author: known?.author ?? mine.player, only: one.only, version: one.base_version + 1,
        place: known?.place ?? place, seq, hostSeq, removed: one.removes, hash: await hashOf(one.blob),
        blob: one.blob, forHost: one.for_host, vault: known ? known.vault : one.only === null ? story.vault : null,
      });
      if (one.removes) dropPictures(story, ({ record }) => record === one.id);
      if (one.kind === "message" && !known) story.lastMessage = place;
    };
    const mayWrite = ({ kind, only }: TogetherWrite, mine: Seat, isHost: boolean): boolean => {
      if (kind === "message") return only === null;
      if (kind === "wish") return !isHost && only === null;
      if (kind === "persona" || kind === "yes") return !isHost && only === mine.player;
      if (kind === "story" || kind === "cast") return isHost && only === null;
      return kind !== "closing" && isHost && only !== mine.player;
    };
    const checkVault = async ({ id, only, blob, for_host, removes }: TogetherWrite, story: Kept) => {
      const vault = (removes ? story.records.get(id)?.vault : undefined) ?? story.vault;
      if ((only === null) !== (for_host === null)) throw new ApiError("bad_request");
      if (only === null && (await vaultOf(fromBase64(blob))) !== vault) throw new ApiError("bad_request");
    };

    return {
      list: () =>
        call("list", null, () => ({
          stories: [...this.stories.values()].filter(({ seats }) => seats.some((one) => one.account === account)).map(({ id }) => infoOf(id)),
          asked: [...this.stories.values()].flatMap(({ asks }) => asks.filter((one) => one.account === account).map(({ player }) => player)),
          left: [],
        })),
      start: (what) =>
        call("start", what, () => {
          this.stories.set(what.story, {
            id: what.story,
            host: what.player,
            state: "open",
            vault: what.vault,
            players: what.players,
            seats: [{ account, player: what.player, handed: [], latest: 0 }],
            links: [],
            asks: [],
            records: new Map(),
            pictures: new Map(),
            seq: 0,
            hostSeq: 0,
            lastMessage: 0,
            writing: new Set(),
            goesOn: false,
            tabs: new Map(),
            plays: null,
            listeners: new Set(),
          });
          return infoOf(what.story);
        }),
      changes: (query) =>
        call("changes", query, () => {
          const { story, seat: mine, isHost } = seat(query.story);
          const has = (vault: string | null) => isHost || mine.handed.some((one) => one.vault === vault);
          const all = [...story.records.values()]
            .filter(({ only, vault }) => (query.private ? only !== null && (isHost || only === mine.player) : only === null && has(vault)))
            .map(({ forHost, hostSeq, ...one }): TogetherRecord =>
              query.private && isHost ? { ...one, blob: forHost, seq: hostSeq } : one,
            )
            .filter(({ seq }) => seq > query.since)
            .sort((a, b) => a.seq - b.seq);
          const records = all.slice(0, this.page);
          return {
            records: records.flatMap((one) => this.hide(account, one) ?? []),
            next: all.length > records.length ? records.at(-1)!.seq : null,
            latest: latestOf(story, mine, isHost)[query.private ? "private" : "latest"],
          };
        }),
      write: (batch) =>
        call("write", batch, async () => {
          const { story, seat: mine, isHost } = seat(batch.story);
          const isOpen = story.state === "open" && batch.vault === story.vault;
          if (!isOpen && (story.state === "ended" || !batch.writes.every(({ removes }) => removes))) throw new ApiError("story_closed");
          for (const one of batch.writes) {
            await checkVault(one, story);
            if (!one.removes && !mayWrite(one, mine, isHost)) throw new ApiError("forbidden");
          }
          const isNewMessage = batch.writes.some(({ kind, base_version }) => kind === "message" && base_version === 0);
          if (isNewMessage && batch.seen !== story.lastMessage) throw new ApiError("conflict");
          // All of them or none.
          const before = { records: new Map(story.records), lastMessage: story.lastMessage };
          try {
            for (const one of batch.writes) await put(story, mine, isHost, one);
          } catch (error) {
            Object.assign(story, before);
            throw error;
          }
          this.tell(story);
        }),
      news: ({ story, tab, unseen }, signal) => this.newsFor(() => seat(story), account, signal, tab, unseen),
      doing: (what) =>
        call("doing", what, () => {
          const { story, seat: mine, isHost } = seat(what.story);
          if (what.what === "playing" && !isHost) throw new ApiError("forbidden");
          if (what.what === "playing") story.goesOn = what.on;
          else if (what.on) story.writing.add(mine.player);
          else story.writing.delete(mine.player);
          this.tell(story);
        }),
      report: (message) =>
        call("report", null, () => {
          const isTaken = [...this.stories.values()].some(({ records }) => records.get(message.id)?.blob === message.blob);
          if (!isTaken) throw new ApiError("not_found");
          this.reports.push(message);
        }),
      play: ({ story: id, tab, take }) =>
        call("play", { id, tab, take }, () => {
          const story = asHost(id);
          if (!story.tabs.has(tab)) throw new ApiError("not_found");
          if (story.plays !== null && story.plays !== tab && !take) throw new ApiError("conflict");
          story.plays = tab;
          this.tell(story);
        }),
      newLink: ({ story: id, find_hash, blob }) =>
        call("newLink", { id, find_hash, blob }, () => {
          const link: Link = { id: crypto.randomUUID(), hash: find_hash, blob };
          asHost(id).links.push(link);
          return { id: link.id, last_day: LAST_DAY, used: false };
        }),
      links: (id) =>
        call("links", id, () => {
          const { links, asks } = asHost(id);
          return links.map((one) => ({ id: one.id, last_day: LAST_DAY, used: asks.some(({ link }) => link === one.id) }));
        }),
      stopLink: ({ story: id, id: link }) =>
        call("stopLink", { id, link }, () => {
          const story = asHost(id);
          story.links = story.links.filter((one) => one.id !== link);
          story.asks = story.asks.filter((one) => one.link !== link);
        }),
      openLink: (find) => call("openLink", null, async () => (await linkBy(find)).link.blob),
      ask: ({ find, player, blob }: AskToJoin) =>
        call("ask", { player, blob }, async () => {
          const { story, link, asked } = await linkBy(find);
          if (asked?.player === player) return;
          if (asked || story.seats.some((one) => one.account === account)) throw new ApiError("conflict");
          story.asks.push({ link: link.id, player, blob, account });
          this.tell(story);
        }),
      asks: (id) => call("asks", id, () => asHost(id).asks.map(({ link, player, blob }) => ({ link, player, blob }))),
      refuse: ({ story: id, player }) =>
        call("refuse", { id, player }, () => {
          const story = this.stories.get(id);
          const asked = story?.asks.find((one) => one.player === player);
          const isHost = story?.seats.some((one) => one.account === account && one.player === story.host);
          if (!story || !(isHost || asked?.account === account)) throw new ApiError("not_found");
          // Used up all the same if whoever asked takes it back.
          story.links = story.links.filter((one) => one.id !== asked?.link);
          story.asks = story.asks.filter((one) => one !== asked);
          this.tell(story);
        }),
      letIn: (what) =>
        call("letIn", what, () => {
          const story = asHost(what.story);
          if (story.state !== "open") throw new ApiError("story_closed");
          if (!what.handed.some(({ vault }) => vault === story.vault)) throw new ApiError("bad_request");
          replace(story, what.replaces, what.players);
          admit(story, what.player);
          hand(story, what.handed);
          this.tell(story);
          return infoOf(what.story);
        }),
      newKey: (what) =>
        call("newKey", what, async () => {
          const story = asHost(what.story);
          if (story.state === "ended") throw new ApiError("story_closed");
          if (what.seen !== story.lastMessage) throw new ApiError("conflict");
          const own = story.seats.find((one) => one.account === account)!;
          for (const one of what.closing) {
            await checkVault(one, story);
            await put(story, own, true, one);
          }
          replace(story, what.replaces, what.players);
          if (what.lets_in !== null) admit(story, what.lets_in);
          const others = story.seats.filter(({ player }) => player !== story.host).map(({ player }) => player);
          if (others.sort().join() !== what.handed.map(({ player }) => player).sort().join()) throw new ApiError("conflict");
          hand(story, what.handed);
          Object.assign(story, { vault: what.vault, state: "open", lastMessage: 0 });
          this.tell(story);
          return infoOf(what.story);
        }),
      takeOut: ({ story: id, player }) =>
        call("takeOut", { id, player }, () => {
          const story = asHost(id);
          if (player === story.host) throw new ApiError("forbidden");
          cutOff(story, player);
        }),
      leave: (what) =>
        call("leave", what, () => {
          const { story, seat: mine, isHost } = seat(what.story);
          if (isHost && story.state !== "ended") throw new ApiError("forbidden");
          if (what.erase) erase(story, mine.player);
          cutOff(story, mine.player);
        }),
      erase: ({ story: id, player }) => call("erase", { id, player }, () => erase(seat(id).story, player)),
      putPicture: ({ story: id, id: picture }, record, blob) =>
        call("putPicture", { id, picture, record, blob: toBase64(blob) }, async () => {
          const { story, seat: mine } = seat(id);
          const known = story.records.get(record);
          if (story.state !== "open") throw new ApiError("story_closed");
          if (!known) throw new ApiError("not_found");
          if (known.author !== mine.player) throw new ApiError("forbidden");
          if (known.removed || known.blob === null) throw new ApiError("conflict");
          if (known.only === null && (await vaultOf(blob)) !== story.vault) throw new ApiError("story_closed");
          const there = story.pictures.get(picture);
          if (there && toBase64(there.blob) !== toBase64(blob)) throw new ApiError("conflict");
          story.pictures.set(picture, { record, author: mine.player, blob });
        }),
      getPicture: ({ story: id, id: picture }) =>
        call("getPicture", { id, picture }, () => {
          const { story, seat: mine, isHost } = seat(id);
          const there = story.pictures.get(picture);
          const of = there && story.records.get(there.record);
          const may = of && (of.only === null ? mine.handed.some(({ vault }) => vault === of.vault) : of.only === mine.player);
          if (!there || !(isHost || may)) throw new ApiError("not_found");
          return there.blob;
        }),
      removePicture: ({ story: id, id: picture }) =>
        call("removePicture", { id, picture }, () => {
          const { story, seat: mine, isHost } = seat(id);
          if (isHost || story.pictures.get(picture)?.author === mine.player) story.pictures.delete(picture);
        }),
      end: (id) =>
        call("end", id, () => {
          const story = asHost(id);
          story.state = "ended";
          this.tell(story);
        }),
    };
  }

  private async *newsFor(
    find: () => { story: Kept; seat: Seat; isHost: boolean },
    account: string,
    signal: AbortSignal,
    tab: string,
    unseen: boolean,
  ): AsyncGenerator<TogetherNews> {
    if (this.offline.has(account)) throw new ApiError("offline");
    const { story, seat: mine, isHost } = find();
    let wake = () => {};
    const listener = () => wake();
    story.listeners.add(listener);
    signal.addEventListener("abort", listener);
    if (!unseen) story.tabs.set(tab, mine.player);
    this.tell(story);
    try {
      let last = "";
      while (!signal.aborted) {
        if (this.offline.has(account)) throw new ApiError("offline");
        if (!story.seats.includes(mine)) throw new ApiError("not_found");
        const news: TogetherNews = {
          ...latestOf(story, mine, isHost),
          state: story.state,
          players: story.players.number,
          asks: isHost ? story.asks.length : 0,
          here: [...new Set(story.tabs.values())],
          writing: [...story.writing],
          goes_on: story.goesOn,
          plays: isHost ? story.plays : null,
        };
        const next = JSON.stringify(news);
        const changed = new Promise<void>((done) => (wake = done));
        if (next === last) {
          await changed;
          continue;
        }
        last = next;
        yield news;
      }
    } finally {
      story.listeners.delete(listener);
      story.tabs.delete(tab);
      if (![...story.tabs.values()].includes(mine.player)) story.writing.delete(mine.player);
      if (story.plays === tab) story.plays = null;
      this.tell(story);
    }
  }
}

const latestOf = (story: Kept, mine: Seat, isHost: boolean): Pick<TogetherNews, "latest" | "private"> => ({
  latest: story.seq,
  private: isHost ? story.hostSeq : mine.latest,
});
