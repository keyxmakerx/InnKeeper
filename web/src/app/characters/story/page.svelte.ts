import { newPiece } from "../../../engine";
import type { Book } from "../../../protocol/Book";
import type { Collection } from "../../../protocol/Collection";
import type { KindRef } from "../../../protocol/KindRef";
import type { Piece } from "../../../protocol/Piece";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../../protocol/ServiceRef";
import type { Data } from "../../data";
import { Agreements, type Describe } from "../../together/agreed.svelte";
import { Editing, type Held } from "../editing.svelte";
import { emptyBook } from "../records";

/** One story with everything in it, while its page is open. */
export class StoryPage extends Editing {
  private readonly agreements: Agreements;

  /** `describe`: what the others in a shared story are told about an AI service. */
  constructor(data: Data, id: string, describe: Describe) {
    super(data, id);
    this.agreements = new Agreements(data, describe);
  }

  readonly story = $derived.by(
    () => this.records.get(this.id)?.content as SavedRoleplay | undefined,
  );
  /** In the order of the cast. */
  readonly cast = $derived(
    (this.story?.cast ?? []).flatMap((member) => {
      const piece = this.piece(member.piece);
      return piece ? [{ member, piece }] : [];
    }),
  );
  readonly personas = $derived(
    (this.story?.personas ?? []).flatMap(({ id, kind }) =>
      kind === "persona" ? (this.piece(id) ?? []) : [],
    ),
  );
  /** The lorebooks of the story, and those that come along with somebody in it. */
  readonly books = $derived.by(() => {
    const own = this.story?.books ?? [];
    const theirs = this.cast.flatMap(({ piece }) => piece.voice?.books ?? []);
    return [...new Set([...own, ...theirs])].flatMap((id) => {
      const held = this.records.get(id);
      if (held?.collection !== "lorebook") return [];
      const pieces = [...this.records.values()].filter(({ parent }) => parent === id).length;
      const by = this.cast.find(({ piece }) => piece.voice?.books.includes(id))?.piece;
      return [{ book: held.content as Book, pieces, own: own.includes(id), by }];
    });
  });
  // Lore of somebody who was taken out may still be loaded, for Undo.
  readonly lore = $derived.by(() => {
    const books = new Set(this.books.map(({ book }) => book.id));
    return [...this.records.values()].flatMap(({ collection, parent, content }) =>
      collection === "lore" && books.has(parent!) ? [content as Piece] : [],
    );
  });

  get readers(): readonly ServiceRef[] {
    return this.story ? this.agreements.readersOf(this.story) : [];
  }

  override get isShared(): boolean {
    return this.agreements.isShared(this.id);
  }

  override lookAgain(): Promise<void> {
    return this.agreements.read();
  }

  /** This story included, also when it is not counted yet. */
  storiesWith(id: string): number {
    return super.storiesWith(id) || 1;
  }

  protected fits(collection: Collection): boolean {
    return collection === "chat";
  }

