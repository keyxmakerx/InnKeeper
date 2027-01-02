import { leftOut, roomForModel } from "../../engine";
import { EngineError } from "../../engine/call";
import { forLedger, RoleplayLedger } from "../../engine/ledger";
import { mapsHere } from "../../engine/map";
import type { LedgerMap } from "../../engine/types/LedgerMap";
import type { LedgerPerson } from "../../engine/types/LedgerPerson";
import type { LedgerReader } from "../../engine/types/LedgerReader";
import type { Mood } from "../../engine/types/Mood";
import type { Noted } from "../../engine/types/Noted";
import type { PageLine } from "../../engine/types/PageLine";
import type { Audience } from "../../protocol/Audience";
import type { Kept } from "../../protocol/Kept";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { LedgerLine } from "../../protocol/LedgerLine";
import type { LedgerSettings } from "../../protocol/LedgerSettings";
import type { LedgerValue } from "../../protocol/LedgerValue";
import type { ModelRef } from "../../protocol/ModelRef";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Speaker } from "../../ui/cast";
import { type Garment, type LedgerLine as ShownLine, type LedgerPage as Shown, lineNames, type Outfit } from "../../ui/ledger";
import { AiError, checkWorks, explain, lasts, type stream } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import type { MapOthers } from "../map/page.svelte";
import { backgroundModel, mayRead, NOT_THERE, SMALL_CONTEXT, stillStuck, type Stuck, tryOf, wantedInBackground } from "./models";
import { triedBefore } from "./givenUp";
import type { Heading } from "./places.svelte";
import { printOfRound } from "./rounds";
import { calledIn, hereIn, type Moment } from "./scene";
import type { Story } from "./story.svelte";

/** The most of a model's context that one request about the Ledger fills. */
const MOST_ASKED = 6_000;
/** Enough for the forms of a dozen people. */
export const MOST_ANSWERED = 1_250;
/** So many messages are read at once. Until then they stand in the prompt themselves. */
const TOGETHER = 4;
/** From here on the next reply waits for them. The engine reads the newest 20, so what
 * waits for longer is never noted. */
const TOO_MANY = 15;
/** The engine reads no older ones. */
const NEWEST = 20;
/** So often the same messages are read, if no answer makes sense. As with memory. */
const TRIES = 3;
/** `LEDGER_LIMITS.outfits` in inn-protocol. */
const MOST_OUTFITS = 30;

/** What the screen calls the page of whoever the user plays. */
export const YOU = "you";

/** Only the words count in a name, as in the engine: "Bite-mark" is "bite mark". */
const wordsOf = (name: string): string =>
  name.toLowerCase().match(/[\p{Alphabetic}\p{N}]+/gu)?.join(" ") ?? name.toLowerCase();
export const keyOf = (line: LedgerLine): string => {
  if (typeof line === "string") return line;
  return JSON.stringify("piece" in line ? { piece: wordsOf(line.piece) } : { other: wordsOf(line.other) });
};
/** The line that the user means by a name. Built-in ones have rules of their own. */
export function named(name: string): LedgerLine {
  const words = wordsOf(name);
  if (words === "doing" || words === "feeling") return words;
  if (words === "heading to" || words === "heading") return "heading";
  if (["clothing", "clothes", "wearing"].includes(words)) return "clothing";
  return { other: name };
}
const isPiece = (line: LedgerLine): line is { piece: string } =>
  typeof line === "object" && "piece" in line;
const seenAgo = (messages: number): string =>
  messages === 0 ? "just now" : `${messages} ${messages === 1 ? "message" : "messages"} ago`;
const nameOf = (line: LedgerLine): string => {
  if (line === "heading") return lineNames.heading;
  if (typeof line === "string") return line[0]!.toUpperCase() + line.slice(1);
  return "piece" in line ? line.piece : line.other;
};

/** Something that the user has begun to add and not yet filled in. */
type Begun = {
  whose: string;
  id: string;
  name: string;
  piece: boolean;
  state: string;
  secret?: boolean;
};

interface Options {
  story: Story;
  models: () => readonly Choice[];
  fallback: () => ModelRef | null;
  /** What the user picked for this work in all stories. */
  background?: () => ModelRef | null;
  stream: typeof stream;
  /** The story's maps, so that a prompt says the same as the map of whoever reads it. */
  maps: () => readonly StoryMap[];
  /** What the map takes beside it while several people play. */
  others?: () => MapOthers | undefined;
  /** Whether others may have written some of the story, or of its map. */
  isByOthers?: () => Promise<boolean>;
  /** Whether a reply would have to wait for a request now. */
  busy?: () => boolean;
  /** Somebody sets out for another place. */
  onsetout?: (headings: readonly Heading[]) => Promise<void>;
}

