/** Characters and lorebooks to and from files that other programs read. */
import {
  bookFromLorebook,
  bookToLorebook,
  cardToJson,
  cardToPng,
  characterFromCard,
  characterToCard,
  checkBook,
  checkPiece,
  EngineError,
  importCard,
  importLorebook,
  lorebookToJson,
  showsEverything,
} from "../../../engine";
import type { ImportedBook } from "../../../engine/types/ImportedBook";
import type { Piece } from "../../../protocol/Piece";
import type { NewRecord } from "../records";

export interface Brought {
  /** What a list shows afterwards. */
  name: string;
  what: "character" | "lorebook";
  records: NewRecord[];
  /** How many entries of lore came along. */
  lore: number;
  /** A card in a picture brings its portrait, for the record with this id. */
  portrait?: { record: string; file: Blob };
  /** Some text holds characters that nobody can see. */
  hidden: boolean;
}

/** Why a file was not taken, as a code. */
export class FileProblem extends Error {}

/** Far more than any card. Reading a video would only freeze the page. */
const LARGEST = 64 << 20;

/** Whether any text holds characters that nobody can see. Looks at every one,
    so that a field added later cannot be forgotten. */
function hides(value: unknown): boolean {
  if (typeof value === "string") return !showsEverything(value);
  if (typeof value !== "object" || value === null) return false;
  // `kept` is never sent to an AI.
  return Object.entries(value).some(([field, inside]) => field !== "kept" && hides(inside));
}

const bookRecords = ({ book, pieces }: ImportedBook): NewRecord[] => [
  { id: book.id, collection: "lorebook", parent: null, content: book },
  ...pieces.map((piece) => ({
    id: piece.id,
    collection: "lore" as const,
    parent: book.id,
    content: piece,
  })),
];

function check({ book, pieces }: ImportedBook): void {
  checkBook(book);
  pieces.forEach(checkPiece);
}

const isPng = (bytes: Uint8Array) => bytes[0] === 0x89;

/** Reads one file into records for the caller to save. Throws `FileProblem`. */
export async function readFile(file: File): Promise<Brought> {
  if (file.size > LARGEST) throw new FileProblem("too_big");
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return readCard(bytes) ?? readBook(bytes, file.name.replace(/\.[^.]*$/, ""));
  } catch (error) {
    if (error instanceof EngineError) throw new FileProblem(error.message);
    throw error;
  }
}

/** Undefined if it is not a card, but could be a lorebook. */
function readCard(bytes: Uint8Array): Brought | undefined {
  let card;
  try {
    card = importCard(bytes).card;
  } catch (error) {
    if (error instanceof EngineError && error.problem === "not_a_card") return undefined;
    throw error;
  }
  const { piece, book } = characterFromCard(card, true);
  if (!piece.name.trim()) piece.name = "No name";
  piece.made = Date.now();
  checkPiece(piece);
  if (book) check(book);
  return {
    name: piece.name,
    what: "character",
    records: [
      ...(book ? bookRecords(book) : []),
      { id: piece.id, collection: "character", parent: null, content: piece },
    ],
    lore: book?.pieces.length ?? 0,
    portrait: isPng(bytes)
      ? { record: piece.id, file: new Blob([bytes as BlobPart]) }
      : undefined,
    hidden: hides([piece, book]),
  };
}

function readBook(bytes: Uint8Array, name: string): Brought {
  const imported = bookFromLorebook(importLorebook(bytes), name || "Lorebook", true);
  check(imported);
  return {
    name: imported.book.name,
    what: "lorebook",
    records: bookRecords(imported),
    lore: imported.pieces.length,
    hidden: hides(imported),
  };
}

export interface Written {
  file: Blob;
  name: string;
  /** Ids of sections that are not in the file. */
  leftOut: string[];
  /** Ids of ties to somebody who is not in the file, which are not in it either. */
  tiesLeftOut: string[];
  /** Ids of sections and ties that only InnKeeper finds in it. */
  onlyHere: string[];
}

/** A name that every system takes. */
export const fileName = (name: string, end: string) =>
  `${name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 80) || "export"}.${end}`;

/** The same without some sections and ties, as a copy to write into a file. */
export const without = (piece: Piece, ids: readonly string[]): Piece => ({
  ...piece,
  sections: piece.sections.filter(({ id }) => !ids.includes(id)),
  ...(piece.ties && { ties: piece.ties.filter(({ id }) => !ids.includes(id)) }),
});

/** `picture` is a PNG to put the card in. `include`: see `characterToCard`. */
export function writeCharacter(
  piece: Piece,
  book: ImportedBook | undefined,
  include: string[],
  picture?: Uint8Array,
): Written {
  const { card, left_out, ties_left_out, only_here } = characterToCard(piece, book, include);
  const file = picture
    ? new Blob([cardToPng(card, picture) as BlobPart], { type: "image/png" })
    : new Blob([cardToJson(card) as BlobPart], { type: "application/json" });
  const name = fileName(piece.name, picture ? "png" : "json");
  return { file, name, leftOut: left_out, tiesLeftOut: ties_left_out, onlyHere: only_here };
}

export function writeBook(book: ImportedBook, include: string[]): Written {
  const { lorebook, left_out, ties_left_out, only_here } = bookToLorebook(book, include);
  return {
    file: new Blob([lorebookToJson(lorebook) as BlobPart], { type: "application/json" }),
    name: fileName(book.book.name, "json"),
    leftOut: left_out,
    tiesLeftOut: ties_left_out,
    onlyHere: only_here,
  };
}

export function download({ file, name }: Written): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser has taken it by then.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
