import { EngineError, newPiece } from "../../../engine";
import { addOwn, editOwn, stepOf, treeStepOf } from "../../../engine/own";
import { openMessage } from "../../../engine/saved";
import type { StoryBook } from "../../../engine/types/StoryBook";
import type { Book } from "../../../protocol/Book";
import type { Collection } from "../../../protocol/Collection";
import type { KindRef } from "../../../protocol/KindRef";
import type { OwnPiece } from "../../../protocol/OwnPiece";
import type { Piece } from "../../../protocol/Piece";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../../protocol/ServiceRef";
import { type Here, versionsIn } from "../../chat/sources";
import { Tree } from "../../chat/tree";
import type { Data, Item } from "../../data";
import { Agreements, type Describe } from "../../together/agreed.svelte";
import { type Content, Editing, type Entries, type Held } from "../editing.svelte";
import { emptyBook } from "../records";
import { isOriginal, isVersion, whatIsHere } from "./versions";

/**
 * One story with everything in it, while its page is open. What is changed here
 * counts only here: the story gets a version of its own, and the original stays as
 * it is. The versions are records of the page like any other, so saving, Undo and
 * changes from elsewhere need nothing special for them.
 */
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
  /** All messages, read once a version depends on them. */
  private tree = $state.raw(new Tree());
  private messagesRead = false;
  /** Versions that do not open here, as `versionsIn` tells them. */
  private closedOwn = $state.raw<Pick<ReturnType<typeof versionsIn>, "broken" | "unknown">>({
    broken: new Set(),
    unknown: [],
  });
  /** Made while the page is open. Nothing older can be lost, so it is changed itself. */
  private readonly made = new Set<string>();
  /** The id that a new version of a piece gets, by the piece and the version that it
   * goes on from. The same after Undo, in another tab and on another device, so that
   * two of them never make two versions but ask, as with every other record. */
  private readonly ids = new Map<string, string>();
  /** Versions that only wait for a picture. */
  private readonly empty = new Set<string>();
  /** What each version began as, for when it was begun elsewhere as well. */
  private readonly began = new Map<string, OwnPiece>();

  private readonly branch = $derived.by(() =>
    this.tree.branch(this.story?.newest ?? null).messages.map(stepOf),
  );
  private readonly ofOwn = $derived.by(() =>
    [...this.records.values()].flatMap(({ collection, content }) =>
      collection === "own" ? [content as OwnPiece] : [],
    ),
  );
  /** Everybody and all lore as they are at the newest message. */
  private readonly here = $derived.by((): Here | undefined => {
    if (!this.story) return undefined;
    const { broken } = this.closedOwn;
    const characters: Piece[] = [];
    const books = new Map<string, StoryBook>();
    const all = [...this.records];
    for (const [id, { collection, content }] of all) {
      if (collection === "lorebook") books.set(id, { book: content as Book, pieces: [] });
      if ((collection === "character" || collection === "persona") && !broken.has(id)) {
        characters.push(content as Piece);
      }
    }
    for (const [id, { collection, parent, content }] of all) {
      if (collection === "lore" && !broken.has(id)) books.get(parent!)?.pieces.push(content as Piece);
    }
    const own = this.ofOwn.filter(({ piece }) => !broken.has(piece));
    return whatIsHere({ saved: this.story, branch: this.branch, characters, books: [...books.values()], own });
  });
  private readonly byId = $derived.by(() => {
    const lore = this.here?.books.flatMap(({ pieces }) => pieces) ?? [];
    return new Map([...lore.map((piece) => [piece.id, piece] as const), ...(this.here?.pieces ?? [])]);
  });
  /** The version that each piece comes from. Those without one are the originals. */
  private readonly holding = $derived.by(
    () => new Map(this.here?.holding.map(({ piece, version }) => [piece, version])),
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
  readonly lore = $derived.by(() => this.here?.books.flatMap(({ pieces }) => pieces) ?? []);

  get readers(): readonly ServiceRef[] {
    return this.story ? this.agreements.readersOf(this.story) : [];
  }

  override get isShared(): boolean {
    return this.agreements.isShared(this.id);
  }

  override lookAgain(): Promise<void> {
    return this.agreements.read();
  }

  /** As it is in this story. */
  override piece(id: string): Piece | undefined {
    return this.byId.get(id);
  }

  /** A version did not open, and nobody can say of what it is. It may have kept
   * something from an AI, so none is asked. */
  override get unsure(): boolean {
    return this.closedOwn.unknown.length > 0;
  }

  /** Whether the story has a version of its own of it. */
  isOwn(id: string): boolean {
    return this.holding.has(id);
  }

  /** Whether changes go into the original, because it was made just now. */
  isNew(id: string): boolean {
    return this.made.has(id);
  }

  override waiting(id?: string): boolean {
    return super.waiting(id) || (id !== undefined && this.versionsOf(id).some((one) => super.waiting(one)));
  }

  override refusedFor(id: string): string | undefined {
    const own = this.versionsOf(id).flatMap((one) => super.refusedFor(one) ?? []);
    return own[0] ?? super.refusedFor(id);
  }

  /** Also of one that has just gone. */
  private versionsOf(id: string): string[] {
    const there = this.ofOwn.filter(({ piece }) => piece === id).map((one) => one.id);
    const made = [...this.ids].flatMap(([of, version]) => (of.startsWith(id) ? [version] : []));
    return [...new Set([...there, ...made])];
  }

  protected override with(id: string, part: Partial<Content>): Entries {
    const piece = this.byId.get(id);
    if (id === this.id || this.made.has(id)) return super.with(id, part);
    // One whose version here does not open is not on the page, and its original stays.
    return piece ? this.versionWith({ ...piece, ...(part as Partial<Piece>) }, "picture" in part) : [];
  }

  /** The person's change to a piece in this story. */
  private versionWith(piece: Piece, own_picture = false): Entries {
    const { id } = piece;
    const held = this.records.get(id);
    const original = held?.content as Piece | undefined;
    const versions = this.ofOwn.filter((one) => one.piece === id && isVersion(one));
    const known = this.holding.get(id);
    const isLore = held ? held.collection === "lore" : !this.here!.pieces.has(id);
    const isPersona = this.story!.personas.some((one) => one.id === id && one.kind === "persona");
    const place = placeOf(id, known);
    // Only something that came this moment has none yet.
    if (!this.ids.has(place)) this.ids.set(place, crypto.randomUUID());
    const version = editOwn(this.branch, versions, {
      piece,
      what: isLore ? "lore" : isPersona ? "persona" : "character",
      book: isLore ? (held?.parent ?? null) : null,
      own_picture,
      original: original ?? null,
      id: this.ids.get(place)!,
      change: crypto.randomUUID(),
      now: Date.now(),
    });
    // It is another one here, and that one is on the page in its place.
    if (!version) return [];
    const isThere = this.records.has(version.id);
    const others = versions.filter((one) => one.id !== version.id);
    if (!others.some(({ state }) => state === "holds") && isOriginal(version, original)) {
      return isThere ? [[version.id, undefined]] : [];
    }
    // Saving sets it again, with what other devices have written.
    if (!isThere && !this.empty.has(version.id)) {
      const shown = { ...this.byId.get(id)!, picture: null };
      this.began.set(version.id, { ...version, own_picture: false, now: { piece: shown } });
    }
    if (!isThere) version.turn = Math.max(0, ...others.map(({ turn }) => turn)) + 1;
    return [[version.id, { collection: "own", parent: this.id, content: version }]];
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
    const versions = await this.data.list<OwnPiece>("own", this.id);
    if (versions.some((one) => one.state === "open" && needsMessages(one.content))) await this.readMessages();
    if (this.isClosed()) return;
    this.closedOwn = versionsIn(versions, []);
    let unreadable = this.takeNew(versions);
    const own = this.ofOwn;
    const others = own.flatMap(({ now }) => ("same_as" in now ? [now.same_as] : []));
    const people = [...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)];
    unreadable += await this.bring(new Set([...people, ...others]));
    if (this.isClosed()) return;
    // Another lorebook can be theirs here than in the collection.
    const originals = [...people, ...others].flatMap((id) => (this.records.get(id)?.content as Piece | undefined) ?? []);
    const theirs = [...originals, ...own.flatMap(({ now }) => ("piece" in now ? [now.piece] : []))].flatMap(
      ({ voice }) => voice?.books ?? [],
    );
    theirs.push(...own.flatMap(({ book }) => book ?? []));
    for (const book of new Set([...books, ...theirs])) {
      if (!this.records.has(book)) unreadable += await this.bringBook(book);
      if (this.isClosed()) return;
    }
    this.unreadable = unreadable;
    await this.makeIds();
  }

  /** The original keeps its own picture. */
  override async savePicture(id: string, bytes: Uint8Array): Promise<void> {
    if (id === this.id || this.made.has(id)) return super.savePicture(id, bytes);
    await this.flush();
    const piece = this.piece(id);
    if (!piece) return;
    const [[version] = []] = this.versionWith(piece, true);
    if (!version) return;
    // The server takes a picture only for a record that it has. Until the picture is
    // there, the version says what the story shows anyway, and is no change yet.
    const isNew = !(await this.data.get(version));
    if (isNew) this.empty.add(version);
    try {
      if (isNew) {
        const content = this.began.get(version);
        await this.data.save({ id: version, collection: "own", parent: this.id, content });
      }
      const picture = await this.data.savePicture(version, bytes);
      this.change(`${id}/picture`, this.with(id, { picture }));
      this.empty.delete(version);
    } catch (error) {
      // In turn, so that nobody still reads it when it goes.
      await this.inTurn(async () => {
        if (isNew && !this.isClosed() && !this.records.has(version)) await this.data.remove(version);
        this.empty.delete(version);
      });
      throw error;
    }
  }

  protected override take(item: Item): boolean {
    return this.empty.has(item.id) || super.take(item);
  }

  private async makeIds(): Promise<void> {
    const missing = [...this.byId.keys()]
      .map((id) => placeOf(id, this.holding.get(id)))
      .filter((place) => !this.ids.has(place));
    const made = await Promise.all(missing.map((place) => this.data.idFor(`own ${this.id} ${place}`)));
    // Somebody may have typed meanwhile.
    missing.forEach((place, at) => this.ids.has(place) || this.ids.set(place, made[at]!));
  }

  /** Another tab or device may have begun the same version. */
  protected override baseOf(id: string): Content | undefined {
    return super.baseOf(id) ?? this.began.get(id);
  }

  /** Undo of the first change takes the version away, but not what came from elsewhere. */
  protected override heldBefore(id: string): Held | undefined {
    const content = this.began.get(id);
    return content && { collection: "own", parent: this.id, content };
  }

  private async readMessages(): Promise<void> {
    const items = await this.data.list<SavedMessage>("message", this.id);
    if (this.isClosed()) return;
    this.tree = new Tree(items.flatMap(readable));
    this.messagesRead = true;
  }

  protected override async arrives(item: Item): Promise<void> {
    if (item.collection !== "own" || item.state !== "open" || this.messagesRead) return;
    if (needsMessages(item.content as OwnPiece)) await this.readMessages();
  }

  /** What was written or edited in the chat can decide which version holds. */
  protected override heardMessages(ids: readonly string[]): void {
    if (!this.messagesRead) return;
    void this.inTurn(async () => {
      const items = await Promise.all(ids.map((id) => this.data.get<SavedMessage>(id)));
      if (this.isClosed()) return;
      const tree = new Tree(this.tree.messages());
      items.forEach((item, at) => {
        const [message] = item ? readable(item) : [];
        if (message) tree.put(message);
        else tree.remove(ids[at]!);
      });
      this.tree = tree;
    });
  }

  /** What the store has now decides, because another device may have written some. */
  protected override async fit(drafts: [string, Held][], refused: Map<string, string>): Promise<string[]> {
    const mine = drafts.filter(([, { collection }]) => collection === "own");
    if (mine.length === 0 || !this.story) return [];
    const personas = this.story.personas.map(({ id }) => id);
    const items = await this.data.list<OwnPiece>("own", this.id);
    const { own } = versionsIn(items, []);
    if (own.some(needsMessages) && !this.messagesRead) await this.readMessages();
    const messages = this.tree.messages().map(treeStepOf);
    const gone: string[] = [];
    for (const [id, held] of mine) {
      try {
        const { save, remove } = addOwn({ messages, own, personas }, [held.content as OwnPiece]);
        const at = drafts.findIndex(([one]) => one === id);
        drafts[at] = [id, { ...held, content: save[0]! }];
        own.splice(0, own.length, ...own.filter((one) => one.id !== id && !remove.includes(one.id)), save[0]!);
        gone.push(...remove);
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        refused.set(id, error.message);
        drafts.splice(drafts.findIndex(([one]) => one === id), 1);
      }
    }
    return gone;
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
    this.rewrite(this.id, held.content, entries[0]![1]!.content);
    this.set(entries);
    this.changed([this.id], false);
  }
  /** Changes a piece in this story, and how the story uses it. */
  override editPiece(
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
    this.made.add(piece.id);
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
    const entries: Entries = [];
    this.made.add(piece.id);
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
}

const placeOf = (piece: string, holding = "") => `${piece} ${holding}`;

/** Whether what was said decides if it holds. */
const needsMessages = ({ from, because }: OwnPiece) => from !== null || because.length > 0;

const readable = (item: Item<SavedMessage>) =>
  item.state === "open" ? [openMessage(JSON.stringify(item.content))] : [];

const onStage = (piece: string): SavedRoleplay["cast"][number] => ({
  piece,
  place: "stage",
  muted: false,
  group: null,
  voice: { model: null, length: null, settings: {} },
});
