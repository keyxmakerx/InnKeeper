import { EngineError, estimateTokens, leftOut, leftOutOfEach } from "../../engine";
import { RoleplayMemory } from "../../engine/memory";
import type { MapMemory } from "../../engine/types/MapMemory";
import type { MemoryAction } from "../../engine/types/MemoryAction";
import type { MemoryAsked } from "../../engine/types/MemoryAsked";
import type { MemoryPiece } from "../../engine/types/MemoryPiece";
import type { MemoryReader } from "../../engine/types/MemoryReader";
import type { MemoryTouched } from "../../engine/types/MemoryTouched";
import type { Roleplay } from "../../engine/types/Roleplay";
import type { Same } from "../../engine/types/Same";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { SkippedRound } from "../../engine/types/SkippedRound";
import type { Window } from "../../engine/types/Window";
import type { Audience } from "../../protocol/Audience";
import type { MemoryUse } from "../../protocol/MemoryUse";
import type { ModelRef } from "../../protocol/ModelRef";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { AiError, askAgain, checkWorks, explain, lasts, type stream } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { isAtHome } from "../chat/athome";
import { backgroundModel, mayRead, NOT_THERE, SMALL_CONTEXT, stillStuck, type Stuck, tryOf, wantedInBackground } from "../chat/models";
import { printOfRound } from "../chat/rounds";
import { calledIn, hereIn, type Moment, peopleIn } from "../chat/scene";
import {
  askWhatChanged,
  bringLoreUpToDate,
  type Compare,
  type Compared,
  keepLoreInStep,
  mayCompare,
  type NotShorter,
  shortenOne,
  standing,
  tellingAll,
  whoWouldLearn,
} from "../chat/scribe";
import type { Story } from "../chat/story.svelte";
import type { Change, Data, Item } from "../data";
import type { Unreadable } from "./keeping";
import { forMemory, takeIn } from "./stored";
import { startWorker } from "../workers";
import { Meaning } from "./meaning/meaning";

/** The most of a model's context that one request fills. Small models lose
 * their way in more. */
const MOST_ASKED = 8_000;
/** Enough for what one round brings. */
export const MOST_REMEMBERED = 2_000;
/** The newest messages wait, because they are the ones most often rewritten. */
const LEAVE = 4;
/** Old summaries that are joined after one round, so that it ends. */
const MOST_JOINED = 3;
/** Rounds that went wrong and are read once more by themselves after one that did not. */
const MOST_LOOKS = 2;

/** Rough, for telling the user beforehand: what one request carries of the story, and
 * what it needs besides, with its answer. */
const MOST_TEXT = 6_000;
const EACH_REQUEST = 2_500;
const EACH_MESSAGE = 10;
/** For a yes or a no, and for a model that thinks before it. */
export const MOST_COMPARED = 501;

interface Answered {
  text: string;
  /** It ended at the most that an answer may have. */
  isCut?: boolean;
}

/** What came of an answer. One that is cut can do with fewer messages. */
type Came = "taken" | "cut" | "unusable" | "stop";
const isUseless = (came: Came): boolean => came === "cut" || came === "unusable";

/** The engine takes no more tries at the same messages. Each asks about half as many. */
const TRIES = 3;

interface How {
  on: boolean;
  /** How many of the oldest messages do not wait for a full round. */
  leftOut: number;
  /** The user wants everything read once more that went wrong. */
  all?: boolean;
}

interface Options {
  data: Data;
  story: Story;
  models: () => readonly Choice[];
  fallback: () => ModelRef | null;
  /** What the user picked for this work in all stories. */
  background?: () => ModelRef | null;
  stream: typeof stream;
  /** Whether a reply would have to wait for a request now. */
  busy?: () => boolean;
  /** Asks a model that only chooses whether lore is still right, if there is one. */
  compare?: Compare;
  /** Whether a reply is being written now. */
  writing?: () => boolean;
  /** Whether others may have written some of the story. */
  isByOthers?: () => Promise<boolean>;
}

/** For a page that only shows and changes memories. */
export const WITHOUT_AI = {
  models: () => [],
  fallback: () => null,
  stream: () => {
    throw new Error("no AI here");
  },
} satisfies Partial<Options>;

/**
 * The automatic memory of the open story. Has an AI read what is new now and
 * then, keeps what it finds as records below the story, and gives each voice
 * what it remembers for its next reply.
 */
export class StoryMemory {
  reading = $state(false);
  /** Why something was not remembered or not saved. Never quotes the story. */
  problem = $state<string>();

