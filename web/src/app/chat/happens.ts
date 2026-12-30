import { arrivalsIn, timeInStory, whatEventsDo } from "../../engine";
import type { Reached } from "../../engine/types/Reached";
import type { EventChange } from "../../protocol/EventChange";
import type { HintNote } from "../../protocol/HintNote";
import type { Outcome } from "../../protocol/Outcome";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Today } from "../../ui/plan";
import type { StoryMemory } from "../memory/memory.svelte";
import { comesSomeTime } from "./encounters";
import { type Moment, newSeed, storyOf } from "./scene";
import type { Story } from "./story.svelte";

/**
 * The changes to the events of a story that `message` brings, to be stored with it.
 * `moment` is how things stood just before it. `found` is what the scene director
 * noticed.
 */
export function eventsOf(moment: Moment, message: SavedMessage, found: Reached[] = []): EventChange[] {
  try {
    const branch = [...moment.branch.filter(({ id }) => id !== message.id), message];
    return whatEventsDo(storyOf({ ...moment, branch }, newSeed()), found);
  } catch {
    // Nobody's words may be lost over this.
    return [];
  }
}

/** What day and time it is in the story, for planning. */
export function todayIn(moment: Pick<Moment, "roleplay" | "branch"> | undefined): Today {
  if (moment?.roleplay.stamps === "off") return "off";
  if (!moment) return "unknown";
  try {
    // Without their words, because a long story takes a while to hand over.
    const branch = moment.branch.map((one) => ({ ...one, text: "" }));
    const { roleplay } = moment;
    return timeInStory(storyOf({ roleplay, branch, pieces: new Map(), books: [] }, 0)) ?? "unknown";
  } catch {
    return "unknown";
  }
}

/** Every event of the story. */
export const eventsIn = ({ pieces, books }: Pick<Moment, "pieces" | "books">): Piece[] => {
  const all = [...pieces.values(), ...books.flatMap((book) => book.pieces)];
  return [...new Map(all.filter(({ plan }) => plan).map((piece) => [piece.id, piece])).values()];
};

/** Remembers how events ended with this message. Asks no AI. */
export async function rememberEnds(
  { story, memory }: { story: Story; memory: StoryMemory },
  id: string,
  changes: readonly EventChange[],
): Promise<void> {
  for (const { event, change } of changes) {
    if (typeof change !== "object") continue;
    const outcome = eventsIn(story)
      .find((piece) => piece.id === event)
      ?.plan?.outcomes.find((one): one is Outcome<string> => one.id === change.ended.outcome);
    const at = story.branch.findIndex((message) => message.id === id);
    if (outcome && at >= 0) await memory.act({ type: "event", at, event, outcome });
  }
}

/** Adds changes to a message that is there already. False if they came too late: the
 * message was deleted or has other words, or the event has gone on since. */
export async function addEvents(
  playing: { story: Story; memory: StoryMemory },
  asked: SavedMessage,
  changes: readonly EventChange[],
): Promise<boolean> {
  const { story } = playing;
  const at = story.branch.findIndex(({ id }) => id === asked.id);
  const now = story.branch[at];
  if (!now || now.hidden || now.text !== asked.text) return false;
  const since = new Set(story.branch.slice(at + 1).flatMap(({ events }) => events.map((one) => one.event)));
  let still: EventChange[] = [];
  const saved = await story.alter(asked.id, (message) => {
    // Somebody may have been quicker, such as with a second tap.
    const known = now.events.length;
    const newer = new Set(message.events.slice(known).map((one) => one.event));
    still = changes.filter(({ event }) => !since.has(event) && !newer.has(event));
    return { ...message, events: [...message.events, ...still] };
  });
  if (saved) await rememberEnds(playing, asked.id, still);
  return saved && still.length > 0;
}

/** Notes with the user's message what they made of a hint. Not if it was changed or
 * deleted meanwhile. */
export async function addHints(story: Story, asked: SavedMessage, notes: readonly HintNote[]): Promise<void> {
  const now = story.find(asked.id);
  if (!now || now.hidden || now.text !== asked.text) return;
  await story.alter(asked.id, (message) => {
    const known = new Set(message.hints.map(({ hint }) => hint));
    return { ...message, hints: [...message.hints, ...notes.filter(({ hint }) => !known.has(hint))] };
  });
}

/** What began or ended with this message, for the user. Not that a surprise did, or what
 * comes some time: that shows in the story. */
export function whatHappened(story: Story, { events }: SavedMessage): string | undefined {
  const said = eventsIn(story).flatMap((piece) => {
    const { id, name, spoiler } = piece;
    const change = events.findLast(({ event }) => event === id)?.change;
    if (spoiler || comesSomeTime(piece) || !name.trim() || !change || change === "missed") return [];
    return change === "started" ? `“${name}” begins.` : `“${name}” is over.`;
  });
  return said.length > 0 ? said.join(" ") : undefined;
}

/** Who is away and was called for by the last message. Asks no AI. `isNamed` is false
 * where only a word of what is written about them came up. */
export function calledFor(story: Story): { id: string; isNamed: boolean }[] {
  const moment = story.moment(story.branch.at(-1)?.id ?? null);
  const elsewhere = new Set(moment?.roleplay.elsewhere.flatMap(({ people }) => people));
  try {
    const arrivals = moment ? arrivalsIn(storyOf(moment, 0)) : [];
    return arrivals.filter(({ id }) => !elsewhere.has(id)).map(({ id, reason }) => ({ id, isNamed: reason === "named" }));
  } catch {
    return [];
  }
}
