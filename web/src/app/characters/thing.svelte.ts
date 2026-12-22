import { newPiece } from "../../engine";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { KindRef } from "../../protocol/KindRef";
import type { Piece } from "../../protocol/Piece";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { Editing } from "./editing.svelte";
import { emptyBook, type NewRecord } from "./records";

const FITS: readonly Collection[] = ["character", "persona", "lorebook", "lore"];

/**
 * A character, a persona or a lorebook outside of any story, while its page is
 * open. The page of an entry of lore is that of its lorebook.
 */
export class ThingPage extends Editing {
  readonly story = undefined;
  /** Whether the lore of the lorebook has been read. */
  private listed = false;
  /** For as long as the page is open: nothing here belongs to a story that could remember it. */
  readers = $state.raw<readonly ServiceRef[]>([]);

  readonly collection = $derived.by(() => this.records.get(this.id)?.collection);
  /** Undefined for a lorebook and for lore. */
  readonly person = $derived.by(() =>
    this.collection === "character" || this.collection === "persona" ? this.piece(this.id) : undefined,
  );
  readonly book = $derived.by(() => {
    const held = this.records.get(this.id);
    const id = held?.collection === "lore" ? held.parent! : this.id;
    const book = this.records.get(id);
    return book?.collection === "lorebook" ? (book.content as Book) : undefined;
  });
  readonly lore = $derived.by(() =>
    [...this.records.values()].flatMap(({ collection, content }) =>
      collection === "lore" ? [content as Piece] : [],
    ),
  );

  allow(service: ServiceRef): void {
    if (!this.allows(service)) this.readers = [...this.readers, service];
  }

  protected fits(collection: Collection): boolean {
    return FITS.includes(collection);
  }

  protected named(): string[] {
    return [];
  }

  protected async gather(): Promise<void> {
    const held = this.records.get(this.id);
    if (!held || this.person) return;
    const book = held.parent ?? this.id;
    // Once is enough: what is new in it later arrives by itself. Reading a long
    // one after every change would hold up saving.
    if (!this.listed) this.unreadable = await this.bringBook(book);
    this.listed = true;
  }

  editBook(at: string, part: Partial<Book>, typing = false): void {
    if (this.book) this.change(at, this.with(this.book.id, part), typing);
  }

  addLore(at: string, kind: KindRef, name: string): string {
    const content = { ...newPiece(kind, this.kinds), name };
    this.change(at, [[content.id, { collection: "lore", parent: this.book!.id, content }]]);
    return content.id;
  }
}

/** Somebody new for the collection, or a new lorebook. */
export function newThing(what: "character" | "lorebook"): NewRecord {
  if (what === "character") {
    const content = { ...newPiece({ built_in: "person" }, []), name: "New person" };
    return { id: content.id, collection: what, parent: null, content };
  }
  const content: Book = { ...emptyBook(), name: "New lorebook" };
  return { id: content.id, collection: what, parent: null, content };
}