  /** Stored records that cannot be read, and whether each is damaged for good. */
  private unread = $state.raw<ReadonlyMap<string, boolean>>(new Map());
  get unreadable(): Unreadable {
    const damaged = [...this.unread.values()].filter(Boolean).length;
    return { damaged, others: this.unread.size - damaged };
  }

  /** Why nothing is read until somebody does something about it. */
  get waits(): string | undefined {
    const { story, models, fallback, background } = this.options;
    const { saved } = story;
    if (!saved || !this.stuck) return undefined;
    const own = wantedInBackground(saved, background?.());
    return stillStuck(this.stuck, own ?? backgroundModel(saved, models(), fallback())?.ref);
  }
  private stuck = $state.raw<Stuck>();

  private wanted = $state.raw<Choice>();
  private core: RoleplayMemory | undefined;
  private known: readonly SavedMessage[] = [];
  private personas = "";
  /** Goes up with everything that changes what is remembered. */
  private version = $state(0);
  /** Messages that no longer fitted in the last prompt. */
  private leftOut = 0;
  /** Tokens for memories in a character's prompt, once one was made. */
  private room: number | undefined;
  /** Everything that another device remembered is here. */
  private whole = false;
  /** Changes to the core and the store, one after another. */
  private changes: Promise<unknown> = Promise.resolve();
  /** Rounds, one after another. */
  private rounds: Promise<void> = Promise.resolve();
  private readonly stopping = new AbortController();
  /** The request that is on its way. */
  private round: AbortController | undefined;
  /** The model that made no sense last, and how long the story was. It rests until a round
   * of messages is new, or somebody asks for it. */
  private resting: { by: string; since: number } | undefined;
  /** How often in a row a request was ended for a reply. */
  private interrupted = 0;
  private unsubscribe: (() => void) | undefined;
  /** Rounds whose memories were not compared with the lore yet. */
  private fresh: string[] = [];
  /** Events that ended since the story was opened, to ask what they have changed. */
  private ended: string[] = [];
  /** Old summaries that were joined, as they were sent. Never asked about again, or
   * joining that counts for nothing would be paid for with every reply. */
  private readonly joined = new Set<string>();
  private readonly notShorter: NotShorter = new Set();
  /** Compares messages by their meaning, once the story no longer fits its prompt. */
  private meaning: Meaning | undefined;

  constructor(private readonly options: Options) {
    options.story.memories = (branch) => this.current(branch)?.shown() ?? [];
  }

  /** Loads what is remembered. Call it once the story is open. */
  async open(): Promise<void> {
    const { data, story } = this.options;
    if (this.isClosed || this.core) return;
    this.core = new RoleplayMemory();
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
    await this.inTurn(async () => {
      const items = await data.list("memory", story.id);
      if (this.isClosed) return;
      this.put(items);
      this.changed();
    });
  }

  close(): void {
    this.stopping.abort();
    this.unsubscribe?.();
    this.meaning?.close();
    this.meaning = undefined;
    this.core?.close();
    this.core = undefined;
    this.known = [];
    this.unread = new Map();
    this.wanted = this.problem = this.stuck = undefined;
    this.reading = false;
    this.fresh = [];
    this.ended = [];
    this.notShorter.clear();
    this.joined.clear();
    this.version += 1;
  }

  /** Something is remembered that was not, or the other way round. */
  private changed(): void {
    this.version += 1;
    this.options.story.lookAgain();
  }

  /** An AI service that would have to be allowed first. Nothing was sent to it. */
  get asking(): Choice | undefined {
    const { wanted } = this;
    const { saved } = this.options.story;
    return wanted && saved && !mayRead(saved, wanted.ref) ? wanted : undefined;
  }

  private get isClosed(): boolean {
    return this.stopping.signal.aborted;
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.changes.then(task);
    this.changes = result.catch(() => undefined);
    return result;
  }

  /** What another tab or device changed, and our own changes, which are the
   * same as what is here already. */
  private heard(changes: readonly Change[]): void {
    const { data, story } = this.options;
    if (data.problem === "closed") return this.close();
    const ids = changes
      .filter(({ collection, parent }) => collection === "memory" && parent === story.id)
      .map(({ id }) => id);
    if (ids.length > 0) void this.inTurn(() => this.reload(ids));
  }

