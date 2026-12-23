import { castOf, metIn, sharedMessages, sharedStory, splitGroup, stampsToHear, takeGoing, takeMessage, takePersona } from "../../engine";
import { messagesHere } from "../../engine/own";
import { emptyMessage, openMessage, openRoleplay, saveMessage, saveRoleplay } from "../../engine/saved";
import type { Behind } from "../../engine/types/Behind";
import type { Ids } from "../../engine/types/Ids";
import type { Same } from "../../engine/types/Same";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Going } from "../../protocol/Going";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { MessageStamp } from "../../protocol/MessageStamp";
import type { PlayerMessage } from "../../protocol/PlayerMessage";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { TogetherState } from "../../protocol/TogetherState";
import { sameService } from "../ai/stream";
import { groupOf, peopleIn } from "../chat/groups";
import { meanwhileOf, withMeanwhile } from "../chat/personas";
import { emptiedIn, stampedNext, stampFor, stampIn } from "../chat/stamps";
import { type Marked, marked } from "../characters/drafted";
import { sourcesOf, storyHere, unplaced } from "../chat/sources";
import { isDeleted, isPerson, reworded, speakerId } from "../chat/story.svelte";
import { Tree } from "../chat/tree";
import { inTurnFor, shareTurns } from "../chat/one-by-one";
import { ApiError, type Change, type Data, type Draft, type Item } from "../data";
import { ask, type Describe, missingFor } from "./agreed.svelte";
import { Album, type Draw, drawAnew, isNoPicture, shownIn, withPictureId } from "./album";
import type { Bookmark, HostBook, Known, Person } from "./book";
import { agreedFrom } from "./desk";
import { type Going as MapsGoing, MapsOut, type Out } from "./maps";
import type {
  CastRecord,
  HostMessage,
  MapRecord,
  MapsRecord,
  NotesRecord,
  OthersMessage,
  PlaceRecord,
  SecretRecord,
  ServiceShown,
  Shown,
  StoryRecord,
  StoryStore,
  WhereRecord,
} from "./parts";
import { heldBy } from "./parts";
import { type Entry, isAboutContent, type Shared, type Write } from "./shared";
import { isOldEnough } from "./words";

/** The server takes this many writes at once. */
const AT_ONCE = 100;
/** And 8 MiB. A letter can take three bytes, and locked they take a third more. */
const MOST_TEXT = 1_500_000;
/** Others may write while the host's browser does. */
const ROUNDS = 10;
/** A portrait that did not arrive is asked for again after this. */
const BRING_AGAIN_MS = 60_000;

export interface Unanswered {
  service: ServiceRef;
  shown: ServiceShown;
  /** Names of those who have not said yes. */
  missing: string[];
}

/** A message that somebody else has sent. */
export interface Arrival {
  id: string;
  /** Who went off with it, if whom the host plays was with them and stays. */
  left: readonly string[];
}

export interface HostOptions {
  data: Data;
  book: Bookmark<HostBook>;
  shared: Shared;
  /** What the others are told about an AI service. */
  describe: Describe;
  /** Whether this window is the one that plays. Another one changes nothing for the others. */
  plays: () => boolean;
  draw?: Draw;
}

/** What has to be done before the others get anything new. */
class NotYet extends Error {
  constructor(readonly reason: /** Somebody has no stated age of 18 or over. */ "age" | /** See `unread`. */ "private" | /** See `goOnWithout`. */ "unsure") {
    super(reason);
  }
}

/** Somebody who comes in would get what still waits here for the others. */
export class StillWaits extends Error {}

/** The story as the others get it: with its own versions of everybody in it. */
interface Given {
  /** With one entry for those who are the same. */
  roleplay: SavedRoleplay;
  /** The host's own, and whoever was met and has left the cast. */
  pieces: ReadonlyMap<string, Piece>;
  /** As they are here. Undefined if the story has nothing of its own, so that nobody has
   * to read them all. */
  books?: readonly StoryBook[];
  same: readonly Same[];
  /** Changes in this story that do not open, and nobody knows what they are about. */
  unknown: readonly string[];
}

/**
 * The host plays from their own records, as always. This stands between the
 * playing screen and those records: what may leave goes on to the shared story,
 * and what the others write comes in.
 *
 * It is also the one place that decides which AI services read the story:
 * `readers` never holds one that somebody in it has not agreed to.
 */
export class HostStore implements StoryStore {
  /** Why the others do not see the newest yet. */
  behind: "offline" | "failed" | NotYet["reason"] | undefined;

  private readonly data: Data;
  private readonly book: Bookmark<HostBook>;
  private readonly shared: Shared;
  private readonly describe: Describe;
  private readonly plays: () => boolean;
  private readonly unsubscribe: (() => void)[];
  /** The host's own messages, kept up to date. */
  private tree = new Tree();
  private stale = new Set<string>();
  private loaded = false;
  private loading: Promise<void> | undefined;
  /** Those who turned out to be another, as the others know it. */
  private same: readonly Same[] = [];
  /** The same, as the story is now. Undefined until that has been looked up. */
  private sameNow: readonly Same[] | undefined;
  /** What the story was put together from, apart from its messages. */
  private parts: ReadonlySet<string> = new Set();
  /** What the host goes on without. */
  private passed: ReadonlySet<string> = new Set();
  /** One change to all of this after another. Whatever changes the story from here has
   * the story's own turn first, as the playing screen does, see `inTurnFor`. */
  private saving: Promise<unknown> = Promise.resolve();
  private working: Promise<void> | undefined;
  private again = false;
  private closed = false;
  /** What each thing of the host is called in the shared story. */
  private readonly names = new Map<string, string>();
  /** The id that somebody else's message has in the host's records, and in the shared story. */
  private readonly taken = new Map<string, string>();
  private readonly given = new Map<string, string>();
  /** What was compared with the shared story before, so that a long one is not done anew. */
  private compared = new Map<string, { own: SavedMessage; stamp: MessageStamp | null; entry: Entry | undefined; vault: string }>();
  private readonly album: Album;
  private readonly maps: MapsOut;
  private readonly draw: Draw;
  /** Portraits that somebody brought and that are none. */
  private readonly notTaken = new Set<string>();
  /** Those that are here and not saved yet, by their hashes. */
  private readonly brought = new Map<string, Uint8Array>();
  /** Those that are on their way, or are asked for again later. */
  private readonly bringing = new Set<string>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** Pictures that no record names once what is under way has been written. */
  private unnamed: string[] = [];
  /** The newest messages that only the host has: a scene that nobody of the others knows
   * of, or an answer to the host alone. They can still be shared, because nothing that
   * the others have comes after them. */
  alone: readonly SavedMessage[] = [];
  /** What came in from the others, until the playing screen has followed it. */
  arrived: readonly Arrival[] = [];
  private readonly listeners = new Set<() => void>();

  constructor({ data, book, shared, describe, plays, draw = drawAnew }: HostOptions) {
    this.data = data;
    // The page of the map has the story open without this store.
    shareTurns(this, data);
    this.book = book;
    this.shared = shared;
    this.describe = describe;
    this.plays = plays;
    this.draw = draw;
    this.album = new Album(shared, (own) => data.loadPicture(own), draw);
    this.maps = new MapsOut(data, (own) => this.nameFor(own));
    this.unsubscribe = [data.subscribe((changes) => this.heard(changes)), shared.subscribe(() => this.kick())];
  }

  close(): void {
    this.closed = true;
    for (const stop of this.unsubscribe) stop();
    this.listeners.clear();
    for (const timer of this.timers) clearTimeout(timer);
    this.maps.close();
    this.tree = new Tree();
  }

