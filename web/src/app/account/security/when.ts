const DAY = 24 * 60 * 60 * 1000;

/** A moment in words, no finer than it helps. `seconds` count from 1970. */
export function when(seconds: number, now = Date.now()): string {
  const time = seconds * 1000;
  const minutes = Math.floor((now - time) / 60_000);
  // The server writes use down every five minutes.
  if (minutes < 6) return "just now";
  if (minutes < 60) return `${minutes} minutes ago`;
  const days = startOf(now) - startOf(time);
  if (days < DAY / 2) {
    return `today at ${new Date(time).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}`;
  }
  if (days < 1.5 * DAY) return "yesterday";
  return day(seconds, now);
}

/** The year only if it is another one. */
export function day(seconds: number, now = Date.now()): string {
  const date = new Date(seconds * 1000);
  const year = date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en", { day: "numeric", month: "long", year });
}

const startOf = (time: number) => new Date(time).setHours(0, 0, 0, 0);