  /** Makes these records in the core what they are in the store. */
  private async reload(ids: readonly string[]): Promise<void> {
    for (const id of new Set(ids)) {
      const item = await this.options.data.get(id);
      if (this.isClosed) return;
      if (item) this.put([item]);
      else {
        this.core?.takeOut([id]);
        this.unread = new Map([...this.unread].filter(([one]) => one !== id));
      }
    }
    if (this.core) this.meaning?.learn(this.core.comparable());
    this.changed();
  }

  private put(items: readonly Item[]): void {
    if (!this.core) return;
    const unread = new Map(this.unread);
    for (const { id } of items) unread.delete(id);
    // Nothing that was altered may reach an AI, not even what it last said.
    for (const { id, state } of takeIn(this.core, items)) unread.set(id, state === "damaged");
    this.unread = unread;
  }

  /** Deletes the damaged records for good. What is only from a newer InnKeeper, or
   * locked, can be read again one day and stays. */
  async dropDamaged(): Promise<boolean> {
    return this.inTurn(async () => {
      const { data } = this.options;
      const ids = [...this.unread].flatMap(([id, isDamaged]) => (isDamaged ? [id] : []));
      let all = true;
      try {
        for (const id of ids) {
          // It can have been stored anew by another device.
          if ((await data.get(id))?.state === "damaged" && !this.isClosed) await data.remove(id);
        }
        this.problem = undefined;
      } catch {
        all = false;
        if (!this.isClosed) this.problem = "Not everything could be deleted. Try again in a moment.";
      }
      if (!this.isClosed) await this.reload(ids);
      return all && !this.isClosed;
    });
  }

  /** The engine's memory, brought up to the story as it stands. */
  private current(branch: readonly SavedMessage[] = this.options.story.told): RoleplayMemory | undefined {
    const { roleplay } = this.options.story;
    if (!this.core || !roleplay) return undefined;
    const ids = roleplay.personas.map(({ id }) => id);
    const isNew = this.personas !== ids.join();
    if (this.known !== branch || isNew) {
      const same = branch.findIndex((message, at) => message !== this.known[at]);
      const from = same < 0 ? branch.length : same;
      if (from < branch.length || branch.length !== this.known.length || isNew) {
        this.core.setChat(from, branch.slice(from).map(forMemory), ids);
        // What was hidden or changed is forgotten here. Before that it counts
        // for nothing, because it belongs to the old text.
        this.meaning?.learn(this.core.comparable());
      }
      this.personas = ids.join();
      this.known = branch;
    }
    return this.core;
  }

  /** The people and the lore of the story. What is a spoiler by its very name is
   * left out, because names count as known to everyone. */
  private pieces(from: Partial<Pick<Moment, "roleplay">> & Pick<Moment, "pieces" | "books"> = this.options.story): MemoryPiece[] {
    const { roleplay: saved, pieces, books } = from;
    if (!saved) return [];
    const importanceOf = (id: string) => saved.adjusted.find((one) => one.piece === id)?.importance;
    const lore = books.flatMap((book) => book.pieces);
    return [...peopleIn(from), ...lore]
      .filter(({ spoiler }) => !spoiler)
      .map((piece) => {
        const { id } = piece;
        const name = calledIn(pieces, id) ?? piece.name;
        const other_names = piece.name === name ? [] : [piece.name];
        const by_player = saved.personas.some((one) => one.id === id && one.kind === "player");
        const importance = importanceOf(id) ?? piece.importance;
        return { id, name, other_names, nicknames: piece.nicknames ?? [], importance, by_player };
      });
  }

  /** Everybody who takes part now, wherever they are. */
  private get here(): string[] {
    const { roleplay } = this.options.story;
    return roleplay ? [...hereIn(roleplay), ...roleplay.elsewhere.flatMap(({ people }) => people)] : [];
  }

  // For a reply

  /**
   * Finds out what the newest messages ask for, so that `fill` can look for its
   * meaning. A reply hardly waits for it: a quarter of a second at the most, and
   * not at all while the whole story fits its prompt.
   */
  async prepare(voice: Audience, moment: Moment): Promise<void> {
    const { roleplay, whole, same } = moment;
    const core = this.meaning && this.current(whole);
    if (!core) return;
    const left_out = leftOut(roleplay, whole, voice);
    await this.meaning?.ask(core.asks(readerFor(voice, same), left_out));
  }

  /** Goes on comparing the story as it is now, or stops where that is not wanted. */
  private compare(core: RoleplayMemory): void {
    if (this.options.story.saved?.memory.by_meaning && !savesData()) {
      const { writing = () => false } = this.options;
      this.meaning ??= new Meaning({ start: () => startWorker("meaning"), busy: writing });
      this.meaning.learn(core.comparable());
    } else {
      this.meaning?.close();
      this.meaning = undefined;
    }
  }

