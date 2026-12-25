import { moodList } from "../../engine";
import type { Suggestion } from "../../ui/suggest";

let known: readonly Suggestion[] | undefined;

/** The moods that a page of the Ledger suggests. Any other words can be used too. */
export const moodSuggestions = (): readonly Suggestion[] =>
  (known ??= moodList().map(({ name, also, shows }) => ({ name, also, text: `${shows[0]!.toUpperCase()}${shows.slice(1)}.` })));