/** What a page or a prompt is worked out from. */
type Told = Partial<Pick<Moment, "roleplay">> &
  Pick<Moment, "pieces" | "books" | "same"> & { whole: readonly SavedMessage[] };

/**
 * The Ledger of the open story: has an AI note what changed after each round,
 * and lets the user correct it. Pages are worked out from the messages and never
 * stored.
 */
export class StoryLedger {
  /** What the last round changed, the most telling first. */
  news = $state.raw<readonly { whose: string; text: string }[]>([]);
  /** An AI service that would have to be allowed first. Nothing was sent to it. */
  asking = $state.raw<Choice>();
  /** Why nothing is noted until somebody does something about it. */
  get waits(): string | undefined {
    const { story, models, fallback, background } = this.options;
    const { saved } = story;
    if (!saved || !this.stuck) return undefined;
    const own = wantedInBackground(saved, background?.());
    return stillStuck(this.stuck, own ?? backgroundModel(saved, models(), fallback())?.ref);
  }
  private stuck = $state.raw<Stuck>();
  /** How many answers in a row made no sense, each about the oldest messages that wait. */
  private senseless = 0;
  /** Those that were given up, as they were worded then. An edited one is read again. */
  private givenUp = $state.raw<ReadonlySet<string>>(new Set());
  /** Whose tries these are. Another model gets its own. */
  private by: string | undefined;
  /** Why the user's last change was not taken. */
  problem = $state<string>();

  private core: RoleplayLedger | undefined;
  private known: readonly SavedMessage[] = [];
  private settings: LedgerSettings | undefined;
  /** Goes up when a page changes in a way that the story does not show yet. */
  private version = $state(0);
  private begun = $state.raw<readonly Begun[]>([]);
  /** Whether an empty Doing is to be secret, by character. There is no line to hold it yet. */
  private hushed = $state.raw<Readonly<Record<string, boolean>>>({});
  /** A line that the user added keeps the id it had on the screen, so that it
   * stays open there. */
  private readonly ids = new Map<string, string>();
  /** Notes on their way to the store, by message. */
  private readonly waiting = new Map<
    string,
    { notes: Noted["notes"]; revision: number | undefined }
  >();
  private queue: Promise<void> = Promise.resolve();
  private stopping = new AbortController();
  /** The request that is on its way. */
  private round: AbortController | undefined;
  /** How often in a row a round was ended for a reply. */
  private interrupted = 0;

  constructor(private readonly options: Options) {}

  close(): void {
    this.stopping.abort();
    this.core?.close();
    this.core = undefined;
    this.known = [];
    this.begun = this.news = [];
    this.hushed = {};
    this.ids.clear();
    this.waiting.clear();
    this.asking = this.problem = this.stuck = this.settings = undefined;
    this.givenUp = new Set();
    this.senseless = 0;
    this.by = undefined;
  }

  /** Ends the round that is running. A reply goes first. Its messages wait. */
  interrupt(): void {
    this.round?.abort();
  }

  get on(): boolean {
    return (this.options.story.saved?.ledger.runs ?? "off") !== "off";
  }

  /** The engine's Ledger, brought up to the story as it stands. */
  private current({ roleplay: saved, whole: branch } = this.shown()): RoleplayLedger | undefined {
    if (!saved || this.stopping.signal.aborted) return undefined;
    if (!this.core) {
      this.core = new RoleplayLedger(saved.ledger);
    } else if (this.settings !== saved.ledger) this.core.setSettings(saved.ledger);
    this.settings = saved.ledger;
    if (this.known !== branch) {
      const same = branch.findIndex((message, at) => message !== this.known[at]);
      const from = same < 0 ? branch.length : same;
      if (from < branch.length || branch.length !== this.known.length) {
        this.core.setChat(from, branch.slice(from).map((one) => forLedger(this.newest(one))));
      }
      this.known = branch;
    }
    return this.core;
  }

  /** The story on screen. What goes to an AI for a reply comes from its moment. */
  private shown(): Told {
    const { roleplay, pieces, books, same, told: whole } = this.options.story;
    return { roleplay, pieces, books, same, whole };
  }

  /** What a prompt about this moment needs to say how far somebody is on their way. */
  private map({ roleplay, pieces, books, same, whole }: Told): LedgerMap | null {
    if (!roleplay?.map.on) return null;
    const { story, maps, others } = this.options;
    const [all, homes] = mapsHere([...maps()], roleplay.map.homes, same);
    return {
      story: story.id,
      settings: { ...roleplay.map, homes },
      maps: all,
      pieces: books.flatMap(({ pieces }) => pieces),
      former_names: story.formerNames({ books, same }),
      ...others?.()?.asked(whole, [...pieces.keys()]),
    };
  }

