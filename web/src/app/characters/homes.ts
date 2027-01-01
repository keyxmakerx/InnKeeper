import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import type { Data, Item } from "../data";
import { isPlayedWithOthers } from "./level";
import { whenMade } from "./made";
import { whatStoriesUse } from "./using";

/** A story or a scene, with what stands in it. */
export interface Home {
  id: string;
  /** Empty if it has none, or if nobody here can say. */
  name: string;
  what: "story" | "scene";
  /** The scene that a story began from, if it began from one. */
  scene: string | null;
  /** The characters and lorebooks that it uses, by their ids. */
  uses: ReadonlySet<string>;
  /** Not all of it opens here, so it may use more than `uses` says. */
  closed: boolean;
  /** Others play in it too. */
  shared: boolean;
  /** Names of who is in a scene, to tell it from another with the same name. */
  people?: readonly string[];
  /** When a scene was made. Older ones do not say. */
  made?: number;
}

const listed = new Intl.ListFormat("en", { type: "conjunction" });
/** As many names as fit in one line. */
const NAMES = 4;

/** Who is in a scene and since when there is one, as “with Vera and Tom, made today at
 * 14:05”. Empty for a story, or where nobody can say. */
export function withWhom({ what, people, made }: Pick<Home, "what" | "people" | "made">): string {
  if (what !== "scene" || !people) return "";
  return [inIt(people), whenMade(made)].filter(Boolean).join(", ");
}

function inIt(people: readonly string[]): string {
  if (!people.length) return "with nobody in it";
  const more = people.length - NAMES;
  return `with ${listed.format(more > 1 ? [...people.slice(0, NAMES), `${more} more`] : people)}`;
}

const plainName = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

/** The other stories or scenes that have the same name as this one. */
export function namesakes(home: Home, homes: readonly Home[]): Home[] {
  return homes.filter((one) => one.id !== home.id && one.what === home.what && plainName(one.name) === plainName(home.name));
}

/** How a sentence calls it. Who is in it is only said where the name alone could mean another. */
export function calledHome(home: Home, homes: readonly Home[]): string {
  const whom = namesakes(home, homes).length ? withWhom(home) : "";
  return `the ${home.what} “${home.name || "No name"}”${whom && ` (${whom})`}`;
}

/** Every story and every scene. What was made for one is looked up here, and never stored. */
export async function homesOf(data: Pick<Data, "list">): Promise<Home[]> {
  const [stories, scenes, characters] = await Promise.all([
    whatStoriesUse(data),
    data.list<Scene>("scene"),
    data.list<Piece>("character"),
  ]);
  const people = new Map(characters.map((one) => [one.id, one]));
  return [
    ...scenes.map((one) => sceneHome(one, people)),
    ...stories.map(({ id, name, story, uses, unsure, unsureOfBooks }): Home => ({
      id, name, what: "story", scene: story?.scene ?? null, uses, closed: unsure || unsureOfBooks,
      shared: !!story && isPlayedWithOthers(story),
    })),
  ];
}

function sceneHome(item: Item<Scene>, people: ReadonlyMap<string, Item<Piece>>): Home {
  const { id } = item;
  if (item.state !== "open") {
    return { id, name: item.last?.name ?? "", what: "scene", scene: null, uses: new Set(), closed: true, shared: false };
  }
  const { name, cast, books, made } = item.content;
  const uses = new Set([...cast.map(({ piece }) => piece), ...books]);
  let closed = false;
  for (const { piece } of cast) {
    const person = people.get(piece);
    if (person && person.state !== "open") closed = true;
    else for (const book of person?.content.voice?.books ?? []) uses.add(book);
  }
  const names = cast.map(({ piece }) => {
    const person = people.get(piece);
    if (!person) return "somebody who is not here";
    // The person finds out about them by playing.
    if (person.state === "open" && person.content.spoiler) return "somebody hidden";
    return (person.state === "open" ? person.content.name : person.last?.name) || "somebody with no name";
  });
  return { id, name, what: "scene", scene: null, uses, closed, shared: false, people: names, ...(made && { made }) };
}

/** What a list shows together: a scene with the stories that began from it, or one story. */
export interface Group<T> {
  /** Undefined for what nothing uses any more. */
  home?: Home;
  /** How many stories began from the scene. */
  stories: number;
  items: T[];
}

/**
 * Sorts things under the stories and scenes that use them. What several use stands
 * under each. What nothing uses any more comes last.
 */
export function grouped<T>(items: readonly T[], homes: readonly Home[], idOf: (item: T) => string): Group<T>[] {
  const scenes = new Map(homes.flatMap((one) => (one.what === "scene" ? [[one.id, one]] : [])));
  const groups = new Map<string, { home: Home; stories: number; uses: Set<string> }>();
  for (const home of homes) {
    const top = (home.scene && scenes.get(home.scene)) || home;
    const group = groups.get(top.id) ?? { home: top, stories: 0, uses: new Set<string>() };
    if (home !== top) group.stories++;
    for (const id of home.uses) group.uses.add(id);
    groups.set(top.id, group);
  }
  const found = [...groups.values()]
    .map(({ home, stories, uses }): Group<T> => ({ home, stories, items: items.filter((one) => uses.has(idOf(one))) }))
    .filter((group) => group.items.length > 0)
    .sort((a, b) => a.home!.name.localeCompare(b.home!.name, undefined, { numeric: true }));
  const placed = new Set(found.flatMap((group) => group.items));
  const left = items.filter((one) => !placed.has(one));
  return left.length ? [...found, { stories: 0, items: left }] : found;
}

/** The ids of what a home is made of, once for each: a scene counts before its own stories. */
export function standsIn(id: string, homes: readonly Home[]): Home[] {
  const its = homes.filter(({ uses }) => uses.has(id));
  return its.filter(({ scene }) => !scene || !its.some((one) => one.id === scene));
}

/**
 * What to say of something made for a story that was found in none. Only once all of them
 * were looked through, and all of them open, is it sure that it is in none. `homes` is
 * undefined until then.
 */
export function inNone(homes: readonly Home[] | undefined): string {
  if (!homes) return "Made for a story";
  return homes.some(({ closed }) => closed) ? "Perhaps in a story that does not open here" : "In no story any more";
}

/** Where something made for a story stands, for one line in a list. */
export function whereItStands(id: string, homes: readonly Home[] | undefined): string {
  const [first, ...more] = standsIn(id, homes ?? []);
  if (!first) return inNone(homes);
  return `In “${first.name || "No name"}”${more.length ? ` and ${more.length} more` : ""}`;
}

/**
 * Puts characters and lorebooks among the person's templates, or takes them out of there.
 * A character brings its lorebooks along to the templates, because it could not be used
 * without them. The other way they stay, because somebody else may have them too.
 */
export async function standFor(
  data: Pick<Data, "get" | "save">,
  ids: readonly string[],
  for_story: boolean,
): Promise<void> {
  const left = [...ids];
  const seen = new Set<string>();
  for (let id = left.shift(); id !== undefined; id = left.shift()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const item = await data.get<Piece | Book>(id);
    if (item?.state !== "open") continue;
    const { collection, parent, content } = item;
    if (collection !== "character" && collection !== "lorebook") continue;
    if (!for_story && "voice" in content) left.push(...(content.voice?.books ?? []));
    if ((content.for_story ?? false) === for_story) continue;
    await data.save({ id, collection, parent, content: { ...content, for_story } });
  }
}
