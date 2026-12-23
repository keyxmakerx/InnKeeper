import {
  emptyMessage,
  openMessage,
  openRoleplay,
  SavedError,
  saveMessage,
  saveRoleplay,
} from "../../engine/saved";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Book } from "../../protocol/Book";
import type { MemoryMark } from "../../protocol/MemoryMark";
import type { MessageReader } from "../../protocol/MessageReader";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Outfit } from "../../protocol/Outfit";
import type { Piece } from "../../protocol/Piece";
import type { Present } from "../../protocol/Present";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Speaker } from "../../protocol/Speaker";
import type { Stamp } from "../../protocol/Stamp";
import { sameService } from "../ai/stream";
import { ApiError, type Change, type Data, type Draft, type Item } from "../data";
import type { Moment } from "./scene";
import { withOutfit, withStarts } from "./starts";
import { Tree } from "./tree";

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
  pieces = $state.raw<ReadonlyMap<string, Piece>>(new Map());
  /** The lorebooks of the roleplay and of its cast. */
  books = $state.raw<readonly StoryBook[]>([]);
  /** Names of pieces and books that do not open any more. No AI is told of them. */
  damaged = $state.raw<readonly string[]>([]);
  /** Whether one of the user's own personas is among those, so that no AI can be told
   * what they do not want. */
  limitsUnknown = $state(false);
  /** Why the last change could not be saved. */
  unsaved = $state<string>();

  private tree = new Tree();
  /** Messages that may still have pictures nobody uses. */
  private readonly unclean = new Set<string>();
  private readonly unsubscribe: () => void;
  private queue: Promise<unknown> = Promise.resolve();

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
    this.saved = saved;
    this.show();
    this.state = "open";
    if (!this.whole) void this.fetchRest();
  }

  /** On a new device the chat can be there before its messages are. */
  private async fetchRest(): Promise<void> {
    const { data, id } = this;
    try {
      let before: number | undefined;
      while (!this.whole && !this.isClosed()) {
        // What arrives is announced, and `heard` takes it in.
        const next = await data.fetchPage("message", id, before);
        await this.queue;
        if (next === null) return;
        before = next;
      }
    } catch (error) {
      // The ordinary sync brings them later. Until then the screen says so.
      if (!(error instanceof ApiError)) throw error;
    }
  }

  private async loadPieces(saved: SavedRoleplay): Promise<void> {
    const damaged: string[] = [];
    const own = saved.personas.filter(({ kind }) => kind !== "player").map(({ id }) => id);
    const personas: string[] = [];
    const pieces = await Promise.all(
      peopleOf(saved).map((id) => this.read<Piece>(id, own.includes(id) ? personas : damaged)),
    );
    const known = pieces.filter((piece) => piece !== undefined);
    const shelf = shelfOf(saved, known);
    const books = await Promise.all(
      [...shelf].map(async (id): Promise<StoryBook[]> => {
        const book = await this.read<Book>(id, damaged);
        if (!book) return [];
        const lore = await this.data.list<Piece>("lore", id);
        return [{ book, pieces: lore.flatMap((item) => opened(item, damaged) ?? []) }];
      }),
    );
    if (this.isClosed()) return;
    this.pieces = new Map(known.map((piece) => [piece.id, piece]));
    this.books = books.flat();
    this.damaged = [...new Set([...personas, ...damaged])];
    this.limitsUnknown = personas.length > 0;
  }

  private async read<T extends { name: string }>(id: string, damaged: string[]) {
    const item = await this.data.get<T>(id);
    return item && opened(item, damaged);
  }

  /** Lets go of everything. Also call it when the screen goes away. */
  close(): void {
    if (this.isClosed()) return;
    this.state = "closed";
    this.unsubscribe();
    this.onend();
    this.saved = undefined;
    this.branch = [];
    this.tree = new Tree();
    this.pieces = new Map();
    this.books = [];
    this.damaged = [];
    this.limitsUnknown = false;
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
    const named = this.saved ? idsIn(this.saved, this.pieces) : new Set<string>();
    const pieces = changes.some(
      ({ id, parent }) => named.has(id) || (parent !== null && named.has(parent)),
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

  /** Works out what is on screen. */
  private show(): void {
    if (!this.saved) return;
    const tree = this.tree;
    let { newest } = this.saved;
    // The other device's roleplay can arrive before its last message.
    const missing = newest !== null && !tree.get(newest);
    if (missing) newest = tree.latest();
    const { messages, whole } = tree.branch(newest);
    this.branch = messages;
    this.whole = whole && !missing;
  }

  // Saving

  /** One change after another, so that none is made from old content. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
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
        const pieces = await Promise.all(joining.map((one) => this.read<Piece>(one, [])));
        if (this.isClosed()) throw new ApiError("closed");
        after = withStarts(after, pieces.filter((piece) => piece !== undefined));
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

  /** Saves an outfit with somebody. It is theirs in every story. Outfits never leave
   * with a character, so a story drafted from a private one does not mark them. If
   * they ever do, `drafted_from_private` has to come along. */
  async saveOutfit(whose: string, outfit: Outfit): Promise<boolean> {
    try {
      await this.inTurn(async () => {
        const item = await this.data.get<Piece>(whose);
        if (this.isClosed() || item?.state !== "open") throw new ApiError("closed");
        const { id, collection, parent, content } = item;
        await this.data.save({ id, collection, parent, content: withOutfit(content, outfit) });
      });
      this.unsaved = undefined;
      return true;
    } catch (error) {
      if (!this.isClosed()) this.unsaved = saveProblem(error, "");
      return false;
    }
  }

  /** Who is on stage beside whoever the user plays, in the order of the cast. */
  get stage(): string[] {
    return (this.saved?.cast ?? [])
      .filter(({ piece, place }) => place === "stage" && piece !== this.saved?.playing)
      .map(({ piece }) => piece);
  }

  /** Who hears what is said now. */
  get present(): Present {
    return { known: [this.saved!.playing, ...this.stage] };
  }

  get persona(): Piece | undefined {
    return this.saved && this.pieces.get(this.saved.playing);
  }

  /** Who reads what is said out of character, unless the user picks. */
  get usualReader(): MessageReader {
    return this.saved?.narrator.style === "none" ? "everyone" : { only: "narrator" };
  }

  /** The time and place that hold now. */
  get stamp(): Stamp | undefined {
    return this.branch.findLast(({ stamp }) => stamp)?.stamp?.stamp;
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

  /** Who was there when this message was written. Undefined if nobody knows. */
  presentAt(newest: string | null): Present | undefined {
    const { messages } = this.tree.branch(newest);
    return messages.findLast((message) => !isDeleted(message))?.present;
  }

  /** Makes `newest` the last message, with whoever was there on stage. What
   * came after it stays. */
  async goTo(newest: string): Promise<boolean> {
    const ahead = this.branch.at(-1)?.after;
    const target = this.tree.get(newest);
    // Between versions of the last message nobody comes or goes.
    const beside = target !== undefined && target.after === ahead;
    const present = beside ? undefined : this.presentAt(newest);
    return this.trySave([], (now) => ({ ...onStage(now, present), newest }));
  }

  versions(message: Pick<SavedMessage, "after">): readonly SavedMessage[] {
    // The tree itself is not watched. Every change to it renews the branch.
    void this.branch;
    return this.tree.versions(message);
  }

  /** The user's own correction, which no AI changes. It holds from the newest
   * message on. */
  async correctStamp(stamp: Stamp): Promise<void> {
    const last = this.branch.findLast((message) => !message.out_of_character);
    if (last) await this.alter(last.id, (now) => ({ ...now, stamp: { stamp, by_hand: true } }));
  }

  // Changing the past

  /** Changes a message that is there already. */
  alter(id: string, change: (now: SavedMessage) => SavedMessage): Promise<boolean> {
    return this.trySave(() => this.tree.some([id]).map(change));
  }

  /** Puts other words in place of a message. What was made from the old ones,
   * such as what the Ledger noted, no longer counts. */
  edit(id: string, text: string): Promise<boolean> {
    return this.alter(id, (now) => reworded(now, text));
  }

  /** Keeps a message out of everything an AI is sent, or lets it back in. */
  hide(id: string, hidden: boolean): Promise<boolean> {
    return this.alter(id, (now) => (isDeleted(now) ? now : { ...now, hidden }));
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
      // First, and the last ones before those they follow. If it breaks off, what
      // is left can still be reached and deleted again.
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
    const saved = await this.trySave(() => this.tree.some(versions).map(emptyMessage));
    if (saved) void this.clean(versions);
    return saved;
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
    const piece = this.pieces.get(speakerId(speaker));
    return piece?.voice?.called || piece?.name || "Someone";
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

  /** Everything the engine needs, as of the message `newest`, with those on
   * stage who were `present`, or who are there now. */
  moment(newest: string | null, present?: Present): Moment | undefined {
    const { saved, pieces, books } = this;
    const roleplay = saved && onStage(saved, present);
    return roleplay && { roleplay, branch: this.tree.branch(newest).messages, pieces, books };
  }

  /** Makes `newest` the last message on screen. What came after it is kept as
   * another version. */
  async rewind(newest: string | null): Promise<void> {
    await this.trySave([], (now) => ({ ...now, newest }));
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

/** A message with other words. The mark was for the old ones. */
export const reworded = (now: SavedMessage, text: string): SavedMessage => ({
  ...now,
  text,
  revision: now.revision + 1,
  mark: null,
});

const peopleOf = (saved: SavedRoleplay): string[] => [
  ...saved.cast.map(({ piece }) => piece),
  ...saved.personas.map(({ id }) => id),
];
const shelfOf = (saved: SavedRoleplay, people: Iterable<Piece>): Set<string> =>
  new Set([...saved.books, ...[...people].flatMap(({ voice }) => voice?.books ?? [])]);
/** Everything a story is made of, whether it is here yet or not. */
const idsIn = (saved: SavedRoleplay, pieces: ReadonlyMap<string, Piece>): Set<string> =>
  new Set([...peopleOf(saved), ...shelfOf(saved, pieces.values())]);

/** What a record holds. If it was altered or does not open, its name goes into
 * `damaged`, and nothing of it may reach an AI. */
function opened<T extends { name: string }>(item: Item<T>, damaged: string[]): T | undefined {
  if (item.state === "open") return item.content;
  damaged.push(item.last?.name ?? "Something without a name");
  return undefined;
}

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
