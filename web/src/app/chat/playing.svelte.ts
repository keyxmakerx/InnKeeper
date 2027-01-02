import { SvelteMap } from "svelte/reactivity";
import {
  afterEmpty,
  askAboutTaste,
  askWhoIsNext,
  buildPrompt,
  cameOut,
  goesSomewhere,
  hasWords,
  hintAgain,
  hintDue,
  nextTurn,
  promptWindow,
  readAboutTaste,
  readReply,
  readWhoIsNext,
  settingsFor,
  saysItAgain,
  tasteDue,
  tidyReply,
  typedOutOfCharacter,
} from "../../engine";
import { drawnWays, mapsHere } from "../../engine/map";
import type { EventChange } from "../../protocol/EventChange";
import type { Aim } from "../../engine/types/Aim";
import type { DueHint } from "../../engine/types/DueHint";
import type { DueTaste } from "../../engine/types/DueTaste";
import type { Left } from "../../engine/types/Left";
import type { NewLength } from "../../engine/types/NewLength";
import type { Over } from "../../engine/types/Over";
import type { Prompt } from "../../engine/types/Prompt";
import type { Roleplay } from "../../engine/types/Roleplay";
import type { StopReason } from "../../engine/types/StopReason";
import type { Thinks } from "../../engine/types/Thinks";
import type { TurnSettings } from "../../engine/types/TurnSettings";
import type { Audience } from "../../protocol/Audience";
import type { MessageReader } from "../../protocol/MessageReader";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Nudge } from "../../protocol/Nudge";
import type { Present } from "../../protocol/Present";
import type { ReplyEnd } from "../../protocol/ReplyEnd";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Stamp } from "../../protocol/Stamp";
import type { Turns } from "../../protocol/Turns";
import type { Tuning } from "../../protocol/Tuning";
import {
  AiError,
  askAgain,
  checkWorks,
  contextOf,
  decide,
  explain,
  canSkipThinking,
  lookUpThinking,
  type Problem,
  sawThinking,
  stream,
  thinksByItself,
  usualEffort,
} from "../ai";
import { type Choice, sameModel } from "../ai/mine.svelte";
import type { Data } from "../data";
import type { MapOthers } from "../map/page.svelte";
import { StoryMemory } from "../memory/memory.svelte";
import { sameService } from "../ai/stream";
import type { Tired } from "../tired/tired.svelte";
import type { OwnClose } from "../close/close.svelte";
import type { OwnLevels } from "../levels/levels.svelte";
import { isHome, type Taste } from "../taste/taste.svelte";
import { cutsIn } from "./cuts";
import { isAtHome, quiet } from "./athome";
import { corrected } from "./corrected";
import { type Look, StoryDirector } from "./director.svelte";
import { addEvents, addHints, eventsOf, rememberEvents, rememberSecrets } from "./happens";
import { StoredMaps } from "../map/stored";
import { StoryLedger } from "./ledger.svelte";
import { groupOf, groupThatHeard, isHeardIn, isPersona, moved, ownOf, peopleIn, withArrival, without } from "./groups";
import { asTuned, backgroundModel, mayRead, modelFor, withModel } from "./models";
import { playAs } from "./personas";
import { StoryPlaces } from "./places.svelte";
import { Reading } from "./reading.svelte";
import { type Moment, newSeed, NoPersona, sceneOf, storyOf } from "./scene";
import { seam } from "./seam";
import { isDeleted, isPerson, reworded, saveProblem, speakerId, Story } from "./story.svelte";
import { isStoryFromOthers } from "../characters/outside";
import { hasOwnMap } from "../characters/whose-map";
import { endSurprising } from "./surprising.svelte";
import { unsentIn } from "./unsent";
import { type Waits, waitsIn } from "./waits";

/** After this long without a word, the screen says that the AI is still busy. */
const SLOW_MS = 15_000;
/** A first word that takes so many times as long as usual is late, */
const LATE = 2;
/** but not before this much more. */
const LEAST_LATE_MS = 5000;
/** How long words that the user is tired of may wait for what follows. */
const HELD_MS = 3000;
/** The most that the question about who is next may take. */
const QUESTION_MS = 5_000;
/** Enough for a number, also from a model that thinks first. */
export const MOST_PICKED = 500;
/** So many of the user's messages long it stays due to look for what they enjoy. */
const NOTICED_FOR = 10;
/** The most that this may take, also from a model that thinks first. */
export const MOST_NOTICED = 520;
const TICK_MS = 100;
/** The most that the first answer to the user's message waits for the scene director. */
const CALM_MS = 3000;
/** And if the user's words sound as if they have gone somewhere. Without its word, whoever
 * was left behind would answer. */
const GONE_MS = 6000;
/** Replies between two times that one has to wait for memory. */
const BETWEEN_CATCHING_UP = 10;
/** The same for the Ledger. Twenty messages after a change it would be too late. */
const BETWEEN_NOTING = 5;

export interface PlayingOptions {
  data: Data;
  id: string;
  /** Read each time, because services come and go while a story is open. */
  models: () => readonly Choice[];
  /** The model the user set for everything. */
  fallback: () => ModelRef | null;
  /** What the user picked to remember and note things in all stories. */
  background?: () => ModelRef | null;
  /** What the user has set for a model. */
  tuningOf?: (model: ModelRef) => Tuning | null;
  /** The models that may direct a scene. */
  deciders?: () => readonly Choice[];
  /** Whether the story is open to others, also before the first one is in it. Then no
   * hint of a wish is given or asked about. */
  isShared: () => boolean;
  stream?: typeof stream;
  decide?: typeof decide;
  /** Whether other people in the story are still writing. No reply begins before
   * they are done. */
  waits?: (group: string | null) => boolean;
  /** How fast the user reads, in letters a second. Without it nothing waits for that. */
  speed?: () => number;
  /** Whom other people in the story have met. An answer to them tells of nobody else. */
  met?: () => readonly string[];
  /** What the user enjoys, whoever they play. Without it, nothing is used or noticed. */
  taste?: Pick<Taste, "for" | "looksForMore" | "notice">;
  /** What the user wants in all their stories of a level. Leave out where others play. */
  levels?: Pick<OwnLevels, "notes" | "loaded">;
  /** What they set for close moments. */
  close?: Pick<OwnClose, "menus" | "loaded" | "problem">;
  /** What nobody may open with any more. Of the user whose AI is asked, also where others play. */
  tired?: Pick<Tired, "phrases" | "loaded">;
  /** What the map of a story with other people needs. */
  mapOthers?: () => MapOthers | undefined;
}

/** A push for one reply: one of ours, or one in the user's own words. */
export type Push = { nudge: Nudge } | { own: string };

/** A reply that is being written. Not stored until it ends. */
export interface Writing {
  id: string;
  /** The message before it. */
  after: string | null;
  from: Audience;
  /** Who hears it. */
  present: Present;
  model: Choice;
  text: string;
  aside: SavedMessage["out_of_character"];
  /** Nothing has come for a while. */
  slow: boolean;
  /** What was said last is still on the screen, until that has been read and this one
   * has words. */
  coming: boolean;
  /** Nothing holds it, because the user has just asked for it. */
  first: boolean;
  /** How long this model usually takes to its first word, in milliseconds, once that is known. */
  usual?: number;
  /** It has taken much longer than that. */
  late?: boolean;
}

/** One reply to write: whose, and after which message. */
interface Task {
  speaker: Audience;
  after: string | null;
  aim: Aim;
  seed: number;
  /** What the engine said about this turn. */
  chosen?: Audience;
  more: boolean;
  left: Left | null;
  /** The reply that this one is another version of. */
  again?: SavedMessage;
  length?: NewLength;
  /** What the user pressed for it, or else what the scene director gave. */
  push?: Push;
  directed?: Nudge;
  /** The reply that this one finishes. */
  finishes?: string;
}

interface Reply {
  task: Task;
  stopping: AbortController;
  /** Lets the replies of other groups be written. */
  leave: () => void;
  /** Before any of it was on the screen, the user picked somebody else, or somebody
   * came or went. */
  dropped?: boolean;
}

export interface Failure {
  /** Missing if it was not even clear who speaks. */
  task?: Task;
  /** Plain words for the screen. */
  why: string;
  /** The service's own words. They can quote the story: never log them. */
  detail: string | null;
  problem: Problem | keyof typeof UNWRITTEN;
}

/** What a reply would be made from, for the user to look at. */
export interface Preview {
  moment: Moment;
  model: Choice;
  prompt: Prompt;
  room: number;
}

/** What one request for a reply is made from. */
interface Ask {
  moment: Moment;
  scene: Roleplay;
  turn: { speaker: Audience; aim: Aim; room: TurnSettings["room"] };
  params: TurnSettings["params"];
  thinks: Thinks;
  signal: AbortSignal;
  writing: Writing;
  /** Called for all words that come. */
  onwords: () => void;
  /** What is there already, when a reply is being finished. */
  begun: string;
}

/** Tokens of what can be seen of everybody, to find out who is meant. Nothing of it is sent. */
const SEEN = 1_000;

const NOBODY = { enters: null, leaves: [], behind: [], missing: null, waits: null };

/** From "everyone", "narrator", "outside" or the id of a character. */
export function readerOf(key: string): MessageReader {
  if (key === "everyone") return key;
  return { only: key === "narrator" || key === "outside" ? key : { character: key } };
}

/** What came of it. */
interface Got {
  text: string;
  stamp: Stamp | null;
  next: string | null;
  enters: string | null;
  leaves: string | null;
  behind: string[];
  missing: string[] | null;
  /** What the AI outside the story says was agreed on with the user. */
  agreed: string[];
  ended: ReplyEnd;
  /** What was taken out of it, because the user is tired of it. */
  cut: readonly string[];
  problem: unknown;
  /** Whoever wrote it was allowed to make the first move in it. */
  first_move: boolean;
  aside: SavedMessage["out_of_character"];
  /** It thought first. The thoughts are gone, and nobody ever gets them. */
  thought: boolean;
}

const wordsOf = (text: string): string[] => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Words of a line that may tell somebody what they do not know. */
const SECRET = /\b(?:secret\w*|know\w*|unaware|unknown|hidden|hid(?:es?|ing)|notic\w*|suspect\w*|reali[sz]\w*|pretend\w*|l(?:ie|ies|ying))\b/i;
/** The same in the last words that go along with what was agreed. */
const ASIDE = /\b(?:tell\w*|told|see\w*|f(?:ind|ound)\w* out|surpris\w*|behind)\b/i;

const characterOf = (reader: MessageReader): string | undefined =>
  typeof reader === "object" && typeof reader.only === "object" && "character" in reader.only ? reader.only.character : undefined;

/** What a talk about the story came to, before the user lets it into the story. */
export interface Agreement {
  /** The answer that it came with. After another one it counts no more. */
  answer: string;
  lines: readonly string[];
  /** Who hears it. Until the user picks that, whoever goes on, if it is about them alone. */
  reader: MessageReader;
  /** Whoever hears it otherwise. Undefined once the user has picked. */
  usual: MessageReader | undefined;
  /** From now on, and not only for what comes next. */
  standing: boolean;
}

/** Replies that follow each other without the user. */
class Stretch {
  /** The replies so far. */
  ids = $state.raw<readonly string[]>([]);
  readonly stopping = new AbortController();
  /** Whom the last reply named as the next speaker. Never shown or stored. */
  said: string | null = null;
  /** Whether that is still what the reply itself said, and not yet looked into. */
  isNew = false;
  /** Whether the reply before the newest one was over, by the model's word. */
  waited: Over | null = null;
  /** The last reply before the newest one that brought the scene to rest, by its
   * number in the stretch, from 1. */
  rested: number | null = null;
  /** What the scene director has for the next reply. */
  nudge: Nudge | undefined;
  /** What it gave the newest one. */
  nudged: Nudge | null = null;
  /** The turns that brought no words since the last reply that had some. */
  failed: readonly Task[] = [];
  /** What wrote the last reply. */
  wrote: Choice | undefined;
  /** What the scene director was asked about the user's message, if something waits for
   * it: who answers, or whether this is the moment for a hint. */
  moment: Look | undefined;
  /** Whether it was seen if the user went away with their message. */
  hasGone = false;

