import type { Kind } from "../../protocol/Kind";
import type { Piece } from "../../protocol/Piece";
import type { Tie } from "../../protocol/Tie";
import type { Accent } from "../../ui/theme";
import type { Pictures } from "./pictures.svelte";
import { rowOf } from "./story/values";
import { isWhoeverPlays, leadsTo, type Sort, sortByWord, sortOf } from "./ties";

/** Somebody or something that a tie leads to. */
export interface Other {
  /** Undefined for whoever has no page here. */
  id?: string;
  name: string;
  /** What they are called for short. */
  short: string;
  line: string;
  sort: Sort;
  accent: Accent;
  src?: string;
  /** Who is played here, or whoever is. */
  you: boolean;
  age: number | null;
}

/** Everybody and everything that ties can lead to on a page. */
export interface Around {
  pieces: readonly Piece[];
  kinds: readonly Kind[];
  pictures: Pick<Pictures, "get" | "want">;
  /** Whom the person plays: in a story who it is there, elsewhere each of their personas. */
  yours: readonly string[];
  /** Only in a story: who is played now, to whom `{{user}}` leads. */
  player?: string;
  /** Has no name here until the person looks. */
  covers?: (id: string) => boolean;
}

export function otherOf(piece: Piece, { kinds, pictures, yours }: Around): Other {
  const { line, accent, src } = rowOf(piece, kinds, pictures.get(piece.picture));
  return {
    id: piece.id,
    name: piece.name || "No name",
    short: piece.voice?.called || piece.name || "No name",
    line: line ?? "",
    sort: sortOf(piece, kinds),
    accent,
    ...(src && { src }),
    you: yours.includes(piece.id),
    age: piece.age,
  };
}

/** Whom a tie leads to, by their page if it is here and by the name in the tie if not. */
export function otherIn(tie: Tie, around: Around, find: (id: string) => Piece | undefined): Other {
  const id = leadsTo(tie, around.player);
  const piece = id === undefined ? undefined : find(id);
  if (piece) return otherOf(piece, around);
  const you = isWhoeverPlays(tie);
  const name = you ? "Whoever you play" : tie.name || "Somebody";
  return { name, short: name, line: "", sort: you ? "people" : sortByWord(tie.what), accent: "gray", you, age: null };
}
