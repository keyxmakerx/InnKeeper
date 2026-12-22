/** What a service says about one of its limits. */
export type UsageShare = {
  /** After "left", such as "this week". */
  label: string;
  /** From 0 to 1. */
  used: number;
  /** How much of that time is over, from 0 to 1. */
  passed?: number;
  /** When it starts again, such as "on Monday at 02:00". */
  resets?: string;
};
/** What InnKeeper counted in one day or week. */
export type UsageCount = { short: string; name: string; count: number; span?: "days" | "weeks" };

/** Whole percents that are left. Something that is nearly gone is never shown as nothing, and nothing never as something. */
export function left(used: number): number {
  if (used >= 1) return 0;
  return Math.min(100, Math.max(1, Math.round((1 - used) * 100)));
}

/** Whether it lasts if things go on like this. Says so only once enough time has passed to know. */
export function paceOf({ used, passed }: UsageShare): { words: string; low: boolean } {
  if (used >= 1) return { words: "Used up", low: true };
  if (used >= 0.9) return { words: "Almost used up", low: true };
  if (passed === undefined || passed < 0.1 || used < 0.05) return { words: `${100 - left(used)}% used`, low: false };
  return used > passed * 1.1 ? { words: "At this pace it runs out early", low: false } : { words: "At this pace it lasts", low: false };
}
