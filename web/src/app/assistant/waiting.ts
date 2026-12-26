import { NAME } from "./name";

/** A wait for the AI, since the person last saw something new. */
export interface Waiting {
  /** By `Date.now()`. */
  since: number;
  /** It sends thoughts, so it is at work. */
  thinks: boolean;
}

/** A shorter wait needs no words. */
const LONG = 20;

/** What to say of a long wait. It changes once a minute, because it is read aloud to some. */
export function wordsFor({ since, thinks }: Waiting, now: number, service: string): string | undefined {
  const seconds = (now - since) / 1000;
  if (seconds < LONG) return undefined;
  const minutes = Math.floor(seconds / 60);
  const time = minutes > 1 ? `${minutes} minutes` : minutes ? "a minute" : `${LONG} seconds`;
  return thinks
    ? `The AI has been thinking for over ${time}. Some think for minutes before they write. You can stop it and pick another AI.`
    : `${NAME} has been waiting for ${service} for over ${time}. You can go on waiting, or stop it and ask again.`;
}