  /**
   * Gives a scene what this voice remembers, and old messages that it heard and
   * that fit the moment, as things stood then. While the group is at several places,
   * nothing that only the others heard.
   */
  fill(scene: Roleplay, voice: Audience, window: Window, moment: Moment): void {
    const { roleplay, whole } = moment;
    const core = this.current(whole);
    if (!core) return;
    const reader = readerFor(voice, moment.same);
    const history_from = window.first_line ?? 0;
    if (typeof voice === "object") this.room = window.memories;
    const left_out = leftOut(roleplay, whole, voice);
    const stage = hereIn(roleplay);
    const wanted = { reader, pieces: this.pieces(moment), stage, history_from, left_out };
    scene.memories = core.choose(wanted, window.memories).map(({ text }) => text);
    scene.passages = [];
    if (window.passages === 0) return;
    if (history_from > 0) this.compare(core);
    const alike = this.meaning?.alike(core.asks(reader, left_out)) ?? [];
    scene.passages = core.recall(wanted, alike, window.passages);
  }

  /** What was left out of a prompt is read soon, before it is forgotten. */
  sent(firstLine: number | null): void {
    this.leftOut = firstLine ?? 0;
  }

  // Reading the story

  /** Ends the request that is on its way. A reply goes first. That is not a failed
   * try, and its messages wait. */
  interrupt(): void {
    this.round?.abort();
  }

  /** Reads what is new, if enough has come together. */
  read(): Promise<void> {
    return this.go(() => ({ on: this.options.story.saved!.memory.on, leftOut: this.leftOut }));
  }

  /** Reads everything that is new right now, also while it does not by itself, and once
   * more what went wrong. */
  remember(): Promise<void> {
    askAgain();
    return this.go(() => ({ on: true, leftOut: this.options.story.branch.length, all: true }));
  }

  /** About how many tokens it takes to read once more what went wrong. */
  lookCosts(): number {
    void this.version;
    const { told } = this.options.story;
    const looks = this.current()?.worthAnotherLook(null) ?? [];
    return looks.reduce((all, { from, to }) => all + wordsIn(told.slice(from, to)) + EACH_REQUEST, 0);
  }

  /** The user agreed that this AI service reads the story. */
  async allow(): Promise<void> {
    const { asking } = this;
    if (asking && (await this.options.story.allow(asking.ref))) {
      await this.read();
    }
  }

  /** Whether messages that nobody has read no longer fit in the prompt, and an
   * AI may read them. */
  get isBehind(): boolean {
    const { story, models, fallback, background } = this.options;
    const { saved } = story;
    const model = saved && backgroundModel(saved, models(), fallback(), background?.());
    return model !== undefined && !story.unsure && mayRead(saved!, model.ref) && !this.rests(model) && this.forgotten() !== undefined;
  }

  /** What the engine needs to say which messages are next. */
  private settings({ every, skips_imported }: MemoryUse, on: boolean) {
    return { on, every, leave: LEAVE, begin: skips_imported ? this.imported() : 0 };
  }

  /** How many messages at the start of the branch came from a file. */
  private imported(): number {
    return this.options.story.branch.findLastIndex(({ present }) => present === "unknown") + 1;
  }

  oldPart(): { messages: number; requests: number; tokens: number } | undefined {
    const { saved, branch } = this.options.story;
    if (!saved?.memory.skips_imported) return undefined;
    const old = branch.slice(0, this.imported()).filter(({ hidden }) => !hidden);
    if (old.length === 0) return undefined;
    const words = wordsIn(old);
    const requests = Math.ceil(Math.max(old.length / saved.memory.every, words / MOST_TEXT));
    return { messages: old.length, requests, tokens: Math.ceil((words + requests * EACH_REQUEST) / 1000) * 1000 };
  }

  /** The first of those messages, as many as one round reads. */
  private forgotten(): [from: number, to: number] | undefined {
    const { memory } = this.options.story.saved ?? {};
    if (!memory) return undefined;
    const due = this.current()?.due(this.settings(memory, memory.on), this.leftOut);
    return due && due[0] < this.leftOut ? due : undefined;
  }

