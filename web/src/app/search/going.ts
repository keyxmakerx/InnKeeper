import { address } from "../shell/address";

/** Where someone goes from the list of what was found. It is not in the address,
 * because the browser would keep there which message it was. */
let next: { story: string; message: string } | undefined;

export function goToMessage(story: string, message: string): void {
  next = { story, message };
  location.hash = address.play(story);
}

/** The message that a story was opened for. It is told once. */
export function openedFor(story: string): string | undefined {
  const to = next;
  next = undefined;
  return to?.story === story ? to.message : undefined;
}
