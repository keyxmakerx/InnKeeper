import { asGroup, groupsAt } from "../../engine";
import {
  openMessage,
  openRoleplay,
  SavedError,
  saveMessage,
  saveRoleplay,
} from "../../engine/saved";
import {
  addOwn,
  editOwn,
  messagesHere,
  saveOwn,
  settleChange,
  stepOf,
  treeStepOf,
} from "../../engine/own";
import type { Holding } from "../../engine/types/Holding";
import type { MapName } from "../../engine/types/MapName";
import type { OwnBefore } from "../../engine/types/OwnBefore";
import type { OwnWrites } from "../../engine/types/OwnWrites";
import type { ShortHere } from "../../engine/types/ShortHere";
import type { DrawnWay } from "../../engine/types/DrawnWay";
import type { Same } from "../../engine/types/Same";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { MemoryMark } from "../../protocol/MemoryMark";
import type { MessageReader } from "../../protocol/MessageReader";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Outfit } from "../../protocol/Outfit";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { Present } from "../../protocol/Present";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Speaker } from "../../protocol/Speaker";
import type { Stamp } from "../../protocol/Stamp";
import { sameService } from "../ai/stream";
import { ApiError, type Change, type Data, type Draft, type Item } from "../data";
import { groupThatHeard, peopleIn } from "./groups";
import { inTurnFor } from "./one-by-one";
import { calledIn, describedAnew, type Moment } from "./scene";
import { emptiedIn, isStampHere, stampAmong, stampedHere, stampedNext, startOf } from "./stamps";
import { withOutfit, withStarts } from "./starts";
import { Tree } from "./tree";
import { type Held, ownId, peopleOf, type Sources, sourcesOf, storyHere, unplaced } from "./sources";
import { isAdded } from "./standing";

type State =
  | "opening"
  | "open"
  /** The vault locked or another tab signed out. Everything has been let go. */
  | "closed"
  | "gone"
  /** Not on this device, and the server could not be asked. */
  | "unknown"
  /** Written by a newer InnKeeper. Reloading the page helps. */
  | "newer"
  | "damaged";

const EMPTY: Partial<SavedMessage> = {
  revision: 0,
  hidden: false,
  stamp: null,
  out_of_character: null,
  events: [],
  ledger: { read: null, changes: [] },
  mark: null,
  model: null,
  ended: "complete",
  opening: null,
  begins_stretch: false,
};

export const isPerson = (from: Speaker): from is { persona: string } =>
  typeof from === "object" && "persona" in from;

/** Deleted by the user. Only its place in the tree is left. */
export const isDeleted = ({ hidden, text }: SavedMessage): boolean => hidden && text === "";

/** The id a speaker has on screen. */
export const speakerId = (from: Speaker): string =>
  typeof from === "string" ? from : "persona" in from ? from.persona : from.character;

/** The most pictures that can be named as in use. */
const MOST_KEPT = 1000;

/**
 * One roleplay while it is open: what is on screen, and everything that can be
 * done to it. Loads from the encrypted store and saves there.
 */
export class Story {
  state = $state<State>("opening");
  saved = $state.raw<SavedRoleplay>();
  /** The messages on screen, oldest first. */
  branch = $state.raw<readonly SavedMessage[]>([]);
  /** False if something before the first message on screen could not be read. */
  whole = $state(true);
  /** The cast and the personas as they are in this story, here on this branch. One
   * who turned out to be another is under both ids. */
  pieces = $state.raw<ReadonlyMap<string, Piece>>(new Map());
  /** The lorebooks of the roleplay and of its cast, with the lore as it is here. */
  books = $state.raw<readonly StoryBook[]>([]);
  /** The roleplay to read: whoever is the same is in it once. What is saved is
   * `saved`, which goes on naming both. */
  roleplay = $state.raw<SavedRoleplay>();
  /** Pieces that turned out to be another one here. */
  same = $state.raw<readonly Same[]>([]);
  /** Which of the story's own versions each piece comes from. */
  holding = $state.raw<readonly Holding[]>([]);
  /** What an AI is sent in place of a long text. */
  short = $state.raw<readonly ShortHere[]>([]);
  /** Names of pieces and books that do not open any more. No AI is told of them. */
  damaged = $state.raw<readonly string[]>([]);
  /** Whether one of the user's own personas is among those, so that no AI can be told
   * what they do not want. */
  limitsUnknown = $state(false);
  /** Records of the story's own that do not open, without knowing what they change. */
  private unknown = $state.raw<readonly string[]>([]);
  /** Versions that rest on a message that is not here. */
  private unplaced = $state.raw<readonly string[]>([]);
  /** The messages of the story are still being fetched. */
  private fetching = $state(false);
  private passed = $state.raw<ReadonlySet<string>>(new Set());
  /** No AI is asked anything until the person has said to go on, see `goOnWithout`. */
  readonly unsure = $derived.by(() => this.isOpen(this.unknown) || this.isOpen(this.unplaced));
  /** `unsure` only until the rest of the story is here. There is nothing to decide yet. */
  readonly arriving = $derived.by(() => this.unsure && this.fetching && !this.isOpen(this.unknown));
  /** Why the last change could not be saved. */
  unsaved = $state<string>();

  /** The memories of this story while they are open, and as they are at this very
   * moment. Without them, those in the store count. Call `lookAgain` when they change. */
  memories: ((branch: readonly SavedMessage[]) => readonly ShownMemory[]) | undefined;