  /** Has one round of them read, although a reply is waiting for it. */
  catchUp(signal: AbortSignal): Promise<void> {
    return this.inRound(async () => {
      if (signal.aborted || !(await this.isWhole())) return;
      const due = this.forgotten();
      if (!due || signal.aborted) return;
      const run = crypto.randomUUID();
      const answered = await this.ask(
        (core, tokens) => core.ask(run, due, this.pieces(), tokens, 0),
        signal,
      );
      if (typeof answered !== "object") return;
      if (isUseless(await this.take(run, answered))) this.rest(tryOf(this.wanted!.ref));
    });
  }

  private rest(by: string): void {
    this.resting = { by, since: this.known.length };
  }

  private rests({ ref }: Choice): boolean {
    const { resting } = this;
    const every = this.options.story.saved?.memory.every ?? 0;
    const { length } = this.options.story.told;
    // A shorter story is another version of it, or something was taken back.
    return resting !== undefined && resting.by === tryOf(ref) && Math.abs(length - resting.since) < every;
  }

  /** Whether this model gave up on the message before that one, or on the last that it read. */
  private hasFailedBefore(at: number, by: string): boolean {
    if (this.resting?.by === by) return true;
    const core = this.current();
    const before = this.known[at - 1]?.id;
    if (!core || before === undefined) return false;
    const untried = new Set(core.worthAnotherLook(by).map(({ run }) => run));
    return core.skipped().some(({ run, messages }) => !untried.has(run) && messages.includes(before));
  }

  private go(how: () => How): Promise<void> {
    return this.inRound(() => this.readAll(how));
  }

  private inRound(work: () => Promise<void>): Promise<void> {
    this.rounds = this.rounds.then(async () => {
      if (this.isClosed || !this.options.story.saved) return;
      try {
        await work();
      } catch (error) {
        if (lasts(error) && this.wanted && !this.isClosed) {
          this.stuck = { ref: this.wanted.ref, why: explain(error) };
        }
        // A service that cannot be reached, or that is not allowed any more.
        // The messages wait for the next round.
      } finally {
        this.reading = false;
      }
    });
    return this.rounds;
  }

  private async readAll(how: () => How): Promise<void> {
    const { story } = this.options;
    let tries = 0;
    /** Nothing made sense so far, or since the last part that was given up. */
    let isInVain = true;
    const done = new Set<string>();
    /** Skipped just now, so nobody pays for another try at once. */
    const skippedNow = new Set<string>();
    for (;;) {
      const use = story.saved?.memory;
      if (!use) return;
      const { on, leftOut, all } = how();
      const reader = this.asked();
      if (reader && !all && this.rests(reader)) return;
      const due = this.current()?.due(this.settings(use, on), leftOut);
      if (!due) break;
      const round = printOfRound(this.known, ...due);
      if (done.has(round)) break;
      if (!(await this.isWhole())) return;
      const run = crypto.randomUUID();
      const answered = await this.ask((core, tokens) =>
        core.ask(run, due, this.pieces(), tokens, tries),
      );
      if (answered === "stop") return;
      if (answered === "nothing") return;
      const by = tryOf(this.wanted!.ref);
      const came = await this.take(run, answered);
      if (came === "stop") return;
      if (came === "taken") {
        done.add(round);
        tries = 0;
        isInVain = false;
        this.resting = undefined;
        continue;
      }
      if (!all && isInVain && this.hasFailedBefore(due[0], by)) return this.rest(by);
      // Fewer messages help an answer that was cut off. Any other gets one more try, at the
      // fewest, and that is the last one that the engine lets go.
      if (tries < TRIES - 1) {
        tries = came === "cut" ? tries + 1 : TRIES - 1;
        continue;
      }
      // These stay marked as not read.
      if (!(await this.change((core) => core.skip(run, by)))) return;
      // It would go on like that through the whole story, and each request is paid for.
      if (isInVain) return this.rest(by);
      skippedNow.add(run);
      done.add(round);
      tries = 0;
      isInVain = true;
    }
    const { on, all } = how();
    if (on && !(await this.lookAgain(skippedNow, all))) return;
    await this.join();
    await this.tidy();
  }

