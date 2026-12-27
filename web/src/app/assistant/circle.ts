import type { InStory } from "./instory";
import type { Thing, Things } from "./things";

/** What others belong to. */
export type Place = Extract<Thing, { collection: "chat" | "scene" }>;
export const isPlace = (thing: Thing | undefined): thing is Place => thing?.collection === "chat" || thing?.collection === "scene";

/** Something in a circle, as it is there. */
interface Member {
  thing: Thing;
  /** An AI wrote some of it in this story. */
  byAi: boolean;
}

/**
 * A story or a scene with all that belongs to it: its people, whom the person plays too,
 * its lorebooks and theirs. It is worked out each time, so whoever joins later is in it. It
 * never goes on by a link or by a name in a text, or a text could make it larger.
 */
export interface Circle {
  place: Place;
  members: ReadonlyMap<string, Member>;
}

/** Without a word about what is hidden, by what holds in this story. Undefined if something
 * in it does not open. */
export async function circleOf(things: Things, place: Place): Promise<Circle | undefined> {
  const story = place.collection === "chat" ? await things.inStory(place.content) : undefined;
  if (place.collection === "chat" && !story) return undefined;
  const here = (thing: Thing): Member | undefined => {
    if (things.isSpoiler(thing)) return undefined;
    if (!story || thing.collection === "lorebook") return { thing, byAi: false };
    const piece = story.piece(thing.id);
    if (!piece || piece.spoiler) return undefined;
    return { thing: { ...thing, name: piece.name, content: piece } as Thing, byAi: isByAi(story, thing.id) };
  };
  const members = new Map<string, Member>();
  const add = (id: string) => {
    const thing = things.get(id);
    const member = thing && here(thing);
    if (member) members.set(id, member);
    return member?.thing;
  };
  const { content } = place;
  const people = [...content.cast.map(({ piece }) => piece), ...("personas" in content ? [content.playing, ...content.personas.map(({ id }) => id)] : [])];
  const seen = people.flatMap((id) => add(id) ?? []);
  const theirs = seen.flatMap(({ content }) => ("voice" in content && content.voice && "books" in content.voice ? content.voice.books : []));
  for (const id of new Set([...content.books, ...theirs])) {
    const owners = things.ownersOf(id);
    // One that only somebody hidden brings along would tell of them.
    if (!theirs.includes(id) && owners.length && owners.every((one) => !here(things.get(one.id) ?? one))) continue;
    if (add(id)) for (const one of things.of("lore")) if (one.book === id) add(one.id);
  }
  return { place, members };
}

const isByAi = (story: InStory, id: string): boolean => story.ownOf(id)?.byAi ?? false;

/** What the person is told of a circle before they let an AI service into it. */
export interface Told {
  place: Place;
  names: readonly string[];
  people: number;
  books: number;
  hasMap: boolean;
  hasChat: boolean;
  /** The service may not read these without this yes. A lorebook stands for its entries. */
  fresh: readonly string[];
}

export async function toldOf(things: Things, { place, members }: Circle, mayRead: (thing: Thing) => boolean): Promise<Told> {
  const all = [...members.values()].map(({ thing }) => thing);
  const [people, books] = [all.filter(isPerson), all.filter(({ collection }) => collection === "lorebook")];
  const fresh = all.filter((one) => !mayRead(one));
  const isStory = place.collection === "chat";
  return {
    place,
    names: [...people, ...books].map(nameOf),
    people: people.length,
    books: books.length,
    hasMap: isStory && (await things.records.list("map", place.id)).length > 0,
    hasChat: isStory && place.content.newest !== null,
    fresh: fresh.filter((one) => one.collection !== "lore" || !fresh.some(({ id }) => id === one.book)).map(nameOf),
  };
}

export const isPerson = ({ collection }: Thing): boolean => collection === "character" || collection === "persona";
const nameOf = ({ name }: Thing): string => name || "Without a name";
