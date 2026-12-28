import type { LevelNotes } from "../../engine/types/LevelNotes";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Data } from "../data";

/** What the user wants in all their stories of a level, in one encrypted record. */
interface Saved extends LevelNotes {
  about: "levels";
  form: 1;
}

type Records = Pick<Data, "get" | "list" | "save" | "remove" | "idFor">;

export const EMPTY: Readonly<LevelNotes> = { sfw: "", nsfw: "", edge: "" };
/** For each level, in letters. It is sent with every reply. */
export const LONGEST_LEVEL = 2_000;

const isOurs = (content: unknown): content is Partial<Saved> =>
  (content as Partial<Saved> | null)?.about === "levels";

/**
 * Every device makes the same record. One from the copy of another account, or from before
 * the lock was changed, has an id of its own, and counts only until something is written here.
 */
const idOf = (data: Records) => data.idFor("levels");

async function found(data: Records): Promise<unknown> {
  const own = await data.get(await idOf(data));
  // One that does not open is never made up for with something older.
  if (own) return own.state === "open" ? own.content : null;
  // Of several, nobody can tell which one the user wrote last.
  const brought = await others(data);
  return brought.length === 1 ? brought[0]!.content : undefined;
}

async function others(data: Records) {
  const own = await idOf(data);
  return (await data.list("settings")).flatMap((one) =>
    one.id !== own && one.state === "open" && isOurs(one.content) ? [one] : [],
  );
}

/** What the user wrote for each level. Empty where they wrote nothing, or where it does
 * not open. Fails only if nothing can be read at all. */
export async function readLevels(data: Records): Promise<LevelNotes> {
  return tidy(await found(data));
}

/** Writes the text of one level and leaves the others as they are. */
export async function saveLevel(data: Records, level: LibraryLevel, text: string): Promise<void> {
  const now = await found(data);
  if (isNewer(now)) throw new Error("a newer InnKeeper wrote these");
  const content: Saved = { about: "levels", form: 1, ...tidy(now), [level]: text.slice(0, LONGEST_LEVEL) };
  await data.save({ id: await idOf(data), collection: "settings", content });
  // Or a text that was taken out would count again after the next change of the lock.
  for (const { id } of await others(data)) await data.remove(id);
}

/** A record can come from a file that somebody else made, or from a newer InnKeeper. */
function tidy(content: unknown): LevelNotes {
  if (!isOurs(content) || isNewer(content)) return { ...EMPTY };
  const { sfw, nsfw, edge } = content;
  const text = (value: unknown) => (typeof value === "string" ? value.slice(0, LONGEST_LEVEL) : "");
  return { sfw: text(sfw), nsfw: text(nsfw), edge: text(edge) };
}
const isNewer = (content: unknown) => isOurs(content) && content.form !== 1;

/** After the last letter, before it is saved. */
const REST_MS = 600;

/** The three texts, in step with other devices until `close`. */
export class OwnLevels {
  notes: Readonly<LevelNotes> = $state.raw(EMPTY);
  ready = $state(false);
  unsaved = $state(false);
  /** What was typed and is not saved yet. */
  private typed: Partial<LevelNotes> = $state.raw({});
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** One after the other, or an earlier text could replace a later one. */
  private queue: Promise<void> = Promise.resolve();
  /** The newest look at what is stored. An older one that ends later does not count. */
  private looks = 0;
  readonly close: () => void;
  /** Over once the newest look is, also if it failed. */
  private looking: Promise<void>;

  constructor(private readonly data: Records & Pick<Data, "subscribe" | "problem">) {
    const stop = data.subscribe((changes) => {
      if (data.problem === "closed") return this.forget(stop);
      if (changes.some(({ collection }) => collection === "settings")) this.looking = this.look();
    });
    this.close = () => {
      void this.flush();
      this.forget(stop);
    };
    this.looking = this.look();
  }

  /** What is stored has been read, or can't be. */
  get loaded(): Promise<void> {
    return this.looking;
  }

  /** Something would be lost if the browser closed now. */
  get isWaiting(): boolean {
    return Object.keys(this.typed).length > 0;
  }

  /** While somebody types. It is saved by itself. */
  write(level: LibraryLevel, text: string): void {
    if (!this.ready) return;
    this.typed = { ...this.typed, [level]: text };
    this.notes = { ...this.notes, [level]: text };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), REST_MS);
  }

  /** Saves what was typed now. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.queue = this.queue.then(async () => {
      const typed = Object.entries(this.typed) as [LibraryLevel, string][];
      try {
        for (const [level, text] of typed) {
          await saveLevel(this.data, level, text);
          const { [level]: now, ...others } = this.typed;
          // They can have typed on meanwhile.
          if (now === text) this.typed = others;
        }
        if (typed.length) this.unsaved = false;
      } catch {
        this.unsaved = true;
      }
    });
    return this.queue;
  }

  private forget(stop: () => void): void {
    stop();
    clearTimeout(this.timer);
    this.looks += 1;
    this.looking = Promise.resolve();
    this.notes = EMPTY;
    this.ready = false;
  }

  private async look(): Promise<void> {
    const mine = ++this.looks;
    const notes = await readLevels(this.data).catch(() => undefined);
    if (mine !== this.looks) return this.looking;
    if (!notes) return;
    this.notes = { ...notes, ...this.typed };
    this.ready = true;
  }
}
