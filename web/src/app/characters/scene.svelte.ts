import { newPiece } from "../../engine";
import type { Book } from "../../protocol/Book";
import type { CastMember } from "../../protocol/CastMember";
import type { Collection } from "../../protocol/Collection";
import type { KindRef } from "../../protocol/KindRef";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { withoutPerson } from "./cast";
import { Editing, type Entries } from "./editing.svelte";
import { emptyBook } from "./records";

/**
 * A scene of the user's own with everybody and all lore in it, while its page is
 * open. Stories that began from it have a copy of what the scene itself says, and
 * keep that. Its people and lore are the originals, as in the collection.
 */
export class ScenePage extends Editing {
  readonly story = undefined;
  /** For as long as the page is open, as on that of a character. */
  readers = $state.raw<readonly ServiceRef[]>([]);

  readonly scene = $derived.by(() => {
    const held = this.records.get(this.id);
    return held?.collection === "scene" ? (held.content as Scene) : undefined;
  });
  /** Whoever does not open is counted in `unreadable`. */
  readonly cast = $derived.by(() =>
    (this.scene?.cast ?? []).flatMap((member) => {
      const piece = this.piece(member.piece);
      return piece ? [{ member, piece }] : [];
    }),
  );
  /** Whoever was deleted, but still has a place here. */
  gone = $state.raw<readonly string[]>([]);
  readonly empty = $derived((this.scene?.cast ?? []).flatMap(({ piece }) => (this.gone.includes(piece) && !this.piece(piece) ? [piece] : [])));
  /** Those of the scene, and those that come along with somebody in it. */
  readonly books = $derived.by(() => {
    const own = this.bookIds;
    const theirs = this.cast.flatMap(({ piece }) => piece.voice?.books ?? []);
    return [...new Set([...own, ...theirs])].flatMap((id) => {
      const held = this.records.get(id);
      if (held?.collection !== "lorebook") return [];
      const pieces = [...this.records.values()].filter(({ parent }) => parent === id).length;
      const by = this.cast.find(({ piece }) => piece.voice?.books.includes(id))?.piece;
      return [{ book: held.content as Book, pieces, own: own.includes(id), by }];
    });
  });
  readonly lore = $derived.by(() => {
    const books = new Set(this.books.map(({ book }) => book.id));
    return [...this.records.values()].flatMap(({ collection, parent, content }) =>
      collection === "lore" && books.has(parent!) ? [content as Piece] : [],
    );
  });

  get bookIds(): readonly string[] {
    return this.scene?.books ?? [];
  }

  allow(service: ServiceRef): void {
    if (!this.allows(service)) this.readers = [...this.readers, service];
  }

  protected fits(collection: Collection): boolean {
    return collection === "scene";
  }

  protected named(): string[] {
    return [...(this.scene?.cast ?? []).map(({ piece }) => piece), ...this.bookIds];
  }

  protected async gather(): Promise<void> {
    if (!this.scene) return;
    let unreadable = await this.bring(this.scene.cast.map(({ piece }) => piece));
    const theirs = this.cast.flatMap(({ piece }) => piece.voice?.books ?? []);
    for (const book of new Set([...this.bookIds, ...theirs])) {
      if (this.isClosed()) return;
      if (!this.records.has(book)) unreadable += await this.bringBook(book);
    }
    this.unreadable = unreadable;
    const lost = this.scene.cast.map(({ piece }) => piece).filter((id) => !this.records.has(id));
    const found = await Promise.all(lost.map((id) => this.data.get(id)));
    if (!this.isClosed()) this.gone = lost.filter((_, at) => !found[at]);
  }

  /** Takes out the places of all who were deleted. */
  clearEmpty(): void {
    if (!this.scene) return;
    const { cast, groups, openings } = this.empty.reduce((scene, id) => ({ ...scene, ...withoutPerson(scene, id) }), this.scene);
    this.edit("people", { cast, groups, openings });
  }