  private tree = new Tree();
  /** Messages in it that do not open any more, as they were before. */
  private readonly shut = new Set<string>();
  /** The originals and the story's own versions of them. */
  private sources: Sources = NOTHING;
  /** Messages in which each piece is the one it turned out to be. */
  private readonly renamed = { same: "[]", known: new WeakMap<SavedMessage, SavedMessage>() };
  /** Messages that may still have pictures nobody uses. */
  private readonly unclean = new Set<string>();
  private readonly unsubscribe: () => void;

  /** The ways on its maps. Whoever plays it says where they are. */
  ways: (same: readonly Same[]) => readonly DrawnWay[] = () => [];

  constructor(
    private readonly data: Data,
    readonly id: string,
    /** Called once there is nothing left to play. */
    private readonly onend: () => void = () => {},
  ) {
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
  }

  // Opening and closing

  async open(): Promise<void> {
    if (this.data.problem === "closed") return this.close();
    try {
      await this.inTurn(() => this.load());
    } catch (error) {
      if (this.isClosed()) return;
      if (!(error instanceof SavedError)) throw error;
      this.state = error.problem === "bad_input" ? "newer" : "damaged";
    }
  }

  private async load(): Promise<void> {
    const { data, id } = this;
    let item = await data.get<SavedRoleplay>(id);
    let asked = true;
    if (!item) {
      // A new device may not have it yet.
      asked = await data.sync().then(() => true, () => false);
      if (this.isClosed()) return;
      item = await data.get<SavedRoleplay>(id);
    }
    if (this.isClosed()) return;
    if (!item) return void (this.state = asked ? "gone" : "unknown");
    if (item.state !== "open") {
      return void (this.state = item.state === "newer" ? "newer" : "damaged");
    }
    const saved = openRoleplay(JSON.stringify(item.content));
    await this.loadPieces(saved);
    const messages = await data.list<SavedMessage>("message", id);
    if (this.isClosed()) return;
    this.tree = new Tree(messages.flatMap(readable));
    this.shut.clear();
    for (const { id, state } of messages) if (state !== "open") this.shut.add(id);
    this.saved = saved;
    this.show();
    this.state = "open";
    if (!this.whole) void this.fetchRest();
  }

  /** On a new device the chat can be there before its messages are. */
  private async fetchRest(): Promise<void> {
    const { data, id } = this;
    this.fetching = true;
    try {
      let before: number | undefined;
      while (!this.whole && !this.isClosed()) {
        // What arrives is announced, and `heard` takes it in.
        const next = await data.fetchPage("message", id, before);
        await this.inTurn(async () => {});
        if (next === null) return;
        before = next;
      }
    } catch (error) {
      // The ordinary sync brings them later. Until then the screen says so.
      if (!(error instanceof ApiError)) throw error;
    } finally {
      this.fetching = false;
    }
  }

  private isOpen(records: readonly string[]): boolean {
    return records.some((id) => !this.passed.has(id));
  }

  private async loadPieces(saved: SavedRoleplay): Promise<void> {
    const sources = await sourcesOf(this.data, saved, this.heldNow);
    if (this.isClosed()) return;
    this.sources = sources;
    this.damaged = sources.damaged;
    this.unknown = sources.unknown;
    this.limitsUnknown = sources.limitsUnknown;
  }

  /** The person has seen that something of this story does not open, and that the
   * original may stand in for it. It holds until the story is opened again. Returns
   * the records that they go on without. */
  goOnWithout(): readonly string[] {
    const records = [...this.unknown, ...this.unplaced];
    this.passed = new Set(records);
    return records;
  }

  /** The messages as if whoever is the same had always been one. Only to read. */
  private asHere(messages: readonly SavedMessage[], same: readonly Same[]): SavedMessage[] {
    if (same.length === 0) return messages as SavedMessage[];
    const { renamed } = this;
    const key = JSON.stringify(same);
    if (renamed.same !== key) {
      renamed.same = key;
      renamed.known = new WeakMap();
    }
    const fresh = messages.filter((one) => !renamed.known.has(one));
    messagesHere(fresh, [...same]).forEach((one, at) => renamed.known.set(fresh[at]!, one));
    return messages.map((one) => renamed.known.get(one)!);
  }

  /** The branch on screen for an AI or a page that tells who is who. */
  readonly told = $derived.by(() => this.asHere(this.branch, this.same));

  /** Lets go of everything. Also call it when the screen goes away. */
  close(): void {
    if (this.isClosed()) return;
    this.state = "closed";
    this.unsubscribe();
    this.onend();
    this.saved = undefined;
    this.branch = [];
    this.tree = new Tree();
    this.sources = NOTHING;
    this.pieces = new Map();
    this.books = [];
    this.roleplay = undefined;
    this.same = this.holding = this.short = [];
    this.damaged = [];
    this.limitsUnknown = false;
    this.unknown = this.unplaced = [];
    this.unsaved = undefined;
  }

  isClosed(): boolean {
    return this.state === "closed";
  }

