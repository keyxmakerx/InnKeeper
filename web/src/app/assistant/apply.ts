import {
  checkBook,
  checkPiece,
  checkScene,
  editSection,
  openBook,
  openPiece,
  openScene,
} from "../../engine";
import { openRoleplay, saveRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Reader } from "../../protocol/Reader";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Kept, Undo } from "./correct";
import type { ThingKind } from "./things";
import type { Voicing } from "./voicing.svelte";

export type Content = Piece | Book | Scene | SavedRoleplay;

/** One part of a draft: one text, which is kept, changed or thrown away. */
export interface Field {
  id: string;
  what: "name" | "line" | "age" | "words" | "examples" | "section" | "opening" | "cast" | "ledger" | "memory" | "voice";
  /** Of a section or an opening. */
  title: string;
  /** The section or opening that gets this text. Without one it is new. */
  target?: string;
  /** Who reads the section. A draft can choose that only for a new one. */
  reader?: Reader;
  /** The AI wanted it for these only, but more may read the section that it goes into. */
  meant?: Reader;
  /** What stands there now. */
  before: string;
  text: string;
  /** Where it goes, if it is something that a story keeps beside its texts. */
  kept?: Kept;
  /** What it takes to undo that. */
  undo?: Undo;
  /** Whose voice for reading aloud it is, and how they sound then. */
  voicing?: Voicing;
  /** Who will know a new memory, by name. */
  known?: string;
  /** Who joins the cast. `text` has their names. */
  people?: readonly string[];
  state?: "kept" | "gone";
  /** The person changed the text. */
  own?: boolean;
  /** What the AI wrote after that. Theirs stays until they throw it away. */
  again?: string;
  /** A section that no AI may read has the same title. Only the person is told. */
  twin?: boolean;
}

/** Why a part of a draft was not saved. */
export class NotApplied extends Error {
  constructor(
    readonly reason:
      | "changed"
      | "gone"
      | "not_a_number"
      | "does_not_fit"
      | "locked"
      | "off_the_page"
      | "line_is_a_number"
      | "no_message"
      | "other_voices",
    /** The part as it has to be now. */
    readonly now?: Partial<Field>,
  ) {
    super(reason);
  }
}

export const pieceOf = (content: Content) => ("voice" in content && "kind" in content ? content : undefined);
export const wordsIn = (text: string) => [
  ...new Set(text.split(/[,\n]/).map((word) => word.trim()).filter(Boolean)),
];

type Opening = { id: string; title: string; text: string };
export function openingsOf(content: Content): readonly Opening[] {
  const piece = pieceOf(content);
  if (piece) return piece.voice?.openings ?? [];
  return "openings" in content ? content.openings : [];
}

/** What stands now where this part goes. Undefined if there is no such place. */
export function standing(content: Content, { what, target }: Field): string | undefined {
  const piece = pieceOf(content);
  switch (what) {
    case "name":
      return content.name;
    case "line":
      return content.summary;
    case "age":
      return piece && (piece.age?.toString() ?? "");
    case "words":
      return piece?.usage.words.any.join(", ");
    case "examples":
      return piece?.voice?.examples;
    case "section":
      if (!("sections" in content)) return undefined;
      return target ? content.sections.find(({ id }) => id === target)?.text : "";
    case "opening":
      if (!target) return piece?.voice || "stage" in content || "cast" in content ? "" : undefined;
      return openingsOf(content).find(({ id }) => id === target)?.text;
    case "cast":
      return "";
    case "ledger":
    case "memory":
    case "voice":
      return undefined;
  }
}

/** Puts one part in its place, and touches nothing else. */
export const keep = (content: Content, field: Field): Content =>
  put(content, field, field.before, field.text);

