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
import type { Shows } from "../../protocol/Shows";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import { asStored, type Beside, besideNow, isBeside, withBeside } from "./beside";
import type { Kept, Undo } from "./correct";
import { closeAs, type CloseAs, closeStanding, type CloseThing, standsAs, withClosePart } from "./closely";
import { type Level, LONGEST_NOTE, noteWith } from "./ownwords";
import type { ThingKind } from "./things";
import { findTrait, homeOfTraits, isFull, TRAITS_GO_TO, withTrait, withTraitIn } from "./traits";
import { asNicknames } from "../characters/nicknames";
import { LONGEST_TRAIT } from "../characters/traits";
import { LONGEST_LEVEL } from "../levels/levels.svelte";
import { isNamed } from "../../ui/suggest";
import { tieIn, tieOf, tieText, withTied } from "./tied";
import { isOn } from "../chat/talk-starts";
import type { Voicing } from "./voicing.svelte";

export type Content = Piece | Book | Scene | SavedRoleplay | Level | CloseThing;

/** An age for somebody who has none. */
export interface Aging {
  who: string;
  collection: "character" | "persona";
  /** The story in which it counts. The original stays. */
  only?: string;
  /** It stands nowhere in what is written about them. */
  isGuess: boolean;
  /** Something that is written there sounds like a child. */
  isDoubtful: boolean;
}

