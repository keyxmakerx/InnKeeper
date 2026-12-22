const DAY = 24 * 60 * 60 * 1000;

const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** When a story was last played, in words for a list. */
export function whenPlayed(at: number, now: number): string {
  if (at === 0) return "Not played yet";
  // Rounded, because a day with a clock change has 23 or 25 hours.
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  if (days <= 0) return "Played today";
  if (days === 1) return "Played yesterday";
  if (days < 7) return `Played ${days} days ago`;
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(at);
  return `Played ${date}`;
}
