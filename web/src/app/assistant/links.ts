import { address, type Screen } from "../shell/address";
import type { Thing } from "./things";

/** Where the person can see a thing that was found. */
export function placeOf(thing: Thing, has: (screen: Screen["name"]) => boolean): string {
  if (thing.collection === "chat") return address[has("play") ? "play" : "write"](thing.id);
  if (thing.collection === "scene") return has("begin") ? address.begin(thing.id) : address.collection;
  // The collection does not show whom the person plays.
  if (thing.collection === "persona") return address.start;
  return address.thing(thing.id);
}

/** Things to ask, by the page that is open. */
export function ideasFor({ name }: Screen): readonly string[] {
  switch (name) {
    case "play":
    case "write":
      return ["What happened so far?", "What is missing in this story?", "Who could cause trouble here?"];
    case "collection":
      return ["Show me all my characters", "Who would make good rivals?", "How do I bring in a card?"];
    case "services":
      return ["How do I use an AI on my own computer?", "Who can read what I write?"];
    case "settings":
      return ["Who can read what I write?", "What happens if I forget my password?"];
    default:
      return ["Show me all my stories", "How do I begin?", "What can you do?"];
  }
}
