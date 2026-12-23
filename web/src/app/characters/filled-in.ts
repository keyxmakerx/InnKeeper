const FILLED_IN = /\{\{\s*(user|char)\s*\}\}|<(user|char|bot)>/gi;

/**
 * For someone who only reads: a name that is filled in once a story begins, in words.
 * `speaker` is whose text it is, if that is known.
 */
export const readable = (text: string, speaker = "") =>
  text.replace(FILLED_IN, (_, braces?: string, angled?: string) =>
    (braces ?? angled)!.toLowerCase() === "user" ? "[your name]" : speaker || "[whoever speaks]",
  );
