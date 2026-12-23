import type { Audience } from "../../protocol/Audience";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Doing } from "../../protocol/Doing";
import type { TogetherNews } from "../../protocol/TogetherNews";
import type { TogetherState } from "../../protocol/TogetherState";
import { ApiError } from "../data";
import type { Bookmark, HostBook, PlayerBook } from "./book";
import type { Desk } from "./desk";
import type { HostStore, Unanswered } from "./host";
import type { Server } from "./parts";
import type { PlayerStore, Trouble } from "./player";
import type { Shared } from "./shared";

/** What a player can ask of the host's browser. */
export type Wish =
  | "stop"
  | "talk"
  | { reply: Audience | null }
  | { nudge: string }
  /** They did not come along with this message, by its id in the shared story. */
  | { stay: string };

/** Somebody at the table. */
export interface Seated {
  player: string;
  /** Their persona, by the id that it has in this store. */
  persona: string | null;
  name: string;
  /** What they call themselves. */
  called: string;
  host: boolean;
  here: boolean;
  writing: boolean;
}

/** Why nothing goes on. */
export type Waiting =
  | "host away"
  | "new key"
  /** The server does not give out the newest list of players. */
  | "held back"
  | "ended";

/** Nobody has been writing for so long before a round begins. */
const QUIET_MS = 5000;
/** The server forgets what somebody does after 10 seconds, so it is told again. */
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
  /** What those call themselves who have just left, until the others have a new key. */
  left = $state.raw<readonly string[]>([]);
  /** The connection to the others is down. What is written here waits. */
  alone = $state(false);
  /** The others who are writing, or were a moment ago. */
  private busy = $state.raw<ReadonlySet<string>>(new Set());

  protected news: TogetherNews | undefined;
  protected readonly stop = new AbortController();
  /** Ends one open request so that the next one begins. */
  protected anew = new AbortController();
  /** The others are not told that this person is here, or that they write. */
  protected get unseen(): boolean {
    return false;
  }
  private readonly settling = new Map<string, ReturnType<typeof setTimeout>>();
  private told = 0;
  private silent: ReturnType<typeof setTimeout> | undefined;

  constructor(
    protected readonly shared: Shared,
    protected readonly server: Server,
    /** Names this tab for the server, so that only one of the host's plays. */
    readonly tab = crypto.randomUUID() as string,
  ) {}

  /** Follows the story until `close`. */
  async follow(): Promise<void> {
    do {
      this.anew = new AbortController();
      const until = AbortSignal.any([this.stop.signal, this.anew.signal]);
      await this.shared.follow((news) => this.hear(news), until, { tab: this.tab, unseen: this.unseen });
    } while (this.anew.signal.aborted && !this.stop.signal.aborted);
  }

  /** Ends the open request. The story itself stays open. */
  stopFollowing(): void {
    this.stop.abort();
    for (const timer of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
    clearTimeout(this.silent);
  }

  /** Nobody else is writing, nor was a moment ago. */
  get quiet(): boolean {
    return this.busy.size === 0;
  }

  /** The same for those who play these personas. */
  quietAmong(personas: readonly string[]): boolean {
    if (this.quiet) return true;
    return !this.people.some(({ player, persona }) => persona && personas.includes(persona) && this.busy.has(player));
  }

  close(): void {
    this.stopFollowing();
    this.shared.close();
  }

  protected hear(news: TogetherNews | undefined): void {
    this.alone = news === undefined;
    this.news = news;
    const writing = new Set((news?.writing ?? []).filter((player) => player !== this.shared.player));
    for (const player of writing) {
      clearTimeout(this.settling.get(player));
      this.settling.delete(player);
    }
    for (const player of this.busy) {
      if (writing.has(player) || this.settling.has(player)) continue;
      const settled = () => {
        this.settling.delete(player);
        this.busy = new Set([...this.busy].filter((one) => one !== player));
      };
      this.settling.set(player, setTimeout(settled, QUIET_MS));
    }
    if ([...writing].some((player) => !this.busy.has(player))) this.busy = new Set([...this.busy, ...writing]);
    this.look();
  }

  protected abstract look(): void;

  /** Whether somebody is on the host's last list and no longer there. */
  protected hasLeft(player: string): boolean {
    return this.shared.member(player) !== undefined && !this.shared.info.still_in.includes(player);
  }

  protected waits(state: TogetherState, isHere: (player: string) => boolean): Waiting | undefined {
    if (state === "ended") return "ended";
    if (this.shared.isHeldBack) return "held back";
    if (state === "waits_for_host") return "new key";
    return this.news && !isHere(this.shared.host) ? "host away" : undefined;
  }

  /** Somebody types here. Call it on every key. */
  typing(): void {
    if (this.unseen) return;
    clearTimeout(this.silent);
    this.silent = setTimeout(() => this.stopTyping(), NO_LONGER_WRITING_MS);
    if (Date.now() - this.told < STILL_WRITING_MS) return;
    this.told = Date.now();
    this.say("writing", true);
  }

  /** Call it when the message is sent or the field is empty. */
  stopTyping(): void {
    clearTimeout(this.silent);
    if (this.told === 0) return;
    this.told = 0;
    this.say("writing", false);
  }

  protected say(what: Doing, on: boolean): void {
    // Nobody misses it if it does not arrive.
    this.server.doing({ story: this.shared.seat.story, what, on }).catch((error: unknown) => {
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

  /** The server has said that this tab plays. */
  private seated = false;
  private readonly wishes = new Set<(wish: Wish, persona: string) => void>();
  private rounds: number[] = [];
  private mending: Promise<void> | undefined;

  constructor(
    shared: Shared,
    server: Server,
    private readonly store: HostStore,
    private readonly desk: Desk,
    private readonly book: Bookmark<HostBook>,
    tab?: string,
  ) {
    super(shared, server, tab);
    store.onchange(() => this.look());
  }

  /** Whether this tab is the one that plays. Without a connection the host goes on
   * alone, and the stories come together later. */
  get plays(): boolean {
    return !this.elsewhere && (this.seated || this.alone);
  }

  override stopFollowing(): void {
    super.stopFollowing();
    clearInterval(this.working);
  }

  /** Plays here from now on, and the other window only shows it. */
  async playHere(): Promise<void> {
    await this.sit(true);
    await this.store.meet();
  }

  private async sit(take: boolean): Promise<void> {
    try {
      if (!this.seated) await this.store.freshen();
      await this.server.play({ story: this.shared.seat.story, tab: this.tab, take });
      this.elsewhere = false;
      if (this.seated) return;
      this.seated = true;
      await this.forgetWishes();
      this.store.kick();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // Without a connection nobody else hears of it anyway.
      if (error.code === "conflict") this.elsewhere = true;
    }
  }

  private working: ReturnType<typeof setInterval> | undefined;
  /** The AI writes here, or no longer does. The others see that it goes on. */
  goesOn(on: boolean): void {
    if (on === (this.working !== undefined)) return;
    clearInterval(this.working);
    this.working = on ? setInterval(() => this.say("playing", true), STILL_WRITING_MS) : undefined;
    this.say("playing", on);
  }

  protected override hear(news: TogetherNews | undefined): void {
    if (news?.plays) {
      this.elsewhere = news.plays !== this.tab;
      this.seated = !this.elsewhere;
    } else if (news?.state === "open" || news?.state === "waits_for_host") {
      this.seated = false;
      void this.sit(false);
    }
    this.knocking = news?.asks ?? 0;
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
    const { state, player: own } = this.shared;
    const here = new Set(news?.here);
    const writing = new Set(news?.writing);
    this.people = people
      .filter(({ gone }) => !gone)
      .map(({ player, persona, name }) => ({
        player,
        persona: persona?.id ?? null,
        name: persona?.name ?? name,
        called: name,
        host: false,
        here: here.has(player),
        writing: writing.has(player),
      }));
    this.left = people.filter(({ player, gone }) => !gone && this.hasLeft(player)).map(({ name }) => name);
    this.waiting = this.waits(state, (player) => player === own);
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
    for (const { id } of old) this.heard.add(id);
    await this.done(old.map(({ id }) => id));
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
      if (!person?.persona || !wish) continue;
      // Nobody goes anywhere against their will. The story itself says whether it is too late.
      const stays = typeof wish === "object" && "stay" in wish;
      if (this.paused.has(author) && !stays) continue;
      // Neither that nor stopping costs anything.
      const isFree = wish === "stop" || stays;
      // Somebody has written since, or the server kept it back until now.
      if (!isFree && !this.shared.isAboutNow(id)) continue;
      if (!isFree && !this.mayStart(author)) continue;
      for (const take of [...this.wishes]) take(wish, person.persona.id);
    }
    void this.done(fresh.map(({ id }) => id));
  }

  private async done(wishes: readonly string[]): Promise<void> {
    try {
      await this.shared.write(wishes.map((id) => ({ kind: "wish", id, content: undefined })));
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
  /** The host's AI is writing. */
  goesOn = $state(false);

  constructor(
    shared: Shared,
    server: Server,
    readonly store: PlayerStore,
    readonly book: Bookmark<PlayerBook>,
    tab?: string,
  ) {
    super(shared, server, tab);
    store.subscribe(() => this.look());
  }

  protected look(): void {
    const { news, shared } = this;
    const here = new Set(news?.here);
    const writing = new Set(news?.writing);
    this.people = this.store.cast.flatMap(({ cast: { id, name }, player, called }) =>
      player === null || player === shared.player || !this.isSeated(player)
        ? []
        : [{ player, persona: id, name, called: called ?? name, host: player === shared.host, here: here.has(player), writing: writing.has(player) }],
    );
    this.left = this.store.cast.flatMap(({ cast: { name }, player, called }) =>
      player !== null && this.hasLeft(player) ? [called ?? name] : [],
    );
    this.waiting = this.waits(shared.state, (player) => here.has(player));
    this.troubles = this.store.troubles;
    this.goesOn = news?.goes_on ?? false;
  }

  protected override get unseen(): boolean {
    return this.book.now.unseen;
  }

  /** Whether the others see when this person is here and when they write. */
  async show(on: boolean): Promise<void> {
    if (on === !this.unseen) return;
    this.stopTyping();
    await this.book.change((now) => ({ ...now, unseen: !on }));
    this.anew.abort();
  }

  private isSeated(player: string): boolean {
    return this.shared.info.still_in.includes(player) && this.shared.member(player) !== undefined;
  }

  /** Asks the host's browser for something. It may say no without a word. */
  async wish(what: Wish): Promise<void> {
    await this.shared.write([{ kind: "wish", seed: `wish/${crypto.randomUUID()}`, content: what }]);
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
  if ("stay" in given) return typeof given.stay === "string" ? { stay: given.stay } : undefined;
  if (!("reply" in given)) return undefined;
  const { reply } = given;
  if (reply === null || reply === "narrator") return { reply };
  const isCharacter = typeof reply === "object" && "character" in reply && typeof reply.character === "string";
  return isCharacter ? { reply: { character: reply.character as string } } : undefined;
}