  /** Reads once more what no answer made sense about, each part once for each model. With
   * `all`, for the user, whoever has tried it, and also what may be out of date. False if
   * nothing more may be asked now. */
  private async lookAgain(except: ReadonlySet<string>, all = false): Promise<boolean> {
    const first = this.asked();
    if (!first) return true;
    const by = tryOf(first.ref);
    const found = this.current()?.worthAnotherLook(all ? null : by) ?? [];
    const looks = found.filter(({ run }) => !except.has(run));
    let inVain = 0;
    for (const { run: old } of all ? looks : looks.slice(0, MOST_LOOKS)) {
      // Whoever asked for all of them does not want to pay for nothing either.
      if (inVain === MOST_LOOKS) return false;
      if (!(await this.isWhole())) return false;
      const run = crypto.randomUUID();
      const answered = await this.ask((core, tokens) => core.askAgain(run, old, this.pieces(), tokens)).catch((error: unknown) => {
        // The service would do the next one, but not this.
        if (error instanceof AiError && error.problem === "refused") return "refused" as const;
        throw error;
      });
      if (answered === "stop") return false;
      // It is not in this version of the story any more.
      if (answered === "nothing") continue;
      const came = answered === "refused" ? "unusable" : await this.take(run, answered, { old, by });
      if (came === "stop") return false;
      inVain = isUseless(came) ? inVain + 1 : 0;
      if (isUseless(came) && !(await this.change((core) => core.looked(old, by)))) return false;
    }
    return true;
  }

  // The Scribe's part in lore

  /** Compares what was remembered with the lore, and has one long text shortened. All of
   * it can wait, so it ends as soon as a reply would have to. */
  private async tidy(): Promise<void> {
    const { story } = this.options;
    if (story.saved?.tidying === "off" || story.unsure || !(await this.isWhole())) return;
    await keepLoreInStep(story, this.shown());
    while (this.fresh.length > 0 && mayCompare(story)) {
      if (this.isClosed || this.options.busy?.()) return;
      const run = this.fresh.shift()!;
      await bringLoreUpToDate(story, run, () => this.shown(), (...asked) => this.stillRight(...asked));
      // The group parted on the way.
      if (!mayCompare(story)) this.fresh.unshift(run);
    }
    if (!this.asksAfter) this.ended = [];
    while (this.ended.length > 0 && mayCompare(story)) {
      if (this.isClosed || this.options.busy?.()) return;
      const event = this.ended.shift()!;
      const before = this.interrupted;
      try {
        if ((await this.askWhatChanged(event)) !== null) continue;
        // Nobody may be asked at the moment.
        this.ended.unshift(event);
        return;
      } catch (error) {
        // A reply went first.
        if (this.interrupted > before) this.ended.unshift(event);
        throw error;
      }
    }
    if (this.isClosed || !story.saved?.memory.on) return;
    await shortenOne(story, this.notShorter, async ({ instructions, text, most_tokens }) => {
      const written = await this.send(instructions, text, most_tokens);
      return typeof written === "object" ? written.text : null;
    });
  }

  /** An event has ended. What it has changed is asked with the next round, once. */
  over(event: string): void {
    if (!this.ended.includes(event)) this.ended.push(event);
  }

  /** Whether that is asked by itself. Small models miss too much of what has changed, so one
   * at home is asked by hand until somebody wants it otherwise. */
  get asksAfter(): boolean {
    const { story, models, fallback, background } = this.options;
    const { saved } = story;
    if (!saved) return false;
    const model = backgroundModel(saved, models(), fallback(), background?.());
    return saved.memory.asks_after ?? !(model && isAtHome(model));
  }

  private askWhatChanged(event: string): Promise<number | "unreadable" | null> {
    const { story, isByOthers } = this.options;
    const write = async ({ instructions, text, most_tokens }: { instructions: string; text: string; most_tokens: number }) => {
      const written = await this.send(instructions, text, most_tokens);
      return typeof written === "object" ? written.text : null;
    };
    return askWhatChanged(story, event, write, isByOthers);
  }

  /** The same because the person asks. How many changes wait for their yes now, or why
   * nobody could say. */
  async whatChanged(event: string): Promise<number | string> {
    if (this.options.busy?.()) return "A reply is being written. Ask again once it is done.";
    let came: number | string = "The Scribe can’t be asked right now. Try again in a moment.";
    await this.inRound(async () => {
      this.ended = this.ended.filter((one) => one !== event);
      try {
        came = (await this.askWhatChanged(event)) ?? (this.asking ? "The Scribe may not read this story yet." : came);
        if (came === "unreadable") came = "The Scribe’s answer couldn’t be read, so nothing is suggested. You can ask again.";
      } catch (error) {
        came = error instanceof AiError ? explain(error) : came;
        throw error;
      }
    });
    return came;
  }

