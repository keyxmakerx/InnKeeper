import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { hasNothingToSay } from "./happens";
import type { Here } from "./sources";

/**
 * What of a story goes to somebody else: all of it, without the events that were written
 * for this story alone and have not begun on `branch`. Those are the person's, who may not
 * think of them. A secret that such an event would bring out stays behind with it.
 *
 * An event in a lorebook goes along, because it belongs to the story as it was written.
 */
export function withoutWaiting<H extends Here>(
  here: H,
  own: readonly OwnPiece[],
  branch: readonly SavedMessage[],
): H & { waiting: number } {
  const begun = new Set(
    branch.flatMap(({ events }) => (events ?? []).flatMap((one) => (one.change === "started" ? [one.event] : []))),
  );
  const onlyHere = new Set(own.flatMap(({ piece, what, book }) => (what === "lore" && book === null ? [piece] : [])));
  const waits = ({ id, plan }: Piece) => !!plan && onlyHere.has(id) && !begun.has(id);
  const waiting = here.books.flatMap(({ pieces }) => pieces.filter(waits));
  // One that began and has no secret left would be an event about nothing there.
  const stays = (piece: Piece) => waits(piece) || hasNothingToSay(piece);
  if (!here.books.some(({ pieces }) => pieces.some(stays))) return { ...here, waiting: 0 };

  const secrets = new Set(waiting.flatMap(({ plan }) => plan?.reveals?.section ?? []));
  // One who turned out to be another is under both ids, and stays one.
  const known = new Map<Piece, Piece>();
  const told = (piece: Piece): Piece => {
    if (!piece.sections.some(({ id }) => secrets.has(id))) return piece;
    const without = known.get(piece) ?? { ...piece, sections: piece.sections.filter(({ id }) => !secrets.has(id)) };
    known.set(piece, without);
    return without;
  };
  const books = here.books.map(({ book, pieces }) => ({ book, pieces: pieces.filter((one) => !stays(one)).map(told) }));
  // Nobody needs a lorebook that held nothing else.
  const empty = new Set(
    here.books.flatMap(({ book, pieces }) => (pieces.length > 0 && pieces.every(stays) ? [book.id] : [])),
  );
  return {
    ...here,
    roleplay: { ...here.roleplay, books: here.roleplay.books.filter((id) => !empty.has(id)) },
    pieces: new Map([...here.pieces].map(([id, piece]) => [id, told(piece)])),
    books: books.filter(({ book }) => !empty.has(book.id)),
    waiting: waiting.length,
  };
}

/** Says it without a name, because some are covered. */
export const thingsWaiting = (many: number): string =>
  many === 1 ? "1 thing that has not happened yet" : `${many} things that have not happened yet`;
