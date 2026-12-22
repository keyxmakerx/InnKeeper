/** Who may be sent a section. "Nobody" keeps it a note for the user. */
export const readers = ["everyone", "character", "narrator", "nobody"] as const;
export type Reader = (typeof readers)[number];

export const readerNames: Record<Reader, string> = {
  everyone: "Everyone in the scene",
  character: "Only this character and the narrator",
  narrator: "Only the narrator",
  nobody: "No AI, just my note",
};

export type SectionValue = {
  id: string;
  title: string;
  text: string;
  reader: Reader;
  /** The assistant may not change it. */
  locked: boolean;
};

/**
 * Why there is no new text, in a sentence for the person. An empty message
 * means that they said no themselves, so nothing is shown.
 */
export class NotAdjusted extends Error {}

/** Asks the assistant for a new text. Rejects when it could not, with `NotAdjusted` if the reason helps. */
export type Adjust = (section: SectionValue, wish: string, signal: AbortSignal) => Promise<string>;
