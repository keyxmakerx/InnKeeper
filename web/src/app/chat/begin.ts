import { fillPlaceholders, tidyReply } from "../../engine";
import { openMessage, openRoleplay, saveMessage, saveRoleplay } from "../../engine/saved";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Narrator } from "../../protocol/Narrator";
import type { Opening } from "../../protocol/Opening";
import type { Piece } from "../../protocol/Piece";
import type { Present } from "../../protocol/Present";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { SceneOpening } from "../../protocol/SceneOpening";
import type { Section } from "../../protocol/Section";
import type { Stamp } from "../../protocol/Stamp";
import { isSecret } from "../assistant/words";
import type { Data, Draft } from "../data";
import { newSeed } from "./scene";
import { withStarts } from "./starts";

/** How many are on stage when nothing says who. */
const USUAL_STAGE = 4;
/** `STORY_LIMITS.openings` in inn-protocol. */
const MOST_OPENINGS = 200;

/** How a story starts that no scene says anything about. Whoever is spoken to answers
 * themselves, and the narrator tells the rest. */
export const besideCast = (): Narrator => ({
  style: { beside_cast: { speaks: "when_needed" } },
  instructions: "",
});

const nobodySet = () => ({ model: null, length: null, settings: {} });

/** A new story with the scene director that the user has for all of them. */
export const directedBy = (story: SavedRoleplay, model: ModelRef | null): SavedRoleplay => ({
  ...story,
  director: { ...story.director, model },
});

/**
 * A new roleplay from a scene. Takes over a copy of what the scene says, so that
 * the scene can change or go later. Nobody is allowed to read it yet, also not the
 * scene director, which is copied in so that the story says whether one reads along.
 */
export function beginFrom(
  scene: Scene,
  persona: Piece,
  opening: SceneOpening | undefined,
  cast: ReadonlyMap<string, Piece>,
  director: ModelRef | null = null,
  seed = newSeed(),
): { roleplay: SavedRoleplay; first: SavedMessage | undefined } {
  const members = scene.cast.map(({ piece }) => piece);
  const named = opening?.stage.filter((id) => members.includes(id)) ?? [];
  const stage = new Set(named.length > 0 ? named : members.slice(0, USUAL_STAGE));
  // What is left out here gets the usual value.
  const settled: Partial<SavedRoleplay> = {
    id: crypto.randomUUID(),
    name: scene.name,
    summary: scene.summary,
    scene: scene.id,
    sections: scene.sections,
    openings: scene.openings,
    cast: scene.cast.map(({ piece, group }) => ({
      piece,
      place: stage.has(piece) ? "stage" : "nearby",
      muted: false,
      group,
      voice: nobodySet(),
    })),
    groups: scene.groups.map((group) => ({ ...group, voice: nobodySet() })),
    books: scene.books,
    adjusted: scene.cast.flatMap(({ piece, importance }) =>
      importance ? [{ piece, importance, usage: null }] : [],
    ),
    personas: [{ id: persona.id, kind: "persona" }],
    playing: persona.id,
    narrator: scene.narrator,
    turns: scene.turns,
    seed,
    map: { on: true, seed: newSeed(), everyone: false, homes: [] },
    level: scene.level,
    note: scene.note ?? null,
    drafted_from_private: scene.drafted_from_private,
    drafted_from_outside: scene.drafted_from_outside,
  };
  const joining = members.flatMap((id) => cast.get(id) ?? []);
  const opened = openRoleplay(JSON.stringify(settled));
  const roleplay = withStarts(directedBy(opened, director), [persona, ...joining]);
  if (!opening?.text.trim()) return { roleplay, first: undefined };

  const present = { known: [persona.id, ...stage] };
  const first = openingMessage(roleplay, opening, persona, joining, present);
  return { roleplay: { ...roleplay, newest: first.id }, first };
}

/** For `openingText`, while nobody has been picked to play. */
export const YOUR_NAME = "[your name]";

/**
 * What an opening says once the names are in it, and who says it. Whoever picks one
 * reads the same words that the story then begins with.
 */
