import type { Accent } from "./theme";

/** Someone who can speak: a character on stage, or the narrator. */
export type Speaker = {
  id: string;
  name: string;
  /** Narrators have no doorway of their own colour, but a quill. */
  narrator?: boolean;
  accent?: Accent;
  src?: string;
  model?: string;
  /** Another person who plays them, in a story of several people. They have no model. */
  player?: string;
};

/** Answers what is said out of character. Nobody in the story, so it has no portrait and nobody's name. */
export const outside = (model?: string): Speaker => ({ id: "outside", name: "AI, out of character", model });

/** What a tap on somebody's face does, in words. Whom another person plays is only shown. */
export const asks = ({ name, player }: Speaker): string => (player ? `${name}, played by ${player}` : `${name} answers next`);
