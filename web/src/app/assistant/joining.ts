import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Draft } from "./drafts.svelte";
import type { Thing } from "./things";
import type { Things } from "./things";
import { closeWithout } from "../close/close.svelte";

/** An open story or scene that somebody new joins once they are kept. */
export interface Joins {
  id: string;
  name: string;
  what: "story" | "scene";
}

/** What Keeper knew that this story's AI services may not read. */
export interface Apart {
  /** Others play there, so nobody joins by themselves. */
  isShared: boolean;
  /** Names of what it knew, for the person. */
  knew: readonly string[];
}

/** Names for the person, never for an AI. */
export interface ReadBy {
  story: string;
  knew: readonly string[];
}

/**
 * Whether somebody drafted after reading `told` stays out of a story for now. Each reply
 * there sends them to its services, and they may hold something of what was read.
 */
export function apartFrom(things: Things, story: string, told: Iterable<string>): Apart | undefined {
  const thing = things.get(story);
  if (thing?.collection !== "chat") return { isShared: false, knew: [] };
  if (things.isShared(thing)) return { isShared: true, knew: [] };
  const mayAllRead = (one: Thing) => things.readersOf(thing.content).every((service) => things.mayGoTo(one, service));
  const strange = [...told].filter((id) => id !== story).map((id) => things.get(id)).filter((one) => !one || !mayAllRead(one));
  return strange.length ? { isShared: false, knew: strange.flatMap((one) => (one?.name ? [one.name] : [])) } : undefined;
}

/**
 * The same for new lore. `story` is about the open story that it was drafted for, and `book`
 * about any other story that uses the lorebook it would go into.
 */
export function loreApart(things: Things, { home, book, told }: Pick<Draft, "home" | "book" | "told">): { story?: Apart; book?: Apart } {
  const story = home && apartFrom(things, home.id, told);
  const others = book ? things.storiesWith(book).filter(({ id }) => id !== home?.id) : [];
  const other = others.flatMap(({ id }) => apartFrom(things, id, told) ?? [])[0];
  return { ...(story ? { story } : {}), ...(other ? { book: other } : {}) };
}

/** A story whose AI reads this draft as soon as it is kept, without having been allowed all
 * that Keeper knew when it wrote it. With others it is the same as for a change by hand. */
export function toldOn(things: Things, { id, only, exists, told }: Pick<Draft, "id" | "only" | "exists" | "told">): ReadBy | undefined {
  if (!exists) return undefined;
  for (const story of only ? [only] : things.storiesWith(id)) {
    const apart = apartFrom(things, story.id, told);
    if (apart && !apart.isShared) return { story: story.name, knew: apart.knew };
  }
  return undefined;
}

/** In a story that goes on already they are near, so that nobody stands there all at once. */
export function withPerson(story: SavedRoleplay, piece: string, onStage: boolean): SavedRoleplay {
  if (story.cast.some((one) => one.piece === piece)) return story;
  const place = onStage || story.newest === null ? "stage" : "nearby";
  return { ...story, cast: [...story.cast, { piece, place } as SavedRoleplay["cast"][number]] };
}

/** As the pages of a story and of a scene take somebody out. */
export function withoutPerson<T extends SavedRoleplay | Scene>(content: T, id: string): T {
  const cast = (content.cast as { piece: string; group?: string | null }[]).filter(({ piece }) => piece !== id);
  return {
    ...content,
    cast,
    openings: content.openings.map((one) => ({
      ...one,
      speaker: one.speaker === id ? null : one.speaker,
      stage: one.stage.filter((piece) => piece !== id),
    })),
    ...("adjusted" in content ? { adjusted: content.adjusted.filter(({ piece }) => piece !== id), ...closeWithout(content, id) } : {}),
    ...("groups" in content ? { groups: content.groups.filter((group) => cast.some((one) => one.group === group.id)) } : {}),
  };
}

const COMES_IN = /\b(?:on stage|right (?:here|now)|(?:walk|step|come|burst|barge|storm|stumble|enter|arrive)s? (?:in|into|up|over|here|now)\b)/i;
/** Whether the person wants somebody new to be there at once. */
export const comesIn = (words: string): boolean => COMES_IN.test(words);