  private heard(changes: readonly Change[]): void {
    const { data, id } = this;
    if (data.problem === "closed") return this.close();
    const messages = changes.filter(
      ({ collection, parent }) => parent === id && collection === "message",
    );
    const story = changes.some((change) => change.id === id);
    // It was not here when it was asked for, and now it is.
    if (story && !this.saved && (this.state === "gone" || this.state === "unknown")) {
      return void this.open();
    }
    // By what the story names, because some of it can arrive after the story.
    const named = this.saved
      ? new Set([...peopleOf(this.saved), ...this.saved.books, ...this.sources.named])
      : new Set<string>();
    const pieces = changes.some(
      ({ id, parent, collection }) =>
        named.has(id) ||
        (parent !== null && named.has(parent)) ||
        (collection === "own" && parent === this.id) ||
        // Of a story whose memories are open, `lookAgain` is told.
        (collection === "memory" && parent === this.id && !this.memories && this.sources.own.some(isAdded)),
    );
    // While it opens, what arrives may be too late for what is being read.
    const opening = this.state === "opening" && changes.length > 0;
    if (!opening && (this.state !== "open" || !(messages.length || story || pieces))) return;
    this.inTurn(async () => {
      if (this.state !== "open") return;
      await this.reload(messages.map((change) => change.id), story, pieces || opening);
    }).catch((error: unknown) => {
      if (!this.isClosed()) throw error;
    });
  }

  private async reload(messages: string[], story: boolean, pieces: boolean): Promise<void> {
    const { data, id } = this;
    for (const one of new Set(messages)) {
      const item = await data.get<SavedMessage>(one);
      if (this.isClosed()) return;
      const [message] = item ? readable(item) : [];
      if (item && item.state !== "open") this.shut.add(one);
      else this.shut.delete(one);
      if (message) this.tree.put(message);
      else this.tree.remove(one);
    }
    if (story) {
      const item = await data.get<SavedRoleplay>(id);
      if (this.isClosed()) return;
      if (!item) {
        this.state = "gone";
        this.onend();
        return;
      }
      if (item.state === "open") this.saved = openRoleplay(JSON.stringify(item.content));
    }
    if ((story || pieces) && this.saved) await this.loadPieces(this.saved);
    this.show();
  }

  private get heldNow(): Held | undefined {
    if (!this.memories) return undefined;
    return (branch, same) => this.memories?.(this.asHere(branch, same)) ?? [];
  }

  /** Something was remembered, forgotten or told to somebody. What lore got from that
   * may count again, or not any more. */
  lookAgain(): void {
    if (this.state === "open" && this.sources.own.some(isAdded)) this.show();
  }

  /** Works out what is on screen. */
  private show(): void {
    if (!this.saved) return;
    const tree = this.tree;
    let { newest } = this.saved;
    // The other device's roleplay can arrive before its last message.
    const missing = newest !== null && !tree.get(newest);
    if (missing) newest = tree.latest();
    const { messages, whole } = tree.branch(newest);
    const { roleplay, pieces, books, same, holding, short } = storyHere(this.saved, messages, this.sources);
    this.branch = messages;
    this.whole = whole && !missing;
    const { shut } = this;
    const open = messages.filter(({ id }) => !shut.has(id));
    this.unplaced = unplaced(this.sources.own, this.whole && open.length === messages.length, open);
    this.roleplay = roleplay;
    this.pieces = pieces;
    this.books = books;
    this.same = same;
    this.holding = holding;
    this.short = short;
  }

  // Saving

  /** One change after another, so that none is made from old content. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    return inTurnFor(this.data, this.id, task);
  }

  /**
   * Stores messages and a changed roleplay together, or nothing. Pass a function
   * to change messages that are there already: something else may be changing
   * them too, and it is called when it is this one's turn.
   */
  save(
    given: SavedMessage[] | (() => SavedMessage[]),
    change: (now: SavedRoleplay) => SavedRoleplay = (now) => now,
  ): Promise<void> {
    return this.inTurn(async () => {
      const { data, id } = this;
      // Another tab may have saved it since.
      const item = await data.get<SavedRoleplay>(id);
      if (this.isClosed() || item?.state !== "open") throw new ApiError("closed");
      const before = openRoleplay(JSON.stringify(item.content));
      let after = change(before);
      const known = new Set(peopleOf(before));
      const joining = peopleOf(after).filter((one) => !known.has(one));
      if (joining.length > 0) {
        // As they are in this story, if it had them before.
        const sources = await sourcesOf(data, after, this.heldNow);
        if (this.isClosed()) throw new ApiError("closed");
        const { pieces } = storyHere(after, this.branch, sources);
        after = withStarts(after, joining.flatMap((one) => pieces.get(one) ?? []));
      }
      const messages = typeof given === "function" ? given() : given;
      const drafts: Draft[] = messages.map((message) => ({
        id: message.id,
        collection: "message",
        parent: id,
        content: JSON.parse(saveMessage(message)) as unknown,
      }));
      if (after !== before) {
        drafts.push({
          id,
          collection: "chat",
          content: JSON.parse(saveRoleplay(after)) as unknown,
        });
      }
      if (drafts.length === 0) return;
      await data.saveAll(drafts);
      // Somebody new in the story, whom nothing may be asked for without.
      if (joining.length > 0) await this.loadPieces(after);
      if (this.isClosed()) return;
      for (const message of messages) this.tree.put(message);
      // In a story with others the store decides which AI services may read it.
      if (after !== before) after = { ...after, readers: await this.readersNow(before.readers) };
      if (this.isClosed()) return;
      this.saved = after;
      this.show();
    });
  }

  /** As stored a moment ago. What cannot be looked up counts as not allowed. */
  private async readersNow(before: ServiceRef[]): Promise<ServiceRef[]> {
    try {
      const item = await this.data.get<SavedRoleplay>(this.id);
      return item?.state === "open" ? openRoleplay(JSON.stringify(item.content)).readers : before;
    } catch {
      return before;
    }
  }

