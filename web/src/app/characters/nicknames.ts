/** The same as in `crates/inn-protocol/src/story/limits.rs`. */
const MOST = 8;
const LONGEST = 60;

/** What was typed, cut to what one person can have. */
export const asNicknames = (typed: readonly string[]): string[] =>
  typed.slice(0, MOST).map((name) => [...name].slice(0, LONGEST).join("").trim());
