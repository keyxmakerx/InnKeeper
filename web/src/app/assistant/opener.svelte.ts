/**
 * Whether the assistant is open. A screen that covers the button, such as the
 * one for playing, opens it with `opener.open = true`.
 * With `away` a page puts the button away for a while, and must bring it back.
 */
export const opener = $state({ open: false, away: false });