  private people({ roleplay: saved, pieces } = this.shown()): LedgerPerson[] {
    if (!saved) return [];
    const ids = new Set([
      ...saved.cast.map(({ piece }) => piece),
      ...saved.personas.map(({ id }) => id),
    ]);
    return [...ids].flatMap((id) => {
      const piece = pieces.get(id);
      if (!piece) return [];
      const name = calledIn(pieces, id) ?? piece.name;
      const adjusted = saved.adjusted.find((one) => one.piece === id)?.importance;
      const other_names = piece.name === name ? [] : [piece.name];
      const by_player = saved.personas.some((one) => one.id === id && one.kind === "player");
      const importance = adjusted ?? piece.importance;
      // Or somebody who only heard of the Fox would be told who that is.
      const nicknames = piece.spoiler ? [] : (piece.nicknames ?? []);
      return [{ id, name, other_names, nicknames, importance, by_player }];
    });
  }

  private get here(): string[] {
    const { roleplay } = this.options.story;
    return roleplay ? hereIn(roleplay) : [];
  }

  /** The lines for a prompt about this moment, with only what this voice knows and its
   * own group was there for. The screen can show more, such as a try that is being
   * replaced, or a name that somebody only has since. */
  tell(voice: Audience, tokens: number, moment: Told & Pick<Moment, "roleplay">): string[] {
    const { roleplay, whole } = moment;
    const reader: LedgerReader = voice === "outside" ? "narrator" : voice;
    const core = this.current(moment);
    if (!core) return [];
    const gone = leftOut(roleplay, [...whole], voice);
    core.setMap(this.map(moment));
    return core.tell(reader, hereIn(roleplay), this.people(moment), gone, tokens);
  }

  /** How those feel whom this voice writes, for a prompt about this moment. */
  moods(voice: Audience, moment: Told & Pick<Moment, "roleplay">): Mood[] {
    const { roleplay, whole } = moment;
    const core = this.current(moment);
    if (!core || voice === "outside") return [];
    const people = voice === "narrator" ? hereIn(roleplay) : [voice.character];
    return core.moods(people, leftOut(roleplay, [...whole], voice));
  }

  // Reading the story

  private isGivenUp = (message: SavedMessage | undefined): boolean =>
    message !== undefined && this.givenUp.has(asWorded(message));

  /** The oldest message from `from` on that waits and may still be read. */
  private start(from = 0): number {
    const core = this.current();
    for (let at = from; ; at += 1) {
      const due = core?.due(at, 1);
      if (!due) return at;
      at = due.from;
      if (!this.isGivenUp(this.known[at])) return at;
    }
  }

  /** Whether messages were given up that could still be read. */
  get hasGivenUp(): boolean {
    return this.options.story.told.slice(-NEWEST).some(this.isGivenUp);
  }

  /** Reads those once more, because the user wants to. */
  lookOver(): Promise<void> {
    this.giveUp([]);
    // If that makes no sense either, it stays at this one try.
    this.senseless = TRIES - 1;
    return this.read(true);
  }

  private giveUp(messages: readonly string[]): void {
    this.givenUp = new Set(messages);
    if (this.by !== undefined) triedBefore.keep(this.options.story.id, this.by, [...messages]);
  }

  /** What others could not read, this model has not tried yet. */
  private startTries({ ref }: Choice): void {
    const by = tryOf(ref);
    if (by === this.by) return;
    this.by = by;
    this.senseless = 0;
    this.givenUp = new Set(triedBefore.by(this.options.story.id, by));
  }

  /** Reads what is new, once a few messages have come together or somebody came, left
   * or went elsewhere. With `all`, however little it is. */
  read(all = false): Promise<void> {
    if (this.options.story.saved?.ledger.runs !== "by_itself") return Promise.resolve();
    this.queue = this.queue.then(() => {
      const atOnce = all || this.current()?.hasMoved(this.start());
      return this.readAll(atOnce ? 1 : TOGETHER);
    });
    return this.queue;
  }

  /** Whether so many messages wait that the first ones would soon be missed, and an
   * AI may read them. */
  get isBehind(): boolean {
    const { story, models, fallback, background } = this.options;
    const { saved } = story;
    if (saved?.ledger.runs !== "by_itself" || story.unsure) return false;
    const model = backgroundModel(saved, models(), fallback(), background?.());
    if (!model || !mayRead(saved, model.ref)) return false;
    return (this.current()?.due(this.start(), TOO_MANY) ?? null) !== null;
  }

