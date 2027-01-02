import { arrivalsIn, secretsTold, timeInStory, whatEventsDo } from "../../engine";
import type { Knowers } from "../../engine/types/Knowers";
import type { Reached } from "../../engine/types/Reached";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { EventChange } from "../../protocol/EventChange";
import type { HintNote } from "../../protocol/HintNote";
import type { Outcome } from "../../protocol/Outcome";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Today } from "../../ui/plan";
import type { StoryMemory } from "../memory/memory.svelte";
import { comesSomeTime } from "./encounters";
import { type Moment, newSeed, storyOf } from "./scene";
import { groupThatHeard, peopleIn } from "./groups";
import { type Story, speakerId } from "./story.svelte";

/**
 * The changes to the events of a story that `message` brings, to be stored with it.
 * `moment` is how things stood just before it. `found` is what the scene director
 * noticed.
 */
export function eventsOf(
  moment: Moment,
  message: SavedMessage,
  found: Reached[] = [],
  /** The story after the message, if somebody comes or goes with it. */
  after: SavedRoleplay = moment.roleplay,
): EventChange[] {
  try {
    const branch = [...moment.branch.filter(({ id }) => id !== message.id), message];
    const changes = whatEventsDo(storyOf({ ...moment, branch }, newSeed()), found);
    return changes.filter((change) => mayComeOut(eventsIn(moment), change, message, after));
  } catch {
    // Nobody's words may be lost over this.
    return [];
  }
}

/** How many events can still come or are happening. */
export function plannedIn(story: Story): number {
  const steps = story.branch.filter((one) => one.out_of_character === null).flatMap(({ events }) => events);
  const isOver = ({ id, plan }: Piece) => {
    const last = steps.findLast(({ event, change }) => event === id && change !== "missed");
    return plan?.again === "never" && typeof last?.change === "object";
  };
  return eventsIn(story).filter((piece) => !isOver(piece)).length;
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

/** What comes out with this event, as something to remember. */
export function secretOf(event: Piece | undefined): Outcome<string> | undefined {
  // It says what the secret is now, and nothing if no AI may read that. See `storyHere`.
  const [secret] = event?.plan?.reveals ? event.sections : [];
  return secret && { id: secret.id, point: secret.text, fact: "", watched: false, unnoticed: false };
}

/** Whether it is about a secret that is gone, empty or for no AI. */
export const hasNothingToSay = ({ plan, sections }: Piece): boolean => !!plan?.reveals && sections.length === 0;

/** Who heard a message and is still there after it. */
function stillThere(saved: SavedRoleplay, message: SavedMessage): string[] {
  const { present, from } = message;
  const heard = new Set(present === "unknown" ? [] : present.known);
  if (typeof from === "object") heard.add(speakerId(from));
  return peopleIn(saved, groupThatHeard(saved, message)).filter((one) => heard.has(one));
}

/** Whether there is still a secret to come out, and whose it is is there, both when it is
 * said and afterwards.
 * Everything else may begin. */
function mayComeOut(events: readonly Piece[], { event, change }: EventChange, message: SavedMessage, after: SavedRoleplay): boolean {
  const begins = change === "started" ? events.find(({ id }) => id === event) : undefined;
  if (begins && hasNothingToSay(begins)) return false;
  const owner = begins?.plan?.reveals?.piece;
  return !owner || stillThere(after, message).includes(owner);
}

/** Whose secret waits for them to be there, if this event is to begin now. */
export function waitsFor({ saved, branch }: Story, { plan }: Piece): string | undefined {
  const owner = plan?.reveals?.piece;
  const newest = branch.findLast(({ hidden }) => !hidden);
  return owner && !(saved && newest && stillThere(saved, newest).includes(owner)) ? owner : undefined;
}

/** Remembers how events ended with this message. Asks no AI. */
export async function rememberEvents(
  { story, memory }: { story: Story; memory: StoryMemory },
  id: string,
  changes: readonly EventChange[],
): Promise<void> {
  const at = () => story.branch.findIndex((message) => message.id === id);
  for (const { event, change } of changes) {
    if (typeof change !== "object") continue;
    memory.over(event);
    const piece = eventsIn(story).find(({ id }) => id === event);
    const outcome = piece?.plan?.outcomes.find(({ id }) => id === change.ended.outcome);
    if (outcome && at() >= 0) await memory.act({ type: "event", at: at(), event, outcome });
  }
}

/** Remembers the secrets that this message told: whoever is there knows them from then on, and
 * nobody else. Only once, when it is new. Later it would bring back what the person deleted. */
export async function rememberSecrets({ story, memory }: { story: Story; memory: StoryMemory }, id: string): Promise<void> {
  const at = () => story.branch.findIndex((message) => message.id === id);
  for (const piece of toldWith(story, id)) {
    const [outcome, message] = [secretOf(piece), story.find(id)];
    // An event begins once, but in an older story it may be known since then.
    if (!outcome || !message || !story.saved || at() < 0 || versionsOf(piece.id, memory.shown()).length > 0) continue;
    // Whoever goes with the message or has gone since is not told what comes out.
    const among = stillThere(story.saved, message);
    await memory.act({ type: "event", at: at(), event: piece.id, outcome, lasting: true, among });
  }
}

/** The events whose secret this message has told. */
function toldWith(story: Story, id: string): Piece[] {
  const secrets = eventsIn(story).filter(({ plan }) => plan?.reveals);
  const begun = new Set(story.branch.flatMap(({ events }) => events.map(({ event }) => event)));
  const message = story.find(id);
  if (!story.saved || !message || !secrets.some((one) => begun.has(one.id))) return [];
  // As those know it who heard the message, because the others were told nothing by it.
  const moment = story.moment(id, undefined, groupThatHeard(story.saved, message));
  if (!moment) return [];
  const told = toldIn(moment);
  return secrets.filter((one) => told[one.id] === id);
}

/** Every secret that has begun to come out, by its event, with the message that told it. */
export function toldIn(moment: Parameters<typeof storyOf>[0]): Record<string, string | null> {
  try {
    return secretsTold(storyOf(moment, 0));
  } catch {
    return {};
  }
}

/** What is remembered of the secret of this event, and not of how the event ended. */
export const versionsOf = (event: string, memories: readonly ShownMemory[]) =>
  memories.flatMap(({ lasting, versions }) => (lasting ? versions : [])).filter((one) => !one.undone && one.wording.pieces.includes(event));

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
    still = changes.filter(
      (one) => !since.has(one.event) && !newer.has(one.event) && mayComeOut(eventsIn(story), one, message, story.saved!),
    );
    return { ...message, events: [...message.events, ...still] };
  });
  if (saved) await rememberEvents(playing, asked.id, still);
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

