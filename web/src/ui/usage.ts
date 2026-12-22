/** What a service says about one of its limits. */
export type UsageShare = {
  /** After "left", such as "this week". */
  label: string;
  /** 1 is all of it, and more is possible. Leave out if the service doesn't say: that is not the same as unused. */
  used?: number;
  /** How much of that time is over, from 0 to 1. */
  passed?: number;
  /** When it starts again, such as "on Monday at 02:00". */
  resets?: string;
};
/** What InnKeeper counted in one day or week. */
export type UsageCount = { name: string; count: number };

/** Whole percents that are left. Something that is nearly gone is never shown as nothing, and nothing never as something. */
export function left(used: number): number {
  if (used >= 1) return 0;
  return Math.min(100, Math.max(1, Math.round((1 - used) * 100)));
}

export const isLow = ({ used = 0 }: UsageShare) => used >= 0.9;

/** The limit that ends first. One that is not known counts only if no other is. */
export const tightest = (shares: readonly UsageShare[]): UsageShare | undefined =>
  shares.reduce<UsageShare | undefined>((best, one) => (!best || (one.used ?? -1) > (best.used ?? -1) ? one : best), undefined);

/** Whether it lasts if things go on like this. Nothing while too little time has passed to know. */
export function paceOf({ used, passed }: UsageShare): string | undefined {
  if (used === undefined) return "The service doesn’t say how much is used";
  if (used > 1.005) return `${Math.round(used * 100)}% used, more than the plan has`;
  if (used >= 1) return "Used up";
  if (used >= 0.9) return "Almost used up";
  if (passed === undefined || passed < 0.1 || used < 0.05) return undefined;
  return used > passed * 1.1 ? "Runs out early at this pace" : "Lasts at this pace";
}