  constructor(
    /** Where they are. */
    readonly group: Group,
    /** The limit of "Let them talk", 1 for a tap, and null after a message. */
    readonly talk: number | null,
    /** The message it began after. */
    readonly from: string | null,
  ) {}

  get signal(): AbortSignal {
    return this.stopping.signal;
  }
}

export interface Ended {
  why: Exclude<StopReason, "no_words"> | "stopped";
  /** Whether it was asked for with "Let them talk". */
  talk: boolean;
  /** The replies that can be taken back in one go. */
  ids: readonly string[];
  from: string | null;
}

/**
 * What goes on among people who are together. While the story is in several places
 * at once, each of them has its own turns, waits and "Let them talk".
 */
export class Group {
  /** Who is about to write. There is still time to cut in. */
  soon = $state.raw<Audience>();
  /** How long that takes, in seconds. */
  soonIn = $state.raw(0);
  /** The user does not want to wait any longer. */
  hurried = $state(false);
  /** Whom the user picked to speak next, once. */
  chosen = $state.raw<Audience>();
  /** Whom the AI outside the story named to go on in it. Never stored. */
  named = $state.raw<string | null>(null);
  /** What the talk about the story came to. Never stored like this. */
  agreed = $state.raw<Agreement>();
  /** The AI outside the story is at work, from before its first word until what it said is kept. */
  isAnswered = $state(false);
  /** What the user pressed for the next reply, once. */
  push = $state.raw<Push>();
  stretch = $state.raw<Stretch>();
  /** Held by the button, until the user goes on. */
  paused = $state(false);
  /** The user asked for the next turn. */
  mine = $state(false);
  /** Why the last stretch ended. */
  ended = $state.raw<Ended>();
  failure = $state.raw<Failure>();
  /** An AI service that has to be allowed before it reads this story. */
  asking = $state.raw<{ task: Task; model: Choice }>();
  /** Nobody has chosen a model that is still there. */
  modelless = $state.raw<{ task: Task }>();
  /** The next speaker's own model is gone, and another writes instead. */
  standIn = $state.raw<{ speaker: Audience; model: string }>();
  running: Promise<void> | undefined;
  /** Ends one reply, and not the stretch it belongs to. */
  reply: Reply | undefined;
  /** The stretch that a failure or a question interrupted. */
  waiting: Stretch | undefined;
  /** Its id when it was last looked at. */
  id: string | null = null;

  /** `who` is a persona who is there. The ids of groups change, but not that. */
  constructor(public who: string | undefined) {}

  clear(): void {
    this.failure = this.asking = this.modelless = this.standIn = this.ended = undefined;
    this.named = null;
    this.agreed = undefined;
    this.waiting = undefined;
    this.paused = this.mine = this.hurried = false;
  }
}

/** One reply is written at a time. Whoever has waited longest is next. */
class Line {
  private busy = false;
  private readonly waiting: (() => void)[] = [];

  /** Undefined if nobody is before them. */
  enter(signal: AbortSignal): Promise<void> | undefined {
    if (!this.busy) return void (this.busy = true);
    return new Promise<void>((go, stop) => {
      const leave = () => {
        this.waiting.splice(this.waiting.indexOf(next), 1);
        stop(signal.reason as Error);
      };
      const next = () => {
        signal.removeEventListener("abort", leave);
        go();
      };
      this.waiting.push(next);
      signal.addEventListener("abort", leave, { once: true });
    });
  }

  leave(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.busy = false;
  }
}

/**
 * Plays one story: sends what the user writes, has it answered, and lets the
 * characters answer each other until something ends it. No reply is ever asked for
 * while `held` is true.
 */
export class Playing {
  /** What the user wants to be different in a reply that is written again, by the message
   * before it, which all its versions share. Never stored, and gone with the open story. */
  readonly wishes = new SvelteMap<string | null, string>();
  readonly story: Story;
  readonly ledger: StoryLedger;
  private readonly maps: StoredMaps;
  readonly memory: StoryMemory;
  readonly director: StoryDirector;
  readonly places: StoryPlaces;
  /** How much of the newest reply the user has seen. */
  readonly reading: Reading;
  /** The message box. Kept here so that closing takes it off the screen too. */
  draft = $state("");
  /** What is being written about the story, and not in it. */
  beside = $state("");
  /** Whose reply that waits for, because the story goes first. */
  first = $state.raw<Audience>();
  /** Who else reads that, once the user has picked. */
  picked = $state<string>();
  writing = $state<Writing>();
  /** A reply that is finished and waits for the user to read the one before it. */
  private unshown = $state.raw<Writing>();
  /** The user's own message is being saved. */
  isSending = $state(false);
  /** Something lies over the story. */
  covered = $state(false);
  /** A finished reply that this device could not save. It is only on the screen. */
  unkept = $state.raw<{ writing: Writing; why: string; keep: () => Promise<void> }>();
  /** Older messages no longer fit in what the AI is sent. */
  overflows = $state(false);

  /** A reply waits while old messages are read, before they are forgotten. */
  catchingUp = $state.raw<AbortController>();