export function openingText(
  { seed }: { seed: number },
  opening: SceneOpening,
  persona: Piece | undefined,
  cast: readonly Piece[],
): { speaker: Piece | undefined; name: string; text: string } {
  // Whoever has left the cast says nothing, and the narrator does instead.
  const speaker = cast.find(({ id }) => id === opening.speaker);
  const name = speaker ? speaker.voice?.called || speaker.name : "";
  const played = persona?.name || YOUR_NAME;
  const others = cast.filter((one) => one !== speaker).map((one) => one.name);
  const text = fillPlaceholders(opening.text, name, played, seed);
  return { speaker, name, text: speaker ? tidyReply(text, name, [played, ...others]) : text };
}

/** The sections of a scene, with these of the narrator's read by everyone. */
export const toldTo = (sections: readonly Section[], ids: readonly string[]): Section[] =>
  sections.map((one) =>
    one.reader === "narrator" && ids.includes(one.id) && !isSecret(one.title) ? { ...one, reader: "everyone" } : one,
  );

/** The first message of a roleplay, as one of its openings has it. */
export function openingMessage(
  roleplay: SavedRoleplay,
  opening: SceneOpening,
  persona: Piece,
  cast: readonly Piece[],
  present: Present,
): SavedMessage {
  const { speaker, name, text } = openingText(roleplay, opening, persona, cast);
  const said: Partial<SavedMessage> = {
    id: crypto.randomUUID(),
    after: null,
    written: Date.now(),
    from: speaker ? { character: speaker.id } : "narrator",
    name,
    text,
    hidden: false,
    present,
    stamp: opening.stamp && { stamp: opening.stamp, by_hand: false },
    out_of_character: null,
    opening: opening.id,
  };
  return openMessage(JSON.stringify(said));
}

/** What the page for a new story says of it, beside who is there. */
export interface Said {
  /** What it is about, for the narrator and everybody in it. */
  about: string;
  /** Where it starts. Empty where nobody said. */
  place: string;
  /** What the narrator says first. */
  first: string;
  level: LibraryLevel | null;
}

/** The title of the section with what a story is about. */
export const ABOUT = "What it is about";

/** The story as the page has it. Whatever is empty there is told to nobody. */
export function asSaid(
  roleplay: SavedRoleplay,
  { about, place, first, level }: Said,
  persona: Piece,
  cast: readonly Piece[],
): { roleplay: SavedRoleplay; first: SavedMessage | undefined } {
  const text = about.trim();
  const section = { id: crypto.randomUUID(), title: ABOUT, text, reader: "everyone" as const, locked: false, place: null, shows: null };
  const stamp = place.trim() ? { time: "", place: place.trim() } : null;
  // A greeting that says where it is keeps that.
  const greetings = roleplay.openings.map((one) => ({ ...one, stamp: one.stamp ?? stamp }));
  // Whoever writes the first words themselves starts there too, see `startOf`.
  const start = { id: crypto.randomUUID(), title: stamp?.place ?? "", text: "", speaker: null, stage: [], stamp };
  const openings = stamp && !first.trim() ? [...greetings.slice(0, MOST_OPENINGS - 1), start] : greetings;
  const sections = text ? [section, ...roleplay.sections] : roleplay.sections;
  return withFirstLine({ ...roleplay, sections, openings, level }, first, persona, cast, stamp);
}

/** Saves the age of somebody who had none, as they are in the collection. */
export async function saveAge(data: Pick<Data, "get" | "save">, id: string, age: number): Promise<Piece> {
  const now = await data.get<Piece>(id);
  if (now?.state !== "open") throw new Error("They cannot be changed now");
  const content = { ...now.content, age };
  await data.save({ id, collection: now.collection, content });
  return content;
}

/**
 * A new roleplay that comes from no scene, with these characters, the first few of
 * them on stage. Their own greetings become the ways to begin it.
 */