  /** Saves, or says why not. */
  async trySave(...change: Parameters<Story["save"]>): Promise<boolean> {
    try {
      await this.save(...change);
      this.unsaved = undefined;
      return true;
    } catch (error) {
      if (!this.isClosed()) this.unsaved = saveProblem(error);
      return false;
    }
  }

  /** Saves an outfit with somebody. It is theirs in every story. Keeper reads it there later,
   * so `byOthers` marks them if others may have written some of this story. Outfits never
   * leave with a character, so a private story does not mark them. If they ever do,
   * `drafted_from_private` has to come along. */
  async saveOutfit(whose: string, outfit: Outfit, byOthers: boolean): Promise<boolean> {
    const who = this.same.find(({ piece }) => piece === whose)?.is ?? whose;
    try {
      await this.changePiece(who, (now) => ({ ...withOutfit(now, outfit), ...(byOthers ? { drafted_from_outside: true } : {}) }));
      this.unsaved = undefined;
      return true;
    } catch (error) {
      if (!this.isClosed()) this.unsaved = saveProblem(error, "");
      return false;
    }
  }

  /** Changes the outfits of somebody, for this story alone or for all of them. */
  changeOutfits(whose: string, change: (now: Piece) => Piece, everywhere: boolean): Promise<void> {
    const who = this.same.find(({ piece }) => piece === whose)?.is ?? whose;
    return everywhere ? this.changePiece(who, change) : this.changeHere(whose, change);
  }

  // The story's own versions

  /**
   * Changes a piece for every story, and in this one too if it has a version of its
   * own. Without an original, only here.
   */
  changePiece(id: string, change: (now: Piece) => Piece): Promise<void> {
    return this.inTurn(async () => {
      const { data } = this;
      const here = this.holding.some(({ piece }) => piece === id);
      const now = here ? this.pieceHere(id) : undefined;
      const item = await data.get<Piece>(id);
      if (this.isClosed()) throw new ApiError("closed");
      if (item?.state === "open") {
        const { collection, parent, content } = item;
        await data.save({ id, collection, parent, content: change(content) });
      } else if (item || !now) throw new ApiError("closed");
      if (now) await this.store([await this.versionWith(change(now))]);
    });
  }

  /** A piece as it is on this branch, lore too. */
  pieceHere(id: string): Piece | undefined {
    const lore = this.books.flatMap(({ pieces }) => pieces);
    return this.pieces.get(id) ?? lore.find((piece) => piece.id === id);
  }

  /** Changes a piece for this story alone, as a person does. The original stays. */
  changeHere(id: string, change: (now: Piece) => Piece): Promise<void> {
    return this.inTurn(async () => {
      const now = this.pieceHere(id);
      if (!now) throw new ApiError("closed");
      await this.store([await this.versionWith(change(now))]);
    });
  }

  /** Adds lore that is only in this story, without an original anywhere. Two devices that
   * add the same `what` at the same time make one of it. */
  addHere(what: string, piece: Piece): Promise<void> {
    return this.inTurn(async () => {
      const id = await this.data.idFor(`only here ${this.id} ${what}`);
      await this.store([await this.versionWith({ ...piece, id })]);
    });
  }

  /** The person has read a piece as it is here, and nothing private is in it. Any other
   * change keeps the mark. */
  readOver(id: string): Promise<void> {
    return this.inTurn(async () => {
      const piece = this.pieceHere(id);
      if (!piece) throw new ApiError("closed");
      const version = await this.versionWith(piece);
      if (!("piece" in version.now)) throw new ApiError("closed");
      const read = { drafted_from_private: false, drafted_from_outside: false };
      const now = { piece: { ...version.now.piece, ...read } };
      await this.store([{ ...version, now }]);
    });
  }

  /**
   * Stores versions of pieces that are one change, or nothing if one does not fit.
   * They get their `turn` here. What the Scribe does goes through this too.
   */
  writeOwn(versions: OwnPiece[]): Promise<void> {
    return this.inTurn(() => this.store(versions));
  }

  /**
   * Takes back one change. What held before holds again. What an AI did stays among
   * `own` as undone, and a person's own version goes. Also the "no" to a suggestion.
   */
  undoOwn(change: string): Promise<void> {
    const isOne = (one: OwnPiece) => one.change === change;
    const byAi = this.sources.own.some((one) => isOne(one) && one.by === "ai");
    return byAi ? this.settle(change, false) : this.dropOwn(isOne);
  }

  /** Accepts what an AI suggested, or brings back what it did and was undone. */
  acceptOwn(change: string): Promise<void> {
    return this.settle(change, true);
  }

  private settle(change: string, holds: boolean): Promise<void> {
    return this.inTurn(() => this.write((before) => settleChange(before, change, holds)));
  }

  /** Deletes those of the story's own versions and short forms. */
  dropOwn(goes: (one: OwnPiece) => boolean): Promise<void> {
    return this.inTurn(async () => {
      const gone = this.sources.own.filter(goes);
      for (const { id } of gone) await this.data.remove(id);
      if (gone.length > 0) await this.renew();
    });
  }

  /** All versions there are, of every branch. */
  get own(): readonly OwnPiece[] {
    void this.pieces;
    return this.sources.own;
  }

  /** The lorebooks as they are here, for something that leaves the story. */
  given(): readonly StoryBook[] {
    void this.pieces;
    return this.saved ? storyHere(this.saved, this.branch, this.sources, true).books : [];
  }

