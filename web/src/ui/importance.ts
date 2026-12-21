export const importances = ["minor", "supporting", "standard", "important", "critical"] as const;
export type Importance = (typeof importances)[number];

export const importanceNames: Record<Importance, string> = {
  minor: "Minor",
  supporting: "Supporting",
  standard: "Standard",
  important: "Important",
  critical: "Critical",
};

/** What each step means for the story, in plain words. */
export const importanceHints: Record<Importance, string> = {
  minor: "Left out first when there is a lot to remember.",
  supporting: "Used when there is room for it.",
  standard: "Right for most things.",
  important: "Kept ahead of most things, and speaks up more often.",
  critical: "Left out last. Use it for a handful.",
};
