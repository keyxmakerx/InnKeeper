import type { UsageCount } from "../../ui/usage";
import type { Data } from "../data";
import { onUse, type Target, type Use } from "./index";

/** The parts of `Data` needed here. */
type Records = Pick<Data, "list" | "save" | "remove" | "subscribe" | "problem">;

/** Replies of one day, by what `keyOf` gives. */
type Day = Record<string, number>;

/**
 * What the `settings` record about use holds. Each browser writes only its own,
 * so two devices never change the same one. It names services and days, and no
 * story.
 */
interface Counted {
  about: "ai_use";
  /** A random name of this browser. */
  browser: string;
  /** By date, such as "2026-12-22", on the clock of the person. */
  days: Record<string, Day>;
}

const SHOWN = 7;
/** Records of browsers that have been silent for this long are deleted. */
const FORGOTTEN = 30;
const NAME = "innkeeper-ai-use";

/** A service of their own as a whole, and each model the admin offers. */
const keyOf = (target: Target, use: Use) => {
  const key = "own" in target ? ownKey(target.own.id) : offeredKey(target.global.id);
  return use === "aloud" ? aloudKey(key) : key;
};
export const ownKey = (id: string) => `own ${id}`;
export const offeredKey = (id: string) => `offered ${id}`;
/** What it read aloud, counted in parts. */
export const aloudKey = (key: string) => `${key} aloud`;

/** Answers that are not in a record yet, and those on their way into one. */
let fresh = $state.raw<Counted["days"]>({});
let saving = $state.raw<Counted["days"]>({});
/** Puts them into the record, while something counts. */
let saveNow: (() => void) | undefined;

const EVERY = 15 * 60_000;

/**
 * Counts every answer of an AI service in the person's own records, until the
 * function it gives is called. Our server stores how often a record was saved, so
 * saving after each answer would tell it how many there were. It happens at most
 * every quarter of an hour, when the tab is hidden and when a page shows the counts.
 */
export function keepCount(records: Records, every = EVERY): () => void {
  const browser = thisBrowser();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();
  let stopped = false;

  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    queue = queue.then(write).catch(() => {});
  };
  const stop = onUse((target, use) => {
    const day = { [dateOf(0)]: { [keyOf(target, use)]: 1 } };
    fresh = add([fresh, day]);
    timer ??= setTimeout(save, every);
  });
  const hidden = () => {
    if (document.visibilityState === "hidden") save();
  };
  globalThis.document?.addEventListener("visibilitychange", hidden);
  saveNow = save;

  async function write(): Promise<void> {
    if (stopped || Object.keys(fresh).length === 0) return;
    [saving, fresh] = [fresh, {}];
    try {
      await put(saving);
    } catch {
      // They go with the next ones.
      if (!stopped) fresh = add([saving, fresh]);
    } finally {
      if (!stopped) saving = {};
    }
  }

  async function put(counted: Counted["days"]): Promise<void> {
    const all = await read(records);
    const mine = all.find(({ content }) => content.browser === browser);
    const days = add([mine?.content.days ?? {}, counted]);
    const oldest = dateOf(SHOWN - 1);
    const kept = Object.entries(days).filter(([date]) => date >= oldest);
    const content: Counted = { about: "ai_use", browser, days: Object.fromEntries(kept) };
    await records.save({ ...(mine && { id: mine.id }), collection: "settings", content });
    const silent = dateOf(FORGOTTEN);
    for (const { id, content } of all) {
      if (id !== mine?.id && Object.keys(content.days).every((date) => date < silent)) {
        // Another try comes with the next save.
        await records.remove(id).catch(() => {});
      }
    }
  }

  return () => {
    stopped = true;
    stop();
    clearTimeout(timer);
    globalThis.document?.removeEventListener("visibilitychange", hidden);
    // A person who signs in after this one may be somebody else.
    if (saveNow === save) [saveNow, fresh, saving] = [undefined, {}, {}];
  };
}

/** What was counted on all devices, for the screen. Stays in step until `close`. */
export class Uses {
  private days: Counted["days"] = $state.raw({});
  private closed = $state(false);
  readonly close: () => void;

  constructor(records: Records) {
    const look = async () => {
      const all = await read(records);
      if (!this.closed) this.days = add(all.map(({ content }) => content.days));
    };
    const stop = records.subscribe((changes) => {
      if (records.problem === "closed") return this.close();
      // One that could not be read now is read with the next change.
      if (changes.some(({ collection }) => collection === "settings")) look().catch(() => {});
    });
    this.close = () => {
      this.closed = true;
      this.days = {};
      stop();
    };
    look().catch(() => {});
    saveNow?.();
  }

  /** The last seven days, the oldest first. */
  of(key: string): UsageCount[] {
    const known = this.closed ? [] : [this.days, saving, fresh];
    return Array.from({ length: SHOWN }, (_, at) => {
      const ago = SHOWN - 1 - at;
      return { name: nameOf(ago), count: sum(known, dateOf(ago), key) };
    });
  }
}

async function read(records: Records): Promise<{ id: string; content: Counted }[]> {
  const settings = await records.list<Partial<Counted> | null>("settings");
  return settings.flatMap((item) => {
    if (item.state !== "open" || item.content?.about !== "ai_use") return [];
    const { browser, days } = item.content;
    return [{ id: item.id, content: { about: "ai_use", browser: String(browser), days: tidy(days) } }];
  });
}

/**
 * Only days, services and numbers as they are written here. A record can come from
 * a file that somebody else made.
 */
function tidy(days: unknown): Counted["days"] {
  const parts = (value: unknown) => Object.entries<unknown>(Object(value) as Record<string, unknown>);
  const goodDays = parts(days).filter(([date]) => /^\d{4}-\d\d-\d\d$/.test(date));
  return Object.fromEntries(
    goodDays.map(([date, day]) => {
      const good = parts(day).filter(
        (entry): entry is [string, number] =>
          /^(own|offered) [\w-]+( aloud)?$/.test(entry[0]) &&
          Number.isInteger(entry[1]) &&
          (entry[1] as number) >= 0 &&
          (entry[1] as number) < 1e6,
      );
      return [date, Object.fromEntries(good)];
    }),
  );
}

const sum = (several: readonly Counted["days"][], date: string, key: string) =>
  several.reduce((total, days) => total + (days[date]?.[key] ?? 0), 0);

function add(several: readonly Counted["days"][]): Counted["days"] {
  const sum: Counted["days"] = {};
  for (const days of several) {
    for (const [date, day] of Object.entries(days)) {
      const total = (sum[date] ??= {});
      for (const [key, count] of Object.entries(day)) total[key] = (total[key] ?? 0) + count;
    }
  }
  return sum;
}

function daysAgo(ago: number): Date {
  const day = new Date();
  // Noon, because midnight does not exist on every day.
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() - ago);
  return day;
}

/** Sorts like the days themselves. */
function dateOf(ago: number): string {
  const day = daysAgo(ago);
  const two = (part: number) => String(part).padStart(2, "0");
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
}

const nameOf = (ago: number) =>
  ago === 0 ? "Today" : daysAgo(ago).toLocaleDateString("en-GB", { weekday: "long" });

/** Without storage, each visit counts as another browser. */
function thisBrowser(): string {
  const name = crypto.randomUUID();
  try {
    const known = localStorage.getItem(NAME);
    if (known) return known;
    localStorage.setItem(NAME, name);
  } catch {
    // Nothing to do.
  }
  return name;
}