  /** What lore was called before it got another name in this story or turned out to be
   * another, by the id that it has now. Without names of hidden lore, because that it
   * is the same as something open can be the secret. */
  formerNames({ books: here, same }: Pick<Moment, "books" | "same"> = this): MapName[] {
    const now = new Map(here.flatMap(({ pieces }) => pieces).map(({ id, name }) => [id, name]));
    const { books, own } = this.sources;
    const changed = new Set(own.map(({ piece }) => piece));
    const originals = books.flatMap(({ pieces }) => pieces).filter(({ id }) => changed.has(id));
    const versions = own.flatMap(({ now, what, state }) =>
      "piece" in now && what === "lore" ? [{ ...now.piece, holds: state === "holds" }] : [],
    );
    const all = [...originals.map((one) => ({ ...one, holds: true })), ...versions];
    const plain = (name: string) => name.trim().toLowerCase();
    const hidden = new Set(all.flatMap(({ name, spoiler }) => (spoiler ? [plain(name)] : [])));
    return all.flatMap(({ id, name, holds }) => {
      // It waits for a yes, or the person said no to it.
      if (!holds) return [];
      const is = same.find(({ piece }) => piece === id)?.is ?? id;
      return now.get(is) === name || hidden.has(plain(name)) ? [] : [{ id: is, name }];
    });
  }

  /** The version that a person's change goes into. */
  private async versionWith(piece: Piece): Promise<OwnPiece> {
    const { own, characters, books } = this.sources;
    const shelf = books.find(({ pieces }) => pieces.some(({ id }) => id === piece.id));
    const original =
      characters.find(({ id }) => id === piece.id) ??
      shelf?.pieces.find(({ id }) => id === piece.id) ??
      null;
    const isPersona = this.saved!.personas.some(({ id, kind }) => id === piece.id && kind === "persona");
    const isLore = !this.pieces.has(piece.id);
    const on = this.holding.find((one) => one.piece === piece.id)?.version;
    const id = await ownId(this.data, this.id, piece.id, on);
    const version = editOwn(this.branch.map(stepOf), [...own], {
      piece,
      what: isLore ? "lore" : isPersona ? "persona" : "character",
      book: isLore ? (shelf?.book.id ?? null) : null,
      own_picture: false,
      original,
      id,
      change: crypto.randomUUID(),
      now: Date.now(),
    });
    // It turned out to be another meanwhile.
    if (!version) throw new ApiError("closed");
    return version;
  }

  private store(versions: OwnPiece[]): Promise<void> {
    return this.write((before) => addOwn(before, versions));
  }

  private async write(change: (before: OwnBefore) => OwnWrites): Promise<void> {
    const { data, id: story } = this;
    if (this.isClosed() || !this.saved) throw new ApiError("closed");
    // Another tab may have written some since.
    const { own } = await sourcesOf(data, this.saved, this.heldNow);
    if (this.isClosed()) throw new ApiError("closed");
    const personas = this.saved.personas.map(({ id }) => id);
    const messages = this.tree.messages().map(treeStepOf);
    const { save, remove } = change({ messages, own: [...own], personas });
    const drafts = save.map(
      (one): Draft => ({ id: one.id, collection: "own", parent: story, content: saveOwn(one) }),
    );
    await data.saveAll(drafts);
    for (const id of remove) await data.remove(id);
    await this.renew();
  }

  private async renew(): Promise<void> {
    if (this.saved && !this.isClosed()) await this.loadPieces(this.saved);
    if (!this.isClosed()) this.show();
  }

  /** Who is on stage beside whoever the user plays, in the order of the cast. */
  get stage(): string[] {
    return this.roleplay ? peopleIn(this.roleplay, null).slice(1) : [];
  }

  /** Who hears what is said now. */
  get present(): Present {
    return this.presentIn(null);
  }

  /** Who hears what is said now in a group. Null is the one on stage. */
  presentIn(group: string | null): Present {
    return { known: peopleIn(this.saved!, group) };
  }

  /** The branch as those on stage have heard it. What only another group has heard
   * keeps its place and is empty. Without other groups it is the branch itself. */
  readonly heardHere: readonly SavedMessage[] = $derived.by(() => {
    const { saved, branch } = this;
    if (!saved?.elsewhere.length) return branch;
    return asGroup(saved, branch, null)?.branch ?? [];
  });

  get persona(): Piece | undefined {
    return this.saved && this.pieces.get(this.saved.playing);
  }

  /** Who reads what is said out of character, unless the user picks. */
  get usualReader(): MessageReader {
    return this.saved?.narrator.style === "none" ? "everyone" : { only: "narrator" };
  }

  /** The time and place that hold now. */
  get stamp(): Stamp | undefined {
    const { saved } = this;
    if (!saved) return undefined;
    if (saved.elsewhere.length) return stampAmong(saved, this.heardHere, this.branch, null);
    return this.branch.findLast(isStampHere(saved))?.stamp?.stamp;
  }

  /** The time and place that hold in a group after the message `newest`. */
  stampIn(group: string | null, newest = this.branch.at(-1)?.id ?? null): Stamp | undefined {
    const moment = this.moment(newest, undefined, group);
    return moment && stampAmong(this.saved!, moment.branch, moment.whole, group);
  }

  /** Brings someone into the scene. They know nothing of what was said before. */
  async bring(id: string): Promise<void> {
    await this.trySave([], (now) => ({
      ...now,
      cast: now.cast.map((one) => (one.piece === id ? { ...one, place: "stage" } : one)),
    }));
  }