  /** Reads them, although a reply is waiting for it. */
  catchUp(signal: AbortSignal): Promise<void> {
    this.queue = this.queue.then(() => this.readAll(TOO_MANY, signal));
    return this.queue;
  }

  /** The user agreed that this AI service reads the story. */
  async allow(): Promise<void> {
    const { asking } = this;
    if (asking && (await this.options.story.allow(asking.ref))) {
      this.asking = undefined;
      await this.read(true);
    }
  }

  /** With `ahead`, which ends it, it goes before a reply. */
  private async readAll(atLeast: number, ahead?: AbortSignal): Promise<void> {
    const { story, models, fallback, background } = this.options;
    const done = new Set<string>();
    const reader = story.saved && backgroundModel(story.saved, models(), fallback(), background?.());
    if (reader) this.startTries(reader);
    let isFirst = true;
    for (let from = 0; ; ) {
      from = this.start(from);
      const core = this.current();
      const due = core?.due(from, atLeast);
      if (!core || !due || !story.saved || story.unsure) return;
      const print = printOfRound(this.known, due.from, due.to);
      if (done.has(print)) return;
      if (ahead ? ahead.aborted : this.options.busy?.()) return;
      const model = backgroundModel(story.saved, models(), fallback(), background?.());
      const gone = model ? null : wantedInBackground(story.saved, background?.());
      this.stuck = gone ? { ref: gone, why: NOT_THERE } : undefined;
      if (!model) return;
      this.asking = mayRead(story.saved, model.ref) ? undefined : model;
      if (this.asking) return;
      const { context } = roomForModel(model.context_tokens ?? SMALL_CONTEXT);
      // A slow computer gets less at once, or it would never come to an end.
      const share = this.interrupted < 2 ? 1 : 0.5;
      const room = Math.min(MOST_ASKED, context - MOST_ANSWERED) * share;
      const request = core.ask(due, this.people(), Math.floor(room));
      if (!request) return;
      const { from: first, to } = request.covers;
      // Those of another group in between are not in it. Looked up now, because the story
      // can be another one by the time of the answer.
      const asked = this.known.slice(first, to).filter(({ present }) => isSamePresent(present, this.known[first]!.present));
      let noted: Noted[];
      const round = (this.round = new AbortController());
      const signal = ahead ? AbortSignal.any([round.signal, ahead]) : round.signal;
      try {
        const answer = await this.send(model, request.system, request.user, story.saved.readers, signal);
        // Edited or taken back in the meantime: the engine then says so.
        noted = this.current()?.answer(answer) ?? [];
        this.interrupted = 0;
        if (isFirst) this.senseless = 0;
      } catch (error) {
        if (signal.aborted) {
          this.interrupted += 1;
          return;
        }
        // Nothing is changed, and these messages wait for the next round. After a
        // refusal or rubbish the rest is still read. A service that is not there
        // or takes no more requests would fail at that too.
        if (lasts(error) && !this.stopping.signal.aborted) {
          this.stuck = { ref: model.ref, why: explain(error) };
        }
        const goesOn = !(error instanceof AiError) || error.problem === "refused";
        if (this.stopping.signal.aborted || !goesOn) return;
        // Edited in the meantime, so the answer was about something else.
        const isLate = error instanceof EngineError && error.problem === "outdated";
        if (isFirst && !isLate) {
          this.senseless += 1;
          // Without an end they would be asked about after every reply. Later ones are
          // still read, once each, until an answer makes sense.
          if (this.senseless >= TRIES) this.giveUp([...new Set([...this.givenUp, ...asked.map(asWorded)])].slice(-NEWEST));
        }
        isFirst = this.senseless >= TRIES;
        from = to;
        continue;
      }
      if (this.stopping.signal.aborted) return;
      this.tellNews(noted);
      if (!(await this.store(noted))) return;
      done.add(print);
    }
  }

  private async send(
    model: Choice,
    system: string,
    user: string,
    readers: Parameters<typeof stream>[2],
    round: AbortSignal,
  ): Promise<string> {
    checkWorks(model.target);
    const messages = [
      { role: "system" as const, content: system },
      { role: "user" as const, content: user },
    ];
    const chat = { messages, params: { max_tokens: MOST_ANSWERED }, background: "form" as const, context: model.context_tokens };
    let answer = "";
    const signal = AbortSignal.any([this.stopping.signal, round]);
    for await (const event of this.options.stream(model.target, chat, readers, signal)) {
      if (event.type === "delta") answer += event.text;
    }
    return answer;
  }

