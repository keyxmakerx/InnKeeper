import {
  buildPrompt,
  EngineError,
  hasWords,
  promptWindow,
  readReply,
  settingsFor,
  tidyReply,
} from "../../engine";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Tuning } from "../../protocol/Tuning";
import { AiError, contextOf, explain } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { mayRead, modelFor } from "../chat/models";
import type { Playing } from "../chat/playing.svelte";
import { newSeed, sceneOf } from "../chat/scene";

/** A suggestion has about 200 tokens. The rest is for a model that thinks first. */
export const MOST_SUGGESTED = 900;
/** So many signs are about 200 tokens. What comes after them is not waited for. */
const MOST_SIGNS = 1_000;

export interface SuggestingOptions {
  playing: Playing;
  models: () => readonly Choice[];
  fallback: () => ModelRef | null;
  tuningOf: (model: ModelRef) => Tuning | null;
}

/**
 * Writes a suggestion for the user's own next message into the message box. Only
 * when they press for it, and it never sends or saves anything.
 */
export class Suggesting {
  busy = $state(false);
  problem = $state<string>();
  /** The service that has to be allowed before it reads this story. */
  asking = $state.raw<Choice>();
  /** What stood in the box before the last suggestion, and the suggestion. */
  private last = $state.raw<{ before: string; text: string; whom: string }>();
  /** What the one that is being written began from. */
  private base = "";
  /** For whom it is. */
  private whom = "";
  private work = new AbortController();

  constructor(private readonly options: SuggestingOptions) {}

  close(): void {
    this.stop();
    this.last = this.problem = this.asking = undefined;
  }

  stop(): void {
    this.work.abort();
    this.busy = false;
  }

  /** Call when the box changes or the user plays somebody else. It stops then,
   * because whoever types has made up their mind. */
  look(): void {
    if (this.busy && !this.isWanted) this.stop();
  }

  private get isWanted(): boolean {
    return this.options.playing.draft === this.base && this.playing === this.whom;
  }

  /** Whom the user plays now. */
  private get playing(): string | undefined {
    return this.options.playing.story.saved?.playing;
  }

  /** Whether the box still holds the suggestion as it came. */
  get canUndo(): boolean {
    const { last } = this;
    return last !== undefined && this.options.playing.draft === last.text && this.playing === last.whom;
  }

  undo(): void {
    if (this.last && this.canUndo) this.options.playing.draft = this.last.before;
    this.last = undefined;
  }

  /** Another one in place of the last, from what stood there before. */
  another(): Promise<void> {
    this.undo();
    return this.suggest();
  }

  /** The user agreed that this AI service reads the story. */
  async allow(): Promise<void> {
    const { asking } = this;
    if (!asking || !(await this.options.playing.story.allow(asking.ref))) return;
    this.asking = undefined;
    const { saved } = this.options.playing.story;
    if (saved && !mayRead(saved, asking.ref)) {
      this.problem = "The others in this story are asked too. Try again once they have said yes.";
      return;
    }
    await this.suggest();
  }

  async suggest(): Promise<void> {
    if (this.busy) return;
    this.problem = undefined;
    const { playing, models, fallback } = this.options;
    const { story } = playing;
    const { saved } = story;
    if (!saved) return;
    if (story.unsure) {
      this.problem = "Something that you changed in this story does not open. Look at the note about it first.";
      return;
    }
    const found = modelFor(saved, { character: saved.playing }, models(), fallback());
    if (!found) {
      this.problem = "Choose a model for this story first.";
      return;
    }
    if (!mayRead(saved, found.model.ref)) {
      this.asking = found.model;
      return;
    }
    const work = (this.work = new AbortController());
    this.busy = true;
    const before = (this.base = playing.draft);
    const whom = (this.whom = saved.playing);
    try {
      const text = await this.ask(found.model, before, work.signal);
      // Words that were typed meanwhile are the user's, so they stay.
      if (work.signal.aborted || !this.isWanted) return;
      if (hasWords(text)) {
        playing.draft = text;
        this.last = { before, text, whom };
      } else this.problem = "No suggestion came back. Try again.";
    } catch (error) {
      if (!work.signal.aborted) this.problem = whyNot(error);
    } finally {
      if (this.work === work) this.busy = false;
    }
  }

  private async ask(model: Choice, draft: string, signal: AbortSignal): Promise<string> {
    const { playing, tuningOf } = this.options;
    const { story, ledger, memory } = playing;
    // Whoever the user plays may be somewhere else than others in the story.
    const moment = playing.momentHere;
    if (!moment) return "";
    const speaker = { character: moment.roleplay.playing };
    const own = tuningOf(model.ref);
    const { params, room } = settingsFor(moment.roleplay, speaker, own, contextOf(model, own?.context_tokens));
    const scene = { ...sceneOf(moment, speaker, newSeed()), draft };
    const turn = { speaker, aim: "suggest" as const, room };
    const window = promptWindow(scene, turn);
    if (scene.ledger) scene.ledger = ledger.tell(speaker, window.ledger, moment);
    memory.fill(scene, speaker, window, moment);
    const { messages, repeats, stop } = buildPrompt(scene, turn);
    const most = Math.min(params.max_tokens ?? MOST_SUGGESTED, MOST_SUGGESTED);
    const chat = {
      messages,
      repeats,
      params: { ...params, max_tokens: most, stop: [...(params.stop ?? []), ...stop] },
    };

    // These are the user's own words, so nothing is cut from them.
    const reader = readReply(scene, speaker, []);
    let text = "";
    let whole = true;
    for await (const event of playing.stream(model.target, chat, moment.roleplay.readers, signal)) {
      if (event.type === "delta") {
        const words = reader.push(event.text);
        text = reader.takesBack() ? words : text + words;
      } else if (event.type === "done" && event.reason === "length") whole = false;
      if (text.length > MOST_SIGNS) {
        whole = false;
        break;
      }
    }
    text += reader.finish().rest;
    const others = moment.roleplay.cast
      .filter(({ piece }) => piece !== moment.roleplay.playing)
      .map(({ piece }) => story.nameOf({ character: piece }));
    const tidy = tidyReply(text, story.persona?.name ?? "", [...others, "Narrator"]);
    return whole ? tidy : upToASentence(tidy);
  }
}

/** Without the sentence that was cut off, unless it is the only one. */
export function upToASentence(text: string): string {
  const end = [...text.matchAll(/[.!?…。！？]["'”’»*)]*(?=\s|$)/g)].at(-1);
  return end ? text.slice(0, end.index + end[0].length) : text;
}

/** In plain words. The error itself can quote the story, so it goes no further. */
function whyNot(error: unknown): string {
  if (error instanceof AiError) return explain(error);
  if (error instanceof EngineError) return "This model cannot read enough of the story for that.";
  return "That did not work. Try again.";
}
