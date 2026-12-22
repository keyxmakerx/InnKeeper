import { type AboutSection, askForWording, readWording } from "../../../engine";
import type { ModelRef } from "../../../protocol/ModelRef";
import { type Adjust, NotAdjusted } from "../../../ui/readers";
import { sessionEnded } from "../../account";
import { AiError, type Chat, explain, stream } from "../../ai";
import type { Choice, Models } from "../../ai/mine.svelte";
import type { StoryPage } from "./page.svelte";

/**
 * Asks an AI for another text of one section, and only when the user presses
 * something. An AI service gets nothing before the user lets it read this story.
 */
export class Assistant {
  /** The dialog that says who will read, and offers others. */
  asking = $state(false);
  /** Set while a request waits for the answer in the dialog. */
  private waiting: ((goOn: boolean) => void) | undefined;
  private picked: ModelRef | null = $state.raw(null);

  readonly choice: Choice | undefined = $derived.by(() => {
    const ref = this.picked ?? this.models.default;
    return ref ? this.models.find(ref) : undefined;
  });

  constructor(
    private readonly page: StoryPage,
    readonly models: Models,
  ) {}

  /** The answer in the dialog: this model, and its service may read the story. */
  use(choice: Choice): void {
    this.picked = choice.ref;
    this.page.allow(choice.ref.service);
    this.close(true);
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
      if (!this.choice) throw new NotAdjusted("Choose an AI in the settings first.");
      if (!this.page.allows(this.choice.ref.service) && !(await this.ask(signal))) {
        throw new NotAdjusted("");
      }
      const [choice, now, readers] = [this.choice, about(), this.page.story?.readers];
      if (!now || !readers) throw new NotAdjusted("");
      const { instructions, question } = askForWording(now, section.id, wish);
      const chat: Chat = {
        messages: [
          { role: "system", content: instructions },
          { role: "user", content: question },
        ],
        params: {},
      };
      let reply = "";
      try {
        for await (const event of stream(choice.target, chat, readers, signal)) {
          if (event.type === "delta") reply += event.text;
          if (event.type === "done" && event.reason !== "stop") {
            throw new NotAdjusted("The AI stopped before it was done.");
          }
        }
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        if (error.problem === "signed_out") void sessionEnded();
        throw new NotAdjusted(explain(error.problem));
      }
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
