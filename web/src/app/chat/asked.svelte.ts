import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** The oldest are forgotten first. */
const MOST = 200;

/** Short words on this device about questions that a story asks only once. */
function askedOnce<Story>(name: string, wordFor: (story: Story) => string) {
  const read = (): string[] => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(name) ?? "[]");
      return Array.isArray(kept) ? kept.filter((one) => typeof one === "string") : [];
    } catch {
      return []; // Storage is blocked, or something else wrote there.
    }
  };
  let stories = $state.raw(read());
  return {
    has: (story: Story): boolean => stories.includes(wordFor(story)),
    add(story: Story): void {
      const word = wordFor(story);
      stories = [...stories.filter((one) => one !== word), word].slice(-MOST);
      try {
        localStorage.setItem(name, JSON.stringify(stories));
      } catch {
        // Then it lasts until the page is closed.
      }
    },
  };
}

/** In which stories this person wants the narrator to go on playing everyone. Holds only
 * the random ids of stories. */
export const askedNarrator = askedOnce("innkeeper-narrator-asked", (story: string) => story);

/** Which stories have said that an age is missing. That would tell which are for adults, so
 * neither the name nor the ids say it: each is a short number. The ids stand in the browser's
 * history too, so it is also made from the seed, which is only in the story itself. */
export const askedOther = askedOnce("innkeeper-asked", ({ id, seed }: Pick<SavedRoleplay, "id" | "seed">) => {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(`${id} ${seed}`)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16);
});