  /** Calls back when the two stories have been brought together. */
  onchange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** What other devices have changed. Before this window begins to play, so that nobody
   * is shown whom the host has just put out of sight elsewhere. */
  async freshen(): Promise<void> {
    await this.data.sync().catch((error: unknown) => {
      if (!(error instanceof ApiError)) throw error;
    });
    await this.book.read();
  }

  // What the playing screen asks of a store

  get problem() {
    return this.data.problem;
  }
  subscribe: Data["subscribe"] = (listener) => this.data.subscribe(listener);
  fetchPage: Data["fetchPage"] = (...where) => this.data.fetchPage(...where);
  sync: Data["sync"] = () => this.data.sync();
  conflicts: Data["conflicts"] = () => this.data.conflicts();
  idFor: Data["idFor"] = (what) => this.data.idFor(what);
  savePicture: Data["savePicture"] = (...picture) => this.data.savePicture(...picture);
  loadPicture: Data["loadPicture"] = (id) => this.data.loadPicture(id);
  removePicture: Data["removePicture"] = (id) => this.data.removePicture(id);
  keepPictures: Data["keepPictures"] = (...used) => this.data.keepPictures(...used);

  async get<T>(id: string): Promise<Item<T> | undefined> {
    const theirs = personaIn(this.book.now, id);
    if (theirs) return theirs as Item<T>;
    const item = await this.data.get<T>(id);
    if (id !== this.book.now.chat || item?.state !== "open") return item;
    // Also if something else has written to the record.
    const story = item.content as SavedRoleplay;
    const readers = await this.agreed(story.readers ?? []);
    return { ...item, content: { ...story, readers } as T };
  }

  list: Data["list"] = (...where) => this.data.list(...where);

  async save(draft: Draft): Promise<string> {
    return (await this.saveAll([draft]))[0]!;
  }

  saveAll(drafts: Draft[]): Promise<string[]> {
    return this.inTurn(async () => {
      const { chat, people } = this.book.now;
      if (drafts.some(({ id }) => people.some(({ persona }) => persona && persona.id === id))) throw new ApiError("forbidden");
      const mended = await this.mend(drafts);
      const ids = await this.data.saveAll(mended);
      if (mended.some((one) => one.id === chat || one.parent === chat)) this.kick();
      return ids;
    });
  }

  async remove(id: string): Promise<void> {
    await this.inTurn(() => this.data.remove(id));
    this.kick();
  }

  /** The playing screen is done with what came in first. */
  followed(): void {
    this.arrived = this.arrived.slice(1);
  }

  /** Nobody can follow what was deleted before its turn came, or belongs to another
   * version of the story by now. What the screen only has not shown yet stays. True if
   * it is gone. */
  forget(id: string): Promise<boolean> {
    return this.inTurn(async () => {
      const story = await this.story();
      await this.load();
      if (this.tree.branch(story?.newest ?? null).messages.some((one) => one.id === id)) return false;
      this.arrived = this.arrived.filter((one) => one.id !== id);
      return true;
    });
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.saving.then(task);
    this.saving = result.catch(() => undefined);
    return result;
  }

  // Saving in the host's own records

  private async mend(drafts: readonly Draft[]): Promise<Draft[]> {
    const { chat } = this.book.now;
    const isOurs = (one: Draft) => one.collection === "message" && one.parent === chat;
    if (!drafts.some((one) => one.id === chat || isOurs(one))) return [...drafts];
    const now = await this.story();
    await this.load();
    const done: Draft[] = [];
    for (const draft of drafts) {
      if (isOurs(draft)) done.push({ ...draft, content: this.mendMessage(asMessage(draft.content), now) });
      else if (draft.id === chat) done.push({ ...draft, content: await this.mendStory(asStory(draft.content), now) });
      else done.push(draft);
    }
    return done;
  }

  private mendMessage(message: SavedMessage, now: SavedRoleplay | undefined): unknown {
    const known = this.tree.get(message.id);
    const isTheirs = isPerson(message.from) && this.personOf(message.from.persona) !== undefined;
    // The host may take away what somebody else wrote, and never put other words there.
    if (isTheirs && (!known || (known.text !== message.text && !isDeleted(message)))) throw new ApiError("forbidden");
    if (known || !now) return plain(message);
    // Somebody wrote while this was being written. It comes after theirs.
    const since = this.tree.branch(now.newest).messages;
    const at = since.findIndex(({ id }) => id === message.after);
    const later = message.after === null ? since : at < 0 ? [] : since.slice(at + 1);
    const onlyTheirs = later.every(({ from }) => isPerson(from) && this.personOf(from.persona));
    return plain(later.length > 0 && onlyTheirs ? { ...message, after: later.at(-1)!.id } : message);
  }

  private async mendStory(next: SavedRoleplay, now: SavedRoleplay | undefined): Promise<unknown> {
    const mended = this.withPeople(next, now?.playing);
    const readers = await this.agreed(mended.readers);
    const refused = mended.readers.filter((one) => !readers.some((other) => sameService(one, other)));
    if (refused.length > 0) await this.want(refused);
    return JSON.parse(saveRoleplay({ ...mended, readers })) as unknown;
  }

  private personOf(persona: string): Person | undefined {
    return this.book.now.people.find((one) => one.persona?.id === persona);
  }

  /** Everybody at the table stands by: on stage, and no AI writes for them. */
  private withPeople(story: SavedRoleplay, playing: string | undefined): SavedRoleplay {
    let next = story;
    for (const { persona, gone } of this.book.now.people) {
      if (!persona) continue;
      const { id } = persona;
      if (!next.personas.some((one) => one.id === id)) {
        next = { ...next, personas: [...next.personas, { id, kind: "player" }] };
      }
      const member = next.cast.find(({ piece }) => piece === id);
      if (gone && meanwhileOf(next, id) !== "leaves") next = withMeanwhile(next, id, "leaves");
      else if (!gone && (!member || !member.muted)) next = withMeanwhile(next, id, "stands_by");
    }
    // Nobody plays somebody else's persona.
    if (this.personOf(next.playing)) {
      const own = next.personas.find(({ id }) => !this.personOf(id));
      next = { ...next, playing: playing && !this.personOf(playing) ? playing : own!.id };
    }
    return next;
  }

  // Which AI services read the story

  /** Those of them that everybody in the story has said yes to. */
  async agreed(services: readonly ServiceRef[]): Promise<ServiceRef[]> {
    await Promise.all(services.map((one) => this.show(one)));
    // Another window may have let somebody in who has agreed to less.
    await this.book.read();
    return services.filter((one) => missingFor(this.book.now, one, this.describe).length === 0);
  }

  async show(service: ServiceRef): Promise<ServiceShown> {
    const id = await this.nameFor(`service/${JSON.stringify(service)}`);
    const known = this.book.now.described.find((one) => sameService(one.service, service));
    const now = this.describe(service);
    if (now && (now.name !== known?.name || now.local !== known.local)) {
      await this.book.change((book) => {
        const others = book.described.filter((one) => !sameService(one.service, service));
        return { ...book, described: [...others, { service, id, ...now }] };
      });
    }
    // Without a connection it is still the one that everybody said yes to.
    const { name, local } = now ?? known ?? { name: "An AI service", local: false };
    return { id, name, local };
  }

  /** Asks everybody whether these may read the story. */
  async want(services: readonly ServiceRef[]): Promise<void> {
    await ask(this.book, services);
    this.kick();
  }

  async noLongerWant(service: ServiceRef): Promise<void> {
    await this.book.change((now) => ({ ...now, wanted: now.wanted.filter((one) => !sameService(one, service)) }));
    this.kick();
  }