  /** By the model that was made for it, or else by the one that remembers. */
  private async stillRight(...[pairs, stands]: Parameters<Compare>): ReturnType<Compare> {
    const compared = await this.options.compare?.(pairs, stands);
    if (compared) return compared;
    const answers: Compared["answers"] = [];
    for (const pair of pairs) {
      if (!stands(pair)) {
        answers.push(null);
        continue;
      }
      const said = await this.send("", pair.in_words, MOST_COMPARED);
      if (typeof said !== "object") return null;
      answers.push({ said: said.text });
    }
    return { answers, isMeasured: false };
  }

  /** Who does not know yet what a suggested change to lore tells everybody. */
  wouldLearn(change: string): string[] {
    void this.version;
    return whoWouldLearn(this.options.story, change, this.shown());
  }

  /** The yes to a suggested or undone change to lore. Everybody knows it from then on. False if
   * the memory behind it is gone or it could not be saved. */
  async acceptLore(change: string): Promise<boolean> {
    const { story } = this.options;
    const actions = tellingAll(story, change, this.shown());
    if (!actions) return false;
    for (const action of actions) if (!(await this.act(action))) return false;
    await story.acceptOwn(change);
    return true;
  }

  /** Joins the oldest summaries once there are many. */
  private async join(): Promise<void> {
    const { room } = this;
    const { roleplay, told } = this.options.story;
    if (room === undefined || !roleplay?.memory.on) return;
    const apart = leftOutOfEach(roleplay, told);
    for (let count = 0; count < MOST_JOINED; count += 1) {
      const run = crypto.randomUUID();
      let parts = "";
      const answered = await this.ask((core, tokens) => {
        const asked = core.askToCondense(run, this.here, apart, room, tokens);
        parts = asked?.request.user ?? "";
        return this.joined.has(parts) ? null : asked;
      });
      if (answered === "stop" || answered === "nothing") return;
      if ((await this.take(run, answered)) !== "taken") return;
      this.joined.add(parts);
    }
  }

  /** On a new device, what was read elsewhere may still be on its way, and would
   * be paid for twice. */
  private async isWhole(): Promise<boolean> {
    if (this.whole) return true;
    await this.options.data.sync();
    // What arrived is taken in one after another.
    await this.changes;
    this.whole = true;
    return !this.isClosed;
  }

  /** Sends one request. Who may read the story is looked up for each. With
   * `ahead`, which ends it, it goes before a reply. */
  private async ask(
    write: (core: RoleplayMemory, tokens: number) => MemoryAsked | null,
    ahead?: AbortSignal,
  ): Promise<Answered | "nothing" | "stop"> {
    const core = this.current();
    const model = this.asked(ahead);
    if (!core || !model) return "stop";
    const context = model.context_tokens ?? SMALL_CONTEXT;
    const most = Math.min(MOST_ASKED, context - Math.min(MOST_REMEMBERED, context / 2));
    // A slow computer gets less at once, or it would never come to an end.
    const tokens = this.interrupted < 2 ? most : most / 2;
    const asked = write(core, Math.floor(tokens));
    if (!asked) return "nothing";
    const { system, user, send } = asked.request;
    if (!send) return { text: "" };
    return this.send(system, user, MOST_REMEMBERED, ahead);
  }

  /** The model that remembers, unless nothing may be asked now. */
  private asked(ahead?: AbortSignal): Choice | undefined {
    const { story, models, fallback, background, busy } = this.options;
    const { saved } = story;
    if (!saved || story.unsure || this.isClosed || (!ahead && busy?.())) return undefined;
    const model = backgroundModel(saved, models(), fallback(), background?.());
    const gone = model ? null : wantedInBackground(saved, background?.());
    this.stuck = gone ? { ref: gone, why: NOT_THERE } : undefined;
    return model;
  }

  private async send(
    system: string,
    user: string,
    max_tokens: number,
    ahead?: AbortSignal,
  ): Promise<Answered | "stop"> {
    const { saved } = this.options.story;
    const model = this.asked(ahead);
    if (!saved || !model) return "stop";
    this.wanted = model;
    if (!mayRead(saved, model.ref)) return "stop";
    checkWorks(model.target);
    this.reading = true;
    const messages = [
      ...(system ? [{ role: "system" as const, content: system }] : []),
      { role: "user" as const, content: user },
    ];
    const chat = { messages, params: { max_tokens }, background: "form" as const, context: model.context_tokens };
    let text = "";
    let isCut = false;
    const round = (this.round = new AbortController());
    const signal = AbortSignal.any([this.stopping.signal, round.signal, ...(ahead ? [ahead] : [])]);
    try {
      for await (const event of this.options.stream(model.target, chat, saved.readers, signal)) {
        if (event.type === "delta") text += event.text;
        else if (event.type === "done") isCut = event.reason === "length";
      }
    } catch (error) {
      if (round.signal.aborted || ahead?.aborted) this.interrupted += 1;
      throw error;
    }
    this.interrupted = 0;
    return this.isClosed ? "stop" : { text, isCut };
  }

