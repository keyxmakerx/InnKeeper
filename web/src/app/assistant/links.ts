import { address, type Screen } from "../shell/address";
import type { IconName } from "../../ui/icons";
import type { Draft } from "./drafts.svelte";
import type { Thing } from "./things";

/** Where the person can see a thing that was found. */
export function placeOf(
  thing: Pick<Thing, "id" | "collection">,
  has: (screen: Screen["name"]) => boolean,
): string {
  if (thing.collection === "level" || thing.collection === "close") return address.levels;
  if (thing.collection === "chat") return address[has("play") ? "play" : "write"](thing.id);
  return address.change(thing.id);
}

/** Where a draft counts that is for a level, or for close scenes. */
export function placeForLevel({ id, start, fields }: Pick<Draft, "id" | "start" | "fields">): string | undefined {
  // A level's text stands on the page of its menu, but for that of SFW.
  const level = "closeTo" in start ? start.closeTo : "level" in start && "text" in start ? start.level : undefined;
  if (level === "nsfw" || level === "edge") return address[level];
  return level === undefined && fields.some(({ what }) => what === "close") ? address.close(id) : undefined;
}

/** Something to ask, with a sign beside it. */
export interface Idea {
  icon: IconName;
  text: string;
}

export const AGES: Idea = { icon: "people", text: "Fill in the missing ages" };

/** Says whose, for the person alone. What is sent names nobody. */
export function labelForAges(names: readonly string[]): string {
  const those = names.slice(0, 3).map((name) => name.trim() || "somebody without a name");
  const more = names.length - those.length;
  return `Fill in the missing ${names.length > 1 ? "ages" : "age"} of ${new Intl.ListFormat("en").format([...those, ...(more ? [`${more} more`] : [])])}`;
}

/** Things to ask, by the page that is open. */
export function ideasFor({ name }: Screen): readonly Idea[] {
  const make: Idea = { icon: "person", text: "Make a character with me" };
  switch (name) {
    case "play":
    case "write":
      return [
        { icon: "book", text: "What happened so far?" },
        make,
        { icon: "idea", text: "What is missing in this story?" },
        { icon: "flame", text: "Who could cause trouble here?" },
      ];
    case "map":
    case "sceneMap":
      return [
        { icon: "place", text: "What can I do with this map?" },
        { icon: "show", text: "Why are some places missing?" },
        { icon: "copy", text: "How do I use it in another story?" },
      ];
    case "together":
    case "joined":
    case "seat":
      return [
        { icon: "people", text: "How does playing together work?" },
        { icon: "show", text: "What do the others see?" },
        { icon: "info", text: "What happens when we split up?" },
      ];
    case "likes":
      return [
        { icon: "heart", text: "How do secret wishes work?" },
        { icon: "show", text: "Who is told my limits?" },
      ];
    case "bring":
      return [
        { icon: "info", text: "How do I bring in a chat from SillyTavern?" },
        { icon: "book", text: "What is remembered of an old chat?" },
      ];
    case "collection":
      return [
        make,
        { icon: "place", text: "Make a place with me" },
        { icon: "search", text: "Show me all my characters" },
        { icon: "info", text: "How do I bring in a card?" },
      ];
    case "library":
      return [
        { icon: "search", text: "Show me what is new here" },
        { icon: "copy", text: "How do I play something from here?" },
        { icon: "show", text: "Who sees my name if I publish?" },
        make,
      ];
    case "change":
      return [
        { icon: "idea", text: "What is missing here?" },
        { icon: "quill", text: "Fill this out for me" },
        { icon: "show", text: "Who reads which section?" },
        make,
      ];
    case "services":
      return [
        { icon: "computer", text: "How do I use an AI on my own computer?" },
        { icon: "quill", text: "Which AI does what?" },
        { icon: "info", text: "How do I spend less?" },
        { icon: "show", text: "Who can read what I write?" },
      ];
    case "security":
    case "settings":
      return [
        { icon: "show", text: "Who can read what I write?" },
        { icon: "key", text: "What happens if I forget my password?" },
      ];
    default:
      return [
        make,
        { icon: "quill", text: "Make a scene with me" },
        { icon: "search", text: "Show me all my stories" },
        { icon: "info", text: "How do I begin?" },
      ];
  }
}
