import { SvelteSet } from "svelte/reactivity";
import { checkBook, checkPiece, checkScene, EngineError, openBook, openPiece, openScene } from "../../engine";
import { openOwn, saveOwn } from "../../engine/own";
import { openRoleplay, SavedError, saveRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { Kind } from "../../protocol/Kind";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Trait } from "../../protocol/Trait";
import { History } from "../../ui/history.svelte.ts";
import { sameService } from "../ai";
import { changedHere } from "../chat/sources";
import type { Change, Conflict, Data, Item } from "../data";
import { standFor } from "./homes";
import { Kinds } from "./kinds/kinds.svelte";
import { removeOriginal } from "./removing";
import { throwOne } from "./trash/throwing";
import { whatStoriesUse } from "./using";
import { merge, same } from "./story/merge";

export type Content = SavedRoleplay | Scene | Piece | Book | OwnPiece;
export type Held = { collection: Collection; parent: string | null; content: Content };
type Records = ReadonlyMap<string, Held>;
/** What each record was before a change. Undefined if it is new. */
type Before = ReadonlyMap<string, Held | undefined>;
/** What a change makes of some records. Undefined takes one away. */
export type Entries = [string, Held | undefined][];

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
const ORDER: readonly Collection[] = ["lorebook", "lore", "character", "persona", "scene", "chat", "own"];
/** Typing is saved after a short rest, and anything else at once. */
const REST_MS = 500;
/** How many records are read again before a change made here may be saved. */
const AT_ONCE = 20;

/** Fills in what an older record leaves out. Throws if a newer one is read. */
function opened(collection: Collection, content: unknown): Content {
  if (collection === "chat") return openRoleplay(JSON.stringify(content));
  if (collection === "own") return openOwn(content);
  if (collection === "scene") return openScene(content);
  return collection === "lorebook" ? openBook(content) : openPiece(content);
}

/** As it is saved, or in a code why it cannot be. */
function checked(held: Held): Held | string {
  const { collection, content } = held;
  try {
    // Takes out what no version may hold, such as secret wishes.
    if (collection === "own") return { ...held, content: saveOwn(content as OwnPiece) as OwnPiece };
    if (collection === "chat") saveRoleplay(content as SavedRoleplay);
    else if (collection === "scene") checkScene(content as Scene);
    else if (collection === "lorebook") checkBook(content as Book);
    else checkPiece(content as Piece);
    return held;
  } catch (error) {
    if (error instanceof EngineError || error instanceof SavedError) return error.message;
    throw error;
  }
}

/**
 * One thing with everything in it, while its page is open: a story, a scene, a
 * character or a lorebook. Every change shows at once, is saved by itself and can be undone.
 */
export abstract class Editing {
  state = $state<State>("opening");
  /** The user's own kinds, also while they are changed. */
  readonly own: Kinds;
  /** Records changed here and elsewhere, until the user picks a side. */
  conflicts = $state.raw<readonly Conflict[]>([]);
  /** Records of this page that do not open. */
  unreadable = $state(0);
  /** Why a record is not saved, by its id. */
  refused = $state.raw<ReadonlyMap<string, string>>(new Map());
  /** The browser would not store the last change. */
  failed = $state(false);

  protected records = $state.raw<Records>(new Map());
  protected history = $state.raw(new History<Before>());
  private lastChanged: ReadonlySet<string> = new Set();
  /** Changed here, and not on the server yet. */
  private readonly unsent = new SvelteSet<string>();
  /** As the store has them. */
  private stored = new Map<string, Content>();
  /** Not in the store yet. */
  private readonly dirty = new Set<string>();
  /** Changed elsewhere or sent, and not read again yet. */
  private readonly stale = new Set<string>();
  private reading = false;
  /** Taken away here, such as with Undo. Only these are ever deleted. */
  private readonly undone = new Set<string>();
  /** How many stories use a character or a lorebook, by its id. */
  private uses = $state.raw<ReadonlyMap<string, number>>(new Map());
  /** In how many of them a piece has a version of its own. */
  private apart: ReadonlyMap<string, number> = new Map();

  /** Made here, and never opened since. */
  protected readonly unnamed = new Set<string>();

  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unsubscribe: () => void;

  readonly id: string;

  constructor(
    protected readonly data: Data,
    id: string,
  ) {
    this.id = id;
    this.own = new Kinds(data);
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
  }