  /** What asks an AI about this story. In one with others it looks first who has agreed. */
  readonly stream: typeof stream;
  /** Replies since one last had to wait for that. */
  private sinceCaughtUp = BETWEEN_CATCHING_UP;
  /** The same for the Ledger. */
  private sinceNoted = BETWEEN_NOTING;
  private readonly line = new Line();
  private readonly waits: Waits;
  /** Whose reply is being written. */
  private atWork: Group | undefined;
  /** Made when they are first asked for, also while the screen is worked out. */
  private groups: Group[] = [];
  /** Goes up when one of them is gone. */
  private changes = $state(0);
  /** The last message of the user's own after which it was looked for what they enjoy. */
  private noticedAt: string | undefined;
  private noticing: AbortController | undefined;
  /** Runs out once it has been quiet for long enough. */
  private later: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: PlayingOptions) {
    this.stream = options.stream ?? stream;
    this.waits = waitsIn(options.data);
    this.reading = new Reading(options.speed ?? (() => Infinity));
    this.story = new Story(options.data, options.id, () => this.letGo());
    const { fallback, background } = options;
    const models = () => options.models().map((model) => asTuned(model, this.tuningOf(model)));
    const busy = () => this.isRunning && this.isOneAtATime;
    const beside = { story: this.story, models, fallback, background, stream: this.stream, busy };
    this.maps = new StoredMaps(options.data, options.id);
    this.story.ways = (same) => {
      const { all } = this.maps;
      if (!all.some(({ ways }) => ways.length)) return [];
      return drawnWays(mapsHere([...all], [], same)[0], options.isShared());
    };
    this.ledger = new StoryLedger({
      ...beside,
      maps: () => this.maps.all,
      isByOthers: async () => {
        const { saved } = this.story;
        return !saved || !(await hasOwnMap(options.data, saved, this.isShared).catch(() => false));
      },
      ...(options.mapOthers && { others: options.mapOthers }),
      onsetout: (headings) => this.places.setOut(headings),
    });
    const writing = () => this.writing !== undefined;
    this.memory = new StoryMemory({
      ...beside,
      data: options.data,
      writing,
      compare: (...asked) => this.director.compare(...asked),
      isByOthers: () => this.isByOthers(),
    });
    const { data, id } = options;
    const { story, memory } = this;
    this.places = new StoryPlaces({
      data,
      id,
      story,
      memory,
      ledger: () => this.ledger,
      isShared: () => options.isShared(),
      meeting: (group, other) => this.meeting(group, other),
      ...(options.mapOthers && { others: options.mapOthers }),
    });
    const deciders = options.deciders ?? (() => []);
    this.director = new StoryDirector({
      story: this.story,
      deciders,
      decide: options.decide ?? decide,
      writers: options.models,
      stream: this.stream,
      happened: (moment, message, found) =>
        void addEvents(this, message, eventsOf(moment, this.story.find(message.id) ?? message, found)),
      hinted: (message, notes) => void addHints(this.story, message, notes),
      isShared: () => options.isShared(),
    });
  }

  async open(): Promise<void> {
    // Before anything can be sent, or the first reply would go without them.
    await Promise.all([this.options.levels?.loaded, this.options.close?.loaded, this.options.tired?.loaded]);
    await this.story.open();
    this.takeUp();
    await Promise.all([this.memory.open(), this.maps.open(), this.places.open()]);
  }

  close(): void {
    this.story.close();
  }

  /** Puts back what the user had typed when they left the story. */
  private takeUp(): void {
    const { data, id } = this.options;
    const unsent = this.story.saved && unsentIn(data).get(id);
    if (!unsent) return;
    unsentIn(data).delete(id);
    ({ text: this.draft, beside: this.beside, picked: this.picked, going: this.places.going } = {
      picked: undefined,
      going: undefined,
      ...unsent,
    });
  }

  private leaveUnsent(): void {
    const { data, id } = this.options;
    const { draft: text, beside, picked, places } = this;
    if (!(text + beside).trim() || data.problem === "closed") return;
    const { going } = places;
    unsentIn(data).set(id, { text, beside, ...(picked && { picked }), ...(going && { going }) });
  }

  private letGo(): void {
    this.leaveUnsent();
    for (const group of this.groups) group.stretch?.stopping.abort();
    this.groups = [];
    clearTimeout(this.later);
    this.ledger.close();
    this.maps.close();
    this.memory.close();
    this.director.close();
    this.noticing?.abort();
    this.places.close();
    this.reading.close();
    endSurprising(this);
    this.writing = this.unshown = this.unkept = undefined;
    this.draft = this.beside = "";
    this.wishes.clear();
    this.first = undefined;
    this.picked = undefined;
  }

  private clear(group: Group): void {
    group.clear();
    this.unkept = undefined;
  }

  // The groups. What the screen shows is that of the one on stage.

  /** What goes on in a group. Null is the one on stage. */
  groupAt(id: string | null): Group {
    const { saved } = this.story;
    void this.changes;
    this.settle();
    const found = this.groups.find((one) => this.idOf(one) === id);
    if (found) return found;
    const people = saved ? peopleIn(saved, id) : [];
    const made = new Group(people.find((one) => isPersona(saved!, one)));
    if (saved) {
      this.groups.push(made);
      // Svelte does not watch what was made while something was worked out. So
      // whoever asked for it asks once more, and then it is there.
      queueMicrotask(() => (this.changes += 1));
    }
    return made;
  }

  /** Another person can go off alone, or leave the story, whatever is under way. What
   * was asked for in a group goes on for those who are left, and ends with the last
   * whom anybody plays there. */
  private settle(): void {
    const { saved } = this.story;
    if (!saved) return;
    for (const group of this.groups) {
      const { id } = group;
      if (id !== null && this.idOf(group) !== id && !this.groups.some((one) => this.idOf(one) === id)) {
        group.who = peopleIn(saved, id).find((one) => isPersona(saved, one)) ?? group.who;
      }
      group.id = this.idOf(group);
    }
    const over = this.groups.filter((group) => this.isOver(group));
    if (over.length === 0) return;
    for (const { stretch } of over) stretch?.stopping.abort();
    this.groups = this.groups.filter((one) => !over.includes(one));
  }

  /** Whether nobody plays there any more. */
  private isOver({ who }: Group): boolean {
    const { saved } = this.story;
    return !!saved && !!who && groupOf(saved, who) === null && !peopleIn(saved, null).includes(who);
  }

  /** A place where only other people play, and that cannot go on without the user. */
  get stuck(): Group | undefined {
    const { saved } = this.story;
    if (!saved) return undefined;
    const own = ownOf(saved);
    const theirs = saved.elsewhere.filter(({ people }) => !people.some((one) => own.has(one)));
    return theirs
      .map(({ id }) => this.groupAt(id))
      .find(({ failure, asking, modelless }) => failure || asking || modelless);
  }

  /** Whether the place where this persona is cannot go on without the user. */
  needsYou(persona: string): boolean {
    const { saved } = this.story;
    if (!saved) return false;
    const { failure, asking, modelless } = this.groupAt(groupOf(saved, persona));
    return !!(failure || asking || modelless);
  }

  private idOf({ who }: Group): string | null {
    const { saved } = this.story;
    return saved && who ? groupOf(saved, who) : null;
  }

  get here(): Group {
    return this.groupAt(null);
  }

  get soon(): Audience | undefined {
    return this.here.soon;
  }
  /** The reply that is asked for, and not on the screen yet. */
  get coming(): Writing | undefined {
    return [this.writing, this.unshown].find((one) => one?.coming);
  }
  /** Who comes on the screen next, also while they write already. */
  get upNext(): Audience | undefined {
    return this.soon ?? this.coming?.from;
  }
  get chosen(): Audience | undefined {
    return this.here.chosen;
  }
  set chosen(who: Audience | undefined) {
    this.here.chosen = who;
  }
  get push(): Push | undefined {
    return this.here.push;
  }
  set push(push: Push | undefined) {
    this.here.push = push;
  }
  get stretch(): Stretch | undefined {
    return this.here.stretch;
  }
  /** What the user says beside the story is being sent or answered. */
  get isBusyBeside(): boolean {
    return this.isSending || this.here.isAnswered;
  }
  get paused(): boolean {
    return this.here.paused;
  }
  get mine(): boolean {
    return this.here.mine;
  }
  set mine(mine: boolean) {
    this.here.mine = mine;
  }
  get ended(): Ended | undefined {
    return this.here.ended;
  }
  get failure(): Failure | undefined {
    return this.here.failure;
  }
  /** Nobody but the user can answer that, wherever it is asked. */
  get asking(): Group["asking"] {
    return this.here.asking ?? this.stuck?.asking;
  }
  get modelless(): Group["modelless"] {
    return this.here.modelless ?? this.stuck?.modelless;
  }
  get standIn(): Group["standIn"] {
    return this.here.standIn;
  }

  private get isRunning(): boolean {
    return this.groups.some(({ stretch }) => stretch !== undefined);
  }

  get held(): boolean {
    return this.isHeld(this.here);
  }

  private isHeld(group: Group): boolean {
    // Whoever types holds only those who are with them.
    const isTyping = this.draft.trim() !== "" && group === this.here;
    const isCovered = this.covered && this.isOurs(group);
    return group.paused || group.mine || isCovered || isTyping || !!this.options.waits?.(this.idOf(group));
  }

  /** Whether the user plays somebody there, and can cut in. */
  private isOurs(group: Group): boolean {
    const { saved } = this.story;
    if (!saved) return true;
    const own = ownOf(saved);
    return peopleIn(saved, this.idOf(group)).some((one) => own.has(one));
  }

  /** The user goes on as another of their own. If those are somewhere else, the
   * screen goes there, and what goes on here goes on without it. */
  async play(id: string): Promise<boolean> {
    const { saved } = this.story;
    if (!saved || saved.playing === id) return false;
    if (groupOf(saved, id) !== null) {
      this.here.who = saved.playing;
      this.draft = this.places.stay(this.draft);
      this.places.news = [];
    }
    return this.story.trySave([], (now) => playAs(now, id));
  }

  /** Two groups are about to be one. Call what it gives once they are: whoever
   * was in `group` has their turns then. */
  private meeting(group: string | null, other: string | null): () => void {
    const [stays, goes] = [group, other].map((id) => this.groups.find((one) => this.idOf(one) === id));
    return () => {
      if (!stays || !goes) return;
      goes.stretch?.stopping.abort();
      this.groups = this.groups.filter((one) => one !== goes);
      this.changes += 1;
    };
  }

  /** How many replies may follow the user's message. */
  get usual(): number {
    const saved = this.story.roleplay;
    if (!saved) return 1;
    if (saved.turns.order !== "list") return saved.turns.most;
    const able = saved.cast.filter(
      ({ piece, place, muted }) => place === "stage" && !muted && piece !== saved.playing,
    );
    return Math.max(1, able.length);
  }

  /** The last message, if a person wrote it and nobody has answered. */
  get unanswered(): boolean {
    const { last, here } = this;
    return (
      last !== undefined &&
      isPerson(last.from) &&
      !(here.stretch || here.ended || here.failure || here.asking || here.modelless)
    );
  }

  /** The last message, without those that no AI is sent. */
  private get last(): SavedMessage | undefined {
    return this.story.heardHere.findLast(({ hidden }) => !hidden);
  }

  /** The last message, if it is a reply that broke off. */
  get unfinished(): SavedMessage | undefined {
    const { last } = this;
    if (!last || this.stretch || isPerson(last.from) || last.out_of_character) return undefined;
    return last.ended === "complete" ? undefined : last;
  }

  // What the user does

  /**
   * Sends what is in the message box, and has it answered. The message is saved
   * before anything is asked for, so nothing that happens later can lose it.
   */
  async send(aside: MessageReader | undefined): Promise<void> {
    if (this.isSending || !this.draft.trim() || !this.story.saved) return;
    this.isSending = true;
    const sent = await this.saveDraft(aside).finally(() => (this.isSending = false));
    if (!sent) return;
    const isDue = this.isHintDue() || this.isTasteDue();
    const look = this.look(new Stretch(this.here, null, null), newSeed(), isDue);
    // Whoever was picked answers, and then only a hint waits for it.
    const told = isDue || !this.here.chosen ? look : undefined;
    // Nobody asked the scene director about this one.
    if (this.director.seesLeaving && !told?.isLeaving) this.offerWay();
    this.answer(null, told);
  }

  /** What has been said about the story since it last went on. */
  get talkedOver(): readonly SavedMessage[] {
    const heard = this.story.heardHere.filter(({ hidden }) => !hidden);
    return heard.slice(heard.findLastIndex((one) => !one.out_of_character) + 1);
  }

  /** Who hears what is said next about the story, by the talk as it stands. */
  get readsNext(): MessageReader {
    const { saved, usualReader } = this.story;
    const own = saved && ownOf(saved);
    const mine = this.talkedOver.findLast(({ from }) => isPerson(from) && own?.has(from.persona));
    return mine?.out_of_character?.reader ?? (this.picked === undefined ? usualReader : readerOf(this.picked));
  }

  /** What the talk came to, as the user has left it. Undefined where the AI gave nothing
   * of the kind, or the user took all of it out, and with others at the table. */
  get agreement(): Agreement | undefined {
    const { agreed } = this.here;
    if (this.options.isShared()) return undefined;
    if (!agreed || agreed.lines.length === 0 || agreed.answer !== this.talkedOver.at(-1)?.id) return undefined;
    // What stands in the box goes along to the same reader.
    const { reader, usual } = agreed;
    const who = characterOf(reader);
    const words = this.beside;
    const isOpen = !who || !(this.namesOthers(words, who) || SECRET.test(words) || ASIDE.test(words));
    return usual && !isOpen ? { ...agreed, reader: usual } : agreed;
  }

  /** Changes it before it goes along. No AI has read it like this. */
  agreeOn(how: Partial<Pick<Agreement, "lines" | "reader" | "standing">>): void {
    const { agreement } = this;
    if (!agreement) return;
    const now = { ...agreement, ...how, ...(how.reader ? { usual: undefined } : {}) };
    // Other words can take a character out. They never bring one in, because a line is
    // also saved by the press that goes on, and nobody would see who hears it now.
    const who = characterOf(now.reader);
    const isOut = now.usual && who && !this.isOnlyAbout(now.lines, who);
    this.here.agreed = isOut ? { ...now, reader: now.usual! } : now;
  }

  /** `next` goes on in the story now. They have to be told what is agreed about them, or
   * they do the opposite. A pick of the user's stays. */
  tellWhoGoesOn(next: Audience | undefined): void {
    const { agreement } = this;
    if (!agreement?.usual) return;
    const told = typeof next === "object" && "character" in next && this.isOnlyAbout(agreement.lines, next.character);
    this.here.agreed = { ...agreement, reader: told ? { only: next } : agreement.usual };
  }

  /** Whether each of these lines names that character, and nobody but them and the user's
   * own persona. The AI outside the story knows every secret, so no line may say what
   * somebody does not know either. */
  private isOnlyAbout(lines: readonly string[], who: string): boolean {
    const { saved, stage } = this.story;
    if (!saved || !stage.includes(who)) return false;
    return lines.every((line) => this.isNamed(line, who) && !this.namesOthers(line, who) && !SECRET.test(line));
  }

  private isNamed(line: string, who: string): boolean {
    const said = new Set(wordsOf(line));
    const name = wordsOf(this.story.nameOf({ character: who }));
    return name.some((word) => /^\p{Lu}/u.test(word) && word !== "The" && said.has(word));
  }

  /** Whether it names somebody of the cast besides `who` and the user's own persona. */
  private namesOthers(line: string, who: string): boolean {
    const { saved } = this.story;
    return !!saved && saved.cast.some(({ piece }) => piece !== who && piece !== saved.playing && this.isNamed(line, piece));
  }

  /** The talks that were put away for the lines they came to, by the id of those lines. */
  get putAway(): ReadonlyMap<string, readonly string[]> {
    const { branch, saved } = this.story;
    const own = saved ? ownOf(saved) : new Set<string>();
    const found = new Map<string, readonly string[]>();
    let talk: SavedMessage[] = [];
    for (const [index, one] of branch.entries()) {
      if (!one.out_of_character) talk = [];
      else if (one.hidden) talk.push(one);
      else if (isPerson(one.from) && own.has(one.from.persona)) {
        // Without an answer it was hidden by hand, and with one after it this is a talk still.
        const isFor = talk.some(({ from }) => from === "outside") && branch[index + 1]?.from !== "outside";
        if (isFor) found.set(one.id, talk.filter((line) => !isDeleted(line)).map(({ id }) => id));
        if (!one.out_of_character.standing || isFor) talk = [];
      } else talk = [];
    }
    return found;
  }

  /** Has a talk that was put away read again, in place of the lines it came to. */
  async reopen(lines: SavedMessage): Promise<void> {
    const ids = this.putAway.get(lines.id);
    if (!ids) return;
    // If it breaks off in between, too much is read and nothing is lost.
    const isBack = await this.story.trySave(() => ids.flatMap((id) => this.story.find(id) ?? []).map((one) => ({ ...one, hidden: false })));
    if (isBack) await this.delete(lines);
  }

  /** Says something about the story, and has it answered from outside of it. A reply
   * that is being written in the story goes first, and nobody follows it. */
  async sendBeside(reader: MessageReader): Promise<void> {
    if (this.isSending || !this.beside.trim() || !this.story.saved) return;
    this.isSending = true;
    let sent = false;
    try {
      await this.letFinish();
      if (this.story.state === "open") sent = await this.saveDraft(reader, "beside");
    } finally {
      this.isSending = false;
      this.first = undefined;
    }
    if (sent) this.answer();
  }

  /** Waits for the reply that the user sees arriving, or that is still to come. */
  private async letFinish(): Promise<void> {
    const { here } = this;
    const { stretch } = here;
    const arriving = this.writing;
    if (!stretch || !arriving || arriving.coming || arriving.from === "outside") return;
    this.first = arriving.from as Audience;
    while (here.stretch === stretch && this.writing?.id === arriving.id) {
      await new Promise((done) => setTimeout(done, TICK_MS));
    }
  }

  /**
   * Who goes on in the story after a talk about it, unless the user picks: a character
   * who alone read it, or whom the AI named. Undefined where it is as after any message.
   */
  afterTalk(reader: MessageReader): Audience | undefined {
    const { saved, stage } = this.story;
    if (!saved) return undefined;
    const able = (id: string) =>
      stage.includes(id) && !isPersona(saved, id) && !saved.cast.some(({ piece, muted }) => piece === id && muted);
    const only = reader === "everyone" ? undefined : reader.only;
    if (typeof only === "object" && able(only.character)) return only;
    const hasNarrator = saved.narrator.style !== "none";
    const named = this.here.named?.trim().toLowerCase();
    if (named === "narrator" && hasNarrator) return named;
    const words = (id: string) => this.story.nameOf({ character: id }).toLowerCase();
    const whole = stage.filter((id) => words(id) === named);
    // Models like to leave the surname out.
    const meant = whole.length ? whole : stage.filter((id) => named && words(id).split(/\s+/).includes(named));
    if (meant.length === 1 && able(meant[0]!)) return { character: meant[0]! };
    return only === "narrator" && hasNarrator ? only : undefined;
  }

  /**
   * Ends the talk about the story, and lets the story go on with `who`. What it came
   * to goes along, and the talk itself is put away. Without that all of it is read by
   * `reader`. What is still being written goes along too, and nobody answers it. Null
   * for `who` is the user's own pick that it is as after any message.
   */
  async goOnWithStory(reader: MessageReader, who?: Audience | null): Promise<void> {
    if (this.isSending) return;
    const { agreement, here } = this;
    const next = who === undefined ? this.afterTalk(agreement?.reader ?? reader) : who;
    if (agreement || this.beside.trim()) {
      this.isSending = true;
      const sent = await this.saveDraft(agreement?.reader ?? reader, "beside", agreement).finally(() => (this.isSending = false));
      if (!sent) {
        here.agreed = agreement;
        return;
      }
    }
    here.chosen = next ?? undefined;
    // Then it runs on, as after a message of one's own.
    this.begin(new Stretch(here, null, this.newest));
  }

  /** Whether it is in the story now. With `agreed` those lines go first, and the talk they
   * come from is kept out of what any AI is sent. */
  private async saveDraft(aside: MessageReader | undefined, box: "draft" | "beside" = "draft", agreed?: Agreement): Promise<boolean> {
    const typed = this[box];
    // What has been written of a reply stays, as if they had been interrupted.
    // Another version of a reply elsewhere would leave this message behind.
    const others = this.groups.filter(({ reply }) => reply?.task.again);
    await this.halt(this.here, ...others);
    const { story, places } = this;
    const { saved } = story;
    if (!saved) return false;
    // Looked at again after that wait.
    if (agreed && this.options.isShared()) return false;
    // Only here, at the moment of sending. Elsewhere these are ordinary signs.
    const marked = typedOutOfCharacter(typed);
    const reader = aside ?? (marked === undefined ? undefined : story.usualReader);
    // Nobody goes anywhere by what is said about the story.
    const going = reader === undefined && places.on ? places.going : undefined;
    const trip = going && places.arrive(going);
    const id = crypto.randomUUID();
    const words = marked ?? typed.trim();
    const own = ownOf(saved);
    // What others at the table say stays, and so does what the user wants kept.
    const over = agreed
      ? this.talkedOver.filter(({ from, out_of_character: how }) => from === "outside" || (isPerson(from) && own.has(from.persona) && !how?.standing))
      : [];
    // Made only when it is saved, because a reply elsewhere may come before it.
    const message = () => {
      const made = story.message({
        id,
        from: { persona: saved.playing },
        name: story.persona?.name ?? "",
        text: agreed ? [...agreed.lines, words].filter(Boolean).join("\n") : words,
        out_of_character: reader === undefined ? null : { reader, standing: agreed?.standing ?? false },
        stamp: reader === undefined ? places.stampFor(null) : null,
        ...trip?.message,
      });
      // An event that was changed here could begin by its old words.
      if (story.unsure) return made;
      return { ...made, events: eventsOf(this.now(here), made, [], trip?.change(saved) ?? saved) };
    };
    const { here } = this;
    here.who = saved.playing;
    this.clear(here);
    const isSaved = await story.trySave(
      // The lines first. If it breaks off, too much is read and nothing is lost.
      () => [message(), ...over.flatMap((one) => story.find(one.id) ?? []).map((one) => ({ ...one, hidden: true }))],
      (now) => ({ ...(trip?.change(now) ?? now), newest: id }),
    );
    if (!isSaved) return false;
    // The user left while it was being saved, so it is not unsent after all.
    if (story.isClosed()) {
      unsentIn(this.options.data).delete(this.options.id);
      return false;
    }
    places.sent(trip !== undefined);
    const sent = story.find(id)!;
    void rememberEvents(this, id, sent.events);
    // The reply that is being written elsewhere comes after it.
    if (this.writing && !this.isThere(this.writing.id)) this.writing.after = id;
    await places.follow(sent, true);
    await places.callIn(sent);
    if (!trip && !this.director.seesLeaving) places.offerWay(sent);
    // Words added while it was being saved stay.
    if (this[box].startsWith(typed)) this[box] = this[box].slice(typed.length);
    return true;
  }

  /** Whether it is a message already, such as a reply that is being finished. */
  private isThere(id: string): boolean {
    return this.story.find(id) !== undefined;
  }

  /** Has the last message of a group answered. `look` is what the scene director was
   * just asked about it. */
  answer(group: string | null = null, look?: Look): void {
    const last = group === null ? this.last : this.lastIn(group);
    const aside = last?.out_of_character
      ? this.task({ speaker: "outside", aim: "answer" })
      : undefined;
    const stretch = new Stretch(this.groupAt(group), null, this.newest);
    stretch.moment = look;
    this.begin(stretch, aside);
  }

  /** The last message that a group has heard and an AI is sent. */
  lastIn(group: string | null): SavedMessage | undefined {
    const { saved, branch } = this.story;
    if (!saved) return undefined;
    const isHeard = isHeardIn(saved, group);
    return branch.findLast((one) => !one.hidden && isHeard(one));
  }

  /** Lets the characters talk among themselves until the scene comes to rest, or after
   * `most` replies. */
  talk(most = Infinity, group: string | null = null): void {
    const limit = this.story.saved?.talk.limit;
    const talk = limit === undefined ? null : Math.min(limit, most);
    this.begin(new Stretch(this.groupAt(group), talk, this.newest));
  }

  /** Makes someone the next to speak, once, or takes that back. */
  call(who: Audience, group: string | null = null): void {
    const there = this.groupAt(group);
    const { chosen, stretch } = there;
    const back = chosen !== undefined && speakerId(chosen) === speakerId(who);
    there.chosen = back ? undefined : who;
    const { coming } = this;
    // What the user asked outside the story is answered in any case.
    if (coming && coming.from !== "outside" && stretch && there === this.here && there.reply && !back) {
      // They are next already.
      if (speakerId(coming.from) === speakerId(who)) there.chosen = undefined;
      else {
        there.reply.dropped = true;
        there.reply.stopping.abort();
      }
    }
    // Somebody who was asked for with nobody talking gives that one reply.
    if (!stretch) {
      if (!back) this.begin(new Stretch(there, 1, this.newest));
    } else if (back && stretch.talk === 1 && this.atWork !== there) void this.halt(there);
  }

  /** Sends somebody out of the scene, and with them what they are writing. Gives the way
   * back, or nothing if it was not saved. */
  async sendOut(who: string): Promise<(() => Promise<void>) | undefined> {
    const back = await this.places.sendOut(who);
    if (!back) return undefined;
    const { here, coming, writing } = this;
    const isThem = (one: { from: Audience } | undefined) => one !== undefined && speakerId(one.from) === who;
    if (here.chosen && speakerId(here.chosen) === who) here.chosen = undefined;
    // Nobody has seen any of it, so somebody else can be next.
    if (isThem(coming) && here.reply && here.stretch?.talk !== 1) {
      here.reply.dropped = true;
      here.reply.stopping.abort();
    } else if (isThem(coming) || isThem(writing)) await this.stop();
    return back;
  }

  /** Holds them after the reply being written, or lets them go on. */
  hold(): void {
    const { here } = this;
    here.paused = !(here.paused || here.mine);
    here.mine = false;
  }

  /** The user has read the last reply, and wants the next one now. */
  goAhead(): void {
    const { here } = this;
    if (here.soon) here.hurried = true;
    this.reading.end();
  }

  /** Nobody is looking any more. They do not go on by themselves. Where only other
   * people play, those are looking. */
  away(): void {
    this.reading.all();
    for (const group of this.groups) if (group.stretch && this.isOurs(group)) group.paused = true;
  }

  /** Has the reply written before old messages are read. */
  answerFirst(): void {
    this.catchingUp?.abort();
  }

  /** Ends the reply and the stretch. What has been written stays. */
  async stop(group: string | null = null): Promise<void> {
    const there = this.groupAt(group);
    const { stretch } = there;
    if (!stretch) return;
    await this.halt(there);
    if (there === this.here) this.reading.end();
    there.chosen = undefined;
    if (stretch.ids.length > 0) this.finish(stretch, "stopped");
  }

  /** Whether nothing but the last stretch would go. Elsewhere the story may have
   * gone on meanwhile. */
  get canTakeBack(): boolean {
    const { ended, here } = this;
    if (!ended || ended.ids.length === 0 || here.stretch) return false;
    const { branch } = this.story;
    const since = branch.slice(branch.findIndex(({ id }) => id === ended.from) + 1);
    return since.every(({ id }) => ended.ids.includes(id));
  }

  /** Goes back to before the last stretch. */
  async takeBack(): Promise<void> {
    const { ended } = this;
    if (!ended || !this.canTakeBack) return;
    await this.leave();
    const { branch } = this.story;
    const since = branch.slice(branch.findIndex(({ id }) => id === ended.from) + 1).reverse();
    const back = since.flatMap(({ id }) => this.places.before(id) ?? []);
    await this.story.rewind(ended.from, (now) => back.reduce((then, change) => change(then), now));
  }

  // Changing the past. What was written after the place that changes stays, as
  // another version. Whatever is being written ends first.

  /** Shows another version of a message. */
  async flip(message: SavedMessage, at: number): Promise<void> {
    await this.leave();
    const { story } = this;
    const from = this.newest;
    await story.flip(message, at);
    const to = this.newest;
    if (!from || !to || story.find(to)?.after !== message.after || from !== message.id) return;
    const change = this.places.between(from, to);
    if (change) await story.trySave([], change);
  }

  /** Has a reply written again, as another version of it. `wish` is what the user wants
   * to be different. It goes along with this one request, like a nudge of their own. */
  async rewrite(message: SavedMessage, length?: NewLength, wish = ""): Promise<void> {
    const { from, after, out_of_character } = message;
    if (isPerson(from)) return;
    await this.leave();
    const again = this.story.find(message.id);
    if (!again) return;
    const aim = out_of_character ? "answer" : "reply";
    const push = wish.trim() ? { own: wish.trim() } : undefined;
    this.begin(new Stretch(this.here, 1, after), this.task({ speaker: from, aim, after, again, length, push }));
  }

  /** Has the last reply go on from where it broke off. */
  finishReply(): void {
    const { unfinished } = this;
    if (!unfinished) return;
    const { from, id } = unfinished;
    const what = { speaker: from as Audience, aim: "continue" as const, finishes: id };
    this.begin(new Stretch(this.here, 1, this.newest), this.task(what));
  }

  /** Goes back to a message, to go on from there in another way. */
  async goBack(message: SavedMessage): Promise<boolean> {
    await this.leave();
    return this.story.goTo(message.id);
  }

  /** Goes on to where the story was before the user went back. */
  async goOn(): Promise<void> {
    await this.leave();
    await this.story.goOn();
  }

  /** Deletes what a message says, for good. */
  async delete(message: SavedMessage): Promise<boolean> {
    await this.leave();
    return this.story.delete(message);
  }

  /** Everything ends that is being written, in every place. */
  private async leave(): Promise<void> {
    await this.halt(...this.groups);
    this.places.news = [];
    for (const group of this.groups) {
      this.clear(group);
      group.chosen = undefined;
    }
  }

  /** Asks the same speaker again after a failure, and keeps the count. What came
   * of the failed reply stays as a version. */
  retry(group = this.here): void {
    if (group.failure) this.resume(group, group.failure.task);
  }

  /** The user agreed that this AI service reads the story. */
  async allow(): Promise<void> {
    const { asking } = this;
    const group = this.groups.find((one) => one.asking === asking);
    if (!asking || !group) return;
    const saved = await this.story.allow(asking.model.ref);
    if (!saved || group.asking !== asking) return;
    // In a story with others it waits for them too. The screen says for whom.
    if (this.story.saved && mayRead(this.story.saved, asking.model.ref)) this.resume(group, asking.task);
    else this.clear(group);
  }

  /** Tries once more to save a reply that could not be saved. */
  async keepReply(): Promise<void> {
    const { unkept } = this;
    if (!unkept || this.isRunning) return;
    try {
      await unkept.keep();
      if (this.unkept === unkept) this.unkept = undefined;
    } catch (error) {
      if (this.unkept === unkept) this.unkept = { ...unkept, why: saveProblem(error, "") };
    }
  }

  /** The user did not agree, or chose no model. Nothing was sent. */
  decline(): void {
    const { here, stuck } = this;
    this.clear(here.asking || here.modelless || !stuck ? here : stuck);
  }

  /** Sets a model, and carries on with whatever was waiting for one. */
  async useModel(voice: Audience | "everyone", model: ModelRef): Promise<void> {
    const group = this.writing?.slow ? (this.atWork ?? this.here) : this.here;
    const slow = this.writing?.slow ? group.reply : undefined;
    if (slow) {
      group.waiting = group.stretch;
      slow.stopping.abort();
      await group.running;
    }
    if (!(await this.story.trySave([], (now) => withModel(now, voice, model)))) return;
    const { stuck } = this;
    this.resume(group, slow?.task ?? taskOf(group));
    if (stuck && stuck !== group) this.resume(stuck, taskOf(stuck));
  }

  // One stretch

  private get newest(): string | null {
    return this.story.branch.at(-1)?.id ?? null;
  }

  private task(what: Pick<Task, "speaker" | "aim"> & Partial<Task>): Task {
    return { after: this.newest, seed: newSeed(), more: false, left: null, ...what };
  }

  private begin(stretch: Stretch, first?: Task): void {
    const { group } = stretch;
    if (group.stretch || !this.story.saved) return;
    this.clear(group);
    if (group === this.here) this.reading.end();
    this.run(stretch, first);
  }

  /** Goes on with `task` where something interrupted it. */
  private resume(group: Group, task?: Task): void {
    const stretch = group.waiting;
    if (group.stretch || !stretch) return;
    this.clear(group);
    this.run(stretch, task);
  }

  private run(stretch: Stretch, task?: Task): void {
    const { group } = stretch;
    group.stretch = stretch;
    askAgain();
    this.makeWay();
    stretch.failed = [];
    this.ledger.news = [];
    group.running = this.go(stretch, task)
      .catch((error: unknown) => {
        if (!stretch.signal.aborted) this.failed(stretch, error);
      })
      .finally(() => {
        group.running = group.reply = group.stretch = group.soon = undefined;
        // The next message does not wait for it.
        if (stretch.ids.length > 0 || this.isOneAtATime) void this.read();
      });
  }

  /** Whether work beside the story would hold up a reply. */
  private get isOneAtATime(): boolean {
    const { models, fallback, background } = this.options;
    const { saved } = this.story;
    const model = saved && backgroundModel(saved, models(), fallback(), background?.());
    return model !== undefined && isAtHome(model);
  }

  /** What is done beside the story, one after another. On a computer at home it
   * waits until nothing has been asked for a while. */
  private async read(): Promise<void> {
    clearTimeout(this.later);
    if (this.story.state !== "open") return;
    if (this.isOneAtATime) {
      if (!this.isRunning) this.later = setTimeout(() => void this.readNow(), quiet.ms);
    } else await this.readNow();
  }

  private async readNow(): Promise<void> {
    await this.ledger.read();
    await this.memory.read();
    await this.noticeTaste();
  }

  /** Ends what is being done beside the story, if a reply would wait for it. */
  private makeWay(): void {
    clearTimeout(this.later);
    if (!this.isOneAtATime) return;
    this.ledger.interrupt();
    this.memory.interrupt();
    this.noticing?.abort();
  }

  private async halt(...groups: readonly Group[]): Promise<void> {
    for (const { stretch } of groups) stretch?.stopping.abort();
    await Promise.all(groups.map(({ running }) => running));
  }

  private async go(stretch: Stretch, task?: Task): Promise<void> {
    for (;;) {
      this.settle();
      stretch.signal.throwIfAborted();
      const { waits } = this.options;
      const isWaiting = () => waits?.(this.idOf(stretch.group)) ?? false;
      if (isWaiting()) await this.until(stretch, Infinity, () => !isWaiting());
      task ??= await this.next(stretch);
      if (!task) return;
      let isIn = true;
      const leave = () => {
        if (!isIn) return;
        isIn = false;
        this.atWork = undefined;
        this.line.leave();
      };
      const reply: Reply = { task, stopping: new AbortController(), leave };
      stretch.group.reply = reply;
      const turn = this.line.enter(stretch.signal);
      if (turn) await turn;
      this.atWork = stretch.group;
      stretch.group.isAnswered = task.speaker === "outside";
      const written = await this.write(stretch, reply).finally(() => {
        stretch.group.isAnswered = false;
        leave();
      });
      if (written === "stop" || task.speaker === "outside") return;
      if (written === "saved") void this.read();
      stretch.group.reply = task = undefined;
    }
  }

  /** Decides who speaks, and waits until it is time. */
  private async next(stretch: Stretch): Promise<Task | undefined> {
    const seed = newSeed();
    const { ids, talk, group } = stretch;
    // Only the first answer to the user's own message comes at once.
    const pauses = ids.length > 0 || talk !== null;
    let spent = 0;
    if (stretch.moment && ids.length === 0) {
      const { moment } = stretch;
      await this.isAnswered(stretch, moment);
      // Trying again does not go there once more.
      const isNew = !stretch.hasGone;
      stretch.hasGone = true;
      const gone = moment.found?.gone;
      const last = gone ? lastHeard(this.now(group)) : undefined;
      if (isNew && last && gone) await this.places.goWith(last, gone);
      else if (isNew && moment.isLeaving && !moment.found) this.offerWay();
      // Without an answer the rules decide, and so they do once others are there.
      stretch.said = gone ? null : (moment.found?.said ?? null);
    }
    if (stretch.isNew) {
      const look = this.look(stretch, seed);
      if (look && !group.chosen) spent = await this.beDirected(stretch, look, seed);
      const began = Date.now();
      if (talk !== null && talk > 1 && stretch.isNew && !group.chosen) {
        await this.until(stretch, 0, () => false);
        await this.askWhoIsNext(stretch, seed);
      }
      spent += Date.now() - began;
      stretch.isNew = false;
      if (ids.length > 0) this.chooseLore(group);
    }
    for (;;) {
      const turn = this.whoIsNext(stretch, seed);
      if ("stop" in turn) {
        // Trying again begins with whoever should have spoken.
        if (turn.stop === "no_words") throw new Unwritten("empty", stretch.failed[0]);
        return this.finish(stretch, turn.stop);
      }
      if (this.mustCatchUp) {
        spent += await this.catchUp(stretch, (signal) => this.memory.catchUp(signal));
        this.sinceCaughtUp = 0;
        // The user may have picked somebody meanwhile.
        continue;
      }
      if (this.mustNote(stretch)) {
        spent += await this.catchUp(stretch, (signal) => this.ledger.catchUp(signal));
        this.sinceNoted = 0;
        continue;
      }
      const { speaker, more, left: nearing } = turn.speak;
      if (pauses) {
        const pause = (this.story.saved?.talk.pause ?? 0) * 1000;
        // Whoever has been on the screen for the whole pause need not wait again.
        const isKnown = this.expect(group, speaker as Audience);
        const decided = this.choices(group);
        // They have been waited for already.
        const again = stretch.failed.length === 1 && !group.chosen;
        const least = Math.max(pause - spent, isKnown ? 0 : Math.min(pause, 1000));
        const wait = again ? 0 : Math.max(least, this.unread(group, speaker as Audience));
        spent = 0;
        // Whoever was just picked goes first instead.
        const isOther = () => this.choices(group) !== decided;
        await this.until(stretch, wait, () => group.hurried || isOther());
        if (isOther()) continue;
        group.soon = undefined;
        group.hurried = false;
      }
      const { chosen, push } = group;
      if (chosen) stretch.failed = [];
      group.chosen = undefined;
      group.push = undefined;
      const what = { speaker: speaker as Audience, aim: "reply" as const, seed, chosen, more };
      // What a reply that is written again was asked for is not for another one.
      const last = stretch.failed.at(-1);
      const before = last?.again ? undefined : last?.push;
      return this.task({ ...what, left: nearing, push: push ?? before, directed: stretch.nudge });
    }
  }

  /** Shows who is next. Whether that was on the screen already. */
  private expect(group: Group, who: Audience): boolean {
    if (group.soon && speakerId(group.soon) === speakerId(who)) return true;
    const pause = (this.story.saved?.talk.pause ?? 0) * 1000;
    group.soonIn = Math.max(pause, this.restOf(group)) / 1000;
    group.soon = who;
    return false;
  }

  /** How long the user still reads the last reply. Nobody reads along elsewhere. */
  private restOf(group: Group): number {
    return group === this.here ? this.reading.rest : 0;
  }

  /** How long to wait for that before `who` is asked. A model that thinks for long is
   * asked earlier, and thinks while the user reads. */
  private unread(group: Group, who: Audience): number {
    const { roleplay } = this.story;
    const { models, fallback } = this.options;
    const model = roleplay && modelFor(roleplay, who, models(), fallback())?.model;
    return this.restOf(group) - (model ? this.waits.last(model.ref) : 0);
  }

  /**
   * On a computer at home memory waits for a quiet moment. If none ever comes,
   * old messages would drop out of the prompt with nobody having read them.
   */
  private get mustCatchUp(): boolean {
    return (
      this.sinceCaughtUp >= BETWEEN_CATCHING_UP && this.isOneAtATime && this.memory.isBehind
    );
  }

  /**
   * The same for the Ledger, which reads only the newest messages: while they talk among
   * themselves, what somebody took off at the beginning would never be noted. The answer
   * to the user's own message does not wait for it.
   */
  private mustNote({ ids }: Stretch): boolean {
    return (
      ids.length > 0 &&
      this.sinceNoted >= BETWEEN_NOTING &&
      this.isOneAtATime &&
      this.ledger.isBehind
    );
  }

  /** Lets something be read before the next reply. Gives how long it took. */
  private async catchUp(
    stretch: Stretch,
    read: (signal: AbortSignal) => Promise<void>,
  ): Promise<number> {
    const began = Date.now();
    const skipping = new AbortController();
    const signal = AbortSignal.any([stretch.signal, skipping.signal]);
    stretch.group.soon = undefined;
    this.catchingUp = skipping;
    try {
      const ended = new Promise<void>((done) => signal.addEventListener("abort", () => done()));
      await Promise.race([read(signal), ended]);
    } finally {
      this.catchingUp = undefined;
    }
    // Sending a message ends it too. Then it is still to be done.
    stretch.signal.throwIfAborted();
    return Date.now() - began;
  }

  /** Everything the user can change while they wait. */
  private choices({ chosen }: Group): string {
    const { turns, cast } = this.story.roleplay ?? {};
    return JSON.stringify([chosen, turns, cast]);
  }

  /** Who is there and may speak, and how they take turns. */
  private company(group: Group): string {
    const { saved } = this.story;
    if (!saved) return "";
    const there = new Set(peopleIn(saved, this.idOf(group)));
    const muted = saved.cast.filter((one) => one.muted && there.has(one.piece)).map(({ piece }) => piece);
    return JSON.stringify([[...there].sort(), muted.sort(), saved.turns]);
  }

  /** Waits for so long, not counting the time in which it is held. If something
   * changed first, gives how much of it was left. */
  private async until(
    stretch: Stretch,
    ms: number,
    changed: () => boolean,
  ): Promise<number | undefined> {
    for (let left = ms; ; ) {
      stretch.signal.throwIfAborted();
      if (changed()) return Math.max(left, 0);
      if (!this.isHeld(stretch.group) && left <= 0) return undefined;
      const began = Date.now();
      await new Promise((done) => setTimeout(done, TICK_MS));
      if (!this.isHeld(stretch.group)) left -= Date.now() - began;
    }
  }

  /** In "Let them talk" somebody always follows. */
  private turns(stretch: Stretch, turns: Turns): Turns {
    return turns.order === "manual" && stretch.talk !== null && stretch.talk > 1
      ? { ...turns, order: "natural" }
      : turns;
  }

  private whoIsNext(stretch: Stretch, seed: number) {
    const moment = this.now(stretch.group);
    const { failed, said } = stretch;
    const turns = this.turns(stretch, moment.roleplay.turns);
    const scene = sceneOf(moment, "narrator", seed);
    // Somebody can be meant by what they do or wear. No more than the user's own persona sees.
    if (scene.ledger) scene.ledger = this.ledger.tell({ character: moment.roleplay.playing }, SEEN, moment);
    if (stretch.group.chosen || failed.length === 0) {
      return nextTurn({ ...scene, chosen: stretch.group.chosen }, turns, this.count(stretch), said);
    }
    const as = { ...scene, chosen: failed[0]!.chosen };
    const speakers = failed.map(({ speaker }) => speaker);
    return afterEmpty(as, turns, this.count(stretch), said, speakers);
  }

  private count({ ids, talk, waited, rested, nudged }: Stretch) {
    return { replies: ids.length, talk, waited, rested, nudged };
  }

  /** Shows the newest message to the scene director, if there is one. */
  private look(stretch: Stretch, seed: number, isDue = false): Look | undefined {
    try {
      const moment = this.now(stretch.group);
      const message = lastHeard(moment);
      if (!message || message.hidden) return undefined;
      const turns = this.turns(stretch, moment.roleplay.turns);
      const { said } = stretch;
      return this.director.look(moment, message, turns, this.count(stretch), said, seed, isDue);
    } catch {
      // The story goes on without it, and says what is wrong if that matters.
      return undefined;
    }
  }

  // Hints of a hidden wish

  /** Whether one waits for whoever may answer now. Then the scene director is asked if
   * this is its moment. */
  private isHintDue(): boolean {
    const { model, asking } = this.director;
    // Each question hands the whole branch over, so it is not asked in vain.
    if (!model || asking || this.options.isShared() || this.last?.out_of_character) return false;
    try {
      const moment = this.now(this.here);
      // The answer is the same for every voice that an AI writes.
      const task = this.task({ speaker: "narrator", aim: "reply" });
      return this.hintFor(task, moment) !== null;
    } catch {
      return false;
    }
  }

  /**
   * The hint that this reply is given, if any: only in answer to the user, or the same
   * once more for another version of a reply. Never in a story that is open to others.
   */
  private hintFor(task: Task, moment: Moment, stretch?: Stretch): DueHint | null {
    const { speaker, aim, seed, again } = task;
    if (this.options.isShared() || aim !== "reply" || speaker === "outside") return null;
    try {
      if (again) return again.hints.length ? hintAgain(storyOf(moment, seed), again.hints) : null;
      const last = lastHeard(moment);
      if (!last || !isPerson(last.from) || last.out_of_character) return null;
      // Each place has a persona of its own.
      if (!moment.pieces.get(moment.roleplay.playing)?.wishes.length || (stretch?.talk ?? 1) > 1) return null;
      if (stretch?.moment?.isMoment === false) return null;
      return hintDue(storyOf(moment, seed), speaker);
    } catch {
      // Nobody's reply may be lost over this.
      return null;
    }
  }

  // What the user enjoys

  /**
   * What the narrator's reply makes room for, if anything. Never in a story that is open
   * to others, and only what the user lets the service of this model have.
   */
  private tasteFor(task: Task, moment: Moment, model: Choice, stretch?: Stretch): DueTaste | null {
    const { speaker, aim, seed } = task;
    const { taste } = this.options;
    if (!taste || this.options.isShared() || aim !== "reply" || speaker !== "narrator") return null;
    try {
      const lines = taste.for(moment.roleplay.playing, model);
      if (lines.length === 0) return null;
      const due = tasteDue(storyOf(moment, seed), lines, speaker);
      const look = stretch?.moment;
      // Where the scene director picked the narrator, it was not asked if the scene is calm.
      const isCalm = look?.isMoment ?? look?.found?.said !== "narrator";
      return due && !isCalm ? { ...due, cue: null } : due;
    } catch {
      // Nobody's reply may be lost over this.
      return null;
    }
  }

  /** Whether the narrator's next reply would make room for something. Then the scene
   * director is asked whether the scene is calm, and nothing more. */
  private isTasteDue(): boolean {
    const { model, asking } = this.director;
    if (!this.options.taste || !model || asking || this.last?.out_of_character) return false;
    try {
      const moment = this.now(this.here);
      const { models, fallback } = this.options;
      const turn = this.whoIsNext(new Stretch(this.here, null, null), newSeed());
      if ("stop" in turn || turn.speak.speaker !== "narrator") return false;
      const narrator = modelFor(moment.roleplay, "narrator", models(), fallback());
      const task = this.task({ speaker: "narrator", aim: "reply" });
      return narrator !== undefined && Boolean(this.tasteFor(task, moment, narrator.model)?.cue);
    } catch {
      return false;
    }
  }

  /**
   * Now and then, asks the model that works beside the story what the user seems to
   * enjoy. What it says waits on a page of its own, and nothing here tells of it.
   */
  private async noticeTaste(): Promise<void> {
    const { taste, models, fallback, background } = this.options;
    const { story } = this;
    if (!taste?.looksForMore || this.options.isShared() || !story.saved || story.unsure) return;
    const before = this.noticedAt;
    let signal: AbortSignal | undefined;
    try {
      const moment = this.now(this.here);
      const own = moment.branch.filter(({ from }) => isPerson(from)).map(({ id }) => id);
      // Once for each time that it is due, which lasts for some messages.
      const at = own.indexOf(this.noticedAt ?? "");
      if (at >= 0 && own.length - at <= NOTICED_FOR) return;
      const again = moment.branch.filter((one) => !isPerson(one.from) && story.versions(one).length > 1);
      const told = storyOf(moment, 0);
      const question = askAboutTaste(told, again.map(({ id }) => id));
      const model = question && backgroundModel(story.saved, models(), fallback(), background?.());
      if (!model || !mayRead(story.saved, model.ref)) return;
      // From here on, so that a quick player or a service that fails brings no second question.
      this.noticedAt = own.at(-1);
      signal = (this.noticing = new AbortController()).signal;
      const messages = [
        { role: "system" as const, content: question.instructions },
        { role: "user" as const, content: question.question },
      ];
      const chat = { messages, params: { max_tokens: MOST_NOTICED }, background: "form" as const, context: model.context_tokens };
      let written = "";
      for await (const event of this.stream(model.target, chat, story.saved.readers, signal)) {
        if (event.type === "delta") written += event.text;
      }
      const code = readAboutTaste(told, written);
      // Meanwhile it can have been opened to others, or closed.
      if (code === null || signal.aborted || this.options.isShared() || !story.saved) return;
      const all = models();
      const areHome = story.saved.readers.every((service) => {
        const reader = all.find(({ ref }) => sameService(ref.service, service));
        return reader !== undefined && isHome(reader);
      });
      taste.notice({ code, home: areHome });
    } catch {
      // It is only help. The next time will do.
    } finally {
      // It had to make way, so it was not asked.
      if (signal?.aborted) this.noticedAt = before;
    }
  }

  /** Asks the user instead, if the scene director did not say in time. */
  private offerWay(): void {
    const last = lastHeard(this.now(this.here));
    if (last) this.places.offerWay(last);
  }

  /** Gives the scene director as long as a pause, but never long, and no time at all if
   * it was too slow the last time. Typing on does not hold it up, because the answer to
   * the user's message is not held either. */
  private async isAnswered(stretch: Stretch, look: Look): Promise<void> {
    const pause = (this.story.saved?.talk.pause ?? 0) * 1000;
    const last = look.isLeaving ? lastHeard(this.now(stretch.group)) : undefined;
    const mayHaveGone = last !== undefined && (goesSomewhere(last.text) || this.places.mayGo(last));
    const most = mayHaveGone ? GONE_MS : Math.min(pause, CALM_MS);
    if (this.director.took > most) return;
    const until = Date.now() + most;
    const decided = this.choices(stretch.group);
    while (look.found === undefined && Date.now() < until && this.choices(stretch.group) === decided) {
      stretch.signal.throwIfAborted();
      await new Promise((done) => setTimeout(done, TICK_MS));
    }
  }

  /** For the replies after this one. Nothing waits for it. */
  private chooseLore(group: Group): void {
    try {
      void this.director.chooseLore(this.now(group)).catch(() => {});
    } catch {
      // Without it, lore comes in by its words.
    }
  }

  /**
   * Gives the scene director the pause to say who is next, and goes on without
   * it if that was not enough. Gives how much of the pause that took.
   */
  private async beDirected(stretch: Stretch, look: Look, seed: number): Promise<number> {
    const { group } = stretch;
    let most = (this.story.saved?.talk.pause ?? 0) * 1000;
    const turn = this.whoIsNext(stretch, seed);
    // The likeliest, so that the user can cut in as early as without a director.
    if ("speak" in turn) {
      const who = turn.speak.speaker as Audience;
      this.expect(group, who);
      most = Math.max(most, this.unread(group, who));
    }
    const decided = this.choices(group);
    const isOver = () => group.hurried || look.found !== undefined || this.choices(group) !== decided;
    const left = await this.until(stretch, most, isOver);
    const { found } = look;
    if (found) {
      stretch.nudge = found.nudge ?? undefined;
      if (found.said !== null) {
        stretch.said = found.said;
        // That settles it, so the model that wrote the reply is not asked as well.
        stretch.isNew = false;
      }
    }
    return most - (left ?? 0);
  }

  /**
   * Small models forget to say who is next, or turn to the user too often. Asks
   * the service that wrote the last reply once more, and goes on without an
   * answer if none comes.
   */
  private async askWhoIsNext(stretch: Stretch, seed: number): Promise<void> {
    const moment = this.now(stretch.group);
    const last = moment.branch.findLast((message) => !message.out_of_character)?.from;
    const model = stretch.wrote;
    stretch.isNew = false;
    if (!model || !last || isPerson(last)) return;
    const turns = this.turns(stretch, moment.roleplay.turns);
    const scene = sceneOf(moment, last, seed);
    const question = askWhoIsNext(scene, turns, this.count(stretch), stretch.said);
    if (!question) return;
    // It was not clear enough to count without an answer.
    stretch.said = null;
    const messages = [
      { role: "system" as const, content: question.instructions },
      { role: "user" as const, content: question.question },
    ];
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), QUESTION_MS);
    const signal = AbortSignal.any([stretch.signal, late.signal]);
    const chat = { messages, params: { max_tokens: MOST_PICKED }, background: "form" as const, context: model.context_tokens };
    try {
      checkWorks(model.target);
      let answer = "";
      for await (const event of this.stream(model.target, chat, this.readers, signal)) {
        if (event.type === "delta") answer += event.text;
      }
      stretch.said = readWhoIsNext(question, answer);
    } catch {
      stretch.signal.throwIfAborted();
    } finally {
      clearTimeout(timer);
    }
  }

  private finish(stretch: Stretch, why: Ended["why"]): undefined {
    const { ids, talk, from } = stretch;
    // Nothing to explain about a single answer, which is the usual case.
    const isUsual = typeof why === "string" && why !== "no_speaker" && why !== "stopped";
    if (ids.length < 2 && (talk === 1 ? typeof why === "string" : talk === null && isUsual)) return;
    stretch.group.ended = { why, talk: talk !== null, ids, from };
  }

  private failed(stretch: Stretch, error: unknown): void {
    if (this.story.state !== "open") return;
    const { group } = stretch;
    const task = (error instanceof Unwritten && error.task) || group.reply?.task;
    group.waiting = stretch;
    if (error instanceof AiError) {
      const { problem, detail } = error;
      group.failure = { task, problem, detail, why: explain(error) };
    } else if (error instanceof Unwritten || error instanceof NoPersona) {
      const why = error instanceof Unwritten ? error.why : "persona";
      group.failure = { task, problem: why, detail: null, why: UNWRITTEN[why] };
    } else if (!this.unkept) {
      this.story.unsaved = saveProblem(error);
    }
  }

  // One reply

  /** Whom the others in the story have met. Undefined in a story of one's own. */
  get met(): readonly string[] | undefined {
    return this.options.met?.();
  }

  private moment(...of: Parameters<Story["moment"]>): Moment {
    const moment = this.story.moment(...of);
    if (!moment) throw new Unwritten("prompt");
    if (this.story.unsure) throw new Unwritten(this.story.arriving ? "arriving" : "unsure");
    return { ...moment, met: this.met, levels: this.levels, close: this.closeMenus };
  }

  /** Never where the story is open to others, also before the first one is in it. */
  private get levels(): Moment["levels"] {
    return this.options.isShared() ? undefined : this.options.levels?.notes;
  }

  /** The same. */
  private get closeMenus(): Moment["close"] {
    const { close } = this.options;
    return this.options.isShared() || close?.problem ? undefined : close?.menus;
  }

  /** The moment as it is for a group. */
  private now(group: Group): Moment {
    this.settle();
    group.stretch?.signal.throwIfAborted();
    return this.moment(this.newest, undefined, this.idOf(group));
  }

  /** The moment for whom the user plays, also while a request is refused.
   * Undefined if the story is closed. */
  get momentHere(): Moment | undefined {
    const moment = this.story.moment(this.newest, undefined, this.idOf(this.here));
    return moment && { ...moment, met: this.met, levels: this.levels, close: this.closeMenus };
  }

  tuningOf({ ref }: Choice): Tuning | null {
    return this.options.tuningOf?.(ref) ?? null;
  }

  /** What a reply comes after. Usually that was clear when it was asked for, but
   * what a person or another group has written since must not be lost. A reply that
   * somebody gave up on is, because this one stands in its place. */
  private follows(after: string | null, group: Group, isAbout = false): string | null {
    const { saved, branch } = this.story;
    const id = this.idOf(group);
    const since = branch.slice(branch.findIndex((one) => one.id === after) + 1);
    const counts = (one: SavedMessage) => groupThatHeard(saved!, one) !== id || (!isAbout && isPerson(one.from));
    return since.some(counts) ? this.newest : after;
  }

  /** What the engine makes the request for this reply from. */
  private ready(
    task: Task,
    moment: Moment,
    model: Choice,
    hint: DueHint | null,
    taste: DueTaste | null,
    mayThink = true,
  ): Pick<Ask, "scene" | "turn" | "params" | "thinks"> {
    const { speaker, aim, seed, chosen, more, left, again, length, push, directed } = task;
    const own = this.tuningOf(model);
    const { roleplay } = moment;
    const settings = (thinks: Thinks) => settingsFor(roleplay, speaker, own, contextOf(model, own?.context_tokens), thinks);
    const { target } = model;
    const isWanted = roleplay.think_first && aim === "reply";
    // Those were tried for people, and a narrator who writes them all is no other.
    const isPeople = aim === "reply" && (typeof speaker === "object" || (speaker === "narrator" && roleplay.narrator.style === "voices_everyone"));
    const set = settings("no").params.reasoning_effort ?? null;
    const effort = set ?? (isPeople && !isWanted ? usualEffort(target) : null);
    const own_way = thinksByItself(target, effort, isWanted);
    const think = isWanted && mayThink && !own_way;
    const thinks = own_way ? "by_itself" : think ? "when_asked" : "no";
    const { params, room } = settings(thinks);
    if (effort !== null) params.reasoning_effort = effort;
    if (canSkipThinking(target) && effort === null && !isWanted) params.no_thoughts = true;
    const rewrite = again && length ? { text: again.text, length } : undefined;
    const told = sceneOf(moment, speaker, seed, this.director.loreFor(moment));
    // With others at the table nothing of it is put away, so nothing is made short.
    const agree = speaker === "outside" && aim === "answer" && !this.options.isShared();
    const nudge = push ? ("nudge" in push ? push.nudge : undefined) : directed;
    const own_nudge = push && "own" in push ? push.own : undefined;
    const scene = { ...told, chosen, more_to_come: more, left, rewrite, nudge, own_nudge, hint, taste, think, agree };
    const turn = { speaker, aim, room };
    const window = promptWindow(scene, turn);
    if (scene.ledger) scene.ledger = this.ledger.tell(speaker, window.ledger, moment);
    if (scene.moods) scene.moods = this.ledger.moods(speaker, moment);
    this.memory.fill(scene, speaker, window, moment);
    return { scene, turn, params, thinks };
  }

  /** Whether somebody else may play along. */
  get isShared(): boolean {
    return this.options.isShared();
  }

  /** Whether others may have written some of the story, so that what an AI makes of it is
   * read over like theirs. */
  async isByOthers(): Promise<boolean> {
    const { saved } = this.story;
    return !saved || (await isStoryFromOthers(this.options.data, saved, this.isShared));
  }

  /** The model that answers beside the story. It may be sent every secret in it. */
  get besideModel(): Choice | undefined {
    const { models, fallback } = this.options;
    const { saved } = this.story;
    return saved && modelFor(saved, "outside", models(), fallback())?.model;
  }

  /** What each model that writes here can read, and what the user has set for it, in tokens. */
  readersOf(saved: SavedRoleplay): { name: string; reads: number; set: number | null }[] {
    return this.writersOf(saved).map((model) => {
      const set = this.tuningOf(model)?.context_tokens ?? null;
      const reads = contextOf(model, set);
      return { name: model.name, reads, set: set && Math.min(set, reads) };
    });
  }

  /** Every model that writes replies in this story, once each. */
  writersOf(saved: SavedRoleplay): Choice[] {
    const { models, fallback } = this.options;
    const voices: Audience[] = ["narrator", ...saved.cast.map(({ piece }) => ({ character: piece }))];
    const all = voices.flatMap((voice) => modelFor(saved, voice, models(), fallback())?.model ?? []);
    return all.filter((one, at) => all.findIndex(({ ref }) => sameModel(ref, one.ref)) === at);
  }

  /** What would be sent if `speaker` wrote the next reply. Sends nothing. */
  preview(speaker: Audience): Preview | "no_model" {
    const moment = this.momentHere;
    if (!moment) throw new Unwritten("prompt");
    const { models, fallback } = this.options;
    const found = modelFor(moment.roleplay, speaker, models(), fallback());
    if (!found) return "no_model";
    const { model } = found;
    const task = this.task({ speaker, aim: speaker === "outside" ? "answer" : "reply", push: this.push });
    const { scene, turn } = this.ready(task, moment, model, this.hintFor(task, moment), this.tasteFor(task, moment, model));
    return { moment, model, prompt: this.prompt(scene, turn), room: turn.room.context };
  }

  /** Writes and saves one reply. "stop" if the stretch has to wait or is over. */
  private async write(
    stretch: Stretch,
    reply: Reply,
  ): Promise<"saved" | "empty" | "dropped" | "stop"> {
    const { task, stopping } = reply;
    const { speaker, again, finishes } = task;
    const { group } = stretch;
    const { story } = this;
    const at = () => {
      // One that is about a certain message is not told what somebody has said since.
      const isAbout = finishes !== undefined || speaker === "outside";
      const after = again ? task.after : this.follows(task.after, group, isAbout);
      // Another version of the last reply is for whoever is here now, and one of
      // an earlier reply for those who were there.
      const isLast = again?.id === this.newest;
      // Whoever came or went with the last one has not yet, when it is written again.
      const back = again && (isLast ? this.places.before(again.id) : story.before(again));
      const then = back?.(story.saved!);
      const place = again ? groupThatHeard(then ?? story.saved!, again) : this.idOf(group);
      return { after, isLast, back, then, place, moment: this.moment(after, then, place) };
    };
    const signal = AbortSignal.any([stretch.signal, stopping.signal]);
    const { models, fallback } = this.options;
    const likely = modelFor(story.saved!, speaker, models(), fallback());
    const lookingUp = likely && lookUpThinking(likely.model.target);
    await this.memory.prepare(speaker, at().moment);
    if (lookingUp) await lookingUp;
    if (signal.aborted || story.state !== "open") return "stop";
    // Only now: something may have been said elsewhere or hidden during that wait.
    const { after, isLast, back, then, place, moment: before } = at();
    const isOld = again !== undefined && !isLast;
    // Whoever comes in while it is being written has not heard how it began.
    const present: Present = isOld ? again!.present : { known: peopleIn(then ?? story.saved!, place) };
    // It can be put right until the new version is there.
    const putRight = (moment: Moment, there: Present = present) => {
      const old = again && story.find(again.id);
      return old && corrected(moment, old, (who) => there === "unknown" || there.known.includes(who));
    };
    const moment = putRight(before)?.moment ?? before;
    // The ids of the groups change when the user plays somebody else meanwhile.
    const placeNow = () => {
      if (isOld) return place;
      return again ? groupThatHeard(story.saved!, again) : this.idOf(group);
    };
    const found = modelFor(moment.roleplay, speaker, models(), fallback());
    if (!found) {
      group.waiting = stretch;
      group.modelless = { task };
      return "stop";
    }
    const { model, passedOver } = found;
    if (!mayRead(moment.roleplay, model.ref)) {
      group.waiting = stretch;
      group.asking = { task, model };
      return "stop";
    }
    group.standIn = passedOver.length > 0 ? { speaker, model: model.name } : undefined;
    const hint = this.hintFor(task, moment, stretch);
    const { scene, turn, params, thinks } = this.ready(task, moment, model, hint, this.tasteFor(task, moment, model, stretch));
    const id = finishes ?? crypto.randomUUID();
    const begun = (finishes && this.story.find(finishes)?.text) || "";
    const isHere = group === this.here;
    const first = stretch.ids.length === 0;
    // Before the first message of all there is nothing that could stay.
    const coming = isHere && !again && !finishes && this.last !== undefined;
    const usual = first ? this.waits.usual(model.ref, thinks) : undefined;
    const what = { id, from: speaker, present, model, text: begun, aside: null, slow: false, coming, first, usual };
    if (isHere && !coming) this.reading.show(id, begun);
    this.writing = { ...what, after: finishes ? (this.story.find(finishes)?.after ?? null) : after };
    const { writing } = this;
    const company = this.company(group);
    const show = () => {
      // It was written for those who were there, so somebody else may be next now.
      if (writing.coming && !first && this.company(group) !== company) {
        reply.dropped = true;
        stopping.abort();
      } else this.turn(group, writing);
    };
    const ask = { moment, scene, turn, params, thinks, signal, writing, begun, onwords: show };
    // What was hidden while the first one was written is not sent again.
    const anew = (mayThink = true) => {
      const now = this.moment(after, then, placeNow());
      const moment = putRight(now)?.moment ?? now;
      const [hint, taste] = [this.hintFor(task, moment, stretch), this.tasteFor(task, moment, model, stretch)];
      return { ...ask, moment, ...this.ready(task, moment, model, hint, taste, mayThink) };
    };
    const late = usual && setTimeout(() => (writing.late = true), Math.max(usual * LATE, usual + LEAST_LATE_MS));
    let isOver = false;
    const turned = this.turned(writing, signal, show, () => isOver);
    try {
      let got = await this.attempt(ask);
      // Nothing but thoughts. By now it is known whether it thinks by itself, and then
      // it gets more room. Otherwise it is not asked to think.
      const isLost = got.thought && !hasWords(got.text) && !got.problem && !signal.aborted;
      if (isLost && thinks !== "by_itself") got = await this.attempt(anew(false));
      const { talk } = stretch;
      const mayRepeat = talk !== null && talk > 1 && !got.problem && !signal.aborted;
      if (mayRepeat && hasWords(got.text) && saysItAgain(scene, got.text)) {
        got = (await this.again(stretch, signal, anew)) ?? got;
      }
      isOver = true;
      const isRefused = got.problem instanceof AiError && got.problem.problem === "refused";
      if (writing.coming && hasWords(got.text) && !isRefused && !signal.aborted) {
        writing.text = got.text;
        // Those in another place need not wait until the user has read.
        this.unshown = writing;
        this.writing = undefined;
        reply.leave();
        await turned;
      }
      if (this.story.state !== "open") return "stop";
      // Nobody has seen any of it.
      if (writing.coming && signal.aborted) {
        if (!reply.dropped || stretch.signal.aborted) return "stop";
        group.push ??= task.push;
        // Unless they were sent out meanwhile.
        const isGone = typeof task.chosen === "object" && "character" in task.chosen && !this.story.stage.includes(task.chosen.character);
        if (!isGone || group !== this.here) group.chosen ??= task.chosen;
        return "dropped";
      }
      this.settle();
      // Nobody would hear it.
      if (this.isOver(group)) return "stop";
      const { text, stamp, next, ended, cut, problem, aside } = got;
      // An old reply that is written again moves nobody: the story goes on after it.
      const moves = isOld || aside ? NOBODY : this.places.movesOf(got, placeNow(), again?.id ?? finishes);
      // The service marked it as a refusal, so these are nobody's words.
      if (problem instanceof AiError && problem.problem === "refused") throw problem;
      const spoken = hasWords(text);
      const save = async (...change: Parameters<Story["save"]>) => {
        const keep = () => this.story.save(...change);
        await keep().catch((error: unknown) => {
          const why = saveProblem(error, "");
          this.unkept = { writing: { ...writing, text: finishes ? seam(begun, text) : text }, why, keep };
          throw error;
        });
      };
      if (spoken && finishes) {
        let more: EventChange[] = [];
        await save(() =>
          [this.story.find(finishes)].flatMap((now) => {
            // It may have been deleted meanwhile, on another device too.
            if (!now || isDeleted(now)) return [];
            const words = reworded(now, seam(now.text, text));
            const whole = { ...words, present: withArrival(now.present, moves.enters), model: model.ref, ended };
            more = eventsOf(moment, whole, [], moved(this.story.saved!, placeNow(), moves));
            return [{ ...whole, events: [...whole.events, ...more] }];
          }),
          (now) => moved(now, placeNow(), moves),
        );
        this.places.tell(finishes, placeNow(), moves);
        void rememberEvents(this, finishes, more);
      } else if (spoken) {
        const message = () => {
          const heardBy = without(withArrival(present, moves.enters), moves.behind);
          const held = aside ? undefined : putRight(before, heardBy);
          const made = story.message(
            {
              id,
              from: speaker,
              name: typeof speaker === "object" ? story.nameOf(speaker) : "",
              text,
              out_of_character: aside,
              stamp:
                held?.stamp ??
                (stamp ? { stamp, by_hand: false } : aside ? null : this.places.stampFor(placeNow())),
              ...(held ? { ledger: held.ledger } : {}),
              model: model.ref,
              ended,
              present: heardBy,
              begins_stretch:
                again?.begins_stretch ?? (talk !== null && stretch.ids.length === 0),
            },
            again ? after : this.follows(after, group),
          );
          const hints = hint && !problem ? [{ hint: hint.hint, what: "given" as const }] : [];
          // Another version takes the place of one in which somebody began.
          const began = got.first_move || again?.first_move;
          return { ...made, events: eventsOf(moment, made, [], moved(this.story.saved!, placeNow(), moves)), hints, ...(began && { first_move: true }) };
        };
        await save(
          () => [message()],
          (now) => ({ ...moved(back?.(now) ?? now, placeNow(), moves), newest: id }),
        );
        this.places.tell(id, placeNow(), moves);
        this.wasCut(id, cut);
        void rememberEvents(this, id, story.find(id)?.events ?? []);
        void rememberSecrets(this, id);
        // Whoever is where the scene goes hears what comes next.
        await this.places.follow(story.find(id)!);
      }
      if (problem) throw problem;
      if (stopping.signal.aborted) return "stop";
      if (!spoken) {
        if (signal.aborted) return "stop";
        if (speaker === "outside") throw new Unwritten("empty");
        stretch.failed = [...stretch.failed, task];
        return "empty";
      }
      stretch.ids = [...stretch.ids, id];
      this.sinceCaughtUp += 1;
      this.sinceNoted += 1;
      // Before `said` changes: this is about the reply before.
      stretch.waited = cameOut(scene, stretch.said);
      if (task.chosen) stretch.rested = null;
      else if (stretch.waited === "rest") stretch.rested = stretch.ids.length - 1;
      stretch.said = next;
      if (speaker === "outside") {
        group.named = next;
        const { agreed } = got;
        const reader = this.readsNext;
        // Whoever was picked by hand stays, and so does everyone.
        const usual = this.picked === undefined && typeof reader === "object" && reader.only === "narrator" ? reader : undefined;
        group.agreed = agreed.length > 0 ? { answer: id, lines: agreed, reader, usual, standing: false } : undefined;
        if (group === this.here) this.tellWhoGoesOn(this.afterTalk(reader));
      }
      stretch.nudged = (!task.push && task.directed) || null;
      stretch.nudge = undefined;
      stretch.isNew = true;
      stretch.failed = [];
      stretch.wrote = model;
      return signal.aborted ? "stop" : "saved";
    } finally {
      isOver = true;
      clearTimeout(late);
      if (this.writing?.id === id) this.writing = undefined;
      if (this.unshown?.id === id) this.unshown = undefined;
    }
  }

  /**
   * Has the same speaker write once more, because the reply says an earlier one
   * again. Undefined if no words come of it, and then the first one stands: it
   * was good enough to show.
   */
  private async again(
    stretch: Stretch,
    signal: AbortSignal,
    anew: () => Ask,
  ): Promise<Got | undefined> {
    try {
      await this.until(stretch, 0, () => signal.aborted);
      if (signal.aborted) return undefined;
      const ask = anew();
      const got = await this.attempt({ ...ask, scene: { ...ask.scene, again: true } });
      const refused = got.problem instanceof AiError && got.problem.problem === "refused";
      return !refused && hasWords(got.text) ? got : undefined;
    } catch {
      return undefined;
    }
  }

  /** What was cut from the replies that were written here since the page was loaded. */
  get cuts(): ReadonlyMap<string, readonly string[]> {
    return cutsIn(this.options.data);
  }
  private wasCut(id: string, cut: readonly string[]): void {
    if (cut.length) cutsIn(this.options.data).set(id, cut);
  }

  /** One request, and what came of it. The words are on screen as they come. */
  private async attempt({ moment, scene, turn, params, thinks, signal, writing, begun, onwords }: Ask): Promise<Got> {
    const { speaker } = turn;
    const prompt = this.prompt(scene, turn);
    if ((prompt.first_line ?? 0) > 0) this.overflows = true;
    this.memory.sent(prompt.first_line);
    const aside = prompt.out_of_character;
    // What goes on where a reply broke off can begin in the middle of what somebody says.
    const tired = aside || begun ? [] : (this.options.tired?.phrases ?? []);
    const reader = readReply(scene, speaker, tired);
    writing.aside = aside;
    const { messages, repeats } = prompt;
    // The user's own come first, because a service may take only a few.
    const stop = [...(params.stop ?? []), ...prompt.stop];
    const chat = { messages, repeats, params: { ...params, stop } };

    // The words of a try before this one stay until there are new ones.
    let all = "";
    const asked = Date.now();
    const show = (words: string) => {
      if (!all.trim() && (all + words).trim()) {
        this.waits.add(writing.model.ref, thinks, Date.now() - asked);
      }
      all += words;
      if (!all.trim()) return;
      const text = seam(begun, all);
      this.reading.come(writing.id, text);
      writing.text = text;
      onwords();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Some services say nothing while the model thinks.
    const most = Math.max(SLOW_MS, (writing.usual ?? 0) * LATE);
    const listen = () => {
      clearTimeout(timer);
      writing.slow = false;
      timer = setTimeout(() => (writing.slow = true), most);
    };
    listen();
    let held: ReturnType<typeof setTimeout> | undefined;
    const letGo = () => {
      held = undefined;
      show(reader.letGo());
    };
    let ended: ReplyEnd = "complete";
    let problem: unknown;
    let thought = false;
    try {
      const { readers } = this;
      for await (const event of this.stream(writing.model.target, chat, readers, signal)) {
        if (event.type === "delta") {
          listen();
          const words = reader.push(event.text);
          if (reader.takesBack()) {
            all = "";
            writing.text = begun;
            this.reading.come(writing.id, begun);
          }
          show(words);
          if (reader.waits()) held ??= setTimeout(letGo, HELD_MS);
          else held = void clearTimeout(held);
        } else if (event.type === "reasoning") {
          listen();
          thought = true;
          sawThinking(writing.model.target, params.no_thoughts);
        } else if (event.type === "done" && event.reason === "length") {
          ended = "too_long";
        }
      }
    } catch (error) {
      ended = signal.aborted ? "interrupted" : "broken";
      if (!signal.aborted) problem = error;
    } finally {
      clearTimeout(timer);
      clearTimeout(held);
    }
    const { rest, stamp, next, enters, leaves, behind, missing, agreed, unsure, cut, thought: wroteThoughts } = reader.finish();
    // Cut off before anything was shown: it may be thoughts without their mark.
    const mayBeThoughts = unsure && ended !== "complete";
    thought ||= wroteThoughts || mayBeThoughts;
    const left = mayBeThoughts ? "" : rest;
    if (!signal.aborted) show(left);
    // Whoever cuts in has heard what is on their screen, and no more.
    const heard = writing.coming ? "" : this.reading.textOf(writing.id, writing.text);
    const unheard = signal.aborted ? writing.text.length - heard.length : 0;
    if (unheard > 0) {
      ended = "interrupted";
      all = all.slice(0, Math.max(all.length - unheard, 0));
    } else if (signal.aborted) all += left;
    const text = this.tidy(all, moment, speaker).trim();
    this.reading.come(writing.id, seam(begun, text));
    const got = { text, stamp, next, enters, leaves, behind, missing, agreed, ended, cut, problem, first_move: prompt.first_move, aside, thought };
    return unheard > 0 ? { ...got, next: null, enters: null, leaves: null, behind: [], missing: null, agreed: [], cut: [] } : got;
  }

  /** Puts a reply on the screen once the one before it has been read. Not while they
   * are held: the user may be about to cut in, and has not seen it. */
  private turn(group: Group, writing: Writing): void {
    if (!writing.coming || !writing.text) return;
    // The user has gone on somewhere else.
    if (group !== this.here) return void (writing.coming = false);
    if (!writing.first && (this.reading.rest > 0 || this.isHeld(group))) return;
    writing.coming = false;
    this.reading.show(writing.id);
    this.reading.come(writing.id, writing.text);
  }

  /** Until it is on the screen, or nothing came that could be. */
  private async turned(
    writing: Writing,
    signal: AbortSignal,
    show: () => void,
    isOver: () => boolean,
  ): Promise<void> {
    for (;;) {
      if (signal.aborted) return;
      show();
      if (!writing.coming || (isOver() && !writing.text)) return;
      await new Promise((done) => setTimeout(done, TICK_MS));
    }
  }

  /** Who may read the story at this very moment. Look for every request: the user
   * can take a permission back while one is being prepared. */
  private get readers(): readonly ServiceRef[] {
    return this.story.saved?.readers ?? [];
  }

  private prompt(...from: Parameters<typeof buildPrompt>): ReturnType<typeof buildPrompt> {
    try {
      return buildPrompt(...from);
    } catch {
      // Its text could quote the story, so it goes no further.
      throw new Unwritten("prompt");
    }
  }

  private tidy(text: string, { roleplay, pieces }: Moment, speaker: Audience): string {
    if (typeof speaker === "string") return text;
    const others = [roleplay.playing, ...roleplay.cast.map(({ piece }) => piece)]
      .filter((id) => id !== speaker.character)
      .flatMap((id) => {
        const piece = pieces.get(id);
        // One of their nicknames can be the speaker's first name.
        return piece ? [piece.name, ...(piece.nicknames ?? [])] : [];
      });
    return tidyReply(text, this.story.nameOf(speaker), others);
  }
}

/** The reply that something stands in the way of. */
const taskOf = ({ modelless, asking, failure }: Group): Task | undefined =>
  (modelless ?? asking ?? failure)?.task;

/** The newest message that this group knows of. Those of others stand empty in the
 * branch, and one that was deleted stays. */
const lastHeard = ({ branch, whole }: Moment): SavedMessage | undefined =>
  branch.findLast((message, at) => !isDeleted(message) || isDeleted(whole[at]!));

/** A reply that never came to be, for a reason that is not the service's. */
class Unwritten extends Error {
  constructor(
    readonly why: keyof typeof UNWRITTEN,
    readonly task?: Task,
  ) {
    super(why);
  }
}

const UNWRITTEN = {
  empty: "No words came back. Try again, or use another model.",
  prompt: "This turn could not be put together. A character here may be too long for the model.",
  persona: "The persona you play here was deleted.",
  arriving: "The rest of this story is still arriving. Try again in a moment.",
  unsure: "Something that you changed in this story does not open. Look at the note about it first.",
};
