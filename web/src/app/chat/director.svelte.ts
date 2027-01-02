import {
  asAForm,
  askAboutHints,
  askTheDirector,
  askWhichLore,
  readAboutHints,
  readTheDirector,
  readTheForm,
  readTheWatched,
  readWhichLore,
  watchFor,
} from "../../engine";
import type { ChosenLore } from "../../engine/types/ChosenLore";
import type { Direction } from "../../engine/types/Direction";
import type { DirectorQuestion } from "../../engine/types/DirectorQuestion";
import type { LoreQuestion } from "../../engine/types/LoreQuestion";
import type { Means } from "../../engine/types/Means";
import type { Reached } from "../../engine/types/Reached";
import type { Stretch } from "../../engine/types/Stretch";
import type { HintNote } from "../../protocol/HintNote";
import type { Question } from "../../protocol/Question";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Turns } from "../../protocol/Turns";
import { AiError, checkWorks, type decide, explain, lasts, type stream } from "../ai";
import { type Choice, sameModel } from "../ai/mine.svelte";
import { mayRead, NOT_THERE, stillStuck, type Stuck } from "./models";
import { type Moment, sceneOf, storyOf } from "./scene";
import type { Compare, Compared } from "./scribe";
import { isDeleted, type Story } from "./story.svelte";

/** Its answer is still good for a mark long after the pause it was wanted in. */
const LATEST_MS = 30_000;
/** Lore that it chose counts while the message it was chosen for is among the last
 * so many. */
const LORE_LASTS = 3;
/** After a message at which the scene was not calm, it is asked about that again at the
 * third one, or a long quarrel would leave no room for the choice of lore. */
const UNTIL_CALM = 3;
/** What a model that thinks first may use for that. One that does not never uses it. */
const TO_THINK = 500;
/** What a model that only decides takes in one request. */
const MOST_ASKED = 16;
/** The model whose word about changed lore was measured: 1 wrong of 40. */
const MEASURED = /\bd1-2b\b/i;
const NO_NUMBERS =
  "It wrote something else than the numbers it was asked for. A small, quick model that does not think first suits this best.";

interface Options {
  story: Story;
  /** The models that only pick from lists. */
  deciders: () => readonly Choice[];
  decide: typeof decide;
  /** The models that write. Each can direct as well. */
  writers: () => readonly Choice[];
  stream: typeof stream;
  /** Something that an event waited for has happened by the end of `message`. */
  happened: (moment: Moment, message: SavedMessage, found: Reached[]) => void;
  /** What the user made of a hint in `message`, to be stored with it. */
  hinted?: (message: SavedMessage, notes: HintNote[]) => void;
  /** Whether the story is open to others, also before the first one is in it. Then
   * nothing about a hint is asked. */
  isShared: () => boolean;
}

/** One question to the scene director that is on its way. */
export interface Look {
  /** Undefined until it is there, and null if it says nothing about the next turn. */
  readonly found: Direction | null | undefined;
  /** Whether this is a moment for the hint that is due. Undefined if it was not asked, or
   * did not say. */
  readonly isMoment: boolean | undefined;
  /** Whether it was asked if the user has gone somewhere. */
  readonly isLeaving: boolean;
}

/** The same for the same pieces, in any order. */
const listOf = ({ pieces }: LoreQuestion) => [...pieces].sort().join();

/** Whether a question is about what to remember. */
const isMark = (means: Means) => "mark" in means;
/** Whether it is whether the user has gone somewhere. */
const isGone = (means: Means) => "gone" in means;

/** Some of its questions, with what their answers mean. */
function only(question: DirectorQuestion, isMeant: (means: Means) => boolean): DirectorQuestion {
  const { state, questions, means } = question;
  return { state, questions: questions.filter((_, at) => isMeant(means[at]!)), means: means.filter(isMeant) };
}

/**
 * The small AI that may watch over the open story. It picks who speaks next,
 * nudges a reply and marks what is worth remembering. All of it is help: without
 * an answer the story goes on as if there were none.
 */
