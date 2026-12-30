import { RoleplayMemory } from "../../engine/memory";
import { messagesHere } from "../../engine/own";
import type { MemoryMessage } from "../../engine/types/MemoryMessage";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Held } from "../chat/sources";
import type { Data, Item } from "../data";

/** Hands stored records to the engine, and gives those that cannot be read. The
 * engine is told which, because one can say that somebody does not know a memory. */
export function takeIn(core: RoleplayMemory, items: readonly Item[]): Item[] {
  const isRead = (item: Item) => item.state === "open" && !core.put([JSON.stringify(item.content)]).length;
  const unreadable = items.filter((item) => !isRead(item));
  for (const item of unreadable) {
    const type = item.state === "open" ? (item.content as { type?: unknown } | null)?.type : "run";
    core.setUnreadable(item.id, type !== "run");
  }
  return unreadable;
}

/** What a story remembers while it is not open. */
export async function memoriesOf(data: Pick<Data, "list">, story: SavedRoleplay): Promise<Held> {
  const items = await data.list("memory", story.id);
  // A page asks with each letter that is typed.
  let last: { branch: readonly SavedMessage[]; same: string; shown: readonly ShownMemory[] } | undefined;
  return (branch, same) => {
    const key = JSON.stringify(same);
    if (last?.branch === branch && last.same === key) return last.shown;
    const core = new RoleplayMemory();
    try {
      takeIn(core, items);
      core.setChat(0, messagesHere([...branch], [...same]).map(forMemory), story.personas.map(({ id }) => id));
      last = { branch, same: key, shown: core.shown() };
      return last.shown;
    } finally {
      core.close();
    }
  };
}

/** What memory needs of a stored message. */
export function forMemory(message: SavedMessage): MemoryMessage {
  const { id, revision, from, text, hidden, present, stamp, mark } = message;
  const isPersona = typeof from === "object" && "persona" in from;
  let speaker: string | null = null;
  if (typeof from === "object") speaker = "persona" in from ? from.persona : from.character;
  return {
    id,
    revision,
    speaker,
    text,
    by_ai: !isPersona,
    out_of_character: message.out_of_character !== null || from === "outside",
    hidden,
    // Where nobody noted who was there, the engine finds out who was in the story then.
    present: typeof present === "object" ? present.known : [],
    everybody: typeof present !== "object",
    stamp: stamp?.stamp ?? null,
    mark,
  };
}
