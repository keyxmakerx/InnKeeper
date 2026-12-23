/**
 * Texts for someone who looks through the library. A name that is only filled in
 * once a story begins is said in words. Whoever publishes or checks an item sees
 * what really stands there.
 */
import type { PublicStory } from "../../protocol/PublicStory";
import { readable } from "../characters/filled-in";
import { type Part, partsOf, piecesOf } from "./lines";

/** Every part of an item, to be read. */
export function readableParts(story: PublicStory): Part[] {
  const speakers = new Map(
    piecesOf(story).map(({ number, name, voice }) => [`piece ${number}`, voice ? voice.called || name : ""]),
  );
  return partsOf(story).map((part) => {
    const said = (text: string) => readable(text, speakers.get(part.key));
    const lines = part.lines.map((line) => ({
      ...line,
      label: said(line.label),
      text: said(line.text),
      ...(line.title && { title: said(line.title) }),
    }));
    return { ...part, lines };
  });
}
