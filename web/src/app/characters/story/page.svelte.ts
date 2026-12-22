import { SvelteSet } from "svelte/reactivity";
import {
  checkBook,
  checkPiece,
  EngineError,
  newPiece,
  openBook,
  openPiece,
} from "../../../engine";
import { openRoleplay, SavedError, saveRoleplay } from "../../../engine/saved";
import type { Book } from "../../../protocol/Book";
import type { Collection } from "../../../protocol/Collection";
import type { Kind } from "../../../protocol/Kind";
import type { KindRef } from "../../../protocol/KindRef";
import type { Piece } from "../../../protocol/Piece";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../../protocol/ServiceRef";
import { History } from "../../../ui/history.svelte.ts";
import { sameService } from "../../ai";
import type { Change, Conflict, Data, Item } from "../../data";
import { Kinds } from "../kinds/kinds.svelte";
import { merge, same } from "./merge";

type Content = SavedRoleplay | Piece | Book;
type Held = { collection: Collection; parent: string | null; content: Content };
type Records = ReadonlyMap<string, Held>;
/** What each record was before a change. Undefined if it is new. */
type Before = ReadonlyMap<string, Held | undefined>;

type State =
  | "opening"
  | "open"
  /** The vault locked or another tab signed out. Everything has been let go. */
  | "closed"
  | "gone"
  /** Not on this device, and the server could not be asked. */
  | "absent"
  /** Written by a newer InnKeeper. Reloading the page helps. */
  | "newer"
  | "damaged";

/** What others point to is saved first. */
const ORDER: readonly Collection[] = ["lorebook", "lore", "character", "persona", "chat"];
/** Typing is saved after a short rest, and anything else at once. */
const REST_MS = 500;

/** Fills in what an older record leaves out. Throws if a newer one is read. */
function opened(collection: Collection, content: unknown): Content {
  if (collection === "chat") return openRoleplay(JSON.stringify(content));
  return collection === "lorebook" ? openBook(content) : openPiece(content);
}

/** Why it cannot be saved as it is, in a code. */
function refusal({ collection, content }: Held): string | undefined {
  try {
    if (collection === "chat") saveRoleplay(content as SavedRoleplay);
    else if (collection === "lorebook") checkBook(content as Book);
    else checkPiece(content as Piece);
  } catch (error) {
    if (error instanceof EngineError || error instanceof SavedError) return error.message;
    throw error;
  }
}

/**
 * One story with everything in it, while its page is open. Every change shows at
 * once, is saved by itself and can be undone.
 */
export class StoryPage {
  state = $state<State>("opening");
  /** The user's own kinds, also while they are changed. */
  readonly own: Kinds;
  /** Records changed here and elsewhere, until the user picks a side. */
  conflicts = $state.raw<readonly Conflict[]>([]);
  /** Records of this story that do not open. */
  unreadable = $state(0);
  /** Why a record is not saved, by its id. */
  refused = $state.raw<ReadonlyMap<string, string>>(new Map());
  /** The browser would not store the last change. */
  failed = $state(false);

  private records = $state.raw<Records>(new Map());
  private history = $state.raw(new History<Before>());
  /** Changed here, and not on the server yet. */
  private readonly unsent = new SvelteSet<string>();
  /** As the store has them. */
  private stored = new Map<string, Content>();
  /** Not in the store yet. */
  private readonly dirty = new Set<string>();
  /** Taken back with Undo. Only these are ever deleted. */
  private readonly undone = new Set<string>();
  /** How many stories use a character or a lorebook, by its id. */
  private uses = $state.raw<ReadonlyMap<string, number>>(new Map());

  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unsubscribe: () => void;

  readonly id: string;

  constructor(
    private readonly data: Data,
    id: string,
  ) {
    this.id = id;
    this.own = new Kinds(data);
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
  }

  // What is on the page

