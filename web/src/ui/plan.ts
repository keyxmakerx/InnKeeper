/** What can start an event. */
export type StartValue =
  | { type: "messages"; messages: number }
  | { type: "words"; words: string[] }
  | { type: "chance"; percent: number }
  | { type: "event"; event: string }
  /** At a time in the story. Without a day it is every day. `time` is a part of the day,
   * a time such as "21:30", or empty for any time of that day. */
  | { type: "time"; day?: number; time: string }
  /** So many messages after it was wished for, and nobody is told when. `since` is how long
   * the story was by then. */
  | { type: "sometime"; since: number; from: number; until: number }
  /** `watched`: a small extra AI request asks whether it has happened. */
  | { type: "reached"; point: string; watched: boolean };

/** One way an event can end. */
export type OutcomeValue = {
  id: string;
  point: string;
  watched: boolean;
  /** What is remembered afterwards. Empty means `point`. */
  fact: string;
  /** Only the narrator remembers it. */
  unnoticed: boolean;
};

export type PlanValue = {
  /** Any one of these starts it. */
  starts: StartValue[];
  /** Ends by itself after this many messages. */
  lasts?: number;
  outcomes: OutcomeValue[];
  /** Can happen again after this many messages. */
  again?: number;
};

export const dayParts = {
  early_morning: "Early morning",
  morning: "Morning",
  noon: "Noon",
  afternoon: "Afternoon",
  evening: "Evening",
  night: "Night",
} as const;

export const isDayPart = (time: string): time is keyof typeof dayParts => time in dayParts;

/** When it is in the story, as far as it can be told. */
export type Today = { day: number; part: keyof typeof dayParts | null } | "unknown" | "off";

/** As people write it where they are, such as "9:30 PM". */
const onClock = (time: string) =>
  new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(`2000-01-01T${time}`));

/** Such as "day 3, evening" or "every day at 9:30 PM". */
export function whenInStory({ day, time }: { day?: number; time: string }): string {
  const part = isDayPart(time) ? dayParts[time].toLowerCase() : undefined;
  if (day === undefined) return part ? `every ${part}` : `every day at ${onClock(time)}`;
  return `day ${day}${part ? `, ${part}` : time && ` at ${onClock(time)}`}`;
}

/** Over for good, so nothing starts it by itself any more. */
export const isOver = (start: StartValue, today: Today | undefined): boolean =>
  start.type === "time" && start.day !== undefined && typeof today === "object" && start.day < today.day;
