import type { DailyUse } from "../../protocol/DailyUse";
import type { LimitEvery } from "../../protocol/LimitEvery";
import type { Moment } from "../../protocol/Moment";
import type { OwnUse } from "../../protocol/OwnUse";
import type { ServiceUsage } from "../../protocol/ServiceUsage";
import type { UsageLimit } from "../../protocol/UsageLimit";
import type { UsageCount, UsageShare } from "../../ui/usage";

/** What the line of a service shows. Both the app and the admin's page use it. */
export interface Meter {
  shares: UsageShare[];
  balance?: { left: string; line?: string; low?: boolean };
  /** What fits neither, in one sentence. */
  note?: string;
}

/** What was counted, for a service that only makes pictures or any other. */
export function unitOf(counts: readonly UsageCount[], pictures: boolean): string {
  const one = counts.reduce((sum, { count }) => sum + count, 0) === 1;
  if (pictures) return one ? "picture" : "pictures";
  return one ? "reply" : "replies";
}

/** Speech is counted in parts, each a sentence or two. */
export const partsOf = (counts: readonly UsageCount[]) =>
  counts.reduce((sum, { count }) => sum + count, 0) === 1 ? "part" : "parts";

export const PARTS = "A part is a sentence or two. A reply has many.";

const DAY = 24 * 60 * 60 * 1000;

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Below this much money, the line warns. */
const LITTLE = 2;

/** Puts what a service said into words, and adds nothing to it. */
export function meterOf(usage: ServiceUsage, now = Date.now()): Meter {
  const { limits, dollars_left, dollars_spent, active } = usage;
  const shares = limits.map((limit) => shareOf(limit, now));
  const spent = dollars_spent ? `${dollars.format(dollars_spent.week)} used this week` : undefined;
  if (dollars_left !== null) {
    const left = dollars.format(dollars_left);
    // Beside a plan, the line has room for one of the two.
    const line = shares.length > 0 ? `${left} left besides the plan` : spent;
    const low = dollars_left < LITTLE;
    return { shares, balance: { left, low, ...(line && { line }) } };
  }
  const note = active ? spent && `${spent}.` : "It says that the plan is used up or not running.";
  return { shares, ...(note && { note }) };
}

const PERIOD: Record<LimitEvery, string> = {
  day: "today",
  week: "this week",
  month: "this month",
};
const OF = { all: "", reading: "for text ", pictures: "for pictures " };

function shareOf({ of, every, used, starts_again }: UsageLimit, now: number): UsageShare {
  const again = starts_again === null ? undefined : timeOf(starts_again, now);
  const known = again !== undefined && again > now ? again : undefined;
  // A month has no fixed length, so nothing is said about its pace.
  const length = { day: DAY, week: 7 * DAY, month: undefined }[every];
  const passed = known && length && 1 - (known - now) / length;
  return {
    label: `${OF[of]}${PERIOD[every]}`,
    ...(used !== null && { used }),
    ...(passed !== undefined && passed >= 0 && { passed }),
    ...(known && { resets: whenIs(known, now) }),
  };
}

function timeOf(moment: Moment, now: number): number | undefined {
  const time = typeof moment === "number" ? moment : Date.parse(moment);
  // It comes from outside. No date is that far away, and not every number is one.
  return Math.abs(time - now) < 366 * DAY ? time : undefined;
}

/** "at 02:00", "tomorrow at 02:00", "on Monday at 02:00" or "on 3 January", by the reader's clock. */
export function whenIs(time: number, now = Date.now()): string {
  const at = new Date(time);
  const clock = `at ${clockAt(at)}`;
  const days = daysBetween(new Date(now), at);
  if (days <= 0) return clock;
  if (days === 1) return `tomorrow ${clock}`;
  if (days < 7) return `on ${at.toLocaleDateString("en-GB", { weekday: "long" })} ${clock}`;
  return `on ${dayAndMonth(at)}`;
}

export const clockAt = (at: Date) =>
  at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export const dayAndMonth = (at: Date, timeZone?: string) =>
  at.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(timeZone && { timeZone }) });

/** Whole calendar days, also where a day of the clock change has 23 hours. */
function daysBetween(from: Date, to: Date): number {
  const midnight = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  return Math.round((midnight(to) - midnight(from)) / DAY);
}

/** What is left of the daily limits here, which start again at midnight UTC. */
export function limitsHere({ tokens, pictures }: OwnUse, now = Date.now()): UsageShare[] {
  const resets = whenIs((Math.floor(now / DAY) + 1) * DAY, now);
  const share = (label: string, use: DailyUse | null) =>
    // With a limit of nothing, nothing is left.
    use ? [{ label, used: use.daily > 0 ? use.used / use.daily : 1, resets }] : [];
  return [...share("for text today", tokens), ...share("for pictures today", pictures)];
}

/** The last finished weeks, as the server counts them: from Monday, UTC. */
export function namedWeeks(counts: readonly number[], now = Date.now()) {
  // 1 January 1970 was a Thursday.
  const monday = Math.floor((now / DAY + 3) / 7) * 7 - 3;
  return counts.map((count, at) => {
    const begins = new Date((monday - 7 * (counts.length - at)) * DAY);
    return { name: `Week of ${dayAndMonth(begins, "UTC")}`, count };
  });
}