/** Takes a kept part out again, unless it has changed since. */
export function takeBack(content: Content, field: Field): Content {
  const { what, target, id, people = [] } = field;
  if (what === "cast" && "cast" in content) {
    const scene = content as Scene;
    return {
      ...scene,
      cast: scene.cast.filter(({ piece }) => !people.includes(piece)),
      openings: scene.openings.map((one) => ({ ...one, stage: one.stage.filter((id) => !people.includes(id)) })),
    };
  }
  if (target || (what !== "section" && what !== "opening")) {
    return put(content, field, field.text, field.before);
  }
  // It was new, so it goes.
  const isMine = (one: { id: string; text: string }) => one.id === id;
  if (what === "section" && "sections" in content) {
    const mine = content.sections.find(isMine);
    if (mine && (mine.locked || mine.text !== field.text)) throw new NotApplied("changed");
    return { ...content, sections: content.sections.filter((one) => !isMine(one)) };
  }
  const mine = openingsOf(content).find(isMine);
  if (mine && mine.text !== field.text) throw new NotApplied("changed");
  return withOpenings(content, (all) => all.filter((one) => !isMine(one)));
}

function put(content: Content, field: Field, from: string, to: string): Content {
  const { what, target, id, title, reader = "narrator", people = [] } = field;
  const now = standing(content, field);
  if (now === undefined) throw new NotApplied(target ? "gone" : "does_not_fit");
  if (now !== from) throw new NotApplied("changed");
  const piece = pieceOf(content);
  switch (what) {
    case "name":
      return { ...content, name: to };
    case "line":
      return { ...content, summary: to };
    case "age":
      if (to && !/^\d{1,9}$/.test(to.trim())) throw new NotApplied("not_a_number");
      return { ...piece!, age: to ? Number(to) : null };
    case "words": {
      const { usage } = piece!;
      return { ...piece!, usage: { ...usage, words: { ...usage.words, any: wordsIn(to) } } };
    }
    case "examples":
      return { ...piece!, voice: { ...piece!.voice!, examples: to } };
    case "section": {
      const holder = content as Piece;
      const sections = target
        ? editSection(holder.sections, { section: target, before: from, after: to })
        : [...holder.sections, { id, title, text: to, reader, locked: false, place: null, shows: null }];
      return { ...holder, sections };
    }
    case "opening":
      return withOpenings(content, (all) =>
        target
          ? all.map((one) => (one.id === target ? { ...one, text: to } : one))
          : [...all, newOpening(content, { id, title, text: to })],
      );
    case "cast": {
      if (!("cast" in content) || "personas" in content) throw new NotApplied("does_not_fit");
      return withPeople(content as Scene, people);
    }
    case "ledger":
    case "memory":
    case "voice":
      throw new NotApplied("does_not_fit");
  }
}

/** Whoever joins a scene is also there in each beginning that has everybody else. */
export function withPeople(scene: Scene, people: readonly string[]): Scene {
  const there = scene.cast.map(({ piece }) => piece);
  const joining = [...new Set(people)].filter((one) => !there.includes(one));
  return {
    ...scene,
    cast: [...scene.cast, ...joining.map((piece) => ({ piece, importance: null, group: null }))],
    openings: scene.openings.map((one) =>
      there.every((piece) => one.stage.includes(piece)) ? { ...one, stage: [...one.stage, ...joining] } : one,
    ),
  };
}

/** In a scene, the narrator says it with everyone there. */
const newOpening = (content: Content, opening: Opening): Opening =>
  "cast" in content
    ? ({ ...opening, speaker: null, stage: content.cast.map(({ piece }) => piece), stamp: null } as Opening)
    : ({ ...opening, group: false, stamp: null } as Opening);

function withOpenings(content: Content, change: (all: readonly Opening[]) => readonly Opening[]): Content {
  const openings = change(openingsOf(content));
  const piece = pieceOf(content);
  return (piece ? { ...piece, voice: { ...piece.voice!, openings } } : { ...content, openings }) as Content;
}

// Records

/** Throws if a newer version of the app wrote it. */
export function opened(collection: ThingKind, content: unknown): Content {
  switch (collection) {
    case "chat":
      return openRoleplay(JSON.stringify(content));
    case "lorebook":
      return openBook(content);
    case "scene":
      return openScene(content);
    default:
      return openPiece(content);
  }
}

/** Throws if it cannot be saved as it is. */
export function check(collection: ThingKind, content: Content): void {
  switch (collection) {
    case "chat":
      return void saveRoleplay(content as SavedRoleplay);
    case "lorebook":
      return checkBook(content as Book);
    case "scene":
      return checkScene(content as Scene);
    default:
      return checkPiece(content as Piece);
  }
}
