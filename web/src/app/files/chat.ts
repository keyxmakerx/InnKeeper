import { EngineError, importChat } from "../../engine";
import { openRoleplay, saveMessage, saveRoleplay } from "../../engine/saved";
import type { ImportedChat } from "../../engine/types/ImportedChat";
import type { ImportedMessage } from "../../engine/types/ImportedMessage";
import type { AuthorNote } from "../../protocol/AuthorNote";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Speaker } from "../../protocol/Speaker";
import { newPersona } from "../characters/personas";
import { newThing } from "../characters/thing.svelte";
import { besideCast, directedBy } from "../chat/begin";
import { newSeed } from "../chat/scene";
import { withStarts } from "../chat/starts";
import type { Draft } from "../data";

/** A stranger may have made the file, so nothing without an end is read. */
const LARGEST_FILE = 50 << 20;
/** With every version of a reply. */
const MOST_MESSAGES = 100_000;
const MOST_PEOPLE = 100;
// The limits of the shared `StoryLimits`.
const LONGEST_NAME = 200;
const LONGEST_TEXT = 100_000;
const DEEPEST_NOTE = 1_000;
/** How many of the last who spoke are on stage. */
const STAGE = 4;

export type FileFault = "too_big" | "not_a_chat" | "too_many_messages" | "too_many_people" | "unreadable";

export class ChatFileError extends Error {
  constructor(readonly fault: FileFault) {
    super(fault);
  }
}

/** Somebody who speaks in the file. */
export interface Named {
  /** Unlike the name, no other one has it. */
  key: string;
  /** Empty if the file gives none. */
  name: string;
  /** The person who wrote the chat was this one. */
  mine: boolean;
  messages: number;
}

interface Line {
  /** `Named.key`, or none for the narrator. */
  by: string | undefined;
  texts: string[];
  /** Which of the texts is showing. */
  active: number;
  sent: number | undefined;
  hidden: boolean;
}

/** What is in a file, before anything of it is kept. */
export interface FoundChat {
  lines: readonly Line[];
  people: readonly Named[];
  /** Other versions of replies, which come along. */
  versions: number;
  hidden: number;
  /** Texts that are longer than a message can be. They end early. */
  cut: number;
  /** Lines of the file that could not be read. */
  unreadable: number;
  note: AuthorNote | undefined;
}

/** Who somebody in the file is here. */
export type Who =
  | { as: "new" }
  | { as: "narrator" }
  | { as: "own"; piece: Piece; kind: "persona" | "character" };

export async function readChatFile(file: File): Promise<FoundChat> {
  if (file.size > LARGEST_FILE) throw new ChatFileError("too_big");
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new ChatFileError("unreadable");
  }
  try {
    return lookThrough(importChat(bytes));
  } catch (error) {
    if (error instanceof EngineError) throw new ChatFileError("not_a_chat");
    throw error;
  }
}

function lookThrough(chat: ImportedChat): FoundChat {
  const people = new Map<string, Named>();
  const speaking = new Set(chat.characters.map(tidyName));
  const lines: Line[] = [];
  let [records, hidden, cut] = [0, 0, 0];
  for (const message of chat.messages) {
    const line = readLine(message, speaking);
    if (!line) continue;
    records += line.texts.length;
    if (records > MOST_MESSAGES) throw new ChatFileError("too_many_messages");
    line.texts = line.texts.map((text) => {
      const short = shorten(text);
      if (short !== text) cut += 1;
      return short;
    });
    if (line.hidden) hidden += 1;
    lines.push(line);
    if (line.by === undefined) continue;
    const known = people.get(line.by);
    if (known) known.messages += 1;
    else {
      const mine = message.from === "user";
      people.set(line.by, { key: line.by, name: tidyName(message.name), mine, messages: 1 });
    }
  }
  if (lines.length === 0) throw new ChatFileError("not_a_chat");
  if (people.size > MOST_PEOPLE) throw new ChatFileError("too_many_people");
  const all = [...people.values()];
  // Whoever goes on with it has to be somebody.
  if (!all.some(({ mine }) => mine)) all.push({ key: keyOf(true, ""), name: "", mine: true, messages: 0 });
  return {
    lines,
    people: all.sort((a, b) => Number(b.mine) - Number(a.mine)),
    versions: records - lines.length,
    hidden,
    cut,
    unreadable: chat.skipped_lines,
    note: noteOf(chat),
  };
}

const keyOf = (mine: boolean, name: string) => `${mine ? "me" : "they"} ${name}`;

/** Undefined if nothing is written in it. */
function readLine(message: ImportedMessage, speaking: ReadonlySet<string>): Line | undefined {
  const showing = message.versions[message.active] ?? "";
  const written = message.versions.filter((text) => text.trim() !== "");
  if (written.length === 0) return undefined;
  // The one that was showing keeps its place among those that say something.
  const before = message.versions.slice(0, message.active).filter((text) => text.trim() !== "");
  const active = showing.trim() ? before.length : written.length - 1;
  const name = tidyName(message.name);
  // SillyTavern gives its own notes a name too. They are nobody in the story.
  const isNote = message.from === "narrator" || (message.from === "character" && !speaking.has(name));
  const sent = message.sent_at === null ? NaN : Date.parse(message.sent_at);
  return {
    by: isNote ? undefined : keyOf(message.from === "user", name),
    texts: written,
    active,
    sent: Number.isFinite(sent) && sent > 0 ? sent : undefined,
    hidden: message.hidden,
  };
}

const tidyName = (name: string) =>
  shorten(name.split(/\s+/).filter(Boolean).join(" "), LONGEST_NAME);