  /** The story that the page is of, if it is of one. */
  abstract readonly story: SavedRoleplay | undefined;
  /** The entries of lore on the page. */
  abstract readonly lore: readonly Piece[];
  /** The AI services that the user lets read what is on this page. */
  abstract readonly readers: readonly ServiceRef[];
  /** Lets an AI service read it. */
  abstract allow(service: ServiceRef): void;
  /** Whether the page can be of a record from there. */
  protected abstract fits(collection: Collection): boolean;
  /** What belongs on the page beside the records that are on it. */
  protected abstract named(): readonly string[];
  /** Loads what belongs on the page and is not there yet. */
  protected abstract gather(): Promise<void>;

  allows(service: ServiceRef): boolean {
    return this.readers.some((one) => sameService(one, service));
  }

  /** Others are in the story too. `allow` then only asks them. */
  get isShared(): boolean {
    return false;
  }

  /** Something is missing that may have kept a text from an AI. */
  get unsure(): boolean {
    return false;
  }

  /** Some of it is not on this device yet, and does not show. */
  get arriving(): boolean {
    return false;
  }

  /** Looks again who may read. Call it right before something goes to an AI service. */
  async lookAgain(): Promise<void> {}

  // What is on the page

  get kinds(): readonly Kind[] {
    return this.own.all;
  }

  /** Where the last change was made, for `UndoButton`. */
  get changedAt(): string | undefined {
    return this.history.at;
  }

  piece(id: string): Piece | undefined {
    const held = this.records.get(id);
    return held && !["chat", "scene", "lorebook"].includes(held.collection)
      ? (held.content as Piece)
      : undefined;
  }

  /** What the person has picked or written for their other characters, the newest first. */
  async traitsOfOthers(id: string): Promise<Trait[]> {
    if (this.isClosed()) return [];
    const all = await this.data.list<Piece>("character");
    const open = all.flatMap((item) => (item.state === "open" && item.id !== id ? [item.content] : []));
    return open.flatMap(({ sections }) => sections.flatMap(({ traits = [] }) => traits));
  }

  /** Whether the server lacks a change to this record, or to any. */
  waiting(id?: string): boolean {
    return id === undefined ? this.unsent.size > 0 : this.unsent.has(id);
  }

  /** Why a piece is not saved as it is, in a code. */
  refusedFor(id: string): string | undefined {
    return this.refused.get(id);
  }

  /** Whether something is only on the page, and lost if the page goes now. */
  isAtRisk(): boolean {
    return !this.isClosed() && this.dirty.size > 0;
  }

  /** How many stories use a piece. */
  usesOf(id: string): number {
    const held = this.records.get(id);
    return this.uses.get(held?.collection === "lore" ? held.parent! : id) ?? 0;
  }

  /** How many stories show a change to a piece. Those with a version of their own do not. */
  storiesWith(id: string): number {
    return Math.max(0, this.usesOf(id) - (this.apart.get(id) ?? 0));
  }

  /** Whether it was made for a story, and is none of the person's templates. */
  isForStory(id: string): boolean {
    const held = this.records.get(id);
    return !!held && "for_story" in held.content && held.content.for_story;
  }

  /** Puts somebody or a lorebook among the person's templates, or back with its stories. */
  async standAs(template: boolean, id: string): Promise<void> {
    await this.flush();
    await standFor(this.data, [id], !template);
  }

