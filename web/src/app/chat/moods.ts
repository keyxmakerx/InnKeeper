import { moodList } from "../../engine";
import type { Suggestion } from "../../ui/suggest";

let known: readonly Suggestion[] | undefined;

/** Not suggested for somebody under 18, the same as `COURTING` in the engine. */
const COURTING = ["smitten", "flirty"];

/** The moods that a page of the Ledger suggests. Any other words can be used too. */
export const moodSuggestions = (age: number | null = null): readonly Suggestion[] =>
  all().filter(({ name }) => age === null || age >= 18 || !COURTING.includes(name));

const all = () =>
  (known ??= moodList().map(({ name, also, shows }) => ({ name, also, text: `${shows[0]!.toUpperCase()}${shows.slice(1)}.` })));
