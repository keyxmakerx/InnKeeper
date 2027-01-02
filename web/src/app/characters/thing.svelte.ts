import { newPiece, openBook, openPiece } from "../../engine";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { KindRef } from "../../protocol/KindRef";
import type { Piece } from "../../protocol/Piece";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { Editing } from "./editing.svelte";
import { newPersona } from "./personas";
import { emptyBook, type NewRecord } from "./records";
import { same } from "./story/merge";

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
  /** Not what only a tie leads to, which is in another lorebook. */
  readonly lore = $derived.by(() =>
    [...this.records.values()].flatMap(({ collection, parent, content }) =>
      collection === "lore" && parent === this.book?.id ? [content as Piece] : [],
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

  /**
   * Closes the page for good. Something new in which nothing was written goes
   * with it, or the collection would fill up with empty ones. `goesOn` says that the
   * user goes to another page of the same thing, for which it has to stay.
   */
  async leave(goesOn = false): Promise<void> {
    const empty = !goesOn && this.isUntouched();
    const isBook = this.collection === "lorebook";
    const saved = this.flush();
    this.close();
    await saved;
    if (!empty) return;
    const remove = async () => {
      const characters = isBook ? await this.data.list<Piece>("character") : [];
      const isUsed = characters.some(
        (one) => one.state !== "open" || one.content.voice?.books.includes(this.id),
      );
      if (!isUsed) await this.data.remove(this.id);
    };
    // An empty one that stays does no harm.
    await this.inTurn(remove).catch(() => undefined);
  }

  override isUnnamed(id: string): boolean {
    // Whoever is made in the collection has a page of their own.
    return super.isUnnamed(id) || (id === this.id && this.isUntouched());
  }

  private isUntouched(): boolean {
    const { collection } = this;
    if (this.state !== "open" || collection === "lore" || this.conflicts.length) return false;
    if (this.usesOf(this.id) || this.lore.length || this.unreadable) return false;
    const now = this.person ?? this.book;
    // Opened too, so that both have their fields in the same order.
    const fresh = this.book
      ? openBook(newThing("lorebook").content)
      : openPiece(collection === "persona" ? newPlayed() : newThing("character").content);
    return !!now && same(withoutIds(now), withoutIds(fresh));
  }

  editBook(at: string, part: Partial<Book>, typing = false): void {
    if (this.book) this.change(at, this.with(this.book.id, part), typing);
  }

  addLore(at: string, kind: KindRef, name: string): string {
    const content = { ...newPiece(kind, this.kinds), name };
    this.unnamed.add(content.id);
    this.change(at, [[content.id, { collection: "lore", parent: this.book!.id, content }]]);
    return content.id;
  }
}

/** Whom the user plays, before anything is known of them. */
export const newPlayed = () => newPersona("New person", "");

/** The same for everything made anew, whatever its ids. */
const withoutIds = (content: Piece | Book) => ({
  ...content,
  id: "",
  made: 0,
  ...("sections" in content ? { sections: content.sections.map((one) => ({ ...one, id: "" })) } : {}),
});

/** Somebody new for the collection, or a new lorebook. */
export function newThing(what: "character" | "lorebook"): NewRecord {
  if (what === "character") {
    const content = { ...newPiece({ built_in: "person" }, []), name: "New person", made: Date.now() };
    return { id: content.id, collection: what, parent: null, content };
  }
  const content: Book = { ...emptyBook(), name: "New lorebook" };
  return { id: content.id, collection: what, parent: null, content };
}
