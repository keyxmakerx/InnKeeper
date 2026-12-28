import type { Piece } from "../../protocol/Piece";
import { inBrackets } from "../assistant/words";

interface OnThePage {
  name: string;
  about: string;
  /** Empty where it is only a picture. */
  place: string;
  first: string;
  cast: readonly Piece[];
  persona: Piece | undefined;
}

/**
 * What stands on the page for a new story, as words for the assistant's box. Of people only
 * their names, and not of those who are marked as hidden: `leftOut` says who, for the person.
 * How open the story is stays out, because no AI has a part in that.
 */
export function forKeeper({ name, about, place, first, cast, persona }: OnThePage): { words: string; leftOut: string[] } {
  const [title, what, says] = [name.trim(), about.trim(), first.trim()];
  const named = cast.filter((one) => one.name.trim());
  const told = named.filter(({ spoiler }) => !spoiler).map((one) => inBrackets(one.name));
  const lines = [
    title && `Title: ${title}`,
    what !== title && what && `What it is about: ${what}`,
    place && `Where it begins: ${place}`,
    told.length > 0 && `Who is there: ${new Intl.ListFormat("en").format(told)}`,
    says && `The first line: ${says}`,
  ].filter((line) => typeof line === "string" && line !== "");
  const leftOut = [...named, ...(persona ? [persona] : [])].filter(({ spoiler }) => spoiler).map((one) => one.name);
  if (lines.length === 0) return { words: "", leftOut };
  if (persona?.name.trim() && !persona.spoiler) lines.push(`Whom I play: ${inBrackets(persona.name)}`);
  return { words: ["Write a scene for this story.", ...lines].join("\n"), leftOut };
}
