import { sameTired, tiredPhrase } from "../../engine";
import type { Data } from "../data";

/** Words that nobody in a story may open with any more, in one encrypted record. It belongs
 * to the user: it is in no story, no share and nothing that an AI is sent. */
interface Saved {
  about: "not_again";
  form: 1;
  phrases: string[];
}

type Records = Pick<Data, "list" | "save" | "remove" | "idFor">;

export const MOST_TIRED = 30;
/** In letters, for the box that they are typed in. */
export const LONGEST_TIRED = 80;

export type WhyNot = "too_short" | "too_long" | "refusal" | "known" | "full";

const isOurs = (content: unknown): content is Partial<Saved> =>
  (content as Partial<Saved> | null)?.about === "not_again";
const isNewer = (content: unknown) => isOurs(content) && content.form !== 1;

/** Every device makes the same record. One from the copy of another account has an id of its
 * own, and counts only until something is changed here. */
async function found(data: Records): Promise<{ phrases: string[]; newer: boolean; others: string[] }> {
  const [own, all] = await Promise.all([data.idFor("not_again"), data.list("settings")]);
  const mine = all.find(({ id }) => id === own);
  const others = all.filter((one) => one.id !== own && one.state === "open" && isOurs(one.content));
  const from = mine ? [mine] : others;
  const contents = from.map((one) => (one.state === "open" ? one.content : null));
  return { phrases: tidy(contents), newer: contents.some(isNewer), others: others.map(({ id }) => id) };
}

/** A record can come from a file that somebody else made, or from a newer InnKeeper.
 * An entry that breaks the rules is left out, and the others count. */
function tidy(contents: readonly unknown[]): string[] {
  const kept: string[] = [];
  for (const content of contents) {
    if (!isOurs(content) || isNewer(content) || !Array.isArray(content.phrases)) continue;
    for (const one of content.phrases as unknown[]) {
      if (kept.length >= MOST_TIRED) return kept;
      const phrase = typeof one === "string" && one.length <= 4 * LONGEST_TIRED && tiredPhrase(one);
      if (phrase && "ok" in phrase && !has(kept, phrase.ok)) kept.push(phrase.ok);
    }
  }
  return kept;
}
const has = (phrases: readonly string[], words: string) => phrases.some((one) => sameTired(one, words));

/** The list, in step with other devices until `close`. */
export class Tired {
  phrases: readonly string[] = $state.raw([]);
  ready = $state(false);
  /** The last change is only on this page. */
  unsaved = $state(false);
  private changes = 0;
  /** One after the other, or an earlier list could replace a later one. */
  private queue: Promise<void> = Promise.resolve();
  readonly close: () => void;
  /** The first look is over, also if it failed. */
  readonly loaded: Promise<void>;

  constructor(private readonly data: Records & Pick<Data, "subscribe" | "problem">) {
    const stop = data.subscribe((changes) => {
      if (data.problem === "closed") return this.close();
      if (changes.some(({ collection }) => collection === "settings")) void this.look();
    });
    this.close = () => {
      stop();
      this.changes += 1;
      this.phrases = [];
      this.ready = false;
    };
    this.loaded = this.look();
  }

  has(words: string): boolean {
    return has(this.phrases, words);
  }

  /** Puts words on the list. Says why if they can't stand there. */
  add(words: string, at = this.phrases.length): WhyNot | undefined {
    const phrase = tiredPhrase(words);
    if ("error" in phrase) return phrase.error;
    if (this.has(phrase.ok)) return "known";
    if (this.phrases.length >= MOST_TIRED) return "full";
    this.change((now) => (has(now, phrase.ok) ? now : now.toSpliced(at, 0, phrase.ok)));
    return undefined;
  }
  remove(words: string): void {
    this.change((now) => now.filter((one) => !sameTired(one, words)));
  }

  /** Made again on what is stored by then, so that nothing from another device is lost. */
  private change(how: (now: readonly string[]) => readonly string[]): void {
    if (!this.ready) return;
    this.changes += 1;
    this.phrases = how(this.phrases);
    this.queue = this.queue
      .then(async () => {
        const { data } = this;
        const now = await found(data);
        if (now.newer) throw new Error("a newer InnKeeper wrote these");
        const content: Saved = { about: "not_again", form: 1, phrases: how(now.phrases).slice(0, MOST_TIRED) };
        await data.save({ id: await data.idFor("not_again"), collection: "settings", content });
        // Or words that were taken out would count again after the next change of the lock.
        for (const id of now.others) await data.remove(id);
        this.unsaved = false;
      })
      .catch(() => {
        this.unsaved = true;
      });
  }

  private async look(): Promise<void> {
    const before = this.changes;
    await this.queue;
    const now = await found(this.data).catch(() => undefined);
    // Something changed here since. Saving that leads to the next look.
    if (!now || before !== this.changes || this.data.problem === "closed") return;
    this.phrases = now.phrases;
    this.ready = true;
  }
}

/** As they are stored: “for you” from “For you?”. */
export const plainly = (words: string): string => {
  const phrase = tiredPhrase(words);
  return "ok" in phrase ? phrase.ok : words;
};

/** A question stays one. A comma or a full stop at the end says nothing on its own. */
export const asSaid = (words: string): string => words.replace(/[\s,.…]+$/u, "");

/** What to say to words that can't stand on the list. */
export const WHY_NOT: Readonly<Record<WhyNot, string>> = {
  too_short: "At least two words. A single one is too often said for a good reason.",
  too_long: "Eight words at most.",
  refusal: "Not with words that can refuse something, like “no”, “stop” or “leave”: what follows could then mean the opposite.",
  known: "It is on the list already.",
  full: "Thirty at most. Take one out first.",
};
