import type { SavedMessage } from "../../protocol/SavedMessage";

/** These messages as they stand now. If the same are due again right after their answer
 * was taken, reading them counts for nothing, and asking again would never end. */
export function printOfRound(told: readonly SavedMessage[], from: number, to: number): string {
  const round = told.slice(from, to);
  return round.map(({ id, revision, hidden }) => `${id} ${revision} ${hidden}`).join();
}
