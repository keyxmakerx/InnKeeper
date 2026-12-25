const NAME = "innkeeper-narrator-asked";
/** The oldest are forgotten first. */
const MOST = 200;

function read(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(NAME) ?? "[]");
    return Array.isArray(kept) ? kept.filter((one) => typeof one === "string") : [];
  } catch {
    return []; // Storage is blocked, or something else wrote there.
  }
}

let stories = $state.raw(read());

/** In which stories this person wants the narrator to go on playing everyone. Holds only
 * the random ids of stories, on this device. */
export const askedNarrator = {
  has: (story: string): boolean => stories.includes(story),
  add(story: string): void {
    stories = [...stories.filter((one) => one !== story), story].slice(-MOST);
    try {
      localStorage.setItem(NAME, JSON.stringify(stories));
    } catch {
      // Then it lasts until the page is closed.
    }
  },
};