  /** Whether the story holds sexual content. If it does from now on, everybody is asked. */
  async stateExplicit(explicit: boolean): Promise<void> {
    if (explicit && (await this.withoutAge()).length > 0) throw new ApiError("forbidden");
    await this.book.change((now) => ({ ...now, wants_explicit: explicit, explicit: explicit && now.explicit }));
    this.kick();
  }

  /** Names of the host's own personas and characters that are part of the story and are
   * not stated to be 18 or older. In a story with sexual content nobody gets them. */
  async withoutAge(given?: Given): Promise<string[]> {
    const story = await this.story();
    if (!story) return [];
    const now = given ?? (await this.asGiven(story));
    const young = (await this.ownPieces(now)).filter((piece) => !isOldEnough(piece)).map(({ name }) => name);
    // Nobody can say how old somebody is whose record does not open.
    const closed = this.ownIds(now).filter((id) => !now.pieces.has(id));
    const names = await Promise.all(closed.map((id) => this.nameOfClosed(id, story)));
    return [...young, ...names.flatMap((name) => name ?? [])];
  }

  /** The host's own among those whom the others get, as they are in this story. Each of
   * the others answers for whom they brought. */
  private async ownPieces(given?: Given): Promise<Piece[]> {
    const story = await this.story();
    if (!story) return [];
    const now = given ?? (await this.asGiven(story));
    return this.ownIds(now).flatMap((id) => now.pieces.get(id) ?? []);
  }

  private ownIds({ roleplay, same }: Given): string[] {
    const ids = [...roleplay.personas.map(({ id }) => id), ...shownOf(this.book.now.known, same)];
    return [...new Set(ids)].filter((id) => !this.personOf(id));
  }

  /** What to call somebody who does not open. Undefined if they have left the story and
   * were deleted, because nothing can be written down for them any more. */
  private async nameOfClosed(id: string, { id: story, cast, personas }: SavedRoleplay): Promise<string | undefined> {
    const item = await this.get<Piece>(id);
    const versions = await this.data.list<OwnPiece>("own", story);
    const isThere = cast.some(({ piece }) => piece === id) || personas.some((one) => one.id === id);
    const hasVersion = versions.some((one) => (one.state === "open" ? one.content : one.last)?.piece === id);
    if (!item && !isThere && !hasVersion) return undefined;
    return (item?.state === "open" ? item.content : item?.last)?.name || "somebody who does not open";
  }

  /** Everybody in the story as they are here, for a page about the others. */
  async people(): Promise<{ roleplay: SavedRoleplay; pieces: ReadonlyMap<string, Piece> } | undefined> {
    const story = await this.story();
    return story && this.asGiven(story);
  }

  /**
   * What the others get of the pieces comes from here and never from the originals,
   * which are other people in other stories.
   */
  private async asGiven(story: SavedRoleplay): Promise<Given> {
    const { people, known } = this.book.now;
    const inCast = new Set([...story.cast.map(({ piece }) => piece), ...story.personas.map(({ id }) => id)]);
    const left = known.met.filter((id) => !inCast.has(id));
    const all = [...inCast, ...left];
    const theirs = people.flatMap(({ persona }) => (persona ? [[persona.id, persona] as const] : []));
    if ((await this.data.list("own", story.id)).length === 0) {
      this.parts = new Set(all);
      const items = await Promise.all(all.map((id) => this.get<Piece>(id)));
      const found = items.flatMap((item) => (item?.state === "open" ? [[item.id, item.content] as const] : []));
      this.sameNow = [];
      return { roleplay: story, pieces: new Map([...found, ...theirs]), same: [], unknown: [] };
    }
    await this.load();
    const { tree } = this;
    const { messages, whole: isWhole } = tree.branch(story.newest);
    // Whoever has left the cast has versions too.
    const away = left.map((piece) => ({ piece, place: "away" as const, muted: true, group: null, voice: NO_VOICE }));
    const whole = { ...story, cast: [...story.cast, ...away] };
    const sources = await sourcesOf(this, whole);
    this.parts = sources.named;
    const { pieces, same } = storyHere(whole, messages, sources, true);
    const { roleplay, books } = storyHere(story, messages, sources, true);
    this.sameNow = same;
    // Nobody but themselves says who somebody else's persona is.
    const unknown = [...sources.unknown, ...unplaced(sources.own, isWhole, messages)];
    return { roleplay, pieces: new Map([...pieces, ...theirs]), books, same, unknown };
  }

  /** Whether something that the host has changed here does not open, and they have not
   * said to go on without it. */
  private isUnsure({ unknown }: Given): boolean {
    return unknown.some((id) => !this.passed.has(id));
  }

  /** The host has seen that changes in the story do not open, and goes on without these. */
  goOnWithout(records: readonly string[]): void {
    this.passed = new Set(records);
    if (records.length > 0) this.kick();
  }

  /** What the assistant wrote after it had read something private, and the host has not
   * read over. Nobody gets any of it before that. */
  async unread(given?: Given): Promise<Marked[]> {
    const story = await this.story();
    if (!story) return [];
    const isPersona = (id: string) => story.personas.some((one) => one.id === id);
    const pieces = (await this.ownPieces(given)).map((content): Marked => ({
      collection: isPersona(content.id) ? "persona" : "character",
      parent: null,
      content,
      story: story.id,
    }));
    return marked([{ collection: "chat", parent: null, content: story }, ...pieces, ...this.maps.pieces(story.id)]);
  }

  /** Leaves everything until now with the host, for whoever comes in first. Once
   * somebody is in it, a new key does that. */
  async startHere(so_far: string): Promise<void> {
    const newest = (await this.story())?.newest ?? null;
    await this.book.change((now) => ({ ...now, from: newest, opened: newest, so_far }));
    this.compared.clear();
  }

  async unanswered(): Promise<Unanswered[]> {
    return Promise.all(
      this.book.now.wanted.map(async (service) => {
        const shown = await this.show(service);
        return { service, shown, missing: missingFor(this.book.now, service, this.describe).map(({ name }) => name) };
      }),
    );
  }

  /** Takes up what everybody has agreed to by now, and stops what somebody has not. */
  private async settle(): Promise<void> {
    const { wants_explicit, explicit, people, chat, wanted } = this.book.now;
    const isAgreed = wants_explicit && !explicit && people.every(({ gone, agreed }) => gone || agreed.explicit);
    if (isAgreed && (await this.withoutAge()).length === 0) {
      await this.book.change((now) => ({ ...now, explicit: true }));
    }
    const item = await this.data.get<SavedRoleplay>(chat);
    if (item?.state !== "open") return;
    const now = asStory(item.content);
    const fresh = await this.agreed(wanted);
    const kept = await this.agreed(now.readers);
    const readers = [...kept, ...fresh.filter((one) => !kept.some((other) => sameService(one, other)))];
    const next = this.withPeople({ ...now, readers }, now.playing);
    const lost = now.readers.filter((one) => !kept.includes(one));
    if (lost.length > 0) await this.want(lost);
    if (JSON.stringify(next) !== JSON.stringify(now)) {
      await this.data.save({ id: chat, collection: "chat", content: JSON.parse(saveRoleplay(next)) });
    }
    if (fresh.length > 0) {
      await this.book.change((book) => ({ ...book, wanted: book.wanted.filter((one) => !fresh.some((other) => sameService(one, other))) }));
    }
  }

  // Bringing the two stories together

