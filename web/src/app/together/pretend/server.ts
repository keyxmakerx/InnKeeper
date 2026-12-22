import type { AskToJoin } from "../../../protocol/AskToJoin";
import type { HandedKey } from "../../../protocol/HandedKey";
import type { JoinAsk } from "../../../protocol/JoinAsk";
import type { PlayerList } from "../../../protocol/PlayerList";
import type { TogetherState } from "../../../protocol/TogetherState";
import { ApiError } from "../../data";
import { fromBase64 } from "../../vault";
import type { Info, News, Server, WireRecord } from "../parts";
import { findHash, pretendKeys } from "./keys";

interface Seat {
  account: string;
  player: string;
  handed: HandedKey[];
}

interface Link {
  id: string;
  hash: string;
  blob: string;
  used: boolean;
  stopped: boolean;
}

interface Kept {
  id: string;
  host: string;
  state: TogetherState;
  vault: string;
  players: PlayerList;
  seats: Seat[];
  links: Link[];
  asks: (JoinAsk & { account: string })[];
  left: string[];
  /** Newest state of each, by id. */
  records: Map<string, WireRecord>;
  seq: number;
  writing: Set<string>;
  here: Map<string, number>;
  plays: string | null;
  listeners: Set<() => void>;
}

const LAST_DAY = Math.floor(Date.now() / 86_400_000) * 86_400 + 7 * 86_400;
const MOST = 6;

/**
 * Stands in for the server in tests, with everybody's story in one place. It
 * keeps the rules that the real one keeps, and tests may change what is in it,
 * as somebody who runs a server could.
 */
export class PretendServer {
  readonly stories = new Map<string, Kept>();
  /** Everything that was ever sent, for looking through. */
  readonly sent: { account: string; call: string; what: unknown }[] = [];
  /** Accounts whose connection is down. */
  readonly offline = new Set<string>();
  /** Everything that an account was ever given. */
  readonly given: { account: string; what: unknown }[] = [];
  /** Changes that an account is not told of. */
  hide: (account: string, record: WireRecord) => WireRecord | undefined = (_account, record) => record;

  constructor(private readonly page = 3) {}

  tell(story: Kept): void {
    for (const listener of [...story.listeners]) listener();
  }