  protected named(): string[] {
    if (!this.story) return [];
    const { cast, personas, books } = this.story;
    return [...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id), ...books];
  }

  protected async gather(): Promise<void> {
    await this.lookAgain();
    if (!this.story) return;
    const { cast, personas, books } = this.story;
    let unreadable = await this.bring([
      ...cast.map(({ piece }) => piece),
      ...personas.map(({ id }) => id),
    ]);
    if (this.isClosed()) return;
    const theirs = this.cast.flatMap(({ piece }) => piece.voice?.books ?? []);
    for (const book of new Set([...books, ...theirs])) {
      if (!this.records.has(book)) unreadable += await this.bringBook(book);
      if (this.isClosed()) return;
    }
    this.unreadable = unreadable;
  }

  /** Changes the story itself. */
  edit(at: string, part: Partial<SavedRoleplay>, typing = false): void {
    this.change(at, this.with(this.id, part), typing);
  }

  /**
   * Lets an AI service read this story. Not a step of Undo, because what was
   * sent stays sent. In a shared story the others are asked instead.
   */
  allow(service: ServiceRef): void {
    const held = this.records.get(this.id);
    if (this.state !== "open" || !held || this.allows(service)) return;
    if (this.isShared) return void this.agreements.ask(this.id, service);
    const { readers } = held.content as SavedRoleplay;
    const entries = this.with(this.id, { readers: [...readers, service] });
    this.rewrite(this.id, held.content, entries[0]![1].content);
    this.set(entries);
    this.changed([this.id], false);
  }
  /** Changes a piece everywhere it is used, and how this story uses it. */
  editPiece(
    id: string,
    at: string,
    part: Partial<Piece>,
    typing = false,
    story: Partial<SavedRoleplay> = {},
  ): void {
    const entries = this.with(id, part);
    if (Object.keys(story).length) entries.push(...this.with(this.id, story));
    this.change(at, entries, typing);
  }

  /** Adds someone new, who is on stage. Returns the id. */
  addPerson(name: string, kind: KindRef = { built_in: "person" }): string {
    const piece = { ...newPiece(kind, this.kinds), name };
    const cast = [onStage(piece.id), ...this.story!.cast];
    this.change("people", [
      [piece.id, { collection: "character", parent: null, content: piece }],
      ...this.with(this.id, { cast }),
    ]);
    return piece.id;
  }

  /** Brings in characters or lorebooks that exist already. Says how many came. */
  async bringIn(collection: "character" | "lorebook", ids: readonly string[]): Promise<number> {
    const items = await Promise.all(ids.map((id) => this.data.get(id)));
    if (this.state !== "open" || !this.story) return 0;
    const here = items.flatMap((item) => {
      if (item?.collection !== collection) return [];
      // `gather` brings a lorebook together with its lore.
      if (collection === "lorebook") return item.state === "open" ? [item.id] : [];
      return this.records.has(item.id) || this.take(item) ? [item.id] : [];
    });
    const { cast, books } = this.story;
    const add = (have: readonly string[]) => here.filter((id) => !have.includes(id));
    if (collection === "character") {
      const added = add(cast.map(({ piece }) => piece)).map(onStage);
      if (added.length) this.edit("people", { cast: [...added, ...cast] });
    } else {
      const added = add(books);
      if (added.length) this.edit("world", { books: [...books, ...added] });
    }
    await this.inTurn(() => this.gather());
    await this.flush();
    if (!this.isClosed()) await this.count();
    return here.length;
  }

  /** Whether the user plays, or has played, this character here. */
  isPlayed(id: string): boolean {
    return this.story?.personas.some((one) => one.id === id) ?? false;
  }

  /** Takes a character out of this story only. Their messages stay. */
  takeOut(id: string): void {
    const story = this.story;
    if (!story || this.isPlayed(id)) return;
    this.edit("people", {
      cast: story.cast.filter(({ piece }) => piece !== id),
      openings: story.openings.map((one) => ({
        ...one,
        speaker: one.speaker === id ? null : one.speaker,
        stage: one.stage.filter((piece) => piece !== id),
      })),
      adjusted: story.adjusted.filter(({ piece }) => piece !== id),
    });
  }

  /** Takes a lorebook out of this story only. */
  takeBookOut(id: string): void {
    if (this.story) this.edit("world", { books: this.story.books.filter((one) => one !== id) });
  }

  /** Adds lore to the story's first lorebook, made if it has none. */
  addLore(at: string, kind: KindRef, name: string): string {
    const piece = { ...newPiece(kind, this.kinds), name };
    const entries: [string, Held][] = [];
    let book = this.story!.books.find((id) => this.records.has(id));
    if (!book) {
      const content: Book = { ...emptyBook(), name: this.story!.name || "Lore" };
      book = content.id;
      entries.push(
        [book, { collection: "lorebook", parent: null, content }],
        ...this.with(this.id, { books: [...this.story!.books, book] }),
      );
    }
    entries.push([piece.id, { collection: "lore", parent: book, content: piece }]);
    this.change(at, entries);
    return piece.id;
  }

  /**
   * Gives this story a character of its own, apart from the other stories.
   * Only before the first message: messages name the character they are from.
   */
  ownCopy(id: string): string {
    const held = this.records.get(id)!;
    const copy = crypto.randomUUID();
    // Wherever the story names them: the cast, the ways in, whom the user plays.
    const story = JSON.parse(JSON.stringify(this.story), (_, value: unknown) =>
      value === id ? copy : value,
    ) as SavedRoleplay;
    this.change(`${id}/own`, [
      // A picture belongs to one record, so the copy starts without.
      [copy, { ...held, content: { ...(held.content as Piece), id: copy, picture: null } }],
      ...this.with(this.id, story),
    ]);
    const picture = (held.content as Piece).picture;
    if (picture) {
      this.data
        .loadPicture(picture)
        .then((bytes) => this.savePicture(copy, bytes))
        // It can be chosen again.
        .catch(() => {});
    }
    return copy;
  }
}

const onStage = (piece: string): SavedRoleplay["cast"][number] => ({
  piece,
  place: "stage",
  muted: false,
  group: null,
  voice: { model: null, length: null, settings: {} },
});