  /** Shows another version of a message, with what was written after it. */
  async flip(message: SavedMessage, at: number): Promise<void> {
    const version = this.versions(message)[at - 1];
    if (!version) return;
    await this.goTo(this.tree.end(version.id));
  }

  /** Whether more was written after the last message, before the user went back. */
  get goesOn(): boolean {
    const last = this.branch.at(-1);
    return last !== undefined && this.versions({ after: last.id }).length > 0;
  }

  /** Goes on to where the story was before the user went back. */
  async goOn(): Promise<void> {
    const last = this.branch.at(-1);
    if (last) await this.goTo(this.tree.end(last.id));
  }

  /** The roleplay without whoever left with this message. They heard it, so that they
   * were there does not say so. */
  withoutLeavers = (now: SavedRoleplay, _message: string): SavedRoleplay => now;

  /** Makes `newest` the last message, with whoever was there on stage. What
   * came after it stays. */
  async goTo(newest: string): Promise<boolean> {
    const ahead = this.branch.at(-1)?.after;
    const target = this.tree.get(newest);
    // Between versions of the last message nobody comes or goes.
    const beside = target !== undefined && target.after === ahead;
    const { messages } = this.tree.branch(newest);
    return this.trySave([], (now) => ({ ...(beside ? now : this.withoutLeavers(asOf(now, messages), newest)), newest }));
  }

  versions(message: Pick<SavedMessage, "after">): readonly SavedMessage[] {
    // The tree itself is not watched. Every change to it renews the branch.
    void this.branch;
    return this.tree.versions(message);
  }

  /** The message that a correction of the time and place goes on. A persona who has just
   * come to another group has none yet. */
  get stampable(): SavedMessage | undefined {
    return this.heardHere.findLast((one) => !one.out_of_character && !this.isUnheard(one));
  }

  /** The user's own correction, which no AI changes. It holds from the newest
   * message on. */
  async correctStamp(stamp: Stamp): Promise<void> {
    const last = this.stampable;
    if (last) await this.alter(last.id, (now) => ({ ...now, stamp: { stamp, by_hand: true } }));
  }

  /** Whether a message of `heardHere` is one that only another group has heard. */
  isUnheard(message: SavedMessage): boolean {
    return isDeleted(message) && !isDeleted(this.tree.get(message.id) ?? message);
  }

  // Changing the past

  /** Changes a message that is there already. */
  alter(id: string, change: (now: SavedMessage) => SavedMessage): Promise<boolean> {
    return this.trySave(() => this.tree.some([id]).map(change));
  }

  /** Says of what was said about the story who hears it, or whether it holds from now on. */
  regard(ids: readonly string[], how: Partial<NonNullable<SavedMessage["out_of_character"]>>): Promise<boolean> {
    return this.trySave(() =>
      this.tree.some(ids).map((now) => {
        const { out_of_character: aside } = now;
        return aside ? { ...now, out_of_character: { ...aside, ...how } } : now;
      }),
    );
  }

  /** Puts other words in place of a message. What was made from the old ones,
   * such as what the Ledger noted, no longer counts. */
  edit(id: string, text: string): Promise<boolean> {
    return this.alter(id, (now) => reworded(now, text));
  }

  /** Keeps a message out of everything an AI is sent, or lets it back in. */
  hide(id: string, hidden: boolean): Promise<boolean> {
    return this.trySave(() => [
      ...this.tree.some([id]).map((now) => (isDeleted(now) ? now : { ...now, hidden })),
      ...(hidden ? this.nextStamped([id]) : []),
    ]);
  }

  /** Marks a message as worth remembering. */
  mark(id: string, mark: MemoryMark | null): Promise<boolean> {
    return this.alter(id, (now) => ({ ...now, mark }));
  }

  /** What was written after the other versions of a message. It goes with them. */
  besides(message: SavedMessage): readonly SavedMessage[] {
    const others = this.versions(message).filter(({ id }) => id !== message.id);
    return others.flatMap(({ id }) => this.tree.after(id));
  }

  /**
   * Deletes what a message says, in all its versions. Its place stays, so that
   * what follows still hangs together. What followed the other versions could not
   * be reached any more, so it is deleted too.
   */
  async delete(message: SavedMessage): Promise<boolean> {
    const lost = this.besides(message).map(({ id }) => id);
    const versions = this.versions(message).map(({ id }) => id);
    const pictures = this.versions(message).flatMap(({ picture }) => picture?.picture ?? []);
    try {
      // While the messages still tell which versions rest on them. If it breaks off,
      // the next try finds the rest.
      await this.dropResting(lost, versions);
      // The last ones before those they follow. If it breaks off, what is left can
      // still be reached and deleted again.
      for (const id of lost.reverse()) await this.data.remove(id);
      // The message stays as an empty place, so its pictures do not go by themselves.
      const others = await this.picturesBut(versions);
      for (const id of pictures) {
        if (!others?.has(id)) await this.data.removePicture(id);
      }
    } catch {
      if (!this.isClosed()) this.unsaved = "Not everything could be deleted. Try again.";
      return false;
    }
    const saved = await this.trySave(() => [
      ...this.tree.some(versions).map((one) => emptiedIn(this.saved!, this.branch, one)),
      ...this.nextStamped(versions),
    ]);
    if (saved) void this.clean(versions);
    try {
      // What was written from them in the meantime.
      await this.dropResting(lost, versions);
    } catch {
      if (!this.isClosed()) this.unsaved = "Not everything could be deleted. Try again.";
      return false;
    }
    return saved;
  }

