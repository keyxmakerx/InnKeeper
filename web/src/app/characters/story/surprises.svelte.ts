import type { Piece } from "../../../protocol/Piece";
import type { PieceLine } from "../../../ui/PieceList.svelte";
import { surpriseName, surpriseNumbers } from "../../chat/encounters";
import { partOf } from "./values";

/** Events that are marked as spoilers have no name on the page until the person wants to see it.
 * Not stored: each time the page opens they are covered. */
export class Surprises {
  looked = $state(false);
  private readonly numbers: ReadonlyMap<string, number>;

  constructor(lore: () => readonly Piece[]) {
    this.numbers = $derived(surpriseNumbers(lore().filter((piece) => partOf(piece) === "events")));
  }

  get count(): number {
    return this.numbers.size;
  }

  covers(id: string | undefined): boolean {
    return !this.looked && id !== undefined && this.numbers.has(id);
  }

  /** What stands for the name: the same as under “Events” while playing. */
  nameOf(piece: { id: string; name: string }): string {
    return this.covers(piece.id) ? surpriseName(this.numbers.get(piece.id)) : piece.name;
  }

  row(line: PieceLine): PieceLine {
    return this.covers(line.id) ? { ...line, name: this.nameOf(line), line: undefined, src: undefined } : line;
  }
}
