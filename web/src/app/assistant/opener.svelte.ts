/**
 * Whether the assistant is open. A screen that covers the button, such as the
 * one for playing, opens it with `opener.open = true`.
 * With `away` a page puts the button away for a while, and must bring it back.
 * `entry` is the id of what is open on a page that shows several things: "this" in a
 * question often means it.
 */
export const opener = $state<{ open: boolean; away: boolean; entry: string | undefined; ages: readonly string[] | undefined; words: string | undefined }>({
  open: false,
  away: false,
  entry: undefined,
  ages: undefined,
  words: undefined,
});

/**
 * Opens the assistant with something written into its box. Nothing is sent before the person
 * presses "Ask". `ages` are the ids of those in the open story or scene who need one. `words`
 * are what stands on a page: the person sees all of it in the box.
 */
export function askKeeper({ ages, words }: { ages?: readonly string[]; words?: string }): void {
  opener.ages = ages;
  opener.words = words || undefined;
  opener.open = true;
}