  /** With the notes that are still being saved. Otherwise the save before them would
   * put the page back for a moment, and a change made then would lose them. */
  private newest(message: SavedMessage): SavedMessage {
    const waiting = this.waiting.get(message.id);
    return waiting?.revision === message.revision ? { ...message, ledger: waiting.notes } : message;
  }

  private async store(noted: readonly Noted[]): Promise<boolean> {
    this.version += 1;
    const { story } = this.options;
    const revisions = new Map(noted.map(({ message }) => [message, story.find(message)?.revision]));
    // When it is saved, the user can have edited or deleted the message. Then
    // the notes are about words that are gone.
    const messages = () =>
      noted.flatMap(({ message, notes }) => {
        const known = story.find(message);
        return known && known.revision === revisions.get(message)
          ? [{ ...known, ledger: notes }]
          : [];
      });
    if (noted.length === 0) return true;
    const headings = this.newHeadings(noted);
    const entries = noted.map(({ message, notes }) => {
      const entry = { notes, revision: revisions.get(message) };
      this.waiting.set(message, entry);
      return [message, entry] as const;
    });
    try {
      const isSaved = await story.trySave(messages);
      if (isSaved && headings.length > 0) await this.options.onsetout?.(headings);
      return isSaved;
    } finally {
      for (const [message, entry] of entries) {
        if (this.waiting.get(message) === entry) this.waiting.delete(message);
      }
    }
  }

  /** Who sets out now and did not before. */
  private newHeadings(noted: readonly Noted[]): Heading[] {
    const headings = noted.flatMap(({ message, notes }) =>
      notes.changes.flatMap(({ whose, line, now, secret }) => {
        if (line !== "heading") return [];
        // Nobody sets out who no longer wants to go anywhere.
        if (typeof now !== "string") return [{ who: whose }];
        const before = this.options.story.find(message)?.ledger.changes ?? [];
        const isOld = before.some((one) => one.whose === whose && one.line === line && one.now === now);
        return isOld ? [] : [{ message, who: whose, to: now, secret }];
      }),
    );
    // Who changed their mind goes where they said last.
    return headings.filter(
      (one, at): one is Heading =>
        "to" in one && !headings.slice(at + 1).some(({ who }) => who === one.who),
    );
  }

  /** They are not going anywhere after all. */
  async stays(whose: string): Promise<void> {
    const noted = this.current()?.write(whose, "heading", null) ?? [];
    await this.store(noted);
  }

  private tellNews(noted: readonly Noted[]): void {
    const { story } = this.options;
    const changes = noted.flatMap(({ message, notes }) => {
      // What happened without whom the user plays is covered, and news would tell it.
      const present = story.find(message)?.present ?? "unknown";
      if (present !== "unknown" && !present.known.includes(story.saved?.playing ?? "")) return [];
      const before = new Set(story.find(message)?.ledger.changes.map((one) => JSON.stringify(one)));
      return notes.changes.filter((one) => !one.by_hand && !before.has(JSON.stringify(one)));
    });
    const rank = ({ line }: LedgerChange) =>
      isPiece(line) ? 0 : typeof line === "object" || line === "heading" ? 1 : line === "feeling" ? 2 : 3;
    const news = changes
      .sort((a, b) => rank(a) - rank(b))
      .map((change) => ({ whose: change.whose, text: newsOf(change, this.called(change.whose), this.sum(change)) }));
    if (news.length > 0) this.news = [...news, ...this.news];
  }

  /** What a line says now, because the AI only says how much more or less. */
  private sum({ whose, line }: LedgerChange): string {
    const lines = this.current()?.page(whose, "narrator").lines;
    return lines?.find((one) => keyOf(one.line) === keyOf(line))?.now ?? "";
  }

  private called(whose: string): string {
    const { story } = this.options;
    return whose === story.saved?.playing ? "You" : story.nameOf({ character: whose });
  }

  // The pages on screen

  /** Everyone's page as the user sees it. Never put this into a prompt. */
  pages(face: (id: string) => Speaker): Shown[] {
    void this.version;
    const { story } = this.options;
    const { roleplay: saved, branch } = story;
    const core = this.current();
    if (!saved || !core) return [];
    const here = this.here;
    const ids = [...new Set([...here, ...saved.cast.map(({ piece }) => piece)])];
    return ids.flatMap((whose) => {
      const page = core.page(whose, "narrator");
      const away = !here.includes(whose);
      if (away && page.last_seen === null && page.lines.length === 0) return [];
      const ago = branch.length - 1 - (page.last_seen ?? -1);
      return [
        {
          who: face(whose),
          place: page.place?.place || "Somewhere",
          seen: away ? seenAgo(ago) : undefined,
          lines: this.lines(whose, page.lines),
          removed: saved.ledger.kept
            .filter((one) => one.whose === whose && one.how === "removed")
            .map(({ line }) => nameOf(line)),
          outfits: this.outfits(whose),
        },
      ];
    });
  }