export class StoryDirector {
  /** Why it did not answer the last time. */
  problem = $state<string>();
  /** The same, if only the user can do something about it. */
  private stuck = $state.raw<Stuck>();
  /** How many milliseconds its last answer took, or how long it was waited for in vain. */
  took = 0;
  private closed = false;
  private looking: AbortController | undefined;
  /** Ends when it has answered what it was asked last. */
  private busy: Promise<unknown> = Promise.resolve();
  private choosing: AbortController | undefined;
  /** What it chose, from which list, and the last message for which that was right. */
  private lore: { about: string; list: string; chosen: ChosenLore } | undefined;

  /** The last message at which the scene was not calm. */
  private notCalm: string | undefined;

  constructor(private readonly options: Options) {}

  close(): void {
    this.closed = true;
    this.looking?.abort();
    this.choosing?.abort();
    this.lore = undefined;
    this.notCalm = undefined;
    this.problem = undefined;
    this.stuck = undefined;
  }

  /** Why the turn order decides instead, until somebody does something about it. */
  get waits(): string | undefined {
    const ref = this.options.story.saved?.director.model;
    return ref && !this.model ? NOT_THERE : stillStuck(this.stuck, ref);
  }

  /** The model chosen for this story, if it is still there. */
  get model(): Choice | undefined {
    const ref = this.options.story.saved?.director.model;
    const { deciders, writers } = this.options;
    const among = ref ? [...deciders(), ...writers()] : [];
    return ref ? among.find((one) => sameModel(one.ref, ref)) : undefined;
  }

  /** Whether that is a model that writes, for which each request may cost money. */
  get writes(): boolean {
    const { model } = this;
    return model !== undefined && !this.options.deciders().includes(model);
  }

  /** Whether it can say that the user has gone somewhere. Only models that write were
   * tried for that. */
  get seesLeaving(): boolean {
    return this.writes && !this.asking && !this.closed;
  }

  /** The chosen model, while its service has not been allowed to read the story. */
  get asking(): Choice | undefined {
    const { saved } = this.options.story;
    const { model } = this;
    return saved && model && !mayRead(saved, model.ref) ? model : undefined;
  }