  private heard(changes: readonly Change[]): void {
    const { chat, known: { met } } = this.book.now;
    let ours = this.maps.heard(changes, chat);
    for (const { id, collection, parent } of changes) {
      if (collection === "message" && parent === chat) this.stale.add(id);
      ours ||= parent === chat || id === chat || id === this.book.id || met.includes(id) || this.parts.has(id) || (parent !== null && this.parts.has(parent));
    }
    if (ours) this.kick();
  }

  private async story(): Promise<SavedRoleplay | undefined> {
    const item = await this.data.get<SavedRoleplay>(this.book.now.chat);
    return item?.state === "open" ? asStory(item.content) : undefined;
  }

  private async load(): Promise<void> {
    const { chat } = this.book.now;
    // Once for all who wait for it, or the last would undo what came in since.
    this.loading ??= this.loaded ? undefined : (async () => {
      this.stale.clear();
      const items = await this.data.list<SavedMessage>("message", chat);
      this.tree = new Tree(items.flatMap((item) => (item.state === "open" ? [asMessage(item.content)] : [])));
      this.loaded = true;
    })().finally(() => (this.loading = undefined));
    await this.loading;
    while (this.stale.size > 0) {
      const [id] = this.stale;
      this.stale.delete(id!);
      const item = await this.data.get<SavedMessage>(id!);
      if (item?.state === "open" && item.parent === chat) this.tree.put(asMessage(item.content));
      else this.tree.remove(id!);
    }
  }

  /** Brings both together soon. Never throws. */
  kick(): void {
    void this.meet();
  }

  /** Takes in what the others wrote, and passes on what they may have. */
  meet(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.again = true;
    this.working ??= (async () => {
      try {
        // Asked for again while this was failing, it gets another try.
        while (this.again && !this.closed) {
          this.again = false;
          try {
            await this.once();
            this.behind = undefined;
          } catch (error) {
            if (this.closed) return;
            // What was made then may never have arrived.
            this.compared.clear();
            const isOffline = error instanceof ApiError && error.code === "offline";
            this.behind = error instanceof NotYet ? error.reason : isOffline ? "offline" : "failed";
          }
        }
      } finally {
        this.working = undefined;
        for (const listener of [...this.listeners]) listener();
      }
    })();
    return this.working;
  }

  private async once(): Promise<void> {
    await this.book.read();
    // After the end nobody plays, and any window may take in what is left.
    if (!this.plays() && this.shared.state !== ("ended" satisfies TogetherState)) return;
    for (let round = 0; round < ROUNDS && !this.closed; round++) {
      await this.book.read();
      await inTurnFor(this.data, this.book.now.chat, () =>
        this.inTurn(async () => {
          await this.takePeople();
          await this.settle();
          await this.takeMessages();
        }),
      );
      if (this.shared.state !== ("open" satisfies TogetherState)) return;
      const writes = await this.inTurn(() => this.toWrite());
      if (writes.length === 0) {
        if (await this.album.send()) continue;
        return;
      }
      const unnamed = this.unnamed.splice(0);
      for (const some of inParts(writes)) await this.shared.write(some);
      await this.shared.removePictures(unnamed);
    }
  }

  /** What the others bring: their persona, and what they have said yes to. */
  private async takePeople(): Promise<void> {
    const { explicit, wants_explicit } = this.book.now;
    for (const person of this.book.now.people) {
      if (person.gone) continue;
      const newest = (kind: "persona" | "yes") =>
        this.shared.all(kind).findLast(({ state, only, author }) => state === "open" && only === person.player && author === person.player);
      let next = person;
      const brought = newest("persona");
      if (brought) {
        try {
          const content = brought.content as { picture: Shown | null };
          const own = await ownFor(this.shared.seat.story, person.player);
          const persona = takePersona(withPictureId(content), own, explicit || wants_explicit);
          const portrait = await this.takePortrait(shownIn(content), person);
          next = { ...next, portrait, persona: { ...persona, picture: portrait?.own ?? null } };
        } catch (error) {
          // Not old enough, or something that is no persona. What was there before stays.
          if (!isAboutContent(error)) throw error;
        }
      }
      const yes = newest("yes");
      if (yes) {
        try {
          next = { ...next, agreed: agreedFrom(yes.content) };
        } catch (error) {
          if (!isAboutContent(error)) throw error;
        }
      }
      if (next.persona && !isOldEnough(next.persona)) next = { ...next, agreed: { ...next.agreed, explicit: false } };
      if (isSame(next, person)) continue;
      await this.book.change((now) => ({ ...now, people: now.people.map((one) => (one.player === next.player ? next : one)) }));
    }
  }

  /** Saves the picture on somebody's persona among the host's own, with the record of
   * this shared story. Until it is here the one from before stays, because everybody's
   * messages wait for this. */
  private async takePortrait(shown: Shown | null, { portrait }: Person): Promise<Person["portrait"]> {
    if (shown && shown.hash === portrait?.hash) return portrait;
    let next: Person["portrait"] = null;
    if (shown && !this.notTaken.has(shown.hash)) {
      const picture = this.brought.get(shown.hash);
      if (!picture) {
        void this.bring(shown);
        return portrait;
      }
      try {
        next = { hash: shown.hash, own: await this.data.savePicture(this.book.id, picture) };
        this.brought.delete(shown.hash);
      } catch (error) {
        if (!isNoPicture(error)) throw error;
        this.notTaken.add(shown.hash);
      }
    }
    if (portrait) await this.data.removePicture(portrait.own).catch(() => undefined);
    return next;
  }