  /** What says from now on where and when it is, once these no longer do. */
  private nextStamped(gone: readonly string[]): SavedMessage[] {
    const next = this.saved && stampedNext(this.saved, this.branch, gone);
    return next ? [next] : [];
  }

  /** Deletes the story's own versions that began at the messages in `lost`, or that an
   * AI wrote down from any of these messages. They say the same in other words. */
  private async dropResting(lost: readonly string[], emptied: readonly string[]): Promise<void> {
    const gone = new Set([...lost, ...emptied]);
    const goes = ({ from, because }: OwnPiece) =>
      (from !== null && lost.includes(from)) || because.some((one) => gone.has(one.message));
    const going = new Set(this.sources.own.filter(goes).map(({ id }) => id));
    await this.keepLimits(going);
    await this.dropOwn(({ id }) => going.has(id));
  }

  /** What the person said about who may read a piece counts for the whole story, so it
   * stays when the version goes with its message. The words of the version do not. */
  private keepLimits(going: ReadonlySet<string>): Promise<void> {
    return this.inTurn(async () => {
      const { own, characters, books } = this.sources;
      const originals = [...characters, ...books.flatMap(({ pieces }) => pieces)];
      const drafts = own.filter(({ id }) => going.has(id)).flatMap((one): Draft[] => {
        const { by, now, piece } = one;
        if (by !== "person" || !("piece" in now)) return [];
        const others = own.filter((other) => other.piece === piece && !going.has(other.id));
        const mine = others.filter((other) => other.by === "person");
        if (mine.some(({ written }) => written > one.written)) return [];
        const isOpen = !now.piece.spoiler && now.piece.sections.every(({ reader }) => reader === "everyone");
        if (isOpen && one.gone.length === 0 && mine.length === 0) return [];
        const base =
          originals.find(({ id }) => id === piece) ?? others.flatMap(({ now }) => ("piece" in now ? [now.piece] : []))[0];
        // Nothing of it is left that somebody could read.
        if (!base) return [];
        const sections = now.piece.sections.map((section) => ({ ...section, title: "", text: "", traits: undefined }));
        // No version holds what a persona wishes for.
        const rest = { ...base, picture: null, limits: [], wishes: [], for_story: false, spoiler: now.piece.spoiler, sections };
        const content = saveOwn({ ...one, id: crypto.randomUUID(), own_picture: false, original: null, now: { piece: rest } });
        return [{ id: content.id, collection: "own", parent: this.id, content }];
      });
      if (drafts.length > 0) await this.data.saveAll(drafts);
    });
  }

  /** The pictures that all messages but these use. Undefined if some of the story
   * cannot be read, because then nobody knows. */
  private async picturesBut(ids: readonly string[]): Promise<Set<string> | undefined> {
    const messages = await this.data.list<SavedMessage>("message", this.id);
    // What waits for someone to pick may be used either way.
    const conflicts = await this.data.conflicts();
    const waiting = conflicts.flatMap(({ mine, theirs }) => [mine, theirs]) as typeof messages;
    const used = new Set<string>();
    for (const item of [...messages, ...waiting]) {
      if (item?.collection !== "message" || ids.includes(item.id)) continue;
      if (item.state !== "open") return undefined;
      if (item.content.picture) used.add(item.content.picture.picture);
    }
    return used;
  }

  /**
   * Deletes pictures of these messages that nothing uses, which are left behind
   * when something broke off. Call it once the messages are saved. `replaced` is
   * one that they showed before, and may hang on another message. If it fails, the
   * next time makes up for it.
   */
  async clean(ids: readonly string[], replaced?: string): Promise<void> {
    for (const id of ids) this.unclean.add(id);
    try {
      await this.data.sync();
      for (const id of this.unclean) {
        // A story that is only partly here does not show all that is used.
        if (this.isClosed() || !this.whole) return;
        const used = await this.picturesBut([]);
        if (!used || used.size > MOST_KEPT) return;
        if (replaced && !used.has(replaced)) await this.data.removePicture(replaced);
        replaced = undefined;
        await this.data.keepPictures(id, [...used]);
        this.unclean.delete(id);
      }
    } catch {
      // Not connected, or the message was changed elsewhere just now.
    }
  }

  /** Deletes the picture of a message for good. */
  async removePicture(id: string): Promise<boolean> {
    const picture = this.find(id)?.picture?.picture;
    if (!picture) return true;
    try {
      const others = await this.picturesBut([id]);
      if (!others?.has(picture)) await this.data.removePicture(picture);
    } catch {
      if (!this.isClosed()) {
        this.unsaved = "The picture could not be deleted. It needs a connection to the server.";
      }
      return false;
    }
    const saved = await this.alter(id, (now) =>
      now.picture?.picture === picture ? { ...now, picture: null } : now,
    );
    if (saved) void this.clean([id]);
    return saved;
  }

  /** The name of a character or persona today. */
  nameOf(speaker: Speaker): string {
    if (speaker === "narrator") return "The narrator";
    if (speaker === "outside") return "The AI";
    return calledIn(this.pieces, speakerId(speaker)) ?? "Someone";
  }

  find(id: string): SavedMessage | undefined {
    return this.tree.get(id);
  }

  /** Lets an AI service read this story from now on. */
  allow({ service }: Pick<ModelRef, "service">): Promise<boolean> {
    return this.trySave([], (now) =>
      now.readers.some((one) => sameService(one, service))
        ? now
        : { ...now, readers: [...now.readers, service] },
    );
  }