  /**
   * Asks about `message`, the newest one. Takes the place of an earlier question,
   * because a small AI at home answers one at a time. Undefined if it has nothing
   * to say about the next turn. A mark may still come of it later. `isDue` says that a
   * hint waits for its moment.
   */
  look(
    moment: Moment,
    message: SavedMessage,
    turns: Turns,
    stretch: Stretch,
    said: string | null,
    seed: number,
    isDue = false,
  ): Look | undefined {
    const { model } = this;
    const { roleplay } = moment;
    if (this.closed || !model || this.asking || message.out_of_character) return undefined;
    const scene = sceneOf(moment, "narrator", seed);
    const all = askTheDirector(scene, turns, stretch, said, roleplay.director);
    // Others at the table would have to come along, or not, without a word of theirs.
    const isLeaving = this.seesLeaving && !this.options.isShared() && (all?.means.some(isGone) ?? false);
    const some = all && !isLeaving ? only(all, (one) => !isGone(one)) : all;
    const question = some?.questions.length ? some : null;
    // Room for the one about lore is kept.
    const room = MOST_ASKED - (question?.questions.length ?? 0) - 1;
    const watched = watchFor(storyOf(moment, 0), room);
    const isTooSoon = isDue && moment.branch.slice(-UNTIL_CALM).some(({ id }) => id === this.notCalm);
    // A watched event goes first. Neither may tell of the other.
    const mayAsk = !watched && !this.options.isShared();
    const hints = mayAsk ? askAboutHints(storyOf(moment, 0), isDue && !isTooSoon) : null;
    const state = question?.state ?? watched?.state ?? hints?.state;
    const isMoment = isTooSoon ? false : undefined;
    if (state === undefined) return isTooSoon ? { found: null, isMoment, isLeaving } : undefined;

    this.looking?.abort();
    const began = Date.now();
    // Who speaks next matters more.
    this.choosing?.abort();
    const looking = (this.looking = new AbortController());
    const signal = AbortSignal.any([looking.signal, AbortSignal.timeout(LATEST_MS)]);
    const look: { found: Look["found"]; isMoment: Look["isMoment"]; isLeaving: boolean } = { found: undefined, isMoment, isLeaving };
    // What an event waits for can be a secret, and the choice of lore could tell of it.
    const lore = watched || hints ? null : this.alsoLore(moment);
    const watching = watched?.questions ?? hints?.questions ?? [];
    const isAsked = question?.means.some((one) => !isMark(one)) ?? false;
    const isWaitedFor = isAsked || (isDue && hints !== null);
    // A model that only picks takes longer with each question and costs nothing. So the
    // user, who waits for the first answer, does not wait for what to remember too.
    const isApart = question !== null && isWaitedFor && stretch.replies === 0 && !this.writes;
    const now = isApart ? only(question, (one) => !isMark(one)) : question;
    const marks = isApart ? only(question, isMark) : null;
    const its = now?.questions ?? [];
    const questions = [...its, ...watching, ...(lore ? [lore.question] : [])];
    const first = this.ask(model, state, questions, signal)
      .then((answers) => {
        if (looking.signal.aborted) return;
        // Not asked again for the same list if it said nothing.
        if (lore) this.chose(lore, lore.joins ?? [], answers?.at(-1) ?? null);
        const direction = now && answers ? readTheDirector(now, answers.slice(0, its.length)) : null;
        // Before `found`, which is what is waited for.
        const seen = answers?.slice(its.length, its.length + watching.length);
        const reached = watched && seen ? readTheWatched(watched, seen) : [];
        if (reached.length > 0) this.options.happened(moment, message, reached);
        const about = hints && seen ? readAboutHints(hints, seen) : undefined;
        look.isMoment = about?.is_moment ?? isMoment;
        if (about?.is_moment === false) this.notCalm = message.id;
        look.found = direction;
        if (about?.notes.length) this.options.hinted?.(message, about.notes);
        if (direction?.mark) void this.mark(message, direction.mark);
      })
      .finally(() => {
        this.took = Date.now() - began;
        look.found ??= null;
      });
    this.busy = first.then(async () => {
      if (!marks?.questions.length || !look.found) return;
      const answers = await this.ask(model, state, marks.questions, signal);
      if (!answers || looking.signal.aborted) return;
      const { mark } = readTheDirector(marks, answers);
      if (mark) await this.mark(message, mark);
    });
    return isWaitedFor || isTooSoon ? look : undefined;
  }

  /**
   * Lets it pick lore that fits, for the replies after this moment. Nothing waits for
   * that, and it gives way to every other question. At most one request, and none if
   * the list to pick from is the same as the last time, or if `look` asked it too.
   */
  async chooseLore(moment: Moment): Promise<void> {
    this.choosing?.abort();
    const { model } = this;
    if (this.closed || !model || this.asking) return;
    const choosing = (this.choosing = new AbortController());
    await this.busy;
    if (choosing.signal.aborted) return;
    const question = askWhichLore(storyOf(moment, 0));
    if (!question) return;
    if (this.lore?.list === listOf(question)) {
      // It was still made from the messages of back then.
      this.lore.about = question.about;
      return;
    }
    const signal = AbortSignal.any([choosing.signal, AbortSignal.timeout(LATEST_MS)]);
    const answers = await this.ask(model, question.state, [question.question], signal, false);
    if (!answers || choosing.signal.aborted) return;
    this.chose(question, question.shows, answers[0] ?? null);
  }