  /** Gets a portrait while the story goes on. Without a connection it tries again later. */
  private async bring(shown: Shown): Promise<void> {
    const { hash } = shown;
    if (this.bringing.has(hash)) return;
    this.bringing.add(hash);
    let wait = 0;
    try {
      this.brought.set(hash, await this.draw(await this.shared.getPicture(shown, undefined)));
    } catch (error) {
      if (isNoPicture(error)) this.notTaken.add(hash);
      else wait = BRING_AGAIN_MS;
    }
    if (this.closed) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.bringing.delete(hash);
      this.kick();
    }, wait);
    this.timers.add(timer);
  }

  /** All that is new, or nothing: what could not be saved is taken in again. */
  private async takeMessages(): Promise<void> {
    const before = this.arrived;
    let taken: string | null;
    try {
      taken = await this.takeNew();
    } catch (error) {
      // What came in is in the tree and nowhere else, and would count as saved.
      this.loaded = false;
      const known = new Set(before);
      this.arrived = this.arrived.filter((one) => known.has(one));
      throw error;
    }
    if (taken !== this.book.now.taken) await this.book.change((now) => ({ ...now, taken }));
  }

  /** The newest from somebody else that has been looked at. */
  private async takeNew(): Promise<string | null> {
    const { book, shared, data } = this;
    const { chat } = book.now;
    const before = await this.story();
    let { taken } = book.now;
    if (!before) return taken;
    /** How the story stands, with who has gone where. */
    let story = before;
    await this.load();
    const { tree } = this;
    const changed = new Map<string, SavedMessage>();
    const put = (message: SavedMessage) => {
      tree.put(message);
      changed.set(message.id, message);
    };
    let { newest } = story;
    const fresh: Arrival[] = [];
    const entries = shared.messages();
    const places = new Map(entries.map(({ id }, at) => [id, at]));
    let last = places.get(taken ?? "") ?? -1;
    for (const [at, entry] of entries.entries()) {
      if (entry.author === shared.player) continue;
      const person = book.now.people.find(({ player }) => player === entry.author);
      if (!person) continue;
      const id = await this.takenAs(entry.id);
      const own = tree.get(id);
      if (own) {
        const next = this.asChanged(own, entry, person);
        if (next) {
          const branch = tree.branch(newest).messages;
          const stamped = isDeleted(next) && stampedNext(story, branch, [id]);
          put(isDeleted(next) ? emptiedIn(story, branch, own) : next);
          if (stamped) put(stamped);
        }
        continue;
      }
      if (at <= last || entry.state !== "open" || !person.persona) continue;
      last = at;
      taken = entry.id;

      // After the last one on screen that everybody has before it.
      const branch = tree.branch(newest).messages;
      let after: SavedMessage | undefined;
      let next: SavedMessage | undefined;
      for (const one of branch.toReversed()) {
        const place = places.get(await this.nameOf(one));
        const isBefore = place === undefined ? !this.isAfterStart(one) : place < at;
        // What stays with the host stays with what it follows.
        const isPrivate = place === undefined && !isBefore && book.now.stays.includes(one.id);
        if (isBefore || isPrivate) after ??= one;
        if (isBefore) break;
        if (!isPrivate) [next, after] = [one, undefined];
      }
      const moved = next ? [...tree.versions(next)] : [];
      const arrived = { id, after: after?.id ?? null, written: Date.now() };
      const persona = person.persona.id;
      const group = groupOf(story, persona);
      const words = wordsOf(entry.content);
      let message: SavedMessage;
      try {
        message = takeMessage(words, persona, person.persona.name, arrived, { known: peopleIn(story, group) });
      } catch (error) {
        if (!isAboutContent(error)) throw error;
        continue;
      }
      // What goes wrong from here on is not about their words, so they are not passed over.
      const earlier = tree.branch(arrived.after).messages;
      const trip = message.out_of_character ? undefined : await this.goes(goingIn(words), person, story, earlier);
      if (trip) {
        const { stamp, people } = trip;
        const isWithout = group === null && !people.includes(story.playing);
        fresh.push({ id, left: isWithout ? people : [] });
        story = splitGroup(story, people, id);
        put({ ...message, present: { known: people }, stamp });
      } else {
        fresh.push({ id, left: [] });
        put({ ...message, stamp: message.out_of_character ? null : stampFor(story, earlier, group) });
      }
      if (next) for (const one of moved) put({ ...one, after: id });
      else newest = id;
    }

    const drafts: Draft[] = [...changed.values()].map((message) => ({
      id: message.id,
      collection: "message",
      parent: chat,
      content: plain(message),
    }));
    if (newest !== story.newest || story !== before) {
      drafts.push({ id: chat, collection: "chat", content: JSON.parse(saveRoleplay({ ...story, newest })) });
    }
    // First, or the screen shows it and has it answered before it is followed.
    this.arrived = [...this.arrived, ...fresh];
    if (drafts.length > 0) await data.saveAll(drafts);
    return taken;
  }

  /**
   * Where somebody's message goes, and with whom. Undefined if it goes nowhere, or if
   * anything of that does not fit, and their browser is not told which. A name that they
   * type goes as they wrote it. If the host has hidden such a place, or it lies inside a
   * hidden one, they get nothing of it until the host, a character or the narrator has
   * written a message there.
   */
  private async goes(
    going: Going | null,
    { persona, since }: Person,
    story: SavedRoleplay,
    messages: readonly SavedMessage[],
  ): Promise<{ stamp: MessageStamp; people: string[] } | undefined> {
    if (!going || !persona || !story.map.on) return undefined;
    const { shared, book } = this;
    const given = await this.asGiven(story);
    // The name would be that of the original, and it may be another one here on purpose.
    if (this.isUnsure(given) && this.shared.state === ("open" satisfies TogetherState)) throw new NotYet("unsure");
    const with_key = await this.mapsFor(given, messages, this.toldOf(given, messages));
    // Only what they have been sent can be on their map.
    const key = shared.ageOf(shared.ageOf(since) < 0 ? shared.vault : since);
    const known = "place" in going.to ? await this.maps.knownTo(persona.id, with_key(key)) : {};
    const went = takeGoing(going, persona.id, given.roleplay, known, await this.idsOf(given.roleplay, book.now.known));
    if (!went) return undefined;
    const group = groupOf(story, persona.id);
    const time = stampIn(story, messages, group)?.time ?? "";
    // Whoever turned out to be another is in the records as themselves.
    const is = asSame(given.same);
    const people = peopleIn(story, group).filter((one) => went.people.includes(is(one)));
    return { stamp: { stamp: { time, place: went.place }, by_hand: true }, people };
  }

  private isFromOthers({ from }: SavedMessage): boolean {
    return isPerson(from) && this.personOf(from.persona) !== undefined;
  }

  /** The host's copy of what somebody else wrote, if that has changed since. */
  private asChanged(own: SavedMessage, entry: Entry, person: Person): SavedMessage | undefined {
    if (isDeleted(own)) return undefined;
    if (entry.state === "removed" || (entry.state === "emptied" && person.gone)) return emptyMessage(own);
    if (entry.state !== "open") return undefined;
    try {
      const { id, after, written, name, present } = own;
      const { text } = takeMessage(wordsOf(entry.content), person.persona!.id, name, { id, after, written }, present);
      return text === own.text ? undefined : reworded(own, text);
    } catch (error) {
      if (!isAboutContent(error)) throw error;
      return undefined;
    }
  }

  /** Whether the others may have it at all. */
  private isAfterStart(message: SavedMessage): boolean {
    const { from } = this.book.now;
    if (from === null) return true;
    return !this.tree.branch(from).messages.some(({ id }) => id === message.id);
  }

  /** The id that somebody else's message gets here. Theirs would be known outside. */
  private async takenAs(shared: string): Promise<string> {
    const known = this.taken.get(shared);
    if (known) return known;
    const own = await ownFor(this.shared.seat.story, shared);
    this.taken.set(shared, own);
    this.given.set(own, shared);
    return own;
  }

  /** What a message is called in the shared story. */
  private async nameOf(message: SavedMessage): Promise<string> {
    return this.isFromOthers(message) ? (this.given.get(message.id) ?? "") : this.nameFor(`message/${message.id}`);
  }

  /** The host's own id of a message on screen, by the one that the others know. */
  async ownIdOf(shared: string): Promise<string | undefined> {
    const story = await this.story();
    if (!story) return undefined;
    await this.load();
    for (const message of this.tree.branch(story.newest).messages.toReversed()) {
      if ((await this.nameOf(message)) === shared) return message.id;
    }
    return undefined;
  }

  private async nameFor(own: string): Promise<string> {
    const known = this.names.get(own);
    if (known) return known;
    const name = await this.shared.idOf(own);
    this.names.set(own, name);
    return name;
  }

  /** The host's own id of somebody in the cast, by the one that the others know. */
  async castOf(shared: string): Promise<string | undefined> {
    for (const own of this.known) if ((await this.nameFor(`cast/${own}`)) === shared) return own;
    return undefined;
  }

  // Passing on

  /** Those of the cast whom the others know. A question of theirs is answered only from
   * these. */
  get known(): readonly string[] {
    return this.sameNow ? shownOf(this.book.now.known, this.sameNow) : [];
  }

  /** "Not shown yet": keeps somebody out of everything that the others get, until they
   * speak in front of a persona or the host shows them. */
  async reveal(piece: string, isShown: boolean): Promise<void> {
    const { met, unseen } = this.book.now.known;
    const is = asSame(this.same);
    const others = unseen.filter((one) => is(one) !== is(piece));
    await this.knowNow({ met: isShown ? [...new Set([...met, piece])] : met, unseen: isShown ? others : [...others, piece] });
    this.kick();
  }

  /** Shares the newest that stayed here, with whoever speaks in it. */
  async shareAlone(): Promise<void> {
    const { alone } = this;
    const { met, unseen } = this.book.now.known;
    const speak = alone.map(({ from }) => from).filter((one) => typeof one === "object" && "character" in one).map(speakerId);
    const is = asSame(this.same);
    const spoke = new Set(speak.map(is));
    await this.knowNow({ met: [...new Set([...met, ...speak])], unseen: unseen.filter((one) => !spoke.has(is(one))) });
    const ids = alone.map(({ id }) => id);
    await this.book.change((now) => ({ ...now, by_hand: [...new Set([...now.by_hand, ...ids])], stays: now.stays.filter((one) => !ids.includes(one)) }));
    this.compared.clear();
    await this.meet();
  }

  private async knowNow(known: Known): Promise<void> {
    if (isSame(known, this.book.now.known)) return;
    let until: string | undefined;
    for (const { id, author } of this.shared.messages()) {
      const isDone = author === this.shared.player || this.shared.get(await this.nameFor(`notes/${id}`)) !== undefined;
      if (isDone) until = id;
    }
    await this.book.change((now) => {
      const isNew = until !== undefined && now.earlier.at(-1)?.until !== until;
      return { ...now, known, earlier: isNew ? [...now.earlier, { ...now.known, until: until! }] : now.earlier };
    });
  }

  /** Whom the others know by now. Somebody who was met stays known. */
  private async meetPeople({ roleplay, same }: Given, told: readonly SavedMessage[]): Promise<void> {
    const { known: { met, unseen } } = this.book.now;
    const is = asSame(same);
    // Whoever spoke while they were not shown yet did so in front of nobody. Only what
    // is new can change that.
    const found = metIn(roleplay, told, this.keptBack(told, unseen.map(is)));
    await this.knowNow({ met: [...new Set([...met, ...found])], unseen: unseen.filter((one) => !found.includes(is(one))) });
  }

  /**
   * Call it before a new key for somebody who reads "from here on". What had not left
   * by then would go out under the new key, so everything goes out before. Throws
   * `StillWaits` if it cannot.
   */
  async sendWaiting(): Promise<void> {
    // Until the first of them comes nothing goes out at all, see `startHere`.
    if (this.book.now.people.length > 0) {
      await this.meet();
      if (await this.inTurn(() => this.isWaiting())) throw new StillWaits();
    }
    await this.inTurn(() => this.keepVersions());
  }

  /** Whoever comes in now gets nothing from before, also if the host later goes back to
   * another version that nobody has. So those stay, unless the host shares them by hand. */
  private async keepVersions(): Promise<void> {
    const story = await this.story();
    if (!story) return;
    await this.load();
    const seen = new Set(this.tree.branch(story.newest).messages.map(({ id }) => id));
    const others: string[] = [];
    for (const message of this.tree.messages()) {
      if (seen.has(message.id) || this.shared.get(await this.nameOf(message)) !== undefined) continue;
      others.push(message.id);
    }
    await this.book.change((now) => {
      const fresh = others.filter((id) => !now.stays.includes(id));
      return fresh.length > 0 ? { ...now, stays: [...now.stays, ...fresh], by_hand: now.by_hand.filter((id) => !fresh.includes(id)) } : now;
    });
  }

  /** Whether the others lack a message since the start, or who was there in one. */
  private async isWaiting(): Promise<boolean> {
    const { shared } = this;
    const story = await this.story();
    if (!story) return false;
    await this.load();
    const { messages, whole } = this.tree.branch(story.newest);
    if (!whole) return true;
    const stays = new Set(this.book.now.stays);
    for (const message of messages) {
      if (stays.has(message.id) || !this.isAfterStart(message)) continue;
      const known = this.compared.get(message.id);
      if (known?.own === message && known.vault === shared.vault) continue;
      const name = await this.nameOf(message);
      const isThere = shared.get(this.isFromOthers(message) ? await this.nameFor(`notes/${name}`) : name) !== undefined;
      if (!isThere) return true;
    }
    return false;
  }

  /** What stands in the shared story and should not, or the other way round. */
  private async toWrite(): Promise<Write[]> {
    // The host may still change what happened so far.
    if (this.book.now.people.length === 0) return [];
    const story = await this.story();
    if (!story) return [];
    await this.load();
    const { messages, whole } = this.tree.branch(story.newest);
    // Without all of it nobody can say what does not belong there.
    if (!whole) return [];
    const given = await this.asGiven(story);
    // The originals may show what the host has hidden here.
    if (this.isUnsure(given)) throw new NotYet("unsure");
    if (!isSame(given.same, this.same)) {
      this.same = given.same;
      this.compared.clear();
    }
    const told = this.toldOf(given, messages);
    await this.meetPeople(given, told);
    if (this.book.now.explicit && (await this.withoutAge(given)).length > 0) throw new NotYet("age");
    if ((await this.unread(given)).length > 0) throw new NotYet("private");

    const branch = messages.filter((one) => this.isAfterStart(one));
    const writes: Write[] = [];
    await this.putCast(given, writes);
    await this.putMessages(given.roleplay, told, branch, writes);
    await this.putStory(given, told, branch, writes);
    await this.putMaps(given, messages, told, writes);
    return writes;
  }

  /** The messages as the others get them: everybody as they turned out, and with the time
   * and place for whoever has not heard them yet. */
  private toldOf({ roleplay, same }: Given, messages: readonly SavedMessage[]): SavedMessage[] {
    const told = messagesHere([...messages], [...same]);
    const whole = stampsToHear(roleplay, told);
    return told.map((one) => {
      const stamp = whole[one.id];
      return stamp ? { ...one, stamp: { stamp, by_hand: one.stamp?.by_hand ?? false } } : one;
    });
  }

  /** What stays with the host. `messages` are the branch on screen, which may have left
   * the way that the story was on when it was opened. */
  private keptBack(messages: readonly SavedMessage[], unseen: string[]): Behind {
    const { from, opened } = this.book.now;
    const past = new Set(opened === null ? [] : this.tree.branch(opened).messages.map(({ id }) => id));
    return { after: messages.findLast(({ id }) => past.has(id))?.id ?? null, past: from === null, unseen };
  }

  /** Everybody's personas go along as soon as they are part of the story. */
  private async idsOf(story: SavedRoleplay, then: Known): Promise<Ids> {
    const known = [...story.personas.map(({ id }) => id), ...shownOf(then, this.same)];
    return Object.fromEntries(await Promise.all([...new Set(known)].map(async (own) => [own, await this.nameFor(`cast/${own}`)] as const)));
  }

  /** Under a new key, everything but the messages is written anew, for whoever came. */
  private async putCast({ roleplay: story, pieces }: Given, writes: Write[]): Promise<void> {
    const { shared, book } = this;
    const ids = await this.idsOf(story, book.now.known);
    const names = namesOf(pieces);
    for (const own of [...new Set([...Object.keys(ids), ...book.now.known.met])]) {
      const piece = pieces.get(own);
      // Whoever turned out to be another is there as that one.
      const isOther = this.same.some((one) => one.piece === own);
      if (!piece && !isOther) continue;
      const person = this.personOf(own);
      const isHosts = !person && story.personas.some(({ id }) => id === own);
      const player = person?.player ?? (isHosts ? shared.player : null);
      const called = person?.name ?? (isHosts ? book.now.called : null);
      const seed = `cast/${shared.vault}/${own}`;
      let content: CastRecord | null = null;
      if (piece && own in ids) {
        const { picture } = piece;
        const cast = castOf(piece, story, book.now.explicit, await this.withPicture(ids, picture), names);
        content = { cast: { ...cast, picture: await this.album.show(seed, cast.picture && picture) }, player, called };
      }
      await this.put(writes, "cast", seed, content);
    }
  }

  /** `messages` are what `toldOf` gives, and `branch` are the records. */
  private async putMessages(
    story: SavedRoleplay,
    messages: readonly SavedMessage[],
    branch: readonly SavedMessage[],
    writes: Write[],
  ): Promise<void> {
    const { shared, book } = this;
    const { vault } = shared;
    const { opened, earlier, known, by_hand } = book.now;
    const past = new Set(opened === null ? [] : this.tree.branch(opened).messages.map(({ id }) => id));
    const line = new Map(shared.messages().map(({ id }, at) => [id, at]));
    /** What the others knew when that message left. */
    const knownAt = (name: string): Known => {
      const at = line.get(name) ?? Infinity;
      return earlier.find(({ until }) => (line.get(until) ?? -1) >= at) ?? known;
    };

    // Only what may be different now.
    const compared: typeof this.compared = new Map();
    type Some = { message: SavedMessage; entry: Entry | undefined };
    const groups = new Map<Known, Some[]>();
    const names = new Map<string, string>();
    for (const message of branch) names.set(message.id, await this.nameOf(message));
    const lastSent = branch.findLastIndex(({ id }) => shared.get(names.get(id)!) !== undefined);
    const stays = new Set(book.now.stays);
    for (const id of by_hand) stays.delete(id);
    const stamps = new Map(messages.map(({ id, stamp }) => [id, stamp]));
    for (const [at, message] of branch.entries()) {
      const name = names.get(message.id)!;
      const entry = shared.get(name);
      const isTheirs = this.isFromOthers(message);
      if (!entry) {
        // It would stand after what came later.
        if (at < lastSent || (past.has(message.id) && message.out_of_character)) stays.add(message.id);
        if (stays.has(message.id) || isTheirs) continue;
      }
      if (isTheirs && isDeleted(message)) {
        if (entry!.state !== "removed") writes.push({ kind: "message", id: name, content: undefined });
        continue;
      }
      const about = isTheirs ? shared.get(await this.nameFor(`notes/${name}`)) : entry;
      const before = this.compared.get(message.id);
      // One from before can have been put right since.
      const stamp = stamps.get(message.id) ?? null;
      compared.set(message.id, { own: message, stamp, entry: about, vault });
      const isAsBefore = before?.own === message && before.entry === about && before.vault === vault;
      if (isAsBefore && isSame(before.stamp, stamp)) continue;
      const then = knownAt(name);
      groups.set(then, [...(groups.get(then) ?? []), { message, entry }]);
    }

    const made = new Map<string, () => Promise<void>>();
    for (const [then, some] of groups) {
      const ids = await this.idsOf(story, then);
      for (const { message } of some) {
        ids[message.id] = names.get(message.id)!;
        Object.assign(ids, await this.withPicture({}, message.picture?.picture ?? null));
      }
      const found = new Map(
        sharedMessages(story, messages, this.keptBack(messages, then.unseen.map(asSame(this.same))), by_hand, ids).map((one) => [one.of, one]),
      );
      for (const { message, entry } of some) {
        const one = found.get(message.id);
        const name = names.get(message.id)!;
        if (!one && !entry) {
          // Decided once. It does not come in later, when somebody in it has been met.
          stays.add(message.id);
          continue;
        }
        made.set(message.id, async () => {
          if (this.isFromOthers(message)) {
            if (one) await this.put(writes, "notes", `notes/${name}`, { message: name, notes: one.notes } satisfies NotesRecord);
          } else {
            const seed = `message/${message.id}`;
            const picture = one?.message?.picture ? await this.album.show(seed, message.picture!.picture) : null;
            const content: HostMessage = one?.message ? { ...one.message, picture, notes: one.notes } : null;
            await this.put(writes, "message", seed, content);
            // Looked at again once its picture has arrived.
            if (this.album.waitsFor(name)) compared.delete(message.id);
          }
          for (const { player, persona, gone } of book.now.people) {
            if (!persona || gone) continue;
            const ledger = one?.secrets.find((secret) => secret.persona === persona.id)?.ledger ?? [];
            const lines = ledger.length > 0 ? ({ message: name, ledger } satisfies SecretRecord) : undefined;
            await this.put(writes, "ledger", `secret/${player}/${name}`, lines, player);
          }
        });
      }
    }
    // In the order of the story, so that new ones follow each other.
    for (const { id } of branch) await made.get(id)?.();
    this.compared = compared;
    const isKept = ({ id, hidden }: SavedMessage) => hidden || stays.has(id);
    this.alone = branch
      .slice(branch.findLastIndex((one) => !isKept(one)) + 1)
      .filter(({ hidden, from, out_of_character }) => !hidden && (!out_of_character || from === "outside"));
    if (!isSame([...stays], book.now.stays)) await book.change((now) => ({ ...now, stays: [...stays] }));
  }

  private async putStory(
    { roleplay: story, pieces }: Given,
    messages: readonly SavedMessage[],
    branch: readonly SavedMessage[],
    writes: Write[],
  ): Promise<void> {
    const { shared, book } = this;
    const { so_far, explicit, wants_explicit, wanted, known } = book.now;
    const ids = await this.idsOf(story, known);
    const shown = new Set(await Promise.all(branch.map((one) => this.nameOf(one))));
    const off: string[] = [];
    for (const { id, state, author, content, vault } of shared.messages()) {
      if (shown.has(id) || state !== "open") continue;
      if (author !== shared.player) off.push(id);
      // Under an old key it can only be taken away.
      else if (content !== null) writes.push({ kind: "message", id, content: vault === shared.vault ? null : undefined });
    }
    const seed = `story/${shared.vault}`;
    const its = await this.withPicture(ids, story.picture);
    const unseen = known.unseen.map(asSame(this.same));
    const told = sharedStory(story, messages, { explicit, so_far }, this.keptBack(messages, unseen), its, namesOf(pieces));
    const content: StoryRecord = {
      story: { ...told, picture: await this.album.show(seed, told.picture && story.picture) },
      services: await Promise.all((await this.agreed(story.readers)).map((one) => this.show(one))),
      wanted: await Promise.all(wanted.map((one) => this.show(one))),
      wants_explicit,
      off,
    };
    await this.put(writes, "story", seed, content);
  }

  /** What the maps are worked out from, for whoever has the keys from this one on.
   * `told` is what `toldOf` gives. */
  private async mapsFor(
    given: Given,
    messages: readonly SavedMessage[],
    told: readonly SavedMessage[],
  ): Promise<(key: number) => MapsGoing> {
    const { shared, book } = this;
    const { roleplay: story, books, same } = given;
    const { known, people } = book.now;
    const names = new Map<string, string>();
    const sent: { message: SavedMessage; key: number }[] = [];
    for (const message of messages) {
      const name = await this.nameOf(message);
      const entry = shared.get(name);
      // Those that leave only now count once they are there.
      if (entry?.state !== "open" || entry.content === null) continue;
      names.set(message.id, this.isFromOthers(message) ? message.id : name);
      sent.push({ message, key: shared.ageOf(entry.vault) });
    }
    const ids = await this.idsOf(story, known);
    const all = new Set([...story.cast.map(({ piece }) => piece), ...story.personas.map(({ id }) => id)]);
    const pieces = [...all].flatMap((id) => given.pieces.get(id) ?? []);
    const unseen = known.unseen.map(asSame(same));
    const gone = new Set(people.flatMap((one) => (one.gone && one.persona ? [one.persona.id] : [])));
    const personas = story.personas.map(({ id }) => id).filter((id) => !gone.has(id));
    const players = story.personas.filter(({ kind }) => kind === "player" || kind === "left").map(({ id }) => id);
    const what = { shared: shared.seat.story, story, ...(books && { books }), same, messages, told, names, people: pieces, personas, players, unseen, ids };
    return (key) => ({ ...what, since: key, sent: sent.filter((one) => one.key >= key).map(({ message }) => message) });
  }

  /**
   * The maps with what a persona knows of them, and the places on them. Under the key in
   * use goes only what follows from the messages under it, or whoever came with it could
   * read there what was told before. Whoever has an older key gets the rest alone.
   */
  private async putMaps(given: Given, messages: readonly SavedMessage[], told: readonly SavedMessage[], writes: Write[]): Promise<void> {
    const { shared, book } = this;
    const { people } = book.now;
    const with_key = await this.mapsFor(given, messages, told);
    const since = async (key: number): Promise<Out | undefined> => {
      const out = await this.maps.of(with_key(key));
      if (out?.pieces.some(({ piece }) => piece.drafted_from_private)) throw new NotYet("private");
      return out;
    };

    const { vault } = shared;
    const now = new Set<string>();
    const put = async (seed: string, content: MapsRecord | MapRecord | PlaceRecord | WhereRecord, only: string | null = null) => {
      now.add(await this.nameFor(seed));
      await this.put(writes, only === null ? "story" : "ledger", seed, content, only);
    };
    /** `of`: the key, or the one player who gets it. */
    const putOut = async (out: Out, of: string, only: string | null, besides?: Out) => {
      const isThere = (one: unknown, others: readonly unknown[] = []) => others.some((other) => isSame(one, other));
      for (const map of out.maps.maps) {
        if (!isThere(map, besides?.maps.maps)) await put(`map/${of}/${map.id}`, { map }, only);
      }
      const pictures = new Map(out.pieces.map(({ piece }) => [piece.id, piece.picture]));
      for (const one of out.maps.places) {
        if (isThere(one, besides?.maps.places)) continue;
        const seed = `place/${of}/${one.of}`;
        const picture = await this.album.show(seed, one.place.picture && (pictures.get(one.of) ?? null), only !== null);
        await put(seed, { place: { ...one.place, picture } }, only);
      }
      if (!out.where || (besides && isSame(out.where, besides.where))) return;
      // Taken away for good each time that it is switched off, so it needs a new place.
      let time = 0;
      const seed = () => `where/${of}/${time}`;
      while (!["open", undefined].includes(shared.get(await this.nameFor(seed()))?.state)) time++;
      const where = out.where.map((one) => (one.to ? { ...one, to: { ...one.to, since: this.given.get(one.to.since) ?? one.to.since } } : one));
      await put(seed(), { where }, only);
    };

    const key = shared.ageOf(vault);
    const out = await since(key);
    if (out) {
      await put(`maps/${vault}`, { maps: out.maps.settings });
      await putOut(out, vault, null);
      for (const { player, gone: isGone, since: first } of people) {
        const oldest = isGone ? -1 : shared.ageOf(first);
        if (oldest < 0 || oldest >= key) continue;
        const theirs = await since(oldest);
        if (theirs) await putOut(theirs, player, player, out);
      }
    }
    const isGone = new Set(people.flatMap((one) => (one.gone ? [one.player] : [])));
    for (const { id, kind, state, content, only, vault: its } of [...shared.all("story"), ...shared.all("ledger")]) {
      if (state !== "open" || now.has(id) || content === null || typeof content !== "object") continue;
      const isWhere = "where" in content;
      if (!isWhere && !["maps", "map", "place"].some((one) => one in content)) continue;
      // Nothing can be written for somebody who left.
      if (only !== null && isGone.has(only)) continue;
      // Without its place on the server it could not come back.
      const isLeft = !isWhere && (only !== null || its === vault);
      writes.push({ kind, id, only, content: isLeft ? null : undefined });
      const picture = isLeft && pictureOf(content);
      if (picture) this.unnamed.push(picture);
    }
  }

  /** So that the engine says whether it may go along. Each record names it by an id of
   * its own, or two of them would show that they have the same picture. */
  private async withPicture(ids: Ids, own: string | null): Promise<Ids> {
    return own === null ? ids : { ...ids, [own]: await this.nameFor(`picture/${own}`) };
  }

  private async put(writes: Write[], kind: Write["kind"], seed: string, content: unknown, only: string | null = null): Promise<void> {
    const known = this.shared.get(await this.nameFor(seed));
    if (!known) {
      if (content !== undefined && content !== null) writes.push({ kind, seed, only, content });
      return;
    }
    if (known.state === "removed" || (known.state === "open" && isSame(known.content, content))) return;
    // What was locked with an old key can be taken away and no longer changed.
    const isOld = only === null && known.vault !== this.shared.vault;
    if (!isOld) {
      writes.push({ kind, seed, only, content });
      const before = pictureOf(known.content);
      if (content !== undefined && before && before !== pictureOf(content)) this.unnamed.push(before);
    }
    else if (content === null || content === undefined) writes.push({ kind, seed, only, content: undefined });
  }
}

