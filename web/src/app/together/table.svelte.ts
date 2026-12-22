import type { Audience } from "../../protocol/Audience";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { TogetherState } from "../../protocol/TogetherState";
import { ApiError } from "../data";
import type { Bookmark, HostBook, PlayerBook } from "./book";
import type { Desk } from "./desk";
import type { HostStore, Unanswered } from "./host";
import type { News, Server } from "./parts";
import type { PlayerStore, Trouble } from "./player";
import type { Shared } from "./shared";

/** What a player can ask of the host's browser. */
export type Wish = "stop" | "talk" | { reply: Audience | null } | { nudge: string };

/** Somebody at the table. */
export interface Seated {
  player: string;
  /** Their persona, by the id that it has in this store. */
  persona: string | null;
  name: string;
  host: boolean;
  here: boolean;
  writing: boolean;
}

/** Why nothing goes on. */
export type Waiting = "host away" | "new key" | "ended" | "out";

/** Nobody has been writing for so long before a round begins. */
const QUIET_MS = 5000;
/** The server forgets that somebody writes after a while, so it is told again. */
const STILL_WRITING_MS = 4000;
const NO_LONGER_WRITING_MS = 6000;
/** Rounds in an hour that others set off with the host's AI. */
const MOST_ROUNDS = 60;
const HOUR_MS = 3_600_000;

/**
 * What the playing screen knows about the others beside the story itself. The
 * screen follows it, and it follows the news from the server.
 */
abstract class Table {
  abstract readonly role: "host" | "player";
  people = $state.raw<readonly Seated[]>([]);
  waiting = $state<Waiting>();
  /** The connection to the others is down. What is written here waits. */
  alone = $state(false);
  /** Nobody else is writing, nor was a moment ago. */
  quiet = $state(true);

  protected news: News | undefined;
  protected readonly stop = new AbortController();
  private loud: ReturnType<typeof setTimeout> | undefined;
  private told = 0;
  private silent: ReturnType<typeof setTimeout> | undefined;

  constructor(
    protected readonly shared: Shared,
    protected readonly server: Server,
    /** Names this window for the server, so that only one of the host's plays. */
    readonly window = crypto.randomUUID() as string,
  ) {}

  /** Follows the story until `close`. */
  async follow(): Promise<void> {
    await this.shared.follow((news) => this.hear(news), this.stop.signal, this.window);
  }

  close(): void {
    this.stop.abort();
    clearTimeout(this.loud);
    clearTimeout(this.silent);
    this.shared.close();
  }

  protected hear(news: News | undefined): void {
    this.alone = news === undefined;
    this.news = news;
    const writing = (news?.writing ?? []).some((player) => player !== this.shared.me.player);
    if (writing) {
      clearTimeout(this.loud);
      this.loud = undefined;
      this.quiet = false;
    } else if (!this.quiet) {
      this.loud ??= setTimeout(() => {
        this.loud = undefined;
        this.quiet = true;
      }, QUIET_MS);
    }
    this.look();
  }

  protected abstract look(): void;

  protected waits(state: TogetherState, isHere: (player: string) => boolean): Waiting | undefined {
    if (state === "ended") return "ended";
    if (state === "waits_for_host") return "new key";
    return this.news && !isHere(this.shared.seat.host.player) ? "host away" : undefined;
  }

  /** Somebody types here. Call it on every key. */
  typing(): void {
    clearTimeout(this.silent);
    this.silent = setTimeout(() => this.stopTyping(), NO_LONGER_WRITING_MS);
    if (Date.now() - this.told < STILL_WRITING_MS) return;
    this.told = Date.now();
    this.say(true);
  }

  /** Call it when the message is sent or the field is empty. */
  stopTyping(): void {
    clearTimeout(this.silent);
    if (this.told === 0) return;
    this.told = 0;
    this.say(false);
  }

  private say(writing: boolean): void {
    // Nobody misses it if it does not arrive.
    this.server.writing(this.shared.seat.story, writing).catch((error: unknown) => {
      if (!(error instanceof ApiError)) throw error;
    });
  }
}

export class HostTable extends Table {
  readonly role = "host";
  /** Another window or device plays. */
  elsewhere = $state(false);
  /** AI services that wait for somebody's yes. */
  asked = $state.raw<readonly Unanswered[]>([]);
  /** How many are at the door. */
  knocking = $state(0);
  /** Players whose wishes are not heard, and whose words start no round. */
  paused = $state.raw<ReadonlySet<string>>(new Set());

  private readonly wishes = new Set<(wish: Wish, persona: string) => void>();
  private rounds: number[] = [];
  private mending: Promise<void> | undefined;

  constructor(
    shared: Shared,
    server: Server,
    private readonly store: HostStore,
    private readonly desk: Desk,
    private readonly book: Bookmark<HostBook>,
    window?: string,
  ) {
    super(shared, server, window);
    store.onchange(() => this.look());
  }

  /** Whether this window is the one that plays. */
  get plays(): boolean {
    return !this.elsewhere;
  }

  override async follow(): Promise<void> {
    await this.sit(false);
    await this.forgetWishes();
    await super.follow();
  }

  /** Plays here from now on, and the other window only shows it. */
  async playHere(): Promise<void> {
    await this.sit(true);
    await this.store.meet();
  }

  private async sit(take: boolean): Promise<void> {
    try {
      this.elsewhere = !(await this.server.play(this.shared.seat.story, this.window, take));
    } catch (error) {
      // Without a connection nobody else hears of it anyway.
      if (!(error instanceof ApiError)) throw error;
    }
  }

