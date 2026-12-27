import { EngineError, openBook, openPiece } from "../../../engine";
import type { ImportedBook } from "../../../engine/types/ImportedBook";
import type { Book } from "../../../protocol/Book";
import type { Collection } from "../../../protocol/Collection";
import type { Piece } from "../../../protocol/Piece";
import type { Scene } from "../../../protocol/Scene";
import type { Change, Data, Item } from "../../data";
import { type Home, homesOf } from "../homes";
import { whatStoriesUse } from "../using";

type Held = { collection: Collection; parent: string | null; content: Piece | Book | Scene };

const SHOWN: readonly Collection[] = ["character", "persona", "lorebook", "lore", "scene"];

const byName = (one: { name: string }, two: { name: string }) => 
  one.name.localeCompare(two.name, undefined, { numeric: true });

/** What a story or a scene uses can change with each of these. */
const HOLDING: readonly Collection[] = ["chat", "own", "scene", "character", "persona"];

/** Everything of the user's own, while the collection is on screen. */
export class Shelf {
  opening = $state(true);
  /** How many records do not open. */
  unreadable = $state(0);
  private records = $state.raw<ReadonlyMap<string, Held>>(new Map());
  /** The stories and scenes that use it, once `follow` was called and has looked. */
  homes = $state.raw<readonly Home[]>();
  private readonly closed = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unsubscribe: () => void;
  private gone = false;
  private following = false;
  private looking = false;
  private again = false;

  constructor(private readonly data: Data) {
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
  }

  readonly characters = $derived.by(() => this.all<Piece>("character").sort(byName));
  /** Whom the user plays. */
  readonly personas = $derived.by(() => this.all<Piece>("persona").sort(byName));
  readonly books = $derived.by(() => this.all<Book>("lorebook").sort(byName));
  readonly scenes = $derived.by(() => this.all<Scene>("scene").sort(byName));
  readonly lore = $derived.by(() => this.all<Piece>("lore").sort(byName));

  private all<T>(wanted: Collection): T[] {
    return [...this.records.values()].flatMap(({ collection, content }) =>
      collection === wanted ? [content as T] : [],
    );
  }

  get<T extends Piece | Book | Scene>(id: string): T | undefined {
    return this.records.get(id)?.content as T | undefined;
  }

  /** The lorebook that a piece of lore is in. */
  bookOf(lore: string): Book | undefined {
    const parent = this.records.get(lore)?.parent;
    return parent ? this.get<Book>(parent) : undefined;
  }

  /** A lorebook with its pieces. */
  whole(id: string): ImportedBook | undefined {
    if (this.records.get(id)?.collection !== "lorebook") return undefined;
    const book = this.get<Book>(id)!;
    const pieces = [...this.records.values()].flatMap((one) =>
      one.parent === id ? [one.content as Piece] : [],
    );
    return { book, pieces };
  }

  async open(): Promise<void> {
    await this.inTurn(async () => {
      const lists = await Promise.all(
        (["character", "persona", "lorebook", "scene"] as const).map((one) => this.data.list(one)),
      );
      const items = lists.flat();
      const books = items.filter((item) => item.collection === "lorebook");
      const lore = await Promise.all(books.map(({ id }) => this.data.list("lore", id)));
      this.take([...items, ...lore.flat()]);
      this.opening = false;
    });
  }

  close(): void {
    this.gone = true;
    this.unsubscribe();
    this.records = new Map();
    this.homes = [];
  }

  /** Also says from now on which story or scene uses what. */
  async follow(): Promise<void> {
    this.following = true;
    this.again = true;
    if (this.looking) return;
    this.looking = true;
    try {
      while (this.again && !this.gone) {
        this.again = false;
        const homes = await homesOf(this.data);
        if (!this.gone) this.homes = homes;
      }
    } catch (error) {
      if (this.data.problem !== "closed" && !this.gone) throw error;
    } finally {
      this.looking = false;
    }
  }

  /** How many stories use a character or a lorebook. */
  async uses(id: string): Promise<number> {
    return (await whatStoriesUse(this.data)).filter(({ uses }) => uses.has(id)).length;
  }

  private heard(changes: readonly Change[]): void {
    if (this.data.problem === "closed") return this.close();
    if (this.following && changes.some(({ collection }) => HOLDING.includes(collection))) void this.follow();
    const ids = new Set(changes.flatMap(({ id, collection }) => (SHOWN.includes(collection) ? [id] : [])));
    if (!ids.size) return;
    void this.inTurn(async () => {
      const found = await Promise.all([...ids].map(async (id) => [id, await this.data.get(id)] as const));
      this.take(
        found.flatMap(([, item]) => item ?? []),
        found.flatMap(([id, item]) => (item ? [] : [id])),
      );
    });
  }

  private take(items: readonly Item[], removed: readonly string[] = []): void {
    if (this.gone) return;
    const records = new Map(this.records);
    for (const id of removed) {
      records.delete(id);
      this.closed.delete(id);
      // Lore goes with its lorebook.
      for (const [lore, { parent }] of records) if (parent === id) records.delete(lore);
    }
    for (const item of items) {
      const content = item.state === "open" ? opened(item) : undefined;
      if (content) {
        const { id, collection, parent } = item;
        records.set(id, { collection, parent, content });
        this.closed.delete(id);
      } else this.closed.add(item.id);
    }
    this.records = records;
    this.unreadable = this.closed.size;
  }

  /** One after another. Nothing is left to do once the store has closed. */
  private async inTurn(task: () => Promise<void>): Promise<void> {
    const result = this.queue.then(task).catch((error: unknown) => {
      if (this.data.problem !== "closed" && !this.gone) throw error;
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
}

/** Undefined if a newer version of the app wrote it. */
function opened(item: Extract<Item, { state: "open" }>): Held["content"] | undefined {
  try {
    if (item.collection === "scene") return item.content as Scene;
    return item.collection === "lorebook" ? openBook(item.content) : openPiece(item.content);
  } catch (error) {
    if (error instanceof EngineError) return undefined;
    throw error;
  }
}
