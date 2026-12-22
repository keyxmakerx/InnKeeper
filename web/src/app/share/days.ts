/** The server counts days in UTC, so the day is the same for everyone. */
export const dayText = (seconds: number): string =>
  new Date(seconds * 1000).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** Whether a day like that is over. */
export const isOver = (seconds: number, now = Date.now()): boolean => now >= (seconds + 86_400) * 1000;
