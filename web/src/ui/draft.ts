/** One thing the assistant wrote, for the person to keep, change or leave. */
export type DraftField = {
  id: string;
  name: string;
  text: string;
  /** What stands there now, when the draft would replace it. */
  before?: string;
  /** Not decided yet while it is undefined. */
  state?: "kept" | "gone";
};
