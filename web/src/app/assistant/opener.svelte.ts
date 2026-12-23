/**
 * Whether the assistant is open. A screen that covers the button, such as the
 * one for playing, opens it with `opener.open = true`.
 * With `away` a page puts the button away for a while, and must bring it back.
 * `entry` is the id of what is open on a page that shows several things: "this" in a
 * question often means it.
 */
export const opener = $state<{ open: boolean; away: boolean; entry: string | undefined }>({
  open: false,
  away: false,
  entry: undefined,
});
