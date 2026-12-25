import { EngineError, pictureOfTheMoment, readDescription } from "../../engine";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { NotAdjusted } from "../../ui/readers";
import { AiError, explain, type stream } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { peopleIn } from "../characters/story/values";
import type { Data } from "../data";
import { storyOf } from "./scene";
import type { Story } from "./story.svelte";

/** Enough for a paragraph, also from a model that thinks first. */
export const MOST_DESCRIBED = 1_200;

/** Whether a message is there and still says something. */
export const takesPicture = (message: SavedMessage | undefined): message is SavedMessage =>
  message !== undefined && !message.hidden;

/**
 * Asks an AI that may read the story to describe the moment of the message `id`.
 * Throws `NotAdjusted` with the reason in plain words.
 */
export async function describeMoment(
  story: Story,
  id: string,
  writer: Choice,
  ask: typeof stream,
  signal: AbortSignal,
): Promise<string> {
  let answer = "";
  try {
    const message = story.find(id);
    const moment = message && story.momentOf(message);
    if (!moment) throw new NotAdjusted("This message is not here any more.");
    if (story.unsure) {
      throw new NotAdjusted(
        "Something that you changed in this story does not open. Look at the note in the story first.",
      );
    }
    const { instructions, question } = pictureOfTheMoment(storyOf(moment, 0), false);
    const chat = {
      messages: [
        { role: "system" as const, content: instructions },
        { role: "user" as const, content: question },
      ],
      params: { max_tokens: MOST_DESCRIBED },
      background: "facts" as const,
      context: writer.context_tokens,
    };
    for await (const event of ask(writer.target, chat, moment.roleplay.readers, signal)) {
      if (event.type === "delta") answer += event.text;
    }
  } catch (error) {
    // Anything else can quote the story, so it goes no further.
    if (error instanceof AiError) throw new NotAdjusted(explain(error));
    if (error instanceof EngineError) {
      throw new NotAdjusted("Nothing here says what could be seen. Write the description yourself.");
    }
    throw error;
  }
  const words = readDescription(answer);
  if (!words) throw new NotAdjusted("No description came back. Try again, or write it yourself.");
  return words;
}

/** Everyone in the story whose name can stand in a description, also those who are
 * not there. */
export const everybodyIn = ({ pieces, books }: Story): Piece[] =>
  peopleIn([...new Set(pieces.values()), ...books.flatMap((one) => one.pieces)], []);

/** Saves a picture with a message. Rejects if it is not there afterwards. */
export async function keepWithMessage(
  data: Data,
  story: Story,
  id: string,
  bytes: Uint8Array,
  words: string,
): Promise<void> {
  if (!takesPicture(story.find(id))) throw new Error("no message");
  const picture = await data.savePicture(id, bytes);
  let before: string | undefined;
  const add = (message: SavedMessage): SavedMessage => {
    before = message.picture?.picture;
    return { ...message, picture: { picture, description: words.trim() } };
  };
  // It can have been deleted in the meantime.
  if (takesPicture(story.find(id)) && (await story.alter(id, add))) {
    // The page need not wait for it.
    void story.clean([id], before);
    return;
  }
  await data.removePicture(picture).catch(() => {});
  throw new Error("not saved");
}