  get kinds(): readonly Kind[] {
    return this.own.all;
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
  /** Where the last change was made, for `UndoButton`. */
  get changedAt(): string | undefined {
    return this.history.at;
  }

  piece(id: string): Piece | undefined {
    const held = this.records.get(id);
    return held && held.collection !== "chat" && held.collection !== "lorebook"
      ? (held.content as Piece)
      : undefined;
  }

  /** Whether the server lacks a change to this record, or to any. */
  waiting(id?: string): boolean {
    return id === undefined ? this.unsent.size > 0 : this.unsent.has(id);
  }

  /** Whether something is only on the page, and lost if the page goes now. */
  isAtRisk(): boolean {
    return !this.isClosed() && this.dirty.size > 0;
  }

  /** How many stories use a piece, this one included. */
  storiesWith(id: string): number {
    const held = this.records.get(id);
    return this.uses.get(held?.collection === "lore" ? held.parent! : id) ?? 1;
  }

  // Opening and closing

  async open(): Promise<void> {
    if (this.data.problem === "closed") return this.close();
    try {
      await this.inTurn(() => this.load());
    } catch (error) {
      // The store closed on the way.
      if (this.isClosed()) return;
      if (!(error instanceof SavedError)) throw error;
      this.state = "newer";
    }
  }

  private async load(): Promise<void> {
    let item = await this.data.get(this.id);
    let asked = true;
    if (!item) {
      // A new device may not have it yet.
      asked = await this.data.sync().then(
        () => true,
        () => false,
      );
      item = await this.data.get(this.id);
    }
    if (this.isClosed()) return;
    if (!item) return void (this.state = asked ? "gone" : "absent");
    if (item.state !== "open") {
      return void (this.state = item.state === "newer" ? "newer" : "damaged");
    }
    await this.own.load();
    if (this.isClosed()) return;
    this.take(item);
    await this.gather();
    await this.count();
    await this.look();
    if (!this.isClosed()) this.state = "open";
  }

  /** Lets go of everything. Also call it when the page goes away. */
  close(): void {
    if (this.isClosed()) return;
    // What was typed last. Too late if the vault has locked.
    void this.flush().finally(() => this.stored.clear());
    this.state = "closed";
    this.unsubscribe();
    this.records = new Map();
    this.history = new History();
    this.own.close();
    this.conflicts = [];
    this.refused = new Map();
  }

  private isClosed(): boolean {
    return this.state === "closed";
  }

  /** Puts a record from the store on the page. Says whether it could be read. */
  private take(item: Item): boolean {
    const { id, collection, parent, synced } = item;
    const content =
      item.state === "open" ? attempt((saved) => opened(collection, saved), item.content) : undefined;
    if (!content) return false;
    this.stored.set(id, content);
    this.set([[id, { collection, parent, content }]]);
    if (synced) this.unsent.delete(id);
    else this.unsent.add(id);
    return true;
  }

  /** Loads what the story names and is not on the page yet. */
  private async gather(): Promise<void> {
    if (!this.story) return;
    let unreadable = 0;
    const missing = async (ids: Iterable<string>) => {
      const items = await Promise.all(
        [...ids].filter((id) => !this.records.has(id)).map((id) => this.data.get(id)),
      );
      if (this.isClosed()) return;
      for (const item of items) if (item && !this.take(item)) unreadable++;
    };
    const { cast, personas, books } = this.story;
    await missing([...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)]);
    if (this.isClosed()) return;
    const theirs = this.cast.flatMap(({ piece }) => piece.voice?.books ?? []);
    for (const book of new Set([...books, ...theirs])) {
      if (this.records.has(book)) continue;
      await missing([book]);
      const lore = await this.data.list("lore", book);
      if (this.isClosed()) return;
      for (const item of lore) if (!this.records.has(item.id) && !this.take(item)) unreadable++;
    }
    this.unreadable = unreadable;
  }