/** Somebody else's persona, as if it stood among the host's own records. */
export function personaIn({ people }: HostBook, id: string): Item<Piece> | undefined {
  const theirs = people.find(({ persona }) => persona?.id === id)?.persona;
  return theirs ? { id, collection: "persona", parent: null, synced: true, state: "open", content: theirs } : undefined;
}

const NO_VOICE = { model: null, length: null, settings: {} };

const namesOf = (pieces: ReadonlyMap<string, Piece>): Record<string, string> =>
  Object.fromEntries([...pieces].map(([id, { name }]) => [id, name]));

/** Who somebody turned out to be, or they themselves. */
const asSame = (same: readonly Same[]) => (id: string) => same.find(({ piece }) => piece === id)?.is ?? id;

/** Whom the others know. Whoever is out of sight stays there under every name. */
function shownOf({ met, unseen }: Known, same: readonly Same[]): string[] {
  const is = asSame(same);
  const hidden = new Set(unseen.map(is));
  return [...new Set(met.map(is))].filter((id) => !hidden.has(id));
}

/** The name on it says only what they call themselves. The host knows whose it is. */
function wordsOf(content: unknown): unknown {
  if (typeof content !== "object" || content === null) return content;
  const { name: _, ...words } = content as Partial<OthersMessage>;
  return words;
}