  protected override hear(news: News | undefined): void {
    const was = this.elsewhere;
    if (news?.plays) this.elsewhere = news.plays !== this.window;
    else if (news && news.plays === null) void this.sit(false).then(() => this.store.kick());
    this.knocking = news?.asks ?? 0;
    if (was && !this.elsewhere) this.store.kick();
    if (news?.state === "waits_for_host" && this.plays) this.mend();
    super.hear(news);
    this.hearWishes();
  }

  /** Somebody left, so the others get a new key. */
  private mend(): void {
    this.mending ??= this.desk
      .mend()
      .then(() => this.store.meet())
      .catch((error: unknown) => {
        // The next news tries again.
        if (!(error instanceof ApiError)) throw error;
      })
      .finally(() => (this.mending = undefined));
  }

  protected look(): void {
    const { news } = this;
    const { people } = this.book.now;
    const { state, me } = this.shared;
    const here = new Set(news?.here);
    const writing = new Set(news?.writing);
    this.people = people
      .filter(({ gone }) => !gone)
      .map(({ player, persona, name }) => ({
        player,
        persona: persona?.id ?? null,
        name: persona?.name ?? name,
        host: false,
        here: here.has(player),
        writing: writing.has(player),
      }));
    this.waiting = this.waits(state, (player) => player === me.player);
    void this.store.unanswered().then((asked) => (this.asked = asked));
  }

  // Wishes

  /** Hands over what the others ask for, each once. */
  onwish(take: (wish: Wish, persona: string) => void): () => void {
    this.wishes.add(take);
    return () => void this.wishes.delete(take);
  }

  /** What was asked for while nobody played would come as a surprise now. */
  private async forgetWishes(): Promise<void> {
    if (!this.plays) return;
    const old = this.shared.all("wish").filter(({ state }) => state === "open");
    await this.done(old.map(({ id, only }) => ({ id, only })));
  }

  private readonly heard = new Set<string>();
  private hearWishes(): void {
    if (!this.plays) return;
    const fresh = this.shared.all("wish").filter(({ id, state }) => state === "open" && !this.heard.has(id));
    if (fresh.length === 0) return;
    for (const { id, author, content } of fresh) {
      this.heard.add(id);
      const person = this.book.now.people.find(({ player, gone }) => player === author && !gone);
      const wish = wishFrom(content);
      if (!person?.persona || !wish || this.paused.has(author)) continue;
      // Stopping costs nothing.
      if (wish !== "stop" && !this.mayStart(author)) continue;
      for (const take of [...this.wishes]) take(wish, person.persona.id);
    }
    void this.done(fresh.map(({ id, only }) => ({ id, only })));
  }

  private async done(wishes: readonly { id: string; only: string | null }[]): Promise<void> {
    try {
      await this.shared.write(wishes.map((one) => ({ kind: "wish", content: undefined, ...one })));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
    }
  }

  /** Whether another round that somebody else set off may begin. Counts it. */
  mayStart(player: string): boolean {
    const since = Date.now() - HOUR_MS;
    this.rounds = this.rounds.filter((at) => at > since);
    if (this.paused.has(player) || this.rounds.length >= MOST_ROUNDS) return false;
    this.rounds.push(Date.now());
    return true;
  }

  pause(player: string, on: boolean): void {
    const next = new Set(this.paused);
    if (on) next.add(player);
    else next.delete(player);
    this.paused = next;
  }

  noLongerAsk(service: ServiceRef): Promise<void> {
    return this.store.noLongerWant(service);
  }
}

export class PlayerTable extends Table {
  readonly role = "player";
  troubles = $state.raw<readonly Trouble[]>([]);

  constructor(
    shared: Shared,
    server: Server,
    readonly store: PlayerStore,
    readonly book: Bookmark<PlayerBook>,
    window?: string,
  ) {
    super(shared, server, window);
    store.subscribe(() => this.look());
  }

  protected look(): void {
    const { news, shared } = this;
    const here = new Set(news?.here);
    const writing = new Set(news?.writing);
    this.people = this.store.cast.flatMap(({ id, player, name }) =>
      player === null || player === shared.me.player || !this.isSeated(player)
        ? []
        : [{ player, persona: id, name, host: player === shared.seat.host.player, here: here.has(player), writing: writing.has(player) }],
    );
    this.waiting = this.waits(shared.state, (player) => here.has(player));
    this.troubles = this.store.troubles;
  }

  private isSeated(player: string): boolean {
    return this.shared.players.players.some(({ id }) => id === player);
  }

  /** Asks the host's browser for something. It may say no without a word. */
  async wish(what: Wish): Promise<void> {
    const { me } = this.shared;
    await this.shared.write([{ kind: "wish", seed: `wish/${crypto.randomUUID()}`, only: me.player, content: what }]);
  }
}

const LONGEST_NUDGE = 500;

/** From a browser that may send anything. */
function wishFrom(given: unknown): Wish | undefined {
  if (given === "stop" || given === "talk") return given;
  if (typeof given !== "object" || given === null) return undefined;
  if ("nudge" in given) {
    const { nudge } = given;
    return typeof nudge === "string" && nudge.trim() && nudge.length <= LONGEST_NUDGE ? { nudge } : undefined;
  }
  if (!("reply" in given)) return undefined;
  const { reply } = given;
  if (reply === null || reply === "narrator") return { reply };
  const isCharacter = typeof reply === "object" && "character" in reply && typeof reply.character === "string";
  return isCharacter ? { reply: { character: reply.character as string } } : undefined;
}