  /** Whether it was just made here and still has the name that everything new has. True once. */
  isUnnamed(id: string): boolean {
    return this.unnamed.delete(id);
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
    // An address can hold the id of anything.
    if (!this.fits(item.collection)) return void (this.state = "gone");
    if (item.state !== "open") {
      return void (this.state = item.state === "newer" ? "newer" : "damaged");
    }
    await this.own.load();
    if (this.isClosed()) return;
    if (!this.take(item)) return void (this.state = "newer");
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

  protected isClosed(): boolean {
    return this.state === "closed";
  }

  /** Puts a record from the store on the page. Says whether it could be read. */
  protected take(item: Item): boolean {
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

  /** Puts these on the page. Says how many do not open. */
  protected async bring(ids: Iterable<string>): Promise<number> {
    const items = await Promise.all(
      [...ids].filter((id) => !this.records.has(id)).map((id) => this.data.get(id)),
    );
    if (this.isClosed()) return 0;
    return this.takeNew(items);
  }

  /**
   * Takes what is not on the page yet. What was changed here while the store
   * answered stays as it is: Undo may just have taken it off.
   */
  protected takeNew(items: readonly (Item | undefined)[]): number {
    return items.filter(
      (item) => item && !this.records.has(item.id) && !this.dirty.has(item.id) && !this.take(item),
    ).length;
  }

  /** Puts a lorebook on the page with its lore. Says how many do not open. */
  protected async bringBook(book: string): Promise<number> {
    const unreadable = await this.bring([book]);
    const lore = await this.data.list("lore", book);
    if (this.isClosed()) return 0;
    return unreadable + this.takeNew(lore);
  }

  /** Counts the stories that use each character and lorebook. */
  protected async count(): Promise<void> {
    const stories = await whatStoriesUse(this.data);
    if (this.isClosed()) return;
    const uses = new Map<string, number>();
    const apart = new Map<string, number>();
    for (const { story, uses: used } of stories) {
      for (const id of used) uses.set(id, (uses.get(id) ?? 0) + 1);
      // On the page of a story, nobody asks.
      if (this.story || ![...this.records.keys()].some((id) => used.has(id))) continue;
      const here = story && (await changedHere(this.data, story));
      if (this.isClosed()) return;
      for (const { piece } of here?.holding ?? []) apart.set(piece, (apart.get(piece) ?? 0) + 1);
    }
    this.apart = apart;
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
    if (this.state !== "open") return;
    const named = new Set([...this.named(), ...this.records.keys()]);
    const ours = changes.filter(
      ({ id, parent }) => named.has(id) || (parent !== null && named.has(parent)),
    );
    // The messages of a story are below it, and are not on its page.
    const messages = ours.filter(({ collection }) => collection === "message").map(({ id }) => id);
    if (messages.length > 0) this.heardMessages(messages);
    for (const { id, collection } of ours) if (collection !== "message") this.stale.add(id);
    for (const id of this.unsent) this.stale.add(id);
    this.catchUp().catch((error: unknown) => {
      if (!this.isClosed()) throw error;
    });
  }

  /**
   * Reads what is stale, a few at a time. A long lorebook takes seconds, and
   * what is typed meanwhile must not wait that long to be saved.
   */
  private async catchUp(): Promise<void> {
    if (this.reading || !this.stale.size || this.state !== "open") return;
    this.reading = true;
    try {
      while (this.stale.size && this.state === "open") {
        const ids = [...this.stale].slice(0, AT_ONCE);
        for (const id of ids) this.stale.delete(id);
        await this.inTurn(() => this.reread(ids));
      }
      if (this.state === "open") await this.inTurn(() => this.settle());
    } finally {
      this.reading = false;
    }
    // Something may have arrived in the last step.
    await this.catchUp();
  }

  private async reread(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const item = await this.data.get(id);
      if (item) await this.arrives(item);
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
  }

  /** Takes something off the page that is not in the store any more. */
  protected forget(id: string): void {
    this.stored.delete(id);
    this.set([[id, undefined]]);
  }

  protected heardMessages(_ids: readonly string[]): void {}

  /** Called before something from elsewhere shows, to load what it needs. */
  protected async arrives(_item: Item): Promise<void> {}

  private async settle(): Promise<void> {
    if (this.state !== "open") return;
    await this.gather();
    await this.look();
  }

  // Changes made here

  protected set(entries: Iterable<readonly [string, Held | undefined]>): void {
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
  protected rewrite(id: string, from: Content, to: Content): void {
    this.history.rewrite((before) => {
      if (!before.has(id)) return before;
      const held = before.get(id) ?? this.heldBefore(id);
      if (!held) return before;
      const content = merge(from, held.content, to);
      if (!before.get(id) && same(content, held.content)) return before;
      return new Map(before).set(id, { ...held, content });
    });
  }

  /** What stood in the place of a record that a change here made. */
  protected heldBefore(_id: string): Held | undefined {
    return undefined;
  }

  /** `at` is where on the page, for Undo. Typing in one place is one change. */
  protected change(at: string, entries: Entries, typing = false): void {
    if (this.state !== "open" || entries.length === 0) return;
    // Typing can go on in another record, such as when an AI changed the piece meanwhile.
    const isElsewhere = this.history.at === at && !entries.every(([id]) => this.lastChanged.has(id));
    this.lastChanged = new Set(entries.map(([id]) => id));
    this.history.add(at, new Map(entries.map(([id]) => [id, this.records.get(id)])), typing && !isElsewhere);
    this.set(entries);
    for (const [id, held] of entries) if (!held) this.undone.add(id);
    this.changed(
      entries.map(([id]) => id),
      typing,
    );
  }

  protected changed(ids: string[], typing: boolean): void {
    for (const id of ids) {
      this.dirty.add(id);
      this.unsent.add(id);
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), typing ? REST_MS : 0);
  }

  protected with(id: string, part: Partial<Content>): Entries {
    const held = this.records.get(id);
    if (!held) return [];
    const content = { ...held.content, ...part } as Content;
    // The core leaves the list out while it is empty, and puts it where it belongs.
    return [[id, { ...held, content: "ties" in part ? openPiece(content) : content }]];
  }

  /** Loads somebody of whom something is changed here, though they are not on this page. */
  async reach(id: string): Promise<boolean> {
    if (!this.piece(id)) await this.inTurn(() => this.bring([id]));
    return !!this.piece(id);
  }

  /** Changes several pieces in one step of Undo, such as both sides of a tie. */
  editSeveral(at: string, parts: ReadonlyMap<string, Partial<Piece>>, typing = false, front: Partial<Content> = {}): void {
    const entries = [...parts].flatMap(([id, part]) => this.with(id, part));
    if (Object.keys(front).length) entries.push(...this.with(this.id, front));
    this.change(at, entries, typing);
  }

  editPiece(id: string, at: string, part: Partial<Piece>, typing = false): void {
    this.change(at, this.with(id, part), typing);
  }

  undo(): void {
    const before = this.history.undo();
    if (!before) return;
    this.set(before);
    for (const [id, held] of before) if (!held) this.undone.add(id);
    this.changed([...before.keys()], false);
  }
  /** Uploads a picture and puts it on the page's own record or a piece. Needs a connection. */
  async savePicture(id: string, bytes: Uint8Array): Promise<void> {
    await this.flush();
    const picture = await this.data.savePicture(id, bytes);
    const front = ["chat", "scene"].includes(this.records.get(id)?.collection ?? "");
    this.change(front ? "front" : `${id}/picture`, this.with(id, { picture }));
  }

  /** Puts a record into the trash can, or deletes it for good. Not a step of Undo. See
   * `removeOriginal` for `losing`. */
  async remove(id: string, losing: readonly string[] = [], forGood = false): Promise<void> {
    await this.flush();
    await (forGood ? removeOriginal : throwOne)(this.data, id, losing);
    // A change that could not be saved would bring it back, or lore without its lorebook.
    for (const one of id === this.id ? [...this.dirty] : [id]) {
      this.dirty.delete(one);
      this.unsent.delete(one);
    }
    await this.inTurn(async () => {
      await this.reread([id]);
      await this.settle();
    });
  }

  // Saving

  /** One after another, so that none works with old content. */
  protected inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Puts all changes in the store now. Whether it could is in `failed`. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const now = () => [this.records, [...this.dirty]] as const;
    // Closing empties the page.
    const before = now();
    return this.inTurn(async () => {
      try {
        // The one before may have put something from elsewhere on the page. Without that,
        // this would save over it, and the change would go on waiting.
        await this.write(...(this.isClosed() ? before : now()));
        this.failed = false;
      } catch {
        // The changes stay on the page, and go with the next one.
        this.failed = !this.isClosed();
      }
    });
  }

  /** Takes out of `drafts` what may not be saved, and says why in `refused`. Returns
   * the records that go to make room. */
  protected async fit(_drafts: [string, Held][], _refused: Map<string, string>): Promise<string[]> {
    return [];
  }

  /** What a change was made to. */
  protected baseOf(id: string): Content | undefined {
    return this.stored.get(id);
  }

  private async write(records: Records, changed: readonly string[]): Promise<void> {
    const refused = new Map(this.refused);
    const drafts: [string, Held][] = [];
    const removed: string[] = [];
    for (const id of changed) {
      refused.delete(id);
      let held = records.get(id);
      const base = this.baseOf(id);
      if (!held) {
        // One that arrived since is not removed: the next turn saves it.
        if (this.undone.has(id)) removed.push(id);
        continue;
      }
      const item = base && (await this.data.get(id));
      // Nothing is written over what nobody here has read.
      if (item && item.state !== "open") {
        refused.set(id, "closed");
        continue;
      }
      if (item) {
        // The chat in another tab may have saved the story since.
        const theirs = opened(held.collection, item.content);
        if (!same(theirs, base)) {
          held = { ...held, content: merge(base!, held.content, theirs) };
        }
      }
      const saved = checked(held);
      if (typeof saved === "string") refused.set(id, saved);
      else drafts.push([id, saved]);
    }
    drafts.sort(([, a], [, b]) => ORDER.indexOf(a.collection) - ORDER.indexOf(b.collection));
    const more = await this.fit(drafts, refused);
    if (drafts.length) await this.data.saveAll(drafts.map(([id, held]) => ({ id, ...held })));
    for (const id of removed) if (this.stored.has(id)) await this.data.remove(id);
    for (const id of more) await this.data.remove(id);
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

/** Undefined if a newer version of the app wrote it. */
function attempt<T>(open: (saved: unknown) => T, saved: unknown): T | undefined {
  try {
    return open(saved);
  } catch (error) {
    if (error instanceof EngineError || error instanceof SavedError) return undefined;
    throw error;
  }
}
