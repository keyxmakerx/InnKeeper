import { askAboutLore, askForShort, loreSince, readShort } from "../../engine/own";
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

/** What memory wrote down in the round `run`, as far as it stands now. */
function writtenIn(run: string, memories: readonly ShownMemory[], story: Story): NewFact[] {
  return memories.flatMap(({ versions }): NewFact[] => {
    const now = versions.findLast(({ undone }) => !undone);
    if (now?.run !== run || now.kind === "summary" || now.doubtful || now.withheld) return [];
    const { text, known_by } = now.wording;
    const because = now.messages.flatMap((id) => {
      const message = story.find(id);
      return message ? [{ message: id, revision: message.revision }] : [];
    });
    if (because.length !== now.messages.length) return [];
    return [{ text, known_by: known_by === "everyone" ? null : known_by.only, because }];
  });
}

/**
 * Looks whether what memory wrote down in the round `run` has overtaken some lore of this
 * story, and writes it below that lore, in this story alone. Where nobody can be sure, it
 * waits for the person's yes. `compare` asks a model. It is not called if nothing is
 * alike, and answers null if there is no model or it did not answer.
 */
export async function bringLoreUpToDate(
  story: Story,
  run: string,
  memories: readonly ShownMemory[],
  compare: (pairs: LorePair[]) => Promise<Compared | null>,
): Promise<void> {
  const facts = writtenIn(run, memories, story);
  const before = story.moment(story.saved?.newest ?? null);
  if (facts.length === 0 || !before) return;
  const pairs = askAboutLore(storyOf(before, 0), [...story.own], facts);
  const compared = pairs.length > 0 ? await compare(pairs) : null;
  // The person can have gone on, or changed the lore, while the model was asked.
  const now = story.moment(story.saved?.newest ?? null);
  if (!compared || !now) return;
  const versions = loreSince(storyOf(now, 0), [...story.own], pairs, compared.answers, {
    ids: pairs.flatMap(() => [crypto.randomUUID(), crypto.randomUUID()]),
    now: Date.now(),
    is_measured: compared.isMeasured,
  });
  // Each is a change of its own. One that does not fit stops no other.
  for (const version of versions) await story.writeOwn([version]).catch(() => {});
}

/** What a model could not shorten while the story is open, so that it is not paid twice. */
export type NotShorter = Set<string>;

/**
 * Has one long text of this story shortened, so that every reply after it is sent less.
 * `write` asks the model that also writes memories, and answers null if there is none or
 * it did not answer. Call it when nothing else waits: at most one request.
 */
export async function shortenOne(
  story: Story,
  failed: NotShorter,
  write: (asked: ShortQuestion) => Promise<string | null>,
): Promise<void> {
  const moment = story.moment(story.saved?.newest ?? null);
  const asked = moment && askForShort(storyOf(moment, 0), [...story.own]);
  if (!asked || failed.has(asked.text)) return;
  const written = await write(asked);
  const now = story.moment(story.saved?.newest ?? null);
  if (written === null || !now) return;
  const [id, change] = [crypto.randomUUID(), crypto.randomUUID()];
  const short = readShort(storyOf(now, 0), asked, written, id, change, Date.now());
  if (short) await story.writeOwn([short]).catch(() => failed.add(asked.text));
  else failed.add(asked.text);
}