  /** The question about lore, to go with the others. Only for a model that writes, which
   * is paid for by the request. The small one answers sooner if it is asked less. */
  private alsoLore(moment: Moment): LoreQuestion | null {
    if (!this.writes) return null;
    const question = askWhichLore(storyOf(moment, 0));
    return question?.joins && this.lore?.list !== listOf(question) ? question : null;
  }

  /** `from` are the messages that the request held. */
  private chose(question: LoreQuestion, from: string[], likely: number[] | null): void {
    const chosen = { pieces: readWhichLore(question, likely), from };
    this.lore = { about: question.about, list: listOf(question), chosen };
  }

  /** The lore that it chose, if that was only just before the end of this branch. */
  loreFor({ branch }: Moment): ChosenLore | undefined {
    const { lore } = this;
    // What another group said stands empty in the branch. It chooses nothing here.
    const isRecent = branch
      .slice(-LORE_LASTS)
      .some((message) => message.id === lore?.about && !isDeleted(message));
    return isRecent ? lore?.chosen : undefined;
  }

  /**
   * Whether lore is still right, for the Scribe. Only the kind of model that chooses is
   * asked here. Null if this story has none, or if it may not read the story.
   */
  async compare(...[pairs, stands]: Parameters<Compare>): ReturnType<Compare> {
    const { model } = this;
    if (!model || this.writes) return null;
    const answers: Compared["answers"] = [];
    // Each by itself, as it was measured, and never while a reply waits for it.
    for (const pair of pairs) {
      await this.busy;
      if (this.closed || this.asking || this.options.story.unsure) return null;
      if (!stands(pair)) {
        answers.push(null);
        continue;
      }
      const signal = AbortSignal.timeout(LATEST_MS);
      const [likely] = (await this.ask(model, pair.state, [pair.question], signal, false)) ?? [];
      answers.push(likely ? { likely } : null);
    }
    return { answers, isMeasured: MEASURED.test(model.ref.model) || MEASURED.test(model.name) };
  }

  /** It answers, whatever the answer is worth. */
  private answered(problem?: string): void {
    this.problem = problem;
    this.stuck = undefined;
  }

  private async ask(
    model: Choice,
    state: string,
    questions: Question[],
    signal: AbortSignal,
    tells = true,
  ): Promise<(number[] | null)[] | null> {
    try {
      checkWorks(model.target);
      // Looked up now: the user can take the permission back at any time.
      const readers = this.options.story.saved?.readers ?? [];
      if (!this.writes) {
        const answers = await this.options.decide(model.target, state, questions, readers, signal);
        if (tells && !this.closed) this.answered();
        return answers;
      }
      const form = asAForm(state, questions);
      const messages = [
        { role: "system" as const, content: form.instructions },
        { role: "user" as const, content: form.question },
      ];
      const params = { max_tokens: form.answer + TO_THINK };
      const chat = { messages, params, background: "form" as const, context: model.context_tokens };
      let written = "";
      for await (const event of this.options.stream(model.target, chat, readers, signal)) {
        if (event.type === "delta") written += event.text;
      }
      const answers = readTheForm(questions, written);
      const isEmpty = answers.every((answer) => answer === null);
      if (tells && !this.closed && !signal.aborted) this.answered(isEmpty ? NO_NUMBERS : undefined);
      return isEmpty ? null : answers;
    } catch (error) {
      // Its own words are never shown or kept. They could quote the story.
      if (tells && error instanceof AiError && !signal.aborted && !this.closed) {
        this.problem = explain(error);
        this.stuck = lasts(error) ? { ref: model.ref, why: this.problem } : undefined;
      }
      return null;
    }
  }

  /** Marks the message, unless the user has marked, changed or deleted it. */
  private async mark(asked: SavedMessage, mark: NonNullable<Direction["mark"]>): Promise<void> {
    const { story } = this.options;
    const now = story.find(asked.id);
    if (!now || now.mark || now.hidden || now.text !== asked.text) return;
    if (!story.saved?.director.marks) return;
    await story.mark(asked.id, mark);
  }
}
