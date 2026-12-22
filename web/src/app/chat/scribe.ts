import { askAboutLore, askForShort, checkLore, loreSince, printOfText, readShort } from "../../engine/own";
import type { LorePair } from "../../engine/types/LorePair";
import type { NewFact } from "../../engine/types/NewFact";
import type { PairAnswer } from "../../engine/types/PairAnswer";
import type { ShortQuestion } from "../../engine/types/ShortQuestion";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import { storyOf } from "./scene";
import type { Story } from "./story.svelte";

/** What a model said to each of the pairs, in their order. */
export interface Compared {
  answers: (PairAnswer | null)[];
  /** The model was measured with this question, so that its word may count at once. */
  isMeasured: boolean;
}

/** The memories that count, as they are now: every wording that was not taken back. */
function heldBy(memories: readonly ShownMemory[], story: Story, run?: string): NewFact[] {
  return memories.flatMap(({ versions }) => {
    const standing = versions.filter(({ undone, withheld }) => !undone && !withheld);
    const now = standing.at(-1);
    // What this round wrote, unless something has come after it.
    const wanted = run === undefined ? standing : now?.run === run && !now.doubtful ? [now] : [];
    return wanted.flatMap(({ kind, wording: { text, known_by }, messages }): NewFact[] => {
      if (kind === "summary") return [];
      const because = messages.flatMap((id) => {
        const message = story.find(id);
        return message ? [{ message: id, revision: message.revision }] : [];
      });
      // One with a message that is gone rests on nothing.
      if (run !== undefined && because.length !== messages.length) return [];
      return [{ text, known_by: known_by === "everyone" ? null : known_by.only, because }];
    });
  });
}

/** The story as the engine takes it, or undefined while no AI may be told of it. */
function told(story: Story) {
  const moment = story.unsure ? undefined : story.moment(story.saved?.newest ?? null);
  return moment && storyOf(moment, 0);
}

/**
 * Takes back what was added to lore and does not stand any more: its memory was deleted,
 * taken back or corrected. What somebody new in the story does not know waits for a yes
 * again. Call it before every request about the story, and after every change to its
 * memories. `memories` is all of them, or null while they are not all here yet: then
 * nothing can be said.
 */
export async function keepLoreInStep(
  story: Story,
  memories: readonly ShownMemory[] | null,
): Promise<void> {
  const isAdded = story.own.some(({ did, state }) => did === "updated" && state !== "undone");
  const now = isAdded && memories ? told(story) : undefined;
  if (!now || !memories) return;
  for (const { change, is_gone, unaware } of checkLore(now, [...story.own], heldBy(memories, story))) {
    const versions = story.own.filter((one) => one.change === change);
    if (is_gone) await story.undoOwn(change);
    else if (unaware.length > 0 && versions.some(({ state }) => state === "holds")) {
      // First out of what everybody is told. Then it is suggested anew.
      await story.dropOwn((one) => one.change === change);
      const again = crypto.randomUUID();
      const waits = versions.map((one) => ({ ...one, id: crypto.randomUUID(), change: again, state: "waits" as const }));
      await story.writeOwn(waits);
    }
  }
}

/** For the card of a suggestion: who would come to know it with a yes. The yes has to
 * have them know the memory too, or `keepLoreInStep` takes it back. */
export function whoWouldLearn(
  story: Story,
  change: string,
  memories: readonly ShownMemory[],
): string[] {
  const now = told(story);
  const checks = now ? checkLore(now, [...story.own], heldBy(memories, story)) : [];
  return checks.find((one) => one.change === change)?.unaware ?? [];
}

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
  compare: (pairs: LorePair[]) => Promise<Compared | null>,
): Promise<void> {
  const facts = heldBy(memories(), story, run);
  const before = facts.length > 0 ? told(story) : undefined;
  const pairs = before ? askAboutLore(before, [...story.own], facts) : [];
  const compared = pairs.length > 0 ? await compare(pairs) : null;
  // The person can have gone on, changed the lore or deleted the memory by now.
  const now = compared && told(story);
  if (!compared || !now) return;
  const still = new Set(heldBy(memories(), story, run).map((fact) => JSON.stringify(fact)));
  const answers = pairs.map(({ fact }, at) =>
    still.has(JSON.stringify(fact)) ? (compared.answers[at] ?? null) : null,
  );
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