/** Where it goes. Call it for one that `takeMessage` has read. */
const goingIn = (words: unknown): Going | null => (words as PlayerMessage).going;

/** The id of the picture that a record of the host's names. */
function pictureOf(content: unknown): string | undefined {
  return shownIn(heldBy(content))?.id;
}

/** As many together as the server takes. */
function inParts(writes: readonly Write[]): Write[][] {
  const parts: Write[][] = [];
  let left = 0;
  for (const write of writes) {
    const length = JSON.stringify(write.content ?? null).length;
    if (length > left || parts.at(-1)?.length === AT_ONCE) {
      parts.push([]);
      left = MOST_TEXT;
    }
    parts.at(-1)!.push(write);
    left -= length;
  }
  return parts;
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const asStory = (content: unknown): SavedRoleplay => openRoleplay(JSON.stringify(content));
const asMessage = (content: unknown): SavedMessage => openMessage(JSON.stringify(content));
const plain = (message: SavedMessage): unknown => JSON.parse(saveMessage(message));

/** An id for something of somebody else's in the host's records. Always the same one,
 * so that two devices of the host's agree. */
async function ownFor(story: string, theirs: string): Promise<string> {
  const named = new TextEncoder().encode(`innkeeper/together/taken/${story}/${theirs}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", named));
  const hex = Array.from(hash.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