  edit(at: string, part: Partial<Scene>, typing = false): void {
    this.change(at, this.with(this.id, part), typing);
  }

  /** What this scene says about somebody in it, and not the piece itself. */
  editMember(id: string, at: string, part: Partial<CastMember>): void {
    if (!this.scene) return;
    this.edit(`${id}/${at}`, {
      cast: this.scene.cast.map((one) => (one.piece === id ? { ...one, ...part } : one)),
    });
  }

  /** Puts somebody in a group by its name, made if it is new. An empty one goes. */
  putInGroup(id: string, name: string): void {
    if (!this.scene) return;
    const wanted = name.trim();
    let { groups } = this.scene;
    let group = wanted ? groups.find((one) => one.name === wanted) : undefined;
    if (wanted && !group) {
      group = { id: crypto.randomUUID(), name: wanted };
      groups = [...groups, group];
    }
    const cast = this.scene.cast.map((one) => (one.piece === id ? { ...one, group: group?.id ?? null } : one));
    const used = new Set(cast.map((one) => one.group));
    this.edit(`${id}/group`, { cast, groups: groups.filter((one) => used.has(one.id)) });
  }

  /** Adds someone new. Returns the id. */
  addPerson(name: string, kind: KindRef = { built_in: "person" }): string {
    const piece = { ...newPiece(kind, this.kinds), name, for_story: true };
    this.unnamed.add(piece.id);
    this.change("people", [
      [piece.id, { collection: "character", parent: null, content: piece }],
      ...this.with(this.id, { cast: [...this.scene!.cast, inIt(piece.id)] }),
    ]);
    return piece.id;
  }

  /** Adds lore to the scene's first lorebook, made if it has none. */
  addLore(at: string, kind: KindRef, name: string): string {
    const piece = { ...newPiece(kind, this.kinds), name };
    this.unnamed.add(piece.id);
    const entries: Entries = [];
    let book = this.bookIds.find((id) => this.records.has(id));
    if (!book) {
      const content: Book = { ...emptyBook(), name: this.scene!.name || "Lore", for_story: true };
      book = content.id;
      entries.push(
        [book, { collection: "lorebook", parent: null, content }],
        ...this.with(this.id, { books: [...this.bookIds, book] }),
      );
    }
    entries.push([piece.id, { collection: "lore", parent: book, content: piece }]);
    this.change(at, entries);
    return piece.id;
  }

  /** Brings in characters or lorebooks that exist already. Says how many came. */
  async bringIn(collection: "character" | "lorebook", ids: readonly string[]): Promise<number> {
    const items = await Promise.all(ids.map((id) => this.data.get(id)));
    if (this.state !== "open" || !this.scene) return 0;
    const here = items.flatMap((item) => (item?.collection === collection && item.state === "open" ? [item.id] : []));
    if (collection === "character") {
      await this.bring(here);
      const have = this.scene.cast.map(({ piece }) => piece);
      const added = here.filter((id) => !have.includes(id) && this.records.has(id));
      if (added.length) this.edit("people", { cast: [...this.scene.cast, ...added.map(inIt)] });
    } else {
      const added = here.filter((id) => !this.bookIds.includes(id));
      if (added.length) this.edit("world", { books: [...this.bookIds, ...added] });
    }
    await this.inTurn(() => this.gather());
    await this.flush();
    if (!this.isClosed()) await this.count();
    return here.length;
  }

  /** Takes a character out of this scene only, and out of its ways to begin. */
  takeOut(id: string): void {
    if (this.scene) this.edit("people", withoutPerson(this.scene, id));
  }

  /** Takes a lorebook out of this scene only. */
  takeBookOut(id: string): void {
    this.edit("world", { books: this.bookIds.filter((one) => one !== id) });
  }
}

const inIt = (piece: string): CastMember => ({ piece, importance: null, group: null });
