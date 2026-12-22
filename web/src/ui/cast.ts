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
};
