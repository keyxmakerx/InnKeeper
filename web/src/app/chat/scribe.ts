import { askAboutLore, askForShort, askWhatStays, checkLore, loreSince, printOfText, readShort, readWhatStays } from "../../engine/own";
import type { LorePair } from "../../engine/types/LorePair";
import type { MemoryAction } from "../../engine/types/MemoryAction";
import type { PairAnswer } from "../../engine/types/PairAnswer";
import type { ShortQuestion } from "../../engine/types/ShortQuestion";
import type { StaysQuestion } from "../../engine/types/StaysQuestion";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { OwnPiece } from "../../protocol/OwnPiece";
import { storyOf } from "./scene";
import { asWaiting, factsOf, type HeldFact, heldBy } from "./standing";
import type { Story } from "./story.svelte";

/** What a model said to each of the pairs, in their order. */
export interface Compared {
  answers: (PairAnswer | null)[];
  /** The model was measured with this question, so that its word may count at once. */
  isMeasured: boolean;
}

/** Asks a model about each pair. Look with `stands` right before each question: the person
 * can have deleted the memory meanwhile, or hidden or changed the lore, and then no AI is
 * told of it. */
export type Compare = (
  pairs: LorePair[],
  stands: (pair: LorePair) => boolean,
) => Promise<Compared | null>;

const same = (one: LorePair, other: LorePair) => JSON.stringify(one) === JSON.stringify(other);

/** The story as the engine takes it, or undefined while no AI may be told of it. It is the
 * whole one, as for memory, also while the group is at several places: a message that only
 * the others heard has not gone away. */
function told(story: Story) {
  const { roleplay, told, pieces, books, short } = story;
  if (story.unsure || !roleplay) return undefined;
  return storyOf({ roleplay, branch: [...told], pieces, books, short }, 0);
}

const factsIn = (story: Story, memories: readonly ShownMemory[], run?: string) =>
  heldBy(memories, (id) => story.find(id), run);

/** What the engine says of each change that a memory has made to lore here. */
function checked(story: Story, facts: readonly HeldFact[], own: readonly OwnPiece[] = story.own) {
  const isAny = own.some(({ did, state }) => did === "updated" && state !== "undone");
  const now = isAny ? told(story) : undefined;
  return now ? checkLore(now, [...own], factsOf(facts)) : [];
}

/** The changes to lore whose memory is here. Ask before the person does something to a
 * memory, for `keepLoreInStep` afterwards. */
export const standing = (story: Story, memories: readonly ShownMemory[]): ReadonlySet<string> =>
  new Set(checked(story, factsIn(story, memories)).flatMap((one) => (one.is_gone ? [] : [one.change])));

/**
 * Brings the list of what was changed up to what counts: `storyHere` leaves out at once
 * what does not stand any more, and here it is written down. What was in `before` and has
 * lost its memory is taken back for good. What somebody new in the story does not know
 * waits for a yes again. `memories` is all of them.
 */
export async function keepLoreInStep(
  story: Story,
  memories: readonly ShownMemory[],
  before: ReadonlySet<string> = new Set(),
): Promise<void> {
  const holding = new Set(story.holding.map(({ version }) => version));
  for (const { change, is_gone, unaware } of checked(story, factsIn(story, memories))) {
    const versions = story.own.filter((one) => one.change === change);
    if (is_gone) {
      // On another branch the memory may be here.
      if (before.has(change)) await story.undoOwn(change);
    } else if (unaware.length > 0 && versions.some(({ id }) => holding.has(id))) {
      // It is left out already. Under what the person has written since, nothing is
      // suggested, because a yes would put it on top.
      const again = crypto.randomUUID();
      const waits = versions.map((one) => ({ ...one, id: crypto.randomUUID(), change: again, state: "waits" as const }));
      await story.writeOwn(waits);
      await story.dropOwn((one) => one.change === change);
    }
  }
}

/** Who does not know yet what a suggested or undone change tells, and would with a yes. */
export function whoWouldLearn(
  story: Story,
  change: string,
  memories: readonly ShownMemory[],
): string[] {
  const checks = checked(story, factsIn(story, memories), asWaiting(story.own));
  return checks.find((one) => one.change === change)?.unaware ?? [];
}

/** What has to be done to the memories before a change is accepted or brought back: everybody
 * reads the lore, so everybody knows them. Null if the memory is gone. */
export function tellingAll(
  story: Story,
  change: string,
  memories: readonly ShownMemory[],
): MemoryAction[] | null {
  const facts = factsIn(story, memories);
  const check = checked(story, facts, asWaiting(story.own)).find((one) => one.change === change);
  if (!check || check.is_gone) return null;
  return check.untold.flatMap((at) => {
    const { memory, run, known_by } = facts[at]!;
    const learn = check.unaware.filter((who) => !known_by?.includes(who));
    return learn.map((who): MemoryAction => ({ type: "set_knows", memory, run, who, knows: true }));
  });
}