export function beginOwn(
  name: string,
  persona: Piece,
  cast: readonly Piece[],
  director: ModelRef | null = null,
): SavedRoleplay {
  // Some greetings are written for several at once.
  const fits = ({ text, group }: Opening) => text.trim() !== "" && (!group || cast.length > 1);
  const openings = cast.flatMap(({ id, voice }) =>
    (voice?.openings ?? []).filter(fits).map(({ title, text, stamp }) => ({
      id: crypto.randomUUID(),
      title,
      text,
      speaker: id,
      stage: cast.slice(0, USUAL_STAGE).map((one) => one.id),
      stamp,
    })),
  );
  const own: Partial<SavedRoleplay> = {
    id: crypto.randomUUID(),
    name: name.trim(),
    openings: openings.slice(0, MOST_OPENINGS),
    cast: cast.map(({ id }, at) => ({
      piece: id,
      place: at < USUAL_STAGE ? "stage" : "nearby",
      muted: false,
      group: null,
      voice: nobodySet(),
    })),
    personas: [{ id: persona.id, kind: "persona" }],
    playing: persona.id,
    narrator: besideCast(),
    seed: newSeed(),
    drafted_from_private: cast.some((one) => one.drafted_from_private),
    drafted_from_outside: cast.some((one) => one.drafted_from_outside),
  };
  return withStarts(directedBy(openRoleplay(JSON.stringify(own)), director), [persona, ...cast]);
}

/** The narrator has said this already when the story begins. It is a way to begin it
 * again too. */
export function withFirstLine(
  roleplay: SavedRoleplay,
  line: string,
  persona: Piece,
  cast: readonly Piece[],
  stamp: Stamp | null = null,
): { roleplay: SavedRoleplay; first: SavedMessage | undefined } {
  const text = line.trim();
  if (!text) return { roleplay, first: undefined };
  const stage = cast.slice(0, USUAL_STAGE).map(({ id }) => id);
  const opening = { id: crypto.randomUUID(), title: "", text, speaker: null, stage, stamp };
  const first = openingMessage(roleplay, opening, persona, cast, { known: [persona.id, ...stage] });
  const openings = [opening, ...roleplay.openings].slice(0, MOST_OPENINGS);
  return { roleplay: { ...roleplay, openings, newest: first.id }, first };
}

/** What to save, in one go. */
export function draftsOf({ roleplay, first }: ReturnType<typeof beginFrom>): Draft[] {
  const { id } = roleplay;
  const chat: Draft = {
    id,
    collection: "chat",
    parent: null,
    content: JSON.parse(saveRoleplay(roleplay)) as unknown,
  };
  if (!first) return [chat];
  const content = JSON.parse(saveMessage(first)) as unknown;
  return [chat, { id: first.id, collection: "message", parent: id, content }];
}

/**
 * Gives a new story a picture, which belongs to that one record. Never fails: without
 * a connection the story begins without one, and it can be chosen on its page.
 *
 * `given` ends the wait. After it nothing is saved, because the story is then
 * being played, and its page saves it in an order of its own.
 */
export async function savePicture(
  data: Pick<Data, "savePicture" | "get" | "save">,
  from: Promise<Uint8Array<ArrayBuffer>>,
  roleplay: SavedRoleplay,
  given: AbortSignal,
): Promise<void> {
  try {
    const bytes = await from;
    if (given.aborted) return;
    const picture = await data.savePicture(roleplay.id, bytes);
    // As it is saved now, and not after the wait is over.
    const kept = await data.get<SavedRoleplay>(roleplay.id);
    if (given.aborted || kept?.state !== "open" || kept.content.picture) return;
    await data.save({ id: roleplay.id, collection: "chat", parent: null, content: { ...kept.content, picture } });
  } catch {
    // It can be chosen again.
  }
}

/** The same with a copy of its scene's picture. */
export const copyPicture = (
  data: Pick<Data, "loadPicture" | "savePicture" | "get" | "save">,
  from: string,
  roleplay: SavedRoleplay,
  given: AbortSignal,
): Promise<void> => savePicture(data, data.loadPicture(from), roleplay, given);
