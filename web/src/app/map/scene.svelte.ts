import { EngineError, newPiece, openScene } from "../../engine";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { StoryBook } from "../../engine/types/StoryBook";
import { beginFrom, openingMessage } from "../chat/begin";
import { type Sources, sourcesOf, storyHere } from "../chat/sources";
import { sameService } from "../ai";
import type { Change, Data } from "../data";
import type { MapStory } from "./page.svelte";

/** The random number of a scene's map. It comes from the scene's id, so that the map
 * lies the same each time, and a story that begins with a copy of it takes it over. */
export const seedOf = (scene: string): number => Number.parseInt(scene.replaceAll("-", "").slice(0, 8), 16);

const NOTHING: Pick<Sources, "characters" | "books" | "own" | "held"> = {
  characters: [],
  books: [],
  own: [],
  held: () => [],
};

/**
 * A scene for the page of its map: the story that would begin from it, with nobody
 * walking about. What its openings say counts as heard, and nothing else that is
 * marked as a spoiler shows.
 */
export class SceneAsStory implements MapStory {
  readonly isScene = true;
  state = $state<MapStory["state"]>("opening");
  saved = $state.raw<SavedRoleplay>();
  told = $state.raw<SavedMessage[]>([]);
  books = $state.raw<readonly StoryBook[]>([]);
  pieces = $state.raw<ReadonlyMap<string, Piece>>(new Map());
  readonly same = [];
  /** Nothing of a scene is changed for one story alone, so nothing can be missing. */
  readonly unsure = false;
  readonly persona = undefined;
  /** Nobody is on the map of a scene. */
  readonly roleplay = $derived.by(() => this.saved && { ...this.saved, cast: [], personas: [] });

  private named: ReadonlySet<string> = new Set();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly data: Data,
    readonly id: string,
    /** Where the scene and its pieces are read, if not all of it is saved yet. */
    private readonly from: Pick<Data, "get" | "list"> = data,
  ) {
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
  }

  open(): Promise<void> {
    return this.inTurn(() => this.load());
  }

  close(): void {
    if (this.isClosed()) return;
    this.state = "closed";
    this.unsubscribe();
    this.saved = undefined;
    this.told = [];
    this.books = [];
    this.pieces = new Map();
  }

  private isClosed(): boolean {
    return this.state === "closed";
  }

  private async load(): Promise<void> {
    if (this.isClosed()) return;
    let item = await this.from.get<Scene>(this.id);
    let asked = true;
    if (!item) {
      // A new device may not have it yet.
      asked = await this.data.sync().then(() => true, () => false);
      item = await this.from.get<Scene>(this.id);
    }
    if (this.isClosed()) return;
    if (!item) return void (this.state = asked ? "gone" : "unknown");
    if (item.state !== "open") return void (this.state = item.state === "newer" ? "newer" : "damaged");
    try {
      await this.show(openScene(item.content));
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      if (!this.isClosed()) this.state = "damaged";
    }
  }

  private async show(scene: Scene): Promise<void> {
    const persona: Piece = { ...newPiece({ built_in: "person" }, []), id: this.id };
    const { roleplay } = beginFrom({ ...scene, openings: [] }, persona, undefined, new Map(), null, 0);
    const saved: SavedRoleplay = {
      ...roleplay,
      id: this.id,
      picture: scene.picture,
      // Nobody of the user's own is asked for here.
      personas: [],
      readers: this.saved?.readers ?? [],
      map: { ...roleplay.map, seed: seedOf(this.id) },
    };
    const sources = await sourcesOf(this.from, saved);
    if (this.isClosed()) return;
    const { pieces, books } = storyHere(saved, [], { ...NOTHING, characters: sources.characters, books: sources.books });
    this.named = new Set([...sources.named, ...saved.books, ...books.map(({ book }) => book.id)]);
    // Any of them can begin the story. The first one is what most stories begin with.
    this.told = [...scene.openings].reverse().map((opening) =>
      openingMessage(saved, opening, persona, [...pieces.values()], { known: [persona.id] }),
    );
    this.pieces = pieces;
    this.books = books;
    this.saved = saved;
    this.state = "open";
  }

  private heard(changes: readonly Change[]): void {
    if (this.data.problem === "closed") return this.close();
    const isOurs = ({ id, parent }: Change) =>
      id === this.id || this.named.has(id) || (parent !== null && this.named.has(parent));
    if (changes.some(isOurs)) void this.open();
  }

  nameOf: MapStory["nameOf"] = (speaker) =>
    (typeof speaker === "object" && "character" in speaker && this.pieces.get(speaker.character)?.name) || "Someone";

  formerNames(): [] {
    return [];
  }

  /** For as long as the page is open, as on the scene's own. */
  allow: MapStory["allow"] = async ({ service }) => {
    const { saved } = this;
    if (saved && !saved.readers.some((one) => sameService(one, service))) {
      this.saved = { ...saved, readers: [...saved.readers, service] };
    }
    return true;
  };

  /** Of what the page of a map changes in a story, a scene keeps only its lorebooks. */
  trySave: MapStory["trySave"] = async (_, change) => {
    try {
      const item = await this.data.get<Scene>(this.id);
      if (item?.state !== "open" || !this.saved || !change) return false;
      const scene = openScene(item.content);
      const { books } = change({ ...this.saved, books: scene.books });
      await this.data.save({ id: this.id, collection: "scene", content: { ...scene, books } });
      await this.open();
      return true;
    } catch {
      return false;
    }
  };

  async changePiece(id: string, change: (now: Piece) => Piece): Promise<void> {
    const item = await this.data.get<Piece>(id);
    if (item?.state !== "open") throw new Error("it cannot be changed now");
    const { collection, parent, content } = item;
    await this.data.save({ id, collection, parent, content: change(content) });
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