  /** Reads an answer and stores what came of it, in place of an `old` round if there is one. */
  private take(
    run: string,
    { text, isCut }: Answered,
    again?: { old: string; by: string },
  ): Promise<Came> {
    return this.inTurn(async () => {
      // The story may have changed since. The engine then says so.
      const core = this.current();
      if (!core) return "stop";
      try {
        core.answer(run, text, this.pieces());
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        const isLate = error.problem === "outdated" || error.problem === "already_read";
        if (isLate) return "stop";
        return isCut || error.problem === "cut_short" || error.problem === "leaves_out" ? "cut" : "unusable";
      }
      if (again) {
        core.act({ type: "read_again", run: again.old });
        core.looked(run, again.by);
      }
      const saved = again ? [run, again.old] : [run];
      if (!(await this.store({ saved, deleted: [] }))) return "stop";
      this.fresh.push(run);
      return "taken";
    });
  }

  // The memories on screen

  /** Everything remembered at this point of the story. Never put this into a
   * prompt. */
  shown(): ShownMemory[] {
    void this.version;
    return this.current()?.shown() ?? [];
  }

  /** What somebody knows by heart, for the map as they know it. */
  knownTo(who: string): MapMemory[] {
    void this.version;
    return this.current()?.knownTo(who) ?? [];
  }

  /** Messages that no model has made sense of so far. */
  skipped(): SkippedRound[] {
    void this.version;
    return this.current()?.skipped() ?? [];
  }

  /** Does what the user asks. True once it is saved, false if nothing changed. */
  async act(action: MemoryAction): Promise<boolean> {
    const { story } = this.options;
    const before = standing(story, this.shown());
    const isDone = await this.change((core) => core.act(action));
    // What the user changed may be joined anew.
    if (isDone) this.joined.clear();
    if (isDone && action.type === "delete") {
      // A short form says the same.
      await story.dropOwn(({ now, piece }) => "short" in now && piece === action.memory);
    }
    // No AI is told any more by now, whether this can be saved or not.
    if (isDone) await keepLoreInStep(story, this.shown(), before).catch(() => {});
    return isDone;
  }

  private change(change: (core: RoleplayMemory) => MemoryTouched): Promise<boolean> {
    return this.inTurn(async () => {
      const core = this.current();
      if (!core) return false;
      try {
        return await this.store(change(core));
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        this.problem = "That could not be changed. It may have changed in the meantime.";
        return false;
      }
    });
  }

  /** Stores what the core changed. If that fails, the core goes back to what is
   * stored, so that the screen never shows what would be lost. */
  private async store({ saved, deleted }: MemoryTouched): Promise<boolean> {
    if (saved.length + deleted.length === 0) return false;
    const { data, story } = this.options;
    const drafts = saved.flatMap((id) => {
      const record = this.core?.record(id);
      if (record === undefined) return [];
      const content = JSON.parse(record) as unknown;
      return [{ id, collection: "memory" as const, parent: story.id, content }];
    });
    try {
      if (drafts.length > 0) await data.saveAll(drafts);
      for (const id of deleted) await data.remove(id);
      this.problem = undefined;
      return !this.isClosed;
    } catch {
      if (this.isClosed) return false;
      await this.reload([...saved, ...deleted]);
      this.problem = "What was remembered could not be saved on this device.";
      return false;
    } finally {
      this.changed();
    }
  }
}

/** About how many tokens these take in a request. */
const wordsIn = (messages: readonly SavedMessage[]): number =>
  messages.reduce((all, { text }) => all + estimateTokens(text) + EACH_MESSAGE, 0);

/** Whoever turned out to be the same as others knows what each of them knew. */
function readerFor(voice: Audience, same: readonly Same[]): MemoryReader {
  if (typeof voice !== "object") return "narrator";
  const others = same.flatMap(({ piece, is }) => (is === voice.character ? [piece] : []));
  return others.length > 0 ? { joined: [voice.character, ...others] } : voice;
}

/** Whether this device asks for small downloads. */
function savesData(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return connection?.saveData === true;
}