  private outfits(whose: string): Outfit[] {
    const outfits = this.options.story.pieces.get(whose)?.voice?.ledger?.outfits ?? [];
    return outfits.map(({ id, name, pieces }) => ({
      id,
      name,
      pieces: pieces.map((one) => ({ ...one, id: one.name })),
    }));
  }

  private lines(whose: string, lines: readonly PageLine[]): ShownLine[] {
    const id = (line: LedgerLine) => this.ids.get(whose + keyOf(line)) ?? keyOf(line);
    const about = (one: PageLine) => ({
      id: id(one.line),
      name: nameOf(one.line),
      secret: one.line === "feeling" ? ("always" as const) : one.secret,
      locked: one.locked,
      fresh: one.fresh ?? undefined,
      was: one.was ?? undefined,
    });
    const removed = this.kept(whose, "clothing") === "removed";
    const doing = lines.find(({ line }) => line === "doing");
    const worn = lines.filter(({ line }) => isPiece(line));
    const others = lines.filter(({ line }) => line !== "doing" && line !== "clothing" && !isPiece(line));
    const begun = this.begun.filter((one) => one.whose === whose);
    const pieces: Garment[] = [
      ...worn.map((one) => ({
        id: id(one.line),
        name: nameOf(one.line),
        state: one.now,
        secret: one.secret,
        fresh: one.fresh ?? undefined,
      })),
      ...begun.filter(({ piece }) => piece).map(({ id, name, state, secret }) => ({ id, name, state, secret })),
    ];
    const clothing: ShownLine = {
      id: keyOf("clothing"),
      name: "Clothing",
      secret: worn.length > 0 && worn.every(({ secret }) => secret),
      locked: this.kept(whose, "clothing") === "locked",
      pieces,
    };
    return [
      {
        ...(doing ? about(doing) : {
              id: keyOf("doing"),
              name: lineNames.doing,
              secret: this.hushed[whose] ?? !this.newestKnows(whose),
            }),
        locked: this.kept(whose, "doing") === "locked",
        fixed: true,
        text: doing?.now ?? "",
      },
      ...(removed ? [] : [clothing]),
      ...others.map((one) => ({ ...about(one), ...(one.number ?? { text: one.now }) })),
      ...begun.filter(({ piece }) => !piece).map(({ id, name, secret }) => ({
        id,
        name,
        text: "",
        secret: named(name) === "feeling" ? ("always" as const) : secret,
      })),
    ];
  }

  private kept(whose: string, line: LedgerLine): Kept | undefined {
    const kept = this.options.story.roleplay?.ledger.kept;
    return kept?.find((one) => one.whose === whose && keyOf(one.line) === keyOf(line))?.how;
  }

  // What the user corrects

  /** Takes over a line as the screen hands it back. */
  async change(who: string, line: ShownLine): Promise<void> {
    const whose = this.whose(who);
    const core = this.current();
    if (!whose || !core) return;
    this.problem = undefined;
    const before = core.page(whose, "narrator").lines;
    const wanted = this.lineOf(whose, line, before);
    const noted = new Map<string, Noted>();
    const secret = line.secret === "always" || line.secret;
    /** News about somebody who is away stays between them and the narrator. */
    const away = !this.newestKnows(whose);
    const write = (name: LedgerLine, now: LedgerValue | null, wish?: boolean) => {
      const old = before.find((one) => keyOf(one.line) === keyOf(name));
      let secret = name === "feeling" || (wish ?? old?.secret ?? away);
      if (name === "doing" && old) {
        // What somebody does while away is news, and nobody there saw it. The
        // user can still open it.
        if (old.secret && !secret) this.hushed = { ...this.hushed, [whose]: false };
        else if (away && old.now !== now && this.hushed[whose] !== false) secret = true;
      }
      const same = old && nameOf(old.line) === nameOf(name) && old.secret === secret;
      const isAsBefore =
        typeof now === "object" && now && "most" in now
          ? old?.number?.now === now.now && old.number.most === now.most
          : old?.now === now && !old.number;
      if (old ? same && isAsBefore : now === null) return;
      // Unless the user moved the switch, the engine keeps what it knows of the
      // line, which can be more than the page shows.
      const moved = old ? old.secret !== secret : secret;
      for (const one of core.write(whose, name, now, moved ? secret : undefined)) {
        noted.set(one.message, one);
      }
    };
    if (!("pieces" in line) && this.isTaken(whose, wanted, line.id, before)) return;
    try {
      if ("pieces" in line) this.changePieces(whose, line.pieces, before, write);
      else if ("now" in line) {
        if (typeof wanted === "string") {
          this.problem = "That line holds words. Give the number another name.";
          return;
        }
        this.ids.set(whose + keyOf(wanted), line.id);
        write(wanted, { now: line.now, most: line.most }, secret);
      }
      else if ("text" in line) {
        this.begun = this.begun.filter(({ id }) => id !== line.id);
        if (line.text) {
          this.ids.set(whose + keyOf(wanted), line.id);
          write(wanted, line.text, secret);
        } else if (before.some((one) => keyOf(one.line) === keyOf(wanted))) write(wanted, null);
        else if (wanted === "doing") {
          this.hushed = { ...this.hushed, [whose]: secret ?? away };
        } else {
          const { id, name } = line;
          this.begun = [...this.begun, { whose, id, name, piece: false, state: "", secret: secret ?? away }];
        }
      }
    } catch {
      this.problem = "That does not fit on the page. Shorten it, or remove something first.";
    }
    await this.store([...noted.values()]);
    if ((this.kept(whose, wanted) === "locked") !== (line.locked ?? false)) {
      await this.keep(whose, wanted, line.locked ? "locked" : undefined);
    }
  }

