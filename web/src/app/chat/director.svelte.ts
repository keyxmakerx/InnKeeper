import { askTheDirector, readTheDirector } from "../../engine";
import type { Direction } from "../../engine/types/Direction";
import type { Stretch } from "../../engine/types/Stretch";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Turns } from "../../protocol/Turns";
import { AiError, checkWorks, type decide, explain, lasts } from "../ai";
import { type Choice, sameModel } from "../ai/mine.svelte";
import { mayRead, NOT_THERE, stillStuck, type Stuck } from "./models";
import { type Moment, sceneOf } from "./scene";
import type { Story } from "./story.svelte";

/** Its answer is still good for a mark long after the pause it was wanted in. */
const LATEST_MS = 30_000;

interface Options {
  story: Story;
  /** The models that only pick from lists. */
  deciders: () => readonly Choice[];
  decide: typeof decide;
}

/** One question to the scene director that is on its way. */
export interface Look {
  /** Undefined until it is there, and null if it says nothing about the next turn. */
  readonly found: Direction | null | undefined;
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
  private closed = false;
  private looking: AbortController | undefined;

  constructor(private readonly options: Options) {}

  close(): void {
    this.closed = true;
    this.looking?.abort();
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
    return ref ? this.options.deciders().find((one) => sameModel(one.ref, ref)) : undefined;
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
   * to say about the next turn. A mark may still come of it later.
   */
  look(
    moment: Moment,
    message: SavedMessage,
    turns: Turns,
    stretch: Stretch,
    said: string | null,
    seed: number,
  ): Look | undefined {
    const { model } = this;
    const { roleplay } = moment;
    if (this.closed || !model || this.asking || message.out_of_character) return undefined;
    const scene = sceneOf(moment, "narrator", seed);
    const question = askTheDirector(scene, turns, stretch, said, roleplay.director);
    if (!question) return undefined;

    this.looking?.abort();
    const looking = (this.looking = new AbortController());
    const signal = AbortSignal.any([looking.signal, AbortSignal.timeout(LATEST_MS)]);
    const look: { found: Look["found"] } = { found: undefined };
    void this.ask(model, question, signal)
      .then((direction) => {
        if (looking.signal.aborted) return;
        look.found = direction;
        if (direction?.mark) void this.mark(message, direction.mark);
      })
      .finally(() => (look.found ??= null));
    return question.means.some((one) => !("mark" in one)) ? look : undefined;
  }

  private async ask(
    model: Choice,
    question: NonNullable<ReturnType<typeof askTheDirector>>,
    signal: AbortSignal,
  ): Promise<Direction | null> {
    try {
      checkWorks(model.target);
      // Looked up now: the user can take the permission back at any time.
      const readers = this.options.story.saved?.readers ?? [];
      const { state, questions } = question;
      const answers = await this.options.decide(model.target, state, questions, readers, signal);
      if (!this.closed) {
        this.problem = undefined;
        this.stuck = undefined;
      }
      return readTheDirector(question, answers);
    } catch (error) {
      // Its own words are never shown or kept. They could quote the story.
      if (error instanceof AiError && !signal.aborted && !this.closed) {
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
