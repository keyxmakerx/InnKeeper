import type { UsageCount } from "../../ui/usage";
import type { Data } from "../data";
import { onUse, type Target } from "./index";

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
const keyOf = (target: Target) =>
  "own" in target ? ownKey(target.own.id) : offeredKey(target.global.id);
export const ownKey = (id: string) => `own ${id}`;
export const offeredKey = (id: string) => `offered ${id}`;

/**
 * Counts every answer of an AI service in the person's own records, until the
 * function it gives is called. Our server sees only that a record changed.
 */
export function keepCount(records: Records, wait = 2000): () => void {
  const browser = thisBrowser();
  let fresh: Counted["days"] = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();
  const stop = onUse((target) => {
    const day = (fresh[dateOf(0)] ??= {});
    const key = keyOf(target);
    day[key] = (day[key] ?? 0) + 1;
    // One record for several answers that come together.
    timer ??= setTimeout(() => {
      timer = undefined;
      queue = queue.then(write).catch(() => {});
    }, wait);
  });

  async function write(): Promise<void> {
    const counted = fresh;
    fresh = {};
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
        await records.remove(id);
      }
    }
  }

  return () => {
    stop();
    clearTimeout(timer);
  };
}

/** What was counted on all devices, for the screen. Stays in step until `close`. */
export class Uses {
  private days: Counted["days"] = $state.raw({});
  readonly close: () => void;

  constructor(records: Records) {
    let closed = false;
    const look = async () => {
      const all = await read(records);
      if (!closed) this.days = add(all.map(({ content }) => content.days));
    };
    const stop = records.subscribe((changes) => {
      if (records.problem === "closed") return this.close();
      // One that could not be read now is read with the next change.
      if (changes.some(({ collection }) => collection === "settings")) look().catch(() => {});
    });
    this.close = () => {
      closed = true;
      this.days = {};
      stop();
    };
    look().catch(() => {});
  }

  /** The last seven days, the oldest first. */
  of(key: string): UsageCount[] {
    return Array.from({ length: SHOWN }, (_, at) => {
      const ago = SHOWN - 1 - at;
      return { name: nameOf(ago), count: this.days[dateOf(ago)]?.[key] ?? 0 };
    });
  }
}

async function read(records: Records): Promise<{ id: string; content: Counted }[]> {
  const settings = await records.list<Partial<Counted>>("settings");
  return settings.flatMap((item) =>
    item.state === "open" && item.content.about === "ai_use"
      ? [{ id: item.id, content: { about: "ai_use", browser: "", days: {}, ...item.content } }]
      : [],
  );
}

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
