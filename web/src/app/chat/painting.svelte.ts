import { EngineError, namedInADescription, pictureOfTheMoment, readDescription } from "../../engine";
import type { ModelRef } from "../../protocol/ModelRef";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { AiError, explain, type makePicture, type stream } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { NotAPicture, redraw } from "../characters/pictures.svelte";
import type { Data } from "../data";
import { backgroundModel, mayRead } from "./models";
import type { Story } from "./story.svelte";

/** Enough for a paragraph, also from a model that thinks first. */
export const MOST_DESCRIBED = 1_200;

export interface PaintingOptions {
  data: Data;
  story: Story;
  /** The message the picture is for. */
  id: string;
  models: () => readonly Choice[];
  fallback: () => ModelRef | null;
  background?: () => ModelRef | null;
  stream: typeof stream;
  makePicture: typeof makePicture;
  redraw?: typeof redraw;
}

/** One that was made or brought in, and is not kept yet. */
interface Made {
  src: string;
  bytes: Uint8Array;
  words: string;
  own: boolean;
}

/**
 * Makes a picture for one message, or takes one of the user's own. Nothing goes
 * to any AI service before the user asks for exactly that, and a picture service
 * gets the description and nothing else of the story.
 */
export class Painting {
  /** What the picture service is told. The user has the last word on it. */
  words = $state("");
  made = $state.raw<readonly Made[]>([]);
  shown = $state<string>();
  busy = $state<"describing" | "painting" | "keeping">();
  problem = $state<string>();
  /** The user's own program would write the description into a file. */
  keepsRecord = $state(false);
  private work = new AbortController();
  private closed = false;

  constructor(private readonly options: PaintingOptions) {}

  close(): void {
    this.closed = true;
    this.work.abort();
    for (const { src } of this.made) URL.revokeObjectURL(src);
    this.made = [];
    this.shown = undefined;
    this.words = "";
    this.problem = undefined;
  }

  /** What can describe the moment. */
  get writer(): Choice | undefined {
    const { story, models, fallback, background } = this.options;
    return story.saved && backgroundModel(story.saved, models(), fallback(), background?.());
  }

  allowed(model: Choice): boolean {
    const { saved } = this.options.story;
    return saved !== undefined && mayRead(saved, model.ref);
  }

  get now(): Made | undefined {
    return this.made.find(({ src }) => src === this.shown);
  }

  /** People of the story whom the words name, also ones who are not there. The
   * picture service would see it. It can also be a flower, so it stops nothing.
   * Whoever is a spoiler is null, because the user may not know of them yet. */
  get named(): (string | null)[] {
    if (!this.words.trim()) return [];
    const { story } = this.options;
    const people = [...story.pieces.values()];
    const ids = namedInADescription(this.words, people);
    const nameOf = (id: string) =>
      story.pieces.get(id)?.spoiler ? null : story.nameOf({ character: id });
    return [...new Set(ids.map(nameOf))];
  }

  stop(): void {
    this.work.abort();
  }

  /** Asks the AI that works in the background to describe the moment. */
  describe(): Promise<void> {
    return this.during("describing", async (signal) => {
      const { story, id } = this.options;
      const { writer } = this;
      const message = story.find(id);
      const moment = message && story.moment(id, message.present);
      if (!writer || !moment || !this.allowed(writer)) return;
      const { roleplay, branch, pieces, books } = moment;
      const { instructions, question } = pictureOfTheMoment(
        { roleplay, branch, characters: [...pieces.values()], books: [...books], fits: [], turn_seed: 0 },
        false,
      );
      const chat = {
        messages: [
          { role: "system" as const, content: instructions },
          { role: "user" as const, content: question },
        ],
        params: { max_tokens: MOST_DESCRIBED },
      };
      let answer = "";
      const readers = story.saved?.readers ?? [];
      for await (const event of this.options.stream(writer.target, chat, readers, signal)) {
        if (event.type === "delta") answer += event.text;
      }
      const words = readDescription(answer);
      if (words) this.words = words;
      else this.problem = "No description came back. Try again, or write it yourself.";
    });
  }

  /** Has the picture made from the words as they stand. */
  paint(painter: Choice, anyway = false): Promise<void> {
    return this.during("painting", async (signal) => {
      const words = this.words.trim();
      if (!words || !this.allowed(painter)) return;
      const { story } = this.options;
      const picture = { description: words, shape: "wide" as const, intimate: false };
      const readers = story.saved?.readers ?? [];
      const file = await this.options.makePicture(painter.target, picture, readers, { anyway, signal });
      await this.add(file, words, false, signal);
    });
  }

  /** Takes a file of the user's own. No AI sees it. */
  bring(file: Blob): Promise<void> {
    return this.during("painting", (signal) => this.add(file, "", true, signal));
  }

  private async add(file: Blob, words: string, own: boolean, signal: AbortSignal): Promise<void> {
    const bytes = await (this.options.redraw ?? redraw)(file);
    signal.throwIfAborted();
    const src = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    this.made = [...this.made, { src, bytes, words, own }];
    this.shown = src;
  }

  /** Saves the one that is shown with the message. True if it is there. */
  async keep(words = this.now?.words ?? ""): Promise<boolean> {
    let kept = false;
    await this.during("keeping", async () => {
      const { data, story, id } = this.options;
      const { now } = this;
      if (!now || !takesPicture(story.find(id))) return;
      const picture = await data.savePicture(id, now.bytes);
      let before: string | undefined;
      const add = (message: SavedMessage): SavedMessage => {
        before = message.picture?.picture;
        return { ...message, picture: { picture, description: words.trim() } };
      };
      // It can have been deleted in the meantime.
      kept = takesPicture(story.find(id)) && (await story.alter(id, add));
      // The page need not wait for it.
      if (kept) void story.clean([id], before);
      else await data.removePicture(picture).catch(() => {});
      if (!kept) this.problem = "The picture could not be saved. Try again.";
    });
    return kept;
  }

  /** One thing at a time. */
  private async during(
    what: NonNullable<Painting["busy"]>,
    run: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    if (this.busy || this.closed) return;
    this.work = new AbortController();
    const { signal } = this.work;
    this.busy = what;
    this.problem = undefined;
    this.keepsRecord = false;
    try {
      await run(signal);
    } catch (error) {
      if (signal.aborted) return;
      this.keepsRecord = error instanceof AiError && error.problem === "keeps_record";
      this.problem = whyNot(error, what);
    } finally {
      this.busy = undefined;
    }
  }
}

/** Whether a message is there and still says something. */
export const takesPicture = (message: SavedMessage | undefined): message is SavedMessage =>
  message !== undefined && !message.hidden;

/** In plain words. The error itself can quote the story, so it goes no further. */
function whyNot(error: unknown, what: NonNullable<Painting["busy"]>): string {
  if (error instanceof AiError) return explain(error);
  if (error instanceof NotAPicture) return "This file is not a picture that can be used here.";
  if (error instanceof EngineError) {
    return "Nothing here says what could be seen. Write the description yourself.";
  }
  if (what === "keeping") return "The picture could not be saved. It needs a connection to the server.";
  return "That did not work. Try again.";
}
