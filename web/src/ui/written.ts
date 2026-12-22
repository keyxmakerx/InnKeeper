import type { IconName } from "./icons";

/** One thing that the Ledger or the Scribe wrote down or changed by itself. */
export type Written = {
  /** Of the whole change: what was saved together is undone together. */
  id: string;
  about: "ledger" | "lore" | "memory";
  icon: IconName;
  /** What was done to what, such as "Lore: The mill bridge". */
  title: string;
  text: string;
  /** What it said until now, if its words were changed. */
  before?: string;
  /** What stays as it was, such as "Added below your text, only in this story". */
  line?: string;
  undone?: boolean;
  /** Why it has no Undo any more, such as "You have changed it since". */
  settled?: string;
};

/** The same with the moment it was written, in milliseconds. */
export type WrittenThen = Written & { at: number };

export type WrittenDay = { day: string; items: WrittenThen[] };

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** Newest first, a list for each day of this device's clock. */
export function byDay(items: readonly WrittenThen[], now: number, language?: string): WrittenDay[] {
  const thisYear = new Date(now).getFullYear();
  const yesterday = new Date(now).setDate(new Date(now).getDate() - 1);
  const named = (at: number) => {
    if (midnight(at) === midnight(now)) return "Today";
    if (midnight(at) === midnight(yesterday)) return "Yesterday";
    const year = new Date(at).getFullYear() === thisYear ? {} : ({ year: "numeric" } as const);
    return new Intl.DateTimeFormat(language, { day: "numeric", month: "long", ...year }).format(at);
  };
  const days: (WrittenDay & { from: number })[] = [];
  for (const item of items.toSorted((a, b) => b.at - a.at)) {
    const from = midnight(item.at);
    const last = days.at(-1);
    if (last?.from === from) last.items.push(item);
    else days.push({ from, day: named(item.at), items: [item] });
  }
  return days.map(({ day, items }) => ({ day, items }));
}
