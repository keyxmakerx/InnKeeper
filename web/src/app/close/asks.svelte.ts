import { SvelteMap } from "svelte/reactivity";
import { closeAsks } from "../../engine";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { inTurnFor } from "../chat/one-by-one";
import { storyOf, type Moment } from "../chat/scene";
import type { Data } from "../data";
import { closeOf, readClose, withAnswer, withClose } from "./close.svelte";

/** A theme of "Ask me first" that would fit, and since when. */
export interface Asked {
  theme: string;
  at: number;
}

/** For each story, and only in memory: the messages say again which one it is. */
const asked = new SvelteMap<string, Asked>();

export const asks = {
  of: (story: string): Asked | undefined => asked.get(story),
  /** One theme at a time waits for an answer, once they have been close in the story. None
   * while a scene is close, or after a no. */
  look(story: string, moment: Moment | undefined): void {
    // The engine reads the whole story for it, so only where a theme is open.
    const theme = moment && isOpen(moment) ? closeAsks(storyOf(moment, 0)) : null;
    if (theme === null) asked.delete(story);
    else asks.about(story, theme);
  },
  about(story: string, theme: string): void {
    if (asked.get(story)?.theme !== theme) asked.set(story, { theme, at: Date.now() });
  },
  done: (story: string): boolean => asked.delete(story),
};

function isOpen({ close, roleplay }: Moment): boolean {
  const answered = new Set(closeOf(roleplay).themes.map(({ id }) => id));
  const themes = close ? [...close.nsfw.themes, ...close.edge.themes] : [];
  return themes.some(({ id, how }) => how === "ask_first" && !answered.has(id));
}

/** Keeps the answer with the story, for which alone it counts. */
export async function answerTheme(
  data: Pick<Data, "get" | "list" | "save" | "remove" | "idFor">,
  story: string,
  theme: string,
  yes: boolean,
): Promise<void> {
  const menus = await readClose(data);
  await inTurnFor(data, story, async () => {
    const held = await data.get(story);
    if (held?.state !== "open") throw new Error("the story does not open");
    const saved = held.content as SavedRoleplay;
    const content = withClose(saved, withAnswer(closeOf(saved), menus, theme, yes));
    await data.save({ id: story, collection: "chat", content });
  });
  asks.done(story);
}
