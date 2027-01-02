import { type Here, type Held, storyHere } from "../../chat/sources";
import type { StoryBook } from "../../../engine/types/StoryBook";
import type { OwnPiece } from "../../../protocol/OwnPiece";
import type { Piece } from "../../../protocol/Piece";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import { same } from "./merge";

const isAnother = ({ now }: OwnPiece) => "same_as" in now;
/** Short forms only stand in for a text, and are no version. */
export const isVersion = ({ now }: OwnPiece) => !("short" in now);

export interface Everything {
  saved: SavedRoleplay;
  branch: readonly SavedMessage[];
  characters: Piece[];
  books: StoryBook[];
  own: OwnPiece[];
  held: Held;
}

/**
 * `storyHere` for a page on which people type. It is asked only about the lore that
 * has a version here or brings out a secret, because every other entry is its original
 * anyway, and a long lorebook would hold up each letter.
 */
export function whatIsHere({ saved, branch, characters, books, own, held }: Everything): Here {
  const versions = own.filter(isVersion);
  // An entry that is another one changes what others say about it.
  if (versions.some(isAnother)) return storyHere(saved, branch, { characters, books, own: versions, held });
  const changed = new Set(versions.map(({ piece }) => piece));
  const few = books.map(({ book, pieces }) => ({ book, pieces: pieces.filter(({ id, plan }) => changed.has(id) || plan?.reveals) }));
  const here = storyHere(saved, branch, { characters, books: few, own: versions, held });
  const whole = here.books.map(({ book, pieces }): StoryBook => {
    const before = books.find((one) => one.book.id === book.id)?.pieces ?? [];
    const now = new Map(pieces.map((piece) => [piece.id, piece]));
    const known = new Set(before.map(({ id }) => id));
    return {
      book,
      pieces: [
        ...before.map((piece) => now.get(piece.id) ?? piece),
        ...pieces.filter(({ id }) => !known.has(id)),
      ],
    };
  });
  return { ...here, books: whole };
}

/** It only says who may read, and holds nowhere. See `lastWord`. */
export const isLastWord = ({ id, from }: OwnPiece) => from === id;

/** Whether a version says nothing else than the original. It then goes, so that the
 * story follows the original again. */
export function isOriginal({ now, own_picture, from, by }: OwnPiece, original: Piece | undefined): boolean {
  if (!original || !("piece" in now) || own_picture || from !== null || by !== "person") return false;
  // Two devices can disagree about where it came from. That is nothing that it says.
  const said = (piece: Piece): Piece => ({ ...inVersion(piece), shipped: false });
  return same(said(now.piece), said(original));
}

/** Without what a version leaves to the original: a picture that nobody chose here, and
 * the limits and secret wishes of whom the user plays. */
export const inVersion = (piece: Piece): Piece => ({ ...piece, picture: null, limits: [], wishes: [], for_story: false });
