import { NAME } from "./name";

/** A wait for the AI, since the person last saw something new. */
export interface Waiting {
  /** By `Date.now()`. */
  since: number;
  /** It sends thoughts, so it is at work. */
  thinks: boolean;
  /** How many cards of this answer are finished. They count once it has ended, because the AI
   * can still refuse all of it. */
  cards: number;
  /** All of them can be read already. */
  isRead?: boolean;
  /** It writes changes for the map. Those lines are for the app, so words stand in their place. */
  draws?: boolean;
}

/** A shorter wait needs no words. */
const LONG = 20;

/** What to say of a long wait. It changes once a minute, because it is read aloud to some. */
export function wordsFor({ since, thinks, cards, isRead, draws }: Waiting, now: number, service: string): string | undefined {
  if (isRead) return `${NAME} is still writing. You can read this already, and keep it when the answer ends.`;
  if (draws) return `${NAME} is drawing on the map. You see it when the answer ends.`;
  const seconds = (now - since) / 1000;
  if (seconds < LONG) return undefined;
  const minutes = Math.floor(seconds / 60);
  const time = minutes > 1 ? `${minutes} minutes` : minutes ? "a minute" : `${LONG} seconds`;
  if (cards) {
    return `${NAME} has finished ${cards === 1 ? "one card" : `${cards} cards`} and is still writing. You see them when the answer ends, also if you stop it.`;
  }
  return thinks
    ? `The AI has been thinking for over ${time}. Some think for minutes before they write. You can stop it and pick another AI.`
    : `${NAME} has been waiting for ${service} for over ${time}. You can go on waiting, or stop it and ask again.`;
}