  /** Counts the stories that use each character and lorebook. */
  private async count(): Promise<void> {
    const [chats, characters] = await Promise.all([
      this.data.list<SavedRoleplay>("chat"),
      this.data.list<Piece>("character"),
    ]);
    if (this.isClosed()) return;
    const books = new Map(
      characters.flatMap((one) =>
        one.state === "open" ? [[one.id, one.content.voice?.books ?? []] as const] : [],
      ),
    );
    const uses = new Map<string, number>();
    for (const chat of chats) {
      if (chat.state !== "open") continue;
      const { cast = [], books: own = [], personas = [] } = chat.content;
      const people = [...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)];
      const used = new Set([...people, ...own, ...people.flatMap((id) => books.get(id) ?? [])]);
      for (const id of used) uses.set(id, (uses.get(id) ?? 0) + 1);
    }
    this.uses = uses;
  }

  private async look(): Promise<void> {
    const all = await this.data.conflicts();
    if (!this.isClosed()) this.conflicts = all.filter(({ id }) => this.records.has(id));
  }

  // Changes from elsewhere

  private heard(changes: readonly Change[]): void {
    if (this.data.problem === "closed") return this.close();
    const missing = this.state === "gone" || this.state === "absent";
    if (missing && changes.some(({ id }) => id === this.id)) return void this.open();
    if (this.state !== "open" || !this.story) return;
    const { cast, personas, books } = this.story;
    const named = new Set([
      ...cast.map(({ piece }) => piece),
      ...personas.map(({ id }) => id),
      ...books,
      ...this.records.keys(),
    ]);
    const ours = changes.filter(
      ({ id, parent }) => named.has(id) || (parent !== null && named.has(parent)),
    );
    // Messages of this story are below it, and are not on this page.
    const ids = new Set(ours.flatMap(({ id, collection }) => (collection === "message" ? [] : [id])));
    for (const id of this.unsent) ids.add(id);
    if (!ids.size) return;
    this.inTurn(() => this.refresh(ids)).catch((error: unknown) => {
      if (!this.isClosed()) throw error;
    });
  }

  private async refresh(ids: Iterable<string>): Promise<void> {
    for (const id of ids) {
      const item = await this.data.get(id);
      if (this.isClosed()) return;
      // Saving puts the two together.
      if (this.dirty.has(id)) continue;
      if (!item) {
        this.unsent.delete(id);
        if (!this.records.has(id)) continue;
        if (id === this.id) return void (this.state = "gone");
        this.stored.delete(id);
        this.set([[id, undefined]]);
        this.history = new History();
        continue;
      }
      // `gather` brings a lorebook together with its lore.
      if (item.collection === "lorebook" && !this.records.has(id)) continue;
      const before = this.records.get(id)?.content;
      const content =
        item.state === "open" ? attempt((it) => opened(item.collection, it), item.content) : undefined;
      if (content && before && same(before, content)) {
        if (item.synced) this.unsent.delete(id);
        continue;
      }
      if (this.take(item) && before) this.rewrite(id, before, this.records.get(id)!.content);
    }
    await this.gather();
    await this.look();
  }

  // Changes made here

  private set(entries: Iterable<readonly [string, Held | undefined]>): void {
    const records = new Map(this.records);
    for (const [id, held] of entries) {
      if (held) records.set(id, held);
      else records.delete(id);
    }
    this.records = records;
  }

  /**
   * Puts a change from elsewhere into what Undo goes back to, so that Undo
   * takes back only what was done here.
   */
  private rewrite(id: string, from: Content, to: Content): void {
    this.history.rewrite((before) => {
      const held = before.get(id);
      if (!held) return before;
      return new Map(before).set(id, { ...held, content: merge(from, held.content, to) });
    });
  }

  /** `at` is where on the page, for Undo. Typing in one place is one change. */
  private change(at: string, entries: [string, Held][], typing = false): void {
    if (this.state !== "open") return;
    this.history.add(at, new Map(entries.map(([id]) => [id, this.records.get(id)])), typing);
    this.set(entries);
    this.changed(
      entries.map(([id]) => id),
      typing,
    );
  }

  private changed(ids: string[], typing: boolean): void {
    for (const id of ids) {
      this.dirty.add(id);
      this.unsent.add(id);
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), typing ? REST_MS : 0);
  }

  private with(id: string, part: Partial<Content>): [string, Held][] {
    const held = this.records.get(id);
    return held ? [[id, { ...held, content: { ...held.content, ...part } as Content }]] : [];
  }

  /** Changes the story itself. */
  edit(at: string, part: Partial<SavedRoleplay>, typing = false): void {
    this.change(at, this.with(this.id, part), typing);
  }

  /**
   * Lets an AI service read this story. Not a step of Undo, because what was
   * sent stays sent.
   */
  allow(service: ServiceRef): void {
    const held = this.records.get(this.id);
    if (this.state !== "open" || !held || this.allows(service)) return;
    const { readers } = held.content as SavedRoleplay;
    const entries = this.with(this.id, { readers: [...readers, service] });
    this.rewrite(this.id, held.content, entries[0]![1].content);
    this.set(entries);
    this.changed([this.id], false);
  }

  allows(service: ServiceRef): boolean {
    return this.story?.readers.some((one) => sameService(one, service)) ?? false;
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

  undo(): void {
    const before = this.history.undo();
    if (!before) return;
    this.set(before);
    for (const [id, held] of before) if (!held) this.undone.add(id);
    this.changed([...before.keys()], false);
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
      book = crypto.randomUUID();
      const content: Book = {
        id: book,
        name: this.story!.name || "Lore",
        summary: "",
        picture: null,
        tags: [],
        creator: "",
        look_back: null,
        kept: {},
        drafted_from_private: false,
      };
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

  /** Uploads a picture and puts it on the story or a piece. Needs a connection. */
  async savePicture(id: string, bytes: Uint8Array): Promise<void> {
    await this.flush();
    const picture = await this.data.savePicture(id, bytes);
    this.change(id === this.id ? "front" : `${id}/picture`, this.with(id, { picture }));
  }

  async settle(conflict: Conflict, side: "mine" | "theirs"): Promise<void> {
    await this.flush();
    await this.data.pick(conflict.id, side);
    await this.inTurn(() => this.refresh([conflict.id]));
  }

  // Saving

  /** One after another, so that none works with old content. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Puts all changes in the store now. Whether it could is in `failed`. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    // As it is now, because closing empties the page.
    const [records, changed] = [this.records, [...this.dirty]];
    return this.inTurn(async () => {
      try {
        await this.write(records, changed);
        this.failed = false;
      } catch {
        // The changes stay on the page, and go with the next one.
        this.failed = !this.isClosed();
      }
    });
  }

  private async write(records: Records, changed: readonly string[]): Promise<void> {
    const refused = new Map(this.refused);
    const drafts: [string, Held][] = [];
    const removed: string[] = [];
    for (const id of changed) {
      refused.delete(id);
      let held = records.get(id);
      const base = this.stored.get(id);
      if (!held) {
        // One that arrived since is not removed: the next turn saves it.
        if (this.undone.has(id)) removed.push(id);
        continue;
      }
      const item = base && (await this.data.get(id));
      if (item?.state === "open") {
        // The chat in another tab may have saved the story since.
        const theirs = opened(held.collection, item.content);
        if (!same(theirs, base)) {
          held = { ...held, content: merge(base!, held.content, theirs) };
        }
      }
      const reason = refusal(held);
      if (reason) refused.set(id, reason);
      else drafts.push([id, held]);
    }
    drafts.sort(([, a], [, b]) => ORDER.indexOf(a.collection) - ORDER.indexOf(b.collection));
    if (drafts.length) await this.data.saveAll(drafts.map(([id, held]) => ({ id, ...held })));
    for (const id of removed) if (this.stored.has(id)) await this.data.remove(id);
    if (this.isClosed()) return;
    this.refused = refused;
    for (const [id, held] of drafts) {
      this.stored.set(id, held.content);
      const now = this.records.get(id);
      const sent = records.get(id)!;
      if (held !== sent) this.rewrite(id, sent.content, held.content);
      if (now === sent) {
        this.dirty.delete(id);
        if (held !== sent) this.set([[id, held]]);
      } else if (now && held !== sent) {
        // Typed meanwhile: keep that, on top of what came from elsewhere.
        this.set([[id, { ...now, content: merge(sent.content, now.content, held.content) }]]);
      }
    }
    for (const id of removed) {
      this.stored.delete(id);
      this.undone.delete(id);
      if (!this.records.has(id)) this.dirty.delete(id);
      this.unsent.delete(id);
    }
  }
}

const onStage = (piece: string): SavedRoleplay["cast"][number] => ({
  piece,
  place: "stage",
  muted: false,
  group: null,
  voice: { model: null, length: null, settings: {} },
});

/** Undefined if a newer version of the app wrote it. */
function attempt<T>(open: (saved: unknown) => T, saved: unknown): T | undefined {
  try {
    return open(saved);
  } catch (error) {
    if (error instanceof EngineError || error instanceof SavedError) return undefined;
    throw error;
  }
}
