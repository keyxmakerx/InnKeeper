import type { AiJob } from "../../protocol/AiJob";
import type { ModelPurpose } from "../../protocol/ModelPurpose";
import { NAME } from "../assistant/name";

/** What the AI that works beside the story is called, everywhere. */
export const SCRIBE = "Scribe";

/** Beside a model that cannot use tools, where the assistant's is picked. */
export const NO_TOOLS = `${NAME} can only talk and write drafts with this one. To find and open things it needs a model that can use tools.`;

interface Job {
  job: AiJob;
  title: string;
  /** What it does, and what that costs in a word. */
  about: string;
  /** What `Models.suitedTo` picks from. */
  purposes: readonly ModelPurpose[];
  /** What happens while no model is picked for it. */
  without: string;
}

/** The jobs in the order in which they are shown, to users and to the admin. */
export const JOBS: readonly Job[] = [
  {
    job: "story",
    title: "Writes the story",
    about: "Used wherever a story or a character has no model of its own.",
    purposes: ["chat"],
    without: "Pick a model",
  },
  {
    job: "director",
    title: "Scene director",
    about:
      "Picks who speaks next, in stories that begin from now on. One small request more after each reply and most of your messages, about 400 to 1,000 tokens.",
    purposes: ["decisions", "chat"],
    without: "None",
  },
  {
    job: "background",
    title: SCRIBE,
    about: "Remembers what happened and keeps the Ledger. A small and cheap model is often enough.",
    purposes: ["chat"],
    without: "The same as the story",
  },
  {
    job: "keeper",
    title: NAME,
    about: "The assistant behind the lamp. It costs something only when it is asked.",
    purposes: ["chat"],
    without: "The same as the story",
  },
  {
    job: "pictures",
    title: "Makes pictures",
    about: "Only when somebody asks for one. Many services charge for each picture.",
    purposes: ["pictures"],
    without: "The first one there is",
  },
];