  private changePieces(
    whose: string,
    shown: readonly Garment[],
    before: readonly PageLine[],
    write: (line: LedgerLine, now: LedgerValue | null, secret?: boolean) => void,
  ): void {
    const worn = before.filter(({ line }) => isPiece(line));
    const idOf = (line: LedgerLine) => this.ids.get(whose + keyOf(line)) ?? keyOf(line);
    // What is put on with an outfit has no place here yet. If they wear a piece of
    // that name, it is that one.
    const ours = new Set([...worn.map(({ line }) => idOf(line)), ...this.begun.map(({ id }) => id)]);
    const kept = new Set(shown.filter(({ id }) => ours.has(id)).map(({ name }) => keyOf({ piece: name })));
    const wearing = shown.flatMap((one) => {
      if (!one.name || ours.has(one.id)) return [one];
      const key = keyOf({ piece: one.name });
      if (kept.has(key)) {
        this.problem = "That is on the page already.";
        return [];
      }
      kept.add(key);
      const old = worn.find(({ line }) => keyOf(line) === key);
      return [old ? { ...one, id: idOf(old.line) } : one];
    });
    // A name in use is refused before anything ends, and the piece keeps its own.
    const pieces = wearing.map((one) => {
      if (!one.name || !this.isTaken(whose, { piece: one.name }, one.id, worn)) return one;
      const old = worn.find(({ line }) => idOf(line) === one.id);
      return { ...one, name: old ? nameOf(old.line) : "" };
    });
    // First what is gone, so that there is room for what is new.
    for (const { line } of worn) {
      const now = pieces.find(({ id }) => id === idOf(line));
      if (!now || keyOf({ piece: now.name }) !== keyOf(line)) write(line, null);
    }
    this.begun = this.begun.filter((one) => one.whose !== whose || !one.piece);
    for (const { id, name, state, secret } of pieces) {
      if (name) {
        this.ids.set(whose + keyOf({ piece: name }), id);
        write({ piece: name }, state, secret);
      } else this.begun = [...this.begun, { whose, id, name, piece: true, state, secret }];
    }
  }

  private lineOf(whose: string, shown: ShownLine, lines: readonly PageLine[]): LedgerLine {
    if ("pieces" in shown) return "clothing";
    const known = lines.find(
      ({ line }) => (this.ids.get(whose + keyOf(line)) ?? keyOf(line)) === shown.id,
    );
    if (known) return known.line;
    return shown.id === keyOf("doing") ? "doing" : named(shown.name);
  }

  /** Whether another line has that name. Writing to it by mistake could open
   * what is secret there. */
  private isTaken(whose: string, name: LedgerLine, id: string, lines: readonly PageLine[]): boolean {
    const key = keyOf(name);
    const removed = this.kept(whose, name) === "removed";
    const other =
      key === keyOf("clothing") ||
      (key === keyOf("doing") && id !== key) ||
      lines.some(({ line }) => keyOf(line) === key && (this.ids.get(whose + key) ?? key) !== id);
    if (removed) this.problem = "You removed a line with that name. Put it back instead.";
    else if (other) this.problem = "That is on the page already.";
    return removed || other;
  }

