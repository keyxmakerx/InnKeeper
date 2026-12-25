import {
  type AboutSection,
  askForWording,
  EngineError,
  pictureOfAPiece,
  pictureOfThePlace,
  readDescription,
  readWording,
} from "../../../engine";
import type { PictureQuestion } from "../../../engine/types/PictureQuestion";
import type { ModelRef } from "../../../protocol/ModelRef";
import type { Piece } from "../../../protocol/Piece";
import type { ServiceRef } from "../../../protocol/ServiceRef";
import { type Adjust, NotAdjusted } from "../../../ui/readers";
import { sessionEnded } from "../../account";
import { AiError, type Chat, explain, stream } from "../../ai";
import type { Choice, Models } from "../../ai/mine.svelte";
import type { Editing } from "../editing.svelte";

/**
 * Asks an AI for another text of one section, and only when the user presses
 * something. An AI service gets nothing before the user lets it read this story, or
 * outside of a story what is on this page.
 */
export class Assistant {
  /** The dialog that says who will read, and offers others. */
  asking = $state(false);
  /** What the dialog says that it will get. */
  gets = $state<"section" | "picture">("section");
  /** Set while a request waits for the answer in the dialog. */
  private waiting: ((goOn: boolean) => void) | undefined;
  private picked: ModelRef | null = $state.raw(null);

  readonly choice: Choice | undefined = $derived.by(() => {
    const ref = this.picked ?? this.models.default;
    return ref ? this.models.find(ref) : undefined;
  });

  constructor(
    private readonly page: Editing,
    readonly models: Models,
  ) {}

  /** The answer in the dialog: this model, and its service may read. */
  use(choice: Choice): void {
    this.picked = choice.ref;
    this.page.allow(choice.ref.service);
    // The others in a shared story have to agree first.
    this.close(!this.page.isShared || this.page.allows(choice.ref.service));
  }

  close(goOn = false): void {
    this.asking = false;
    const waiting = this.waiting;
    this.waiting = undefined;
    waiting?.(goOn);
  }

  /** `about` is asked again once the user has answered. */
  adjust(about: () => AboutSection | undefined): Adjust {
    return async (section, wish, signal) => {
      await this.mayRead("section", signal);
      const now = about();
      if (!now) throw new NotAdjusted("");
      const reply = await this.send(askForWording(now, section.id, wish), signal);
      // Written with what the readers of then may know, and not for others.
      const reader = (of?: AboutSection) => of?.sections.find(({ id }) => id === section.id)?.reader;
      if (reader(about()) !== reader(now)) {
        throw new NotAdjusted("You changed who reads this section. Ask again.");
      }
      const text = readWording(reply, section.title);
      if (text === undefined) throw new NotAdjusted("The AI sent back nothing to use.");
      return text;
    };
  }

  /**
   * Has the AI that writes describe a piece, or the scene of the story, for a
   * picture. Nothing of it goes to a picture service here. It gets no names of
   * the `people`, or they could end up in the description.
   */
  async describe(
    piece: string | undefined,
    people: readonly Piece[],
    signal: AbortSignal,
  ): Promise<string> {
    await this.mayRead("picture", signal);
    const story = this.page.story;
    const about = piece === undefined ? undefined : this.page.piece(piece);
    if (!about && (!story || piece !== undefined)) throw new NotAdjusted("");
    let asked: PictureQuestion;
    try {
      asked = about
        ? pictureOfAPiece(about, [...people], false)
        : pictureOfThePlace({
            roleplay: story!,
            branch: [],
            characters: [...people],
            books: [],
            turn_seed: 0,
          });
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      throw new NotAdjusted("Nothing is written yet that everyone may read. Describe the picture yourself.");
    }
    const text = readDescription(await this.send(asked, signal, true));
    if (text === null) throw new NotAdjusted("The AI sent back nothing to use.");
    return text;
  }

  /** Throws unless an AI is chosen and the user lets it read. */
  private async mayRead(gets: "section" | "picture", signal: AbortSignal): Promise<void> {
    if (!this.choice) throw new NotAdjusted("Choose an AI in the settings first.");
    await this.page.lookAgain();
    this.beSure();
    if (this.page.allows(this.choice.ref.service)) return;
    this.gets = gets;
    if (!(await this.ask(signal))) throw new NotAdjusted("");
  }

  private beSure(): void {
    if (this.page.unsure) {
      throw new NotAdjusted("A change in this story could not be opened, so no AI is asked about it.");
    }
  }

  private async send(
    asked: { instructions: string; question: string },
    signal: AbortSignal,
    isBackground = false,
  ): Promise<string> {
    const { choice, page } = this;
    if (!choice) throw new NotAdjusted("");
    // Somebody may have come into the story since.
    await page.lookAgain();
    this.beSure();
    return askOnce(choice, asked, page.readers, signal, isBackground);
  }

  /** Whether the user agrees. Stopping the request counts as no. */
  private ask(signal: AbortSignal): Promise<boolean> {
    // Another section may be waiting for the same dialog.
    this.close();
    this.asking = true;
    return new Promise((resolve) => {
      this.waiting = resolve;
      signal.addEventListener("abort", () => this.waiting === resolve && this.close(), {
        once: true,
      });
    });
  }
}

/** As long as a section can be. A model that gets stuck would write on and on. */
const LONGEST_REPLY = 100_000;

/** The whole answer. Throws `NotAdjusted` with words for the user if there is none. */
export async function askOnce(
  { target }: Choice,
  { instructions, question }: { instructions: string; question: string },
  readers: readonly ServiceRef[],
  signal: AbortSignal,
  isBackground = false,
): Promise<string> {
  const chat: Chat = {
    messages: [
      { role: "system", content: instructions },
      { role: "user", content: question },
    ],
    params: {},
    background: isBackground ? "facts" : undefined,
  };
  let reply = "";
  try {
    for await (const event of stream(target, chat, readers, signal)) {
      if (event.type === "delta") reply += event.text;
      if (reply.length > LONGEST_REPLY) throw new NotAdjusted("The AI wrote far too much.");
      if (event.type === "done" && event.reason !== "stop") {
        throw new NotAdjusted("The AI stopped before it was done.");
      }
    }
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    if (error.problem === "signed_out") void sessionEnded();
    throw new NotAdjusted(explain(error));
  }
  return reply;
}