/** Who is away and was called for by the last message, or by `message`. Asks no AI.
 * `isNamed` is false where only a word of what is written about them came up, and
 * `isSpokenTo` is true where the user spoke to them. */
export function calledFor(story: Story, message = story.branch.at(-1)): { id: string; isNamed: boolean; isSpokenTo: boolean }[] {
  const moment = story.moment(message?.id ?? null);
  const elsewhere = new Set(moment?.roleplay.elsewhere.flatMap(({ people }) => people));
  try {
    const arrivals = moment ? arrivalsIn(storyOf(moment, 0)) : [];
    return arrivals.filter(({ id }) => !elsewhere.has(id)).map(({ id, reason }) => ({ id, isNamed: reason !== "lore", isSpokenTo: reason === "spoken_to" }));
  } catch {
    return [];
  }
}

/** To whom the user's newest words in the story were said, although they are away. Not
 * whoever heard them and has left since, and not whoever the user went away from with
 * them, or a goodbye would call them back. */
export function spokenToAway(story: Story): string[] {
  const told = story.branch.filter(({ out_of_character }) => !out_of_character);
  const at = told.findLastIndex(({ from }) => speakerId(from) === story.saved?.playing);
  const [before, asked] = [told[at - 1], told[at]];
  if (!asked || asked.hidden) return [];
  const heard = ({ present }: SavedMessage, who: string) => present === "unknown" || present.known.includes(who);
  const wasThere = (who: string) => heard(asked, who) || (!!asked.stamp?.by_hand && !!before && heard(before, who));
  return calledFor(story, asked).flatMap(({ id, isSpokenTo }) => (isSpokenTo && !wasThere(id) ? [id] : []));
}

/** A secret that waits to come out, or has. */
export interface Secret {
  /** The section that holds it. */
  section: string;
  /** Who knows it since it came out, or everyone. Undefined while it has not. */
  knows?: Knowers;
}

/** Those among the sections of `piece` that events of the story bring out. Who knows is
 * what is remembered, because not everybody who heard the message was still there. One that
 * is to be a surprise is left out until then. */
export function secretsIn(
  piece: string,
  events: readonly Piece[],
  /** From `toldIn`. */
  told: Readonly<Record<string, string | null>>,
  memories: readonly ShownMemory[],
): Secret[] {
  return events.flatMap(({ id, plan, spoiler }) => {
    if (plan?.reveals?.piece !== piece) return [];
    const versions = versionsOf(id, memories);
    const isOut = !!told[id] || versions.length > 0;
    if (spoiler && !isOut) return [];
    return [{ section: plan.reveals.section, ...(isOut && { knows: versions.at(-1)?.wording.known_by ?? { only: [] } }) }];
  });
}
