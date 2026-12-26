const NAME = "innkeeper-ledger-tried";
/** The stories for which this was kept longest ago are forgotten first. */
const MOST = 50;

/** What one model made no sense of in a story. */
type Tried = { story: string; by: string; messages: string[] };

const isTried = (one: unknown): one is Tried => {
  const { story, by, messages } = (one ?? {}) as Partial<Tried>;
  return typeof story === "string" && typeof by === "string" && Array.isArray(messages) && messages.every((id) => typeof id === "string");
};

function read(): Tried[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(NAME) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isTried) : [];
  } catch {
    return []; // Storage is blocked, or something else wrote there.
  }
}

/** Which messages the Ledger's AI could not read, so that opening the story does not pay
 * for them again. Holds only random ids, on this device. */
export const triedBefore = {
  by(story: string, by: string): string[] {
    return read().find((one) => one.story === story && one.by === by)?.messages ?? [];
  },
  keep(story: string, by: string, messages: string[]): void {
    const others = read().filter((one) => one.story !== story);
    const all = messages.length > 0 ? [...others, { story, by, messages }] : others;
    try {
      localStorage.setItem(NAME, JSON.stringify(all.slice(-MOST)));
    } catch {
      // Then it lasts until the page is closed.
    }
  },
};