  /** Asks again before this AI service reads any more of the story. */
  disallow(service: ServiceRef): Promise<boolean> {
    return this.trySave([], (now) => ({
      ...now,
      readers: now.readers.filter((one) => !sameService(one, service)),
    }));
  }

  /**
   * Everything the engine needs, as of the message `newest`. `then` gives how the
   * people stood, if that was not as they do now. With a `group` it is what that
   * one knows, and undefined if there is no such group. Null is the one on stage.
   */
  moment(
    newest: string | null,
    then?: SavedRoleplay,
    group: string | null = null,
  ): Moment | undefined {
    const now = then ?? this.saved;
    if (!now) return undefined;
    const { messages } = this.tree.branch(newest);
    const { roleplay, pieces, books, same, short, holding } = storyHere(now, messages, this.sources);
    const changed = describedAnew(messages, this.sources.own, holding);
    const whole = this.asHere(messages, same);
    const ways = roleplay.map.on ? this.ways(same) : [];
    const shared = { whole, group, pieces, books, same, short, changed, ways, beyond: this.sources.beyond };
    if (group === null && roleplay.elsewhere.length === 0) {
      const start = startOf(roleplay, whole);
      // Before the first words an AI would not know where it starts.
      const from = start && whole.length === 0 ? [startLine(start)] : whole;
      return { roleplay, branch: stampedHere(roleplay, from), ...shared };
    }
    const view = asGroup(roleplay, whole, group);
    return view ? { ...view, ...shared } : undefined;
  }

  /** The roleplay as people stood when this message was written, for another
   * version of it. */
  before(message: SavedMessage): (now: SavedRoleplay) => SavedRoleplay {
    const { messages } = this.tree.branch(message.after);
    return (now) => asOf(now, [...messages, message]);
  }

  /** The moment as it is now for those on stage. */
  get momentNow(): Moment | undefined {
    return this.moment(this.branch.at(-1)?.id ?? null);
  }

  /** The moment of a message that is there, as those who heard it know it. */
  momentOf(message: SavedMessage): Moment | undefined {
    const then = this.saved && this.before(message)(this.saved);
    return then && this.moment(message.id, then, groupThatHeard(then, message));
  }

  /** Makes `newest` the last message on screen. What came after it is kept as
   * another version. */
  async rewind(newest: string | null, change = (now: SavedRoleplay) => now): Promise<void> {
    await this.trySave([], (now) => ({ ...change(now), newest }));
  }

  message(
    content: Pick<SavedMessage, "from" | "name" | "text"> & Partial<SavedMessage>,
    after = this.branch.at(-1)?.id ?? null,
  ): SavedMessage {
    // Clocks can jump back, and versions are told apart by their time.
    const before = this.versions({ after }).at(-1)?.written ?? 0;
    const written = Math.max(Date.now(), before + 1);
    return {
      ...(EMPTY as SavedMessage),
      id: crypto.randomUUID(),
      after,
      written,
      present: this.present,
      ...content,
    };
  }
}

/** Tells the engine where a story starts, before anything is said in it. It knows it by its
 * id, and nothing of it is a message. */
const startLine = (stamp: Stamp): SavedMessage => ({
  ...(EMPTY as SavedMessage),
  id: "00000000-0000-0000-0000-000000000000",
  after: null,
  written: 0,
  present: "unknown",
  from: "narrator",
  name: "",
  text: "",
  stamp: { stamp, by_hand: false },
});

/** The roleplay with only those on stage who were `present`. Undefined leaves
 * everyone where they are. */
export function onStage(saved: SavedRoleplay, present: Present | undefined): SavedRoleplay {
  if (present === undefined || present === "unknown") return saved;
  const here = new Set(present.known);
  const cast = saved.cast.map((one): typeof one => {
    // Whom the user plays is there anyway. What was chosen for later stays.
    if (one.piece === saved.playing) return one;
    if (here.has(one.piece)) return { ...one, place: "stage" };
    return one.place === "stage" ? { ...one, place: "away" } : one;
  });
  return { ...saved, cast };
}

/** The roleplay with everybody where they were after the last of these messages. */
function asOf(now: SavedRoleplay, messages: SavedMessage[]): SavedRoleplay {
  // Only a persona can be somewhere else than the others.
  if (now.may_split && now.personas.length > 1) return groupsAt(now, messages);
  return onStage(now, messages.findLast((message) => !isDeleted(message))?.present);
}

/** A message with other words. The mark was for the old ones. */
export const reworded = (now: SavedMessage, text: string): SavedMessage => ({
  ...now,
  text,
  revision: now.revision + 1,
  mark: null,
});

const NOTHING: Sources = {
  characters: [],
  books: [],
  own: [],
  damaged: [],
  unknown: [],
  limitsUnknown: false,
  beyond: [],
  named: new Set(),
  held: () => [],
};

/** A message that does not open any more shows what it last said. It counts as
 * hidden, so no AI is sent it until the user saves it again. */
function readable(item: Item<SavedMessage>): SavedMessage[] {
  const isOpen = item.state === "open";
  const content = isOpen ? item.content : item.last;
  if (!content) return [];
  try {
    const message = openMessage(JSON.stringify(content));
    return [isOpen ? message : { ...message, hidden: true }];
  } catch (error) {
    if (error instanceof SavedError) return [];
    throw error;
  }
}

export function saveProblem(error: unknown, also = " Your words are still here."): string {
  if (error instanceof SavedError || (error instanceof ApiError && error.code === "too_large")) {
    return "That is too long to save. Shorten it and try again.";
  }
  return `That could not be saved on this device.${also}`;
}
