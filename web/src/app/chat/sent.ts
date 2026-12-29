import type { KeptBack } from "../../engine/types/KeptBack";
import type { Part } from "../../engine/types/Part";
import type { PartKind } from "../../engine/types/PartKind";
import type { Sent } from "../../engine/types/Sent";
import type { WhyKept } from "../../engine/types/WhyKept";
import type { Audience } from "../../protocol/Audience";
import type { LeftPart, SentPart } from "../../ui/sent";
import type { Preview } from "./playing.svelte";
import { keptFrom, type Moment } from "./scene";

const NAMES: Record<PartKind, string> = {
  instructions: "How to play",
  level: "What you want at this level",
  wishes: "What you asked for out of character",
  speaker: "Their own page",
  character: "Another character",
  persona: "You",
  scenario: "The scene",
  examples: "Examples of how they talk",
  lore: "Lore",
  ledger: "The Ledger",
  memories: "What they remember",
  passages: "Old messages that fit the moment",
  messages: "Messages",
  notes: "Notes between the messages",
  last_words: "Last words before the reply",
  taste: "What you enjoy",
  hint: "A hint from your secret wishes",
};
/** Those of which there can be many, one and more. */
const COUNTED: Partial<Record<PartKind, [string, string]>> = {
  ledger: ["line", "lines"],
  memories: ["memory", "memories"],
  passages: ["message", "messages"],
  messages: ["message", "messages"],
  notes: ["note", "notes"],
  wishes: ["message", "messages"],
};
const WHY: Record<Exclude<Sent, "all" | "fits" | "in_part" | "name_only">, string> = {
  no_room: "There was no room.",
  not_called_for: "Nothing in the last messages calls for it.",
  chance: "It comes up only now and then, and not this time.",
  not_needed: "The chat itself shows how they talk by now.",
  hidden: "You hid it.",
  not_there: "They were not there.",
  for_someone_else: "It was said out of character to somebody else.",
};
const KEPT: Record<WhyKept, string> = {
  no_ai: "You let no AI read it.",
  not_for_this_voice: "It is not for them to know.",
  only_one_line: "Of whoever is not here or hardly matters, only one line is sent.",
  fits_less: "Other parts of the same page fit the moment better.",
  off: "You switched it off.",
  not_running: "It is not happening now.",
};

const amount = ({ what, count }: Part): string | undefined => {
  const words = COUNTED[what];
  return words && `${count.toLocaleString()} ${words[count === 1 ? 0 : 1]}`;
};
const wasSent = ({ sent }: Part) => !(sent in WHY);

/**
 * How much of the chat goes along. Only its oldest messages are ever left out for lack of
 * room. "All" is not said of the whole chat where a voice may not read some of it.
 */
const ofTheChat = ({ count }: Part, parts: readonly Part[]): string => {
  const left = parts.filter((part) => part.what === "messages" && !wasSent(part));
  const older = left.find(({ sent }) => sent === "no_room")?.count ?? 0;
  const all = (count + older).toLocaleString();
  const share = older > 0 ? `The newest ${count.toLocaleString()} of ${all}` : count === 1 ? "The only one" : `All ${all}`;
  const theirs = left.some(({ sent }) => sent !== "no_room") ? " that they may read" : "";
  return `${share}${theirs}, word for word`;
};

/**
 * The next request in words for the user: what is sent, and what stays out and
 * why. It can name what the AI must not know, so it goes nowhere but the screen.
 * What was marked as a spoiler, and a hint, has no name and no words unless `spoilers`
 * is on.
 */
export function explainRequest(
  { moment, prompt }: Pick<Preview, "moment" | "prompt">,
  voice: Audience,
  spoilers = false,
): { parts: SentPart[]; left: LeftPart[]; spoils: boolean } {
  let spoils = false;
  /** Whether this must not be shown yet. */
  const veiled = (piece: string | null) => {
    if (!piece || !findPiece(piece, moment)?.spoiler) return false;
    spoils = true;
    return !spoilers;
  };
  const parts: SentPart[] = [];
  const left: LeftPart[] = [];
  prompt.parts.forEach((part, at) => {
    const isHint = part.what === "hint";
    spoils ||= isHint;
    const isVeiled = isHint ? !spoilers : veiled(part.id);
    const name = isVeiled ? SPOILER : (part.title ?? NAMES[part.what]);
    const id = String(at);
    if (!wasSent(part)) {
      const why = WHY[part.sent as keyof typeof WHY];
      left.push({ id, name: [name, amount(part)].filter(Boolean).join(", "), why });
      return;
    }
    const about = [
      part.title && NAMES[part.what],
      part.what === "messages" ? ofTheChat(part, prompt.parts) : amount(part),
      part.sent === "in_part" && "only what fits",
      part.sent === "fits" && "because it fits the scene",
      part.sent === "name_only" && "only the name",
    ].filter(Boolean);
    const from = about.length > 0 ? about.join(", ") : undefined;
    parts.push({ id, name, from, tokens: part.tokens, text: isVeiled ? "" : part.text });
  });
  const kept = keptFrom(moment, voice).map((one, at) => ({
    id: `kept-${at}`,
    name: veiled(one.piece) ? SPOILER : nameOf(one, moment),
    why: KEPT[one.why],
  }));
  return { parts, left: [...left, ...kept], spoils };
}

const SPOILER = "Something marked as a spoiler";

const findPiece = (id: string, { pieces, books }: Moment) =>
  pieces.get(id) ?? books.flatMap((book) => book.pieces).find((piece) => piece.id === id);

function nameOf({ piece, section }: KeptBack, moment: Moment): string {
  const { roleplay } = moment;
  const isStory = piece === roleplay.id;
  const from = isStory ? roleplay : findPiece(piece, moment);
  const name = isStory ? "The scene" : from?.name;
  const title = from?.sections.find(({ id }) => id === section)?.title;
  return [name, title].filter(Boolean).join(": ") || "Something without a name";
}

/** The whole request as it goes out, word for word. */
export const wholeText = ({ prompt }: Pick<Preview, "prompt">): string =>
  prompt.messages.map(({ content }) => content).join("\n\n");