  as(account: string): Server {
    const call = <T>(name: string, what: unknown, answer: () => T): Promise<T> =>
      Promise.resolve().then(() => {
        if (this.offline.has(account)) throw new ApiError("offline");
        this.sent.push({ account, call: name, what: structuredClone(what) });
        const given = structuredClone(answer());
        this.given.push({ account, what: given });
        return given;
      });
    const seat = (id: string): { story: Kept; seat: Seat; isHost: boolean } => {
      const story = this.stories.get(id);
      const mine = story?.seats.find((one) => one.account === account);
      if (!story || !mine) throw new ApiError("not_found");
      return { story, seat: mine, isHost: mine.player === story.host };
    };
    const asHost = (id: string): Kept => {
      const { story, isHost } = seat(id);
      if (!isHost) throw new ApiError("not_found");
      return story;
    };
    const infoOf = (id: string): Info => {
      const { story, seat: mine, isHost } = seat(id);
      return {
        story: story.id,
        player: mine.player,
        host: story.host,
        state: story.state,
        vault: story.vault,
        players: story.players,
        handed: mine.handed,
        last_day: story.state === "ended" ? LAST_DAY : null,
        ...(isHost && { left: story.left }),
      };
    };
    const linkBy = (find: string) => {
      const hash = findHash(find);
      for (const story of this.stories.values()) {
        const link = story.links.find((one) => one.hash === hash && !one.used && !one.stopped);
        if (link) return { story, link };
      }
      throw new ApiError("not_found");
    };
    /** The host's list has to follow the one that is there. */
    const replace = (story: Kept, players: PlayerList) => {
      if (players.number <= story.players.number) throw new ApiError("conflict");
      story.players = players;
    };
    const hand = (story: Kept, handed: HandedKey[]) => {
      for (const one of handed) story.seats.find(({ player }) => player === one.player)?.handed.push(one);
    };
    const cutOff = (story: Kept, player: string) => {
      story.seats = story.seats.filter((one) => one.player !== player);
      story.writing.delete(player);
      story.left.push(player);
      if (story.state === "open") story.state = "waits_for_host";
      this.tell(story);
    };

    return {
      list: () =>
        call("list", null, () =>
          [...this.stories.values()].filter(({ seats }) => seats.some((one) => one.account === account)).map(({ id }) => infoOf(id)),
        ),
      start: (what) =>
        call("start", what, () => {
          this.stories.set(what.story, {
            id: what.story,
            host: what.player,
            state: "open",
            vault: what.vault,
            players: what.players,
            seats: [{ account, player: what.player, handed: [] }],
            links: [],
            asks: [],
            left: [],
            records: new Map(),
            seq: 0,
            writing: new Set(),
            here: new Map(),
            plays: null,
            listeners: new Set(),
          });
          return infoOf(what.story);
        }),
      changes: (id, since) =>
        call("changes", { id, since }, () => {
          const { story, seat: mine, isHost } = seat(id);
          const all = [...story.records.values()]
            .filter(({ seq, only }) => seq > since && (only === null || isHost || only === mine.player))
            .sort((a, b) => a.seq - b.seq);
          const records = all.slice(0, this.page);
          return {
            records: records.flatMap((one) => this.hide(account, one) ?? []),
            next: all.length > records.length ? records.at(-1)!.seq : null,
            // Nobody learns that there is something for somebody else alone.
            latest: Math.max(since, all.at(-1)?.seq ?? 0),
          };
        }),
      write: (batch) =>
        call("write", batch, () => {
          const { story, seat: mine, isHost } = seat(batch.story);
          if (story.state !== "open") throw new ApiError("conflict");
          const newest = Math.max(0, ...[...story.records.values()].filter(({ kind }) => kind === "message").map(({ place }) => place));
          const isNewMessage = batch.writes.some(({ kind, base_version }) => kind === "message" && base_version === 0);
          if (isNewMessage && newest > batch.seen) throw new ApiError("conflict");
          for (const one of batch.writes) {
            const known = story.records.get(one.id);
            if ((known?.version ?? 0) !== one.base_version) throw new ApiError("conflict");
            const vault = one.only === null && one.blob ? pretendKeys.vaultOf(fromBase64(one.blob)) : story.vault;
            if (vault !== story.vault) throw new ApiError("conflict");
            if (!isHost && !["message", "persona", "wish"].includes(one.kind)) throw new ApiError("forbidden");
            if (known && !isHost && known.author !== mine.player) throw new ApiError("forbidden");
          }
          const written = batch.writes.map((one): WireRecord => {
            const known = story.records.get(one.id);
            const seq = ++story.seq;
            return {
              id: one.id,
              kind: one.kind,
              only: one.only,
              author: known?.author ?? mine.player,
              version: one.base_version + 1,
              seq,
              place: known?.place ?? seq,
              blob: one.blob,
            };
          });
          for (const one of written) story.records.set(one.id, one);
          this.tell(story);
          return written;
        }),
      news: (id, signal, window) => this.newsFor(() => seat(id), account, signal, window),
      writing: (id, writing) =>
        call("writing", { id, writing }, () => {
          const { story, seat: mine } = seat(id);
          if (writing) story.writing.add(mine.player);
          else story.writing.delete(mine.player);
          this.tell(story);
        }),
      play: (id, window, take) =>
        call("play", { id, window, take }, () => {
          const story = asHost(id);
          if (story.plays === null || take) story.plays = window;
          this.tell(story);
          return story.plays === window;
        }),
      newLink: ({ story: id, find_hash, blob }) =>
        call("newLink", { id, find_hash, blob }, () => {
          const link: Link = { id: crypto.randomUUID(), hash: find_hash, blob, used: false, stopped: false };
          asHost(id).links.push(link);
          return { id: link.id, last_day: LAST_DAY, used: false };
        }),
      links: (id) =>
        call("links", id, () =>
          asHost(id).links.filter(({ stopped }) => !stopped).map((one) => ({ id: one.id, last_day: LAST_DAY, used: one.used })),
        ),
      stopLink: (id, link) =>
        call("stopLink", { id, link }, () => {
          for (const one of asHost(id).links) if (one.id === link) one.stopped = true;
        }),
      openLink: (find) => call("openLink", null, () => linkBy(find).link.blob),
      ask: ({ find, player, blob }: AskToJoin) =>
        call("ask", { player, blob }, () => {
          const { story, link } = linkBy(find);
          if (story.state === "ended") throw new ApiError("not_found");
          if (story.seats.some((one) => one.account === account)) throw new ApiError("conflict");
          link.used = true;
          story.asks.push({ link: link.id, player, blob, account });
          this.tell(story);
        }),
      asks: (id) =>
        call("asks", id, () => asHost(id).asks.map(({ link, player, blob }) => ({ link, player, blob }))),
      refuse: (id, player) =>
        call("refuse", { id, player }, () => {
          const story = asHost(id);
          story.asks = story.asks.filter((one) => one.player !== player);
          this.tell(story);
        }),
      letIn: (what) =>
        call("letIn", what, () => {
          const story = asHost(what.story);
          const asked = story.asks.find((one) => one.player === what.player);
          if (!asked || story.state !== "open") throw new ApiError("not_found");
          if (story.seats.length >= MOST) throw new ApiError("too_large");
          replace(story, what.players);
          story.asks = story.asks.filter((one) => one !== asked);
          story.seats.push({ account: asked.account, player: asked.player, handed: [] });
          hand(story, what.handed);
          this.tell(story);
          return infoOf(what.story);
        }),
      takeOut: (id, player) =>
        call("takeOut", { id, player }, () => {
          const story = asHost(id);
          if (player === story.host) throw new ApiError("forbidden");
          cutOff(story, player);
        }),
      leave: (id, forget) =>
        call("leave", { id, forget }, () => {
          const { story, seat: mine, isHost } = seat(id);
          if (isHost) throw new ApiError("forbidden");
          if (forget) {
            for (const one of story.records.values()) {
              if (one.author !== mine.player || one.blob === null) continue;
              story.records.set(one.id, { ...one, blob: null, version: one.version + 1, seq: ++story.seq });
            }
          }
          cutOff(story, mine.player);
        }),
      newKey: (what) =>
        call("newKey", what, () => {
          const story = asHost(what.story);
          if (story.state === "ended") throw new ApiError("not_found");
          replace(story, what.players);
          story.vault = what.vault;
          story.state = "open";
          story.left = [];
          hand(story, what.handed);
          this.tell(story);
          return infoOf(what.story);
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
    window?: string,
  ): AsyncGenerator<News> {
    if (this.offline.has(account)) throw new ApiError("offline");
    const { story, seat: mine, isHost } = find();
    let wake = () => {};
    const listener = () => wake();
    story.listeners.add(listener);
    signal.addEventListener("abort", listener);
    story.here.set(mine.player, (story.here.get(mine.player) ?? 0) + 1);
    this.tell(story);
    try {
      let last = "";
      while (!signal.aborted) {
        if (this.offline.has(account)) throw new ApiError("offline");
        if (!story.seats.includes(mine)) throw new ApiError("not_found");
        const news: News = {
          latest: Math.max(0, ...[...story.records.values()].filter(({ only }) => only === null || isHost || only === mine.player).map(({ seq }) => seq)),
          state: story.state,
          players: story.players.number,
          asks: isHost ? story.asks.length : 0,
          here: [...story.here.keys()],
          writing: [...story.writing],
          ...(isHost && { plays: story.plays }),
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
      const left = (story.here.get(mine.player) ?? 1) - 1;
      if (left > 0) story.here.set(mine.player, left);
      else story.here.delete(mine.player);
      story.writing.delete(mine.player);
      if (window !== undefined && story.plays === window) story.plays = null;
      this.tell(story);
    }
  }
}
