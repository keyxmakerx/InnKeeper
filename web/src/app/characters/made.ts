const clock = (at: Date) => at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const midnight = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();

/** "made today at 14:05", "made yesterday at 14:05" or "made on 3 January 2027 at
 * 14:05", by the reader's clock. Empty for what is older than the date. */
export function whenMade(made: number | null | undefined, now = Date.now()): string {
  if (!made) return "";
  const at = new Date(made);
  // A day of the clock change has 23 or 25 hours.
  const days = Math.round((midnight(new Date(now)) - midnight(at)) / 86_400_000);
  if (days === 0) return `made today at ${clock(at)}`;
  if (days === 1) return `made yesterday at ${clock(at)}`;
  return `made on ${at.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} at ${clock(at)}`;
}

/** The same where a line begins with it. */
export const withCapital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