/** One part of a draft: one text, which is kept, changed or thrown away. */
export interface Field {
  id: string;
  what: "name" | "line" | "age" | "words" | "examples" | "section" | "opening" | "cast" | "trait" | "moods" | "ledger" | "memory" | "voice" | "level" | "note" | "nicknames" | "tie" | "close" | Beside;
  /** Of a section or an opening. The name of a trait, an outfit or a starting line. */
  title: string;
  /** The section or opening that gets this text. Without one it is new. */
  target?: string;
  /** Who reads the section. A draft can choose that only for a new one. */
  reader?: Reader;
  /** The AI wanted it for these only, but more may read the section that it goes into. */
  meant?: Reader;
  /** How strongly a Personality shows once it is kept, if it was new or “a hint” until now. */
  shows?: Shows | null;
  /** What stands there now. */
  before: string;
  text: string;
  /** Where it goes, if it is something that a story keeps beside its texts. */
  kept?: Kept;
  /** What it takes to undo that. */
  undo?: Undo;
  /** Whose voice for reading aloud it is, and how they sound then. */
  voicing?: Voicing;
  /** Whose age it is, on a card for several people. */
  aging?: Aging;
  /** Who will know a new memory, by name. */
  known?: string;
  /** A starting line that only they and the narrator know. */
  isSecret?: boolean;
  /** Whom or what a connection leads to. Without it, it is a name alone. */
  to?: string;
  /** Somebody new whom it will lead to once they are kept. Until then it is saved as a name. */
  waitsFor?: string;
  /** Lore that goes with them because of it. */
  links?: boolean;
  /** What whoever it leads to is called now. Only while it is being saved. */
  called?: string;
  /** A trait that is taken off, or an outfit or starting line that goes. */
  off?: boolean;
  /** The section that it is taken from, so that it comes back there and nowhere else. Of an
   * outfit the id that it had. */
  home?: string;
  /** What a part for close scenes is there, beside its text, and what it is until now. */
  close?: CloseAs;
  was?: CloseAs;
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

/** What an empty Personality is set to. */
export const STARTS_WITH: Shows = "hint";
/** What Keeper offers instead, because it writes a whole Personality. The card says so, and
 * the person can pick another. */
export const KEEPER_SETS: Shows | null = null;

/** Why a part of a draft was not saved. */
export class NotApplied extends Error {
  constructor(
    readonly reason:
      | "changed"
      | "gone"
      | "not_a_number"
      | "does_not_fit"
      | "locked"
      | "trait_too_long"
      | "too_many_traits"
      | "off_the_page"
      | "line_is_a_number"
      | "no_message"
      | "other_voices"
      | "has_age"
      | "text_too_long"
      | "outfit_without_name"
      | "has_outfit"
      | "too_many_nicknames"
      | "not_as_tie"
      | "too_young"
      | "too_long"
      | "too_many"
      | "too_young_played"
      | `not_as_${Beside}`,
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

/** As it reads once it is stored. */
const storedTie = (text: string): string => {
  const says = tieIn(text);
  return says ? tieText(says) : text;
};

const switchWords = (on: boolean) => (on ? "On" : "Off");

/** What stands now where this part goes. Undefined if there is no such place. */
export function standing(content: Content, field: Field): string | undefined {
  const { what, target, title, to } = field;
  const piece = pieceOf(content);
  if (isBeside(what)) return piece && besideNow(piece, { what, title });
  switch (what) {
    case "name":
      return content.name;
    case "line":
      return content.summary;
    case "nicknames":
      return piece && (piece.nicknames ?? []).join(", ");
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
    case "trait":
      return piece && (findTrait(piece.sections, title)?.trait.text ?? "");
    case "moods":
      return "personas" in content ? switchWords(isOn(content, "moods")) : undefined;
    case "tie": {
      if (!piece) return undefined;
      const tie = tieOf(piece, { title, ...(to ? { to } : {}) });
      return tie ? tieText(tie) : "";
    }
    case "level":
      return "level" in content && "text" in content ? content.text : undefined;
    case "close":
      return holdsClose(content) ? closeStanding(content, field) : undefined;
    case "note":
      return "cast" in content ? (content.note?.text ?? "") : undefined;
    case "ledger":
    case "memory":
    case "voice":
      return undefined;
  }
}

/** Never a scene: what is for close scenes stays in the menus and in one story. */
const holdsClose = (content: Content): content is CloseThing | SavedRoleplay => "closeTo" in content || "personas" in content;

/** Puts one part in its place, and touches nothing else. */
export const keep = (content: Content, field: Field): Content =>
  isThere(content, field) ? content : put(content, field, field.before, field.what === "close" && field.off ? "" : field.text);

/** It was saved, and only the word that it was got lost. */
function isThere(content: Content, { what, target, id, text }: Field): boolean {
  if (target) return false;
  const same = (one: { id: string; text: string }) => one.id === id && one.text === text;
  return what === "section" ? "sections" in content && content.sections.some(same) : what === "opening" && openingsOf(content).some(same);
}

/** Takes a kept part out again, unless it has changed since. */
export function takeBack(content: Content, field: Field): Content {
  const { what, target, id, people = [] } = field;
  if (isBeside(what)) return put(content, { ...field, off: false }, field.off ? "" : (asStored({ what, title: field.title }, field.text) ?? field.text), field.before);
  if (what === "close") {
    const { off, text, before, close, was } = field;
    const now = off ? "" : text;
    // It is put back as it was, so that is what it has to be now.
    return put(content, { ...field, close: was ?? close, was: now ? close : undefined } as Field, now, before);
  }
  if (what === "cast" && "cast" in content) {
    const scene = content as Scene;
    return {
      ...scene,
      cast: scene.cast.filter(({ piece }) => !people.includes(piece)),
      openings: scene.openings.map((one) => ({ ...one, stage: one.stage.filter((id) => !people.includes(id)) })),
    };
  }
  if (target || (what !== "section" && what !== "opening")) {
    if (what === "tie") return put(content, { ...field, off: false }, field.off ? "" : storedTie(field.text), field.before);
    // A trait that was new goes again, and one that was taken off comes back.
    if (what === "trait") {
      const { off, before, text, home } = field;
      if (off) {
        const piece = pieceOf(content)!;
        const section = piece.sections.find((one) => one.id === home);
        if (!section) throw new NotApplied("gone");
        if (section.locked) throw new NotApplied("locked");
        if (isFull(section)) throw new NotApplied("too_many_traits");
        if (piece.sections.some(({ traits }) => traits?.some((one) => isNamed(one, field.title)))) throw new NotApplied("changed");
        return { ...piece, sections: withTraitIn(piece.sections, section, { name: field.title, text: before }) };
      }
      return put(content, { ...field, off: !before }, text, before);
    }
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
  if (isBeside(what)) {
    const next = withBeside(piece!, { ...field, what }, field.off ? "" : to);
    if (!next) throw new NotApplied(`not_as_${what}`);
    return next;
  }
  switch (what) {
    case "name":
      return { ...content, name: to };
    case "line":
      return { ...content, summary: to } as Content;
    case "age":
      if (to && !/^\d{1,9}$/.test(to.trim())) throw new NotApplied("not_a_number");
      return { ...piece!, age: to ? Number(to) : null };
    case "nicknames": {
      const all = wordsIn(to);
      if (asNicknames(all).join() !== all.join()) throw new NotApplied("too_many_nicknames");
      return { ...piece!, nicknames: all };
    }
    case "words": {
      const { usage } = piece!;
      return { ...piece!, usage: { ...usage, words: { ...usage.words, any: wordsIn(to) } } };
    }
    case "examples":
      return { ...piece!, voice: { ...piece!.voice!, examples: to } };
    case "section": {
      const holder = content as Piece;
      const sections = target
        ? editSection(holder.sections, { section: target, before: from, after: to }).map((one) =>
            // Not if the person has chosen something meanwhile.
            field.shows !== undefined && one.id === target && one.shows === (to === field.text ? STARTS_WITH : field.shows)
              ? { ...one, shows: to === field.text ? field.shows : STARTS_WITH }
              : one,
          )
        : [...holder.sections, { id, title, text: to, reader, locked: false, place: null, shows: field.shows ?? null }];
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
    case "trait": {
      const { sections } = piece!;
      const there = findTrait(sections, title);
      const home = there?.section ?? homeOfTraits(sections);
      // Others would read it than the card said. The person looks at that first.
      const isUndone = field.state === "kept";
      const { reader } = home ?? TRAITS_GO_TO;
      if (!isUndone && (reader !== field.reader || (field.off && home?.id !== field.home))) {
        throw new NotApplied("changed", { reader, ...(field.off && home ? { home: home.id } : {}) });
      }
      if (home?.locked) throw new NotApplied("locked");
      if (!field.off && !there && isFull(home)) throw new NotApplied("too_many_traits");
      if ([...to].length > LONGEST_TRAIT) throw new NotApplied("trait_too_long");
      return { ...piece!, sections: withTrait(sections, title, field.off ? undefined : to, id) };
    }
    case "tie": {
      const next = withTied(piece!, field, field.off ? "" : to, field.called);
      if (!next) throw new NotApplied("not_as_tie");
      return next;
    }
    case "moods":
      return { ...(content as SavedRoleplay), moods: to === "On" };
    case "level":
      if (to.length > LONGEST_LEVEL) throw new NotApplied("text_too_long");
      return { ...content, text: to } as Level;
    case "close": {
      if (!holdsClose(content)) throw new NotApplied("does_not_fit");
      const isEntry = field.close?.part === "field" || field.close?.part === "theme";
      if (isEntry && !standsAs(content, field, field.was)) throw new NotApplied("changed", { was: closeAs(content, target ?? "") } as Partial<Field>);
      const next = withClosePart(content, field, to);
      if (typeof next === "string") throw new NotApplied(next);
      return next;
    }
    case "note": {
      if (to.length > LONGEST_NOTE && to.length > from.length) throw new NotApplied("text_too_long");
      const holder = content as Scene | SavedRoleplay;
      return { ...holder, note: noteWith(to, holder.note) } as Content;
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
    case "level":
      return content as Level;
    case "close":
      return content as CloseThing;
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
    case "level":
    case "close":
      return;
    default:
      return checkPiece(content as Piece);
  }
}
