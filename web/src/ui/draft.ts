/** One thing the assistant wrote, for the person to keep, change or leave. */
export type DraftField = {
  id: string;
  name: string;
  text: string;
  /** What stands there now, when the draft would replace it. */
  before?: string;
  /** Who may read this section once it is kept, such as "Everyone in the scene". It decides which AI is told of it. */
  reader?: string;
  /** Who will know of it, by name, for something that a story remembers. */
  known?: string;
  /** Something to know about this part alone. */
  hint?: string;
  /** It is kept or thrown away as it is, so its text cannot be changed. */
  fixed?: boolean;
  /** Something on the card is about it, so it never folds. */
  look?: boolean;
  /** Only its own button keeps it. */
  alone?: boolean;
  /** Not decided yet while it is undefined. */
  state?: "kept" | "gone";
};
