import { whereWishesStand } from "../../../engine";
import type { Piece } from "../../../protocol/Piece";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import { inTurnFor } from "../../chat/story.svelte";
import { Tree } from "../../chat/tree";
import type { Data } from "../../data";

/** A wish in one story, once something of it has come up there. */
export interface InStory {
  story: string;
  /** The story's name. */
  name: string;
  wish: string;
  /** The last hint has come up, so nothing more of it does there. */
  done: boolean;
}

/** Where the wishes of a persona stand, in the stories where the user plays them now. */
export async function wishesInStories(data: Data, persona: Piece): Promise<InStory[]> {
  if (!persona.wishes.length) return [];
  const found: InStory[] = [];
  for (const item of await data.list<SavedRoleplay>("chat")) {
    if (item.state !== "open") continue;
    const roleplay = item.content;
    // With other players there are no hints.
    if (roleplay.playing !== persona.id || roleplay.personas.some(({ kind }) => kind === "player")) {
      continue;
    }
    if (roleplay.wishes?.on === false) continue;
    const messages = await data.list<SavedMessage>("message", item.id);
    const { messages: branch } = new Tree(
      messages.flatMap((one) => (one.state === "open" ? [one.content] : [])),
    ).branch(roleplay.newest);
    if (!branch.some(({ hints }) => hints?.length)) continue;
    for (const [wish, state] of whereWishesStand(persona, roleplay, branch)) {
      if (state !== "on_its_way" && state !== "done") continue;
      found.push({ story: item.id, name: roleplay.name, wish, done: state === "done" });
    }
  }
  return found;
}

/** "Not this": nothing more of the wish comes up in that story. False if it is gone. */
export function notThis(data: Data, { story, wish }: InStory): Promise<boolean> {
  // The story can be open, and still be saving something.
  return inTurnFor(data, story, async () => {
    const item = await data.get<SavedRoleplay>(story);
    if (item?.state !== "open") return false;
    const { on = true, dropped = [] } = item.content.wishes ?? {};
    if (!dropped.includes(wish)) {
      const content = { ...item.content, wishes: { on, dropped: [...dropped, wish] } };
      await data.save({ id: story, collection: "chat", parent: null, content });
    }
    return true;
  });
}
