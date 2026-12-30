import {
  askToSurprise,
  EngineError,
  promptWindow,
  readSurprises,
  settingsFor,
  whereEventsStand,
} from "../../engine";
import type { Surprise } from "../../engine/types/Surprise";
import type { Piece } from "../../protocol/Piece";
import { AiError, contextOf, explain } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { isSurprise, keepSurprises } from "./encounters";
import { eventsIn } from "./happens";
import { mayRead } from "./models";
import type { Playing } from "./playing.svelte";
import { type Moment, newSeed, sceneOf, storyOf } from "./scene";
import type { Story } from "./story.svelte";

/** Three lines have about 200 tokens. A model that thinks first gets room for that besides. */
export const MOST_MADE_UP = 450;

/** The surprises that have not begun, by their text. Never what the person wished for, and
 * no secret that waits: no AI is told of those before they begin. */
export function waitingIn(story: Pick<Story, "own">, moment: Moment): string[] {
  const states = whereEventsStand(storyOf(moment, 0));
  const waits = ({ id }: Piece) => (states[id] ?? "not_started") === "not_started";
  return eventsIn(moment)
    .filter((piece) => isSurprise(story, piece) && waits(piece))
    .flatMap(({ sections }) => sections[0]?.text.trim() || []);
}

const known = new WeakMap<Playing, Surprising>();

/** One for each open story, so that it goes on while the settings are closed. */
export function surprisingIn(playing: Playing): Surprising {
  const one = known.get(playing) ?? new Surprising(playing);
  known.set(playing, one);
  return one;
}

/** Ends it with the story, which was left or locked. */
export const endSurprising = (playing: Playing): void => known.get(playing)?.close();

/**
 * "Surprise me": an AI makes up three things for this story, which are saved covered. One
 * request for each press and none by itself. Nobody is shown what came.
 */
export class Surprising {
  busy = $state(false);
  problem = $state<string>();
  /** How many came with the last press. */
  came = $state(0);
  /** The service that has to be allowed before it reads this story. */
  asking = $state.raw<Choice>();
  /** What came and could not be saved. It was paid for, so it is not asked for again. */
  private left: { made: Surprise[]; as: string } | undefined;
  private work = new AbortController();

  constructor(private readonly playing: Playing) {}

  /** Only in a story of the user's own: it reads every secret. */
  get isOffered(): boolean {
    return !this.playing.isShared;
  }

  stop(): void {
    this.work.abort();
    this.busy = false;
  }

  /** Keeps nothing of the story. */
  close(): void {
    this.stop();
    this.left = this.asking = this.problem = undefined;
    this.came = 0;
  }

  /** The user agreed that this AI service reads the story. */
  async allow(): Promise<void> {
    const { asking } = this;
    if (!asking || !(await this.playing.story.allow(asking.ref))) return;
    this.asking = undefined;
    await this.press();
  }

  async press(): Promise<void> {
    if (this.busy || !this.isOffered) return;
    this.problem = undefined;
    this.came = 0;
    const { story, besideModel: model } = this.playing;
    if (!story.saved) return;
    if (story.unsure) {
      this.problem = "Something that you changed in this story does not open. Look at the note about it first.";
      return;
    }
    if (!this.left && !model) {
      this.problem = "Choose a model for this story first.";
      return;
    }
    if (!this.left && !mayRead(story.saved, model!.ref)) {
      this.asking = model;
      return;
    }
    const work = (this.work = new AbortController());
    this.busy = true;
    try {
      if (!this.left) {
        const made = await this.ask(model!, work.signal);
        if (work.signal.aborted) return;
        if (made.length === 0) {
          this.problem = "Nothing usable came back. Try again.";
          return;
        }
        this.left = { made, as: crypto.randomUUID() };
      }
      const { made, as } = this.left;
      await this.playing.isByOthers().then((isByOthers) => keepSurprises(story, made, as, isByOthers)).catch(() => {
        throw new NotSaved();
      });
      this.left = undefined;
      this.came = made.length;
    } catch (error) {
      if (!work.signal.aborted) this.problem = whyNot(error);
    } finally {
      if (this.work === work) this.busy = false;
    }
  }

  private async ask(model: Choice, signal: AbortSignal): Promise<Surprise[]> {
    const { playing } = this;
    const moment = playing.momentHere;
    if (!moment) return [];
    const own = playing.tuningOf(model);
    const { params, room } = settingsFor(moment.roleplay, "outside", own, contextOf(model, own?.context_tokens));
    const scene = sceneOf(moment, "outside", newSeed());
    const window = promptWindow(scene, { speaker: "outside", aim: "surprise", room });
    if (scene.ledger) scene.ledger = playing.ledger.tell("outside", window.ledger, moment);
    playing.memory.fill(scene, "outside", window, moment);
    const waiting = waitingIn(playing.story, moment);
    const { messages, repeats, stop } = askToSurprise(scene, room, waiting);
    const most = Math.min(params.max_tokens ?? MOST_MADE_UP, MOST_MADE_UP);
    const chat = {
      background: "form" as const,
      context: room.context,
      messages,
      repeats,
      params: { ...params, max_tokens: most, stop: [...(params.stop ?? []), ...stop] },
    };
    let text = "";
    for await (const event of playing.stream(model.target, chat, moment.roleplay.readers, signal)) {
      if (event.type === "delta") text += event.text;
    }
    return readSurprises(text, waiting);
  }
}

class NotSaved extends Error {}

/** In plain words. The error itself can quote the story, so it goes no further. */
function whyNot(error: unknown): string {
  if (error instanceof NotSaved) return "They came, but could not be saved. Press again to save them, without another request.";
  if (error instanceof AiError) return explain(error);
  if (error instanceof EngineError) return "This model cannot read enough of the story for that.";
  return "That did not work. Try again.";
}