  /** Saves what somebody wears under a name, to put on again in any story. */
  async saveOutfit(who: string, { id, name, pieces }: Outfit): Promise<void> {
    const whose = this.whose(who);
    if (!whose) return;
    const known = this.outfits(whose);
    this.problem = undefined;
    if (known.length >= MOST_OUTFITS && !known.some((one) => one.id === id)) {
      this.problem = `There is room for ${MOST_OUTFITS} outfits. Replace one of them.`;
      return;
    }
    // What only they know of is not for a list of clothes.
    const worn = pieces.filter((one) => one.name && !one.secret);
    const outfit = { id, name, pieces: worn.map(({ name, state }) => ({ name, state })) };
    const byOthers = (await this.options.isByOthers?.()) ?? true;
    if (!(await this.options.story.saveOutfit(whose, outfit, byOthers))) {
      this.problem = "The outfit could not be saved on this device.";
    }
  }

  /** Takes a line off the page. The AI does not write it again. */
  async remove(who: string, line: ShownLine): Promise<void> {
    const whose = this.whose(who);
    const core = this.current();
    if (!whose || !core) return;
    if (this.begun.some(({ id }) => id === line.id)) {
      this.begun = this.begun.filter(({ id }) => id !== line.id);
      return;
    }
    await this.keep(whose, this.lineOf(whose, line, core.page(whose, "narrator").lines), "removed");
  }

  /** Lets the AI write a removed line again. */
  async restore(who: string, name: string): Promise<void> {
    const whose = this.whose(who);
    const kept = this.options.story.roleplay?.ledger.kept.find(
      (one) => one.whose === whose && one.how === "removed" && nameOf(one.line) === name,
    );
    if (kept) await this.keep(kept.whose, kept.line, undefined);
  }

  /** The user has looked. From here on, what changes is marked. */
  async looked(): Promise<void> {
    this.news = [];
    this.begun = [];
    this.hushed = {};
    const seen = this.current()?.seenNow() ?? null;
    if (seen !== this.options.story.saved?.ledger.seen) await this.set((now) => ({ ...now, seen }));
  }

  private keep(whose: string, line: LedgerLine, how: Kept | undefined): Promise<boolean> {
    return this.set((now) => {
      const others = now.kept.filter(
        (one) => this.now(one.whose) !== whose || keyOf(one.line) !== keyOf(line),
      );
      return { ...now, kept: how ? [...others, { whose, line, how }] : others };
    });
  }

  /** Whoever somebody turned out to be in this story. */
  private now(whose: string): string {
    return this.options.story.same.find(({ piece }) => piece === whose)?.is ?? whose;
  }

  private set(change: (now: LedgerSettings) => LedgerSettings): Promise<boolean> {
    return this.options.story.trySave([], (now) => ({ ...now, ledger: change(now.ledger) }));
  }

  private whose(who: string): string | undefined {
    return who === YOU ? this.options.story.saved?.playing : who;
  }

  /** Whether they are in the newest message of the story. */
  private newestKnows(whose: string): boolean {
    return isThere(this.options.story.told, whose);
  }
}

const asWorded = ({ id, revision }: SavedMessage): string => `${id} ${revision}`;
const isSamePresent = (one: SavedMessage["present"], other: SavedMessage["present"]): boolean =>
  one === "unknown" || other === "unknown"
    ? one === other
    : one.known.length === other.known.length && one.known.every((id) => other.known.includes(id));

/** Whether somebody was at the newest message. News about whoever was not stays
 * between them and the narrator. */
export function isThere(told: readonly SavedMessage[], whose: string): boolean {
  const newest = told.findLast(({ hidden, out_of_character }) => !hidden && !out_of_character);
  const present = newest?.present;
  return typeof present === "object" && "known" in present && present.known.includes(whose);
}

function newsOf({ line, now: said }: LedgerChange, name: string, sum: string): string {
  const now = said === null || typeof said === "string" ? said : sum;
  const you = name === "You";
  const whose = you ? "Your" : `${name}’s`;
  if (isPiece(line)) {
    if (now === null) return `${whose} ${line.piece} is gone`;
    if (now === "worn") return `${name} ${you ? "wear" : "wears"}: ${line.piece}`;
    return `${whose} ${line.piece} is ${now}`;
  }
  if (line === "heading") {
    if (now === null) return `${name} ${you ? "are" : "is"} not on the way any more`;
    return `${name} ${you ? "are" : "is"} heading to ${now}`;
  }
  if (now === null) return `${whose} ${nameOf(line).toLowerCase()} no longer holds`;
  if (line === "doing") return `${name}: ${now}`;
  return `${name}, ${nameOf(line).toLowerCase()}: ${now}`;
}