/** Counts as the engine does, and never cuts one sign in two. */
const shorten = (text: string, most = LONGEST_TEXT) =>
  text.length <= most ? text : [...text].slice(0, most).join("");

function noteOf({ note }: ImportedChat): AuthorNote | undefined {
  if (!note) return undefined;
  // It is the one text of the file that our placeholders apply to. Only names go in.
  const text = note.text.replaceAll(/\{(?=\{)(?!\{(?:char|user)\}\})/gi, "{ ");
  return { text: shorten(text), below: Math.min(Math.max(0, Math.trunc(note.depth)), DEEPEST_NOTE) };
}

/** What stands in for a name that is missing. */
export const calledIn = ({ name, mine }: Named) => name || (mine ? "You" : "Somebody");

export interface Wishes {
  name: string;
  who: ReadonlyMap<string, Who>;
  /** Whether the author's note comes along. */
  note: boolean;
  /** Now, by the clock of this browser. */
  now: number;
  /** The scene director that a new story takes along. */
  director?: ModelRef | null;
}

/** Whom the AI would play although the user does. Nobody can be both. */
export function playedByBoth(found: FoundChat, who: Wishes["who"]): Piece | undefined {
  const pick = (mine: boolean) =>
    found.people.flatMap((one) => {
      const its = who.get(one.key);
      return one.mine === mine && its?.as === "own" ? [its.piece] : [];
    });
  const mine = new Set(pick(true).map(({ id }) => id));
  return pick(false).find(({ id }) => mine.has(id));
}

/**
 * A story of the user's own out of the file, with a new id for everything. Nothing
 * here asks an AI, and none is allowed to read the story yet.
 */
export function storyOf(found: FoundChat, { name, who, note, now, director = null }: Wishes): { id: string; drafts: Draft[] } {
  const made: Draft[] = [];
  const speakers = new Map<string, { from: Speaker; name: string; piece?: Piece }>();
  const personas = new Map<string, SavedRoleplay["personas"][number]>();
  for (const one of found.people) {
    const its = who.get(one.key) ?? { as: "new" };
    // Only somebody can be played.
    if (its.as === "narrator" && !one.mine) {
      speakers.set(one.key, { from: "narrator", name: "" });
      continue;
    }
    let [piece, kind] = its.as === "own" ? [its.piece, its.kind] : [undefined, undefined];
    if (!piece || !kind) {
      const called = calledIn(one);
      kind = one.mine ? "persona" : "character";
      piece = one.mine
        ? newPersona(called, "")
        : { ...(newThing("character").content as Piece), name: called, for_story: true };
      made.push({ id: piece.id, collection: kind, parent: null, content: piece });
    }
    if (one.mine) personas.set(piece.id, { id: piece.id, kind });
    const from: Speaker = one.mine ? { persona: piece.id } : { character: piece.id };
    speakers.set(one.key, { from, name: piece.voice?.called || piece.name, piece });
  }

  const id = crypto.randomUUID();
  const messages: Draft[] = [];
  let after: string | null = null;
  let written = 0;
  /** The ids of the cast, whoever spoke last first. */
  const lately = new Set<string>();
  let playing: string | undefined;
  for (const line of found.lines) {
    const speaker = line.by === undefined ? undefined : speakers.get(line.by);
    let next: string | null = null;
    for (const [at, text] of line.texts.entries()) {
      // Their order is how versions are told apart, so none is as old as another.
      written = Math.max(written + 1, at === 0 ? Math.min(line.sent ?? 0, now) : 0);
      const message: SavedMessage = {
        id: crypto.randomUUID(),
        after,
        written,
        from: speaker?.from ?? "narrator",
        name: speaker?.name ?? "",
        text,
        revision: 0,
        hidden: line.hidden,
        // The file does not say, and a guess could tell a secret.
        present: "unknown",
        stamp: null,
        out_of_character: null,
        events: [],
        hints: [],
        // The Ledger begins at the end of it.
        ledger: { read: 0, changes: [] },
        mark: null,
        model: null,
        ended: "complete",
        opening: null,
        begins_stretch: false,
        picture: null,
      };
      const content = JSON.parse(saveMessage(message)) as unknown;
      messages.push({ id: message.id, collection: "message", parent: id, content });
      if (at === line.active) next = message.id;
    }
    after = next;
    if (line.hidden || !speaker?.piece) continue;
    if (personas.has(speaker.piece.id)) playing = speaker.piece.id;
    else {
      lately.delete(speaker.piece.id);
      lately.add(speaker.piece.id);
    }
  }

  const people = new Map([...speakers.values()].flatMap(({ piece }) => (piece ? [[piece.id, piece]] : [])));
  const stage = new Set([...lately].slice(-STAGE));
  const settled: Partial<SavedRoleplay> = {
    id,
    name: shorten(name.trim(), LONGEST_NAME),
    cast: [...people.keys()]
      .filter((piece) => !personas.has(piece))
      .map((piece) => ({
        piece,
        place: stage.has(piece) ? "stage" : "nearby",
        muted: false,
        group: null,
        voice: { model: null, length: null, settings: {} },
      })),
    personas: [...personas.values()],
    playing: playing ?? [...personas.keys()].at(-1)!,
    narrator: besideCast(),
    note: (note && found.note) || null,
    memory: { on: true, every: 30, seen: null, skips_imported: true, by_meaning: true },
    seed: newSeed(),
    newest: after,
  };
  const roleplay = withStarts(directedBy(openRoleplay(JSON.stringify(settled)), director), people.values());
  const chat = JSON.parse(saveRoleplay(roleplay)) as unknown;
  return { id, drafts: [...made, { id, collection: "chat", parent: null, content: chat }, ...messages] };
}
