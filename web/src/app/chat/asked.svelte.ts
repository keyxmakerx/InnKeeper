/** The oldest are forgotten first. */
const MOST = 200;

/** Short words on this device about questions that a story asks only once. */
function askedOnce(name: string, wordFor: (story: string) => string) {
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
    has: (story: string): boolean => stories.includes(wordFor(story)),
    add(story: string): void {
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
export const askedNarrator = askedOnce("innkeeper-narrator-asked", (story) => story);

/** Which stories have said that an age is missing. That would tell which are for adults, so
 * neither the name nor the ids say it: each is a short number made from the id. */
export const askedOther = askedOnce("innkeeper-asked", (story) => {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(story)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16);
});