/**
 * While the group is at several places, what is written down is known to one of them only,
 * and everybody reads lore. So nothing is asked before they have met.
 */
export const mayCompare = ({ roleplay }: Story): boolean => roleplay?.elsewhere.length === 0;

/**
 * Looks whether what memory wrote down in the round `run` has overtaken some lore of this
 * story, and writes it below that lore, in this story alone. Where nobody can be sure, it
 * waits for the person's yes. `memories` gives them as they are at that time. `compare`
 * asks a model, and has to look right before that whether its service may read the story.
 * It is not called if nothing is alike, and answers null if there is no model or it did
 * not answer.
 */
export async function bringLoreUpToDate(
  story: Story,
  run: string,
  memories: () => readonly ShownMemory[],
  compare: Compare,
): Promise<void> {
  /** What there is to ask, by the story and the memories as they are at this moment. */
  const open = (): LorePair[] => {
    const facts = mayCompare(story) ? factsOf(factsIn(story, memories(), run)) : [];
    const now = facts.length > 0 ? told(story) : undefined;
    return now ? askAboutLore(now, [...story.own], facts) : [];
  };
  const pairs = open();
  // An answer about an older text is worth nothing either.
  const stands = (pair: LorePair) => open().some((one) => same(one, pair));
  const compared = pairs.length > 0 ? await compare(pairs, stands) : null;
  // The person can have gone on, changed the lore or deleted the memory by now.
  const now = compared && told(story);
  if (!compared || !now) return;
  const answers = pairs.map((pair, at) => (stands(pair) ? (compared.answers[at] ?? null) : null));
  const versions = loreSince(now, [...story.own], pairs, answers, {
    ids: pairs.flatMap(() => [crypto.randomUUID(), crypto.randomUUID()]),
    now: Date.now(),
    is_measured: compared.isMeasured,
  });
  // Each is a change of its own. One that does not fit stops no other.
  for (const version of versions) await story.writeOwn([version]).catch(() => {});
}

/** Fingerprints of what a model could not shorten, so that it is not paid for twice.
 * Let it go when the story closes. */
export type NotShorter = Set<string>;

/**
 * Has one long text of this story shortened, so that every reply after it is sent less.
 * `write` asks the model that also writes memories, with the same look at who may read the
 * story, and answers null if there is none or it did not answer. Call it when nothing else
 * waits: at most one request.
 */
export async function shortenOne(
  story: Story,
  failed: NotShorter,
  write: (asked: ShortQuestion) => Promise<string | null>,
): Promise<void> {
  const before = told(story);
  const asked = before && askForShort(before, [...story.own]);
  const print = asked && printOfText(asked.text);
  if (!asked || !print || failed.has(print)) return;
  const written = await write(asked);
  const now = told(story);
  if (written === null || !now) return;
  const [id, change] = [crypto.randomUUID(), crypto.randomUUID()];
  const short = readShort(now, asked, written, id, change, Date.now());
  if (short) await story.writeOwn([short]).catch(() => failed.add(print));
  else failed.add(print);
}

/** Whether there is anything to ask about this event now. */
export function mayHaveChanged(story: Story, event: string): boolean {
  const now = mayCompare(story) ? told(story) : undefined;
  return !!now && askWhatStays(now, event) !== null;
}

/**
 * Asks once whether something is different for good after an event that came some time.
 * Whatever the model finds waits for the person's yes, in this story alone. `write` is as for
 * `shortenOne`. Gives how many there are to look at, null if nobody answered, or
 * "unreadable" if the answer makes no sense or was cut off.
 */
export async function askWhatChanged(
  story: Story,
  event: string,
  write: (asked: StaysQuestion) => Promise<string | null>,
  /** Whether others may have written some of the story. */
  isByOthers: () => Promise<boolean> = async () => true,
): Promise<number | "unreadable" | null> {
  const before = mayCompare(story) ? told(story) : undefined;
  const asked = before && askWhatStays(before, event);
  if (!asked) return 0;
  const written = await write(asked);
  const now = mayCompare(story) ? told(story) : undefined;
  if (written === null || !now) return null;
  const versions = readWhatStays(now, [...story.own], asked, written, Date.now());
  if (!versions) return "unreadable";
  const drafted_from_outside = versions.length > 0 && (await isByOthers());
  // Each is a change of its own.
  for (const version of versions) {
    const { now } = version;
    if ("piece" in now && drafted_from_outside) version.now = { piece: { ...now.piece, drafted_from_outside } };
    await story.writeOwn([version]);
  }
  return versions.length;
}
